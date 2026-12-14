//! Instance-wide details for everyone: maintenance mode and banner
//! (Administration › Maintenance and Banner).
//!
//! They live in `app_settings` (keys `maintenance::KEY` and `banner::KEY`)
//! and in memory ([`Instance`], loaded at startup, set after every change
//! while still on the database thread). The API (`GET public/config`, `GET
//! notices`, the maintenance guard …) and the gateway read from there – one
//! source without a database query per request.
//! Changed by: `api::maintenance` and `api::banner`.
//!
//! Taken over from Roedy Mail (`crates/server/src/instance.rs`) without the
//! update hint, the browser cache version, the app name, the branding and
//! the organization: the hub's name is fixed (`mailer::templates::APP_NAME`).

use std::sync::{PoisonError, RwLock};

use rusqlite::Connection;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;

use crate::{banner::Banner, db::repo::app_settings, maintenance::Mode};

/// A text of the administrators in English and German; empty means "not
/// given". Where one language is empty, people of that language read the
/// other one's text ([`Self::filled`]).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Localized {
    pub en: String,
    pub de: String,
}

impl Localized {
    /// Empty in both languages.
    pub fn is_empty(&self) -> bool {
        self.en.is_empty() && self.de.is_empty()
    }

    /// Both languages with a text where one has one: an empty one takes
    /// the other's.
    pub fn filled(&self) -> Self {
        let pick = |own: &String, other: &String| if own.is_empty() { other } else { own }.clone();
        Self {
            en: pick(&self.en, &self.de),
            de: pick(&self.de, &self.en),
        }
    }
}

/// Reads `key`; `T` itself tolerates missing and unknown fields. If a value
/// does not fit (say a text instead of a number), `fallback` applies with a
/// warning – otherwise the server would not start, and `PUT` could never
/// replace the entry.
pub(crate) fn load<T: DeserializeOwned>(
    conn: &Connection,
    key: &str,
    fallback: impl FnOnce(&Value) -> T,
) -> anyhow::Result<Option<T>> {
    let Some(value) = app_settings::get::<Value>(conn, key)? else {
        return Ok(None);
    };
    Ok(Some(serde_json::from_value(value.clone()).unwrap_or_else(
        |error| {
            tracing::warn!("app_settings.{key} unreadable, using default: {error}");
            fallback(&value)
        },
    )))
}

/// The in-memory state.
#[derive(Default)]
pub struct Instance {
    maintenance: RwLock<Mode>,
    banner: RwLock<Banner>,
}

impl Instance {
    /// Reads everything from the database.
    pub fn load(&self, conn: &Connection) -> anyhow::Result<()> {
        self.set_maintenance(Mode::load(conn)?);
        self.set_banner(Banner::load(conn)?);
        Ok(())
    }

    /// Maintenance mode (`crate::maintenance`).
    pub fn maintenance(&self) -> Mode {
        self.maintenance
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// Whether maintenance mode is on, without copying its texts (every
    /// request through the gateway asks).
    pub fn maintenance_on(&self) -> bool {
        self.maintenance
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .on
    }

    pub fn set_maintenance(&self, mode: Mode) {
        *self
            .maintenance
            .write()
            .unwrap_or_else(PoisonError::into_inner) = mode;
    }

    /// The banner (`crate::banner`).
    pub fn banner(&self) -> Banner {
        self.banner
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    pub fn set_banner(&self, banner: Banner) {
        *self.banner.write().unwrap_or_else(PoisonError::into_inner) = banner;
    }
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
    fn defaults_without_entries() {
        let conn = conn();
        let instance = Instance::default();
        instance.load(&conn).unwrap();
        assert_eq!(instance.maintenance(), Mode::default());
        assert!(!instance.maintenance_on());
        assert_eq!(instance.banner(), Banner::default());
    }

    #[derive(Debug, Default, PartialEq, Eq, Deserialize)]
    #[serde(default)]
    struct Sample {
        count: u32,
    }

    #[test]
    fn unreadable_entries_fall_back_instead_of_failing() {
        let conn = conn();
        let fallback = |_: &Value| Sample { count: 1 };
        assert_eq!(load(&conn, "sample", fallback).unwrap(), None);
        // Unknown fields from another program version are no reason.
        app_settings::set(
            &conn,
            "sample",
            &serde_json::json!({ "count": 7, "fax": "0" }),
        )
        .unwrap();
        assert_eq!(
            load(&conn, "sample", fallback).unwrap(),
            Some(Sample { count: 7 })
        );
        app_settings::set(&conn, "sample", &serde_json::json!({ "count": "seven" })).unwrap();
        assert_eq!(
            load(&conn, "sample", fallback).unwrap(),
            Some(Sample { count: 1 })
        );
    }
}
