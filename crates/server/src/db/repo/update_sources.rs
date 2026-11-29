//! Table `update_sources`: what the last check of each source of releases
//! found (`updates`).

use std::collections::HashMap;

use rusqlite::Connection;

/// A source with the result of its last check.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Row {
    pub latest: Option<String>,
    pub notes_url: Option<String>,
    pub checked_at: Option<String>,
    /// Why the last check failed; `None` after a successful one.
    pub reason: Option<String>,
    pub notified_version: Option<String>,
}

/// Every source by its key.
pub fn all(conn: &Connection) -> rusqlite::Result<HashMap<String, Row>> {
    let mut statement = conn.prepare(
        "SELECT source, latest, notes_url, checked_at, reason, notified_version \
         FROM update_sources",
    )?;
    statement
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                Row {
                    latest: row.get(1)?,
                    notes_url: row.get(2)?,
                    checked_at: row.get(3)?,
                    reason: row.get(4)?,
                    notified_version: row.get(5)?,
                },
            ))
        })?
        .collect()
}

/// A successful check: the newest version (`None`: no release yet) and its
/// notes.
pub fn succeeded(
    conn: &Connection,
    source: &str,
    latest: Option<&str>,
    notes_url: Option<&str>,
    at: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO update_sources (source, latest, notes_url, checked_at, reason) \
         VALUES (?1, ?2, ?3, ?4, NULL) \
         ON CONFLICT (source) DO UPDATE SET latest = excluded.latest, \
         notes_url = excluded.notes_url, checked_at = excluded.checked_at, reason = NULL",
        (source, latest, notes_url, at),
    )?;
    Ok(())
}

/// A failed check: the version found before stays.
pub fn failed(conn: &Connection, source: &str, reason: &str, at: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO update_sources (source, checked_at, reason) VALUES (?1, ?2, ?3) \
         ON CONFLICT (source) DO UPDATE SET checked_at = excluded.checked_at, \
         reason = excluded.reason",
        (source, at, reason),
    )?;
    Ok(())
}

/// The audit log has reported `version` of this source.
pub fn set_notified(conn: &Connection, source: &str, version: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE update_sources SET notified_version = ?2 WHERE source = ?1",
        (source, version),
    )?;
    Ok(())
}

/// Deletes the sources not in `keep`.
pub fn retain(conn: &Connection, keep: &[String]) -> rusqlite::Result<usize> {
    let keep = serde_json::to_string(keep).unwrap_or_else(|_| "[]".to_owned());
    conn.execute(
        "DELETE FROM update_sources WHERE source NOT IN (SELECT value FROM json_each(?1))",
        [keep],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::users::tests::conn;

    #[test]
    fn a_failure_keeps_the_version_found_before() {
        let conn = conn();
        let source = "github:roedylabs/hub";
        succeeded(
            &conn,
            source,
            Some("1.2.0"),
            Some("https://github.com/x"),
            "t1",
        )
        .unwrap();
        set_notified(&conn, source, "1.2.0").unwrap();
        failed(&conn, source, "rate_limited", "t2").unwrap();
        let row = all(&conn).unwrap().remove(source).unwrap();
        assert_eq!(
            row,
            Row {
                latest: Some("1.2.0".into()),
                notes_url: Some("https://github.com/x".into()),
                checked_at: Some("t2".into()),
                reason: Some("rate_limited".into()),
                notified_version: Some("1.2.0".into()),
            }
        );
        succeeded(&conn, source, None, None, "t3").unwrap();
        let row = all(&conn).unwrap().remove(source).unwrap();
        assert_eq!((row.latest, row.reason), (None, None));
        assert_eq!(row.notified_version.as_deref(), Some("1.2.0"));
    }

    #[test]
    fn retain_deletes_the_others() {
        let conn = conn();
        failed(&conn, "url:https://a.example/x", "unreachable", "t").unwrap();
        failed(&conn, "github:a/b", "unreachable", "t").unwrap();
        assert_eq!(retain(&conn, &["github:a/b".into()]).unwrap(), 1);
        assert_eq!(
            all(&conn).unwrap().keys().collect::<Vec<_>>(),
            ["github:a/b"]
        );
        assert_eq!(retain(&conn, &[]).unwrap(), 1);
    }
}
