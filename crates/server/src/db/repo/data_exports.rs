//! Table `data_exports`: the copy of an account's data (`data_export`), at
//! most one per account. Time arithmetic happens in SQL, as for sessions and
//! access tokens, so that the expiry matches the stored UTC timestamps.

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension as _, Row};

/// How long a ready copy stays, from the moment it is ready.
pub const KEEP: &str = "+7 days";

/// The account's copy: being prepared (`ready` empty) or ready.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Export {
    /// Random; names the file, never shown.
    pub id: String,
    pub requested_at: String,
    pub ready: Option<Ready>,
}

/// A copy that can be downloaded until `expires_at`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ready {
    pub ready_at: String,
    pub expires_at: String,
    /// Name of the download.
    pub file_name: String,
    /// Bytes.
    pub size: u64,
}

const COLUMNS: &str = "id, requested_at, ready_at, expires_at, file_name, size";
const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

fn export(row: &Row<'_>) -> rusqlite::Result<Export> {
    let ready = match row.get::<_, Option<String>>(2)? {
        None => None,
        Some(ready_at) => Some(Ready {
            ready_at,
            expires_at: row.get(3)?,
            file_name: row.get(4)?,
            size: u64::try_from(row.get::<_, i64>(5)?).unwrap_or(0),
        }),
    };
    Ok(Export {
        id: row.get(0)?,
        requested_at: row.get(1)?,
        ready,
    })
}

/// The account's copy, unless it has expired (the job `data_export` deletes
/// it soon after).
pub fn get(conn: &Connection, user_id: &str) -> rusqlite::Result<Option<Export>> {
    conn.query_row(
        &format!(
            "SELECT {COLUMNS} FROM data_exports \
             WHERE user_id = ?1 AND (expires_at IS NULL OR expires_at > {NOW})"
        ),
        [user_id],
        export,
    )
    .optional()
}

/// What [`request`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Requested {
    /// A new request; `replaced` is the ID of the copy it replaced, whose
    /// file goes.
    New { replaced: Option<String> },
    /// A copy is already being prepared; it stays.
    Pending,
}

/// A request for a new copy with the ID `id`, in the caller's transaction: it
/// replaces a ready or expired copy; one that is being prepared stays.
pub fn request(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Requested> {
    let current: Option<(String, bool)> = conn
        .query_row(
            "SELECT id, ready_at IS NOT NULL FROM data_exports WHERE user_id = ?1",
            [user_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    if let Some((_, false)) = current {
        return Ok(Requested::Pending);
    }
    conn.execute("DELETE FROM data_exports WHERE user_id = ?1", [user_id])?;
    conn.execute(
        "INSERT INTO data_exports (user_id, id) VALUES (?1, ?2)",
        (user_id, id),
    )?;
    Ok(Requested::New {
        replaced: current.map(|(id, _)| id),
    })
}

/// Deletes the account's copy or request, also an expired one; returns it
/// and whether it had expired. Its file goes.
pub fn delete(conn: &Connection, user_id: &str) -> rusqlite::Result<Option<(Export, bool)>> {
    conn.query_row(
        &format!(
            "DELETE FROM data_exports WHERE user_id = ?1 \
             RETURNING {COLUMNS}, coalesce(expires_at <= {NOW}, 0)"
        ),
        [user_id],
        |row| Ok((export(row)?, row.get(6)?)),
    )
    .optional()
}

/// A request still to build: the account and the request's ID.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub user_id: String,
    pub id: String,
}

/// Requests still to build, oldest first; only those of active accounts.
pub fn pending(conn: &Connection) -> rusqlite::Result<Vec<Pending>> {
    conn.prepare(
        "SELECT e.user_id, e.id FROM data_exports e JOIN users u ON u.id = e.user_id \
         WHERE e.ready_at IS NULL AND u.status = 'active' \
         ORDER BY e.requested_at, e.rowid",
    )?
    .query_map([], |row| {
        Ok(Pending {
            user_id: row.get(0)?,
            id: row.get(1)?,
        })
    })?
    .collect()
}

/// Whether the request `id` of the account is still open: not cancelled or
/// replaced, and the account active.
pub fn is_pending(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM data_exports e JOIN users u ON u.id = e.user_id \
         WHERE e.user_id = ?1 AND e.id = ?2 AND e.ready_at IS NULL AND u.status = 'active')",
        (user_id, id),
        |row| row.get(0),
    )
}

/// Marks the request `id` of the account ready with the file's name and
/// size, unless it was cancelled or replaced meanwhile; it then stays for
/// [`KEEP`].
pub fn mark_ready(
    conn: &Connection,
    user_id: &str,
    id: &str,
    file_name: &str,
    size: u64,
) -> rusqlite::Result<Option<Ready>> {
    let size = i64::try_from(size).unwrap_or(i64::MAX);
    conn.query_row(
        &format!(
            "UPDATE data_exports \
             SET ready_at = {NOW}, expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?5), \
                 file_name = ?3, size = ?4 \
             WHERE user_id = ?1 AND id = ?2 AND ready_at IS NULL \
               AND user_id IN (SELECT id FROM users WHERE status = 'active') \
             RETURNING ready_at, expires_at, file_name, size"
        ),
        (user_id, id, file_name, size, KEEP),
        |row| {
            Ok(Ready {
                ready_at: row.get(0)?,
                expires_at: row.get(1)?,
                file_name: row.get(2)?,
                size: u64::try_from(row.get::<_, i64>(3)?).unwrap_or(0),
            })
        },
    )
    .optional()
}

/// Deletes the copies that have expired and the copies and requests of
/// accounts that are no longer active; returns their IDs (their files go).
pub fn retain(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    conn.prepare(&format!(
        "DELETE FROM data_exports \
         WHERE expires_at <= {NOW} \
            OR user_id NOT IN (SELECT id FROM users WHERE status = 'active') \
         RETURNING id"
    ))?
    .query_map([], |row| row.get(0))?
    .collect()
}

/// Every copy and request: ID → whether it is ready.
pub fn all(conn: &Connection) -> rusqlite::Result<HashMap<String, bool>> {
    conn.prepare("SELECT id, ready_at IS NOT NULL FROM data_exports")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

/// Deletes the ready copy `id`, whose file is missing (say after a restore
/// with the hub stopped); `true` if it was there.
pub fn forget(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    Ok(conn.execute(
        "DELETE FROM data_exports WHERE id = ?1 AND ready_at IS NOT NULL",
        [id],
    )? == 1)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db::repo::users::{
        self, Role,
        tests::{add, conn},
    };

    pub(crate) const A: &str = "0123456789abcdef0123456789abcdef";
    pub(crate) const B: &str = "fedcba9876543210fedcba9876543210";

    /// Moves the copy's expiry by `modifier` from now (`'-1 seconds'` …).
    pub(crate) fn expire(conn: &Connection, user_id: &str, modifier: &str) {
        conn.execute(
            "UPDATE data_exports SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?2) \
             WHERE user_id = ?1",
            (user_id, modifier),
        )
        .unwrap();
    }

    #[test]
    fn a_request_is_prepared_then_ready_for_seven_days() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        assert_eq!(get(&conn, &max).unwrap(), None);

        assert_eq!(
            request(&conn, &max, A).unwrap(),
            Requested::New { replaced: None }
        );
        let prepared = get(&conn, &max).unwrap().unwrap();
        assert_eq!((prepared.id.as_str(), prepared.ready), (A, None));
        assert_eq!(
            pending(&conn).unwrap(),
            [Pending {
                user_id: max.clone(),
                id: A.into()
            }]
        );
        assert!(is_pending(&conn, &max, A).unwrap());

        let ready = mark_ready(&conn, &max, A, "roedy-hub-max.zip", 2048)
            .unwrap()
            .unwrap();
        assert_eq!(
            (ready.file_name.as_str(), ready.size),
            ("roedy-hub-max.zip", 2048)
        );
        let days: f64 = conn
            .query_row(
                "SELECT julianday(?2) - julianday(?1)",
                (&ready.ready_at, &ready.expires_at),
                |row| row.get(0),
            )
            .unwrap();
        assert!((days - 7.0).abs() < 1e-6, "{days}");
        assert_eq!(get(&conn, &max).unwrap().unwrap().ready, Some(ready));
        assert_eq!(pending(&conn).unwrap(), []);
        // Only once.
        assert_eq!(mark_ready(&conn, &max, A, "x.zip", 1).unwrap(), None);
    }

    #[test]
    fn a_new_request_replaces_a_ready_copy_but_not_a_prepared_one() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        request(&conn, &max, A).unwrap();
        assert_eq!(request(&conn, &max, B).unwrap(), Requested::Pending);
        assert_eq!(get(&conn, &max).unwrap().unwrap().id, A);

        mark_ready(&conn, &max, A, "roedy-hub-max.zip", 1).unwrap();
        assert_eq!(
            request(&conn, &max, B).unwrap(),
            Requested::New {
                replaced: Some(A.into())
            }
        );
        let replaced = get(&conn, &max).unwrap().unwrap();
        assert_eq!((replaced.id.as_str(), replaced.ready), (B, None));
        // The old request can no longer be marked ready.
        assert_eq!(mark_ready(&conn, &max, A, "x.zip", 1).unwrap(), None);
        assert!(!is_pending(&conn, &max, A).unwrap());
    }

    #[test]
    fn an_expired_copy_is_gone_and_retained_away() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        let eva = add(&conn, "eva@example.com", Role::User);
        request(&conn, &max, A).unwrap();
        mark_ready(&conn, &max, A, "roedy-hub-max.zip", 1).unwrap();
        request(&conn, &eva, B).unwrap();
        expire(&conn, &max, "-1 seconds");

        assert_eq!(get(&conn, &max).unwrap(), None);
        assert_eq!(retain(&conn).unwrap(), [A]);
        assert_eq!(all(&conn).unwrap(), HashMap::from([(B.to_owned(), false)]));
        // A new request after expiry is a new one, nothing to replace.
        assert_eq!(
            request(&conn, &max, "11111111111111111111111111111111").unwrap(),
            Requested::New { replaced: None }
        );
    }

    #[test]
    fn deleting_returns_the_copy_and_whether_it_had_expired() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        assert_eq!(delete(&conn, &max).unwrap(), None);
        request(&conn, &max, A).unwrap();
        let (cancelled, expired) = delete(&conn, &max).unwrap().unwrap();
        assert_eq!(
            (cancelled.id.as_str(), cancelled.ready, expired),
            (A, None, false)
        );

        request(&conn, &max, B).unwrap();
        mark_ready(&conn, &max, B, "roedy-hub-max.zip", 1).unwrap();
        expire(&conn, &max, "-1 seconds");
        let (gone, expired) = delete(&conn, &max).unwrap().unwrap();
        assert!(gone.ready.is_some() && expired);
        assert_eq!(get(&conn, &max).unwrap(), None);
    }

    #[test]
    fn locked_and_removed_accounts_lose_their_copy() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        let eva = add(&conn, "eva@example.com", Role::User);
        request(&conn, &max, A).unwrap();
        request(&conn, &eva, B).unwrap();
        users::lock(&conn, &max).unwrap();

        assert_eq!(
            pending(&conn).unwrap(),
            [Pending {
                user_id: eva.clone(),
                id: B.into()
            }]
        );
        assert!(!is_pending(&conn, &max, A).unwrap());
        assert_eq!(mark_ready(&conn, &max, A, "x.zip", 1).unwrap(), None);
        assert_eq!(retain(&conn).unwrap(), [A]);

        assert!(users::delete(&conn, &eva).unwrap());
        assert_eq!(all(&conn).unwrap(), HashMap::new());
    }

    #[test]
    fn a_copy_without_its_file_is_forgotten() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        request(&conn, &max, A).unwrap();
        // A request being prepared has no file yet.
        assert!(!forget(&conn, A).unwrap());
        mark_ready(&conn, &max, A, "roedy-hub-max.zip", 1).unwrap();
        assert!(forget(&conn, A).unwrap());
        assert_eq!(get(&conn, &max).unwrap(), None);
    }
}
