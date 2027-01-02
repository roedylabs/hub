//! Sign-in and sign-out.
//!
//! - `POST auth/login` (`{login, password, remember?}`): `login` is the
//!   email address. Without an authenticator app, signed in right away
//!   (`status: ok` with the session cookie), otherwise `status:
//!   totp_required` with the intermediate step in the cookie
//!   `__Host-roedy_hub_mfa` (`auth::challenge`, five minutes) and the
//!   account's apps to choose from (`devices`: `id`, `name`, `last_used_at`
//!   – the last accepted code, else the confirmation –, oldest first).
//! - `POST auth/totp` (`{code, code_app}`: the code and the ID of the app it
//!   comes from, checked against that app only; an unknown or another
//!   account's ID is a wrong code) and `POST auth/recovery` (`{code}`,
//!   recovery code) complete the sign-in.
//! - `POST auth/passkey/options` and `POST auth/passkey` (`{credential,
//!   remember?}`): sign-in with a passkey (`auth::webauthn`), which counts
//!   as a full sign-in with two factors (possession and fingerprint, face or
//!   PIN) and needs no code. Where the organization requires multi-factor
//!   and the account has no authenticator app yet, the passkey does not
//!   count for it: `status: totp_setup_required` as after the password.
//!   Errors: `passkey_unknown` (the passkey is not
//!   registered here, perhaps removed), `passkey_invalid` (the answer does
//!   not check out or its challenge expired), `account_suspended` (the
//!   passkey is right, the account suspended).
//! - An account the organization requires multi-factor for
//!   (`auth::policy`) without an authenticator app gets `status:
//!   totp_setup_required` instead, with a setup step in the same cookie
//!   (15 minutes): `POST auth/totp/setup` creates a key (`{id, secret,
//!   uri}`, in place of an earlier one), `POST auth/totp/setup/verify`
//!   (`{id, name?, code}`) adds the app, creates the recovery codes and
//!   signs in – the response carries them once (`recovery_codes`). A wrong
//!   code counts like one of the second step; without the key 422
//!   `totp_required`; an invalid name 422 with its field error. If that
//!   response got lost, the same request again (same `id` and `code`, with
//!   the step's cookie or the new session's) gets the same answer for five
//!   minutes, while the codes are still the account's: no new codes, no new
//!   session (`auth::challenge`, [`Replay`]).
//! - That session stays restricted until the user confirms the codes
//!   (Continue): `POST auth/totp/setup/confirm` (`{id}`, the app's `id` from
//!   the setup) → 204, a full session from then on. Until then it opens
//!   nothing but this, sign-out and a new sign-in (`auth::extract`; `GET
//!   session` and every other endpoint answer 401 `codes_unconfirmed`, the
//!   gateway forwards without identity) and ends after 30 minutes
//!   (`sessions::CODES_WINDOW`). Bound to the setup that showed the codes: a
//!   session waiting for another app's codes (another tab's sign-in in this
//!   browser) or one that has ended gets 422 `login_expired`, without a
//!   session 401. The same request again after a lost answer gets 204.
//! - `POST auth/logout` ends the session (docs/app-contract.md › Signing
//!   out).
//!
//! Errors are domain errors (422), never 401: `invalid_credentials` (wrong
//! password or unknown account – the same answer, also for a suspended
//! account with a wrong password, so it reveals neither whether an account
//! exists nor whether it is suspended), `account_suspended` (the password or
//! the passkey was right, but the account is suspended: said only then, so
//! nobody learns it without the first factor; before the code is asked for,
//! without a session, and it uses up no attempt), `invalid_code`, `code_used`
//! (code already used, does not count towards the limit) and `login_expired`
//! (intermediate step expired or no longer valid, enter the password again);
//! limits as 429 `rate_limited`.
//! `invalid_credentials`, `invalid_code` and `code_used` carry `remaining`,
//! the attempts left before the lock ("4 attempts left"); the last wrong one
//! answers 429 at once, like the lock itself, with the longest wait of the
//! limits that apply.
//!
//! A sign-in as another account ends the browser's previous session. A
//! sign-in as the same account (`/login?reauth=1`, docs/app-contract.md ›
//! Fresh sign-in) keeps the session and its ID and only renews `auth_time`,
//! so the apps keep what they bound to the session.
//!
//! A sign-in from a device the account has not used before sends "New
//! sign-in" (`security_login`), one with a recovery code "Recovery code
//! used" (`security_recovery_used`, which then also names a new device).
//!
//! Taken over from Roedy Mail (`crates/server/src/api/auth.rs`) without
//! maintenance mode.

use std::{sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse as _, Response},
    routing::post,
};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{ApiError, FieldErrors, JsonBody};
use crate::{
    app::AppState,
    auth::{
        AnySession, AuthUser, CurrentUser,
        challenge::{self, Challenge, Claim, Replay, Ticket},
        device::Device,
        policy,
        recovery::{self, Redeem},
        session::{self, Origin},
        totp::{self, Check, Confirm},
        webauthn::{self, AssertionJson, Ceremony, Stored},
    },
    client_ip::ClientIp,
    crypto::SecretKey,
    db::{
        self,
        repo::{
            audit_log::{self, Category, Entry},
            events::Reason,
            known_devices, passkeys, recovery_codes, sessions, totp_devices,
            users::{self, Credentials, Profile, Role, Since},
        },
    },
    notices::{self, Outbox, Security},
    rate_limit::{Key, Limited, Policy},
};

/// Failed attempts per client IP (IPv6 per /64): 20 at once, then one every
/// 30 s. Counts passwords and codes.
const LOGIN_IP: Policy = Policy::rate("auth.login.ip", 20, Duration::from_secs(10 * 60));
/// Wrong passwords per spelling of the login ([`login_key`], also for
/// unknown input): ten in 15 minutes, then a five-minute lockout.
pub(super) const LOGIN_ACCOUNT: Policy = Policy::lockout(
    "auth.login.account",
    10,
    Duration::from_secs(15 * 60),
    Duration::from_secs(5 * 60),
);
/// Correct passwords per spelling ([`login_key`]): ten at once, then one
/// every 90 s. Only checked before the hash, so that a sign-in loop does not
/// tie up Argon2 for everyone (503 `busy`), and counted only after a correct
/// password. Failed attempts do not touch it: a reservation per attempt would
/// let concurrent failed attempts bump into the owner's successes and so
/// reveal the account. How many sign-ins run at once is already limited by
/// [`LOGIN_ACCOUNT`] (ten per spelling).
pub(super) const LOGIN_SUCCESS: Policy =
    Policy::rate("auth.login.success", 10, Duration::from_secs(15 * 60));
/// Wrong codes per account in the second step: five in 15 minutes, then a
/// 15-minute lockout (RFC 6238, 5.2: limit guessing).
const LOGIN_CODE: Policy = Policy::lockout(
    "auth.login.code",
    5,
    Duration::from_secs(15 * 60),
    Duration::from_secs(15 * 60),
);

/// Challenges for a sign-in with a passkey per client IP (IPv6 per /64): 30
/// at once, then one every 20 s – the sign-in page asks for one when it
/// opens and again when one expires.
const PASSKEY_OPTIONS_IP: Policy =
    Policy::rate("auth.passkey.options.ip", 30, Duration::from_secs(10 * 60));

/// Longest email address.
const MAX_LOGIN: usize = 254;
/// Argon2 handles any length; no password needs more (also for setup and
/// "change password").
pub const MAX_PASSWORD: usize = 1024;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/login", post(login))
        .route("/auth/totp", post(totp_step))
        .route("/auth/recovery", post(recovery_step))
        .route("/auth/passkey/options", post(passkey_options))
        .route("/auth/passkey", post(passkey_step))
        .route("/auth/totp/setup", post(setup_key))
        .route("/auth/totp/setup/verify", post(setup_verify))
        .route("/auth/totp/setup/confirm", post(setup_confirm))
        .route("/auth/logout", post(logout))
}

/// User in responses (sign-in, setup, `auth/me`).
pub fn user_json(user: &AuthUser) -> Value {
    json!({
        "id": user.id,
        "email": user.email,
        "display_name": user.display_name,
        "role": user.role.as_str(),
    })
}

/// Origin of the request with the ID of the device ([`Device::hash`]) and
/// the place from GeoIP (if on).
pub fn origin(state: &AppState, headers: &HeaderMap, ip: ClientIp) -> Origin {
    Origin {
        place: state.place(ip.0),
        ..Origin::new(headers, ip.0, &state.secrets)
    }
}

/// Device of the request, for the security notices.
pub fn device(headers: &HeaderMap) -> Device {
    Device::parse(session::user_agent(headers).as_deref())
}

fn rejected(code: &'static str) -> ApiError {
    ApiError::rejected(StatusCode::UNPROCESSABLE_ENTITY, code)
}

/// Key of [`LOGIN_ACCOUNT`]: the input normalized the way
/// `users::find_for_login` searches (`users::normalize_login`). Equal keys
/// thus mean exactly "the same account or the same unknown input".
pub(super) fn login_key(login: &str) -> Key {
    Key::User(format!("login:{}", users::normalize_login(login)))
}

pub fn invalid_code() -> ApiError {
    rejected("invalid_code")
}

pub fn code_used() -> ApiError {
    rejected("code_used")
}

fn login_expired() -> ApiError {
    rejected("login_expired")
}

/// The first factor was right, but the account is suspended. Never the
/// answer to a wrong password or an unknown account ([`wrong_credentials`]).
fn account_suspended() -> ApiError {
    rejected("account_suspended")
}

/// The setup step's key is missing: create one first.
fn totp_required() -> ApiError {
    rejected("totp_required")
}

/// Attempts left before the next lock: the smallest allowance of the rules.
/// Any rule without one answers 429 with the longest wait among them, as
/// the next attempt would.
fn attempts_left(state: &AppState, rules: &[(&Policy, Key)]) -> Result<u32, Limited> {
    let mut left = u32::MAX;
    let mut wait: Option<Limited> = None;
    for (policy, key) in rules {
        match state.limiter.remaining(policy, key) {
            Ok(n) => left = left.min(n),
            Err(limited) => {
                if wait.is_none_or(|w| limited.retry_after > w.retry_after) {
                    wait = Some(limited);
                }
            }
        }
    }
    wait.map_or(Ok(left), Err)
}

/// `invalid_credentials` with the attempts left for this spelling and IP
/// address (known and unknown input alike, so it reveals nothing).
fn wrong_credentials(state: &AppState, ip: ClientIp, key: Key) -> ApiError {
    let rules = [(&LOGIN_IP, Key::Ip(ip.network())), (&LOGIN_ACCOUNT, key)];
    match attempts_left(state, &rules) {
        Ok(left) => rejected("invalid_credentials").with("remaining", left),
        Err(limited) => limited.into(),
    }
}

/// `error` of the second step with the attempts left for this account and
/// IP address (`invalid_code`, and `code_used`, which uses up none).
fn code_answer(state: &AppState, ip: ClientIp, user_id: &str, error: ApiError) -> ApiError {
    let rules = [
        (&LOGIN_IP, Key::Ip(ip.network())),
        (&LOGIN_CODE, Key::User(user_id.to_owned())),
    ];
    match attempts_left(state, &rules) {
        Ok(left) => error.with("remaining", left),
        Err(limited) => limited.into(),
    }
}

/// `invalid_code` with the attempts left.
fn wrong_code(state: &AppState, ip: ClientIp, user_id: &str) -> ApiError {
    code_answer(state, ip, user_id, invalid_code())
}

/// Ends the own session (`auth/logout`, `DELETE auth/sessions/:id`) with
/// the audit entry `auth.logout`; `false` if it had already ended.
pub fn end_own_session(conn: &Connection, user: &AuthUser, ip: ClientIp) -> rusqlite::Result<bool> {
    if !sessions::delete(conn, &user.id, &user.session_id, Reason::Logout)? {
        return Ok(false);
    }
    audit_log::insert(
        conn,
        &Entry::new(Category::Login, "auth.logout")
            .actor(user)
            .ip(ip.0)
            .target(&user.session_id),
    )?;
    Ok(true)
}

/// Failed sign-in to a known account (`reason`: `password`, `locked` – the
/// right password or passkey of a suspended account –, `totp`, `recovery`,
/// `passkey`). Unknown input is not logged – it could contain a mistyped
/// password.
fn failed(
    state: &AppState,
    profile: &Profile,
    ip: ClientIp,
    headers: &HeaderMap,
    reason: &str,
) -> Entry {
    Entry::new(Category::Login, "auth.login_failed")
        .actor_profile(profile)
        .target(&profile.id)
        .ip(ip.0)
        .place(state.place(ip.0))
        .user_agent(
            headers
                .get(header::USER_AGENT)
                .and_then(|value| value.to_str().ok()),
        )
        .details(json!({ "reason": reason }))
}

/// The first factor of a suspended account was right: `account_suspended`,
/// logged as `auth.login_failed` with the reason `locked`.
fn suspended(state: &AppState, profile: &Profile, ip: ClientIp, headers: &HeaderMap) -> ApiError {
    record_later(state, failed(state, profile, ip, headers, "locked"));
    tracing::info!(ip = %ip.0, user = %profile.id, "sign-in of a suspended account rejected");
    account_suspended()
}

/// Writes an entry in the background. The response does not wait for it:
/// otherwise a wrong password for a known account would take measurably
/// longer than for an unknown one, and a write error would turn the
/// rejection into a 500.
fn record_later(state: &AppState, entry: Entry) {
    let db = state.db.clone();
    state.background.spawn(async move {
        let written = db::call(&db, move |conn| Ok(audit_log::insert(conn, &entry)?)).await;
        if let Err(error) = written {
            tracing::warn!("audit log entry not written: {error:#}");
        }
    });
}

/// How the sign-in was completed (audit log).
enum Method {
    Password,
    Totp {
        device: String,
    },
    Recovery {
        remaining: u32,
    },
    /// The passkey `id` with the counter it was checked against (`seen`) and
    /// its new one.
    Passkey {
        id: String,
        name: String,
        seen: u32,
        sign_count: u32,
    },
    /// The app the organization requires, added in the sign-in's setup step.
    Setup(Setup),
}

/// The setup step's started key, the app's name and its checked code; the
/// passkey the sign-in began with, if so.
struct Setup {
    secrets: Arc<SecretKey>,
    device_id: String,
    name: Option<String>,
    code: String,
    passkey: Option<String>,
}

impl Method {
    fn details(&self) -> Value {
        match self {
            Self::Password => json!({ "method": "password" }),
            Self::Totp { device } => json!({ "method": "totp", "device": device }),
            Self::Recovery { remaining } => json!({ "method": "recovery", "remaining": remaining }),
            Self::Passkey { name, .. } => json!({ "method": "passkey", "passkey": name }),
            // Its name is settled when it is added.
            Self::Setup(_) => json!({ "method": "totp" }),
        }
    }
}

/// Creates the session – or renews `auth_time` of the browser's session of
/// the same account – and logs `auth.login` (or `auth.reauth`). A sign-in as
/// another account ends the browser's previous session.
///
/// `checked_at` is `password_changed_at` at the time the password was
/// checked: if the password has changed since, the check applied to the old
/// state – then no session ([`Started::Expired`]), otherwise a sign-in with
/// the old password would survive the change. An account suspended in the
/// meantime gets no session either and is told so ([`Started::Locked`]), one
/// deleted in the meantime the same answer as a wrong password
/// ([`Started::Removed`]).
/// A password alone signs in only without an authenticator app (otherwise
/// [`Started::Code`]) and only if the organization does not require one for
/// the account (otherwise [`Started::Setup`]), a code or recovery code only
/// while one is still set up (otherwise [`Started::Expired`]: it was removed
/// after the code was checked), all checked in the same transaction. The
/// setup step adds its app here, with the recovery codes, the notice and
/// `auth.totp_add`, in the session's transaction: never an app without a
/// session, nor the reverse. The session carries the current profile, not
/// the one from the check. Until the user confirms these codes
/// ([`setup_confirm`]) the session stays restricted (`sessions::restrict`):
/// a new one as well as a renewed one, which a sign-in without codes makes
/// a full session again.
///
/// The device is remembered (`known_devices`); an unknown one adds "New
/// sign-in" to `outbox`, a recovery code "Recovery code used" instead.
#[allow(clippy::too_many_arguments, reason = "all parts of one sign-in")]
fn start_session(
    conn: &mut Connection,
    outbox: &mut Outbox,
    user_id: &str,
    checked_at: &str,
    origin: &Origin,
    persistent: bool,
    previous: Option<&AuthUser>,
    method: &Method,
    ticket: Option<&Ticket>,
    maintenance: bool,
) -> anyhow::Result<Started> {
    // The intermediate step was discarded after its code was checked (the
    // account was locked, removed or reset meanwhile, perhaps unlocked
    // again) or has expired while the job waited: no session.
    if ticket.is_some_and(Ticket::spent) {
        return Ok(Started::Expired);
    }
    let tx = conn.transaction()?;
    let profile = match users::since(&tx, user_id, checked_at)? {
        Since::Unchanged(profile) => profile,
        Since::PasswordChanged => return Ok(Started::Expired),
        Since::Inactive => return Ok(Started::Locked),
        Since::Removed => return Ok(Started::Removed),
    };
    // Maintenance mode: only administrators sign in, before the second
    // factor is asked for.
    if maintenance && profile.role != Role::Admin {
        return Ok(Started::Maintenance);
    }
    let mfa = totp_devices::has_confirmed(&tx, user_id)?;
    let mut details = method.details();
    let mut codes = None;
    // The app whose recovery codes the session waits to have confirmed.
    let mut pending = None;
    match method {
        Method::Password if mfa => {
            return Ok(Started::Code(totp_devices::choices(&tx, user_id)?));
        }
        Method::Password if policy::required_for(&tx, profile.role)? => {
            return Ok(Started::Setup);
        }
        Method::Totp { .. } | Method::Recovery { .. } if !mfa => return Ok(Started::Expired),
        // The counter as checked, else a concurrent sign-in came first (or
        // the passkey was removed meanwhile).
        Method::Passkey {
            id,
            seen,
            sign_count,
            ..
        } if !passkeys::record_use(&tx, id, *seen, *sign_count)? => {
            return Ok(Started::Expired);
        }
        // Like the password: an account the organization requires
        // multi-factor for sets up its app first. A passkey does not count
        // for it (decided on 2026-12-05); its counter is not stored then.
        Method::Passkey { .. } if !mfa && policy::required_for(&tx, profile.role)? => {
            return Ok(Started::Setup);
        }
        // An app was added meanwhile (another tab): sign in with its code.
        Method::Setup(_) if mfa => return Ok(Started::Expired),
        // The passkey that began the sign-in was removed meanwhile.
        Method::Setup(Setup {
            passkey: Some(id), ..
        }) if passkeys::name(&tx, user_id, id)?.is_none() => return Ok(Started::Expired),
        Method::Setup(setup) => {
            let confirmed = totp::confirm(
                &tx,
                &setup.secrets,
                user_id,
                &setup.device_id,
                setup.name.as_deref(),
                &setup.code,
                totp::now(),
            )?;
            let name = match confirmed {
                Confirm::Done { name, .. } => name,
                Confirm::Invalid => return Ok(Started::InvalidCode),
                Confirm::NotFound => return Ok(Started::NoKey),
            };
            codes = Some(recovery::replace(&tx, user_id)?);
            pending = Some(setup.device_id.as_str());
            let event = Security::TotpAdded {
                name: &name,
                first: true,
                at: origin.into(),
            };
            notices::security_for(&tx, outbox, user_id, event)?;
            audit_log::insert(
                &tx,
                &Entry::new(Category::Login, "auth.totp_add")
                    .actor_profile(&profile)
                    .client(&origin.client())
                    .target(&setup.device_id)
                    .details(json!({ "name": name, "first": true })),
            )?;
            details = json!({ "method": "totp", "device": name });
        }
        _ => {}
    }
    let client = origin.client();
    let renewed = match previous.filter(|previous| previous.id == user_id) {
        Some(previous) => sessions::reauthenticate(&tx, user_id, &previous.session_id)?
            .map(|auth_time| (previous.session_id.clone(), auth_time)),
        None => None,
    };
    if let Some((session_id, auth_time)) = renewed {
        if let Some(device_id) = pending {
            sessions::restrict(&tx, &session_id, device_id)?;
        }
        let user = AuthUser::new(profile, session_id, auth_time);
        notice(&tx, outbox, &user, origin, method)?;
        audit_log::insert(
            &tx,
            &Entry::new(Category::Login, "auth.reauth")
                .actor(&user)
                .target(&user.session_id)
                .client(&client)
                .details(details),
        )?;
        tx.commit()?;
        return Ok(Started::Done(user, None, codes));
    }
    if let Some(previous) = previous {
        sessions::delete(&tx, &previous.id, &previous.session_id, Reason::Logout)?;
    }
    let started = session::start(&tx, user_id, &client, persistent)?;
    if let Some(device_id) = pending {
        sessions::restrict(&tx, &started.id, device_id)?;
    }
    let user = AuthUser::new(profile, started.id.clone(), started.auth_time);
    notice(&tx, outbox, &user, origin, method)?;
    audit_log::insert(
        &tx,
        &Entry::new(Category::Login, "auth.login")
            .actor(&user)
            .target(&started.id)
            .client(&client)
            .details(details),
    )?;
    tx.commit()?;
    Ok(Started::Done(user, Some(started.cookie), codes))
}

/// Remembers the device of a sign-in and reports "New sign-in" or "Recovery
/// code used" in the sign-in's transaction.
fn notice(
    conn: &Connection,
    outbox: &mut Outbox,
    user: &AuthUser,
    origin: &Origin,
    method: &Method,
) -> anyhow::Result<()> {
    let new_device = known_devices::remember(conn, &user.id, &origin.device_hash)?;
    let event = match method {
        Method::Recovery { .. } => {
            let codes = recovery_codes::summary(conn, &user.id)?;
            Security::RecoveryUsed {
                remaining: codes.as_ref().map_or(0, |c| c.unused),
                total: codes.map_or(0, |c| c.total),
                new_device,
                at: origin.into(),
            }
        }
        _ if new_device => Security::Login { at: origin.into() },
        _ => return Ok(()),
    };
    notices::security(conn, outbox, user.into(), event)
}

/// Result of [`start_session`].
enum Started {
    /// Signed in; the cookie of a new session (`None`: the session was
    /// renewed and keeps its cookie) and the recovery codes of an app added
    /// by the setup step.
    Done(AuthUser, Option<HeaderValue>, Option<Vec<String>>),
    /// The account has an authenticator app: continue with the intermediate
    /// step, which offers its apps.
    Code(Vec<totp_devices::Choice>),
    /// The organization requires an app the account lacks: continue with
    /// the setup step.
    Setup,
    /// The setup step's code no longer matches its key.
    InvalidCode,
    /// The setup step's key is gone (replaced by a newer one).
    NoKey,
    Expired,
    /// The account was suspended since its password or passkey was checked.
    Locked,
    /// The account was deleted since then.
    Removed,
    /// Maintenance mode is on, and the account is no administrator's.
    Maintenance,
}

/// [`start_session`] on the database thread; an outdated state becomes
/// `login_expired`.
#[allow(clippy::too_many_arguments, reason = "all parts of one sign-in")]
async fn sign_in(
    state: &AppState,
    user_id: String,
    checked_at: String,
    origin: Origin,
    persistent: bool,
    previous: Option<CurrentUser>,
    method: Method,
    ticket: Option<Ticket>,
) -> Result<SignedIn, ApiError> {
    let worker = state.clone();
    let previous_sid = previous
        .as_ref()
        .map(|CurrentUser(user)| user.session_id.clone());
    let started = db::call(&state.db, move |conn| {
        let previous = previous.map(|CurrentUser(user)| user);
        let mut outbox = Outbox::default();
        let started = start_session(
            conn,
            &mut outbox,
            &user_id,
            &checked_at,
            &origin,
            persistent,
            previous.as_ref(),
            &method,
            ticket.as_ref(),
            worker.instance.maintenance_on(),
        )?;
        // The setup step's answer, for the same request again if it gets
        // lost; right after the commit, before the ticket lets a waiting
        // repeat look.
        if let (Started::Done(user, cookie, Some(codes)), Some(ticket), Method::Setup(setup)) =
            (&started, &ticket, &method)
        {
            let proof = challenge::proof(&setup.device_id, &setup.code);
            ticket.keep(Replay::new(
                user.clone(),
                cookie.clone(),
                codes.clone(),
                proof,
            ));
        }
        // Right after the commit, even if the request is gone by now.
        outbox.send(&worker);
        // Likewise: a new session replaced the browser's earlier one, and a
        // renewed one that waits for its recovery codes opens nothing until
        // then (its streams close, the gateway reads it anew).
        if let Started::Done(user, _, codes) = &started
            && let Some(previous) = previous_sid
                .as_deref()
                .filter(|sid| *sid != user.session_id || codes.is_some())
        {
            worker.end_session(previous);
        }
        // A new session may have told another language (`session::start`):
        // the apps get it with the next request of the user's other sessions.
        if let Started::Done(user, Some(_), _) = &started {
            worker.gateway.sessions.forget_user(&user.id, None);
        }
        // The intermediate step comes into being in the same job as the
        // checks of account and second factor: a lock, removal or reset runs
        // before it (then no step) or after it (then its discard ends the
        // step) – never in between.
        let code = match &started {
            Started::Code(_) | Started::Setup => Some(worker.challenges.start(Challenge {
                user_id: user_id.clone(),
                remember: persistent,
                password_changed_at: checked_at.clone(),
                setup: matches!(started, Started::Setup),
                passkey: match &method {
                    Method::Passkey { id, .. } => Some(id.clone()),
                    _ => None,
                },
            })?),
            _ => None,
        };
        Ok((started, code))
    })
    .await?;
    match started {
        (Started::Done(user, cookie, codes), _) => {
            tracing::info!(user = %user.id, "signed in");
            Ok(SignedIn::Done(user, cookie, codes))
        }
        (Started::Code(devices), Some(cookie)) => Ok(SignedIn::Code(cookie, devices)),
        (Started::Setup, Some(cookie)) => Ok(SignedIn::Setup(cookie)),
        (Started::InvalidCode, _) => Err(invalid_code()),
        (Started::NoKey, _) => Err(totp_required()),
        (Started::Code(_) | Started::Setup, None) | (Started::Expired, _) => Err(login_expired()),
        (Started::Locked, _) => Err(account_suspended()),
        (Started::Removed, _) => Err(rejected("invalid_credentials")),
        (Started::Maintenance, _) => {
            Err(state.instance.maintenance().error(jiff::Timestamp::now()))
        }
    }
}

/// Result of [`sign_in`].
enum SignedIn {
    /// With the cookie of a new session (`None`: renewed) and the recovery
    /// codes of an app the setup step added.
    Done(AuthUser, Option<HeaderValue>, Option<Vec<String>>),
    /// The second factor is due; the cookie of the intermediate step and the
    /// apps to choose from.
    Code(HeaderValue, Vec<totp_devices::Choice>),
    /// An app has to be set up first; the cookie of the setup step.
    Setup(HeaderValue),
}

/// 200 with `status: ok`, the user, new recovery codes and the cookies.
fn signed_in(
    user: &AuthUser,
    codes: Option<Vec<String>>,
    cookies: impl IntoIterator<Item = HeaderValue>,
) -> Response {
    let mut body = json!({ "status": "ok", "user": user_json(user) });
    if let Some(codes) = codes {
        body["recovery_codes"] = json!(codes);
    }
    let mut response = Json(body).into_response();
    for cookie in cookies {
        response.headers_mut().append(header::SET_COOKIE, cookie);
    }
    response
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LoginBody {
    login: String,
    password: String,
    /// "Stay signed in" (preselected on the page).
    #[serde(default = "yes")]
    remember: bool,
}

fn yes() -> bool {
    true
}

/// "Sign in": check the password, then signed in or intermediate step.
async fn login(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    AnySession(previous): AnySession,
    JsonBody(body): JsonBody<LoginBody>,
) -> Result<Response, ApiError> {
    let mut errors = FieldErrors::default();
    let login = body.login.trim().to_owned();
    if login.is_empty() {
        errors.code("login", "required");
    } else if login.len() > MAX_LOGIN {
        errors.code("login", "too_long");
    }
    if body.password.is_empty() {
        errors.code("password", "required");
    } else if body.password.len() > MAX_PASSWORD {
        errors.code("password", "too_long");
    }
    if !errors.is_empty() {
        return Err(errors.into_error());
    }

    // Reserve up front; it counts only once the password is wrong.
    let ip_attempt = state.limiter.reserve(&LOGIN_IP, Key::Ip(ip.network()))?;
    let lookup = login.clone();
    let found = db::call(&state.db, move |conn| {
        Ok(users::find_for_login(conn, &lookup)?)
    })
    .await?;
    // Known and unknown input count the same, per spelling of the address.
    let key = login_key(&login);
    let account_attempt = state.limiter.reserve(&LOGIN_ACCOUNT, key.clone())?;
    // Successes are limited too: before the hash only check, without
    // reserving.
    state.limiter.remaining(&LOGIN_SUCCESS, &key)?;
    // Unknown accounts against the placeholder, so the response takes
    // equally long.
    let matches = state
        .hasher
        .verify(
            &body.password,
            found.as_ref().map(|c| c.password_hash.as_str()),
        )
        .await?;
    // A suspended account with a wrong password takes this way too: the
    // same answer, counted and logged like any known account's, so it tells
    // nothing about the account.
    let credentials = match found {
        Some(credentials) if matches => credentials,
        other => {
            ip_attempt.count();
            account_attempt.count();
            if let Some(credentials) = other {
                record_later(
                    &state,
                    failed(&state, &credentials.user, ip, &headers, "password"),
                );
            }
            tracing::info!(ip = %ip.0, "sign-in rejected");
            return Err(wrong_credentials(&state, ip, key));
        }
    };
    // The hash ran: the success counts, even if the code, an outdated state
    // or a suspended account follows, and also beyond the limit when several
    // were checked at once.
    state.limiter.charge(&LOGIN_SUCCESS, key);
    drop((ip_attempt, account_attempt));
    // The password was right, so the account's owner may know: said before
    // the code is asked for. No wrong attempt, hence none counted.
    if !credentials.active {
        return Err(suspended(&state, &credentials.user, ip, &headers));
    }
    rehash_if_outdated(&state, &credentials, &body.password);

    let Credentials {
        user: profile,
        password_changed_at,
        ..
    } = credentials;
    let remember = body.remember;
    let signed = sign_in(
        &state,
        profile.id.clone(),
        password_changed_at.clone(),
        origin(&state, &headers, ip),
        remember,
        previous,
        Method::Password,
        None,
    )
    .await
    // Deleted in the meantime: the same answer as a wrong password.
    .map_err(|error| {
        if error.is_rejected("invalid_credentials") {
            wrong_credentials(&state, ip, login_key(&login))
        } else {
            error
        }
    })?;
    let (cookie, body) = match signed {
        SignedIn::Done(user, cookie, codes) => return Ok(signed_in(&user, codes, cookie)),
        SignedIn::Code(cookie, devices) => (
            cookie,
            json!({ "status": "totp_required", "devices": devices_json(&devices) }),
        ),
        SignedIn::Setup(cookie) => (cookie, json!({ "status": "totp_setup_required" })),
    };
    Ok(([(header::SET_COOKIE, cookie)], Json(body)).into_response())
}

/// The apps of `totp_required`.
fn devices_json(devices: &[totp_devices::Choice]) -> Value {
    devices
        .iter()
        .map(|device| {
            json!({
                "id": device.id,
                "name": device.name,
                "last_used_at": device.last_used_at,
            })
        })
        .collect()
}

/// "Sign in with a passkey", first step: a challenge for any passkey of
/// this hub. Without an address, so it reveals nothing about accounts.
async fn passkey_options(
    State(state): State<AppState>,
    ip: ClientIp,
) -> Result<Json<Value>, ApiError> {
    state
        .limiter
        .reserve(&PASSKEY_OPTIONS_IP, Key::Ip(ip.network()))?
        .count();
    let challenge = state
        .ceremonies
        .start(Ceremony::SignIn)?
        .ok_or(ApiError::Busy)?;
    Ok(Json(json!({
        "publicKey": webauthn::request_options(&state.relying_party, &challenge),
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PasskeyBody {
    credential: AssertionJson,
    /// "Stay signed in" (preselected on the page).
    #[serde(default = "yes")]
    remember: bool,
}

fn passkey_unknown() -> ApiError {
    rejected("passkey_unknown")
}

/// "Sign in with a passkey", second step: the browser's answer. A passkey
/// that is not registered (any more) and a failed check count towards
/// [`LOGIN_IP`]; a failed check of a known passkey is logged
/// (`auth.login_failed`, reason `passkey`). The right passkey of a suspended
/// account answers `account_suspended` ([`suspended`]).
async fn passkey_step(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    AnySession(previous): AnySession,
    JsonBody(body): JsonBody<PasskeyBody>,
) -> Result<Response, ApiError> {
    let ip_attempt = state.limiter.reserve(&LOGIN_IP, Key::Ip(ip.network()))?;
    let Ok(assertion) = body.credential.decode() else {
        ip_attempt.count();
        return Err(super::passkeys::passkey_invalid());
    };
    // Used up whatever follows; only a sign-in's challenge applies.
    if state.ceremonies.take(assertion.client.challenge()) != Some(Ceremony::SignIn) {
        ip_attempt.count();
        return Err(super::passkeys::passkey_invalid());
    }
    let credential_id = assertion.credential_id.clone();
    let found = db::call(&state.db, move |conn| {
        let Some(passkey) = passkeys::by_credential_id(conn, &credential_id)? else {
            return Ok(None);
        };
        let credentials = users::credentials_by_id(conn, &passkey.user_id)?;
        Ok(credentials.map(|c| (passkey, c)))
    })
    .await?;
    let Some((passkey, credentials)) = found else {
        ip_attempt.count();
        tracing::info!(ip = %ip.0, "sign-in with an unknown passkey");
        return Err(passkey_unknown());
    };
    let stored = Stored {
        public_key: &passkey.public_key,
        alg: passkey.alg,
        sign_count: passkey.sign_count,
    };
    let Ok(sign_count) = assertion.check(&state.relying_party, &passkey.user_id, &stored) else {
        ip_attempt.count();
        record_later(
            &state,
            failed(&state, &credentials.user, ip, &headers, "passkey"),
        );
        tracing::info!(ip = %ip.0, "sign-in with a passkey rejected");
        return Err(super::passkeys::passkey_invalid());
    };
    drop(ip_attempt);
    // The passkey was right, so its owner may know. No wrong attempt, hence
    // none counted.
    if !credentials.active {
        return Err(suspended(&state, &credentials.user, ip, &headers));
    }
    let signed = sign_in(
        &state,
        passkey.user_id,
        credentials.password_changed_at,
        origin(&state, &headers, ip),
        body.remember,
        previous,
        Method::Passkey {
            id: passkey.id,
            name: passkey.name,
            seen: passkey.sign_count,
            sign_count,
        },
        None,
    )
    .await
    // Deleted, password changed or a concurrent sign-in in the meantime. An
    // account suspended in the meantime is told so, as above.
    .map_err(|error| {
        if error.is_rejected("invalid_credentials") || error.is_rejected("login_expired") {
            super::passkeys::passkey_invalid()
        } else {
            error
        }
    })?;
    match signed {
        SignedIn::Done(user, cookie, codes) => Ok(signed_in(&user, codes, cookie)),
        // A passkey needs no code.
        SignedIn::Code(..) => Err(super::passkeys::passkey_invalid()),
        // The organization requires an authenticator app, and the account
        // has none yet: set it up as after the password.
        SignedIn::Setup(cookie) => Ok((
            [(header::SET_COOKIE, cookie)],
            Json(json!({ "status": "totp_setup_required" })),
        )
            .into_response()),
    }
}

/// Rehashes the password after a sign-in when the hash was created with
/// other parameters – in the background, so the response does not wait for a
/// second hash. If that fails, the old hash stays.
fn rehash_if_outdated(state: &AppState, credentials: &Credentials, password: &str) {
    if !state.hasher.is_outdated(&credentials.password_hash) {
        return;
    }
    let (hasher, db) = (state.hasher.clone(), state.db.clone());
    let (id, old, password) = (
        credentials.user.id.clone(),
        credentials.password_hash.clone(),
        password.to_owned(),
    );
    state.background.spawn(async move {
        let result = async {
            let new = hasher.hash(&password).await?;
            let user = id.clone();
            db::call(&db, move |conn| {
                Ok(users::rehash_password(conn, &user, &old, &new)?)
            })
            .await
        }
        .await;
        if let Err(error) = result {
            tracing::warn!(user = %id, "password not rehashed: {error:#}");
        }
    });
}

/// Takes out the intermediate step for checking a code (see
/// `auth::challenge`): the second step's (`setup` false) or the setup
/// step's (`setup` true), never the other. If the account has since been
/// locked, the password changed or the second factor removed – for the
/// setup step: an app added –, it is no longer valid (`login_expired`, enter
/// the password again).
async fn claim(
    state: &AppState,
    headers: &HeaderMap,
    setup: bool,
) -> Result<(Claim, Profile), ApiError> {
    let claim = state.challenges.claim(headers).ok_or_else(login_expired)?;
    let id = claim.challenge().user_id.clone();
    let kind = claim.challenge().setup == setup;
    let found = db::call(&state.db, move |conn| {
        let credentials = users::credentials_by_id(conn, &id)?;
        let mfa = totp_devices::has_confirmed(conn, &id)?;
        Ok(credentials.filter(|c| c.active && mfa != setup))
    })
    .await?;
    match found {
        Some(c) if kind && c.password_changed_at == claim.challenge().password_changed_at => {
            Ok((claim, c.user))
        }
        _ => {
            claim.consume();
            Err(login_expired())
        }
    }
}

/// Completes the intermediate step with a session.
async fn complete(
    state: &AppState,
    headers: &HeaderMap,
    ip: ClientIp,
    previous: Option<CurrentUser>,
    (claim, profile): (Claim, Profile),
    method: Method,
) -> Result<Response, ApiError> {
    let (challenge, ticket) = claim.consume();
    let signed = sign_in(
        state,
        profile.id,
        challenge.password_changed_at,
        origin(state, headers, ip),
        challenge.remember,
        previous,
        method,
        Some(ticket),
    )
    .await
    // Suspended after the code was checked: like an account suspended before
    // it ([`claim`]), back to the password, whose answer says so.
    .map_err(|error| {
        if error.is_rejected("account_suspended") {
            login_expired()
        } else {
            error
        }
    })?;
    // With a confirmed code there is no further step.
    let SignedIn::Done(user, cookie, codes) = signed else {
        return Err(login_expired());
    };
    Ok(signed_in(
        &user,
        codes,
        cookie.into_iter().chain([challenge::clear_cookie()]),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CodeBody {
    code: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TotpBody {
    code: String,
    /// The app the code comes from (an ID of `totp_required`'s `devices`).
    code_app: String,
}

/// Second step with a code from an authenticator app: checked against the
/// chosen app only, so a guess never meets several secrets at once. An
/// unknown or another account's app is a wrong code like any other.
async fn totp_step(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    AnySession(previous): AnySession,
    JsonBody(body): JsonBody<TotpBody>,
) -> Result<Response, ApiError> {
    let claimed = claim(&state, &headers, false).await?;
    let code = totp::compact(&body.code);
    let user_id = claimed.1.id.clone();
    // Not six digits: not an attempt, nothing to count.
    if !totp::is_well_formed(&code) {
        return Err(wrong_code(&state, ip, &user_id));
    }
    let ip_attempt = state.limiter.reserve(&LOGIN_IP, Key::Ip(ip.network()))?;
    let code_attempt = state
        .limiter
        .reserve(&LOGIN_CODE, Key::User(user_id.clone()))?;
    let secrets = state.secrets.clone();
    let app = body.code_app;
    let check = db::call(&state.db, move |conn| {
        totp::check_app(conn, &secrets, &user_id, Some(&app), &code, totp::now())
    })
    .await?;
    match check {
        Check::Accepted { name, .. } => {
            drop((ip_attempt, code_attempt));
            let method = Method::Totp { device: name };
            complete(&state, &headers, ip, previous, claimed, method).await
        }
        Check::Used => {
            // Not an attempt: the reservations go before the attempts left are read.
            drop((ip_attempt, code_attempt));
            Err(code_answer(&state, ip, &claimed.1.id, code_used()))
        }
        Check::Invalid => {
            ip_attempt.count();
            code_attempt.count();
            record_later(&state, failed(&state, &claimed.1, ip, &headers, "totp"));
            Err(wrong_code(&state, ip, &claimed.1.id))
        }
    }
}

/// Second step with a recovery code.
async fn recovery_step(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    AnySession(previous): AnySession,
    JsonBody(body): JsonBody<CodeBody>,
) -> Result<Response, ApiError> {
    let claimed = claim(&state, &headers, false).await?;
    let user_id = claimed.1.id.clone();
    let Some(code) = recovery::normalize(&body.code) else {
        return Err(wrong_code(&state, ip, &user_id));
    };
    let ip_attempt = state.limiter.reserve(&LOGIN_IP, Key::Ip(ip.network()))?;
    let code_attempt = state
        .limiter
        .reserve(&LOGIN_CODE, Key::User(user_id.clone()))?;
    let redeemed = db::call(&state.db, move |conn| {
        recovery::redeem(conn, &user_id, &code)
    })
    .await?;
    match redeemed {
        Redeem::Accepted { remaining } => {
            drop((ip_attempt, code_attempt));
            let method = Method::Recovery { remaining };
            complete(&state, &headers, ip, previous, claimed, method).await
        }
        Redeem::Used => {
            // Not an attempt: the reservations go before the attempts left are read.
            drop((ip_attempt, code_attempt));
            Err(code_answer(&state, ip, &claimed.1.id, code_used()))
        }
        Redeem::Invalid => {
            ip_attempt.count();
            code_attempt.count();
            record_later(&state, failed(&state, &claimed.1, ip, &headers, "recovery"));
            Err(wrong_code(&state, ip, &claimed.1.id))
        }
    }
}

/// The setup step: a new key for the required authenticator app (in place
/// of an earlier unconfirmed one), with the setup step's cookie and without
/// a session. The step stays valid; its account must still be active, have
/// the same password and no app yet.
async fn setup_key(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let challenge = state
        .challenges
        .peek(&headers)
        .filter(|challenge| challenge.setup)
        .ok_or_else(login_expired)?;
    let id = challenge.user_id.clone();
    let found = db::call(&state.db, move |conn| {
        let credentials = users::credentials_by_id(conn, &id)?;
        let mfa = totp_devices::has_confirmed(conn, &id)?;
        Ok(credentials.filter(|c| c.active && !mfa))
    })
    .await?;
    let Some(credentials) =
        found.filter(|c| c.password_changed_at == challenge.password_changed_at)
    else {
        return Err(login_expired());
    };
    let device_id = db::new_id()?;
    let secret = totp::generate_secret()?;
    let sealed = state
        .secrets
        .seal(totp::SECRET_PURPOSE, &device_id, &secret)?;
    let (base32, uri) = totp::enrollment(&secret, &state.issuer(), &credentials.user.email)?;
    let (row, user_id) = (device_id.clone(), challenge.user_id);
    db::call(&state.db, move |conn| {
        Ok(totp_devices::insert_pending(conn, &row, &user_id, &sealed)?)
    })
    .await?;
    Ok(Json(
        json!({ "id": device_id, "secret": base32, "uri": uri }),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetupBody {
    id: String,
    /// Empty: the default name ("Authenticator app", possibly with a number).
    name: Option<String>,
    code: String,
}

/// The setup step's confirmation: the code from the new app adds it and
/// signs in, with the recovery codes in the response. The code is checked
/// against the key first and counts like one of the second step; adding the
/// app happens with the session ([`start_session`]). The same request again
/// after a lost answer gets that answer once more ([`replayed`]).
async fn setup_verify(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    AnySession(previous): AnySession,
    JsonBody(body): JsonBody<SetupBody>,
) -> Result<Response, ApiError> {
    let mut errors = FieldErrors::default();
    let name = super::mfa::check_name(&mut errors, body.name.as_deref());
    if !errors.is_empty() {
        return Err(errors.into_error());
    }
    if let Some(response) = replayed(&state, &headers, previous.as_ref(), &body).await? {
        return Ok(response);
    }
    let claimed = claim(&state, &headers, true).await?;
    let code = totp::compact(&body.code);
    let user_id = claimed.1.id.clone();
    // Not six digits: not an attempt, nothing to count.
    if !totp::is_well_formed(&code) {
        return Err(wrong_code(&state, ip, &user_id));
    }
    let ip_attempt = state.limiter.reserve(&LOGIN_IP, Key::Ip(ip.network()))?;
    let code_attempt = state
        .limiter
        .reserve(&LOGIN_CODE, Key::User(user_id.clone()))?;
    let (secrets, device_id, checked) = (state.secrets.clone(), body.id.clone(), code.clone());
    let matches = db::call(&state.db, move |conn| {
        totp::check_pending(conn, &secrets, &user_id, &device_id, &checked, totp::now())
    })
    .await?;
    match matches {
        Some(true) => {
            drop((ip_attempt, code_attempt));
            let method = Method::Setup(Setup {
                secrets: state.secrets.clone(),
                device_id: body.id,
                name,
                code,
                passkey: claimed.0.challenge().passkey.clone(),
            });
            complete(&state, &headers, ip, previous, claimed, method).await
        }
        // No key: nothing was checked.
        None => Err(totp_required()),
        Some(false) => {
            ip_attempt.count();
            code_attempt.count();
            record_later(&state, failed(&state, &claimed.1, ip, &headers, "totp"));
            Err(wrong_code(&state, ip, &claimed.1.id))
        }
    }
}

/// The kept answer of the setup step when this is the same request again
/// (`auth::challenge::Challenges::replay`), while its session still exists
/// (not signed out, revoked, locked or trimmed) and its recovery codes are
/// still the account's (not replaced or used since). `None`: the usual way.
async fn replayed(
    state: &AppState,
    headers: &HeaderMap,
    previous: Option<&CurrentUser>,
    body: &SetupBody,
) -> Result<Option<Response>, ApiError> {
    let proof = challenge::proof(&body.id, &totp::compact(&body.code));
    let session_id = previous.map(|CurrentUser(user)| user.session_id.as_str());
    let Some(replay) = state.challenges.replay(headers, session_id, proof).await else {
        return Ok(None);
    };
    let (user_id, session_id, codes) = (
        replay.user.id.clone(),
        replay.user.session_id.clone(),
        replay.codes.clone(),
    );
    let current = db::call(&state.db, move |conn| {
        Ok(sessions::is_valid(conn, &user_id, &session_id)?
            && recovery::is_current(conn, &user_id, &codes)?)
    })
    .await?;
    if !current {
        return Ok(None);
    }
    tracing::info!(user = %replay.user.id, "setup answer sent again");
    Ok(Some(signed_in(
        &replay.user,
        Some(replay.codes),
        replay.cookie.into_iter().chain([challenge::clear_cookie()]),
    )))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConfirmBody {
    /// The app's `id` from the setup whose recovery codes were shown.
    id: String,
}

/// Continue after the setup step's recovery codes: the session the step
/// started becomes a full one (`sessions::confirm_codes`), and its kept
/// answer goes – the codes are no longer needed in memory.
async fn setup_confirm(
    State(state): State<AppState>,
    AnySession(user): AnySession,
    JsonBody(body): JsonBody<ConfirmBody>,
) -> Result<StatusCode, ApiError> {
    let Some(CurrentUser(user)) = user else {
        return Err(ApiError::Unauthorized);
    };
    let (user_id, session_id) = (user.id.clone(), user.session_id.clone());
    let confirmed = db::call(&state.db, move |conn| {
        Ok(sessions::confirm_codes(
            conn,
            &user_id,
            &session_id,
            &body.id,
        )?)
    })
    .await?;
    if !confirmed {
        return Err(login_expired());
    }
    state.challenges.forget_session(&user.session_id);
    tracing::info!(user = %user.id, "recovery codes confirmed");
    Ok(StatusCode::NO_CONTENT)
}

/// `Clear-Site-Data` of the sign-out: cache and storage of the whole origin,
/// the apps' too (docs/app-contract.md › Signing out). Not `cookies`: the
/// session cookie is cleared on its own, and apps keep their cookies.
const CLEAR_SITE_DATA: &str = "\"cache\", \"storage\"";

/// "Sign out": ends the session and clears the cookie, also without a valid
/// session (then there is nothing to do).
async fn logout(
    State(state): State<AppState>,
    ip: ClientIp,
    AnySession(user): AnySession,
) -> Result<Response, ApiError> {
    if let Some(CurrentUser(user)) = user {
        let sid = user.session_id.clone();
        db::call(&state.db, move |conn| {
            let tx = conn.transaction()?;
            end_own_session(&tx, &user, ip)?;
            tx.commit()?;
            Ok(())
        })
        .await?;
        // Its streams and WebSockets to the apps close (contract § 5.3).
        state.end_session(&sid);
    }
    Ok((
        StatusCode::NO_CONTENT,
        [
            (header::SET_COOKIE, session::clear_cookie()),
            (
                header::HeaderName::from_static("clear-site-data"),
                HeaderValue::from_static(CLEAR_SITE_DATA),
            ),
        ],
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::users::{
        Role,
        tests::{add, conn},
    };

    fn checked_at(conn: &Connection, id: &str) -> String {
        users::credentials_by_id(conn, id)
            .unwrap()
            .unwrap()
            .password_changed_at
    }

    fn origin() -> Origin {
        Origin {
            user_agent: Some("Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0".into()),
            ip: "198.51.100.56".parse().unwrap(),
            place: None,
            lang: None,
            device_hash: [7; 32],
        }
    }

    fn start(
        conn: &mut Connection,
        id: &str,
        checked_at: &str,
        previous: Option<&AuthUser>,
        method: &Method,
    ) -> Started {
        start_with(conn, id, checked_at, previous, method).0
    }

    /// Like [`start`], plus the templates of the notices.
    fn start_with(
        conn: &mut Connection,
        id: &str,
        checked_at: &str,
        previous: Option<&AuthUser>,
        method: &Method,
    ) -> (Started, Vec<&'static str>) {
        let mut outbox = Outbox::default();
        let started = start_session(
            conn,
            &mut outbox,
            id,
            checked_at,
            &origin(),
            true,
            previous,
            method,
            None,
            false,
        )
        .unwrap();
        (started, outbox.templates())
    }

    /// The first sign-in from a device sends "New sign-in", the next ones
    /// nothing; a recovery code always sends its own notice, which then names
    /// a new device.
    #[test]
    fn unknown_devices_and_recovery_codes_send_notices() {
        let mut conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let at = checked_at(&conn, &id);
        let (_, sent) = start_with(&mut conn, &id, &at, None, &Method::Password);
        assert_eq!(sent, ["security_login"]);
        let (_, sent) = start_with(&mut conn, &id, &at, None, &Method::Password);
        assert!(sent.is_empty(), "{sent:?}");

        let other = add(&conn, "eva@example.com", Role::User);
        let at = checked_at(&conn, &other);
        known_devices::remember(&conn, &other, &[7; 32]).unwrap();
        totp_devices::insert_pending(&conn, "d2", &other, b"secret").unwrap();
        totp_devices::confirm(&conn, "d2", "Phone", 0).unwrap();
        let method = Method::Recovery { remaining: 9 };
        let (_, sent) = start_with(&mut conn, &other, &at, None, &method);
        assert_eq!(sent, ["security_recovery_used"]);
    }

    /// Maintenance mode: an account without administrator rights gets no
    /// session (nor the step for its code), an administrator's does.
    #[test]
    fn only_administrators_sign_in_during_maintenance() {
        let mut conn = conn();
        // The administrator signs in with the password alone here.
        policy::store(&conn, policy::MfaRequired::None).unwrap();
        let user = add(&conn, "max@example.com", Role::User);
        let admin = add(&conn, "ada@example.com", Role::Admin);
        let mut outbox = Outbox::default();
        for (id, expected) in [(&user, false), (&admin, true)] {
            let at = checked_at(&conn, id);
            let started = start_session(
                &mut conn,
                &mut outbox,
                id,
                &at,
                &origin(),
                true,
                None,
                &Method::Password,
                None,
                true,
            )
            .unwrap();
            assert_eq!(matches!(started, Started::Done(..)), expected, "{id}");
            assert_eq!(matches!(started, Started::Maintenance), !expected, "{id}");
        }
        assert_eq!(count(&conn, "sessions"), 1);
    }

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn no_session_after_concurrent_password_change_or_lock() {
        let mut conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let old = checked_at(&conn, &id);
        // The password was changed while the old one was being checked.
        conn.execute(
            "UPDATE users SET password_changed_at = '2099-01-01T00:00:00.000Z' WHERE id = ?1",
            [&id],
        )
        .unwrap();
        assert!(matches!(
            start(&mut conn, &id, &old, None, &Method::Password),
            Started::Expired
        ));
        // Suspended in the meantime: no session.
        let now = checked_at(&conn, &id);
        conn.execute("UPDATE users SET status = 'locked' WHERE id = ?1", [&id])
            .unwrap();
        assert!(matches!(
            start(&mut conn, &id, &now, None, &Method::Password),
            Started::Locked
        ));
        // Deleted in the meantime: the same answer as a wrong password.
        assert!(matches!(
            start(&mut conn, "missing", &now, None, &Method::Password),
            Started::Removed
        ));
        assert_eq!(count(&conn, "sessions"), 0);
        assert_eq!(count(&conn, "audit_log"), 0);

        // The code was checked, then the account was locked and unlocked:
        // the discarded step starts no session, although the state fits.
        conn.execute("UPDATE users SET status = 'active' WHERE id = ?1", [&id])
            .unwrap();
        let store = std::sync::Arc::new(challenge::Challenges::default());
        let cookie = store
            .start(Challenge {
                user_id: id.clone(),
                remember: true,
                password_changed_at: now.clone(),
                setup: false,
                passkey: None,
            })
            .unwrap();
        let pair = cookie.to_str().unwrap().split(';').next().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, HeaderValue::from_str(pair).unwrap());
        let claim = store.claim(&headers).unwrap();
        store.discard_user(&id);
        let (_, ticket) = claim.consume();
        let mut outbox = Outbox::default();
        let started = start_session(
            &mut conn,
            &mut outbox,
            &id,
            &now,
            &origin(),
            true,
            None,
            &Method::Password,
            Some(&ticket),
            false,
        )
        .unwrap();
        assert!(matches!(started, Started::Expired));
        assert_eq!(count(&conn, "sessions"), 0);

        // Otherwise signed in, with the current profile.
        conn.execute(
            "UPDATE users SET status = 'active', display_name = 'New' WHERE id = ?1",
            [&id],
        )
        .unwrap();
        let Started::Done(user, Some(_), _) = start(&mut conn, &id, &now, None, &Method::Password)
        else {
            panic!("expected a new session");
        };
        assert_eq!(user.display_name, "New");
        assert_eq!(count(&conn, "sessions"), 1);
    }

    #[test]
    fn password_only_needs_code_once_an_app_is_confirmed() {
        let mut conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        // An app was confirmed between the password check and the session.
        totp_devices::insert_pending(&conn, "d1", &id, b"secret").unwrap();
        totp_devices::confirm(&conn, "d1", "Phone", 0).unwrap();
        let at = checked_at(&conn, &id);
        assert!(matches!(
            start(&mut conn, &id, &at, None, &Method::Password),
            Started::Code(devices) if devices.len() == 1 && devices[0].name == "Phone"
        ));
        assert_eq!(count(&conn, "sessions"), 0);
        // Completed with a code, the app of course applies.
        let method = Method::Totp {
            device: "Phone".into(),
        };
        assert!(matches!(
            start(&mut conn, &id, &at, None, &method),
            Started::Done(..)
        ));
        // The app was removed after the code was checked: no session.
        totp_devices::delete(&conn, &id, "d1").unwrap();
        for method in [method, Method::Recovery { remaining: 9 }] {
            assert!(matches!(
                start(&mut conn, &id, &at, None, &method),
                Started::Expired
            ));
        }
        assert_eq!(count(&conn, "sessions"), 1);
    }

    #[test]
    fn same_account_renews_the_session_another_replaces_it() {
        let mut conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        let eva = add(&conn, "eva@example.com", Role::User);
        let at = checked_at(&conn, &max);
        let Started::Done(first, Some(_), _) = start(&mut conn, &max, &at, None, &Method::Password)
        else {
            panic!("expected a new session");
        };
        conn.execute(
            "UPDATE sessions SET auth_time = '2026-01-01T00:00:00.000Z' WHERE id = ?1",
            [&first.session_id],
        )
        .unwrap();
        let old = AuthUser {
            auth_time: 1_767_225_600,
            ..first.clone()
        };

        let Started::Done(renewed, None, _) =
            start(&mut conn, &max, &at, Some(&old), &Method::Password)
        else {
            panic!("expected the same session");
        };
        assert_eq!(renewed.session_id, first.session_id);
        assert!(renewed.auth_time > old.auth_time);
        assert_eq!(count(&conn, "sessions"), 1);
        let action: String = conn
            .query_row(
                "SELECT action FROM audit_log ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(action, "auth.reauth");

        // Another account in the same browser: the previous session ends.
        let other_at = checked_at(&conn, &eva);
        let Started::Done(switched, Some(_), _) = start(
            &mut conn,
            &eva,
            &other_at,
            Some(&renewed),
            &Method::Password,
        ) else {
            panic!("expected a new session");
        };
        assert_ne!(switched.session_id, renewed.session_id);
        assert!(!sessions::is_valid(&conn, &max, &renewed.session_id).unwrap());
        assert_eq!(count(&conn, "sessions"), 1);

        // A renewal of a session that ended meanwhile starts a new one.
        let ended = AuthUser {
            session_id: "gone".into(),
            ..renewed
        };
        let Started::Done(fresh, Some(_), _) =
            start(&mut conn, &max, &at, Some(&ended), &Method::Password)
        else {
            panic!("expected a new session");
        };
        assert_ne!(fresh.session_id, "gone");
    }
}
