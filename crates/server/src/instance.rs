//! Instance-wide details for everyone: organization (Administration ›
//! Organization), maintenance mode and banner (Administration › Maintenance
//! and Banner).
//!
//! They live in `app_settings` (keys [`ORG`], `maintenance::KEY` and
//! `banner::KEY`) and in memory ([`Instance`], loaded at startup, set after
//! every change while still on the database thread). `GET session`, `GET
//! public/config`, `GET notices`, the gateway, the issuer of authenticator
//! apps and `AppState::brand` (mails) read from there – one source without a
//! database query per request.
//! Changed by: `api::organization`, `api::maintenance` and `api::banner`.
//!
//! Taken over from Roedy Mail (`crates/server/src/instance.rs`) without the
//! update hint, the browser cache version, the app name and the branding:
//! the hub's name is the organization's name.

use std::sync::{PoisonError, RwLock};

use rusqlite::Connection;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;

use crate::{
    banner::Banner, db::repo::app_settings, mailer::templates::APP_NAME, maintenance::Mode,
};

/// Key of the organization in `app_settings`.
pub const ORG: &str = "org";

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

/// Organization details; `None` means "not specified" (an empty field on the
/// page).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Org {
    /// Also the hub's name (`GET session` › `hub.name`, mails, authenticator
    /// apps); without it "Roedy Hub".
    pub name: Option<String>,
    pub website: Option<String>,
    pub help: Option<String>,
    /// Support email.
    pub email: Option<String>,
    pub imprint: Option<String>,
    pub privacy: Option<String>,
    pub terms: Option<String>,
    /// Repository address (source code, AGPL).
    pub source: Option<String>,
}

impl Org {
    /// The fields in the order of the page, for validation and the audit log.
    pub fn fields_mut(&mut self) -> [(&'static str, &mut Option<String>); 8] {
        [
            ("name", &mut self.name),
            ("website", &mut self.website),
            ("help", &mut self.help),
            ("email", &mut self.email),
            ("imprint", &mut self.imprint),
            ("privacy", &mut self.privacy),
            ("terms", &mut self.terms),
            ("source", &mut self.source),
        ]
    }

    /// The hub's name: the organization's or "Roedy Hub".
    pub fn hub_name(&self) -> &str {
        self.name.as_deref().unwrap_or(APP_NAME)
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

/// Organization from the database; without a (readable) entry nothing is
/// specified.
pub fn load_org(conn: &Connection) -> anyhow::Result<Org> {
    Ok(load(conn, ORG, |_| Org::default())?.unwrap_or_default())
}

/// The in-memory state.
#[derive(Default)]
pub struct Instance {
    org: RwLock<Org>,
    maintenance: RwLock<Mode>,
    banner: RwLock<Banner>,
}

impl Instance {
    /// Reads everything from the database.
    pub fn load(&self, conn: &Connection) -> anyhow::Result<()> {
        self.set_org(load_org(conn)?);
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

    pub fn org(&self) -> Org {
        self.org
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    pub fn set_org(&self, org: Org) {
        *self.org.write().unwrap_or_else(PoisonError::into_inner) = org;
    }

    /// The hub's name ([`Org::hub_name`]).
    pub fn name(&self) -> String {
        self.org
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .hub_name()
            .to_owned()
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
        assert_eq!(load_org(&conn).unwrap(), Org::default());
        let instance = Instance::default();
        instance.load(&conn).unwrap();
        assert_eq!(instance.name(), "Roedy Hub");
    }

    #[test]
    fn reads_tolerantly() {
        let conn = conn();
        // Missing and unknown fields from another program version.
        conn.execute(
            "INSERT INTO app_settings (key, json) VALUES \
             ('org', '{\"name\":\"Example Inc.\",\"fax\":\"0\"}')",
            [],
        )
        .unwrap();
        let instance = Instance::default();
        instance.load(&conn).unwrap();
        assert_eq!(instance.name(), "Example Inc.");
        assert_eq!(instance.org().email, None);
    }

    #[test]
    fn unreadable_entries_fall_back_instead_of_failing() {
        let conn = conn();
        conn.execute(
            "INSERT INTO app_settings (key, json) VALUES ('org', '{\"name\":7}')",
            [],
        )
        .unwrap();
        assert_eq!(load_org(&conn).unwrap(), Org::default());
    }
}
