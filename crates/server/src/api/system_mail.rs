//! Administration › Email: the sending account of the system mails.
//!
//! - `GET admin/system-mail`: the account without the secret (`has_secret`),
//!   plus the status of the last check (`none`, `unchecked`, `ok`, `err`),
//!   "Last checked" and the account's identities.
//! - `PUT admin/system-mail`: changes the given fields; the hub checks a new
//!   connection right afterwards and responds with the result.
//! - `POST admin/system-mail/test`: checks the stored account again; with `to`
//!   a test email then goes to this address. Without an account 502
//!   `mail_failed`.
//!
//! The account is the hub's own on a Stalwart server: its address
//! (`server_url`), the email address (`user`) and an app password. Another
//! server drops the stored app password, which never goes to an address it
//! was not entered for; so a new app password always comes with the address
//! the form showed (`server_url`).
//!
//! The app password appears in no response, no log and no audit entry.
//!
//! Taken over from Roedy Mail (`crates/server/src/api/system_mail.rs`)
//! without the template preview.

use std::time::Duration;

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use jiff::Timestamp;
use roedy_jmap as jmap;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::{
    ApiError, FieldErrors, JsonBody,
    error::retry_secs,
    invites::admin_holds,
    me::{self, is_invisible},
    nullable,
};
use crate::{
    app::AppState,
    auth::{AdminUser, AuthUser, email},
    client_ip::ClientIp,
    crypto::SecretKey,
    db::{
        self,
        repo::audit_log::{self, Category, Entry},
    },
    mailer::{
        MailError,
        delivery::Delivery,
        format::Format,
        mail_failed,
        system_mail::{self, Credentials, Identity, Outcome, SystemMail},
        templates::SystemTest,
    },
    rate_limit::{Key, Policy},
    settings,
};

/// Reply-to address and recipient of the test email, in characters.
const MAX_REPLY_TO: usize = 254;
/// Email address of the sending account, in characters.
const MAX_USER: usize = 254;
/// JMAP IDs have at most 255 characters (RFC 8620, 1.2).
const MAX_IDENTITY: usize = 255;

/// Test emails per administrator: ten in ten minutes – a hijacked session
/// should not be able to write to any number of addresses through the system
/// mail.
const TEST_MAIL: Policy = Policy::rate("system_mail.test", 10, Duration::from_secs(10 * 60));
/// Longest app password.
const MAX_SECRET: usize = 1024;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/admin/system-mail", get(show).put(update))
        .route("/admin/system-mail/test", post(test))
}

/// Response of `GET` and `PUT`.
#[derive(Debug, Serialize)]
struct View {
    /// The server's origin; `null` without an account.
    server_url: Option<String>,
    user: String,
    has_secret: bool,
    identity_id: Option<String>,
    sender_name: Option<String>,
    reply_to: Option<String>,
    keep_sent: bool,
    /// `none`, `unchecked`, `ok` or `err`.
    status: &'static str,
    reason: Option<String>,
    /// With `no_mailbox` the missing mailbox (`drafts`, `sent`).
    #[serde(skip_serializing_if = "Option::is_none")]
    role: Option<String>,
    checked_at: Option<String>,
    identities: Vec<Identity>,
}

impl View {
    fn load(conn: &rusqlite::Connection) -> anyhow::Result<Self> {
        let Some(mail) = system_mail::load(conn)?.filter(SystemMail::is_complete) else {
            return Ok(Self::empty());
        };
        let has_secret = mail.app_password_enc.is_some();
        let (status, reason, role, checked_at, identities) = match mail.check {
            None => ("unchecked", None, None, None, Vec::new()),
            Some(check) if check.ok => ("ok", None, None, Some(check.at), check.identities),
            Some(check) => (
                "err",
                check.reason,
                check.role,
                Some(check.at),
                check.identities,
            ),
        };
        Ok(Self {
            server_url: Some(mail.server_url),
            user: mail.user,
            has_secret,
            identity_id: mail.identity_id,
            sender_name: mail.sender_name,
            reply_to: mail.reply_to,
            keep_sent: mail.keep_sent,
            status,
            reason,
            role,
            checked_at,
            identities,
        })
    }

    /// Without an account: the defaults with empty credentials.
    fn empty() -> Self {
        Self {
            server_url: None,
            user: String::new(),
            has_secret: false,
            identity_id: None,
            sender_name: None,
            reply_to: None,
            keep_sent: true,
            status: "none",
            reason: None,
            role: None,
            checked_at: None,
            identities: Vec::new(),
        }
    }
}

async fn show(State(state): State<AppState>, _: AdminUser) -> Result<Json<View>, ApiError> {
    Ok(Json(db::call(&state.db, |conn| View::load(conn)).await?))
}

/// Body of `PUT`: the changed fields. No `Debug`, like `Changes`: both hold
/// the secret in plain text.
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Body {
    /// The server's address as the form shows it; required with a new
    /// `app_password`.
    server_url: Option<String>,
    user: Option<String>,
    /// Empty or missing: the stored one stays.
    app_password: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    identity_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    sender_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    reply_to: Option<Option<String>>,
    keep_sent: Option<bool>,
}

/// Validated changes; `None` = unchanged, for the optional fields
/// `Some(None)` = empty.
#[derive(Default)]
struct Changes {
    /// The server's origin.
    server_url: Option<String>,
    user: Option<String>,
    app_password: Option<String>,
    identity_id: Option<Option<String>>,
    sender_name: Option<Option<String>>,
    reply_to: Option<Option<String>>,
    keep_sent: Option<bool>,
}

/// By hand, so the app password never appears in any output.
impl std::fmt::Debug for Changes {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Changes")
            .field("server_url", &self.server_url)
            .field("user", &self.user)
            .field("app_password", &self.app_password.as_ref().map(|_| "…"))
            .finish_non_exhaustive()
    }
}

/// Identity of the sending account: at most [`MAX_IDENTITY`] bytes without
/// control characters.
fn is_bad_identity(id: &str) -> bool {
    id.len() > MAX_IDENTITY || id.chars().any(char::is_control)
}

/// Empty or missing text becomes `None`, otherwise trimmed.
fn optional_text(value: Option<Option<String>>) -> Option<Option<String>> {
    value.map(clean_optional)
}

impl Body {
    /// Checks the fields one by one; [`apply`] checks required
    /// fields on the result.
    fn checked(self) -> Result<Changes, ApiError> {
        let mut errors = FieldErrors::default();
        let server_url = match self
            .server_url
            .as_deref()
            .map(system_mail::normalize_server_url)
        {
            None => None,
            Some(Ok(url)) => Some(url.origin().ascii_serialization()),
            Some(Err(code)) => {
                errors.code("server_url", code);
                None
            }
        };
        let user = self.user.map(|user| user.trim().to_owned());
        if let Some(user) = &user {
            if user.is_empty() {
                errors.code("user", "required");
            } else if user.chars().count() > MAX_USER || !email::is_valid(user) {
                errors.code("user", "invalid");
            }
        }
        // Do not trim the app password: it may start with spaces.
        let app_password = self.app_password.filter(|value| !value.is_empty());
        check_secret(&mut errors, "app_password", app_password.as_deref());
        // A new app password only together with the address the person saw.
        if app_password.is_some() && self.server_url.is_none() {
            errors.code("server_url", "required");
        }
        let identity_id = optional_text(self.identity_id);
        if identity_id
            .as_ref()
            .is_some_and(|id| id.as_deref().is_some_and(is_bad_identity))
        {
            errors.code("identity_id", "invalid");
        }
        let sender_name = optional_text(self.sender_name);
        if let Some(Some(name)) = &sender_name {
            if name.chars().count() > me::MAX_NAME {
                errors.code("sender_name", "too_long");
            } else if name.chars().any(|c| c.is_control() || is_invisible(c)) {
                errors.code("sender_name", "invalid");
            }
        }
        let reply_to = optional_text(self.reply_to);
        if let Some(Some(address)) = &reply_to {
            if address.chars().count() > MAX_REPLY_TO {
                errors.code("reply_to", "too_long");
            } else if !email::is_valid(address) {
                errors.code("reply_to", "invalid");
            }
        }
        if !errors.is_empty() {
            return Err(errors.into_error());
        }
        Ok(Changes {
            server_url,
            user,
            app_password,
            identity_id,
            sender_name,
            reply_to,
            keep_sent: self.keep_sent,
        })
    }
}

/// Body of `test`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TestBody {
    /// Recipient of a test email; without it only the check.
    to: Option<String>,
}

impl TestBody {
    fn checked(self) -> Result<Option<String>, ApiError> {
        let mut errors = FieldErrors::default();
        let to = self.to.map(|to| to.trim().to_owned());
        if let Some(to) = &to {
            if to.chars().count() > MAX_REPLY_TO {
                errors.code("to", "too_long");
            } else {
                me::check_email(&mut errors, "to", to);
            }
        }
        if !errors.is_empty() {
            return Err(errors.into_error());
        }
        Ok(to)
    }
}

/// Result of [`apply`].
struct Applied {
    mail: SystemMail,
    /// Names of the changed fields for the audit log (for the secret only the name).
    changed: Vec<&'static str>,
    /// Whether server, user or app password differ from the stored ones.
    new_connection: bool,
}

/// Applies the changes to the stored account (without saving) and checks the
/// result: server, user and app password.
fn apply(
    secrets: &SecretKey,
    current: Option<&SystemMail>,
    changes: Changes,
) -> anyhow::Result<Result<Applied, FieldErrors>> {
    let mut errors = FieldErrors::default();
    let mut next = current.cloned().unwrap_or_default();
    if let Some(server_url) = changes.server_url
        && server_url != next.server_url
    {
        // The stored app password belongs to its server; another one does
        // not get it.
        next.forget_password();
        next.server_url = server_url;
    }
    if next.server_url.is_empty() {
        errors.code("server_url", "required");
    }
    if let Some(user) = changes.user {
        next.user = user;
    }
    if next.user.is_empty() {
        errors.code("user", "required");
    }
    // The same app password again changes nothing (the values are compared);
    // an unreadable stored one counts as different.
    if let Some(password) = changes.app_password
        && next.password(secrets).ok().flatten().as_deref() != Some(password.as_str())
    {
        next.set_password(secrets, &password)?;
    }
    if next.app_password_enc.is_none() {
        errors.code("app_password", "required");
    }
    if let Some(identity_id) = changes.identity_id {
        next.identity_id = identity_id;
    }
    if let Some(sender_name) = changes.sender_name {
        next.sender_name = sender_name;
    }
    if let Some(reply_to) = changes.reply_to {
        next.reply_to = reply_to;
    }
    if let Some(keep_sent) = changes.keep_sent {
        next.keep_sent = keep_sent;
    }
    if !errors.is_empty() {
        return Ok(Err(errors));
    }
    let before = current.cloned().unwrap_or_default();
    let mut changed = Vec::new();
    for (field, differs) in [
        ("server_url", before.server_url != next.server_url),
        ("user", before.user != next.user),
        (
            "app_password",
            next.app_password_enc.is_some() && before.app_password_enc != next.app_password_enc,
        ),
        ("identity_id", before.identity_id != next.identity_id),
        ("sender_name", before.sender_name != next.sender_name),
        ("reply_to", before.reply_to != next.reply_to),
        ("keep_sent", before.keep_sent != next.keep_sent),
    ] {
        if differs {
            changed.push(field);
        }
    }
    let new_connection = current.is_none_or(|current| current.credentials() != next.credentials());
    if new_connection {
        next.check = None;
    }
    Ok(Ok(Applied {
        mail: next,
        changed,
        new_connection,
    }))
}

/// "Save" on the Email page. With a new connection the hub checks it
/// afterwards itself (like "Send test email"); the response
/// is the stored account with the status.
async fn update(
    State(state): State<AppState>,
    AdminUser(user): AdminUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<Body>,
) -> Result<Json<View>, ApiError> {
    let changes = body.checked()?;
    let secrets = state.secrets.clone();
    let saved = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        // The session and the role as of now, not as of the request.
        if let Err(error) = admin_holds(&tx, &user)? {
            return Ok(Err(error));
        }
        let current = system_mail::load(&tx)?;
        let applied = match apply(&secrets, current.as_ref(), changes)? {
            Ok(applied) => applied,
            Err(errors) => return Ok(Err(errors.into_error())),
        };
        if !applied.changed.is_empty() {
            system_mail::save(&tx, &applied.mail)?;
            audit_log::insert(
                &tx,
                &audit_entry(Category::Settings, "system_mail.update", &user, ip)
                    .details(json!({ "fields": applied.changed })),
            )?;
            tx.commit()?;
        }
        Ok(Ok(applied))
    })
    .await??;
    if saved.new_connection {
        let account = saved.mail.account(&state.secrets)?;
        let outcome = match state.mailer.test(&account).await {
            Ok(identities) => Outcome::Ok(Some(identities.into_iter().map(Into::into).collect())),
            Err(error) => Outcome::failed(&error),
        };
        record(&state, saved.mail.credentials(), outcome).await?;
    }
    Ok(Json(db::call(&state.db, |conn| View::load(conn)).await?))
}

async fn record(
    state: &AppState,
    credentials: Credentials,
    outcome: Outcome,
) -> anyhow::Result<()> {
    db::call(&state.db, move |conn| {
        system_mail::record(conn, &credentials, Timestamp::now(), outcome)
    })
    .await
    .map(drop)
}

/// Error of a test for the caller: `mail_failed` with
/// `reason`; `auth_failed` and `forbidden` 422, `auth_locked` 429 with
/// `retry_after`, otherwise 502; `no_mailbox` names the missing mailbox with
/// `role` (`drafts`, `sent`), the page names it in the text.
pub(super) fn rejection(error: &MailError) -> ApiError {
    let rejection = |status| {
        let rejected = ApiError::rejected(status, "mail_failed").with("reason", error.reason());
        match error.mailbox_role() {
            Some(role) => rejected.with("role", role),
            None => rejected,
        }
    };
    match error {
        MailError::Locked(left) => {
            rejection(StatusCode::TOO_MANY_REQUESTS).with("retry_after", retry_secs(*left))
        }
        MailError::Session(jmap::Error::AuthFailed | jmap::Error::Forbidden)
        | MailError::Jmap(jmap::Error::AuthFailed | jmap::Error::Forbidden) => {
            rejection(StatusCode::UNPROCESSABLE_ENTITY)
        }
        MailError::Session(_) | MailError::Jmap(_) => rejection(StatusCode::BAD_GATEWAY),
    }
}

/// "Test connection" and "Send" (Test section) with the stored account.
async fn test(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    JsonBody(body): JsonBody<TestBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let to = body.checked()?;
    let secrets = state.secrets.clone();
    let admin_id = admin.id.clone();
    let (stored, format) = db::call(&state.db, move |conn| {
        let stored = system_mail::account_with_credentials(conn, &secrets)?;
        // Language and formats of the administrator for the test email.
        Ok((stored, settings::format_of(conn, &admin_id)?))
    })
    .await?;
    let Some((account, credentials)) = stored else {
        return Err(mail_failed());
    };

    let identities: Vec<Identity> = match state.mailer.test(&account).await {
        Ok(identities) => identities.into_iter().map(Into::into).collect(),
        Err(error) => {
            record(&state, credentials, Outcome::failed(&error)).await?;
            return Err(rejection(&error));
        }
    };
    let outcome = Outcome::Ok(Some(identities.clone()));
    record(&state, credentials.clone(), outcome).await?;
    let Some(to) = to else {
        return Ok(Json(json!({ "identities": identities, "sent": false })));
    };
    // Only now: only test emails that really go out count.
    state
        .limiter
        .acquire(&TEST_MAIL, Key::User(admin.id.clone()))?;
    let delivery = Delivery::for_account(&state, account, credentials);
    send_test(&state, delivery, format, to).await?;
    Ok(Json(json!({ "identities": identities, "sent": true })))
}

/// Sends the test email in a separate task: if the call aborts, sending still
/// does not stop halfway.
async fn send_test(
    state: &AppState,
    delivery: Delivery,
    format: Format,
    to: String,
) -> Result<(), ApiError> {
    let worker = state.clone();
    let task = tokio::spawn(async move {
        let sent = delivery
            .send(&worker, &format, |ctx| SystemTest { to: &to }.render(ctx))
            .await?;
        Ok::<_, anyhow::Error>(sent.map_err(|error| rejection(&error)))
    });
    task.await.map_err(anyhow::Error::from)??
}

/// Empty or missing text becomes `None`, otherwise trimmed.
fn clean_optional(value: Option<String>) -> Option<String> {
    value.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

/// The app password: at most [`MAX_SECRET`] bytes without control characters.
fn check_secret(errors: &mut FieldErrors, field: &str, value: Option<&str>) {
    if let Some(value) = value
        && (value.len() > MAX_SECRET || value.chars().any(char::is_control))
    {
        errors.code(field, "invalid");
    }
}

/// Entry by an administrator.
fn audit_entry(category: Category, action: &'static str, user: &AuthUser, ip: ClientIp) -> Entry {
    Entry::new(category, action).actor(user).ip(ip.0)
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    /// `fields` of a 422.
    fn fields(error: ApiError) -> Value {
        match error {
            ApiError::Rejected { status, extra, .. } => {
                assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
                extra["fields"].clone()
            }
            other => panic!("not a 422: {other:?}"),
        }
    }

    fn checked(value: Value) -> Result<Changes, Value> {
        let body: Body = serde_json::from_value(value).unwrap();
        body.checked().map_err(fields)
    }

    fn recipient(value: Value) -> Result<Option<String>, Value> {
        let body: TestBody = serde_json::from_value(value).unwrap();
        body.checked().map_err(fields)
    }

    #[test]
    fn fields_are_trimmed_and_emptied() {
        let changes = checked(json!({
            "server_url": " https://Mail.Example.com/ ", "user": " noreply@example.org ",
            "app_password": "", "identity_id": "",
            "sender_name": "  ", "reply_to": null, "keep_sent": false,
        }))
        .unwrap();
        assert_eq!(
            changes.server_url.as_deref(),
            Some("https://mail.example.com")
        );
        assert_eq!(changes.user.as_deref(), Some("noreply@example.org"));
        assert_eq!(changes.app_password, None);
        assert_eq!(changes.identity_id, Some(None));
        assert_eq!(changes.sender_name, Some(None));
        assert_eq!(changes.reply_to, Some(None));
        assert_eq!(changes.keep_sent, Some(false));

        let changes = checked(json!({})).unwrap();
        assert!(changes.identity_id.is_none() && changes.server_url.is_none());
        // The password stays as it is – even with spaces.
        let changes = checked(json!({
            "app_password": " a b ", "server_url": "https://mail.example.com",
        }))
        .unwrap();
        assert_eq!(changes.app_password.as_deref(), Some(" a b "));
    }

    #[test]
    fn each_field_reports_its_own_code() {
        let errors = checked(json!({
            "server_url": "http://mail.example.com", "user": "no reply",
            "app_password": "a\u{7}b",
            "identity_id": "i\n1", "sender_name": "x".repeat(101),
            "reply_to": "no-at",
        }))
        .unwrap_err();
        let code = |field: &str| errors[field]["code"].as_str().unwrap().to_owned();
        assert_eq!(code("server_url"), "invalid");
        assert_eq!(code("user"), "invalid");
        assert_eq!(code("app_password"), "invalid");
        assert_eq!(code("identity_id"), "invalid");
        assert_eq!(code("sender_name"), "too_long");
        assert_eq!(code("reply_to"), "invalid");

        let errors = checked(json!({
            "server_url": "", "user": "",
            "sender_name": "Ex\u{200b}ample",
            "reply_to": format!("{}@example.org", "a".repeat(250)),
        }))
        .unwrap_err();
        assert_eq!(errors["server_url"]["code"], "required");
        assert_eq!(errors["user"]["code"], "required");
        assert_eq!(errors["sender_name"]["code"], "invalid");
        assert_eq!(errors["reply_to"]["code"], "too_long");

        // A new app password only with the address the form showed.
        let errors = checked(json!({ "app_password": "new" })).unwrap_err();
        assert_eq!(errors, json!({ "server_url": { "code": "required" } }));
    }

    #[test]
    fn the_test_takes_a_recipient() {
        assert_eq!(recipient(json!({})).unwrap(), None);
        let to = recipient(json!({ "to": " max@example.com " })).unwrap();
        assert_eq!(to.as_deref(), Some("max@example.com"));
        let long = format!("{}@example.org", "a".repeat(250));
        for (to, code) in [("", "required"), ("max@", "invalid"), (&long, "too_long")] {
            let errors = recipient(json!({ "to": to })).unwrap_err();
            assert_eq!(errors, json!({ "to": { "code": code } }), "{to}");
        }
    }

    #[test]
    fn unknown_fields_are_rejected() {
        for field in ["url", "pass", "server_id", "auth", "token", "to"] {
            assert!(
                serde_json::from_value::<Body>(json!({ field: "x" })).is_err(),
                "{field}"
            );
        }
        // The test takes no draft.
        for field in ["server_url", "user", "app_password", "identity_id"] {
            assert!(
                serde_json::from_value::<TestBody>(json!({ field: "x" })).is_err(),
                "{field}"
            );
        }
    }

    /// A new server drops the stored app password; the same server keeps it.
    #[test]
    fn another_server_needs_the_password_again() {
        let secrets = SecretKey::random().unwrap();
        let stored = SystemMail::new(
            &secrets,
            "https://mail.s1.test",
            "noreply@example.com",
            "pw",
            None,
        )
        .unwrap();
        let moved = Changes {
            server_url: Some("https://mail.s2.test".into()),
            ..Changes::default()
        };
        let errors = apply(&secrets, Some(&stored), moved)
            .unwrap()
            .err()
            .unwrap();
        assert_eq!(
            errors.into_value(),
            json!({ "app_password": { "code": "required" } })
        );
        let same = Changes {
            server_url: Some("https://mail.s1.test".into()),
            sender_name: Some(Some("Example".into())),
            ..Changes::default()
        };
        let applied = apply(&secrets, Some(&stored), same).unwrap().ok().unwrap();
        assert_eq!(applied.changed, ["sender_name"]);
        assert!(!applied.new_connection);

        // With a new app password the other server is taken.
        let moved = Changes {
            server_url: Some("https://mail.s2.test".into()),
            app_password: Some("new".into()),
            ..Changes::default()
        };
        let applied = apply(&secrets, Some(&stored), moved).unwrap().ok().unwrap();
        assert_eq!(applied.changed, ["server_url", "app_password"]);
        assert!(applied.new_connection);
        assert_eq!(
            applied.mail.password(&secrets).unwrap().as_deref(),
            Some("new")
        );

        // The same app password again changes nothing.
        let again = Changes {
            server_url: Some("https://mail.s1.test".into()),
            app_password: Some("pw".into()),
            ..Changes::default()
        };
        let applied = apply(&secrets, Some(&stored), again).unwrap().ok().unwrap();
        assert!(applied.changed.is_empty());
        assert!(!applied.new_connection);

        // Without a stored account everything is required.
        let errors = apply(&secrets, None, Changes::default())
            .unwrap()
            .err()
            .unwrap();
        assert_eq!(
            errors.into_value(),
            json!({
                "server_url": { "code": "required" },
                "user": { "code": "required" },
                "app_password": { "code": "required" },
            })
        );
    }

    /// The page names the missing mailbox; other reasons without `role`.
    #[test]
    fn missing_mailbox_names_its_role() {
        let extra = |error: MailError| match rejection(&error) {
            ApiError::Rejected { status, extra, .. } => (status, Value::Object(extra)),
            other => panic!("not a rejection: {other:?}"),
        };
        for role in ["drafts", "sent"] {
            assert_eq!(
                extra(MailError::Jmap(jmap::Error::NoMailbox(role))),
                (
                    StatusCode::BAD_GATEWAY,
                    json!({ "reason": "no_mailbox", "role": role })
                )
            );
        }
        assert_eq!(
            extra(MailError::Jmap(jmap::Error::NoIdentity)).1,
            json!({ "reason": "no_identity" })
        );
    }
}
