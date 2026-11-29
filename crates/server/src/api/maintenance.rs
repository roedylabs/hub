//! Administration › Maintenance: maintenance mode and storage.
//!
//! - `GET admin/maintenance`: the state ([`Mode`]: `on`, `message` per
//!   language, `until`, `since`).
//! - `PUT admin/maintenance`: changes the given fields; `message: null`
//!   (or empty texts) brings back the default text, `until: null` removes
//!   the expected end, which must lie ahead (422 `until: past`). Turning it
//!   on keeps everyone but administrators out of the hub and the apps at
//!   once, their open streams and WebSockets included
//!   (`crate::maintenance`); turning it off removes the expected end.
//!   Recorded in the audit log: on (`maintenance.on`), off
//!   (`maintenance.off`), and a changed notice or end while on
//!   (`maintenance.update`) – what people see.
//! - `GET admin/storage`: the database's size and its free space in bytes,
//!   the last compaction, and the backups' size and count
//!   (`api::backups`).
//! - `POST admin/storage/compact`: "Compact" (`VACUUM`), plus `freed`, the
//!   bytes it gave back (`null` while SQLite's checkpoint was blocked). It returns the free space to the file system: the
//!   hub deletes delivered events, ended sessions and old audit entries
//!   every day, and SQLite keeps their pages for later.
//!
//! Taken over from Roedy Mail (`crates/server/src/api/maintenance.rs`) with
//! texts per language and the expected end, without the logo's share of the
//! storage and the browsers' cache version; the backups are in
//! `api::backups`.

use axum::{
    Json, Router,
    extract::State,
    routing::{get, post},
};
use jiff::Timestamp;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::{
    ApiError, FieldErrors, JsonBody, notices::TextsInput, nullable, organization::text_error,
};
use crate::{
    app::AppState,
    auth::{AdminUser, AuthUser},
    client_ip::ClientIp,
    db::{
        self,
        repo::{
            app_settings,
            audit_log::{self, Category, Entry},
        },
    },
    instance::{self, Localized},
    maintenance::Mode,
};

/// Longest notice per language in characters.
pub const MAX_MESSAGE: usize = 500;
/// Key in `app_settings`: time of the last compaction.
const COMPACTED_AT: &str = "storage_compacted_at";

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/admin/maintenance", get(show).put(update))
        .route("/admin/storage", get(storage))
        .route("/admin/storage/compact", post(compact))
}

async fn show(State(state): State<AppState>, _: AdminUser) -> Json<Mode> {
    Json(state.instance.maintenance())
}

/// Body of `PUT`: the changed fields.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Body {
    on: Option<bool>,
    #[serde(default, deserialize_with = "nullable")]
    message: Option<Option<TextsInput>>,
    #[serde(default, deserialize_with = "nullable")]
    until: Option<Option<String>>,
}

/// The checked changes of a [`Body`].
#[derive(Debug)]
struct Change {
    on: Option<bool>,
    message: Option<Localized>,
    /// `Some(None)` removes the expected end.
    until: Option<Option<String>>,
}

impl Body {
    /// Trims and checks the given fields at `now`.
    fn checked(self, now: Timestamp) -> Result<Change, ApiError> {
        let mut errors = FieldErrors::default();
        let message = self.message.map(|message| {
            let texts = message.unwrap_or_default().trimmed();
            for (lang, text) in [("en", &texts.en), ("de", &texts.de)] {
                // The input field has several lines.
                if let Some(code) = text_error(&text.replace('\n', " "), MAX_MESSAGE) {
                    errors.code(&format!("message.{lang}"), code);
                }
            }
            texts
        });
        let until = self.until.map(|until| {
            let until = until.map(|value| value.trim().to_owned());
            match until.as_deref().filter(|value| !value.is_empty()) {
                None => None,
                Some(value) => match value.parse::<Timestamp>() {
                    Ok(at) if at <= now => {
                        errors.code("until", "past");
                        None
                    }
                    Ok(at) => Some(at.to_string()),
                    Err(_) => {
                        errors.code("until", "invalid");
                        None
                    }
                },
            }
        });
        if !errors.is_empty() {
            return Err(errors.into_error());
        }
        Ok(Change {
            on: self.on,
            message,
            until,
        })
    }
}

/// The next state after `change` at `now`.
fn apply(before: &Mode, change: Change, now: Timestamp) -> Mode {
    let on = change.on.unwrap_or(before.on);
    Mode {
        on,
        message: change.message.unwrap_or_else(|| before.message.clone()),
        // An expected end belongs to one period of maintenance.
        until: if on {
            change.until.unwrap_or_else(|| before.until.clone())
        } else {
            None
        },
        since: match (before.on, on) {
            (false, true) => Some(now.to_string()),
            (true, true) => before.since.clone(),
            (_, false) => None,
        },
    }
}

fn entry(action: &'static str, user: &AuthUser, ip: ClientIp) -> Entry {
    Entry::new(Category::System, action).actor(user).ip(ip.0)
}

/// Turning on, turning off and "Save". The in-memory state follows on the
/// database thread, so concurrent calls set it in the order of their
/// transactions; the gateway then closes the streams of everyone but
/// administrators.
async fn update(
    State(state): State<AppState>,
    AdminUser(user): AdminUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<Body>,
) -> Result<Json<Mode>, ApiError> {
    let now = Timestamp::now();
    let change = body.checked(now)?;
    let instance = state.instance.clone();
    let streams = state.gateway.streams.clone();
    let mode = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        let before = Mode::load(&tx)?;
        let next = apply(&before, change, now);
        if next != before {
            next.save(&tx)?;
        }
        let action = match (before.on, next.on) {
            (false, true) => Some("maintenance.on"),
            (true, false) => Some("maintenance.off"),
            (true, true) if next != before => Some("maintenance.update"),
            _ => None,
        };
        if let Some(action) = action {
            let mut audit = entry(action, &user, ip);
            if next.on {
                audit = audit.details(json!({ "until": next.until }));
            }
            audit_log::insert(&tx, &audit)?;
        }
        tx.commit()?;
        instance.set_maintenance(next.clone());
        if next.on && !before.on {
            // After the state: a request registered from now on sees it.
            streams.end_maintenance();
        }
        Ok(next)
    })
    .await?;
    Ok(Json(mode))
}

/// Response of `storage`, sizes in bytes.
#[derive(Debug, Serialize)]
struct Storage {
    /// The database file, free pages included.
    database: i64,
    /// Free pages, which "Compact" gives back.
    free: i64,
    /// Last compaction (RFC 3339).
    compacted_at: Option<String>,
    /// All backups together (`api::backups`).
    backups: BackupUsage,
}

/// Size in bytes and count of the backups.
#[derive(Debug, Clone, Copy, Default, Serialize)]
struct BackupUsage {
    size: u64,
    count: usize,
}

impl BackupUsage {
    /// Reads the backup directory on a blocking thread of its own; an
    /// unreadable directory counts as none (and is logged).
    async fn read(state: &AppState) -> Self {
        let backups = state.backups.clone();
        match db::blocking(move || Ok(backups.usage()?)).await {
            Ok((size, count)) => Self { size, count },
            Err(error) => {
                tracing::warn!("backup directory not readable: {error:#}");
                Self::default()
            }
        }
    }
}

impl Storage {
    fn load(conn: &Connection, backups: BackupUsage) -> anyhow::Result<Self> {
        Ok(Self {
            database: db::size(conn)?,
            free: db::free(conn)?,
            compacted_at: instance::load(conn, COMPACTED_AT, |_| None)?.flatten(),
            backups,
        })
    }
}

async fn storage(State(state): State<AppState>, _: AdminUser) -> Result<Json<Storage>, ApiError> {
    let backups = BackupUsage::read(&state).await;
    let storage = db::call(&state.db, move |conn| Storage::load(conn, backups)).await?;
    Ok(Json(storage))
}

/// Response of `storage/compact`: the new sizes and what it gave back.
#[derive(Debug, Serialize)]
struct Compacted {
    #[serde(flatten)]
    storage: Storage,
    /// Bytes given back to the file system, measured right around it;
    /// `null` while SQLite's checkpoint was blocked (the space is still in
    /// the `-wal` file then).
    freed: Option<i64>,
}

/// "Compact": `VACUUM`, then the new sizes. Recorded with the bytes given
/// back (`storage.compact`).
async fn compact(
    State(state): State<AppState>,
    AdminUser(user): AdminUser,
    ip: ClientIp,
) -> Result<Json<Compacted>, ApiError> {
    let backups = BackupUsage::read(&state).await;
    let storage = db::call(&state.db, move |conn| {
        let before = db::size(conn)?;
        let returned = db::compact(conn)?;
        let freed = returned.then(|| db::size(conn).map(|after| (before - after).max(0)));
        let freed = freed.transpose()?;
        let tx = conn.transaction()?;
        app_settings::set(&tx, COMPACTED_AT, &Timestamp::now().to_string())?;
        audit_log::insert(
            &tx,
            &entry("storage.compact", &user, ip).details(json!({ "freed": freed })),
        )?;
        tx.commit()?;
        Ok(Compacted {
            storage: Storage::load(conn, backups)?,
            freed,
        })
    })
    .await?;
    Ok(Json(storage))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> Timestamp {
        "2026-11-28T18:00:00Z".parse().unwrap()
    }

    fn body(value: serde_json::Value) -> Body {
        serde_json::from_value(value).unwrap()
    }

    fn fields(error: ApiError) -> serde_json::Value {
        match error {
            ApiError::Rejected { extra, .. } => extra["fields"].clone(),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn checks_message_and_until() {
        let change = body(json!({
            "on": true,
            "message": { "en": "  Back soon\nPromise  ", "de": "" },
            "until": "2026-11-28T20:00:00+01:00",
        }))
        .checked(now())
        .unwrap();
        assert_eq!(change.on, Some(true));
        let message = change.message.unwrap();
        assert_eq!(
            (message.en.as_str(), message.de.as_str()),
            ("Back soon\nPromise", "")
        );
        assert_eq!(change.until, Some(Some("2026-11-28T19:00:00Z".into())));

        let error = body(json!({
            "message": { "en": "x".repeat(MAX_MESSAGE + 1), "de": "a\u{7}" },
            "until": "2026-11-28T17:59:59Z",
        }))
        .checked(now())
        .unwrap_err();
        assert_eq!(
            fields(error),
            json!({
                "message.en": { "code": "too_long" },
                "message.de": { "code": "invalid" },
                "until": { "code": "past" },
            })
        );
        let error = body(json!({ "until": "tonight" }))
            .checked(now())
            .unwrap_err();
        assert_eq!(fields(error), json!({ "until": { "code": "invalid" } }));

        // `null` and empty texts: back to the default; `null` and "": no end.
        let change = body(json!({ "message": null, "until": "" }))
            .checked(now())
            .unwrap();
        assert_eq!(change.message, Some(Localized::default()));
        assert_eq!(change.until, Some(None));
        assert!(serde_json::from_value::<Body>(json!({ "of": true })).is_err());
    }

    #[test]
    fn since_and_until_follow_the_switch() {
        let off = Mode::default();
        let on = apply(
            &off,
            Change {
                on: Some(true),
                message: None,
                until: Some(Some("2026-11-28T20:00:00Z".into())),
            },
            now(),
        );
        assert!(on.on);
        assert_eq!(on.since.as_deref(), Some("2026-11-28T18:00:00Z"));
        assert_eq!(on.until.as_deref(), Some("2026-11-28T20:00:00Z"));

        // A change while on keeps when it started.
        let later: Timestamp = "2026-11-28T19:00:00Z".parse().unwrap();
        let changed = apply(
            &on,
            Change {
                on: None,
                message: Some(Localized {
                    en: "Soon".into(),
                    de: String::new(),
                }),
                until: None,
            },
            later,
        );
        assert_eq!(changed.since, on.since);
        assert_eq!(changed.until, on.until);
        assert_eq!(changed.message.en, "Soon");

        // Off: no start, no end; the notice stays for next time.
        let off = apply(
            &changed,
            Change {
                on: Some(false),
                message: None,
                until: None,
            },
            later,
        );
        assert_eq!((off.on, off.since, off.until), (false, None, None));
        assert_eq!(off.message.en, "Soon");
    }
}
