//! Passkeys under Settings › Security (`auth::webauthn`).
//!
//! - `GET auth/passkeys`: the user's passkeys.
//! - `POST auth/passkeys/options` (`{password, code?, code_app?}`): password,
//!   and with an authenticator app its code, like any change of the sign-in;
//!   answers the options for `navigator.credentials.create()` (`publicKey`)
//!   with a challenge for five minutes in this session.
//! - `POST auth/passkeys` (`{credential, name?}`): the browser's answer
//!   (`PublicKeyCredential.toJSON()`); checked, stored, reported
//!   (`security_passkey`).
//! - `DELETE auth/passkeys/:id` (`{password, code?, code_app?}`): removes a
//!   passkey, reported likewise.
//!
//! A passkey is a sign-in of its own, besides password and authenticator
//! app – it never replaces them: password and, once set up, the app remain.
//! Errors: 422 `passkey_invalid` (the answer does not check out, or its
//! challenge expired or belongs to another session), 409 `passkey_exists`
//! (this authenticator is already registered).

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{delete, get, post},
};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    ApiError, FieldErrors, JsonBody, auth,
    me::{Guard, Reauth, check_code, check_current_password},
    mfa::check_name,
};
use crate::{
    app::AppState,
    auth::{
        AuthUser, CurrentUser,
        webauthn::{self, Ceremony, RegistrationJson, User},
    },
    client_ip::ClientIp,
    db::{
        self,
        repo::{
            audit_log::{self, Category, Entry},
            passkeys::{self, NewPasskey},
            totp_devices,
        },
    },
    notices::{self, Outbox, Security},
    settings,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/passkeys", get(list).post(add))
        .route("/auth/passkeys/options", post(options))
        .route("/auth/passkeys/{id}", delete(remove))
}

/// The user's passkeys as `GET auth/passkeys` lists them (also in the copy
/// of the account's data): `provider` names the password manager or platform
/// when known, `synced` whether it is backed up there.
pub(crate) fn overview(conn: &Connection, user_id: &str) -> anyhow::Result<Value> {
    let passkeys: Vec<Value> = passkeys::list(conn, user_id)?
        .into_iter()
        .map(|p| {
            json!({
                "id": p.id,
                "name": p.name,
                "provider": webauthn::provider(&p.aaguid),
                "synced": p.backup_eligible,
                "created_at": p.created_at,
                "last_used_at": p.last_used_at,
            })
        })
        .collect();
    Ok(json!({ "passkeys": passkeys }))
}

async fn list(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let overview = db::call(&state.db, move |conn| overview(conn, &user.id)).await?;
    Ok(Json(overview))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct VerifyBody {
    password: String,
    /// Required while an authenticator app is set up.
    code: Option<String>,
    /// The app the code comes from (ID); without it any of the user's apps.
    code_app: Option<String>,
}

/// Password and, with multi-factor on, a code of one of the user's apps;
/// with the state of the check and the user's confirmed apps (IDs) as of
/// before it, for [`second_factor`].
async fn verify(
    state: &AppState,
    user: &AuthUser,
    body: VerifyBody,
) -> Result<(Guard, Vec<String>), ApiError> {
    let id = user.id.clone();
    let apps = db::call(&state.db, move |conn| confirmed_apps(conn, &id)).await?;
    let mut errors = FieldErrors::default();
    check_current_password(&mut errors, "password", &body.password);
    let code = check_code(&mut errors, !apps.is_empty(), body.code.as_deref());
    if !errors.is_empty() {
        return Err(errors.into_error());
    }
    let reauth = Reauth::password(state, user, &body.password).await?;
    let guard = match code {
        Some(code) => reauth.totp(state, user, code, body.code_app).await?,
        None => reauth.guard(),
    };
    Ok((guard, apps))
}

fn confirmed_apps(conn: &Connection, user_id: &str) -> anyhow::Result<Vec<String>> {
    Ok(totp_devices::list(conn, user_id)?
        .into_iter()
        .map(|device| device.id)
        .collect())
}

/// How the user's authenticator apps compare with `apps`, those before the
/// check.
#[derive(Debug, PartialEq)]
enum SecondFactor {
    /// One of them is still set up, or there were and are none.
    Unchanged,
    /// Only apps the check did not know: one added after a check without
    /// code, or the second factor reset and a new app set up – a code from
    /// it was not part of the check.
    CodeRequired,
    /// None any more (removed, or the second factor reset).
    Removed,
}

fn second_factor(
    conn: &Connection,
    user_id: &str,
    apps: &[String],
) -> anyhow::Result<SecondFactor> {
    let now = confirmed_apps(conn, user_id)?;
    Ok(if now.iter().any(|id| apps.contains(id)) {
        SecondFactor::Unchanged
    } else if !now.is_empty() {
        SecondFactor::CodeRequired
    } else if apps.is_empty() {
        SecondFactor::Unchanged
    } else {
        SecondFactor::Removed
    })
}

fn code_required() -> ApiError {
    let mut errors = FieldErrors::default();
    errors.code("code", "required");
    errors.into_error()
}

/// "Add passkey", first step: after password (and code) the options for the
/// browser, which then asks for fingerprint, face or device PIN.
async fn options(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    JsonBody(body): JsonBody<VerifyBody>,
) -> Result<Json<Value>, ApiError> {
    // Before the check: a reset from now on ends the registration.
    let mark = state.ceremonies.mark();
    let (guard, apps) = verify(&state, &user, body).await?;
    let challenge = state
        .ceremonies
        .start(Ceremony::Register {
            user_id: user.id.clone(),
            session_id: user.session_id.clone(),
            password_changed_at: guard.password_changed_at().to_owned(),
            apps,
            mark,
        })?
        .ok_or(ApiError::Busy)?;
    let id = user.id.clone();
    let exclude = db::call(&state.db, move |conn| Ok(passkeys::credentials(conn, &id)?)).await?;
    let exclude: Vec<(Vec<u8>, Vec<String>)> = exclude
        .into_iter()
        .map(|(credential_id, transports)| {
            (
                credential_id,
                serde_json::from_str(&transports).unwrap_or_default(),
            )
        })
        .collect();
    let options = webauthn::creation_options(
        &state.relying_party,
        &state.issuer(),
        &challenge,
        &User {
            id: &user.id,
            email: &user.email,
            display_name: &user.display_name,
        },
        &exclude,
    );
    Ok(Json(json!({ "publicKey": options })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AddBody {
    credential: RegistrationJson,
    /// Empty: the password manager's name, or the device's.
    name: Option<String>,
}

pub(super) fn passkey_invalid() -> ApiError {
    ApiError::rejected(StatusCode::UNPROCESSABLE_ENTITY, "passkey_invalid")
}

/// The name when none is given: the password manager or platform if known,
/// otherwise the device ("Firefox on Linux"); from the second one with the
/// same name with a number.
fn default_name(provider: Option<&str>, device: &str, existing: &[String]) -> String {
    let base = provider.unwrap_or(device);
    let name = |n: usize| match n {
        0 => base.to_owned(),
        n => format!("{base} {}", n + 1),
    };
    (0..)
        .map(name)
        .find(|candidate| !existing.contains(candidate))
        .expect("infinitely many candidates")
}

/// "Add passkey", second step: the browser's answer for this session's
/// challenge. Stored with a notice and an audit entry in one transaction.
async fn add(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    headers: HeaderMap,
    JsonBody(body): JsonBody<AddBody>,
) -> Result<Json<Value>, ApiError> {
    let mut errors = FieldErrors::default();
    let name = check_name(&mut errors, body.name.as_deref());
    if !errors.is_empty() {
        return Err(errors.into_error());
    }
    let answer = body
        .credential
        .check(&state.relying_party)
        .map_err(|_| passkey_invalid())?;
    // The challenge is used up either way.
    let (guard, apps, mark) = match state.ceremonies.take(answer.client.challenge()) {
        Some(Ceremony::Register {
            user_id,
            session_id,
            password_changed_at,
            apps,
            mark,
        }) if user_id == user.id && session_id == user.session_id => {
            (Guard::at(&password_changed_at), apps, mark)
        }
        _ => return Err(passkey_invalid()),
    };
    let origin = auth::origin(&state, &headers, ip);
    let device = auth::device(&headers);
    let worker = state.clone();
    let result = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if let Err(stale) = guard.check(&tx, &user)? {
            return Ok(Err(stale.into()));
        }
        // A reset of the second factor since the check ends its
        // authorization, also if a new app is set up by now: noted by the
        // reset's job right after its commit, so seen here if it came
        // first – otherwise the reset removes this passkey too. `mark` was
        // read before the check, so a reset during it counts as well.
        if worker.ceremonies.discarded_since(&user.id, mark) {
            return Ok(Err(passkey_invalid()));
        }
        match second_factor(&tx, &user.id, &apps)? {
            SecondFactor::Unchanged => {}
            SecondFactor::CodeRequired => return Ok(Err(code_required())),
            SecondFactor::Removed => return Ok(Err(passkey_invalid())),
        }
        let new = &answer.registration;
        if passkeys::by_credential_id(&tx, &new.credential_id)?.is_some() {
            return Ok(Err(ApiError::rejected(
                StatusCode::CONFLICT,
                "passkey_exists",
            )));
        }
        let name = match name {
            Some(name) => name,
            None => {
                let existing: Vec<String> = passkeys::list(&tx, &user.id)?
                    .into_iter()
                    .map(|p| p.name)
                    .collect();
                let lang = settings::lang_of(&tx, &user.id)?;
                default_name(
                    webauthn::provider(&new.aaguid),
                    &device.label(lang),
                    &existing,
                )
            }
        };
        let id = db::new_id()?;
        passkeys::insert(
            &tx,
            &NewPasskey {
                id: &id,
                user_id: &user.id,
                credential_id: &new.credential_id,
                public_key: &new.public_key,
                alg: new.alg,
                sign_count: new.sign_count,
                transports: &serde_json::to_string(&answer.transports)?,
                aaguid: &new.aaguid,
                backup_eligible: new.backup_eligible,
                name: &name,
            },
        )?;
        let mut outbox = Outbox::default();
        let event = Security::PasskeyAdded {
            name: &name,
            at: (&origin).into(),
        };
        notices::security_for(&tx, &mut outbox, &user.id, event)?;
        audit_log::insert(
            &tx,
            &Entry::new(Category::Login, "auth.passkey_add")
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
    Ok(Json(result?))
}

/// "Remove passkey": confirmed with password (and code).
async fn remove(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    headers: HeaderMap,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<VerifyBody>,
) -> Result<Json<Value>, ApiError> {
    let (user_id, passkey_id) = (user.id.clone(), id.clone());
    let exists = db::call(&state.db, move |conn| {
        Ok(passkeys::name(conn, &user_id, &passkey_id)?.is_some())
    })
    .await?;
    if !exists {
        return Err(ApiError::NotFound);
    }
    let (guard, apps) = verify(&state, &user, body).await?;
    let origin = auth::origin(&state, &headers, ip);
    let worker = state.clone();
    let result = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if let Err(stale) = guard.check(&tx, &user)? {
            return Ok(Err(stale.into()));
        }
        // Without apps now, removing a passkey needs no code.
        if second_factor(&tx, &user.id, &apps)? == SecondFactor::CodeRequired {
            return Ok(Err(code_required()));
        }
        let Some(name) = passkeys::delete(&tx, &user.id, &id)? else {
            return Ok(Err(ApiError::NotFound));
        };
        let mut outbox = Outbox::default();
        let event = Security::PasskeyRemoved {
            name: &name,
            at: (&origin).into(),
        };
        notices::security_for(&tx, &mut outbox, &user.id, event)?;
        audit_log::insert(
            &tx,
            &Entry::new(Category::Login, "auth.passkey_remove")
                .actor(&user)
                .ip(ip.0)
                .target(&id)
                .details(json!({ "name": name })),
        )?;
        let overview = overview(&tx, &user.id)?;
        tx.commit()?;
        outbox.send(&worker);
        Ok(Ok(overview))
    })
    .await?;
    Ok(Json(result?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::users::{
        Role,
        tests::{add, conn},
    };

    #[test]
    fn a_check_applies_while_one_of_its_apps_remains() {
        let conn = conn();
        let user = add(&conn, "max@example.com", Role::User);
        let state = |apps: &[&str]| {
            let apps: Vec<String> = apps.iter().map(|a| (*a).to_owned()).collect();
            second_factor(&conn, &user, &apps).unwrap()
        };
        assert_eq!(state(&[]), SecondFactor::Unchanged);
        totp_devices::insert_confirmed(&conn, "a1", &user, "Phone", b"s", 0).unwrap();
        // Set up after a check without code.
        assert_eq!(state(&[]), SecondFactor::CodeRequired);
        assert_eq!(state(&["a1"]), SecondFactor::Unchanged);
        totp_devices::insert_confirmed(&conn, "a2", &user, "Tablet", b"s", 0).unwrap();
        assert_eq!(state(&["a1"]), SecondFactor::Unchanged);
        // Reset, then a new app: the check knew none of them.
        totp_devices::delete_all(&conn, &user).unwrap();
        assert_eq!(state(&["a1", "a2"]), SecondFactor::Removed);
        totp_devices::insert_confirmed(&conn, "a3", &user, "Phone", b"s", 0).unwrap();
        assert_eq!(state(&["a1", "a2"]), SecondFactor::CodeRequired);
    }

    #[test]
    fn default_names_follow_the_provider_or_device() {
        let names = |list: &[&str]| list.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(
            default_name(Some("1Password"), "Firefox on Linux", &[]),
            "1Password"
        );
        assert_eq!(
            default_name(None, "Firefox on Linux", &names(&["Firefox on Linux"])),
            "Firefox on Linux 2"
        );
        assert_eq!(
            default_name(
                Some("Bitwarden"),
                "x",
                &names(&["Bitwarden", "Bitwarden 2"])
            ),
            "Bitwarden 3"
        );
    }
}
