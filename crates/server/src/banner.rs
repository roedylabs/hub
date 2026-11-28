//! The banner (Administration › Banner): a notice of the administrators
//! for everyone, in English and German, shown at the top of the hub and of
//! every app by the frame's notice bar (docs/app-contract.md ›
//! `<roedy-notice-bar>`, `GET /api/v1/notices`).
//!
//! It lives in `app_settings.banner` ([`Banner`]) and in memory
//! (`instance::Instance::banner`); it is changed by `api::banner`. Every
//! change raises `revision`: a browser that closed the banner remembers the
//! revision and shows it again after the next change. An end time (`ends_at`)
//! hides it from then on without another change.
//!
//! Taken over from Roedy Mail (`crates/server/src/instance.rs` › `Banner`)
//! with texts per language and the end time.

use std::str::FromStr as _;

use jiff::Timestamp;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::{
    db::repo::app_settings,
    instance::{self, Localized},
};

/// Key in `app_settings`.
pub const KEY: &str = "banner";

/// Colours; the first is the default.
pub const TONES: [&str; 4] = ["accent", "soft", "dark", "warning"];
/// Icons (Tabler names, as the web app and the frame draw them); the first
/// is the default.
pub const ICONS: [&str; 8] = [
    "ti-speakerphone",
    "ti-info-circle",
    "ti-alert-triangle",
    "ti-calendar-event",
    "ti-sparkles",
    "ti-tool",
    "ti-gift",
    "ti-heart",
];

/// Content and look of the banner, whether it is on, and its revision.
/// Empty texts mean "not given"; a language without a text shows the other
/// one's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Banner {
    pub on: bool,
    /// Short, in bold; required while on.
    pub title: Localized,
    pub text: Localized,
    /// `https://…`; empty: no link.
    pub link: String,
    /// The link's button; empty: "Learn more".
    pub link_label: Localized,
    pub tone: String,
    pub icon: String,
    /// Whether people may close it (until the next change).
    pub closable: bool,
    /// From then on it is no longer shown (RFC 3339); `None`: until it is
    /// switched off.
    pub ends_at: Option<String>,
    /// Raised by every change.
    pub revision: u64,
}

impl Default for Banner {
    /// Empty, off, closable.
    fn default() -> Self {
        Self {
            on: false,
            title: Localized::default(),
            text: Localized::default(),
            link: String::new(),
            link_label: Localized::default(),
            tone: TONES[0].into(),
            icon: ICONS[0].into(),
            closable: true,
            ends_at: None,
            revision: 0,
        }
    }
}

impl Banner {
    /// From the database; empty and off without a (readable) entry.
    pub fn load(conn: &Connection) -> anyhow::Result<Self> {
        Ok(instance::load(conn, KEY, |_| Self::default())?.unwrap_or_default())
    }

    pub fn save(&self, conn: &Connection) -> anyhow::Result<()> {
        app_settings::set(conn, KEY, self)
    }

    /// The end time, if it is set and readable.
    pub fn ends_at(&self) -> Option<Timestamp> {
        self.ends_at
            .as_deref()
            .and_then(|at| Timestamp::from_str(at).ok())
    }

    /// Whether it is shown at `now`: on, with a title, its end not reached.
    pub fn shown(&self, now: Timestamp) -> bool {
        self.on && !self.title.is_empty() && self.ends_at().is_none_or(|end| end > now)
    }

    /// Same content and display, whatever the revision.
    pub fn same_as(&self, other: &Self) -> bool {
        Self {
            revision: other.revision,
            ..self.clone()
        } == *other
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
    fn loads_tolerantly_and_saves() {
        let conn = conn();
        assert_eq!(Banner::load(&conn).unwrap(), Banner::default());
        conn.execute(
            "INSERT INTO app_settings (key, json) VALUES ('banner', '{\"on\":true,\"title\":{\"en\":\"Hi\"},\"later\":1}')",
            [],
        )
        .unwrap();
        let banner = Banner::load(&conn).unwrap();
        assert!(banner.on);
        assert_eq!(banner.title.en, "Hi");
        assert_eq!(banner.tone, "accent");
        app_settings::set(&conn, KEY, &json_broken()).unwrap();
        assert_eq!(Banner::load(&conn).unwrap(), Banner::default());
        banner.save(&conn).unwrap();
        assert_eq!(Banner::load(&conn).unwrap(), banner);
    }

    fn json_broken() -> serde_json::Value {
        serde_json::json!({ "on": "yes" })
    }

    #[test]
    fn shown_while_on_with_a_title_and_before_its_end() {
        let now: Timestamp = "2026-11-28T18:00:00Z".parse().unwrap();
        let mut banner = Banner {
            on: true,
            ..Banner::default()
        };
        assert!(!banner.shown(now), "without a title");
        banner.title.de = "Wartung".into();
        assert!(banner.shown(now));
        banner.ends_at = Some("2026-11-28T19:00:00Z".into());
        assert!(banner.shown(now));
        banner.ends_at = Some("2026-11-28T18:00:00Z".into());
        assert!(!banner.shown(now), "ended");
        banner.on = false;
        banner.ends_at = None;
        assert!(!banner.shown(now));
    }

    #[test]
    fn same_ignores_the_revision() {
        let banner = Banner::default();
        let next = Banner {
            revision: 4,
            ..Banner::default()
        };
        assert!(banner.same_as(&next));
        let other = Banner {
            closable: false,
            ..Banner::default()
        };
        assert!(!banner.same_as(&other));
    }
}
