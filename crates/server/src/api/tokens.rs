//! Personal access tokens under Account › Security (`auth::access_token`).
//!
//! - `GET auth/tokens`: the account's tokens, oldest first (`tokens`): `id`,
//!   `name`, `created_at`, `expires_at`, `last_used_at` (`null`: never used;
//!   recorded at most once a minute) and `expired` (refused since
//!   `expires_at`; listed for 30 days after it, then deleted).
//! - `POST auth/tokens` (`{name, password, code?, code_app?}`): the current
//!   password and, while an authenticator app is set up, a code from it, as
//!   for any change of the sign-in (`api::me::Reauth` with its shared
//!   limit). Answers 201 with the token (`token`, `rh_pat_…`) – the only
//!   time it is shown –, its `id` and the list (`tokens`). It expires after
//!   90 days.
//! - `DELETE auth/tokens/:id`: revokes a valid token or removes an expired
//!   one; answers the list. A token that is not the account's, or no longer
//!   listed, is 404.
//!
//! Errors of `POST`: 422 with field errors (`name`: `required`, `too_long`
//! beyond 64 characters, `invalid` with control or invisible characters,
//! `taken` by another valid token of the account, whatever the case;
//! `password`: `required`, `too_long`; `code`: `required`, `invalid`), 422
//! `invalid_password`, `invalid_code` or `code_used`, 429 after five wrong
//! attempts in 15 minutes (`auth.reauth`), 409 `too_many_tokens` with 20
//! valid tokens. Count and name are checked before the password, so they
//! use up no attempt; and again when storing.
//!
//! Each change goes into the audit log and the account's own log
//! (`auth.token_create`, `auth.token_revoke`, with the name; `expired` when
//! an expired token was removed). A new token is also reported to its owner
//! (`security_token`, with the name and never the token); revoking one and
//! its expiry are not. A request with an access token reaches none of this.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse as _, Response},
    routing::{delete, get},
};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    ApiError, FieldErrors, JsonBody, auth,
    me::{Reauth, check_code, check_current_password, is_invisible},
};
use crate::{
    app::AppState,
    auth::{CurrentUser, access_token::Secret},
    client_ip::ClientIp,
    db::{
        self,
        repo::{
            access_tokens::{self, Listed, MAX_PER_USER},
            audit_log::{self, Category, Entry},
            sessions, totp_devices,
        },
    },
    notices::{self, Outbox, Security},
};

/// Longest name of a token (characters, like the column).
pub const MAX_NAME: usize = 64;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/tokens", get(list).post(create))
        .route("/auth/tokens/{id}", delete(revoke))
}

fn token_json(token: &Listed) -> Value {
    json!({
        "id": token.id,
        "name": token.name,
        "created_at": token.created_at,
        "expires_at": token.expires_at,
        "last_used_at": token.last_used_at,
        "expired": token.expired,
    })
}

/// The tokens as `GET auth/tokens` lists them (also in the copy of the
/// account's data).
pub(crate) fn overview(conn: &Connection, user_id: &str) -> rusqlite::Result<Value> {
    let tokens: Vec<Value> = access_tokens::list(conn, user_id)?
        .iter()
        .map(token_json)
        .collect();
    Ok(json!({ "tokens": tokens }))
}

async fn list(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let overview = db::call(&state.db, move |conn| Ok(overview(conn, &user.id)?)).await?;
    Ok(Json(overview))
}

/// The name of a new token: trimmed, required, at most [`MAX_NAME`]
/// characters, no control characters, line separators or invisible
/// characters (they could fake or garble the list and the log).
fn check_name(errors: &mut FieldErrors, name: &str) -> String {
    let name = name.trim();
    if name.is_empty() {
        errors.code("name", "required");
    } else if name.chars().count() > MAX_NAME {
        errors.code("name", "too_long");
    } else if name.chars().any(|c| c.is_control() || is_invisible(c)) {
        errors.code("name", "invalid");
    }
    name.to_owned()
}

/// 409 `too_many_tokens`, or the field error `name: taken`, if the account
/// cannot get a token named `name` now.
fn room_for(
    conn: &Connection,
    user_id: &str,
    name: &str,
) -> rusqlite::Result<Result<(), ApiError>> {
    let names = access_tokens::valid_names(conn, user_id)?;
    if names.len() >= MAX_PER_USER {
        return Ok(Err(ApiError::rejected(
            StatusCode::CONFLICT,
            "too_many_tokens",
        )));
    }
    let name = name.to_lowercase();
    if names.iter().any(|other| other.to_lowercase() == name) {
        let mut errors = FieldErrors::default();
        errors.code("name", "taken");
        return Ok(Err(errors.into_error()));
    }
    Ok(Ok(()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateBody {
    name: String,
    password: String,
    /// Required while an authenticator app is set up.
    code: Option<String>,
    /// The app the code comes from (ID); without it any of the user's apps.
    code_app: Option<String>,
}

/// "Create token": name, password and, with an authenticator app, its code;
/// the token is in this answer only.
async fn create(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    headers: HeaderMap,
    JsonBody(body): JsonBody<CreateBody>,
) -> Result<Response, ApiError> {
    let id = user.id.clone();
    let mfa = db::call(&state.db, move |conn| {
        Ok(totp_devices::has_confirmed(conn, &id)?)
    })
    .await?;
    let mut errors = FieldErrors::default();
    let name = check_name(&mut errors, &body.name);
    check_current_password(&mut errors, "password", &body.password);
    let code = check_code(&mut errors, mfa, body.code.as_deref());
    if !errors.is_empty() {
        return Err(errors.into_error());
    }
    let (id, wanted) = (user.id.clone(), name.clone());
    db::call(&state.db, move |conn| Ok(room_for(conn, &id, &wanted)?)).await??;

    let reauth = Reauth::password(&state, &user, &body.password).await?;
    let with_code = code.is_some();
    let guard = match code {
        Some(code) => reauth.totp(&state, &user, code, body.code_app).await?,
        None => reauth.guard(),
    };
    let secret = Secret::generate()?;
    let hash = secret.hash();
    let origin = auth::origin(&state, &headers, ip);
    let worker = state.clone();
    let created = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if let Err(stale) = guard.check(&tx, &user)? {
            return Ok(Err(stale.into()));
        }
        // An app confirmed after the check: creating needs its code.
        if !with_code && totp_devices::has_confirmed(&tx, &user.id)? {
            let mut errors = FieldErrors::default();
            errors.code("code", "required");
            return Ok(Err(errors.into_error()));
        }
        if let Err(error) = room_for(&tx, &user.id, &name)? {
            return Ok(Err(error));
        }
        let id = access_tokens::insert(&tx, &user.id, &name, &hash)?;
        let mut outbox = Outbox::default();
        let event = Security::TokenCreated {
            name: &name,
            expires_at: access_tokens::expires_at(&tx, &id)?.parse()?,
            at: (&origin).into(),
        };
        notices::security_for(&tx, &mut outbox, &user.id, event)?;
        audit_log::insert(
            &tx,
            &Entry::new(Category::Login, "auth.token_create")
                .actor(&user)
                .ip(ip.0)
                .target(&id)
                .details(json!({ "name": name })),
        )?;
        let mut overview = overview(&tx, &user.id)?;
        tx.commit()?;
        outbox.send(&worker);
        overview["id"] = json!(id);
        Ok(Ok(overview))
    })
    .await?;
    let mut body = created?;
    body["token"] = json!(secret.as_str());
    Ok((StatusCode::CREATED, Json(body)).into_response())
}

/// "Revoke": the token stops working right away, also for a request that
/// streams notifications with it.
async fn revoke(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let token = id.clone();
    let result = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if !sessions::is_valid(&tx, &user.id, &user.session_id)? {
            return Ok(Err(ApiError::Unauthorized));
        }
        let Some((name, expired)) = access_tokens::delete(&tx, &user.id, &token)? else {
            return Ok(Err(ApiError::NotFound));
        };
        let details = if expired {
            json!({ "name": name, "expired": true })
        } else {
            json!({ "name": name })
        };
        audit_log::insert(
            &tx,
            &Entry::new(Category::Login, "auth.token_revoke")
                .actor(&user)
                .ip(ip.0)
                .target(&token)
                .details(details),
        )?;
        let overview = overview(&tx, &user.id)?;
        tx.commit()?;
        Ok(Ok(overview))
    })
    .await?;
    let overview = result?;
    state.end_session(&id);
    Ok(Json(overview))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(name: &str) -> (String, Value) {
        let mut errors = FieldErrors::default();
        let name = check_name(&mut errors, name);
        (name, errors.into_value())
    }

    #[test]
    fn names_are_required_short_and_visible() {
        assert_eq!(check("  Home Assistant ").0, "Home Assistant");
        assert_eq!(check("Home Assistant").1, json!({}));
        assert_eq!(check(&"ä".repeat(MAX_NAME)).1, json!({}));
        for (name, code) in [
            ("   ", "required"),
            (&*"a".repeat(MAX_NAME + 1), "too_long"),
            ("Home\nAssistant", "invalid"),
            ("Home\u{202E}Assistant", "invalid"),
            ("n8n\u{200B}", "invalid"),
        ] {
            assert_eq!(
                check(name).1,
                json!({ "name": { "code": code } }),
                "{name:?}"
            );
        }
    }
}
