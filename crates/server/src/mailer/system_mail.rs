//! Sending account of the system mails in `app_settings.system_mail`: the
//! hub's own account on a Stalwart server ([`SystemMail::server_url`]) with
//! its email address and an app password (HTTP Basic), plus identity, sender
//! name, reply-to address and copy in "Sent". The app password is stored
//! encrypted with its own purpose in the AAD. Administration › Email sets it
//! (`api::system_mail`).
//!
//! Plus the last check of the stored account ([`Check`]): from
//! "Test connection", after saving a new connection and from
//! every send ([`record`]).
//!
//! Taken over from Roedy Mail (`crates/server/src/mailer/system_mail.rs`).

use anyhow::{Context as _, anyhow};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use jiff::Timestamp;
use roedy_jmap as jmap;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use url::{Host, Url};

use super::{Account, MailError};
use crate::{crypto::SecretKey, db::repo::app_settings};

/// Purpose for the app password's AAD; the row is the key in
/// `app_settings`.
pub const PASSWORD_PURPOSE: &str = "app_settings.system_mail.app_password";

/// Identity of the account for the selection on the page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Identity {
    pub id: String,
    pub name: String,
    pub email: String,
}

impl From<jmap::Identity> for Identity {
    fn from(identity: jmap::Identity) -> Self {
        Self {
            id: identity.id,
            name: identity.name,
            email: identity.email,
        }
    }
}

/// Last check of the stored account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Check {
    /// UTC with milliseconds, like the database's timestamps.
    pub at: String,
    pub ok: bool,
    /// Reason of an error ([`MailError::reason`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// For `no_mailbox` the role of the missing mailbox
    /// ([`MailError::mailbox_role`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// Identities from the last successful check, without placeholders.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub identities: Vec<Identity>,
}

/// Stored sending account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SystemMail {
    /// The Stalwart server's origin ([`normalize_server_url`]), e.g.
    /// `https://mail.example.com`; empty before the first save.
    pub server_url: String,
    /// Email address of the account, the user of the sign-in.
    pub user: String,
    /// App password, encrypted with [`PASSWORD_PURPOSE`], as Base64.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_password_enc: Option<String>,
    /// Identity (`mail.identity`); without it the first applies.
    pub identity_id: Option<String>,
    /// Sender name instead of the identity's (`mail.name`).
    pub sender_name: Option<String>,
    /// Reply-to address (`mail.replyTo`).
    pub reply_to: Option<String>,
    /// Copy in "Sent" (`mail.keepSent`).
    pub keep_sent: bool,
    /// Last check; missing as long as the connection is unchecked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check: Option<Check>,
}

/// What makes up a check (including the identity that `Mailer::test` checks
/// too, and the copy in "Sent", which needs that mailbox): a result only
/// applies as long as server, user, identity and the encrypted app password
/// are the same.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Credentials {
    server_url: String,
    user: String,
    identity_id: Option<String>,
    secret_enc: Option<String>,
    keep_sent: bool,
}

/// Empty account (without server and app password), copy in "Sent" by
/// default.
impl Default for SystemMail {
    fn default() -> Self {
        Self {
            server_url: String::new(),
            user: String::new(),
            app_password_enc: None,
            identity_id: None,
            sender_name: None,
            reply_to: None,
            keep_sent: true,
            check: None,
        }
    }
}

impl SystemMail {
    /// New sending account; sender name and reply-to address empty, copy in
    /// "Sent" by default.
    pub fn new(
        secrets: &SecretKey,
        server_url: &str,
        user: &str,
        app_password: &str,
        identity_id: Option<String>,
    ) -> anyhow::Result<Self> {
        let mut mail = Self {
            server_url: server_url.to_owned(),
            user: user.to_owned(),
            identity_id,
            ..Self::default()
        };
        mail.set_password(secrets, app_password)?;
        Ok(mail)
    }

    /// Stores the app password `plain` encrypted.
    pub fn set_password(&mut self, secrets: &SecretKey, plain: &str) -> anyhow::Result<()> {
        let sealed = secrets.seal(
            PASSWORD_PURPOSE,
            app_settings::SYSTEM_MAIL,
            plain.as_bytes(),
        )?;
        self.app_password_enc = Some(STANDARD.encode(sealed));
        Ok(())
    }

    /// Forgets the app password, e.g. because another server must not get
    /// it – and the last check, which was of the connection with it.
    pub fn forget_password(&mut self) {
        self.app_password_enc = None;
        self.check = None;
    }

    /// Decrypted app password, if there is one.
    pub fn password(&self, secrets: &SecretKey) -> anyhow::Result<Option<String>> {
        let Some(encoded) = &self.app_password_enc else {
            return Ok(None);
        };
        let sealed = STANDARD
            .decode(encoded)
            .context("app_settings.system_mail: app password is not Base64")?;
        let plain = secrets.open(PASSWORD_PURPOSE, app_settings::SYSTEM_MAIL, &sealed)?;
        String::from_utf8(plain)
            .map(Some)
            .context("app_settings.system_mail: app password is not UTF-8")
    }

    /// Whether server, user and app password are there: the account can
    /// send.
    pub fn is_complete(&self) -> bool {
        !self.server_url.is_empty() && !self.user.is_empty() && self.app_password_enc.is_some()
    }

    pub fn credentials(&self) -> Credentials {
        Credentials {
            server_url: self.server_url.clone(),
            user: self.user.clone(),
            identity_id: self.identity_id.clone(),
            secret_enc: self.app_password_enc.clone(),
            keep_sent: self.keep_sent,
        }
    }

    /// The server's base URL.
    pub fn base_url(&self) -> anyhow::Result<Url> {
        Url::parse(&self.server_url).context("app_settings.system_mail: server_url invalid")
    }

    /// Sign-in and sender for [`super::Mailer`].
    pub fn account(&self, secrets: &SecretKey) -> anyhow::Result<Account> {
        let password = self
            .password(secrets)?
            .ok_or_else(|| anyhow!("app_settings.system_mail: no app password"))?;
        Ok(Account {
            base_url: self.base_url()?,
            auth: jmap::Auth::Basic {
                username: self.user.clone(),
                password,
            },
            identity_id: self.identity_id.clone(),
            sender_name: self.sender_name.clone(),
            reply_to: self.reply_to.clone(),
            keep_sent: self.keep_sent,
        })
    }
}

/// Address of the Stalwart server as its origin: `https://`, `http://` only
/// for `localhost` and `127.0.0.1` (development), without user, path, query
/// or fragment. Error codes `required` and `invalid`.
pub fn normalize_server_url(raw: &str) -> Result<Url, &'static str> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err("required");
    }
    let url = Url::parse(raw.trim_end_matches('/')).map_err(|_| "invalid")?;
    let loopback = match url.host() {
        Some(Host::Domain(domain)) => {
            if !domain.split('.').all(is_dns_label) {
                return Err("invalid");
            }
            domain == "localhost"
        }
        // Exactly the address the page names, not all of 127/8.
        Some(Host::Ipv4(ip)) => ip == std::net::Ipv4Addr::LOCALHOST,
        Some(Host::Ipv6(_)) | None => return Err("invalid"),
    };
    let scheme_ok = url.scheme() == "https" || (url.scheme() == "http" && loopback);
    let bare = url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none();
    if !scheme_ok || !bare {
        return Err("invalid");
    }
    Url::parse(&url.origin().ascii_serialization()).map_err(|_| "invalid")
}

/// A DNS label of a host name: `a–z`, `0–9` and `-`, not at either end, at
/// most 63 characters.
fn is_dns_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= 63
        && !label.starts_with('-')
        && !label.ends_with('-')
        && label
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub fn load(conn: &Connection) -> anyhow::Result<Option<SystemMail>> {
    app_settings::get(conn, app_settings::SYSTEM_MAIL)
}

pub fn save(conn: &Connection, mail: &SystemMail) -> anyhow::Result<()> {
    app_settings::set(conn, app_settings::SYSTEM_MAIL, mail)
}

/// Stored sending account if it is complete ([`SystemMail::is_complete`]).
fn complete(conn: &Connection) -> anyhow::Result<Option<SystemMail>> {
    Ok(load(conn)?.filter(SystemMail::is_complete))
}

/// Whether a complete sending account is stored, without a connection test
/// (`system_mail_configured` in `auth/me`, `public/config` and `POST
/// invites`).
pub fn is_configured(conn: &Connection) -> anyhow::Result<bool> {
    Ok(complete(conn)?.is_some())
}

/// Sending account for [`super::Mailer::send`]; `None` if none is configured
/// (callers then do not send).
pub fn account(conn: &Connection, secrets: &SecretKey) -> anyhow::Result<Option<Account>> {
    complete(conn)?
        .map(|mail| mail.account(secrets))
        .transpose()
}

/// Like [`account`], plus the connection for [`record`].
pub fn account_with_credentials(
    conn: &Connection,
    secrets: &SecretKey,
) -> anyhow::Result<Option<(Account, Credentials)>> {
    complete(conn)?
        .map(|mail| Ok((mail.account(secrets)?, mail.credentials())))
        .transpose()
}

/// Result of a check or a send for [`record`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// Connected; a check brings the identities along, a send
    /// does not (then the previous ones stay).
    Ok(Option<Vec<Identity>>),
    /// No connection, with a reason and, for `no_mailbox`, the role of the
    /// missing mailbox.
    Err(&'static str, Option<&'static str>),
}

impl Outcome {
    /// Failed check or failed send.
    pub fn failed(error: &MailError) -> Self {
        Self::Err(error.reason(), error.mailbox_role())
    }

    /// Result of a send; `None` for errors that only concern this mail
    /// and say nothing about the connection.
    pub fn of_send(result: &Result<(), MailError>) -> Option<Self> {
        match result {
            Ok(()) => Some(Self::Ok(None)),
            Err(error) if is_connection_error(error) => Some(Self::failed(error)),
            Err(_) => None,
        }
    }
}

/// Errors that affect the account as a whole: sign-in, reachability,
/// session, identity, mailboxes – every error while opening the session
/// (also an unexpected status or an unreadable session document).
fn is_connection_error(error: &MailError) -> bool {
    match error {
        MailError::Locked(_) | MailError::Session(_) => true,
        MailError::Jmap(error) => matches!(
            error,
            jmap::Error::Unreachable
                | jmap::Error::AuthFailed
                | jmap::Error::Forbidden
                | jmap::Error::Throttled
                | jmap::Error::ForeignOrigin
                | jmap::Error::Unsupported(_)
                | jmap::Error::NoIdentity
                | jmap::Error::NoMailbox(_)
        ),
    }
}

/// After a successful result, a further success from sending writes
/// nothing for this long.
const REFRESH_SECS: i64 = 60;

/// Time like `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')` in SQLite.
pub fn timestamp(at: Timestamp) -> String {
    at.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// Writes the result to the stored account if it still has the connection
/// `credentials`; otherwise (changed or removed meanwhile) it is dropped.
/// Returns whether it was written.
pub fn record(
    conn: &mut Connection,
    credentials: &Credentials,
    at: Timestamp,
    outcome: Outcome,
) -> anyhow::Result<bool> {
    let tx = conn.transaction()?;
    let Some(mut mail) = load(&tx)? else {
        return Ok(false);
    };
    if mail.credentials() != *credentials {
        return Ok(false);
    }
    // A further success shortly after the last one only changes the time:
    // do not write on every mail.
    if outcome == Outcome::Ok(None)
        && mail.check.as_ref().is_some_and(|check| {
            check.ok
                && check.at.parse::<Timestamp>().is_ok_and(|last| {
                    at.duration_since(last) < jiff::SignedDuration::from_secs(REFRESH_SECS)
                })
        })
    {
        return Ok(false);
    }
    let identities = mail
        .check
        .take()
        .map(|check| check.identities)
        .unwrap_or_default();
    mail.check = Some(match outcome {
        Outcome::Ok(found) => Check {
            at: timestamp(at),
            ok: true,
            reason: None,
            role: None,
            identities: found.unwrap_or(identities),
        },
        Outcome::Err(reason, role) => Check {
            at: timestamp(at),
            ok: false,
            reason: Some(reason.to_owned()),
            role: role.map(str::to_owned),
            identities,
        },
    });
    save(&tx, &mail)?;
    tx.commit()?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::db::migrations;

    fn conn() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations::run(&mut conn).unwrap();
        conn
    }

    fn json_of(conn: &Connection) -> String {
        conn.query_row(
            "SELECT json FROM app_settings WHERE key = 'system_mail'",
            [],
            |row| row.get(0),
        )
        .unwrap()
    }

    const SERVER: &str = "https://mail.s1.test";

    #[test]
    fn stores_password_sealed_and_builds_account() {
        let conn = conn();
        let secrets = SecretKey::random().unwrap();
        assert!(!is_configured(&conn).unwrap());
        assert!(account(&conn, &secrets).unwrap().is_none());

        let mail =
            SystemMail::new(&secrets, SERVER, "noreply@example.com", "kT9v-Qm2x", None).unwrap();
        save(&conn, &mail).unwrap();
        let json = json_of(&conn);
        assert!(!json.contains("kT9v"), "{json}");
        assert!(!json.contains("check"), "{json}");
        assert_eq!(load(&conn).unwrap(), Some(mail));
        assert!(is_configured(&conn).unwrap());

        let account = account(&conn, &secrets).unwrap().unwrap();
        assert_eq!(account.base_url.as_str(), "https://mail.s1.test/");
        assert_eq!(
            account.auth,
            jmap::Auth::Basic {
                username: "noreply@example.com".into(),
                password: "kT9v-Qm2x".into(),
            }
        );
        assert!(account.keep_sent);
        assert_eq!(account.identity_id, None);

        // Another key cannot read the password.
        let other = SecretKey::random().unwrap();
        assert!(super::account(&conn, &other).is_err());

        // Without the app password the account is not configured.
        let mut mail = load(&conn).unwrap().unwrap();
        mail.forget_password();
        save(&conn, &mail).unwrap();
        assert!(!is_configured(&conn).unwrap());
        assert!(super::account(&conn, &secrets).unwrap().is_none());
    }

    #[test]
    fn password_is_bound_to_its_purpose() {
        let secrets = SecretKey::random().unwrap();
        let mail = SystemMail::new(&secrets, SERVER, "noreply@example.com", "x", None).unwrap();
        let sealed = STANDARD
            .decode(mail.app_password_enc.as_ref().unwrap())
            .unwrap();
        assert!(secrets.open("other", "system_mail", &sealed).is_err());
        assert_eq!(mail.password(&secrets).unwrap().as_deref(), Some("x"));
    }

    /// Server and user belong to the connection.
    #[test]
    fn server_and_user_are_part_of_the_connection() {
        let secrets = SecretKey::random().unwrap();
        let mail = SystemMail::new(&secrets, SERVER, "a@example.com", "pw", None).unwrap();
        let other_server = SystemMail {
            server_url: "https://mail.s2.test".into(),
            ..mail.clone()
        };
        assert_ne!(mail.credentials(), other_server.credentials());
        let other_user = SystemMail {
            user: "b@example.com".into(),
            ..mail.clone()
        };
        assert_ne!(mail.credentials(), other_user.credentials());
        let other_name = SystemMail {
            sender_name: Some("Example".into()),
            ..mail.clone()
        };
        assert_eq!(mail.credentials(), other_name.credentials());
    }

    #[test]
    fn server_urls_are_origins() {
        for (raw, origin) in [
            ("https://mail.example.com", "https://mail.example.com"),
            (" https://mail.example.com/ ", "https://mail.example.com"),
            (
                "https://mail.example.com:8443",
                "https://mail.example.com:8443",
            ),
            ("https://mail.example.com:443/", "https://mail.example.com"),
            ("http://localhost:8080", "http://localhost:8080"),
            ("http://127.0.0.1:8080", "http://127.0.0.1:8080"),
        ] {
            assert_eq!(
                normalize_server_url(raw)
                    .unwrap()
                    .origin()
                    .ascii_serialization(),
                origin,
                "{raw}"
            );
        }
        assert_eq!(normalize_server_url("  "), Err("required"));
        for raw in [
            "mail.example.com",
            "http://mail.example.com",
            "http://127.0.0.2",
            "https://mail.example.com/jmap",
            "https://mail.example.com/?x=1",
            "https://user@mail.example.com",
            "https://[::1]",
            "https://mail_1.example.com",
            "ftp://mail.example.com",
        ] {
            assert_eq!(normalize_server_url(raw), Err("invalid"), "{raw}");
        }
    }

    #[test]
    fn records_results_only_for_the_same_connection() {
        let mut conn = conn();
        let secrets = SecretKey::random().unwrap();
        let mail = SystemMail::new(&secrets, SERVER, "noreply@example.com", "x", None).unwrap();
        save(&conn, &mail).unwrap();
        let credentials = mail.credentials();
        let at = Timestamp::from_second(1_793_880_000).unwrap();
        let identity = Identity {
            id: "i1".into(),
            name: "Example".into(),
            email: "noreply@example.com".into(),
        };

        // A missing mailbox remembers its role, a success
        // afterwards forgets it (`GET` only names it for `err`).
        let missing = Outcome::Err("no_mailbox", Some("sent"));
        assert!(record(&mut conn, &credentials, at, missing).unwrap());
        let check = load(&conn).unwrap().unwrap().check.unwrap();
        assert_eq!(
            (check.ok, check.reason.as_deref(), check.role.as_deref()),
            (false, Some("no_mailbox"), Some("sent"))
        );

        let found = Outcome::Ok(Some(vec![identity.clone()]));
        assert!(record(&mut conn, &credentials, at, found).unwrap());
        let check = load(&conn).unwrap().unwrap().check.unwrap();
        assert_eq!(check.at, "2026-11-05T12:00:00.000Z");
        assert!(check.ok);
        assert_eq!((check.reason, check.role), (None, None));
        assert_eq!(check.identities, vec![identity.clone()]);

        // An error keeps the identities, a send without them too.
        let later = at + Duration::from_secs(60);
        assert!(
            record(
                &mut conn,
                &credentials,
                later,
                Outcome::Err("auth_failed", None)
            )
            .unwrap()
        );
        let check = load(&conn).unwrap().unwrap().check.unwrap();
        assert_eq!(
            (check.ok, check.reason.as_deref()),
            (false, Some("auth_failed"))
        );
        assert_eq!(check.identities, vec![identity.clone()]);
        assert!(record(&mut conn, &credentials, later, Outcome::Ok(None)).unwrap());
        let check = load(&conn).unwrap().unwrap().check.unwrap();
        assert!(check.ok && check.reason.is_none());
        assert_eq!(check.identities, vec![identity]);
        // Further successes from sending only write after a minute.
        let soon = later + Duration::from_secs(30);
        assert!(!record(&mut conn, &credentials, soon, Outcome::Ok(None)).unwrap());
        let minute = later + Duration::from_secs(61);
        assert!(record(&mut conn, &credentials, minute, Outcome::Ok(None)).unwrap());
        assert_eq!(
            load(&conn).unwrap().unwrap().check.unwrap().at,
            "2026-11-05T12:02:01.000Z"
        );

        // Another identity or another copy setting: the result does not
        // apply to the account.
        let mut other = load(&conn).unwrap().unwrap();
        other.identity_id = Some("i2".into());
        assert_ne!(other.credentials(), credentials);
        let mut other = load(&conn).unwrap().unwrap();
        other.keep_sent = !other.keep_sent;
        assert_ne!(other.credentials(), credentials);

        // New secret: the old result no longer applies to the account.
        let mut changed = load(&conn).unwrap().unwrap();
        changed.set_password(&secrets, "new").unwrap();
        changed.check = None;
        save(&conn, &changed).unwrap();
        assert!(!record(&mut conn, &credentials, later, Outcome::Ok(None)).unwrap());
        assert_eq!(load(&conn).unwrap().unwrap().check, None);
    }

    #[test]
    fn only_connection_errors_of_a_send_change_the_status() {
        assert_eq!(Outcome::of_send(&Ok(())), Some(Outcome::Ok(None)));
        for (error, reason) in [
            (MailError::Locked(Duration::from_secs(5)), "auth_locked"),
            (MailError::Jmap(jmap::Error::AuthFailed), "auth_failed"),
            (MailError::Jmap(jmap::Error::Unreachable), "unreachable"),
            (MailError::Jmap(jmap::Error::NoIdentity), "no_identity"),
        ] {
            assert_eq!(
                Outcome::of_send(&Err(error)),
                Some(Outcome::Err(reason, None))
            );
        }
        assert_eq!(
            Outcome::of_send(&Err(MailError::Jmap(jmap::Error::NoMailbox("sent")))),
            Some(Outcome::Err("no_mailbox", Some("sent")))
        );
        // Every error while opening the session, also unexpected ones.
        for (error, reason) in [
            (jmap::Error::Status(503), "http_status"),
            (jmap::Error::InvalidResponse, "invalid_response"),
        ] {
            assert_eq!(
                Outcome::of_send(&Err(MailError::Session(error))),
                Some(Outcome::Err(reason, None))
            );
        }
        for error in [
            jmap::Error::NotCreated {
                kind: "invalidRecipients".into(),
                description: None,
            },
            jmap::Error::Method("serverFail".into()),
            jmap::Error::InvalidResponse,
        ] {
            assert_eq!(Outcome::of_send(&Err(MailError::Jmap(error))), None);
        }
    }
}
