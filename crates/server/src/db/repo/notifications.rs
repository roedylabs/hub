//! Tables `notifications` and `notification_channels`: the bell's entries
//! per user and the channels a user chose per topic (`crate::notifications`).
//!
//! An app's notification is shown while the user has access to the app and
//! the app is paired and switched on; otherwise it is hidden, not deleted,
//! and comes back with the access. The bell holds a user's newest
//! [`MAX_PER_USER`]: an older one leaves it as soon as a newer one comes
//! ([`trim_bell`]) and is from then on like one that was only delivered. A
//! notification the user removes is only marked ([`delete`]) and kept
//! [`KEY_DAYS`], so that its sender's key still finds it; the job
//! `notification_retention` deletes it then, every notification after
//! [`KEEP_DAYS`], and what lies beyond the newest [`MAX_PER_USER`] once no
//! email or push waits for it any more ([`retain`]).
//!
//! Taken over from Roedy Mail (`db/repo/notifications.rs`) with texts by
//! language instead of an event and its details, the sending app and the
//! sender's key.

use std::collections::HashMap;

use roedy_hub_contract::Channel;
use rusqlite::{Connection, OptionalExtension as _};

/// Notifications are kept this many days.
pub const KEEP_DAYS: u32 = 90;
/// At most this many per user; older ones go first: off the bell at once
/// ([`trim_bell`]), deleted once a day unless their email or push still waits
/// ([`retain`]).
pub const MAX_PER_USER: usize = 200;
/// A removed notification is kept this many days for its key.
pub const KEY_DAYS: u32 = 7;

/// What the bell shows of a notification as stored; texts as JSON objects
/// by language.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notification {
    pub id: String,
    /// The sending app; `None` for the hub.
    pub app_id: Option<String>,
    pub topic: String,
    pub title: String,
    pub body: Option<String>,
    pub link: Option<String>,
    pub created_at: String,
    pub read_at: Option<String>,
}

/// A new notification for [`insert`].
#[derive(Debug, Clone, Copy)]
pub struct New<'a> {
    pub id: &'a str,
    pub user_id: &'a str,
    pub app_id: Option<&'a str>,
    pub topic: &'a str,
    /// JSON object by language.
    pub title: &'a str,
    pub body: Option<&'a str>,
    pub link: Option<&'a str>,
    pub key: Option<&'a str>,
    /// Shown at the bell; `false`: only delivered by email or push.
    pub bell: bool,
}

/// Result of [`insert`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Inserted {
    /// Stored with this ID.
    New(String),
    /// The sender's key was already used for the user: that notification's
    /// ID (also when the user has removed it).
    Existing(String),
}

/// Stores a notification; with a key the sender used before for the user,
/// the earlier one is the answer and nothing changes.
pub fn insert(conn: &Connection, new: New<'_>) -> rusqlite::Result<Inserted> {
    let stored = conn
        .query_row(
            "INSERT INTO notifications (id, user_id, app_id, topic, title, body, link, key, bell) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) \
             ON CONFLICT DO NOTHING RETURNING id",
            (
                new.id,
                new.user_id,
                new.app_id,
                new.topic,
                new.title,
                new.body,
                new.link,
                new.key,
                new.bell,
            ),
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    if let Some(id) = stored {
        return Ok(Inserted::New(id));
    }
    by_key(conn, new.user_id, new.app_id, new.key)?
        .map(Inserted::Existing)
        .ok_or(rusqlite::Error::QueryReturnedNoRows)
}

/// Takes the user's notifications beyond the newest `max` off the bell;
/// returns how many. Newest by insertion, as in [`list`]. Those hidden with
/// their app count, since they come back with it; those the user removed and
/// those that were only delivered do not. What leaves the bell is neither
/// deleted nor marked removed: its key still answers, and an email or push
/// that waits for its time still goes out.
pub fn trim_bell(conn: &Connection, user_id: &str, max: usize) -> rusqlite::Result<usize> {
    let max = i64::try_from(max).unwrap_or(i64::MAX);
    conn.execute(
        "UPDATE notifications SET bell = 0 \
         WHERE user_id = ?1 AND bell = 1 AND deleted_at IS NULL AND id NOT IN ( \
           SELECT id FROM notifications \
           WHERE user_id = ?1 AND bell = 1 AND deleted_at IS NULL \
           ORDER BY rowid DESC LIMIT ?2)",
        (user_id, max),
    )
}

/// The notification the sender's key gave the user before, also a removed
/// one; `None` without a key or for a new one.
pub fn by_key(
    conn: &Connection,
    user_id: &str,
    app_id: Option<&str>,
    key: Option<&str>,
) -> rusqlite::Result<Option<String>> {
    let Some(key) = key else {
        return Ok(None);
    };
    conn.query_row(
        "SELECT id FROM notifications \
         WHERE user_id = ?1 AND coalesce(app_id, '') = coalesce(?2, '') AND key = ?3",
        (user_id, app_id, key),
        |row| row.get(0),
    )
    .optional()
}

/// A notification `n` from the hub or from an app its user has access to
/// that is paired and switched on: shown at the bell and delivered by email
/// and push (`notification_deliveries`).
pub(crate) const FROM_SHOWN_SOURCE: &str = "(n.app_id IS NULL OR EXISTS ( \
       SELECT 1 FROM apps a JOIN app_access x ON x.app_id = a.id \
       WHERE a.id = n.app_id AND x.user_id = n.user_id \
         AND a.state = 'paired' AND a.disabled_at IS NULL))";

/// The user's notifications the bell shows: at the bell, not removed, from
/// a shown source ([`FROM_SHOWN_SOURCE`], the same text). `?1` is the user.
const VISIBLE: &str = "n.user_id = ?1 AND n.deleted_at IS NULL AND n.bell = 1 \
     AND (n.app_id IS NULL OR EXISTS ( \
       SELECT 1 FROM apps a JOIN app_access x ON x.app_id = a.id \
       WHERE a.id = n.app_id AND x.user_id = n.user_id \
         AND a.state = 'paired' AND a.disabled_at IS NULL))";

fn notification(row: &rusqlite::Row<'_>) -> rusqlite::Result<Notification> {
    Ok(Notification {
        id: row.get(0)?,
        app_id: row.get(1)?,
        topic: row.get(2)?,
        title: row.get(3)?,
        body: row.get(4)?,
        link: row.get(5)?,
        created_at: row.get(6)?,
        read_at: row.get(7)?,
    })
}

/// The newest visible notifications of the user, at most `limit`, older
/// than `before` (an ID) if given. Newest by insertion (`rowid`): ULIDs of
/// the same millisecond do not sort by time.
pub fn list(
    conn: &Connection,
    user_id: &str,
    before: Option<&str>,
    limit: usize,
) -> rusqlite::Result<Vec<Notification>> {
    let limit = i64::try_from(limit).unwrap_or(i64::MAX);
    conn.prepare(&format!(
        "SELECT n.id, n.app_id, n.topic, n.title, n.body, n.link, n.created_at, n.read_at \
         FROM notifications n \
         WHERE {VISIBLE} \
           AND (?2 IS NULL OR n.rowid < (SELECT rowid FROM notifications WHERE id = ?2)) \
         ORDER BY n.rowid DESC LIMIT ?3"
    ))?
    .query_map((user_id, before, limit), notification)?
    .collect()
}

/// One visible notification of the user.
pub fn get(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Option<Notification>> {
    conn.query_row(
        &format!(
            "SELECT n.id, n.app_id, n.topic, n.title, n.body, n.link, n.created_at, n.read_at \
             FROM notifications n WHERE {VISIBLE} AND n.id = ?2"
        ),
        (user_id, id),
        notification,
    )
    .optional()
}

/// How many visible notifications of the user are unread.
pub fn unread(conn: &Connection, user_id: &str) -> rusqlite::Result<u64> {
    conn.query_row(
        &format!("SELECT count(*) FROM notifications n WHERE {VISIBLE} AND n.read_at IS NULL"),
        [user_id],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| u64::try_from(count).unwrap_or(0))
}

/// Marks the user's visible notifications with these IDs (`None`: all) as
/// read; others' and unknown IDs are skipped. Returns how many changed.
pub fn mark_read(
    conn: &Connection,
    user_id: &str,
    ids: Option<&[String]>,
) -> rusqlite::Result<usize> {
    let ids = ids.map(|ids| serde_json::Value::from(ids).to_string());
    conn.execute(
        &format!(
            "UPDATE notifications AS n SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE {VISIBLE} AND n.read_at IS NULL \
               AND (?2 IS NULL OR n.id IN (SELECT value FROM json_each(?2)))"
        ),
        (user_id, ids),
    )
}

/// Removes one visible notification of the user; `false` if there is none.
pub fn delete(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<bool> {
    Ok(conn.execute(
        &format!(
            "UPDATE notifications AS n SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE {VISIBLE} AND n.id = ?2"
        ),
        (user_id, id),
    )? == 1)
}

/// What [`retain`] did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Retained {
    /// Rows deleted.
    pub deleted: usize,
    /// Users whose shown notifications changed (their bells need the new
    /// count), sorted.
    pub users: Vec<String>,
}

/// Deletes notifications removed more than `key_days` ago, those older than
/// `keep_days` and, per user, those beyond the newest `max_per_user` not
/// removed. One beyond the limit whose sender gave a key and that is younger
/// than `key_days` is only marked removed, so that its key still answers
/// for `key_days`. One beyond the limit whose email or push still waits stays
/// as it is until that went out or was given up: neither a deleted nor a
/// removed one is delivered. It counts all the same: which ones are the newest
/// does not depend on what waits.
pub fn retain(
    conn: &Connection,
    keep_days: u32,
    key_days: u32,
    max_per_user: usize,
) -> rusqlite::Result<Retained> {
    let since = |days: u32| format!("strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-{days} days')");
    let mut users = std::collections::BTreeSet::new();
    let mut collect = |sql: &str, params: &[&dyn rusqlite::ToSql]| -> rusqlite::Result<usize> {
        let rows = conn
            .prepare(sql)?
            .query_map(params, |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        // Removed ones were not shown any more: no change at the bell.
        users.extend(
            rows.iter()
                .filter(|(_, shown)| *shown)
                .map(|(u, _)| u.clone()),
        );
        Ok(rows.len())
    };
    let limit = i64::try_from(max_per_user).unwrap_or(i64::MAX);
    let beyond = "SELECT id FROM ( \
           SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY rowid DESC) AS n \
           FROM notifications WHERE deleted_at IS NULL) \
         WHERE n > ?1 AND id NOT IN (SELECT notification_id FROM notification_deliveries)";
    let mut deleted = collect(
        &format!(
            "DELETE FROM notifications WHERE created_at < {} OR deleted_at < {} \
             RETURNING user_id, deleted_at IS NULL",
            since(keep_days),
            since(key_days)
        ),
        &[],
    )?;
    collect(
        &format!(
            "UPDATE notifications SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE key IS NOT NULL AND created_at >= {} AND id IN ({beyond}) \
             RETURNING user_id, 1",
            since(key_days)
        ),
        &[&limit],
    )?;
    deleted += collect(
        &format!("DELETE FROM notifications WHERE id IN ({beyond}) RETURNING user_id, 1"),
        &[&limit],
    )?;
    Ok(Retained {
        deleted,
        users: users.into_iter().collect(),
    })
}

/// The users with notifications of the app that are not removed: their
/// bells change when the app is switched on or off.
pub fn users_of_app(conn: &Connection, app_id: &str) -> rusqlite::Result<Vec<String>> {
    conn.prepare(
        "SELECT DISTINCT user_id FROM notifications \
         WHERE app_id = ?1 AND deleted_at IS NULL ORDER BY user_id",
    )?
    .query_map([app_id], |row| row.get(0))?
    .collect()
}

/// Source of a topic in `notification_channels`: the app's ID, `""` for the
/// hub.
pub fn source(app_id: Option<&str>) -> &str {
    app_id.unwrap_or("")
}

fn parse_channels(json: &str) -> Vec<Channel> {
    let names: Vec<String> = serde_json::from_str(json).unwrap_or_default();
    let mut channels: Vec<Channel> = names.iter().filter_map(|n| Channel::parse(n)).collect();
    channels.sort_unstable();
    channels.dedup();
    channels
}

/// The channels the user chose for a topic; `None`: the topic's defaults.
pub fn channels_of(
    conn: &Connection,
    user_id: &str,
    source: &str,
    topic: &str,
) -> rusqlite::Result<Option<Vec<Channel>>> {
    conn.query_row(
        "SELECT channels FROM notification_channels \
         WHERE user_id = ?1 AND source = ?2 AND topic = ?3",
        (user_id, source, topic),
        |row| row.get::<_, String>(0),
    )
    .optional()
    .map(|json| json.as_deref().map(parse_channels))
}

/// Every choice of the user, by source and topic.
pub fn channels(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<HashMap<(String, String), Vec<Channel>>> {
    conn.prepare("SELECT source, topic, channels FROM notification_channels WHERE user_id = ?1")?
        .query_map([user_id], |row| {
            Ok((
                (row.get::<_, String>(0)?, row.get::<_, String>(1)?),
                parse_channels(&row.get::<_, String>(2)?),
            ))
        })?
        .collect()
}

/// Stores the user's channels for a topic; `None` goes back to the
/// defaults.
pub fn set_channels(
    conn: &Connection,
    user_id: &str,
    source: &str,
    topic: &str,
    channels: Option<&[Channel]>,
) -> rusqlite::Result<()> {
    match channels {
        None => conn.execute(
            "DELETE FROM notification_channels WHERE user_id = ?1 AND source = ?2 AND topic = ?3",
            (user_id, source, topic),
        )?,
        Some(channels) => {
            let names: Vec<&str> = channels.iter().map(|c| c.as_str()).collect();
            conn.execute(
                "INSERT INTO notification_channels (user_id, source, topic, channels) \
                 VALUES (?1, ?2, ?3, ?4) \
                 ON CONFLICT (user_id, source, topic) DO UPDATE SET channels = excluded.channels",
                (
                    user_id,
                    source,
                    topic,
                    serde_json::Value::from(names).to_string(),
                ),
            )?
        }
    };
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db::repo::{
        app_access,
        apps::{self, tests::manifest},
        notification_deliveries as deliveries,
        users::{self, Role, tests::conn},
    };

    /// A paired app; returns its ID.
    pub(crate) fn add_paired(conn: &Connection, slug: &str) -> String {
        let id = apps::insert(conn, slug, &format!("http://{slug}.test")).unwrap();
        let secret = [slug.len().to_le_bytes()[0]; 32];
        apps::pair(conn, &id, &manifest(), &secret).unwrap();
        id
    }

    /// A database with the paired app `example`.
    fn conn_with_app() -> (Connection, String) {
        let conn = conn();
        let app = add_paired(&conn, "example");
        (conn, app)
    }

    fn add(conn: &Connection, name: &str, role: Role) -> String {
        users::tests::add(conn, &format!("{name}@example.com"), role)
    }

    fn new<'a>(id: &'a str, user: &'a str, app: Option<&'a str>, key: Option<&'a str>) -> New<'a> {
        New {
            id,
            user_id: user,
            app_id: app,
            topic: "invitations",
            title: r#"{"en":"Hello","de":"Hallo"}"#,
            body: None,
            link: None,
            key,
            bell: true,
        }
    }

    fn ids(list: &[Notification]) -> Vec<&str> {
        list.iter().map(|n| n.id.as_str()).collect()
    }

    /// The IDs of the stored notifications: those not removed and those marked
    /// removed.
    fn stored(conn: &Connection) -> (String, String) {
        let ids = |removed: bool| -> String {
            conn.prepare(
                "SELECT id FROM notifications WHERE (deleted_at IS NOT NULL) = ?1 ORDER BY id",
            )
            .unwrap()
            .query_map([removed], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<Vec<String>>>()
            .unwrap()
            .join(" ")
        };
        (ids(false), ids(true))
    }

    #[test]
    fn keys_are_once_per_sender_and_user() {
        let (conn, app) = conn_with_app();
        let alex = add(&conn, "alex", Role::User);
        let kim = add(&conn, "kim", Role::User);
        let other = add_paired(&conn, "notes");
        let k = Some("k1");
        assert_eq!(
            insert(&conn, new("N1", &alex, Some(&app), k)).unwrap(),
            Inserted::New("N1".into())
        );
        assert_eq!(
            insert(&conn, new("N2", &alex, Some(&app), k)).unwrap(),
            Inserted::Existing("N1".into())
        );
        assert_eq!(
            insert(&conn, new("N3", &kim, Some(&app), k)).unwrap(),
            Inserted::New("N3".into())
        );
        assert_eq!(
            insert(&conn, new("N4", &alex, Some(&other), k)).unwrap(),
            Inserted::New("N4".into())
        );
        assert_eq!(
            insert(&conn, new("N5", &alex, None, k)).unwrap(),
            Inserted::New("N5".into())
        );
        assert_eq!(
            insert(&conn, new("N6", &alex, None, k)).unwrap(),
            Inserted::Existing("N5".into())
        );
        // Without a key every one is new.
        assert_eq!(
            insert(&conn, new("N7", &alex, None, None)).unwrap(),
            Inserted::New("N7".into())
        );
        assert_eq!(
            insert(&conn, new("N8", &alex, None, None)).unwrap(),
            Inserted::New("N8".into())
        );
        // A removed one still holds its key.
        app_access::set(&conn, &alex, &app, Some("user")).unwrap();
        assert!(delete(&conn, &alex, "N1").unwrap());
        assert_eq!(
            insert(&conn, new("N9", &alex, Some(&app), k)).unwrap(),
            Inserted::Existing("N1".into())
        );
    }

    #[test]
    fn only_apps_with_access_that_are_on_are_shown() {
        let (conn, app) = conn_with_app();
        let alex = add(&conn, "alex", Role::User);
        app_access::set(&conn, &alex, &app, None).unwrap();
        insert(&conn, new("N1", &alex, None, None)).unwrap();
        insert(&conn, new("N2", &alex, Some(&app), None)).unwrap();
        assert_eq!(ids(&list(&conn, &alex, None, 50).unwrap()), ["N1"]);
        assert_eq!(unread(&conn, &alex).unwrap(), 1);
        app_access::set(&conn, &alex, &app, Some("user")).unwrap();
        assert_eq!(ids(&list(&conn, &alex, None, 50).unwrap()), ["N2", "N1"]);
        assert_eq!(unread(&conn, &alex).unwrap(), 2);
        conn.execute("UPDATE apps SET disabled_at = 'x' WHERE id = ?1", [&app])
            .unwrap();
        assert_eq!(ids(&list(&conn, &alex, None, 50).unwrap()), ["N1"]);
        assert!(get(&conn, &alex, "N2").unwrap().is_none());
        // Hidden ones are neither read nor removed.
        assert_eq!(mark_read(&conn, &alex, None).unwrap(), 1);
        assert!(!delete(&conn, &alex, "N2").unwrap());
        conn.execute("UPDATE apps SET disabled_at = NULL WHERE id = ?1", [&app])
            .unwrap();
        assert_eq!(unread(&conn, &alex).unwrap(), 1);
        assert_eq!(users_of_app(&conn, &app).unwrap(), vec![alex.clone()]);
        // Deleting the app deletes its notifications.
        conn.execute("DELETE FROM apps WHERE id = ?1", [&app])
            .unwrap();
        let left: i64 = conn
            .query_row("SELECT count(*) FROM notifications", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 1);
    }

    #[test]
    fn pages_read_and_delete() {
        let (conn, _) = conn_with_app();
        let alex = add(&conn, "alex", Role::User);
        let kim = add(&conn, "kim", Role::User);
        for id in ["N1", "N2", "N3"] {
            insert(&conn, new(id, &alex, None, None)).unwrap();
        }
        insert(&conn, new("K1", &kim, None, None)).unwrap();
        assert_eq!(ids(&list(&conn, &alex, None, 2).unwrap()), ["N3", "N2"]);
        assert_eq!(ids(&list(&conn, &alex, Some("N2"), 2).unwrap()), ["N1"]);
        let some = ["N1".to_owned(), "K1".to_owned(), "nope".to_owned()];
        assert_eq!(mark_read(&conn, &alex, Some(&some)).unwrap(), 1);
        assert_eq!(unread(&conn, &alex).unwrap(), 2);
        assert_eq!(unread(&conn, &kim).unwrap(), 1);
        assert!(get(&conn, &alex, "N1").unwrap().unwrap().read_at.is_some());
        assert!(!delete(&conn, &alex, "K1").unwrap());
        assert!(delete(&conn, &alex, "N3").unwrap());
        assert!(!delete(&conn, &alex, "N3").unwrap());
        assert_eq!(ids(&list(&conn, &alex, None, 50).unwrap()), ["N2", "N1"]);
        assert_eq!(mark_read(&conn, &alex, None).unwrap(), 1);
        assert_eq!(unread(&conn, &alex).unwrap(), 0);
    }

    #[test]
    fn the_bell_holds_the_newest() {
        let (conn, app) = conn_with_app();
        let alex = add(&conn, "alex", Role::User);
        let kim = add(&conn, "kim", Role::User);
        // Neither the IDs nor the times follow the order they came in.
        for (id, app) in [
            ("N5", None),
            ("N4", None),
            ("N3", None),
            ("N2", Some(&*app)),
            ("N1", None),
        ] {
            insert(&conn, new(id, &alex, app, None)).unwrap();
        }
        conn.execute(
            "UPDATE notifications SET created_at = '2999-01-01T00:00:00.000Z' WHERE id = 'N5'",
            [],
        )
        .unwrap();
        for id in ["K2", "K1"] {
            insert(&conn, new(id, &kim, None, None)).unwrap();
        }
        // Neither a removed one nor one that is only delivered has a place at
        // the bell.
        assert!(delete(&conn, &alex, "N3").unwrap());
        let delivered = New {
            bell: false,
            ..new("N0", &alex, None, None)
        };
        insert(&conn, delivered).unwrap();
        assert_eq!(trim_bell(&conn, &alex, 4).unwrap(), 0);
        // One hidden with its app has: it comes back.
        app_access::set(&conn, &alex, &app, None).unwrap();
        assert_eq!(trim_bell(&conn, &alex, 2).unwrap(), 2);
        assert_eq!(ids(&list(&conn, &alex, None, 50).unwrap()), ["N1"]);
        app_access::set(&conn, &alex, &app, Some("user")).unwrap();
        assert_eq!(ids(&list(&conn, &alex, None, 50).unwrap()), ["N1", "N2"]);
        assert_eq!(unread(&conn, &alex).unwrap(), 2);
        // Another user's stay.
        assert_eq!(ids(&list(&conn, &kim, None, 50).unwrap()), ["K1", "K2"]);
    }

    #[test]
    fn what_leaves_the_bell_stays_stored() {
        let (conn, _) = conn_with_app();
        let alex = add(&conn, "alex", Role::User);
        insert(&conn, new("N1", &alex, None, Some("k1"))).unwrap();
        insert(&conn, new("N2", &alex, None, None)).unwrap();
        assert_eq!(trim_bell(&conn, &alex, 1).unwrap(), 1);
        assert_eq!(ids(&list(&conn, &alex, None, 50).unwrap()), ["N2"]);
        // Its key still answers, and it is not marked removed: its deliveries
        // go out.
        assert_eq!(
            insert(&conn, new("N3", &alex, None, Some("k1"))).unwrap(),
            Inserted::Existing("N1".into())
        );
        let removed: bool = conn
            .query_row(
                "SELECT deleted_at IS NOT NULL FROM notifications WHERE id = 'N1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!removed);
        // At the bell it is gone for good: neither read nor removed there, nor
        // back once there is room.
        let id = ["N1".to_owned()];
        assert_eq!(mark_read(&conn, &alex, Some(&id)).unwrap(), 0);
        assert!(!delete(&conn, &alex, "N1").unwrap());
        assert!(delete(&conn, &alex, "N2").unwrap());
        assert!(list(&conn, &alex, None, 50).unwrap().is_empty());
        assert_eq!(trim_bell(&conn, &alex, 1).unwrap(), 0);
    }

    #[test]
    fn retention() {
        let (conn, _) = conn_with_app();
        let alex = add(&conn, "alex", Role::User);
        for i in 0..5 {
            insert(&conn, new(&format!("N{i}"), &alex, None, None)).unwrap();
        }
        let age = |id: &str, column: &str, days: u32| {
            conn.execute(
                &format!(
                    "UPDATE notifications SET {column} = \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-{days} days') WHERE id = ?1"
                ),
                [id],
            )
            .unwrap();
        };
        age("N0", "created_at", 91);
        age("N1", "deleted_at", 8);
        age("N2", "deleted_at", 6);
        // An email that still waits keeps neither of the first two.
        for id in ["N0", "N1"] {
            deliveries::insert(&conn, id, &alex, Channel::Email).unwrap();
        }
        // N0 too old, N1 removed long enough; of N2 (removed), N3 and N4 the
        // newest one not removed stays.
        let alex2 = alex.clone();
        assert_eq!(
            retain(&conn, KEEP_DAYS, KEY_DAYS, 1).unwrap(),
            Retained {
                deleted: 3,
                users: vec![alex2]
            }
        );
        assert_eq!(stored(&conn), ("N4".into(), "N2".into()));
    }

    #[test]
    fn the_limit_keeps_recent_keys() {
        let (conn, _) = conn_with_app();
        let alex = add(&conn, "alex", Role::User);
        insert(&conn, new("K1", &alex, None, Some("k1"))).unwrap();
        insert(&conn, new("N2", &alex, None, None)).unwrap();
        insert(&conn, new("N3", &alex, None, None)).unwrap();
        let retained = retain(&conn, KEEP_DAYS, KEY_DAYS, 1).unwrap();
        assert_eq!(retained.deleted, 1);
        assert_eq!(retained.users, vec![alex.clone()]);
        // K1 is beyond the limit but its key still answers.
        assert_eq!(ids(&list(&conn, &alex, None, 50).unwrap()), ["N3"]);
        assert_eq!(
            insert(&conn, new("K2", &alex, None, Some("k1"))).unwrap(),
            Inserted::Existing("K1".into())
        );
        // A second run changes nothing.
        assert_eq!(
            retain(&conn, KEEP_DAYS, KEY_DAYS, 1).unwrap(),
            Retained::default()
        );
    }

    /// The digest or the end of the quiet hours may come after the daily run:
    /// a notification it deleted or marked removed by then would never be
    /// delivered.
    #[test]
    fn the_limit_spares_what_waits_for_email_or_push() {
        let (conn, _) = conn_with_app();
        let alex = add(&conn, "alex", Role::User);
        let (email, push) = (Some(Channel::Email), Some(Channel::Push));
        for (id, key, waits) in [
            ("E1", None, email),
            ("E2", Some("e2"), email),
            ("P1", None, push),
            ("P2", Some("p2"), push),
            ("N1", None, None),
            ("N2", Some("n2"), None),
            // The newest two; a waiting one counts like any other.
            ("N3", None, email),
            ("N4", None, None),
        ] {
            insert(&conn, new(id, &alex, None, key)).unwrap();
            if let Some(channel) = waits {
                deliveries::insert(&conn, id, &alex, channel).unwrap();
            }
        }
        let run = || retain(&conn, KEEP_DAYS, KEY_DAYS, 2).unwrap();
        assert_eq!(run().deleted, 1);
        assert_eq!(stored(&conn), ("E1 E2 N3 N4 P1 P2".into(), "N2".into()));
        // Nor does a later run take them while they wait.
        assert_eq!(run(), Retained::default());

        // The emails went out, the pushes were given up: now they go, those
        // with a recent key only marked.
        let now = "2999-01-01T00:00:00Z";
        let pending = |channel| -> Vec<String> {
            deliveries::pending(&conn, channel, &alex, now)
                .unwrap()
                .into_iter()
                .filter(|p| p.live && p.notification_id != "N3")
                .map(|p| p.id)
                .collect()
        };
        assert_eq!(
            deliveries::delete(&conn, &pending(Channel::Email)).unwrap(),
            2
        );
        assert_eq!(
            deliveries::failed(&conn, &pending(Channel::Push), now, 1).unwrap(),
            2
        );
        assert_eq!(
            run(),
            Retained {
                deleted: 2,
                users: vec![alex.clone()]
            }
        );
        assert_eq!(stored(&conn), ("N3 N4".into(), "E2 N2 P2".into()));
    }

    #[test]
    fn channels_per_topic() {
        let (conn, app) = conn_with_app();
        let alex = add(&conn, "alex", Role::User);
        assert_eq!(
            channels_of(&conn, &alex, &app, "invitations").unwrap(),
            None
        );
        set_channels(&conn, &alex, &app, "invitations", Some(&[])).unwrap();
        set_channels(
            &conn,
            &alex,
            "",
            "users",
            Some(&[Channel::Email, Channel::App]),
        )
        .unwrap();
        assert_eq!(
            channels_of(&conn, &alex, &app, "invitations").unwrap(),
            Some(vec![])
        );
        assert_eq!(
            channels_of(&conn, &alex, "", "users").unwrap(),
            Some(vec![Channel::App, Channel::Email])
        );
        assert_eq!(channels(&conn, &alex).unwrap().len(), 2);
        set_channels(&conn, &alex, "", "users", None).unwrap();
        assert_eq!(channels_of(&conn, &alex, "", "users").unwrap(), None);
        // They go with the app.
        conn.execute("DELETE FROM apps WHERE id = ?1", [&app])
            .unwrap();
        assert!(channels(&conn, &alex).unwrap().is_empty());
    }
}
