//! Table `access_tokens`: personal access tokens (`auth::access_token`).
//! Time arithmetic happens in SQL, as for sessions, so that expiry and
//! throttling match the stored UTC timestamps.

use rusqlite::{Connection, OptionalExtension as _};

use crate::{
    auth::session::AuthUser,
    db::{self, repo::users::Role},
};

/// Lifetime from creation; using a token does not extend it.
pub const LIFETIME: &str = "+90 days";
/// How long an expired token stays listed (and can be removed by hand)
/// before the hourly cleanup deletes it ([`delete_stale`]).
pub const KEEP_EXPIRED: &str = "-30 days";
/// At most this many valid tokens per account; expired ones do not count.
pub const MAX_PER_USER: usize = 20;
/// Write `last_used_at` at most once a minute, not on every request.
const TOUCH_AFTER: &str = "-60 seconds";

/// A token as Account › Security lists it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listed {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub expires_at: String,
    /// At most a minute behind the last request with the token.
    pub last_used_at: Option<String>,
    /// Refused since `expires_at`; listed for [`KEEP_EXPIRED`].
    pub expired: bool,
}

/// Stores a new token of the user; returns its ID.
pub fn insert(
    conn: &Connection,
    user_id: &str,
    name: &str,
    token_hash: &[u8; 32],
) -> anyhow::Result<String> {
    let id = db::new_id()?;
    conn.execute(
        "INSERT INTO access_tokens (id, user_id, name, token_hash, expires_at) \
         VALUES (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?5))",
        (&id, user_id, name, token_hash.as_slice(), LIFETIME),
    )?;
    Ok(id)
}

/// When the token `id` expires.
pub fn expires_at(conn: &Connection, id: &str) -> rusqlite::Result<String> {
    conn.query_row(
        "SELECT expires_at FROM access_tokens WHERE id = ?1",
        [id],
        |row| row.get(0),
    )
}

/// The user's tokens, valid and recently expired, oldest first.
pub fn list(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<Listed>> {
    conn.prepare(
        "SELECT id, name, created_at, expires_at, last_used_at, \
                expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         FROM access_tokens \
         WHERE user_id = ?1 AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?2) \
         ORDER BY created_at, rowid",
    )?
    .query_map((user_id, KEEP_EXPIRED), |row| {
        Ok(Listed {
            id: row.get(0)?,
            name: row.get(1)?,
            created_at: row.get(2)?,
            expires_at: row.get(3)?,
            last_used_at: row.get(4)?,
            expired: row.get(5)?,
        })
    })?
    .collect()
}

/// Names of the user's valid tokens: a new one must differ from them, and
/// there may be at most [`MAX_PER_USER`].
pub fn valid_names(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<String>> {
    conn.prepare(
        "SELECT name FROM access_tokens \
         WHERE user_id = ?1 AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    )?
    .query_map([user_id], |row| row.get(0))?
    .collect()
}

/// The account of a token by its hash, if the token has not expired and the
/// account is active. `session_id` of the user is the token's ID and
/// `auth_time` its creation (the password was checked then). Records the use
/// once the last one is more than a minute ago; if only that fails, the
/// request stays authenticated, as with sessions.
pub fn authenticate(
    conn: &Connection,
    token_hash: &[u8; 32],
) -> rusqlite::Result<Option<AuthUser>> {
    let found = conn
        .query_row(
            "SELECT t.id, \
                    t.last_used_at IS NULL \
                      OR t.last_used_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?2), \
                    u.id, u.email, u.display_name, u.role, \
                    CAST(strftime('%s', t.created_at) AS INTEGER) \
             FROM access_tokens t JOIN users u ON u.id = t.user_id \
             WHERE t.token_hash = ?1 \
               AND t.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
               AND u.status = 'active'",
            (token_hash.as_slice(), TOUCH_AFTER),
            |row| {
                let role: String = row.get(5)?;
                Ok((
                    row.get::<_, bool>(1)?,
                    AuthUser {
                        session_id: row.get(0)?,
                        id: row.get(2)?,
                        email: row.get(3)?,
                        display_name: row.get(4)?,
                        role: Role::parse(&role).unwrap_or(Role::User),
                        auth_time: row.get(6)?,
                    },
                ))
            },
        )
        .optional()?;
    let Some((stale, user)) = found else {
        return Ok(None);
    };
    if stale {
        let _ = conn
            .execute(
                "UPDATE access_tokens SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                 WHERE id = ?1",
                [&user.session_id],
            )
            .inspect_err(|error| tracing::warn!(%error, "access token use not recorded"));
    }
    Ok(Some(user))
}

/// Whether the user's token `id` exists and has not expired – for changes a
/// request with the token makes after a longer check (`sessions::holds`).
pub fn is_valid(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM access_tokens WHERE id = ?1 AND user_id = ?2 \
                        AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        (id, user_id),
        |row| row.get(0),
    )
}

/// The tokens among `ids` that still work (not expired, their account
/// active): the streams a request with one opened stay open
/// (`jobs::gateway_streams`).
pub fn valid_among(
    conn: &Connection,
    ids: &[String],
) -> rusqlite::Result<std::collections::HashSet<String>> {
    let ids = serde_json::to_string(ids).unwrap_or_else(|_| "[]".to_owned());
    conn.prepare(
        "SELECT t.id FROM access_tokens t JOIN users u ON u.id = t.user_id \
         WHERE t.id IN (SELECT value FROM json_each(?1)) \
           AND t.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
           AND u.status = 'active'",
    )?
    .query_map([ids], |row| row.get(0))?
    .collect()
}

/// Revokes (or, once expired, removes) one of the user's listed tokens:
/// its name and whether it had expired; `None` if there is no such token.
pub fn delete(
    conn: &Connection,
    user_id: &str,
    id: &str,
) -> rusqlite::Result<Option<(String, bool)>> {
    conn.query_row(
        "DELETE FROM access_tokens \
         WHERE id = ?1 AND user_id = ?2 \
           AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?3) \
         RETURNING name, expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        (id, user_id, KEEP_EXPIRED),
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
}

/// Ends all tokens of the user (locked, password reset); returns the number
/// of valid ones among them.
pub fn delete_for_user(conn: &Connection, user_id: &str) -> rusqlite::Result<usize> {
    let valid = conn
        .prepare(
            "DELETE FROM access_tokens WHERE user_id = ?1 \
             RETURNING expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        )?
        .query_map([user_id], |row| row.get::<_, bool>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(valid.into_iter().filter(|valid| *valid).count())
}

/// Deletes tokens that expired more than [`KEEP_EXPIRED`] ago.
pub fn delete_stale(conn: &Connection) -> rusqlite::Result<usize> {
    conn.execute(
        "DELETE FROM access_tokens \
         WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)",
        [KEEP_EXPIRED],
    )
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db::repo::users::{
        self,
        tests::{add, conn},
    };

    pub(crate) fn hash(n: u8) -> [u8; 32] {
        [n; 32]
    }

    /// Moves the token's expiry by `modifier` from now (`'-1 days'` …).
    pub(crate) fn expire(conn: &Connection, id: &str, modifier: &str) {
        conn.execute(
            "UPDATE access_tokens SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?2) \
             WHERE id = ?1",
            (id, modifier),
        )
        .unwrap();
    }

    #[test]
    fn authenticates_valid_tokens_of_active_accounts() {
        let conn = conn();
        let user = add(&conn, "max@example.com", Role::Admin);
        let id = insert(&conn, &user, "Home Assistant", &hash(1)).unwrap();
        let found = authenticate(&conn, &hash(1)).unwrap().unwrap();
        assert_eq!(
            (found.id.as_str(), found.session_id.as_str(), found.role),
            (user.as_str(), id.as_str(), Role::Admin)
        );
        assert!(authenticate(&conn, &hash(2)).unwrap().is_none(), "unknown");
        assert!(is_valid(&conn, &user, &id).unwrap());
        let among = |conn: &Connection| valid_among(conn, &[id.clone(), "s1".into()]).unwrap();
        assert_eq!(among(&conn), [id.clone()].into());
        assert!(!is_valid(&conn, "someone", &id).unwrap(), "another account");

        // A locked account's token is refused, even if it were still there.
        users::lock(&conn, &user).unwrap();
        assert!(authenticate(&conn, &hash(1)).unwrap().is_none());
        assert!(among(&conn).is_empty());
        users::unlock(&conn, &user).unwrap();
        expire(&conn, &id, "-1 seconds");
        assert!(authenticate(&conn, &hash(1)).unwrap().is_none(), "expired");
        assert!(!is_valid(&conn, &user, &id).unwrap());
        assert!(among(&conn).is_empty());
    }

    #[test]
    fn records_the_use_at_most_once_a_minute() {
        let conn = conn();
        let user = add(&conn, "max@example.com", Role::User);
        let id = insert(&conn, &user, "Grafana", &hash(1)).unwrap();
        let used = |conn: &Connection| -> Option<String> {
            conn.query_row(
                "SELECT last_used_at FROM access_tokens WHERE id = ?1",
                [&id],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_eq!(used(&conn), None);
        authenticate(&conn, &hash(1)).unwrap().unwrap();
        let first = used(&conn).unwrap();
        // Used within the last minute (a mark that is never older): no write.
        let mark = "2099-01-01T00:00:00.000Z";
        conn.execute(
            "UPDATE access_tokens SET last_used_at = ?2 WHERE id = ?1",
            (&id, mark),
        )
        .unwrap();
        authenticate(&conn, &hash(1)).unwrap().unwrap();
        assert_eq!(used(&conn).as_deref(), Some(mark), "not written again");
        // More than a minute ago: written.
        conn.execute(
            "UPDATE access_tokens SET last_used_at = '2000-01-01T00:00:00.000Z' WHERE id = ?1",
            [&id],
        )
        .unwrap();
        authenticate(&conn, &hash(1)).unwrap().unwrap();
        assert!(used(&conn).unwrap() >= first);
    }

    #[test]
    fn expired_tokens_stay_listed_for_a_while() {
        let conn = conn();
        let user = add(&conn, "max@example.com", Role::User);
        let a = insert(&conn, &user, "A", &hash(1)).unwrap();
        let b = insert(&conn, &user, "B", &hash(2)).unwrap();
        let c = insert(&conn, &user, "C", &hash(3)).unwrap();
        expire(&conn, &b, "-29 days");
        expire(&conn, &c, "-31 days");
        let listed = list(&conn, &user).unwrap();
        let shown: Vec<(&str, bool)> = listed
            .iter()
            .map(|t| (t.name.as_str(), t.expired))
            .collect();
        assert_eq!(shown, [("A", false), ("B", true)]);
        assert_eq!(expires_at(&conn, &a).unwrap(), listed[0].expires_at);
        assert_eq!(valid_names(&conn, &user).unwrap(), ["A"]);
        // Only listed ones can be removed.
        assert_eq!(delete(&conn, &user, &c).unwrap(), None);
        assert_eq!(delete(&conn, &user, &b).unwrap(), Some(("B".into(), true)));
        assert_eq!(delete(&conn, "other", &a).unwrap(), None);
        assert_eq!(delete(&conn, &user, &a).unwrap(), Some(("A".into(), false)));
        assert_eq!(delete_stale(&conn).unwrap(), 1);
        assert_eq!(list(&conn, &user).unwrap(), []);
    }

    #[test]
    fn ending_all_counts_the_valid_ones() {
        let conn = conn();
        let user = add(&conn, "max@example.com", Role::User);
        let other = add(&conn, "eva@example.com", Role::User);
        insert(&conn, &user, "A", &hash(1)).unwrap();
        let old = insert(&conn, &user, "B", &hash(2)).unwrap();
        insert(&conn, &other, "A", &hash(3)).unwrap();
        expire(&conn, &old, "-1 days");
        assert_eq!(delete_for_user(&conn, &user).unwrap(), 1);
        assert_eq!(list(&conn, &user).unwrap(), []);
        assert_eq!(list(&conn, &other).unwrap().len(), 1);
        // Removing the account takes its tokens along.
        users::delete(&conn, &other).unwrap();
        assert!(authenticate(&conn, &hash(3)).unwrap().is_none());
    }
}
