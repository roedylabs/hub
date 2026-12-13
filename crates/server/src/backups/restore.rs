//! Restore: the hub keeps running, in maintenance mode. The backup is
//! unpacked into a working copy, checked, migrated to the schema of this
//! program version and prepared for operation ([`finish`]); only then does
//! the online backup API copy it into the live database in one step. Until
//! then nothing changes, afterwards everything is done: the shared
//! connection has nothing else to do meanwhile, and SQLite writes the pages
//! in one transaction.
//!
//! Only a backup of this instance gets that far: [`archive::read`] checks
//! the MAC over manifest and database.
//!
//! What a restore resets is the data people and administrators made: users,
//! their settings and factors, access, invitations, apps and their order,
//! organization, branding, banner and notifications. Access tokens stay only
//! if they still exist, as they are now: a revoked one must not work again.
//! What keeps the installation running is taken from the live state instead
//! ([`finish`]): the audit log (the history, including the restore itself),
//! the signing keys (the apps hold them), TLS account and certificate, the
//! pairing of apps that exist in both (the running app has the newer secret),
//! maintenance mode and the backup schedule. Deletions stay final (contract
//! § 10.3): a user deleted since the backup is deleted again, and a user
//! created since then counts as deleted. The copies of the accounts' data
//! (`data_export`) are not in the backup: the live ones stay for accounts
//! active in the backup ([`keep_exports`]); the job deletes the other files.
//!
//! Every paired app's event stream continues after a gap: `seq` jumps one
//! past the highest number given out (live or in the backup) and the first
//! event after it is `hub.restored`. An app sees the gap, catches up, gets
//! `410 events_expired` and reconciles with the restored state (contract
//! § 10.3) – its position is never ahead of the hub's numbering.
//!
//! Taken over from Roedy Mail (`crates/server/src/backups/restore.rs`) with
//! the hub's tables, the parts taken from the live state and the events.

use std::{
    collections::{HashMap, HashSet},
    error::Error,
    fmt,
    path::Path,
};

use anyhow::Context as _;
use rusqlite::{Connection, OptionalExtension as _, ToSql, params_from_iter, types::Value};
use serde_json::json;

use super::{ATTEMPTED_AT, Backup, KEY, Workspace, archive};
use crate::{
    api::{ApiError, invites::admin_holds},
    app::AppState,
    auth::AuthUser,
    crypto::SecretKey,
    db::{
        self, migrations,
        repo::{
            audit_log::{self, Entry},
            events::{self, Kind, Reason},
            users,
        },
    },
    maintenance,
};

/// Why a backup does not fit this instance, or the restore no longer applies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    /// Not a readable archive, a damaged database or too large to unpack.
    Invalid,
    /// Created with a newer program version.
    Newer,
    /// Without an authenticity value that fits: where its database comes
    /// from cannot be checked, or it was changed since it was created.
    Unverified,
    /// Created with a different instance key: secrets such as authenticator
    /// apps and the system mail's app password would not be readable.
    OtherKey,
    /// The administrator's session ended during preparation.
    Unauthorized,
    /// The administrator was demoted during preparation.
    Forbidden,
    /// Maintenance mode was turned off during preparation, even if on again
    /// since: people could have changed data that the copy would silently
    /// discard.
    Maintenance,
}

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Invalid => "backup not readable",
            Self::Newer => "backup from a newer program version",
            Self::Unverified => "backup not authentic",
            Self::OtherKey => "backup with a different instance key",
            Self::Unauthorized => "session ended",
            Self::Forbidden => "no longer an administrator",
            Self::Maintenance => "maintenance mode off",
        })
    }
}

impl Error for Refused {}

/// What the restore ended in the live state, for the in-memory state after
/// the copy.
struct Ended {
    /// Every session and access token of the live state: all sessions but
    /// the administrator's are gone, and the streams of the tokens close
    /// (those that stay open them again).
    sessions: Vec<String>,
    /// Every app of the live state: their streams close.
    apps: Vec<String>,
}

/// Resets the hub's data to the state of `backup`. The session of `admin`
/// stays if its user is active there; all others end. `entry` is the audit
/// log entry. `since` is when maintenance mode went on, as the request saw
/// it; it must still be the same at the copy. The caller holds the lock from
/// [`super::Backups::try_begin`].
pub async fn restore(
    state: &AppState,
    backup: &Backup,
    admin: AuthUser,
    entry: Entry,
    since: String,
) -> anyhow::Result<()> {
    let backups = state.backups.clone();
    let path = backups.path(backup);
    let secrets = state.secrets.clone();
    let (work, mut copy) = db::blocking(move || {
        let work = Workspace::new(&backups)?;
        let copy = prepare(work.path(), &path, &secrets)?;
        Ok((work, copy))
    })
    .await?;
    let worker = state.clone();
    let result = db::call(&state.db, move |live| {
        // Unpacking, checks and migrations lie between request and copy;
        // whoever loses their session or role in that time no longer resets
        // anything.
        match admin_holds(live, &admin)? {
            Ok(()) => {}
            Err(ApiError::Forbidden) => return Err(Refused::Forbidden.into()),
            Err(_) => return Err(Refused::Unauthorized.into()),
        }
        // Likewise maintenance mode, without a break since the request:
        // switching it runs on this thread too, so it stays on until the copy
        // is done.
        let mode = worker.instance.maintenance();
        anyhow::ensure!(
            mode.on && mode.since.as_deref() == Some(since.as_str()),
            Refused::Maintenance
        );
        let ended = Ended {
            sessions: ids(
                live,
                "SELECT id FROM sessions UNION ALL SELECT id FROM access_tokens",
            )?,
            apps: ids(live, "SELECT id FROM apps")?,
        };
        finish(&mut copy, live, &admin.session_id, entry)?;
        db::copy(&copy, live)?;
        drop(copy);
        // On the database thread, so that no request reads the new state
        // together with the old one in memory. Signing keys and TLS are the
        // live ones ([`finish`]), maintenance mode stays as it was.
        worker.instance.load(live)?;
        worker.apps.reload(live)?;
        // The data is replaced; a large `-wal` does not change that.
        if let Err(error) = db::checkpoint(live) {
            tracing::warn!("no checkpoint after restore: {error:#}");
        }
        Ok(ended)
    })
    .await;
    db::blocking(move || {
        drop(work);
        Ok(())
    })
    .await?;
    let ended = result?;
    // Sessions, identities and streams in memory follow the database: the
    // administrator's own streams reconnect and read the restored state.
    for sid in &ended.sessions {
        state.end_session(sid);
    }
    for app in &ended.apps {
        state.gateway.streams.end_app(app);
    }
    state.events.wake();
    // Files of copies the restored data no longer has go.
    crate::data_export::wake();
    Ok(())
}

fn ids(conn: &Connection, sql: &str) -> rusqlite::Result<Vec<String>> {
    conn.prepare(sql)?
        .query_map([], |row| row.get(0))?
        .collect()
}

/// Unpacks and checks the backup and migrates the working copy to the schema
/// of this program version.
fn prepare(work: &Path, archive: &Path, secrets: &SecretKey) -> anyhow::Result<Connection> {
    let database = db::db_path(work);
    archive::read(archive, &database, secrets)?;
    let mut copy = open_checked(&database)?;
    migrations::run(&mut copy).context("working copy of the backup not prepared")?;
    Ok(copy)
}

/// Opens the working copy and checks it before the migrations, so that a
/// newer or damaged database is recognized as such.
fn open_checked(database: &Path) -> anyhow::Result<Connection> {
    let checked = (|| {
        let conn = db::open_copy(database)?;
        let check: String = conn.query_row("PRAGMA integrity_check(1)", [], |row| row.get(0))?;
        let schema = migrations::current_version(&conn)?;
        anyhow::Ok((conn, check, schema))
    })();
    let (conn, check, schema) = checked.map_err(|error| {
        tracing::warn!("backup database not readable: {error:#}");
        Refused::Invalid
    })?;
    anyhow::ensure!(check == "ok" && schema >= 1, Refused::Invalid);
    anyhow::ensure!(schema <= migrations::latest_version(), Refused::Newer);
    Ok(conn)
}

/// Settings that belong to the running installation, not to its data.
const LIVE_SETTINGS: [&str; 3] = [maintenance::KEY, KEY, ATTEMPTED_AT];

/// Tables taken from the live state as a whole: the history, the keys the
/// apps and browsers hold right now, and the numbering of removed apps
/// (only ever grows).
const LIVE_TABLES: [&str; 5] = [
    "audit_log",
    "signing_keys",
    "acme_accounts",
    "tls_certificates",
    "removed_app_seqs",
];

/// Prepares the working copy (see the module): sessions, access tokens,
/// links from mails, invitations, settings and tables of the live state,
/// deletions, the pairing of the apps and the event streams; then the audit
/// entry `entry`. If the backup does not know the acting person, the audit
/// log keeps their name.
fn finish(
    copy: &mut Connection,
    live: &Connection,
    keep_session: &str,
    mut entry: Entry,
) -> anyhow::Result<()> {
    let tx = copy.transaction()?;
    // The references are checked at the commit, after every table is in.
    tx.pragma_update(None, "defer_foreign_keys", true)?;
    let live_sessions: Vec<(String, String)> = live
        .prepare("SELECT id, user_id FROM sessions")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    // All sessions end, otherwise those ended since the backup would be
    // valid again; only the administrator's stays, if their account is
    // active in the backup.
    tx.execute("DELETE FROM sessions", [])?;
    let kept_user: Option<String> = live
        .query_row(
            "SELECT user_id FROM sessions WHERE id = ?1",
            [keep_session],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(user) = kept_user
        && users::credentials_by_id(&tx, &user)?.is_some_and(|c| c.active)
    {
        copy_rows(live, &tx, "sessions", "id = ?1", &[&keep_session])?;
    }
    keep_tokens(&tx, live)?;
    // Links from mails all end; invitations only stay if they still exist,
    // with their current role and expiry – otherwise revoked or accepted
    // ones would be valid again. Likewise pairing codes.
    tx.execute("DELETE FROM password_resets", [])?;
    tx.execute("DELETE FROM email_changes", [])?;
    keep_invitations(&tx, live)?;
    let codes: HashSet<Vec<u8>> = live
        .prepare("SELECT code_hash FROM pairing_codes")?
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for code in tx
        .prepare("SELECT code_hash FROM pairing_codes")?
        .query_map([], |row| row.get::<_, Vec<u8>>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?
    {
        if !codes.contains(&code) {
            tx.execute("DELETE FROM pairing_codes WHERE code_hash = ?1", [code])?;
        }
    }
    for key in LIVE_SETTINGS {
        tx.execute("DELETE FROM app_settings WHERE key = ?1", [key])?;
        copy_rows(live, &tx, "app_settings", "key = ?1", &[&key])?;
    }
    for table in LIVE_TABLES {
        tx.execute(&format!("DELETE FROM {table}"), [])?;
        copy_rows(live, &tx, table, "1", &[])?;
    }
    keep_deletions(&tx, live)?;
    keep_exports(&tx, live)?;
    keep_pairing(&tx, live)?;
    restart_events(&tx, live)?;
    revoke_ended(&tx, live, &live_sessions)?;
    // Entries of people the backup does not know keep the name, but lose
    // the reference, as after deleting a user.
    tx.execute(
        "UPDATE audit_log SET actor_id = NULL WHERE actor_id NOT IN (SELECT id FROM users)",
        [],
    )?;
    if let Some(actor) = &entry.actor_id
        && users::credentials_by_id(&tx, actor)?.is_none()
    {
        entry.actor_id = None;
    }
    audit_log::insert(&tx, &entry)?;
    tx.commit()?;
    Ok(())
}

/// Copies the rows of `table` that match `filter` from `from` to `to`, with
/// all columns: both have the same schema after the migrations.
fn copy_rows(
    from: &Connection,
    to: &Connection,
    table: &str,
    filter: &str,
    params: &[&dyn ToSql],
) -> rusqlite::Result<usize> {
    let mut select = from.prepare(&format!("SELECT * FROM {table} WHERE {filter}"))?;
    let columns: Vec<String> = select
        .column_names()
        .map(|name| format!("\"{}\"", name.replace('"', "\"\"")))
        .collect();
    let marks: Vec<String> = (1..=columns.len()).map(|i| format!("?{i}")).collect();
    let mut insert = to.prepare(&format!(
        "INSERT INTO {table} ({}) VALUES ({})",
        columns.join(", "),
        marks.join(", ")
    ))?;
    let mut rows = select.query(params)?;
    let mut copied = 0;
    while let Some(row) = rows.next()? {
        let values = (0..columns.len())
            .map(|i| row.get::<_, Value>(i))
            .collect::<rusqlite::Result<Vec<_>>>()?;
        copied += insert.execute(params_from_iter(values))?;
    }
    Ok(copied)
}

/// Access tokens stay only if they exist in the live state, as they are
/// there (expiry, last use): one revoked or ended since the backup would
/// otherwise work again, and one created since is not in the backup. Tokens
/// of an account the backup has locked end, as with locking.
fn keep_tokens(copy: &Connection, live: &Connection) -> rusqlite::Result<()> {
    let known: HashSet<String> = ids(copy, "SELECT id FROM access_tokens")?
        .into_iter()
        .collect();
    copy.execute("DELETE FROM access_tokens", [])?;
    for id in ids(live, "SELECT id FROM access_tokens")? {
        if known.contains(&id) {
            copy_rows(live, copy, "access_tokens", "id = ?1", &[&id])?;
        }
    }
    copy.execute(
        "DELETE FROM access_tokens \
         WHERE user_id NOT IN (SELECT id FROM users WHERE status = 'active')",
        [],
    )?;
    Ok(())
}

/// The copies of the accounts' data are files outside the backup: the live
/// copies stay, as they are, for the accounts active in the backup (after
/// [`keep_deletions`]); the backup's own rows go, their files may be long
/// gone and an old request is no longer wanted. The job `data_export`
/// deletes the files of the rest.
fn keep_exports(copy: &Connection, live: &Connection) -> rusqlite::Result<()> {
    copy.execute("DELETE FROM data_exports", [])?;
    let active: HashSet<String> = ids(copy, "SELECT id FROM users WHERE status = 'active'")?
        .into_iter()
        .collect();
    for user in ids(live, "SELECT user_id FROM data_exports")? {
        if active.contains(&user) {
            copy_rows(live, copy, "data_exports", "user_id = ?1", &[&user])?;
        }
    }
    Ok(())
}

/// Invitations stay only if they exist in the live state, with its role and
/// expiry.
fn keep_invitations(copy: &Connection, live: &Connection) -> rusqlite::Result<()> {
    let current: HashMap<String, (String, String)> = live
        .prepare("SELECT id, role, expires_at FROM invitations")?
        .query_map([], |row| Ok((row.get(0)?, (row.get(1)?, row.get(2)?))))?
        .collect::<rusqlite::Result<_>>()?;
    for id in ids(copy, "SELECT id FROM invitations")? {
        match current.get(&id) {
            Some((role, expires_at)) => copy.execute(
                "UPDATE invitations SET role = ?2, expires_at = ?3 WHERE id = ?1",
                (&id, role, expires_at),
            )?,
            None => copy.execute("DELETE FROM invitations WHERE id = ?1", [&id])?,
        };
    }
    Ok(())
}

/// Deletion is final (contract § 10.3): the deleted users of the live state
/// stay deleted, and users created since the backup count as deleted – the
/// apps may hold data for them, and `GET /internal/v1/users/<sub>` answers
/// `410 user_deleted` for them.
fn keep_deletions(copy: &Connection, live: &Connection) -> rusqlite::Result<()> {
    let mut deleted: Vec<(String, Option<String>)> = live
        .prepare("SELECT sub, deleted_at FROM deleted_users")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let known: HashSet<String> = ids(copy, "SELECT id FROM users")?.into_iter().collect();
    for user in ids(live, "SELECT id FROM users")? {
        if !known.contains(&user) {
            deleted.push((user, None));
        }
    }
    for (sub, at) in deleted {
        copy.execute("DELETE FROM users WHERE id = ?1", [&sub])?;
        copy.execute(
            "INSERT OR IGNORE INTO deleted_users (sub, deleted_at) \
             VALUES (?1, coalesce(?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))",
            (&sub, at),
        )?;
    }
    Ok(())
}

/// Columns of an app's pairing: the running app holds the secret of the
/// live state and sent its manifest there.
const PAIRING: &str = "state, manifest_json, manifest_id, version, secret_hash, paired_at";

/// Apps in both states keep the pairing of the live state. An app paired
/// only since the backup is gone and pairs again.
fn keep_pairing(copy: &Connection, live: &Connection) -> rusqlite::Result<()> {
    let known: HashSet<String> = ids(copy, "SELECT id FROM apps")?.into_iter().collect();
    let mut select = live.prepare(&format!("SELECT id, {PAIRING} FROM apps"))?;
    let mut rows = select.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if !known.contains(&id) {
            continue;
        }
        let values = (0..7)
            .map(|i| row.get::<_, Value>(i))
            .collect::<rusqlite::Result<Vec<_>>>()?;
        copy.execute(
            "UPDATE apps SET state = ?2, manifest_json = ?3, manifest_id = ?4, version = ?5, \
                    secret_hash = ?6, paired_at = ?7 \
             WHERE id = ?1",
            params_from_iter(values),
        )?;
    }
    Ok(())
}

/// Every paired app's stream continues after a gap, with `hub.restored`
/// (see the module), above the highest `seq` given out: live, in the
/// backup, or before the app was removed since. The backup's events were
/// numbered again in the live state since; none of them is delivered.
fn restart_events(copy: &Connection, live: &Connection) -> rusqlite::Result<()> {
    let last = |conn: &Connection| -> rusqlite::Result<HashMap<String, i64>> {
        conn.prepare(
            "SELECT app_id, max(last_seq) FROM \
             (SELECT app_id, last_seq FROM event_delivery \
              UNION ALL SELECT app_id, last_seq FROM removed_app_seqs) \
             GROUP BY app_id",
        )?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
    };
    let (in_live, in_copy) = (last(live)?, last(copy)?);
    // Apps the backup does not have leave with the restore like a removal:
    // their numbering stays for a later restore of a backup that has them.
    let known: HashSet<String> = ids(copy, "SELECT id FROM apps")?.into_iter().collect();
    for (app, seq) in &in_live {
        if !known.contains(app) && *seq > 0 {
            copy.execute(
                "INSERT INTO removed_app_seqs (app_id, last_seq) VALUES (?1, ?2) \
                 ON CONFLICT (app_id) DO UPDATE SET last_seq = max(last_seq, excluded.last_seq)",
                (app, seq),
            )?;
        }
    }
    copy.execute("DELETE FROM events", [])?;
    copy.execute("DELETE FROM event_delivery", [])?;
    let paired: HashSet<String> = events::paired_apps(copy)?.into_iter().collect();
    for app in &known {
        let highest = in_live
            .get(app)
            .copied()
            .unwrap_or(0)
            .max(in_copy.get(app).copied().unwrap_or(0));
        // A pending app gets nothing, but once it pairs (again) its numbers
        // continue above the old ones as well.
        if highest == 0 && !paired.contains(app) {
            continue;
        }
        // `seq` one past the highest stays empty: the gap.
        copy.execute(
            "INSERT INTO event_delivery (app_id, last_seq, delivered_seq) VALUES (?1, ?2, ?2)",
            (app, highest + 1),
        )?;
        if paired.contains(app) {
            events::append(copy, app, Kind::HubRestored, &json!({}))?;
        }
    }
    Ok(())
}

/// `session.revoked` after `hub.restored` for every session the restore
/// ended whose user is still there: an app's reconciliation lists no
/// sessions, and a request with an identity from before the restore must
/// not set up state for a session it did not learn had ended (contract
/// § 10.2, requests racing with events). Likewise the live state's
/// `session.revoked` an app has not acknowledged yet, which the restore
/// would otherwise drop. Deleted users get nothing more.
fn revoke_ended(
    copy: &Connection,
    live: &Connection,
    live_sessions: &[(String, String)],
) -> rusqlite::Result<()> {
    let users: HashSet<String> = ids(copy, "SELECT id FROM users")?.into_iter().collect();
    let kept: HashSet<String> = ids(copy, "SELECT id FROM sessions")?.into_iter().collect();
    let ended: HashSet<&str> = live_sessions
        .iter()
        .filter(|(sid, sub)| users.contains(sub) && !kept.contains(sid))
        .map(|(sid, _)| sid.as_str())
        .collect();
    for (sid, sub) in live_sessions {
        if ended.contains(sid.as_str()) {
            events::session_revoked(copy, sub, sid, Reason::Revoked)?;
        }
    }
    // Per app, after the events above, in their original order.
    let pending: Vec<(String, String)> = live
        .prepare(
            "SELECT e.app_id, e.data FROM events e \
             JOIN event_delivery d ON d.app_id = e.app_id \
             WHERE e.type = ?1 AND e.seq > d.delivered_seq ORDER BY e.app_id, e.seq",
        )?
        .query_map([Kind::SessionRevoked.as_str()], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?
        .collect::<rusqlite::Result<_>>()?;
    let paired: HashSet<String> = events::paired_apps(copy)?.into_iter().collect();
    for (app, data) in pending {
        let Ok(data) = serde_json::from_str::<serde_json::Value>(&data) else {
            continue;
        };
        let (sub, sid) = (data["sub"].as_str(), data["sid"].as_str());
        let fits = sub.is_some_and(|sub| users.contains(sub))
            && sid.is_some_and(|sid| !ended.contains(sid) && !kept.contains(sid));
        if paired.contains(&app) && fits {
            events::append(copy, &app, Kind::SessionRevoked, &data)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::{
        access_tokens, data_exports,
        events::{Page, page, tests::paired},
        users::{
            Role,
            tests::{add, conn},
        },
    };

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |row| row.get(0)).unwrap()
    }

    #[test]
    fn copies_rows_with_every_column() {
        let (from, to) = (conn(), conn());
        from.execute(
            "INSERT INTO app_settings (key, json) VALUES ('a', '1'), ('b', '2')",
            [],
        )
        .unwrap();
        let copied = copy_rows(&from, &to, "app_settings", "key = ?1", &[&"b"]).unwrap();
        assert_eq!(copied, 1);
        let json: String = to
            .query_row("SELECT json FROM app_settings WHERE key = 'b'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(json, "2");
        assert_eq!(
            count(&to, "SELECT count(*) FROM app_settings WHERE key = 'a'"),
            0
        );
    }

    /// A token stays only if it exists in both states, as it is live; the
    /// tokens of an account the backup has locked end.
    #[test]
    fn tokens_stay_only_while_they_exist() {
        let (live, copy) = (conn(), conn());
        let max = add(&live, "max@example.com", Role::User);
        let eva = add(&live, "eva@example.com", Role::User);
        copy_rows(&live, &copy, "users", "1", &[]).unwrap();
        let both = access_tokens::insert(&copy, &max, "Both", &[1; 32]).unwrap();
        // Revoked since the backup: only in the copy.
        access_tokens::insert(&copy, &max, "Revoked", &[2; 32]).unwrap();
        let locked = access_tokens::insert(&copy, &eva, "Locked", &[3; 32]).unwrap();
        for id in [&both, &locked] {
            copy_rows(&copy, &live, "access_tokens", "id = ?1", &[id]).unwrap();
        }
        access_tokens::insert(&live, &max, "New", &[4; 32]).unwrap();
        let used = "2026-12-01T10:00:00.000Z";
        live.execute(
            "UPDATE access_tokens SET last_used_at = ?2 WHERE id = ?1",
            (&both, used),
        )
        .unwrap();
        users::lock(&copy, &eva).unwrap();

        keep_tokens(&copy, &live).unwrap();
        let left: Vec<(String, Option<String>)> = copy
            .prepare("SELECT id, last_used_at FROM access_tokens")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(left, [(both, Some(used.to_owned()))]);
    }

    /// The live copies of the accounts' data stay for accounts active in the
    /// backup; the backup's own rows go.
    #[test]
    fn copies_of_account_data_are_the_live_ones() {
        let (live, copy) = (conn(), conn());
        let max = add(&live, "max@example.com", Role::User);
        let eva = add(&live, "eva@example.com", Role::User);
        let ida = add(&live, "ida@example.com", Role::User);
        copy_rows(&live, &copy, "users", "1", &[]).unwrap();
        // In the backup only: an old request of Ida's.
        data_exports::request(&copy, &ida, data_exports::tests::B).unwrap();
        // Live: Max's ready copy, Eva's request; the backup has Eva locked.
        data_exports::request(&live, &max, data_exports::tests::A).unwrap();
        data_exports::mark_ready(&live, &max, data_exports::tests::A, "max.zip", 7).unwrap();
        data_exports::request(&live, &eva, "00000000000000000000000000000000").unwrap();
        users::lock(&copy, &eva).unwrap();

        keep_exports(&copy, &live).unwrap();
        let left = data_exports::all(&copy).unwrap();
        assert_eq!(
            left,
            HashMap::from([(data_exports::tests::A.to_owned(), true)])
        );
        assert_eq!(
            data_exports::get(&copy, &max).unwrap(),
            data_exports::get(&live, &max).unwrap()
        );
    }

    /// An app in both states with the live secret; its stream jumps past the
    /// live numbering and makes the app reconcile.
    #[test]
    fn apps_keep_their_pairing_and_continue_after_a_gap() {
        let (live, copy) = (conn(), conn());
        let app = paired(&live, "mail", 1);
        copy_rows(&live, &copy, "apps", "id = ?1", &[&app]).unwrap();
        events::user_locked(&copy, "u1").unwrap();
        for _ in 0..3 {
            events::user_locked(&live, "u1").unwrap();
        }
        live.execute(
            "UPDATE apps SET secret_hash = zeroblob(32) WHERE id = ?1",
            [&app],
        )
        .unwrap();

        keep_pairing(&copy, &live).unwrap();
        restart_events(&copy, &live).unwrap();

        let secret: Vec<u8> = copy
            .query_row("SELECT secret_hash FROM apps WHERE id = ?1", [&app], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(secret, vec![0; 32]);
        let state = events::state(&copy, &app).unwrap().unwrap();
        assert_eq!((state.last_seq, state.delivered_seq), (5, 4));
        // The app processed 3; its catch-up finds the gap at 4.
        assert_eq!(
            page(&copy, &app, 3, 10).unwrap(),
            Page::Expired { resume_after: 4 }
        );
        match page(&copy, &app, 4, 10).unwrap() {
            Page::Events { events, more } => {
                assert!(!more);
                assert_eq!(events.len(), 1);
                assert_eq!(
                    (events[0].seq, events[0].kind.as_str()),
                    (5, "hub.restored")
                );
            }
            other => panic!("{other:?}"),
        }
    }

    /// An app removed since the backup and back with it continues above the
    /// numbers it had before the removal.
    #[test]
    fn a_removed_app_keeps_its_numbering() {
        let (live, copy) = (conn(), conn());
        let app = paired(&live, "mail", 1);
        copy_rows(&live, &copy, "apps", "id = ?1", &[&app]).unwrap();
        events::user_locked(&copy, "u1").unwrap();
        for _ in 0..3 {
            events::user_locked(&live, "u1").unwrap();
        }
        assert!(crate::db::repo::apps::delete(&live, &app).unwrap());
        assert_eq!(
            ids(&live, "SELECT app_id FROM event_delivery").unwrap(),
            [] as [String; 0]
        );

        restart_events(&copy, &live).unwrap();

        let state = events::state(&copy, &app).unwrap().unwrap();
        assert_eq!((state.last_seq, state.delivered_seq), (5, 4));
    }

    /// An app the backup does not have keeps its numbering for a later
    /// restore of a backup that has it.
    #[test]
    fn an_app_left_out_by_a_restore_keeps_its_numbering() {
        let (live, older, newer) = (conn(), conn(), conn());
        let app = paired(&live, "mail", 1);
        copy_rows(&live, &newer, "apps", "id = ?1", &[&app]).unwrap();
        events::user_locked(&newer, "u1").unwrap();
        for _ in 0..3 {
            events::user_locked(&live, "u1").unwrap();
        }
        // Restoring the older backup, which predates the app.
        restart_events(&older, &live).unwrap();
        // Then the newer one, with the older's state as the live one.
        restart_events(&newer, &older).unwrap();

        let state = events::state(&newer, &app).unwrap().unwrap();
        assert_eq!((state.last_seq, state.delivered_seq), (5, 4));
    }

    /// A `session.revoked` the app has not acknowledged survives the restore,
    /// after `hub.restored`.
    #[test]
    fn pending_session_ends_are_sent_again() {
        let (live, copy) = (conn(), conn());
        let app = paired(&live, "mail", 1);
        let anna = add(&live, "anna@example.com", Role::Admin);
        copy_rows(&live, &copy, "apps", "id = ?1", &[&app]).unwrap();
        copy_rows(&live, &copy, "users", "id = ?1", &[&anna]).unwrap();
        events::session_revoked(&live, &anna, "old-sid", Reason::Logout).unwrap();
        restart_events(&copy, &live).unwrap();

        revoke_ended(&copy, &live, &[]).unwrap();

        // Live: `access.changed` for Anna (1) and the end (2); the gap is 3.
        let stored: Vec<(u64, String)> = match page(&copy, &app, 3, 10).unwrap() {
            Page::Events { events, .. } => events.into_iter().map(|e| (e.seq, e.kind)).collect(),
            other => panic!("{other:?}"),
        };
        assert_eq!(
            stored,
            [
                (4, "hub.restored".to_owned()),
                (5, "session.revoked".to_owned())
            ]
        );
    }

    /// An app that comes back pending pairs above its old numbers, and a
    /// second removal never lowers the number kept for it.
    #[test]
    fn a_pending_app_pairs_above_its_old_numbering() {
        let (live, copy) = (conn(), conn());
        let app = paired(&live, "mail", 1);
        for _ in 0..3 {
            events::user_locked(&live, "u1").unwrap();
        }
        assert!(crate::db::repo::apps::delete(&live, &app).unwrap());
        // The backup has the app before it paired.
        copy_rows(&live, &copy, "removed_app_seqs", "1", &[]).unwrap();
        copy.execute(
            "INSERT INTO apps (id, slug, internal_url, position) VALUES (?1, 'mail', 'http://app.test', 0)",
            [&app],
        )
        .unwrap();

        restart_events(&copy, &live).unwrap();
        assert!(page(&copy, &app, 0, 10).is_ok());
        crate::db::repo::apps::pair(
            &copy,
            &app,
            &crate::db::repo::apps::tests::manifest(),
            &[2; 32],
        )
        .unwrap();
        let seq = events::user_locked(&copy, "u1").unwrap();
        assert_eq!(seq, 1, "one app");
        let state = events::state(&copy, &app).unwrap().unwrap();
        assert_eq!(state.last_seq, 5, "above 3 and the gap at 4");

        // Removed again at 5: the kept number does not drop below it.
        copy.execute("UPDATE removed_app_seqs SET last_seq = 100", [])
            .unwrap();
        assert!(crate::db::repo::apps::delete(&copy, &app).unwrap());
        let kept: i64 = copy
            .query_row(
                "SELECT last_seq FROM removed_app_seqs WHERE app_id = ?1",
                [&app],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kept, 100);
    }

    /// Deleted stays deleted, and whoever the backup does not know counts as
    /// deleted.
    #[test]
    fn deletions_stay_final() {
        let (live, copy) = (conn(), conn());
        let anna = add(&live, "anna@example.com", Role::Admin);
        let later = add(&live, "later@example.com", Role::User);
        copy_rows(&live, &copy, "users", "id = ?1", &[&anna]).unwrap();
        let gone = add(&copy, "gone@example.com", Role::User);
        live.execute("INSERT INTO deleted_users (sub) VALUES (?1)", [&gone])
            .unwrap();

        keep_deletions(&copy, &live).unwrap();

        assert_eq!(ids(&copy, "SELECT id FROM users").unwrap(), [anna]);
        let mut deleted = ids(&copy, "SELECT sub FROM deleted_users").unwrap();
        deleted.sort();
        let mut expected = vec![later, gone];
        expected.sort();
        assert_eq!(deleted, expected);
    }
}
