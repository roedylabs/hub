//! Table `notification_deliveries`: notifications still to deliver by email
//! or web push. `notifications` writes them in the notification's
//! transaction; the job `notification_mailer` takes the email ones out once
//! the digest is due or the quiet hours end, the job `push_sender` the push
//! ones (security at once, everything else outside the quiet hours). The
//! texts and the link stay in `notifications`, so a delivery goes with its
//! notification.
//!
//! Taken over from Roedy Mail (`crates/server/src/db/repo/notification_deliveries.rs`)
//! with the notification's texts by language instead of an event's kind and
//! parameters.

use roedy_hub_contract::Channel;
use rusqlite::Connection;

use super::notifications::FROM_SHOWN_SOURCE;
use crate::db::{
    self,
    repo::users::{self, Profile},
};

/// A delivery that is due, with its notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub id: String,
    pub notification_id: String,
    /// The sending app; `None` for the hub.
    pub app_id: Option<String>,
    pub topic: String,
    /// JSON objects by language, as stored in `notifications`.
    pub title: String,
    pub body: Option<String>,
    pub link: Option<String>,
    /// When the notification was sent.
    pub created_at: String,
    /// Failed attempts so far.
    pub attempts: u32,
    /// The notification is still meant for the user: not removed, from the
    /// hub or from an app they have access to that is on.
    pub live: bool,
}

/// A recipient with deliveries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Owner {
    pub profile: Profile,
    pub active: bool,
}

/// The table's name of a channel; only `email` and `push` are queued.
fn name(channel: Channel) -> &'static str {
    channel.as_str()
}

/// Queues the notification for delivery over `channel` (`email` or `push`);
/// once per notification and channel.
pub fn insert(
    conn: &Connection,
    notification_id: &str,
    user_id: &str,
    channel: Channel,
) -> anyhow::Result<()> {
    anyhow::ensure!(channel != Channel::App, "the bell needs no delivery");
    conn.execute(
        "INSERT INTO notification_deliveries (id, notification_id, user_id, channel) \
         VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING",
        (db::new_id()?, notification_id, user_id, name(channel)),
    )?;
    Ok(())
}

/// Recipients with deliveries over `channel` that may be attempted at `now`
/// (RFC 3339).
pub fn owners(conn: &Connection, channel: Channel, now: &str) -> rusqlite::Result<Vec<Owner>> {
    conn.prepare(
        "SELECT u.id, u.username, u.email, u.display_name, u.role, u.status FROM users AS u \
         WHERE u.id IN (SELECT user_id FROM notification_deliveries \
             WHERE channel = ?1 AND (retry_at IS NULL \
                 OR retry_at <= strftime('%Y-%m-%dT%H:%M:%fZ', ?2))) \
         ORDER BY u.id",
    )?
    .query_map((name(channel), now), |row| {
        let (profile, active) = users::profile(row)?;
        Ok(Owner { profile, active })
    })?
    .collect()
}

/// Deliveries of a recipient over `channel` that may be attempted at `now`
/// (RFC 3339), oldest first.
pub fn pending(
    conn: &Connection,
    channel: Channel,
    user_id: &str,
    now: &str,
) -> rusqlite::Result<Vec<Pending>> {
    select(conn, "d.user_id = ?2", (name(channel), user_id, now))
}

/// The delivery `id` over `channel` if it may be attempted at `now`
/// (RFC 3339): the check right before it goes out.
pub fn one(
    conn: &Connection,
    channel: Channel,
    id: &str,
    now: &str,
) -> rusqlite::Result<Option<Pending>> {
    Ok(select(conn, "d.id = ?2", (name(channel), id, now))?
        .into_iter()
        .next())
}

/// Deliveries over `?1` that may be attempted at `?3`, filtered by `filter`
/// on `?2`, oldest first.
fn select(
    conn: &Connection,
    filter: &str,
    params: (&str, &str, &str),
) -> rusqlite::Result<Vec<Pending>> {
    conn.prepare(&format!(
        "SELECT d.id, d.notification_id, n.app_id, n.topic, n.title, n.body, n.link, \
           n.created_at, d.attempts, n.deleted_at IS NULL AND {FROM_SHOWN_SOURCE} \
         FROM notification_deliveries AS d JOIN notifications AS n ON n.id = d.notification_id \
         WHERE d.channel = ?1 AND {filter} \
           AND (d.retry_at IS NULL OR d.retry_at <= strftime('%Y-%m-%dT%H:%M:%fZ', ?3)) \
         ORDER BY n.rowid"
    ))?
    .query_map(params, |row| {
        Ok(Pending {
            id: row.get(0)?,
            notification_id: row.get(1)?,
            app_id: row.get(2)?,
            topic: row.get(3)?,
            title: row.get(4)?,
            body: row.get(5)?,
            link: row.get(6)?,
            created_at: row.get(7)?,
            attempts: row.get(8)?,
            live: row.get(9)?,
        })
    })?
    .collect()
}

/// The recipient of the delivery `id`; `None` once it is gone.
pub fn owner_of(conn: &Connection, id: &str) -> rusqlite::Result<Option<String>> {
    use rusqlite::OptionalExtension as _;
    conn.query_row(
        "SELECT user_id FROM notification_deliveries WHERE id = ?1",
        [id],
        |row| row.get(0),
    )
    .optional()
}

/// Removes deliveries (delivered or dropped); returns how many.
pub fn delete(conn: &Connection, ids: &[String]) -> anyhow::Result<usize> {
    if ids.is_empty() {
        return Ok(0);
    }
    Ok(conn.execute(
        "DELETE FROM notification_deliveries WHERE id IN (SELECT value FROM json_each(?1))",
        [serde_json::to_string(ids)?],
    )?)
}

/// Records a failed attempt: the next one at `retry_at` (RFC 3339) at the
/// earliest. Those that reach `max_attempts` with it are dropped; returns how
/// many.
pub fn failed(
    conn: &Connection,
    ids: &[String],
    retry_at: &str,
    max_attempts: u32,
) -> anyhow::Result<usize> {
    let ids = serde_json::to_string(ids)?;
    conn.execute(
        "UPDATE notification_deliveries \
         SET attempts = attempts + 1, retry_at = strftime('%Y-%m-%dT%H:%M:%fZ', ?2) \
         WHERE id IN (SELECT value FROM json_each(?1))",
        (&ids, retry_at),
    )?;
    Ok(conn.execute(
        "DELETE FROM notification_deliveries \
         WHERE id IN (SELECT value FROM json_each(?1)) AND attempts >= ?2",
        (&ids, max_attempts),
    )?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::{
        notifications::{self, New},
        users::{
            Role,
            tests::{add, conn},
        },
    };

    const NOW: &str = "2999-01-01T00:00:00Z";

    fn notify(conn: &Connection, id: &str, user: &str, bell: bool) {
        notifications::insert(
            conn,
            New {
                id,
                user_id: user,
                app_id: None,
                topic: "accounts",
                title: r#"{"en":"Hello","de":"Hallo"}"#,
                body: None,
                link: Some("/account"),
                key: None,
                bell,
            },
        )
        .unwrap();
    }

    #[test]
    fn pending_oldest_first_with_the_notification() {
        let conn = conn();
        let user = add(&conn, "alex", "alex@example.com", Role::User);
        notify(&conn, "N1", &user, true);
        notify(&conn, "N2", &user, false);
        insert(&conn, "N2", &user, Channel::Email).unwrap();
        insert(&conn, "N1", &user, Channel::Email).unwrap();
        insert(&conn, "N1", &user, Channel::Email).unwrap();
        insert(&conn, "N1", &user, Channel::Push).unwrap();
        assert!(insert(&conn, "N1", &user, Channel::App).is_err());
        let owners = owners(&conn, Channel::Email, NOW).unwrap();
        assert_eq!(owners.len(), 1);
        assert_eq!(owners[0].profile.email, "alex@example.com");
        assert!(owners[0].active);
        let listed = pending(&conn, Channel::Email, &user, NOW).unwrap();
        let ids: Vec<_> = listed.iter().map(|p| p.notification_id.as_str()).collect();
        assert_eq!(ids, ["N1", "N2"], "once each, by the notification's order");
        assert_eq!(listed[0].link.as_deref(), Some("/account"));
        assert!(listed.iter().all(|p| p.live));
        assert_eq!(pending(&conn, Channel::Push, &user, NOW).unwrap().len(), 1);
        let first = &listed[0].id;
        assert_eq!(
            one(&conn, Channel::Email, first, NOW).unwrap().unwrap().id,
            *first
        );
        assert!(one(&conn, Channel::Push, first, NOW).unwrap().is_none());
        // Removed at the bell: no longer meant for the user.
        assert!(notifications::delete(&conn, &user, "N1").unwrap());
        assert!(!pending(&conn, Channel::Email, &user, NOW).unwrap()[0].live);
        assert_eq!(delete(&conn, &[listed[1].id.clone()]).unwrap(), 1);
        // Goes with its notification.
        conn.execute("DELETE FROM notifications", []).unwrap();
        assert!(
            pending(&conn, Channel::Push, &user, NOW)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn failed_waits_and_gives_up() {
        let conn = conn();
        let user = add(&conn, "alex", "alex@example.com", Role::User);
        notify(&conn, "N1", &user, true);
        insert(&conn, "N1", &user, Channel::Email).unwrap();
        let ids = [pending(&conn, Channel::Email, &user, NOW).unwrap()[0]
            .id
            .clone()];
        let later = "2026-11-04T08:00:00Z";
        assert_eq!(failed(&conn, &ids, later, 3).unwrap(), 0);
        let before = "2026-11-04T07:59:59.999Z";
        assert!(owners(&conn, Channel::Email, before).unwrap().is_empty());
        assert!(
            pending(&conn, Channel::Email, &user, before)
                .unwrap()
                .is_empty()
        );
        let listed = pending(&conn, Channel::Email, &user, later).unwrap();
        assert_eq!(listed[0].attempts, 1);
        assert_eq!(failed(&conn, &ids, later, 3).unwrap(), 0);
        assert_eq!(failed(&conn, &ids, later, 3).unwrap(), 1);
        assert!(
            pending(&conn, Channel::Email, &user, NOW)
                .unwrap()
                .is_empty()
        );
    }
}
