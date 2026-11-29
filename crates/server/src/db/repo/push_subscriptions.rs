//! Table `push_subscriptions`: browsers that receive web push. A
//! subscription belongs to the session in which the browser registered it;
//! when the session ends (sign-out, revocation, expiry), it goes with it
//! (foreign key). The same endpoint moves to the most recently registered
//! session.
//!
//! The endpoint (the device's address at its push service) and the
//! authentication secret are stored encrypted with the instance key
//! ([`ENDPOINT_PURPOSE`], [`AUTH_PURPOSE`], the row as associated data); a MAC
//! of the endpoint finds it again. The browser's public key stays readable.
//!
//! Taken over from Roedy Mail (`crates/server/src/db/repo/push_subscriptions.rs`)
//! with the secrets sealed.

use rusqlite::{Connection, OptionalExtension as _};

use crate::{crypto::SecretKey, db};

/// Maximum per user; beyond that the oldest are dropped.
pub const MAX_PER_USER: usize = 20;
/// Purpose of the sealed endpoint and of its MAC.
pub const ENDPOINT_PURPOSE: &str = "push_subscriptions.endpoint";
/// Purpose of the sealed authentication secret.
pub const AUTH_PURPOSE: &str = "push_subscriptions.auth";

/// A subscription with everything delivery needs, the secrets opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Subscription {
    pub id: String,
    pub session_id: String,
    pub endpoint: String,
    /// Public key of the browser (P-256, uncompressed, 65 bytes).
    pub p256dh: Vec<u8>,
    /// Authentication secret (16 bytes).
    pub auth: Vec<u8>,
    pub created_at: String,
    pub expires_at: Option<String>,
    /// User agent of the session (for the device name).
    pub user_agent: Option<String>,
}

/// What the browser reports.
#[derive(Debug, Clone, Copy)]
pub struct New<'a> {
    pub endpoint: &'a str,
    pub p256dh: &'a [u8],
    pub auth: &'a [u8],
    pub expires_at: Option<&'a str>,
}

/// Only registrations of live sessions: `session_cleanup` deletes expired ones
/// only on the hour.
const LIVE: &str = "FROM push_subscriptions AS p JOIN sessions AS s ON s.id = p.session_id \
     AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

const COLUMNS: &str = "p.id, p.session_id, p.endpoint_enc, p.p256dh, p.auth_enc, p.created_at, \
     p.expires_at, s.user_agent";

/// A row with its secrets opened; `None` (logged) when they do not open,
/// e.g. after the instance key changed: such a browser has to subscribe
/// again.
fn subscription(
    secrets: &SecretKey,
) -> impl Fn(&rusqlite::Row<'_>) -> rusqlite::Result<Option<Subscription>> + '_ {
    move |row| {
        let id: String = row.get(0)?;
        let endpoint_enc: Vec<u8> = row.get(2)?;
        let auth_enc: Vec<u8> = row.get(4)?;
        let opened = secrets
            .open(ENDPOINT_PURPOSE, &id, &endpoint_enc)
            .ok()
            .and_then(|endpoint| String::from_utf8(endpoint).ok())
            .zip(secrets.open(AUTH_PURPOSE, &id, &auth_enc).ok());
        let Some((endpoint, auth)) = opened else {
            tracing::warn!(subscription = %id, "push subscription not decrypted, skipped");
            return Ok(None);
        };
        Ok(Some(Subscription {
            session_id: row.get(1)?,
            endpoint,
            p256dh: row.get(3)?,
            auth,
            created_at: row.get(5)?,
            expires_at: row.get(6)?,
            user_agent: row.get(7)?,
            id,
        }))
    }
}

fn list(
    conn: &Connection,
    secrets: &SecretKey,
    filter: &str,
    params: &[&dyn rusqlite::ToSql],
) -> rusqlite::Result<Vec<Subscription>> {
    let rows = conn
        .prepare(&format!(
            "SELECT {COLUMNS} {LIVE} WHERE {filter} ORDER BY p.created_at, p.rowid"
        ))?
        .query_map(params, subscription(secrets))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows.into_iter().flatten().collect())
}

/// MAC of an endpoint, to find it again without storing it readable.
fn endpoint_mac(secrets: &SecretKey, endpoint: &str) -> [u8; 32] {
    secrets.mac(ENDPOINT_PURPOSE, &[endpoint.as_bytes()])
}

/// Registers the browser for `user_id` in `session_id` or updates it (same
/// endpoint: keys, session and person change, the ID stays). Beyond
/// [`MAX_PER_USER`] the user's oldest others are dropped, never this one.
/// Returns the ID and `true` for a new one.
pub fn upsert(
    conn: &Connection,
    secrets: &SecretKey,
    user_id: &str,
    session_id: &str,
    new: &New<'_>,
) -> anyhow::Result<(String, bool)> {
    let mac = endpoint_mac(secrets, new.endpoint);
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM push_subscriptions WHERE endpoint_mac = ?1",
            [&mac[..]],
            |row| row.get(0),
        )
        .optional()?;
    let created = existing.is_none();
    let id = match existing {
        Some(id) => id,
        None => db::new_id()?,
    };
    let endpoint_enc = secrets.seal(ENDPOINT_PURPOSE, &id, new.endpoint.as_bytes())?;
    let auth_enc = secrets.seal(AUTH_PURPOSE, &id, new.auth)?;
    if created {
        conn.execute(
            "INSERT INTO push_subscriptions \
             (id, user_id, session_id, endpoint_mac, endpoint_enc, p256dh, auth_enc, expires_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, strftime('%Y-%m-%dT%H:%M:%fZ', ?8))",
            (
                &id,
                user_id,
                session_id,
                &mac[..],
                &endpoint_enc,
                new.p256dh,
                &auth_enc,
                new.expires_at,
            ),
        )?;
    } else {
        conn.execute(
            "UPDATE push_subscriptions SET user_id = ?2, session_id = ?3, endpoint_enc = ?4, \
             p256dh = ?5, auth_enc = ?6, expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', ?7) \
             WHERE id = ?1",
            (
                &id,
                user_id,
                session_id,
                &endpoint_enc,
                new.p256dh,
                &auth_enc,
                new.expires_at,
            ),
        )?;
    }
    conn.execute(
        "DELETE FROM push_subscriptions WHERE user_id = ?1 AND id <> ?2 AND id NOT IN \
         (SELECT id FROM push_subscriptions WHERE user_id = ?1 AND id <> ?2 \
          ORDER BY created_at DESC, rowid DESC LIMIT ?3)",
        (
            user_id,
            &id,
            i64::try_from(MAX_PER_USER - 1).unwrap_or(i64::MAX),
        ),
    )?;
    Ok((id, created))
}

/// All subscriptions of `user_id` in live sessions, oldest first.
pub fn of_user(
    conn: &Connection,
    secrets: &SecretKey,
    user_id: &str,
) -> rusqlite::Result<Vec<Subscription>> {
    list(conn, secrets, "p.user_id = ?1", &[&user_id])
}

/// Whether `user_id` has a browser subscribed in a live session.
pub fn any(conn: &Connection, user_id: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        &format!("SELECT EXISTS (SELECT 1 {LIVE} WHERE p.user_id = ?1)"),
        [user_id],
        |row| row.get(0),
    )
}

/// Subscriptions of the session `session_id` of `user_id` ("this device").
pub fn of_session(
    conn: &Connection,
    secrets: &SecretKey,
    user_id: &str,
    session_id: &str,
) -> rusqlite::Result<Vec<Subscription>> {
    list(
        conn,
        secrets,
        "p.user_id = ?1 AND p.session_id = ?2",
        &[&user_id, &session_id],
    )
}

/// A subscription of `user_id`.
pub fn get(
    conn: &Connection,
    secrets: &SecretKey,
    user_id: &str,
    id: &str,
) -> rusqlite::Result<Option<Subscription>> {
    Ok(list(
        conn,
        secrets,
        "p.user_id = ?1 AND p.id = ?2",
        &[&user_id, &id],
    )?
    .into_iter()
    .next())
}

/// Removes a subscription of `user_id`; `true` if it existed.
pub fn delete(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<bool> {
    conn.execute(
        "DELETE FROM push_subscriptions WHERE user_id = ?1 AND id = ?2",
        [user_id, id],
    )
    .map(|deleted| deleted == 1)
}

/// Removes subscriptions the push service no longer knows.
pub fn delete_gone(conn: &Connection, ids: &[String]) -> anyhow::Result<usize> {
    if ids.is_empty() {
        return Ok(0);
    }
    Ok(conn.execute(
        "DELETE FROM push_subscriptions WHERE id IN (SELECT value FROM json_each(?1))",
        [serde_json::to_string(ids)?],
    )?)
}

/// Removes subscriptions whose `expirationTime` is before `now` (RFC 3339).
pub fn delete_expired(conn: &Connection, now: &str) -> rusqlite::Result<usize> {
    conn.execute(
        "DELETE FROM push_subscriptions \
         WHERE expires_at IS NOT NULL AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', ?1)",
        [now],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::users::{
        Role,
        tests::{add, conn},
    };

    fn session(conn: &Connection, user: &str, id: &str, expires_at: &str) {
        conn.execute(
            "INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at) \
             VALUES (?1, ?2, randomblob(32), 'Firefox', ?3)",
            [id, user, expires_at],
        )
        .unwrap();
    }

    const LATER: &str = "2999-01-01T00:00:00Z";

    fn new(endpoint: &str) -> New<'_> {
        New {
            endpoint,
            p256dh: &[4; 65],
            auth: &[7; 16],
            expires_at: None,
        }
    }

    #[test]
    fn upsert_moves_the_endpoint_to_the_latest_session() {
        let conn = conn();
        let secrets = SecretKey::random().unwrap();
        let alex = add(&conn, "alex", "alex@example.com", Role::User);
        let kim = add(&conn, "kim", "kim@example.com", Role::User);
        session(&conn, &alex, "s1", LATER);
        session(&conn, &kim, "s2", LATER);
        let endpoint = "https://push.example.com/a";
        let (id, created) = upsert(&conn, &secrets, &alex, "s1", &new(endpoint)).unwrap();
        assert!(created);
        let (again, created) = upsert(&conn, &secrets, &kim, "s2", &new(endpoint)).unwrap();
        assert_eq!((again.as_str(), created), (id.as_str(), false));
        assert!(of_user(&conn, &secrets, &alex).unwrap().is_empty());
        let listed = of_user(&conn, &secrets, &kim).unwrap();
        assert_eq!(listed[0].session_id, "s2");
        assert_eq!(listed[0].endpoint, endpoint);
        assert_eq!(listed[0].auth, [7; 16]);
        assert_eq!(listed[0].user_agent.as_deref(), Some("Firefox"));
        assert!(get(&conn, &secrets, &alex, &id).unwrap().is_none());
        assert!(!delete(&conn, &alex, &id).unwrap());
        assert!(delete(&conn, &kim, &id).unwrap());
    }

    #[test]
    fn endpoint_and_secret_are_sealed() {
        let conn = conn();
        let secrets = SecretKey::random().unwrap();
        let alex = add(&conn, "alex", "alex@example.com", Role::User);
        session(&conn, &alex, "s1", LATER);
        let endpoint = "https://push.example.com/secret-path";
        upsert(&conn, &secrets, &alex, "s1", &new(endpoint)).unwrap();
        let (endpoint_enc, auth_enc): (Vec<u8>, Vec<u8>) = conn
            .query_row(
                "SELECT endpoint_enc, auth_enc FROM push_subscriptions",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        let readable =
            |bytes: &[u8], needle: &[u8]| bytes.windows(needle.len()).any(|w| w == needle);
        assert!(!readable(&endpoint_enc, b"secret-path"));
        assert!(!readable(&auth_enc, &[7; 16]));
        // With another key nothing opens: skipped, not an error.
        let other = SecretKey::random().unwrap();
        assert!(of_user(&conn, &other, &alex).unwrap().is_empty());
    }

    #[test]
    fn ends_with_the_session_and_keeps_the_newest() {
        let conn = conn();
        let secrets = SecretKey::random().unwrap();
        let alex = add(&conn, "alex", "alex@example.com", Role::User);
        let kim = add(&conn, "kim", "kim@example.com", Role::User);
        session(&conn, &alex, "s1", LATER);
        session(&conn, &kim, "s2", LATER);
        // kim's browser, subscribed first, later moves to alex.
        let (moved, _) = upsert(
            &conn,
            &secrets,
            &kim,
            "s2",
            &new("https://push.example.com/moved"),
        )
        .unwrap();
        for i in 0..=MAX_PER_USER {
            upsert(
                &conn,
                &secrets,
                &alex,
                "s1",
                &new(&format!("https://push.example.com/{i}")),
            )
            .unwrap();
        }
        let listed = of_user(&conn, &secrets, &alex).unwrap();
        assert_eq!(listed.len(), MAX_PER_USER);
        assert_eq!(listed[0].endpoint, "https://push.example.com/1");
        // The one registered last stays, even with an older creation time.
        let (again, created) = upsert(
            &conn,
            &secrets,
            &alex,
            "s1",
            &new("https://push.example.com/moved"),
        )
        .unwrap();
        assert_eq!((again.as_str(), created), (moved.as_str(), false));
        assert!(get(&conn, &secrets, &alex, &moved).unwrap().is_some());
        assert_eq!(of_user(&conn, &secrets, &alex).unwrap().len(), MAX_PER_USER);
        assert!(any(&conn, &alex).unwrap());
        conn.execute("DELETE FROM sessions WHERE id = 's1'", [])
            .unwrap();
        assert!(of_user(&conn, &secrets, &alex).unwrap().is_empty());
        assert!(!any(&conn, &alex).unwrap());
    }

    #[test]
    fn expired_sessions_count_as_none() {
        let conn = conn();
        let secrets = SecretKey::random().unwrap();
        let alex = add(&conn, "alex", "alex@example.com", Role::User);
        session(&conn, &alex, "old", "2000-01-01T00:00:00Z");
        upsert(
            &conn,
            &secrets,
            &alex,
            "old",
            &new("https://push.example.com/a"),
        )
        .unwrap();
        assert!(!any(&conn, &alex).unwrap());
        assert!(of_user(&conn, &secrets, &alex).unwrap().is_empty());
    }

    #[test]
    fn expired_and_gone_are_removed() {
        let conn = conn();
        let secrets = SecretKey::random().unwrap();
        let alex = add(&conn, "alex", "alex@example.com", Role::User);
        session(&conn, &alex, "s1", LATER);
        let soon = New {
            expires_at: Some("2026-11-04T10:00:00Z"),
            ..new("https://push.example.com/a")
        };
        upsert(&conn, &secrets, &alex, "s1", &soon).unwrap();
        let (b, _) = upsert(
            &conn,
            &secrets,
            &alex,
            "s1",
            &new("https://push.example.com/b"),
        )
        .unwrap();
        assert_eq!(delete_expired(&conn, "2026-11-04T09:59:59Z").unwrap(), 0);
        assert_eq!(delete_expired(&conn, "2026-11-04T10:00:00Z").unwrap(), 1);
        assert_eq!(delete_gone(&conn, &[b]).unwrap(), 1);
        assert!(of_user(&conn, &secrets, &alex).unwrap().is_empty());
    }
}
