//! Maintenance mode (Administration › Maintenance; docs/app-contract.md ›
//! Maintenance mode): while it is on, only the hub's administrators use the
//! hub and the apps. Everyone else – signed in or not – gets `503
//! maintenance` with `Retry-After`, and the frame's notice bar says why.
//!
//! The state lives in `app_settings.maintenance` ([`Mode`]) and in memory
//! (`instance::Instance::maintenance`), set after every change while still
//! on the database thread; it is switched by `api::maintenance`. Unlike Roedy
//! Mail, nobody is signed out: sessions stay, so that people go on where
//! they were once the mode is off, without a new sign-in and second factor.
//! Instead:
//!
//! - [`guard`] behind the API's session check answers `503 maintenance` to
//!   every request of a session without administrator rights, except the
//!   few the web app needs to show the maintenance page and to sign out
//!   ([`OPEN_PATHS`]); requests without a session go on (sign-in refuses
//!   people without administrator rights itself, `api::auth`).
//! - the gateway answers `503 maintenance` to every request under an app's
//!   prefix that does not come from an administrator's session, and closes
//!   the others' open streams and WebSockets when the mode goes on
//!   (`gateway::sessions::Streams::end_maintenance`).
//!
//! The internal API, the event delivery and the health checks go on: the
//! apps' backends keep working, only people stay out.

use std::{str::FromStr as _, time::Duration};

use axum::{
    extract::{Request, State},
    http::Method,
    middleware::Next,
    response::{IntoResponse as _, Response},
};
use jiff::Timestamp;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::{
    api::{ApiError, PREFIX},
    app::AppState,
    auth::AuthUser,
    db::repo::app_settings,
    instance::{self, Localized},
};

/// Key in `app_settings`.
pub const KEY: &str = "maintenance";

/// `Retry-After` without an expected end (or once it has passed).
pub const RETRY_DEFAULT: Duration = Duration::from_secs(300);
/// The shortest `Retry-After`, also shortly before the expected end.
pub const RETRY_MIN: Duration = Duration::from_secs(30);

/// Paths of the API (below [`PREFIX`]) that a session without
/// administrator rights still reaches in maintenance mode: what the web app
/// needs to show the maintenance page in the account's language, the notice
/// bar, and to sign out.
pub const OPEN_PATHS: [(Method, &str); 5] = [
    (Method::GET, "/public/config"),
    (Method::GET, "/notices"),
    (Method::GET, "/session"),
    (Method::GET, "/settings"),
    (Method::POST, "/auth/logout"),
];

/// State of the maintenance mode.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Mode {
    pub on: bool,
    /// A notice of the administrators, shown instead of the default text;
    /// empty in both languages: the default text.
    pub message: Localized,
    /// Expected end (RFC 3339): shown, and the base of `Retry-After`. The
    /// mode does not end by itself.
    pub until: Option<String>,
    /// When it went on (RFC 3339); `None` while off.
    pub since: Option<String>,
}

impl Mode {
    /// From the database; off without a (readable) entry.
    pub fn load(conn: &Connection) -> anyhow::Result<Self> {
        Ok(instance::load(conn, KEY, |_| Self::default())?.unwrap_or_default())
    }

    pub fn save(&self, conn: &Connection) -> anyhow::Result<()> {
        app_settings::set(conn, KEY, self)
    }

    /// The expected end, if it is set and readable.
    pub fn until(&self) -> Option<Timestamp> {
        self.until
            .as_deref()
            .and_then(|until| Timestamp::from_str(until).ok())
    }

    /// Whether a request of someone with (`admin`) or without administrator
    /// rights is answered with `503 maintenance`.
    pub fn blocks(&self, admin: bool) -> bool {
        self.on && !admin
    }

    /// `Retry-After` at `now`: until the expected end, at least
    /// [`RETRY_MIN`]; [`RETRY_DEFAULT`] without one or once it has passed.
    pub fn retry_after(&self, now: Timestamp) -> Duration {
        let Some(until) = self.until() else {
            return RETRY_DEFAULT;
        };
        let left = until.duration_since(now);
        if left.is_negative() || left.is_zero() {
            return RETRY_DEFAULT;
        }
        Duration::try_from(left)
            .unwrap_or(RETRY_DEFAULT)
            .max(RETRY_MIN)
    }

    /// The error of a refused request at `now`.
    pub fn error(&self, now: Timestamp) -> ApiError {
        ApiError::Maintenance(self.retry_after(now))
    }
}

/// Whether `method` and `path` (with or without [`PREFIX`]) are open to
/// sessions without administrator rights in maintenance mode.
fn is_open(method: &Method, path: &str) -> bool {
    let path = path.strip_prefix(PREFIX).unwrap_or(path);
    let path = path.strip_suffix('/').unwrap_or(path);
    let method = if *method == Method::HEAD {
        &Method::GET
    } else {
        method
    };
    OPEN_PATHS
        .iter()
        .any(|(open_method, open_path)| open_method == method && *open_path == path)
}

/// API middleware behind `auth::extract::resolve`: in maintenance mode a
/// session without administrator rights gets `503 maintenance` outside
/// [`OPEN_PATHS`]. The session stays.
pub async fn guard(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let blocked = request
        .extensions()
        .get::<AuthUser>()
        .is_some_and(|user| !user.is_admin())
        && !is_open(request.method(), request.uri().path());
    if blocked {
        let mode = state.instance.maintenance();
        if mode.on {
            return mode.error(Timestamp::now()).into_response();
        }
    }
    next.run(request).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;

    fn conn() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations::run(&mut conn).unwrap();
        conn
    }

    #[test]
    fn off_without_entry_and_unreadable_counts_as_off() {
        let conn = conn();
        assert_eq!(Mode::load(&conn).unwrap(), Mode::default());
        app_settings::set(&conn, KEY, &"broken").unwrap();
        assert_eq!(Mode::load(&conn).unwrap(), Mode::default());
        let mode = Mode {
            on: true,
            message: Localized {
                en: "Back soon".into(),
                de: String::new(),
            },
            until: Some("2026-11-28T20:00:00Z".into()),
            since: Some("2026-11-28T18:00:00Z".into()),
        };
        mode.save(&conn).unwrap();
        assert_eq!(Mode::load(&conn).unwrap(), mode);
    }

    #[test]
    fn only_administrators_pass_while_on() {
        let mut mode = Mode::default();
        assert!(!mode.blocks(false));
        mode.on = true;
        assert!(mode.blocks(false));
        assert!(!mode.blocks(true));
    }

    #[test]
    fn retry_after_follows_the_expected_end() {
        let now: Timestamp = "2026-11-28T18:00:00Z".parse().unwrap();
        let mut mode = Mode {
            on: true,
            ..Mode::default()
        };
        assert_eq!(mode.retry_after(now), RETRY_DEFAULT);
        mode.until = Some("2026-11-28T19:00:00Z".into());
        assert_eq!(mode.retry_after(now), Duration::from_secs(3600));
        mode.until = Some("2026-11-28T18:00:10Z".into());
        assert_eq!(mode.retry_after(now), RETRY_MIN);
        // Passed or unreadable: the default.
        mode.until = Some("2026-11-28T17:00:00Z".into());
        assert_eq!(mode.retry_after(now), RETRY_DEFAULT);
        mode.until = Some("soon".into());
        assert_eq!(mode.retry_after(now), RETRY_DEFAULT);
    }

    #[test]
    fn open_paths_with_and_without_prefix() {
        assert!(is_open(&Method::GET, "/api/v1/session"));
        assert!(is_open(&Method::HEAD, "/session"));
        assert!(is_open(&Method::GET, "/notices"));
        assert!(is_open(&Method::POST, "/api/v1/auth/logout"));
        assert!(!is_open(&Method::PUT, "/settings"));
        assert!(!is_open(&Method::GET, "/apps"));
        assert!(!is_open(&Method::GET, "/sessionx"));
        assert!(!is_open(&Method::POST, "/auth/login"));
    }
}
