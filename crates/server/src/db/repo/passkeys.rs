//! Table `passkeys`: the users' passkeys. The checks of registration and
//! sign-in are handled by `auth::webauthn`.

use rusqlite::{Connection, OptionalExtension as _};

/// A new passkey after a checked registration.
pub struct NewPasskey<'a> {
    pub id: &'a str,
    pub user_id: &'a str,
    pub credential_id: &'a [u8],
    pub public_key: &'a [u8],
    pub alg: i64,
    pub sign_count: u32,
    /// JSON array of the transports.
    pub transports: &'a str,
    pub aaguid: &'a [u8; 16],
    pub backup_eligible: bool,
    pub name: &'a str,
}

/// A passkey for the list under Settings › Security.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Passkey {
    pub id: String,
    pub name: String,
    pub aaguid: [u8; 16],
    pub backup_eligible: bool,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

/// What a sign-in needs to check a passkey.
pub struct Credential {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub public_key: Vec<u8>,
    pub alg: i64,
    pub sign_count: u32,
}

pub fn insert(conn: &Connection, new: &NewPasskey<'_>) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO passkeys (id, user_id, credential_id, public_key, alg, sign_count, \
                               transports, aaguid, backup_eligible, name) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        (
            new.id,
            new.user_id,
            new.credential_id,
            new.public_key,
            new.alg,
            new.sign_count,
            new.transports,
            &new.aaguid[..],
            new.backup_eligible,
            new.name,
        ),
    )?;
    Ok(())
}

/// The user's passkeys, oldest first.
pub fn list(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<Passkey>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, aaguid, backup_eligible, created_at, last_used_at FROM passkeys \
         WHERE user_id = ?1 ORDER BY created_at, rowid",
    )?;
    stmt.query_map([user_id], |row| {
        let aaguid: Vec<u8> = row.get(2)?;
        Ok(Passkey {
            id: row.get(0)?,
            name: row.get(1)?,
            aaguid: aaguid.try_into().unwrap_or_default(),
            backup_eligible: row.get(3)?,
            created_at: row.get(4)?,
            last_used_at: row.get(5)?,
        })
    })?
    .collect()
}

/// Credential IDs and transports of the user's passkeys, so the browser does
/// not register the same authenticator twice.
pub fn credentials(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<(Vec<u8>, String)>> {
    let mut stmt = conn.prepare(
        "SELECT credential_id, transports FROM passkeys WHERE user_id = ?1 ORDER BY rowid",
    )?;
    stmt.query_map([user_id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

/// The passkey with this credential ID, of whichever user.
pub fn by_credential_id(
    conn: &Connection,
    credential_id: &[u8],
) -> rusqlite::Result<Option<Credential>> {
    conn.query_row(
        "SELECT id, user_id, name, public_key, alg, sign_count FROM passkeys \
         WHERE credential_id = ?1",
        [credential_id],
        |row| {
            Ok(Credential {
                id: row.get(0)?,
                user_id: row.get(1)?,
                name: row.get(2)?,
                public_key: row.get(3)?,
                alg: row.get(4)?,
                sign_count: row.get(5)?,
            })
        },
    )
    .optional()
}

/// Records a sign-in with the new counter, if the counter is still the one
/// checked against (`seen`); `false` if a concurrent sign-in came first.
pub fn record_use(
    conn: &Connection,
    id: &str,
    seen: u32,
    sign_count: u32,
) -> rusqlite::Result<bool> {
    let n = conn.execute(
        "UPDATE passkeys \
         SET sign_count = ?3, last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND sign_count = ?2",
        (id, seen, sign_count),
    )?;
    Ok(n == 1)
}

/// Name of a passkey if it belongs to the user.
pub fn name(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT name FROM passkeys WHERE id = ?1 AND user_id = ?2",
        (id, user_id),
        |row| row.get(0),
    )
    .optional()
}

/// Removes a passkey of the user; its name, or `None` if it does not exist
/// (any more).
pub fn delete(conn: &Connection, user_id: &str, id: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "DELETE FROM passkeys WHERE id = ?1 AND user_id = ?2 RETURNING name",
        (id, user_id),
        |row| row.get(0),
    )
    .optional()
}

/// Removes all passkeys of the user ("Reset second factor", `reset-admin`);
/// returns how many there were.
pub fn delete_all(conn: &Connection, user_id: &str) -> rusqlite::Result<usize> {
    conn.execute("DELETE FROM passkeys WHERE user_id = ?1", [user_id])
}

pub fn count(conn: &Connection, user_id: &str) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM passkeys WHERE user_id = ?1",
        [user_id],
        |row| row.get(0),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::users::{
        Role,
        tests::{add, conn},
    };

    fn new<'a>(id: &'a str, user_id: &'a str, credential_id: &'a [u8]) -> NewPasskey<'a> {
        NewPasskey {
            id,
            user_id,
            credential_id,
            public_key: b"key",
            alg: -7,
            sign_count: 5,
            transports: r#"["internal"]"#,
            aaguid: &[7; 16],
            backup_eligible: true,
            name: "Phone",
        }
    }

    #[test]
    fn passkeys_belong_to_their_user() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        let eva = add(&conn, "eva@example.com", Role::User);
        insert(&conn, &new("a", &max, b"cred-a")).unwrap();
        insert(&conn, &new("b", &eva, b"cred-b")).unwrap();
        // A credential ID exists only once.
        assert!(insert(&conn, &new("c", &eva, b"cred-a")).is_err());

        let listed = list(&conn, &max).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].aaguid, [7; 16]);
        assert!(listed[0].backup_eligible);
        assert_eq!(
            credentials(&conn, &max).unwrap(),
            vec![(b"cred-a".to_vec(), r#"["internal"]"#.to_owned())]
        );
        let found = by_credential_id(&conn, b"cred-b").unwrap().unwrap();
        assert_eq!(
            (found.id.as_str(), found.user_id.as_str()),
            ("b", eva.as_str())
        );
        assert_eq!(found.sign_count, 5);
        assert!(by_credential_id(&conn, b"nope").unwrap().is_none());

        assert!(name(&conn, &eva, "a").unwrap().is_none());
        assert_eq!(delete(&conn, &eva, "a").unwrap(), None);
        assert_eq!(delete(&conn, &max, "a").unwrap().as_deref(), Some("Phone"));
        assert_eq!(count(&conn, &max).unwrap(), 0);
        assert_eq!(count(&conn, &eva).unwrap(), 1);
    }

    #[test]
    fn the_counter_is_set_once() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        insert(&conn, &new("a", &max, b"cred-a")).unwrap();
        assert!(record_use(&conn, "a", 5, 6).unwrap());
        // A concurrent sign-in that checked against 5 as well.
        assert!(!record_use(&conn, "a", 5, 7).unwrap());
        let found = by_credential_id(&conn, b"cred-a").unwrap().unwrap();
        assert_eq!(found.sign_count, 6);
        assert!(list(&conn, &max).unwrap()[0].last_used_at.is_some());
        // The maximum of the counter fits.
        assert!(record_use(&conn, "a", 6, u32::MAX).unwrap());
    }

    #[test]
    fn deleting_users_and_resets_remove_passkeys() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        let eva = add(&conn, "eva@example.com", Role::User);
        insert(&conn, &new("a", &max, b"1")).unwrap();
        insert(&conn, &new("b", &max, b"2")).unwrap();
        insert(&conn, &new("c", &eva, b"3")).unwrap();
        assert_eq!(delete_all(&conn, &max).unwrap(), 2);
        assert_eq!(count(&conn, &eva).unwrap(), 1, "others stay");
        conn.execute("DELETE FROM users WHERE id = ?1", [&eva])
            .unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM passkeys", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }
}
