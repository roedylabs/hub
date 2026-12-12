//! "Forgot password" and "Reset password" (steps of the sign-in page).
//!
//! - `POST auth/password/forgot` (`{email}`): always answers the same (202),
//!   whether the account exists or not. Lookup and mail run in the
//!   background, so the response time does not give anything away either.
//!   Only active accounts get a link (template `reset`, 60 minutes, single
//!   use); a new one replaces the previous one.
//! - `GET auth/password/reset/:token`: checks the link without using it up
//!   (`{email}` of the account, for password managers), so the page behind
//!   it says at once when it has expired, was used or is unknown (422
//!   `invalid_token`, unknown ones count towards the limit per IP).
//! - `POST auth/password/reset/:token` (`{password}`): new password
//!   according to the policy. Ends all sessions and access tokens, discards
//!   open links from mails and triggers "Password changed" (event and mail
//!   `security_password`). It does not sign in – afterwards sign in with the
//!   new password and, with multi-factor, a code; a sign-in lockout after
//!   wrong passwords is lifted.
//!
//! An administrator's "Password link" (`POST users/:id/password-link`,
//! `api::users`) creates the same kind of link; it is checked and used here.
//!
//! Taken over from Roedy Mail (`crates/server/src/api/password.rs`).

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    ApiError, FieldErrors, JsonBody,
    auth::{self, LOGIN_ACCOUNT, LOGIN_SUCCESS},
    me::{REAUTH_SUCCESS, check_email, check_new_password},
};
use crate::{
    app::AppState,
    auth::session::Token,
    client_ip::ClientIp,
    db::{
        self,
        repo::{
            self, access_tokens,
            audit_log::{self, Category, Entry},
            events::Reason,
            password_resets::{self, Lookup},
            sessions, users,
        },
    },
    mailer::{delivery::Delivery, templates::Reset},
    notices::{self, Outbox, Security},
    rate_limit::{Key, Policy},
    settings,
};

/// "Forgot password" requests per client IP: ten at once, then one every
/// six minutes.
const FORGOT_IP: Policy = Policy::rate("auth.forgot.ip", 10, Duration::from_secs(60 * 60));
/// Mails per entered address: five at once, then one every twelve minutes.
/// Beyond that, silently no mail goes out – a separate response would reveal
/// that the account exists.
const FORGOT_ACCOUNT: Policy = Policy::rate("auth.forgot.account", 5, Duration::from_secs(60 * 60));
/// Unknown tokens from mail links per client IP (password reset, email
/// confirmation): ten in 15 minutes, then a 15-minute lockout. A 256-bit
/// token cannot be guessed anyway; the limit keeps load and audit log small.
pub const LINK_IP: Policy = Policy::lockout(
    "auth.link.ip",
    10,
    Duration::from_secs(15 * 60),
    Duration::from_secs(15 * 60),
);

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/password/forgot", post(forgot))
        .route("/auth/password/reset/{token}", get(check).post(reset))
}

fn invalid_token() -> ApiError {
    ApiError::rejected(StatusCode::UNPROCESSABLE_ENTITY, "invalid_token")
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ForgotBody {
    email: String,
}

/// "Send link": always 202, without revealing whether the account exists.
async fn forgot(
    State(state): State<AppState>,
    ip: ClientIp,
    JsonBody(body): JsonBody<ForgotBody>,
) -> Result<StatusCode, ApiError> {
    let email = body.email.trim().to_owned();
    let mut errors = FieldErrors::default();
    check_email(&mut errors, "email", &email);
    if !errors.is_empty() {
        return Err(errors.into_error());
    }
    state.limiter.acquire(&FORGOT_IP, Key::Ip(ip.network()))?;
    let worker = state.clone();
    state.background.spawn(async move {
        if let Err(error) = send_reset(&worker, email, ip).await {
            tracing::warn!("password reset link not sent: {error:#}");
        }
    });
    Ok(StatusCode::ACCEPTED)
}

/// Creates a link for an active account and sends it; without account,
/// system mail or public URL nothing goes out (log).
async fn send_reset(state: &AppState, email: String, ip: ClientIp) -> anyhow::Result<()> {
    // Lowercased like `COLLATE NOCASE` (ASCII only), which the lookup
    // compares with: other spellings of the same address share the counter,
    // foreign characters like `K` (Kelvin) do not use it up.
    let key = Key::User(format!("forgot:{}", email.to_ascii_lowercase()));
    if state.limiter.acquire(&FORGOT_ACCOUNT, key).is_err() {
        tracing::info!(ip = %ip.0, "forgot password: limit per address reached, no mail");
        return Ok(());
    }
    let delivery = match Delivery::prepare(state).await? {
        Ok(delivery) => delivery,
        Err(why) => {
            tracing::warn!(?why, "forgot password: no system mail, no link");
            return Ok(());
        }
    };
    let token = Token::generate()?;
    let hash = token.hash();
    let found = db::call(&state.db, move |conn| {
        let Some(user) = users::find_active_by_email(conn, &email)? else {
            return Ok(None);
        };
        let tx = conn.transaction()?;
        let format = settings::format_of(&tx, &user.id)?;
        password_resets::insert(&tx, &user.id, &hash)?;
        audit_log::insert(
            &tx,
            &Entry::new(Category::Login, "auth.password_forgot")
                .actor_profile(&user)
                .target(&user.id)
                .ip(ip.0),
        )?;
        tx.commit()?;
        Ok(Some((user, format)))
    })
    .await?;
    let Some((user, format)) = found else {
        tracing::info!(ip = %ip.0, "forgot password: no active account, no mail");
        return Ok(());
    };
    // If sending fails, nobody knows the link; it simply expires.
    let _ = delivery
        .send(state, &format, |ctx| {
            Reset {
                to: &user.email,
                name: &user.display_name,
                token: token.as_str(),
            }
            .render(ctx)
        })
        .await?;
    Ok(())
}

/// The page behind the link: whether it still works, and for which address.
/// Neither uses it up nor counts a valid or spent one towards the limit.
async fn check(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Result<Json<Value>, ApiError> {
    super::require_requested_with(&headers)?;
    let attempt = state.limiter.reserve(&LINK_IP, Key::Ip(ip.network()))?;
    let Some(token) = Token::parse(&token) else {
        attempt.count();
        return Err(invalid_token());
    };
    let hash = token.hash();
    // `None`: unknown; `Some(None)`: expired, used or the account locked meanwhile.
    let found = db::call(&state.db, move |conn| {
        Ok(match password_resets::lookup(conn, &hash)? {
            Lookup::Unknown => None,
            Lookup::Spent => Some(None),
            Lookup::Valid { user_id } => {
                Some(users::credentials_by_id(conn, &user_id)?.map(|c| c.user.email))
            }
        })
    })
    .await?;
    match found {
        None => {
            attempt.count();
            Err(invalid_token())
        }
        Some(None) => Err(invalid_token()),
        Some(Some(email)) => Ok(Json(json!({ "email": email }))),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ResetBody {
    password: String,
}

/// "Set password" with the link from the mail. An unknown, expired or
/// already used link is 422 `invalid_token` (only unknown ones count towards
/// the limit per IP); the policy checks the password only with a valid link.
/// Requests with the same link run one after another.
async fn reset(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    Path(token): Path<String>,
    JsonBody(body): JsonBody<ResetBody>,
) -> Result<Json<Value>, ApiError> {
    let attempt = state.limiter.reserve(&LINK_IP, Key::Ip(ip.network()))?;
    let Some(token) = Token::parse(&token) else {
        attempt.count();
        return Err(invalid_token());
    };
    let hash = token.hash();
    // One request per link at a time: a valid link costs at most one
    // password hash, also when the same link is sent many times at once –
    // after the first one it is used up before the next one hashes.
    let key: String = hash.iter().map(|b| format!("{b:02x}")).collect();
    let lock = state.reset_locks.lock(&key).await;
    match db::call(&state.db, move |conn| {
        Ok(password_resets::lookup(conn, &hash)?)
    })
    .await?
    {
        Lookup::Unknown => {
            attempt.count();
            return Err(invalid_token());
        }
        Lookup::Spent => return Err(invalid_token()),
        Lookup::Valid { .. } => drop(attempt),
    }
    let mut errors = FieldErrors::default();
    check_new_password(&mut errors, "password", &body.password);
    if !errors.is_empty() {
        return Err(errors.into_error());
    }

    let device = auth::device(&headers);
    // Hashing, redeeming and the limits in a separate task that keeps the
    // link's lock until the link is used up – also when the client drops
    // the request while the hash runs.
    let worker = state.clone();
    let password = body.password;
    let done = tokio::spawn(async move {
        let _lock = lock;
        let new_hash = worker.hasher.hash(&password).await?;
        let mailer = worker.clone();
        let done = db::call(&worker.db, move |conn| {
            let tx = conn.transaction()?;
            // Used up only now: two concurrent requests set a password only
            // once, an account locked in the meantime none at all.
            let Some(user_id) = password_resets::redeem(&tx, &hash)? else {
                return Ok(None);
            };
            let Some(user) = users::credentials_by_id(&tx, &user_id)?.map(|c| c.user) else {
                return Ok(None);
            };
            users::set_password(&tx, &user.id, &new_hash)?;
            let ended = sessions::delete_for_user(&tx, &user.id, None, Reason::PasswordChanged)?;
            // A reset may follow a takeover: the account's tokens end too.
            let tokens = access_tokens::delete_for_user(&tx, &user.id)?;
            repo::discard_links(&tx, &user.id)?;
            let mut outbox = Outbox::default();
            let event = Security::PasswordChanged {
                device,
                reset: true,
            };
            notices::security(&tx, &mut outbox, (&user).into(), event)?;
            audit_log::insert(
                &tx,
                &Entry::new(Category::Login, "auth.password_reset")
                    .actor_profile(&user)
                    .target(&user.id)
                    .ip(ip.0)
                    .details(json!({ "sessions_ended": ended, "tokens_ended": tokens })),
            )?;
            tx.commit()?;
            outbox.send(&mailer);
            Ok(Some((user, ended)))
        })
        .await?;
        let Some((user, ended)) = done else {
            return Err(invalid_token());
        };
        worker.end_user_sessions(&user.id, None);
        // Often the reason for the reset: with the new password, sign-in
        // should work right away. The limits for successes end too, for
        // sign-in as in the session: if someone used them up with the old
        // password, it no longer fits now, and their sessions are ended. The
        // lockout for wrong codes stays – the link from the mail does not
        // replace the second factor.
        let key = auth::login_key(&user.email);
        worker.limiter.reset(&LOGIN_ACCOUNT, &key);
        worker.limiter.reset(&LOGIN_SUCCESS, &key);
        worker
            .limiter
            .reset(&REAUTH_SUCCESS, &Key::User(user.id.clone()));
        Ok(ended)
    })
    .await
    .map_err(|error| anyhow::anyhow!("password reset aborted: {error}"))??;
    Ok(Json(json!({ "status": "ok", "sessions_ended": done })))
}
