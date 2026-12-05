//! Table `invitations`: open invitations. Stored are the SHA-256 of the token
//! for lookups and the token encrypted for "Copy link". Revoking and
//! accepting delete the row; an expired one stays until it is revoked or
//! resent.
//!
//! Taken over from Roedy Mail (`crates/server/src/db/repo/invitations.rs`).

use rusqlite::{Connection, OptionalExtension as _};

use crate::db::repo::{totp_devices::step_value, users::Role};

/// Validity from creation or the last send (7 days).
pub const VALID_DAYS: u32 = 7;
/// Purpose for the token's AAD; the row is the invitation's ID.
pub const TOKEN_PURPOSE: &str = "invitations.token";
/// Purpose for the AAD of the key (secret and recovery codes) from the
/// "Multi-factor" step.
pub const TOTP_PURPOSE: &str = "invitations.totp";

const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
/// "Request a new invitation" counts at most this often.
const REQUEST_EVERY: &str = "-24 hours";

/// An open invitation as the user list shows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invitation {
    pub id: String,
    pub email: String,
    /// Name from the form ("Last name, First name"), only for a single address.
    pub name: Option<String>,
    pub role: Role,
    pub invited_by: Option<String>,
    /// Display name of the inviter; `None` if their account is deleted.
    pub inviter: Option<String>,
    pub created_at: String,
    pub expires_at: String,
    /// Last successful send; `None` = "Not sent".
    pub mail_sent_at: Option<String>,
    pub expired: bool,
    /// Last "Request a new invitation" from the invitation page.
    pub requested_at: Option<String>,
}

/// Fields of a new invitation; [`insert`] sets the timestamps.
pub struct NewInvitation<'a> {
    pub id: &'a str,
    pub email: &'a str,
    pub name: Option<&'a str>,
    pub role: Role,
    pub token_hash: &'a [u8; 32],
    /// Token, encrypted with [`TOKEN_PURPOSE`] and `id`.
    pub token_enc: &'a [u8],
    pub invited_by: &'a str,
}

const COLUMNS: &str = "i.id, i.email, i.name, i.role, i.invited_by, u.display_name, \
                       i.created_at, i.expires_at, i.mail_sent_at, \
                       i.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), i.requested_at";
const FROM: &str = "FROM invitations i LEFT JOIN users u ON u.id = i.invited_by";

fn invitation(row: &rusqlite::Row<'_>) -> rusqlite::Result<Invitation> {
    let role: String = row.get(3)?;
    Ok(Invitation {
        id: row.get(0)?,
        email: row.get(1)?,
        name: row.get(2)?,
        role: Role::parse(&role).unwrap_or(Role::User),
        invited_by: row.get(4)?,
        inviter: row.get(5)?,
        created_at: row.get(6)?,
        expires_at: row.get(7)?,
        mail_sent_at: row.get(8)?,
        expired: row.get(9)?,
        requested_at: row.get(10)?,
    })
}

/// Creates an invitation (valid for seven days, not sent yet). If the address
/// is already invited, the call fails on the uniqueness constraint
/// (`rusqlite::ErrorCode::ConstraintViolation`).
pub fn insert(conn: &Connection, new: &NewInvitation<'_>) -> rusqlite::Result<Invitation> {
    conn.execute(
        &format!(
            "INSERT INTO invitations (id, email, name, role, token_hash, token_enc, invited_by, \
                                      expires_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', \
                                                          '+{VALID_DAYS} days'))"
        ),
        (
            new.id,
            new.email.trim(),
            new.name.map(str::trim),
            new.role.as_str(),
            new.token_hash.as_slice(),
            new.token_enc,
            new.invited_by,
        ),
    )?;
    get(conn, new.id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

/// All open invitations, oldest first.
pub fn list(conn: &Connection) -> rusqlite::Result<Vec<Invitation>> {
    conn.prepare(&format!(
        "SELECT {COLUMNS} {FROM} ORDER BY i.created_at, i.rowid"
    ))?
    .query_map([], invitation)?
    .collect()
}

pub fn get(conn: &Connection, id: &str) -> rusqlite::Result<Option<Invitation>> {
    conn.query_row(
        &format!("SELECT {COLUMNS} {FROM} WHERE i.id = ?1"),
        [id],
        invitation,
    )
    .optional()
}

/// The key of the "Multi-factor" step as stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Totp {
    /// Secret and recovery codes, sealed with [`TOTP_PURPOSE`] and the ID.
    pub sealed: Vec<u8>,
    /// Time step of the confirming code; `None` until confirmed.
    pub step: Option<u64>,
    /// The app's name from the confirmation; `None` until confirmed.
    pub name: Option<String>,
}

/// Invitation for the link with the key from the "Multi-factor" step, if one
/// has been created already.
pub struct Found {
    pub invitation: Invitation,
    pub totp: Option<Totp>,
}

pub fn by_token(conn: &Connection, token_hash: &[u8; 32]) -> rusqlite::Result<Option<Found>> {
    conn.query_row(
        &format!(
            "SELECT {COLUMNS}, i.totp_enc, i.totp_step, i.totp_name {FROM} WHERE i.token_hash = ?1"
        ),
        [token_hash.as_slice()],
        |row| {
            let sealed: Option<Vec<u8>> = row.get(11)?;
            Ok(Found {
                invitation: invitation(row)?,
                totp: sealed
                    .map(|sealed| -> rusqlite::Result<Totp> {
                        Ok(Totp {
                            sealed,
                            step: row.get::<_, Option<i64>>(12)?.map(step_of),
                            name: row.get(13)?,
                        })
                    })
                    .transpose()?,
            })
        },
    )
    .optional()
}

/// The encrypted token for "Copy link" and "Resend".
pub fn token_enc(conn: &Connection, id: &str) -> rusqlite::Result<Option<Vec<u8>>> {
    conn.query_row(
        "SELECT token_enc FROM invitations WHERE id = ?1",
        [id],
        |row| row.get(0),
    )
    .optional()
}

/// Expiry when sending now – for the mail before [`mark_sent`] stores it
/// (both name the same date).
pub fn next_expiry(conn: &Connection) -> rusqlite::Result<String> {
    conn.query_row(
        &format!("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+{VALID_DAYS} days')"),
        [],
        |row| row.get(0),
    )
}

/// `?2` becomes the inviter if they are an active administrator; otherwise
/// the previous one stays.
const INVITED_BY: &str = "invited_by = coalesce((SELECT id FROM users WHERE id = ?2 \
                                                 AND role = 'admin' AND status = 'active'), \
                                                invited_by)";

/// Records a successful send: new expiry (the later one, if two sends
/// overlap), and the sender counts as the
/// inviter – only if they are still an active administrator (sending takes
/// time; if they were locked, removed or lost the role meanwhile, the
/// previous one stays). `false` if the invitation is gone by now.
pub fn mark_sent(
    conn: &Connection,
    id: &str,
    by: &str,
    expires_at: &str,
) -> rusqlite::Result<bool> {
    let n = conn.execute(
        &format!(
            "UPDATE invitations SET mail_sent_at = {NOW}, expires_at = max(expires_at, ?3), expiry_noticed_at = NULL, {INVITED_BY} \
             WHERE id = ?1"
        ),
        (id, by, expires_at),
    )?;
    Ok(n == 1)
}

/// Invitations that expired since the last look, marked as noticed: their
/// addresses, for the administrators' "Invitation expired".
pub fn newly_expired(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut statement = conn.prepare_cached(&format!(
        "UPDATE invitations SET expiry_noticed_at = {NOW} \
         WHERE expires_at <= {NOW} AND expiry_noticed_at IS NULL RETURNING email"
    ))?;
    let rows = statement.query_map([], |row| row.get(0))?;
    rows.collect()
}

/// "Extend": valid until `expires_at` again, without a mail; `by` becomes
/// the inviter like with [`mark_sent`]. `false` if the invitation is gone.
pub fn renew(conn: &Connection, id: &str, by: &str, expires_at: &str) -> rusqlite::Result<bool> {
    let n = conn.execute(
        &format!("UPDATE invitations SET expires_at = ?3, expiry_noticed_at = NULL, {INVITED_BY} WHERE id = ?1"),
        (id, by, expires_at),
    )?;
    Ok(n == 1)
}

/// New role; `false` if the invitation is gone.
pub fn set_role(conn: &Connection, id: &str, role: Role) -> rusqlite::Result<bool> {
    let n = conn.execute(
        "UPDATE invitations SET role = ?2 WHERE id = ?1",
        (id, role.as_str()),
    )?;
    Ok(n == 1)
}

/// "Request a new invitation": records the request; `false` if the last one
/// is less than 24 hours old (then nothing is recorded again).
pub fn request(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    let n = conn.execute(
        &format!(
            "UPDATE invitations SET requested_at = {NOW} \
             WHERE id = ?1 AND (requested_at IS NULL \
                                OR requested_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?2))"
        ),
        (id, REQUEST_EVERY),
    )?;
    Ok(n == 1)
}

/// Revokes the invitation, or deletes it after acceptance.
pub fn delete(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    Ok(conn.execute("DELETE FROM invitations WHERE id = ?1", [id])? == 1)
}

/// Whether `email` is in an open invitation (ignoring case).
pub fn exists_for(conn: &Connection, email: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM invitations WHERE email = ?1)",
        [email.trim()],
        |row| row.get(0),
    )
}

/// Stores the key of the "Multi-factor" step (replacing an earlier one and
/// its confirmation); only while the invitation is valid.
pub fn set_totp(conn: &Connection, id: &str, sealed: &[u8]) -> rusqlite::Result<bool> {
    let n = conn.execute(
        &format!(
            "UPDATE invitations SET totp_enc = ?2, totp_step = NULL, totp_name = NULL \
             WHERE id = ?1 AND expires_at > {NOW}"
        ),
        (id, sealed),
    )?;
    Ok(n == 1)
}

/// Result of [`confirm_totp`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Confirm {
    Done,
    /// The time step is not newer than the last accepted one (`code_used`).
    Used,
    /// The key has been replaced, or the invitation is gone or expired.
    Gone,
}

/// Confirms the key `sealed` of invitation `id` with a code of time step
/// `step` under the app's `name` (in the caller's transaction). Every time
/// step counts only once; the same confirmation again (same time step and
/// name, its answer got lost) is `Done` without a change. A later
/// confirmation renames the app.
pub fn confirm_totp(
    conn: &Connection,
    id: &str,
    sealed: &[u8],
    step: u64,
    name: &str,
) -> rusqlite::Result<Confirm> {
    type Row = (Option<Vec<u8>>, Option<i64>, Option<String>);
    let now: Option<Row> = conn
        .query_row(
            &format!(
                "SELECT totp_enc, totp_step, totp_name FROM invitations \
                 WHERE id = ?1 AND expires_at > {NOW}"
            ),
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    let Some((Some(current), last, last_name)) = now else {
        return Ok(Confirm::Gone);
    };
    if current != sealed {
        return Ok(Confirm::Gone);
    }
    if last.map(step_of) == Some(step) && last_name.as_deref() == Some(name) {
        return Ok(Confirm::Done);
    }
    if last.map(step_of).is_some_and(|last| step <= last) {
        return Ok(Confirm::Used);
    }
    conn.execute(
        "UPDATE invitations SET totp_step = ?2, totp_name = ?3 WHERE id = ?1",
        (id, step_value(step), name),
    )?;
    Ok(Confirm::Done)
}

/// A stored time step (never negative, see the table's CHECK).
fn step_of(value: i64) -> u64 {
    u64::try_from(value).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::users::{
        Role,
        tests::{add, conn},
    };

    fn new<'a>(id: &'a str, email: &'a str, hash: &'a [u8; 32], by: &'a str) -> NewInvitation<'a> {
        NewInvitation {
            id,
            email,
            name: Some(" Example, Jonas "),
            role: Role::User,
            token_hash: hash,
            token_enc: b"sealed",
            invited_by: by,
        }
    }

    #[test]
    fn stores_open_invitations() {
        let conn = conn();
        let anna = add(&conn, "anna@example.com", Role::Admin);
        let created = insert(&conn, &new("i1", " Jonas@Example.com ", &[1; 32], &anna)).unwrap();
        assert_eq!(created.email, "Jonas@Example.com");
        assert_eq!(created.name.as_deref(), Some("Example, Jonas"));
        assert_eq!(created.inviter.as_deref(), Some("Max Example"));
        assert_eq!(created.mail_sent_at, None);
        assert!(!created.expired);
        assert!(created.expires_at > created.created_at);

        // One invitation per address, ignoring case.
        let err = insert(&conn, &new("i2", "jonas@example.COM", &[2; 32], &anna)).unwrap_err();
        assert_eq!(
            err.sqlite_error_code(),
            Some(rusqlite::ErrorCode::ConstraintViolation)
        );
        assert!(exists_for(&conn, " JONAS@example.com").unwrap());
        assert!(!exists_for(&conn, "eva@example.com").unwrap());

        let found = by_token(&conn, &[1; 32]).unwrap().unwrap();
        assert_eq!(found.invitation, created);
        assert_eq!(found.totp, None);
        assert!(by_token(&conn, &[9; 32]).unwrap().is_none());
        assert_eq!(token_enc(&conn, "i1").unwrap().unwrap(), b"sealed");
        assert_eq!(list(&conn).unwrap(), [created]);
    }

    #[test]
    fn sending_renews_and_names_the_sender() {
        let conn = conn();
        let anna = add(&conn, "anna@example.com", Role::Admin);
        let lukas = add(&conn, "lukas@example.com", Role::Admin);
        insert(&conn, &new("i1", "jonas@example.com", &[1; 32], &anna)).unwrap();
        conn.execute(
            "UPDATE invitations SET expires_at = '2000-01-01T00:00:00.000Z'",
            [],
        )
        .unwrap();
        assert!(get(&conn, "i1").unwrap().unwrap().expired);
        // Expired: no "Multi-factor" step any more.
        assert!(!set_totp(&conn, "i1", b"x").unwrap());

        let until = next_expiry(&conn).unwrap();
        // Someone who is no longer an active administrator does not become the inviter.
        let eva = add(&conn, "eva@example.com", Role::User);
        assert!(mark_sent(&conn, "i1", &eva, &until).unwrap());
        assert_eq!(
            get(&conn, "i1").unwrap().unwrap().invited_by.as_deref(),
            Some(anna.as_str())
        );
        assert!(mark_sent(&conn, "i1", "deleted", &until).unwrap());
        assert!(mark_sent(&conn, "i1", &lukas, &until).unwrap());
        let sent = get(&conn, "i1").unwrap().unwrap();
        assert!(!sent.expired);
        assert_eq!(sent.expires_at, until);
        // An overlapping send with an earlier expiry keeps the later one.
        assert!(mark_sent(&conn, "i1", &lukas, "2001-01-01T00:00:00.000Z").unwrap());
        assert_eq!(get(&conn, "i1").unwrap().unwrap().expires_at, until);
        assert!(sent.mail_sent_at.is_some());
        assert_eq!(sent.invited_by.as_deref(), Some(lukas.as_str()));
        assert!(set_totp(&conn, "i1", b"secret").unwrap());
        let found = by_token(&conn, &[1; 32]).unwrap().unwrap();
        assert_eq!(
            found.totp,
            Some(Totp {
                sealed: b"secret".to_vec(),
                step: None,
                name: None
            })
        );

        // Deleted inviter: no name.
        conn.execute("DELETE FROM users WHERE id = ?1", [&lukas])
            .unwrap();
        let orphan = get(&conn, "i1").unwrap().unwrap();
        assert_eq!((orphan.invited_by, orphan.inviter), (None, None));

        assert!(delete(&conn, "i1").unwrap());
        assert!(!delete(&conn, "i1").unwrap());
        assert!(!mark_sent(&conn, "i1", &anna, &until).unwrap());
    }

    #[test]
    fn role_renew_and_request() {
        let conn = conn();
        let anna = add(&conn, "anna@example.com", Role::Admin);
        let lukas = add(&conn, "lukas@example.com", Role::Admin);
        insert(&conn, &new("i1", "jonas@example.com", &[1; 32], &anna)).unwrap();
        assert!(set_role(&conn, "i1", Role::Admin).unwrap());
        assert_eq!(get(&conn, "i1").unwrap().unwrap().role, Role::Admin);
        assert!(!set_role(&conn, "missing", Role::Admin).unwrap());

        conn.execute(
            "UPDATE invitations SET expires_at = '2000-01-01T00:00:00.000Z'",
            [],
        )
        .unwrap();
        // At most once per 24 hours.
        assert!(request(&conn, "i1").unwrap());
        assert!(!request(&conn, "i1").unwrap());
        let requested = get(&conn, "i1").unwrap().unwrap();
        assert!(requested.requested_at.is_some());
        conn.execute(
            "UPDATE invitations SET requested_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-25 hours')",
            [],
        )
        .unwrap();
        assert!(request(&conn, "i1").unwrap());

        let until = next_expiry(&conn).unwrap();
        assert!(renew(&conn, "i1", &lukas, &until).unwrap());
        let renewed = get(&conn, "i1").unwrap().unwrap();
        assert!(!renewed.expired);
        assert_eq!(renewed.expires_at, until);
        assert_eq!(renewed.invited_by.as_deref(), Some(lukas.as_str()));
        assert_eq!(renewed.mail_sent_at, None, "no mail");
        assert!(!renew(&conn, "missing", &lukas, &until).unwrap());
    }

    #[test]
    fn a_key_is_confirmed_once_per_time_step() {
        let conn = conn();
        let anna = add(&conn, "anna@example.com", Role::Admin);
        insert(&conn, &new("i1", "jonas@example.com", &[1; 32], &anna)).unwrap();
        let totp = || by_token(&conn, &[1; 32]).unwrap().unwrap().totp;
        // No key yet.
        assert_eq!(
            confirm_totp(&conn, "i1", b"k1", 100, "iPhone").unwrap(),
            Confirm::Gone
        );
        assert!(set_totp(&conn, "i1", b"k1").unwrap());
        assert_eq!(
            confirm_totp(&conn, "i1", b"k1", 100, "iPhone").unwrap(),
            Confirm::Done
        );
        assert_eq!(
            totp(),
            Some(Totp {
                sealed: b"k1".to_vec(),
                step: Some(100),
                name: Some("iPhone".to_owned())
            })
        );
        for step in [100, 99] {
            assert_eq!(
                confirm_totp(&conn, "i1", b"k1", step, "Pixel").unwrap(),
                Confirm::Used
            );
        }
        // The same confirmation again (its answer got lost): no change.
        assert_eq!(
            confirm_totp(&conn, "i1", b"k1", 100, "iPhone").unwrap(),
            Confirm::Done
        );
        assert_eq!(totp().unwrap().step, Some(100));
        // A later code renames the app.
        assert_eq!(
            confirm_totp(&conn, "i1", b"k1", 101, "Pixel").unwrap(),
            Confirm::Done
        );
        assert_eq!(totp().unwrap().name.as_deref(), Some("Pixel"));
        // A new key drops the confirmation; the old key no longer confirms.
        assert!(set_totp(&conn, "i1", b"k2").unwrap());
        assert_eq!(
            totp(),
            Some(Totp {
                sealed: b"k2".to_vec(),
                step: None,
                name: None
            })
        );
        assert_eq!(
            confirm_totp(&conn, "i1", b"k1", 102, "Pixel").unwrap(),
            Confirm::Gone
        );
        // Expired meanwhile: nothing to confirm.
        conn.execute(
            "UPDATE invitations SET expires_at = '2000-01-01T00:00:00.000Z'",
            [],
        )
        .unwrap();
        assert_eq!(
            confirm_totp(&conn, "i1", b"k2", 102, "Pixel").unwrap(),
            Confirm::Gone
        );
    }
}
