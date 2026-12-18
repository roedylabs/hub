//! Table `audit_log`: admin and security actions, shown under
//! Administration › Audit log (`api::audit`). Each task records its own
//! actions, in the same transaction as the change; the texts for each key
//! live in `api::audit::texts`.
//!
//! Taken over from Roedy Mail (`crates/server/src/db/repo/audit_log.rs`)
//! with the category `apps` and the place in both languages
//! (`geoip::Place`).

use std::net::IpAddr;

use rusqlite::{Connection, OptionalExtension as _, Row as SqlRow};
use serde_json::Value;

use crate::{
    auth::session::{AuthUser, Client},
    db::repo::{app_settings, users::Profile},
    geoip::Place,
};

/// Key of the retention setting in `app_settings`.
const KEEP_KEY: &str = "audit_keep_days";
/// Selectable retention periods in days.
pub const KEEP_CHOICES: [u32; 3] = [30, 90, 365];
/// Retention without a choice.
pub const KEEP_DEFAULT: u32 = 90;

/// Retention in days; an unknown value in the database counts as the
/// default, so that never more is deleted than someone chose.
pub fn keep_days(conn: &Connection) -> anyhow::Result<u32> {
    Ok(app_settings::get::<Value>(conn, KEEP_KEY)?
        .and_then(|days| u32::try_from(days.as_u64()?).ok())
        .filter(|days| KEEP_CHOICES.contains(days))
        .unwrap_or(KEEP_DEFAULT))
}

/// Sets the retention; `days` is one of the [`KEEP_CHOICES`].
pub fn set_keep_days(conn: &Connection, days: u32) -> anyhow::Result<()> {
    app_settings::set(conn, KEEP_KEY, &days)
}

/// Categories of the audit log (the filter of the audit log page).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Category {
    /// Sign-ins and the own account
    Login,
    /// Users
    Users,
    /// Apps
    Apps,
    /// Settings
    Settings,
    /// System
    System,
}

impl Category {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Login => "login",
            Self::Users => "users",
            Self::Apps => "apps",
            Self::Settings => "settings",
            Self::System => "system",
        }
    }

    /// All categories in display order.
    pub const ALL: [Self; 5] = [
        Self::Login,
        Self::Users,
        Self::Apps,
        Self::Settings,
        Self::System,
    ];

    /// Name as in the table and in the filter `cat`.
    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|c| c.as_str() == value)
    }
}

/// An entry. `action` is a stable key (`auth.login`, `users.lock` …) that
/// `api::audit::texts` turns into text.
#[derive(Debug, Clone)]
pub struct Entry {
    pub category: Category,
    pub action: &'static str,
    pub actor_id: Option<String>,
    pub actor_name: Option<String>,
    pub target: Option<String>,
    pub ip: Option<IpAddr>,
    /// Place of the client IP from GeoIP.
    pub place: Option<Place>,
    /// Browser of the request; without one [`insert`] takes the one of the
    /// actor's session (`session_id`).
    pub user_agent: Option<String>,
    pub session_id: Option<String>,
    pub details: Option<Value>,
}

impl Entry {
    pub fn new(category: Category, action: &'static str) -> Self {
        Self {
            category,
            action,
            actor_id: None,
            actor_name: None,
            target: None,
            ip: None,
            place: None,
            user_agent: None,
            session_id: None,
            details: None,
        }
    }

    /// The signed-in actor; the browser of their session goes with the entry.
    pub fn actor(mut self, user: &AuthUser) -> Self {
        self.actor_id = Some(user.id.clone());
        self.actor_name = Some(user.display_name.clone());
        self.session_id = Some(user.session_id.clone());
        self
    }

    /// Actor without a session (failed sign-in) or with the state from the
    /// database (deleting the account).
    pub fn actor_profile(mut self, user: &Profile) -> Self {
        self.actor_id = Some(user.id.clone());
        self.actor_name = Some(user.display_name.clone());
        self
    }

    pub fn target(mut self, target: impl Into<String>) -> Self {
        self.target = Some(target.into());
        self
    }

    pub fn ip(mut self, ip: IpAddr) -> Self {
        self.ip = Some(ip);
        self
    }

    /// Client IP, its place and the browser: sign-ins and failed attempts.
    pub fn client(mut self, client: &Client<'_>) -> Self {
        self.ip = client.ip;
        self.place = client.place.cloned();
        self.user_agent = client.user_agent.map(cut_user_agent);
        self
    }

    /// Browser of a request without a session (failed sign-in).
    pub fn user_agent(mut self, user_agent: Option<&str>) -> Self {
        self.user_agent = user_agent.map(cut_user_agent);
        self
    }

    /// Place of the client IP, next to [`Self::ip`].
    pub fn place(mut self, place: Option<Place>) -> Self {
        self.place = place;
        self
    }

    /// Further details as JSON – never passwords, tokens or codes.
    pub fn details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }
}

/// Longest user agent kept with an entry (they are short; a long one says nothing more).
const MAX_USER_AGENT: usize = 512;

fn cut_user_agent(user_agent: &str) -> String {
    let mut end = user_agent.len().min(MAX_USER_AGENT);
    while !user_agent.is_char_boundary(end) {
        end -= 1;
    }
    user_agent[..end].to_owned()
}

pub fn insert(conn: &Connection, entry: &Entry) -> rusqlite::Result<()> {
    write(conn, entry, false)
}

/// Like [`insert`], for an entry that is written after its change was
/// committed, such as once a mail went out: an actor who was deleted in the
/// meantime keeps the name and loses the reference, as their earlier entries
/// do (`ON DELETE SET NULL`), instead of the entry failing on it. One
/// statement, so that no deletion falls between the look and the entry.
pub fn insert_late(conn: &Connection, entry: &Entry) -> rusqlite::Result<()> {
    write(conn, entry, true)
}

/// `late`: the actor may be gone ([`insert_late`]).
fn write(conn: &Connection, entry: &Entry, late: bool) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO audit_log (category, action, actor_id, actor_name, target, ip, place, \
                                user_agent, details) \
         VALUES (?1, ?2, CASE WHEN ?11 THEN (SELECT id FROM users WHERE id = ?3) ELSE ?3 END, \
                 ?4, ?5, ?6, ?7, \
                 coalesce(?8, (SELECT substr(user_agent, 1, 512) FROM sessions WHERE id = ?9)), ?10)",
        (
            entry.category.as_str(),
            entry.action,
            &entry.actor_id,
            &entry.actor_name,
            &entry.target,
            entry.ip.map(|ip| ip.to_string()),
            entry.place.as_ref().map(Place::to_json),
            &entry.user_agent,
            &entry.session_id,
            entry.details.as_ref().map(Value::to_string),
            late,
        ),
    )?;
    Ok(())
}

/// An entry for reading.
#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub id: i64,
    /// UTC like `2026-11-05T09:26:00.000Z`.
    pub at: String,
    pub category: Category,
    pub action: String,
    pub actor_name: Option<String>,
    pub ip: Option<String>,
    pub place: Option<Place>,
    pub details: Option<Value>,
}

impl Row {
    fn from_sql(row: &SqlRow<'_>) -> rusqlite::Result<Option<Self>> {
        let category: String = row.get(2)?;
        let Some(category) = Category::parse(&category) else {
            return Ok(None);
        };
        let place: Option<String> = row.get(6)?;
        let details: Option<String> = row.get(7)?;
        Ok(Some(Self {
            id: row.get(0)?,
            at: row.get(1)?,
            category,
            action: row.get(3)?,
            actor_name: row.get(4)?,
            ip: row.get(5)?,
            place: place.and_then(|text| Place::from_json(&text)),
            details: details.and_then(|text| serde_json::from_str(&text).ok()),
        }))
    }
}

/// Time range of a query, both in UTC in the format of [`Row::at`].
#[derive(Debug, Default, Clone)]
pub struct Range {
    /// From this point in time (inclusive).
    pub from: Option<String>,
    /// Before this point in time.
    pub to: Option<String>,
}

/// Columns and condition of all queries: retention in `?1`, range in `?2`, `?3`.
const COLUMNS: &str = "id, at, category, action, actor_name, ip, place, details";
const WITHIN: &str = "at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1) \
                      AND (?2 IS NULL OR at >= ?2) AND (?3 IS NULL OR at < ?3)";

/// Walks the entries of the last `keep_days` days in the range `range`,
/// newest first, and calls `visit` for each: for search and export, which
/// work on the finished texts in Rust (`api::audit`). Without a search,
/// [`page`] and [`counts`] suffice, which barely occupy the shared
/// connection.
pub fn scan(
    conn: &Connection,
    keep_days: u32,
    range: &Range,
    mut visit: impl FnMut(Row),
) -> rusqlite::Result<()> {
    let mut statement = conn.prepare_cached(&format!(
        "SELECT {COLUMNS} FROM audit_log WHERE {WITHIN} ORDER BY id DESC"
    ))?;
    let mut rows = statement.query((format!("-{keep_days} days"), &range.from, &range.to))?;
    while let Some(row) = rows.next()? {
        if let Some(row) = Row::from_sql(row)? {
            visit(row);
        }
    }
    Ok(())
}

/// At most `limit` entries as with [`scan`], only from `categories` (all
/// when empty) and older than `before`.
pub fn page(
    conn: &Connection,
    keep_days: u32,
    range: &Range,
    categories: &[Category],
    before: Option<i64>,
    limit: usize,
) -> rusqlite::Result<Vec<Row>> {
    let categories = (!categories.is_empty()).then(|| {
        categories
            .iter()
            .map(|category| category.as_str())
            .collect::<Value>()
            .to_string()
    });
    let mut statement = conn.prepare_cached(&format!(
        "SELECT {COLUMNS} FROM audit_log WHERE {WITHIN} \
         AND (?4 IS NULL OR category IN (SELECT value FROM json_each(?4))) \
         AND (?5 IS NULL OR id < ?5) \
         ORDER BY id DESC LIMIT ?6"
    ))?;
    let rows = statement.query_map(
        (
            format!("-{keep_days} days"),
            &range.from,
            &range.to,
            categories,
            before,
            i64::try_from(limit).unwrap_or(i64::MAX),
        ),
        Row::from_sql,
    )?;
    rows.filter_map(Result::transpose).collect()
}

/// Everything the audit log holds: the entries of the last `keep_days`
/// days, whatever the range.
pub fn total(conn: &Connection, keep_days: u32) -> rusqlite::Result<u64> {
    conn.prepare_cached(
        "SELECT count(*) FROM audit_log \
         WHERE at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)",
    )?
    .query_row([format!("-{keep_days} days")], |row| row.get::<_, i64>(0))
    .map(i64::unsigned_abs)
}

/// Entries per category as with [`scan`].
pub fn counts(
    conn: &Connection,
    keep_days: u32,
    range: &Range,
) -> rusqlite::Result<Vec<(Category, u64)>> {
    let mut statement = conn.prepare_cached(&format!(
        "SELECT category, count(*) FROM audit_log WHERE {WITHIN} GROUP BY category"
    ))?;
    let rows = statement.query_map(
        (format!("-{keep_days} days"), &range.from, &range.to),
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
    )?;
    rows.filter_map(|row| match row {
        Ok((name, n)) => Category::parse(&name).map(|category| Ok((category, n.unsigned_abs()))),
        Err(error) => Some(Err(error)),
    })
    .collect()
}

/// Actions of the user's own log (`api::log`) that the user did themselves.
pub const OWN_ACTIONS: &[&str] = &[
    "auth.login",
    "auth.reauth",
    "auth.password_change",
    "auth.password_forgot",
    "auth.password_reset",
    "auth.email_change_request",
    "auth.email_change_link",
    "auth.email_change_resend",
    "auth.email_change_confirm",
    "auth.email_change_discard",
    "auth.profile_change",
    "auth.avatar_change",
    "auth.avatar_remove",
    "auth.export_request",
    "auth.export_cancel",
    "auth.export_download",
    "auth.export_delete",
    "auth.recovery_codes",
    "auth.session_revoke",
    "auth.sessions_revoke",
    "auth.totp_add",
    "auth.totp_remove",
    "auth.passkey_add",
    "auth.passkey_remove",
    "auth.token_create",
    "auth.token_revoke",
    "users.invite_accept",
    "settings.change",
];

/// Actions on the user's account by someone else (`target` is the user):
/// failed sign-ins and an administrator's changes.
pub const DONE_TO_ACTIONS: &[&str] = &[
    "auth.login_failed",
    "users.role",
    "users.lock",
    "users.unlock",
    "users.mfa_reset",
    "users.password_link",
];

/// An entry of the user's own log.
#[derive(Debug, Clone, PartialEq)]
pub struct OwnRow {
    pub id: i64,
    pub at: String,
    pub action: String,
    pub actor_id: Option<String>,
    pub ip: Option<String>,
    pub place: Option<Place>,
    pub user_agent: Option<String>,
    pub details: Option<Value>,
}

/// The user's own log of the last `days` days, newest first, at most
/// `limit` entries: [`OWN_ACTIONS`] they did and [`DONE_TO_ACTIONS`] done to
/// their account.
pub fn own(
    conn: &Connection,
    user_id: &str,
    days: u32,
    limit: usize,
) -> rusqlite::Result<Vec<OwnRow>> {
    let list = |actions: &[&str]| {
        actions
            .iter()
            .map(|a| format!("'{a}'"))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let mut statement = conn.prepare_cached(&format!(
        "SELECT id, at, action, actor_id, ip, place, user_agent, details FROM audit_log \
         WHERE at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?2) \
           AND ((actor_id = ?1 AND action IN ({})) OR (target = ?1 AND action IN ({}))) \
         ORDER BY id DESC LIMIT ?3",
        list(OWN_ACTIONS),
        list(DONE_TO_ACTIONS),
    ))?;
    let rows = statement.query_map(
        (
            user_id,
            format!("-{days} days"),
            i64::try_from(limit).unwrap_or(i64::MAX),
        ),
        |row| {
            let place: Option<String> = row.get(5)?;
            let details: Option<String> = row.get(7)?;
            Ok(OwnRow {
                id: row.get(0)?,
                at: row.get(1)?,
                action: row.get(2)?,
                actor_id: row.get(3)?,
                ip: row.get(4)?,
                place: place.and_then(|text| Place::from_json(&text)),
                user_agent: row.get(6)?,
                details: details.and_then(|text| serde_json::from_str(&text).ok()),
            })
        },
    )?;
    rows.collect()
}

/// The last entry of `action` by the user from the browser of `session_id`
/// within `minutes` minutes, with its details: a change of the settings is
/// added to it instead of a new entry. Without a browser to tell – an access
/// token, a session without a user agent – there is none, so changes of
/// different tokens never meet in one entry.
pub fn recent_own(
    conn: &Connection,
    user_id: &str,
    session_id: &str,
    action: &str,
    minutes: u32,
) -> rusqlite::Result<Option<(i64, Option<Value>)>> {
    conn.query_row(
        "SELECT id, details FROM audit_log \
         WHERE actor_id = ?1 AND action = ?2 \
           AND at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?3) \
           AND user_agent = (SELECT substr(user_agent, 1, 512) FROM sessions WHERE id = ?4) \
         ORDER BY id DESC LIMIT 1",
        (user_id, action, format!("-{minutes} minutes"), session_id),
        |row| {
            let details: Option<String> = row.get(1)?;
            Ok((
                row.get(0)?,
                details.and_then(|text| serde_json::from_str(&text).ok()),
            ))
        },
    )
    .optional()
}

/// Replaces an entry's details (a change of the settings merged into it;
/// its time and device stay).
pub fn set_details(conn: &Connection, id: i64, details: &Value) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE audit_log SET details = ?2 WHERE id = ?1",
        (id, details.to_string()),
    )?;
    Ok(())
}

/// Deletes what is older than `days` days; returns the number of deleted
/// entries (job `cleanup`).
pub fn delete_old(conn: &Connection, days: u32) -> rusqlite::Result<usize> {
    conn.execute(
        "DELETE FROM audit_log WHERE at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)",
        [format!("-{days} days")],
    )
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::repo::users::{
        Role,
        tests::{add, conn},
    };

    #[test]
    fn stores_entries_and_keeps_the_name_of_deleted_users() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let profile = crate::db::repo::users::credentials_by_id(&conn, &id)
            .unwrap()
            .unwrap()
            .user;
        for category in [
            Category::Login,
            Category::Users,
            Category::Apps,
            Category::Settings,
            Category::System,
        ] {
            insert(
                &conn,
                &Entry::new(category, "test.action")
                    .actor_profile(&profile)
                    .target(&id)
                    .ip("198.51.100.7".parse().unwrap())
                    .details(json!({ "fields": ["display_name"] })),
            )
            .unwrap();
        }
        conn.execute("DELETE FROM users WHERE id = ?1", [&id])
            .unwrap();
        let rows: Vec<(String, Option<String>, String, String, String)> = conn
            .prepare(
                "SELECT category, actor_id, actor_name, ip, details FROM audit_log ORDER BY id",
            )
            .unwrap()
            .query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let categories: Vec<&str> = rows.iter().map(|r| r.0.as_str()).collect();
        assert_eq!(categories, ["login", "users", "apps", "settings", "system"]);
        let first = &rows[0];
        assert_eq!(first.1, None, "actor_id is cleared with the user");
        assert_eq!(first.2, "Max Example");
        assert_eq!(first.3, "198.51.100.7");
        assert_eq!(first.4, r#"{"fields":["display_name"]}"#);
    }

    #[test]
    fn a_late_entry_keeps_the_name_of_an_actor_deleted_meanwhile() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let profile = crate::db::repo::users::credentials_by_id(&conn, &id)
            .unwrap()
            .unwrap()
            .user;
        let entry = |action| Entry::new(Category::Users, action).actor_profile(&profile);
        let actor = |action: &str| -> (Option<String>, Option<String>) {
            conn.query_row(
                "SELECT actor_id, actor_name FROM audit_log WHERE action = ?1",
                [action],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        let name = Some("Max Example".to_owned());

        insert_late(&conn, &entry("test.there")).unwrap();
        assert_eq!(actor("test.there"), (Some(id.clone()), name.clone()));

        conn.execute("DELETE FROM users WHERE id = ?1", [&id])
            .unwrap();
        // The reference alone refuses the entry.
        assert!(insert(&conn, &entry("test.strict")).is_err());
        insert_late(&conn, &entry("test.gone")).unwrap();
        assert_eq!(actor("test.gone"), (None, name));
        let stored: i64 = conn
            .query_row("SELECT count(*) FROM audit_log", [], |r| r.get(0))
            .unwrap();
        assert_eq!(stored, 2, "the refused entry is not stored");
    }

    #[test]
    fn category_names_match_schema() {
        let conn = conn();
        for category in Category::ALL {
            insert(&conn, &Entry::new(category, "test")).unwrap();
            assert_eq!(Category::parse(category.as_str()), Some(category));
        }
        assert_eq!(Category::parse("Sign-in"), None);
    }

    /// Sets `at` of an entry to `days` days ago.
    fn age(conn: &Connection, action: &str, days: u32) {
        conn.execute(
            "UPDATE audit_log SET at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1) \
             WHERE action = ?2",
            (format!("-{days} days"), action),
        )
        .unwrap();
    }

    fn actions(conn: &Connection, keep_days: u32, range: &Range) -> Vec<String> {
        let mut seen = Vec::new();
        scan(conn, keep_days, range, |row| seen.push(row.action)).unwrap();
        seen
    }

    #[test]
    fn scan_lists_newest_first_within_retention_and_range() {
        let conn = conn();
        for action in ["old", "middle", "new"] {
            insert(&conn, &Entry::new(Category::System, action)).unwrap();
        }
        age(&conn, "old", 100);
        age(&conn, "middle", 10);

        assert_eq!(
            actions(&conn, 90, &Range::default()),
            ["new", "middle"],
            "older than the retention no longer counts, even before the cleanup"
        );
        assert_eq!(
            actions(&conn, 365, &Range::default()),
            ["new", "middle", "old"]
        );

        let at = |days: i64| {
            let at = jiff::Timestamp::now() - jiff::SignedDuration::from_hours(days * 24);
            at.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
        };
        let until_yesterday = Range {
            from: None,
            to: Some(at(1)),
        };
        assert_eq!(actions(&conn, 365, &until_yesterday), ["middle", "old"]);
        let since_last_month = Range {
            from: Some(at(30)),
            to: None,
        };
        assert_eq!(actions(&conn, 365, &since_last_month), ["new", "middle"]);
    }

    #[test]
    fn page_filters_by_category_and_cursor_and_counts_ignore_both() {
        let conn = conn();
        for (category, action) in [
            (Category::Login, "a"),
            (Category::Users, "b"),
            (Category::Login, "c"),
            (Category::Login, "d"),
            (Category::Apps, "e"),
        ] {
            insert(&conn, &Entry::new(category, action)).unwrap();
        }
        insert(&conn, &Entry::new(Category::System, "old")).unwrap();
        age(&conn, "old", 100);
        let range = Range::default();
        let names = |categories: &[Category], before, limit| -> Vec<String> {
            page(&conn, 90, &range, categories, before, limit)
                .unwrap()
                .into_iter()
                .map(|row| row.action)
                .collect()
        };
        assert_eq!(names(&[], None, 10), ["e", "d", "c", "b", "a"]);
        assert_eq!(names(&[Category::Login], None, 2), ["d", "c"]);
        let c = page(&conn, 90, &range, &[Category::Login], None, 2).unwrap()[1].id;
        assert_eq!(names(&[Category::Login], Some(c), 2), ["a"]);
        let several = [Category::Users, Category::Apps];
        assert_eq!(names(&several, None, 10), ["e", "b"]);
        assert_eq!(names(&several, Some(c), 10), ["b"]);
        assert!(
            names(&[Category::System], None, 10).is_empty(),
            "the expired row is not listed"
        );

        let mut counted = counts(&conn, 90, &range).unwrap();
        counted.sort_by_key(|(category, _)| category.as_str());
        assert_eq!(
            counted,
            [
                (Category::Apps, 1),
                (Category::Login, 3),
                (Category::Users, 1)
            ],
            "the expired row does not count"
        );
    }

    #[test]
    fn total_counts_what_is_kept_whatever_the_range() {
        let conn = conn();
        for action in ["old", "middle", "new"] {
            insert(&conn, &Entry::new(Category::Login, action)).unwrap();
        }
        age(&conn, "old", 100);
        age(&conn, "middle", 10);
        assert_eq!(total(&conn, 90).unwrap(), 2);
        assert_eq!(total(&conn, 365).unwrap(), 3);
        assert_eq!(total(&conn, 30).unwrap(), 2);
        delete_old(&conn, 30).unwrap();
        assert_eq!(
            total(&conn, 365).unwrap(),
            2,
            "the cleanup took the old one"
        );
    }

    #[test]
    fn keep_days_default_and_unknown_values() {
        let conn = conn();
        assert_eq!(keep_days(&conn).unwrap(), 90);
        set_keep_days(&conn, 365).unwrap();
        assert_eq!(keep_days(&conn).unwrap(), 365);
        set_keep_days(&conn, 1).unwrap();
        assert_eq!(
            keep_days(&conn).unwrap(),
            90,
            "an unknown value deletes nothing"
        );
        app_settings::set(&conn, KEEP_KEY, &"30").unwrap();
        assert_eq!(keep_days(&conn).unwrap(), 90, "also another type");
        app_settings::set(&conn, KEEP_KEY, &-30).unwrap();
        assert_eq!(keep_days(&conn).unwrap(), 90, "also a negative value");
    }

    #[test]
    fn delete_old_removes_only_what_is_older() {
        let conn = conn();
        for action in ["old", "new"] {
            insert(&conn, &Entry::new(Category::Login, action)).unwrap();
        }
        age(&conn, "old", 31);
        assert_eq!(delete_old(&conn, 90).unwrap(), 0);
        assert_eq!(delete_old(&conn, 30).unwrap(), 1);
        assert_eq!(actions(&conn, 365, &Range::default()), ["new"]);
    }
}
