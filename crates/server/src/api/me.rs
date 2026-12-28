//! Own account: `GET auth/me`, `PATCH auth/me` (Account › Profile, with the
//! email change of `api::email`), `DELETE auth/me` (delete account) and
//! `PUT auth/password`, plus the check of password and code in an existing
//! session ([`Reauth`]), which Account › Security also uses for
//! authenticator apps and recovery codes (`api::mfa`), as does the email
//! address change.
//!
//! Taken over from Roedy Mail (`crates/server/src/api/me.rs`) without mail
//! accounts and notifications.

use std::{net::IpAddr, time::Duration};

use anyhow::Context as _;

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use icu_properties::{
    CodePointMapData,
    props::{GeneralCategory, GeneralCategoryGroup},
};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    ApiError, FieldErrors, JsonBody,
    auth::{self, MAX_PASSWORD, code_used, invalid_code, user_json},
    email::{self as email_change, email_taken, open_json},
};
use crate::{
    app::AppState,
    auth::{AuthUser, CurrentUser, email, password, policy, session, totp},
    client_ip::ClientIp,
    db::{
        self,
        repo::{
            self,
            audit_log::{self, Category, Entry},
            email_changes,
            events::Reason,
            recovery_codes, sessions, totp_devices,
            users::{self, Since},
        },
    },
    mailer::system_mail,
    notices::{self, Outbox, Security},
    rate_limit::{Key, Policy, Reservation},
};

/// Shared per-user limit for every check of the current password or of a
/// code in an existing session: five failed attempts in 15 minutes, then a
/// 15-minute lockout.
pub const REAUTH: Policy = Policy::lockout(
    "auth.reauth",
    5,
    Duration::from_secs(15 * 60),
    Duration::from_secs(15 * 60),
);

/// Correct passwords per user in an existing session: ten at once, then one
/// per 90 s, like `auth.login.success` at sign-in. Otherwise a loop over "new
/// codes" or "change password" would tie up Argon2 for everyone (503
/// `busy`). Reserved before the hash; a wrong password ends the reservation
/// without counting.
pub const REAUTH_SUCCESS: Policy =
    Policy::rate("auth.reauth.success", 10, Duration::from_secs(15 * 60));

/// Longest display name (setup, profile, invitations).
pub const MAX_NAME: usize = 100;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/me", get(me).patch(update).delete(delete_me))
        .route("/auth/password", put(change_password))
}

/// Checks an email address the same way as the web app (setup, profile,
/// "Forgot password", invitations).
pub fn check_email(errors: &mut FieldErrors, field: &str, address: &str) {
    if address.is_empty() {
        errors.code(field, "required");
    } else if !email::is_valid(address) {
        errors.code(field, "invalid");
    }
}

/// Checks a display name (setup, profile, invitations): required, at most
/// [`MAX_NAME`] characters, only letters of any language with their marks,
/// spaces, hyphens and apostrophes (`'` and `’`) – the same rule as in the
/// web app.
pub fn check_display_name(errors: &mut FieldErrors, field: &str, name: &str) {
    if name.is_empty() {
        errors.code(field, "required");
    } else if name.chars().count() > MAX_NAME {
        errors.code(field, "too_long");
    } else if !name.chars().all(is_name_char) {
        errors.code(field, "invalid");
    }
}

/// Longest name of an authenticator app given in the setup (characters).
pub const MAX_APP_NAME: usize = 64;

/// Checks the name of the administrator's authenticator app in the setup:
/// required, at most [`MAX_APP_NAME`] characters, the display name's
/// characters plus digits ("iPhone 16") – the same rule as in the web app.
pub fn check_app_name(errors: &mut FieldErrors, field: &str, name: &str) {
    if name.is_empty() {
        errors.code(field, "required");
    } else if name.chars().count() > MAX_APP_NAME {
        errors.code(field, "too_long");
    } else if !name.chars().all(|c| is_name_char(c) || is_digit(c)) {
        errors.code(field, "invalid");
    }
}

/// A number of any script (`N*`).
fn is_digit(c: char) -> bool {
    GeneralCategoryGroup::Number.contains(CodePointMapData::<GeneralCategory>::new().get(c))
}

/// Letter (`L*`) or mark (`M*`, e.g. a combining umlaut), space, hyphen or
/// apostrophe.
fn is_name_char(c: char) -> bool {
    if matches!(c, ' ' | '-' | '\'' | '\u{2019}') {
        return true;
    }
    let category = CodePointMapData::<GeneralCategory>::new().get(c);
    GeneralCategoryGroup::Letter.contains(category) || GeneralCategoryGroup::Mark.contains(category)
}

/// Line and paragraph separators and format characters that are not visible
/// (names of accounts and authenticator apps).
pub fn is_invisible(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{061C}'
            | '\u{180E}'
            | '\u{200B}'..='\u{200F}'
            | '\u{2028}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{FEFF}'
            | '\u{FFF9}'..='\u{FFFB}'
    )
}

/// Checks a new password against the policy (setup, change password):
/// `policy` with the violated rules like the web app.
pub fn check_new_password(errors: &mut FieldErrors, field: &str, password: &str) {
    if password.len() > MAX_PASSWORD {
        errors.code(field, "too_long");
        return;
    }
    let rules = password::violations(password);
    if !rules.is_empty() {
        let ids: Vec<&str> = rules.into_iter().map(password::Rule::id).collect();
        errors.add(field, json!({ "code": "policy", "rules": ids }));
    }
}

/// Current password for a check in the session: required, at most as long
/// as at sign-in (otherwise Argon2 would hash any length).
pub fn check_current_password(errors: &mut FieldErrors, field: &str, password: &str) {
    if password.is_empty() {
        errors.code(field, "required");
    } else if password.len() > MAX_PASSWORD {
        errors.code(field, "too_long");
    }
}

/// Code for a check in the session: with an authenticator app required and
/// six digits (`fields.code`), otherwise ignored.
pub fn check_code(errors: &mut FieldErrors, mfa: bool, code: Option<&str>) -> Option<String> {
    if !mfa {
        return None;
    }
    let code = totp::compact(code.unwrap_or_default());
    if code.is_empty() {
        errors.code("code", "required");
    } else if !totp::is_well_formed(&code) {
        errors.code("code", "invalid");
    }
    Some(code)
}

/// Check of password and code in an existing session with the shared limit
/// [`REAUTH`]. The password comes before the code so that a wrong password
/// does not use up a code.
pub struct Reauth<'a> {
    attempt: Reservation<'a>,
    guard: Guard,
}

/// State at the password check, for the transaction of the change that
/// follows ([`Guard::check`]).
#[derive(Debug, Clone)]
pub struct Guard {
    password_changed_at: String,
}

impl Guard {
    /// The state of a check at `password_changed_at`: kept apart from the
    /// request that checked (passkeys between options and answer), and for
    /// tests.
    pub(crate) fn at(password_changed_at: &str) -> Self {
        Self {
            password_changed_at: password_changed_at.to_owned(),
        }
    }

    /// `password_changed_at` at the check, to keep it with a passkey's
    /// challenge.
    pub fn password_changed_at(&self) -> &str {
        &self.password_changed_at
    }

    /// Whether the session still exists, the account is active and the
    /// password is unchanged since the check. Otherwise the change does not
    /// apply: [`Stale`].
    pub fn check(&self, conn: &Connection, user: &AuthUser) -> rusqlite::Result<Result<(), Stale>> {
        if !sessions::is_valid(conn, &user.id, &user.session_id)? {
            return Ok(Err(Stale::SessionEnded));
        }
        Ok(
            match users::since(conn, &user.id, &self.password_changed_at)? {
                Since::Unchanged(_) => Ok(()),
                Since::PasswordChanged => Err(Stale::PasswordChanged),
                Since::Inactive | Since::Removed => Err(Stale::SessionEnded),
            },
        )
    }
}

/// Why a check no longer holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stale {
    /// Session ended or account locked (e.g. password changed on another
    /// device): 401 like any ended session.
    SessionEnded,
    /// The password has meanwhile been changed in this session (double
    /// submit, two concurrent requests): the one entered is no longer the
    /// current one (422 `invalid_password`, does not count towards the
    /// limit).
    PasswordChanged,
}

impl From<Stale> for ApiError {
    fn from(stale: Stale) -> Self {
        match stale {
            Stale::SessionEnded => Self::Unauthorized,
            Stale::PasswordChanged => invalid_password(),
        }
    }
}

fn invalid_password() -> ApiError {
    ApiError::rejected(StatusCode::UNPROCESSABLE_ENTITY, "invalid_password")
}

/// Result of a code check for [`Reauth::finish`].
pub enum CodeResult {
    Accepted,
    Used,
    Invalid,
}

impl From<totp::Check> for CodeResult {
    fn from(check: totp::Check) -> Self {
        match check {
            totp::Check::Accepted { .. } => Self::Accepted,
            totp::Check::Used => Self::Used,
            totp::Check::Invalid => Self::Invalid,
        }
    }
}

impl<'a> Reauth<'a> {
    /// Reserves an attempt and checks the password (wrong: 422
    /// `invalid_password`, counts towards [`REAUTH`]; correct: counts
    /// towards [`REAUTH_SUCCESS`]).
    pub async fn password(
        state: &'a AppState,
        user: &AuthUser,
        password: &str,
    ) -> Result<Self, ApiError> {
        let attempt = state.limiter.reserve(&REAUTH, Key::User(user.id.clone()))?;
        let success = state
            .limiter
            .reserve(&REAUTH_SUCCESS, Key::User(user.id.clone()))?;
        let id = user.id.clone();
        let credentials = db::call(&state.db, move |conn| {
            Ok(users::credentials_by_id(conn, &id)?)
        })
        .await?
        .ok_or(ApiError::Unauthorized)?;
        if !state
            .hasher
            .verify(password, Some(&credentials.password_hash))
            .await?
        {
            attempt.count();
            return Err(invalid_password());
        }
        // The hash ran: the success counts, even if the code is wrong then.
        success.count();
        let guard = Guard {
            password_changed_at: credentials.password_changed_at,
        };
        Ok(Self { attempt, guard })
    }

    /// State of the check for the transaction of the change.
    pub fn guard(&self) -> Guard {
        self.guard.clone()
    }

    /// Evaluates the code: accepted or already used end the attempt without
    /// counting, a wrong code counts.
    pub fn finish(self, result: impl Into<CodeResult>) -> Result<(), ApiError> {
        match result.into() {
            CodeResult::Accepted => Ok(()),
            CodeResult::Used => Err(code_used()),
            CodeResult::Invalid => Err(self.reject()),
        }
    }

    /// A wrong code: the attempt counts.
    pub fn reject(self) -> ApiError {
        self.attempt.count();
        invalid_code()
    }

    /// Checks `code` against the user's devices – only against `app` when
    /// the form names the app it comes from – and evaluates it.
    pub async fn totp(
        self,
        state: &AppState,
        user: &AuthUser,
        code: String,
        app: Option<String>,
    ) -> Result<Guard, ApiError> {
        let secrets = state.secrets.clone();
        let id = user.id.clone();
        let check = db::call(&state.db, move |conn| {
            totp::check_app(conn, &secrets, &id, app.as_deref(), &code, totp::now())
        })
        .await?;
        let guard = self.guard();
        self.finish(check)?;
        Ok(guard)
    }
}

pub async fn mfa_enabled(state: &AppState, user: &AuthUser) -> Result<bool, ApiError> {
    let id = user.id.clone();
    Ok(db::call(&state.db, move |conn| {
        Ok(totp_devices::has_confirmed(conn, &id)?)
    })
    .await?)
}

/// The own account: profile, role, whether an authenticator app is set up,
/// when the password was changed, the pending email change (`email_change`:
/// new address and expiry of the last link sent, even if expired – the page
/// shows "confirmation pending" until it is confirmed, discarded or
/// replaced; `expires_at` is `null` for a change kept without a link, which
/// waits for system mail) and `sole_admin` – the only active administrator,
/// who cannot delete their account (`DELETE auth/me` would answer 409
/// `last_admin`); always `false` for users. `mfa_required`: the organization
/// requires multi-factor authentication for this account (`auth::policy`).
/// `recovery_unused`: how many recovery codes are still unused, `null`
/// without any (no authenticator app). `system_mail_configured`: a sending
/// account is stored, so mails can go out (the email channel, its test, the
/// link for a new address).
async fn me(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let admin = user.is_admin();
    // Profile and pending change from one snapshot: a confirmation between
    // the session check and this read shows the new address, not the old
    // one without a pending change.
    let snapshot = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        let Some(credentials) = users::credentials_by_id(&tx, &user.id)? else {
            return Ok(None);
        };
        let id = &user.id;
        let mfa = totp_devices::has_confirmed(&tx, id)?;
        let mfa_required = policy::required_for(&tx, credentials.user.role)?;
        let recovery_unused = recovery_codes::summary(&tx, id)?.map(|codes| codes.unused);
        let open = email_changes::open(&tx, id)?;
        let system_mail = system_mail::is_configured(&tx)?;
        let sole_admin = admin && users::sole_admin(&tx, id)?;
        let avatar = repo::avatars::get(&tx, id)?;
        let created_at: String =
            tx.query_row("SELECT created_at FROM users WHERE id = ?1", [id], |row| {
                row.get(0)
            })?;
        let now = AuthUser::new(credentials.user, user.session_id, user.auth_time);
        Ok(Some((
            now,
            credentials.password_changed_at,
            mfa,
            mfa_required,
            recovery_unused,
            open,
            system_mail,
            sole_admin,
            avatar,
            created_at,
        )))
    })
    .await?;
    let (
        user,
        changed_at,
        mfa,
        mfa_required,
        recovery_unused,
        open,
        system_mail,
        sole_admin,
        avatar,
        created_at,
    ) = snapshot.ok_or(ApiError::Unauthorized)?;
    let mut body = user_json(&user);
    body["avatar"] = super::avatar::avatar_json(&user.id, &avatar);
    body["mfa_enabled"] = mfa.into();
    body["mfa_required"] = mfa_required.into();
    body["recovery_unused"] = recovery_unused.into();
    body["password_changed_at"] = changed_at.into();
    body["email_change"] = open.as_ref().map_or(Value::Null, open_json);
    body["sole_admin"] = sole_admin.into();
    body["created_at"] = created_at.into();
    body["system_mail_configured"] = system_mail.into();
    Ok(Json(body))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProfileBody {
    /// The account the page shows (its ID): if the session belongs to another
    /// account by now – another tab signed in someone else –, nothing is
    /// saved: 409 `account_mismatch`. Without it the change is for whoever
    /// asks.
    id: Option<String>,
    display_name: Option<String>,
    email: Option<String>,
    /// Current password for a new email address (second step).
    password: Option<String>,
    /// Required in the second step with an authenticator app.
    code: Option<String>,
    /// The app the code comes from (ID); without it any of the user's apps.
    code_app: Option<String>,
}

/// Account › Profile: the display name applies immediately, a new email
/// address only after confirmation – in two steps (save the name, then
/// confirm the address change):
///
/// 1. Without `password`: all fields by format, the address also for
///    "taken" – only among the active users. Otherwise the name is saved and
///    the address waits (`status: reauth_required`).
/// 2. With `password` (and `code`): the full check, then `security_email`
///    and `email_confirm` go out (`status: email_sent` with
///    `email_change`) – without system mail the address is kept as an
///    unconfirmed change without a link instead (`status:
///    email_unconfirmed`, `email_change` with `expires_at: null`); see
///    `api::email::request`. A name from the same request applies only with
///    the change.
///
/// Without a new address `status: ok`; on an error nothing is saved.
async fn update(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    headers: HeaderMap,
    JsonBody(body): JsonBody<ProfileBody>,
) -> Result<Json<Value>, ApiError> {
    if body.id.as_ref().is_some_and(|id| *id != user.id) {
        return Err(ApiError::rejected(StatusCode::CONFLICT, "account_mismatch"));
    }
    let mut errors = FieldErrors::default();
    let name = body.display_name.as_deref().map(str::trim);
    if let Some(name) = name {
        check_display_name(&mut errors, "display_name", name);
    }
    // A different letter case is a new address as well.
    let new_email = body
        .email
        .as_deref()
        .map(str::trim)
        .filter(|e| *e != user.email);
    if let Some(new_email) = new_email {
        check_email(&mut errors, "email", new_email);
    }
    let second_step = new_email.is_some() && body.password.is_some();
    let mut code = None;
    if second_step {
        let password = body.password.as_deref().unwrap_or_default();
        check_current_password(&mut errors, "password", password);
        let mfa = mfa_enabled(&state, &user).await?;
        code = check_code(&mut errors, mfa, body.code.as_deref());
    }
    if !errors.is_empty() {
        return Err(errors.into_error());
    }

    if let Some(address) = new_email.map(str::to_owned) {
        let id = user.id.clone();
        let taken = db::call(&state.db, move |conn| {
            Ok(users::email_taken(conn, &address, &id, true)?)
        })
        .await?;
        if taken {
            return Err(email_taken());
        }
    }

    let change = name
        .filter(|n| *n != user.display_name)
        .map(|n| ProfileChange {
            display_name: n.to_owned(),
        });
    let (Some(new_email), Some(password)) = (new_email, body.password.as_deref()) else {
        // Without a new address or without a password: the name right
        // away, the address waits for the second step.
        let updated = match change {
            Some(change) => save_profile(&state, &user, change, ip).await?,
            None => user,
        };
        let status = if new_email.is_some() {
            "reauth_required"
        } else {
            "ok"
        };
        return Ok(Json(
            json!({ "status": status, "user": user_json(&updated) }),
        ));
    };
    let origin = auth::origin(&state, &headers, ip);
    let credentials = email_change::Credentials {
        password,
        code,
        code_app: body.code_app.clone(),
    };
    let (open, updated) =
        email_change::request(&state, &user, new_email, credentials, change, origin).await?;
    let status = if open.has_link() {
        "email_sent"
    } else {
        "email_unconfirmed"
    };
    Ok(Json(json!({
        "status": status,
        "user": user_json(&updated),
        "email_change": open_json(&open),
    })))
}

/// A new display name from `PATCH auth/me`.
#[derive(Debug, Clone)]
pub struct ProfileChange {
    pub display_name: String,
}

/// Saves `change` with an audit entry in the caller's transaction and
/// returns the user with the profile as stored now (with changes another
/// request saved meanwhile).
pub fn apply_profile(
    conn: &Connection,
    user: &AuthUser,
    change: &ProfileChange,
    ip: IpAddr,
) -> anyhow::Result<AuthUser> {
    users::set_display_name(conn, &user.id, &change.display_name)?;
    let fields = ["display_name"];
    audit_log::insert(
        conn,
        &Entry::new(Category::Login, "auth.profile_change")
            .actor(user)
            .ip(ip)
            .target(&user.id)
            .details(json!({ "fields": fields })),
    )?;
    let profile = users::credentials_by_id(conn, &user.id)?
        .context("user deleted during the profile change")?
        .user;
    Ok(AuthUser::new(
        profile,
        user.session_id.clone(),
        user.auth_time,
    ))
}

/// Saves the display name – only while the own session still exists
/// (otherwise 401 like any ended session).
async fn save_profile(
    state: &AppState,
    user: &AuthUser,
    change: ProfileChange,
    ip: ClientIp,
) -> Result<AuthUser, ApiError> {
    let user = user.clone();
    db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if !sessions::is_valid(&tx, &user.id, &user.session_id)? {
            return Ok(Err(ApiError::Unauthorized));
        }
        let updated = apply_profile(&tx, &user, &change, ip.0)?;
        tx.commit()?;
        Ok(Ok(updated))
    })
    .await?
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PasswordBody {
    current_password: String,
    new_password: String,
    /// Required with an authenticator app.
    code: Option<String>,
    /// The app the code comes from (ID); without it any of the user's apps.
    code_app: Option<String>,
}

/// "Change password" (Account › Security): current password, a code with an
/// authenticator app, new password per the policy. All other sessions end –
/// an attacker's too; the own one stays. The response states their number
/// (`sessions_ended`): only if there were others does the page report that
/// other devices were signed out. Pending links from mails become invalid,
/// and "Password changed" goes out.
async fn change_password(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    headers: HeaderMap,
    JsonBody(body): JsonBody<PasswordBody>,
) -> Result<Json<Value>, ApiError> {
    let mfa = mfa_enabled(&state, &user).await?;
    let mut errors = FieldErrors::default();
    check_current_password(&mut errors, "current_password", &body.current_password);
    check_new_password(&mut errors, "new_password", &body.new_password);
    let code = check_code(&mut errors, mfa, body.code.as_deref());
    if !errors.is_empty() {
        return Err(errors.into_error());
    }

    let reauth = Reauth::password(&state, &user, &body.current_password).await?;
    // Before the code: if hashing fails (`busy`), the code is not used up.
    let hash = state.hasher.hash(&body.new_password).await?;
    let with_code = code.is_some();
    let device = auth::device(&headers);
    let guard = match code {
        Some(code) => {
            reauth
                .totp(&state, &user, code, body.code_app.clone())
                .await?
        }
        None => reauth.guard(),
    };
    let worker = state.clone();
    let (user_id, kept) = (user.id.clone(), user.session_id.clone());
    let changed = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if let Err(stale) = guard.check(&tx, &user)? {
            return Ok(Err(stale.into()));
        }
        // An app confirmed after the check: the change needs its code.
        if !with_code && totp_devices::has_confirmed(&tx, &user.id)? {
            let mut errors = FieldErrors::default();
            errors.code("code", "required");
            return Ok(Err(errors.into_error()));
        }
        let changed_at = users::set_password(&tx, &user.id, &hash)?;
        let ended = sessions::delete_for_user(
            &tx,
            &user.id,
            Some(&user.session_id),
            Reason::PasswordChanged,
        )?;
        // Pending links from mails no longer apply (one of the steps
        // `security_email` advises).
        repo::discard_links(&tx, &user.id)?;
        let mut outbox = Outbox::default();
        let event = Security::PasswordChanged {
            device,
            reset: false,
        };
        notices::security_for(&tx, &mut outbox, &user.id, event)?;
        audit_log::insert(
            &tx,
            &Entry::new(Category::Login, "auth.password_change")
                .actor(&user)
                .ip(ip.0)
                .target(&user.id)
                .details(json!({ "sessions_ended": ended })),
        )?;
        tx.commit()?;
        // Right after the commit, even if the request is gone by now.
        outbox.send(&worker);
        Ok(Ok((changed_at, ended)))
    })
    .await?;
    let (changed_at, ended) = changed?;
    state.end_user_sessions(&user_id, Some(&kept));
    Ok(Json(
        json!({ "password_changed_at": changed_at, "sessions_ended": ended }),
    ))
}

/// Confirmation value of `DELETE auth/me`; the web app sends it once the user
/// has typed the confirmation word of their interface language.
const DELETE_WORD: &str = "delete";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteBody {
    confirm: String,
    /// The account the confirmation named (its ID). If the session belongs
    /// to another account by now – another tab signed in someone else
    /// meanwhile –, nothing is deleted: 409 `account_mismatch`.
    id: String,
}

/// "Delete account": with the confirmation word `confirm` the hub removes
/// the user with everything attached to them (`users::delete`: sessions,
/// authenticator apps, codes, settings) and signs out. The only active
/// administrator cannot delete their account: 409 `last_admin`. With the `id`
/// of another account than the session's: 409 `account_mismatch`. The
/// audit log keeps the entry with their name.
async fn delete_me(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<DeleteBody>,
) -> Result<Response, ApiError> {
    if body.confirm != DELETE_WORD {
        let mut errors = FieldErrors::default();
        errors.code("confirm", "invalid");
        return Err(errors.into_error());
    }
    if body.id != user.id {
        return Err(ApiError::rejected(StatusCode::CONFLICT, "account_mismatch"));
    }
    let removed = user.id.clone();
    db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if !sessions::is_valid(&tx, &user.id, &user.session_id)? {
            return Ok(Err(ApiError::Unauthorized));
        }
        if users::sole_admin(&tx, &user.id)? {
            return Ok(Err(ApiError::rejected(StatusCode::CONFLICT, "last_admin")));
        }
        // Name and role as of now, not as of the start of the request.
        let Some(profile) = users::credentials_by_id(&tx, &user.id)?.map(|c| c.user) else {
            return Ok(Err(ApiError::Unauthorized));
        };
        // Before deleting: `actor_id` becomes `NULL` afterwards, the name stays.
        audit_log::insert(
            &tx,
            &Entry::new(Category::Users, "users.delete_self")
                .actor_profile(&profile)
                .ip(ip.0)
                .target(&profile.id)
                .details(json!({
                    "name": profile.display_name,
                    "email": profile.email,
                    "role": profile.role.as_str(),
                })),
        )?;
        if !users::delete(&tx, &user.id)? {
            return Ok(Err(ApiError::Unauthorized));
        }
        tx.commit()?;
        Ok(Ok(()))
    })
    .await??;
    state.challenges.discard_user(&removed);
    state.end_user_sessions(&removed, None);
    // The copy of the account's data went with the account; its file follows.
    crate::data_export::wake();
    tracing::info!(user = %removed, "account deleted");
    Ok((
        StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, session::clear_cookie())],
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        auth::session::{self, Client},
        db::repo::users::{
            Profile, Role,
            tests::{add, conn},
        },
    };

    #[test]
    fn display_names_are_letters_spaces_hyphens_and_apostrophes() {
        let check = |name: &str| {
            let mut errors = FieldErrors::default();
            check_display_name(&mut errors, "name", name);
            errors.into_value()["name"]["code"]
                .as_str()
                .map(str::to_owned)
        };
        for name in [
            "Max Smith",
            "Müller-Lüdenscheidt",
            // Decomposed: u with a combining diaeresis.
            "Mu\u{308}ller",
            "O’Brien",
            "O'Brien",
            "Zoë Ångström",
            "Łukasz Żółć",
            "Ελένη Παπαδοπούλου",
            "Иван Петров",
            "李小龙",
            "محمد",
            "देवनागरी",
        ] {
            assert_eq!(check(name), None, "{name}");
        }
        for name in [
            "Max Smith 2",
            "Max (Admin)",
            "Max.Smith",
            "max@example.com",
            "Max_Smith",
            "Max 🙂",
            "Max\u{200B}Smith",
            "Max\u{202E}htimS",
            "Max\tSmith",
            "Max\u{a0}Smith",
        ] {
            assert_eq!(check(name).as_deref(), Some("invalid"), "{name}");
        }
        assert_eq!(check(""), Some("required".into()));
        assert_eq!(check(&"x".repeat(MAX_NAME)), None);
        assert_eq!(check(&"x".repeat(MAX_NAME + 1)), Some("too_long".into()));
        // Characters, not bytes.
        assert_eq!(check(&"ü".repeat(MAX_NAME)), None);
    }

    #[test]
    fn passwords_and_codes_are_checked_like_the_web_app() {
        let mut errors = FieldErrors::default();
        check_new_password(&mut errors, "new", "short");
        check_new_password(&mut errors, "long", &"Aa1".repeat(400));
        check_new_password(&mut errors, "good", "Summer2026!");
        check_current_password(&mut errors, "current", "");
        assert_eq!(check_code(&mut errors, false, None), None);
        assert_eq!(
            check_code(&mut errors, true, Some("123 456")).as_deref(),
            Some("123456")
        );
        assert_eq!(
            errors.into_value(),
            json!({
                "new": { "code": "policy", "rules": ["len", "case", "num"] },
                "long": { "code": "too_long" },
                "current": { "code": "required" },
            })
        );
        for (code, expected) in [(None, "required"), (Some("12345"), "invalid")] {
            let mut errors = FieldErrors::default();
            check_code(&mut errors, true, code);
            assert_eq!(errors.into_value(), json!({ "code": { "code": expected } }));
        }
    }

    #[test]
    fn guard_fails_after_concurrent_changes() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let started = session::start(&conn, &id, &Client::default(), true).unwrap();
        let profile = Profile {
            id: id.clone(),
            email: "max@example.com".into(),
            display_name: "Max".into(),
            role: Role::User,
        };
        let user = AuthUser::new(profile, started.id.clone(), started.auth_time);
        let checked = users::credentials_by_id(&conn, &id).unwrap().unwrap();
        let guard = Guard {
            password_changed_at: checked.password_changed_at,
        };
        let check = |guard: &Guard| guard.check(&conn, &user).unwrap();
        assert_eq!(check(&guard), Ok(()));

        // Password changed in the meantime (own session stayed).
        conn.execute(
            "UPDATE users SET password_changed_at = '2099-01-01T00:00:00.000Z' WHERE id = ?1",
            [&id],
        )
        .unwrap();
        assert_eq!(check(&guard), Err(Stale::PasswordChanged));
        let fresh = Guard {
            password_changed_at: "2099-01-01T00:00:00.000Z".into(),
        };
        assert_eq!(check(&fresh), Ok(()));

        // Locked.
        conn.execute("UPDATE users SET status = 'locked' WHERE id = ?1", [&id])
            .unwrap();
        assert_eq!(check(&fresh), Err(Stale::SessionEnded));
        conn.execute("UPDATE users SET status = 'active' WHERE id = ?1", [&id])
            .unwrap();

        // Session ended.
        sessions::delete(&conn, &id, &started.id, Reason::Logout).unwrap();
        assert_eq!(check(&fresh), Err(Stale::SessionEnded));
    }
}
