//! "Download your data" (Account › Profile): the copy of the own account's
//! data (`data_export`). Every route acts on the signed-in account; none
//! takes a copy's ID, so no other account's copy can even be named.
//!
//! - `GET auth/me/export`: `{export}` ([`export_json`]): `null` (none, also
//!   once it expired), `{state: "preparing", requested_at}` or
//!   `{state: "ready", requested_at, ready_at, expires_at, file, size}`
//!   (`file` the download's name, `size` in bytes).
//! - `POST auth/me/export` (`{id}`: the account the page shows; if the
//!   session belongs to another one by now, 409 `account_mismatch`): asks
//!   for a new copy, which replaces a ready one. 202 with `{export}` (being
//!   prepared); while one is being prepared 200 with it and nothing changes.
//!   At most [`REQUEST`]: five new copies per account and hour, then 429
//!   `rate_limited` with `Retry-After` (asking again while one is being
//!   prepared does not count and answers 200 past the limit too).
//! - `DELETE auth/me/export` (`{id}` as for `POST`): cancels the copy being
//!   prepared or deletes the ready one with its file; 200 `{export: null}`,
//!   also without a copy.
//! - `GET auth/me/export/download`: the ZIP file as an attachment; 404
//!   `not_found` without a ready copy.
//!
//! Audit and own log: `auth.export_request`, `auth.export_cancel`,
//! `auth.export_download` and `auth.export_delete` (category Sign-in, in the
//! own log under Profile); an expired copy goes without an entry.

use std::{io, time::Duration};

use axum::{
    Json, Router,
    body::Body,
    extract::State,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse as _, Response},
    routing::get,
};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::fs::File;

use super::{ApiError, JsonBody, backups::chunks};
use crate::{
    app::AppState,
    auth::{AuthUser, CurrentUser},
    client_ip::ClientIp,
    data_export,
    db::{
        self,
        repo::{
            audit_log::{self, Category, Entry},
            data_exports::{self, Export, Requested},
        },
    },
    rate_limit::{Key, Policy},
};

/// New copies per account: each one means work in the background, a notice
/// and a mail.
pub const REQUEST: Policy = Policy::rate("auth.export", 5, Duration::from_secs(60 * 60));

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/me/export", get(show).post(request).delete(remove))
        .route("/auth/me/export/download", get(download))
}

/// The copy as the page shows it; `null` without one.
pub fn export_json(export: Option<&Export>) -> Value {
    let Some(export) = export else {
        return json!({ "export": null });
    };
    let body = match &export.ready {
        None => json!({ "state": "preparing", "requested_at": export.requested_at }),
        Some(ready) => json!({
            "state": "ready",
            "requested_at": export.requested_at,
            "ready_at": ready.ready_at,
            "expires_at": ready.expires_at,
            "file": ready.file_name,
            "size": ready.size,
        }),
    };
    json!({ "export": body })
}

fn entry(action: &'static str, user: &AuthUser, ip: ClientIp) -> Entry {
    Entry::new(Category::Login, action)
        .actor(user)
        .ip(ip.0)
        .target(&user.id)
}

async fn show(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let export = db::call(&state.db, move |conn| {
        Ok(data_exports::get(conn, &user.id)?)
    })
    .await?;
    Ok(Json(export_json(export.as_ref())))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AccountBody {
    /// The account the page shows (its ID): if the session belongs to another
    /// account by now – another tab signed in someone else –, nothing
    /// happens: 409 `account_mismatch`.
    id: String,
}

fn same_account(body: &AccountBody, user: &AuthUser) -> Result<(), ApiError> {
    if body.id == user.id {
        Ok(())
    } else {
        Err(ApiError::rejected(StatusCode::CONFLICT, "account_mismatch"))
    }
}

async fn request(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<AccountBody>,
) -> Result<Response, ApiError> {
    same_account(&body, &user)?;
    let id = data_export::new_id()?;
    let limiter = state.limiter.clone();
    // Limit, request and count in one database job: once it has started it
    // runs to its end, so a new copy counts even if the client is gone by
    // then, and requests of the same account follow one another.
    let (requested, export) = db::call(&state.db, move |conn| {
        // Only a new copy counts. Asking again while one is being prepared
        // changes nothing, also past the limit: then that copy is the answer.
        let attempt = match limiter.reserve(&REQUEST, Key::User(user.id.clone())) {
            Ok(attempt) => attempt,
            Err(limited) => {
                let current = data_exports::get(conn, &user.id)?;
                return Ok(match current.filter(|export| export.ready.is_none()) {
                    Some(preparing) => Ok((Requested::Pending, Some(preparing))),
                    None => Err(limited),
                });
            }
        };
        let tx = conn.transaction()?;
        let requested = data_exports::request(&tx, &user.id, &id)?;
        if matches!(requested, Requested::New { .. }) {
            audit_log::insert(&tx, &entry("auth.export_request", &user, ip))?;
        }
        let export = data_exports::get(&tx, &user.id)?;
        tx.commit()?;
        if matches!(requested, Requested::New { .. }) {
            attempt.count();
            data_export::wake();
        }
        Ok(Ok((requested, export)))
    })
    .await??;
    let status = match requested {
        Requested::New { replaced } => {
            // The replaced copy's file goes now; should the client be gone
            // before this, the job woken above deletes it, as no copy names
            // it any more.
            if let Some(old) = replaced {
                remove_file(&state, &old);
            }
            StatusCode::ACCEPTED
        }
        Requested::Pending => StatusCode::OK,
    };
    Ok((status, Json(export_json(export.as_ref()))).into_response())
}

async fn remove(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<AccountBody>,
) -> Result<Json<Value>, ApiError> {
    same_account(&body, &user)?;
    let removed = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        let removed = data_exports::delete(&tx, &user.id)?;
        if let Some((export, expired)) = &removed {
            let action = match (&export.ready, expired) {
                (_, true) => None,
                (None, false) => Some("auth.export_cancel"),
                (Some(_), false) => Some("auth.export_delete"),
            };
            if let Some(action) = action {
                audit_log::insert(&tx, &entry(action, &user, ip))?;
            }
        }
        tx.commit()?;
        // The file goes below; should the client be gone before that, the
        // job deletes it, as no copy names it any more.
        if removed
            .as_ref()
            .is_some_and(|(export, _)| export.ready.is_some())
        {
            data_export::wake();
        }
        Ok(removed)
    })
    .await?;
    if let Some((export, _)) = removed
        && export.ready.is_some()
    {
        remove_file(&state, &export.id);
    }
    Ok(Json(export_json(None)))
}

/// Removes the file of a copy that is gone from the database; if that
/// fails, the job's next run does it.
fn remove_file(state: &AppState, id: &str) {
    if let Err(error) = state.exports.remove(id) {
        tracing::warn!("file of an account's data not deleted: {error}");
        data_export::wake();
    }
}

async fn download(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
) -> Result<Response, ApiError> {
    let id = user.id.clone();
    let ready = db::call(&state.db, move |conn| Ok(data_exports::get(conn, &id)?))
        .await?
        .and_then(|export| export.ready.map(|ready| (export.id, ready)));
    let Some((export_id, ready)) = ready else {
        return Err(ApiError::NotFound);
    };
    let file = match File::open(state.exports.path(&export_id)).await {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            // Gone from the disk (restored data directory): the job forgets it.
            data_export::wake();
            return Err(ApiError::NotFound);
        }
        Err(error) => return Err(anyhow::Error::from(error).into()),
    };
    let size = file.metadata().await.map_err(anyhow::Error::from)?.len();
    db::call(&state.db, move |conn| {
        audit_log::insert(conn, &entry("auth.export_download", &user, ip))?;
        Ok(())
    })
    .await?;
    Ok((
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/zip"),
            ),
            (header::CONTENT_LENGTH, HeaderValue::from(size)),
            (header::CONTENT_DISPOSITION, disposition(&ready.file_name)),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        Body::from_stream(chunks(file)),
    )
        .into_response())
}

/// `attachment` with the name: plain for every client (letters outside ASCII
/// as `_`), in full as `filename*` (RFC 6266).
fn disposition(file_name: &str) -> HeaderValue {
    let plain: String = file_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let encoded: String = file_name
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_') {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    HeaderValue::from_str(&format!(
        "attachment; filename=\"{plain}\"; filename*=UTF-8''{encoded}"
    ))
    .unwrap_or_else(|_| HeaderValue::from_static("attachment"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_attachment_names_the_file_for_every_client() {
        assert_eq!(
            disposition("roedy-hub-max-example.zip"),
            "attachment; filename=\"roedy-hub-max-example.zip\"; \
             filename*=UTF-8''roedy-hub-max-example.zip"
        );
        assert_eq!(
            disposition("roedy-hub-zoë.zip"),
            "attachment; filename=\"roedy-hub-zo_.zip\"; filename*=UTF-8''roedy-hub-zo%C3%AB.zip"
        );
    }

    #[test]
    fn the_state_shows_what_the_page_needs() {
        let preparing = Export {
            id: "0123456789abcdef0123456789abcdef".into(),
            requested_at: "2026-12-13T10:00:00.000Z".into(),
            ready: None,
        };
        assert_eq!(
            export_json(Some(&preparing)),
            json!({ "export": { "state": "preparing", "requested_at": "2026-12-13T10:00:00.000Z" } })
        );
        let ready = Export {
            ready: Some(data_exports::Ready {
                ready_at: "2026-12-13T10:01:00.000Z".into(),
                expires_at: "2026-12-20T10:01:00.000Z".into(),
                file_name: "roedy-hub-max-example.zip".into(),
                size: 2048,
            }),
            ..preparing
        };
        assert_eq!(
            export_json(Some(&ready)),
            json!({ "export": {
                "state": "ready",
                "requested_at": "2026-12-13T10:00:00.000Z",
                "ready_at": "2026-12-13T10:01:00.000Z",
                "expires_at": "2026-12-20T10:01:00.000Z",
                "file": "roedy-hub-max-example.zip",
                "size": 2048,
            } })
        );
        assert_eq!(export_json(None), json!({ "export": null }));
    }
}
