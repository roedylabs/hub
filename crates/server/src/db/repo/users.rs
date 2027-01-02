//! Table `users`: hub accounts. The ID is the `sub` the apps receive.
//!
//! Taken over from Roedy Mail (`crates/server/src/db/repo/users.rs`):
//! sign-in, the own account, Administration › Users and `reset-admin`.

use anyhow::Context as _;
use rusqlite::{Connection, OptionalExtension as _};

use crate::{
    db::{
        self,
        repo::{app_access, deleted_users, events},
    },
    settings::Language,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Admin,
    User,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Admin => "admin",
            Self::User => "user",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "admin" => Some(Self::Admin),
            "user" => Some(Self::User),
            _ => None,
        }
    }
}

/// Fields of a new user; [`insert`] sets `id`, status and timestamps.
pub struct NewUser<'a> {
    pub email: &'a str,
    pub display_name: &'a str,
    pub role: Role,
    /// PHC string from `auth::password::Hasher::hash`.
    pub password_hash: &'a str,
}

/// The app access a new user gets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NewAccess<'a> {
    /// The default role of the apps whose default is "everyone"
    /// (`app_access::grant_to_new_user`).
    Defaults,
    /// What the invitation with this ID chose, the defaults for the other
    /// apps (`app_access::grant_invited`).
    Invitation(&'a str),
}

/// Creates an active user and returns its ID; the user gets access to the
/// apps whose default is "everyone" (`app_access::grant_to_new_user`, with
/// `access.changed` for those apps). If
/// the email address is taken, the call fails on the uniqueness constraint (`rusqlite::ErrorCode::ConstraintViolation`).
pub fn insert(conn: &Connection, user: &NewUser<'_>) -> anyhow::Result<String> {
    insert_with(conn, user, NewAccess::Defaults)
}

/// Like [`insert`], with the app access of `access`.
pub fn insert_with(
    conn: &Connection,
    user: &NewUser<'_>,
    access: NewAccess<'_>,
) -> anyhow::Result<String> {
    let id = db::new_id()?;
    db::atomic(conn, |conn| {
        conn.execute(
            "INSERT INTO users (id, email, display_name, role, password_hash) \
             VALUES (?1, ?2, ?3, ?4, ?5)",
            (
                &id,
                user.email.trim(),
                user.display_name.trim(),
                user.role.as_str(),
                user.password_hash,
            ),
        )
        .context("user not created")?;
        match access {
            NewAccess::Defaults => {
                app_access::grant_to_new_user(conn, &id).context("app access not granted")?;
            }
            NewAccess::Invitation(invitation) => {
                app_access::grant_invited(conn, &id, invitation)
                    .context("app access not granted")?;
            }
        }
        Ok(id)
    })
}

/// Whether an administrator exists – then setup is complete, regardless of
/// the status (the last administrator cannot be locked).
pub fn admin_exists(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM users WHERE role = 'admin')",
        [],
        |row| row.get(0),
    )
}

/// User with what sign-in and checks need. `Debug` does not show the hash.
#[derive(Clone)]
pub struct Credentials {
    pub user: Profile,
    pub active: bool,
    /// PHC string of Argon2id.
    pub password_hash: String,
    pub password_changed_at: String,
}

impl std::fmt::Debug for Credentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credentials")
            .field("user", &self.user)
            .field("active", &self.active)
            .field("password_hash", &"***")
            .field("password_changed_at", &self.password_changed_at)
            .finish()
    }
}

/// Profile of a user; with a session it becomes `auth::AuthUser`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Profile {
    pub id: String,
    pub email: String,
    pub display_name: String,
    pub role: Role,
}

const CREDENTIALS: &str = "SELECT id, email, display_name, role, status, password_hash, \
                                  password_changed_at FROM users";

/// Profile and status from the first five columns (`id, email,
/// display_name, role, status`).
pub(crate) fn profile(row: &rusqlite::Row<'_>) -> rusqlite::Result<(Profile, bool)> {
    let role: String = row.get(3)?;
    let status: String = row.get(4)?;
    Ok((
        Profile {
            id: row.get(0)?,
            email: row.get(1)?,
            display_name: row.get(2)?,
            role: Role::parse(&role).unwrap_or(Role::User),
        },
        status == "active",
    ))
}

fn credentials(row: &rusqlite::Row<'_>) -> rusqlite::Result<Credentials> {
    let (user, active) = profile(row)?;
    Ok(Credentials {
        user,
        active,
        password_hash: row.get(5)?,
        password_changed_at: row.get(6)?,
    })
}

/// Sign-in address the way [`find_for_login`] searches for it: trimmed and
/// in ASCII lowercase (like `COLLATE NOCASE`, which folds only ASCII). Equal
/// values mean "the same lookup"; the sign-in lockout counts on that
/// (`api::auth::login_key`).
pub fn normalize_login(login: &str) -> String {
    login.trim().to_ascii_lowercase()
}

/// User for the sign-in address (case-insensitive). Locked users too, so
/// that the check takes equally long.
pub fn find_for_login(conn: &Connection, login: &str) -> rusqlite::Result<Option<Credentials>> {
    conn.query_row(
        &format!("{CREDENTIALS} WHERE email = ?1"),
        [normalize_login(login)],
        credentials,
    )
    .optional()
}

pub fn credentials_by_id(conn: &Connection, id: &str) -> rusqlite::Result<Option<Credentials>> {
    conn.query_row(&format!("{CREDENTIALS} WHERE id = ?1"), [id], credentials)
        .optional()
}

/// State of a user since a check of their password ([`since`]).
#[derive(Debug)]
pub enum Since {
    /// Active, password unchanged; with the current profile.
    Unchanged(Profile),
    /// The password was changed in the meantime.
    PasswordChanged,
    /// Suspended.
    Inactive,
    /// Deleted.
    Removed,
}

/// Whether the password is unchanged since `checked_at` (`password_changed_at`
/// at the check) and the account is active – for transactions that follow a
/// longer check.
pub fn since(conn: &Connection, id: &str, checked_at: &str) -> rusqlite::Result<Since> {
    Ok(match credentials_by_id(conn, id)? {
        Some(c) if !c.active => Since::Inactive,
        Some(c) if c.password_changed_at == checked_at => Since::Unchanged(c.user),
        Some(_) => Since::PasswordChanged,
        None => Since::Removed,
    })
}

/// Replaces the hash after a sign-in with outdated parameters; the password
/// itself stays (no new `password_changed_at`). Only if the hash is still
/// `old` – a concurrently changed password wins.
pub fn rehash_password(
    conn: &Connection,
    id: &str,
    old: &str,
    new: &str,
) -> rusqlite::Result<bool> {
    let n = conn.execute(
        "UPDATE users SET password_hash = ?3 WHERE id = ?1 AND password_hash = ?2",
        (id, old, new),
    )?;
    Ok(n == 1)
}

/// Sets a new password; returns the time of the change.
pub fn set_password(conn: &Connection, id: &str, hash: &str) -> rusqlite::Result<String> {
    conn.query_row(
        "UPDATE users SET password_hash = ?2, \
                          password_changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 RETURNING password_changed_at",
        (id, hash),
        |row| row.get(0),
    )
}

/// Active account with this address (ignoring case), for "Forgot password".
pub fn find_active_by_email(conn: &Connection, email: &str) -> rusqlite::Result<Option<Profile>> {
    conn.query_row(
        &format!("{CREDENTIALS} WHERE email = ?1 AND status = 'active'"),
        [email.trim()],
        credentials,
    )
    .optional()
    .map(|found| found.map(|c| c.user))
}

/// Whether `email` belongs to a user other than `except` (case-insensitive);
/// with `only_active` only to active ones.
pub fn email_taken(
    conn: &Connection,
    email: &str,
    except: &str,
    only_active: bool,
) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM users WHERE email = ?1 AND id <> ?2 \
                        AND (?3 = 0 OR status = 'active'))",
        (email.trim(), except, only_active),
        |row| row.get(0),
    )
}

/// New email address after the confirmation (`api::email`); `user.updated`
/// for the apps.
pub fn set_email(conn: &Connection, id: &str, email: &str) -> rusqlite::Result<()> {
    events::tracking_user(conn, id, |conn| {
        conn.execute(
            "UPDATE users SET email = ?2 WHERE id = ?1",
            (id, email.trim()),
        )?;
        Ok(())
    })
}

/// Changes the display name. A change gives `user.updated` for the apps.
pub fn set_display_name(conn: &Connection, id: &str, display_name: &str) -> rusqlite::Result<()> {
    events::tracking_user(conn, id, |conn| {
        conn.execute(
            "UPDATE users SET display_name = ?2 WHERE id = ?1",
            (id, display_name.trim()),
        )?;
        Ok(())
    })
}

/// Stores the language a browser names, at the sign-in or from a page
/// (`German` or `English`; `System` is none and leaves the stored one as it
/// is); `true` if it is another one than before. If the user's language
/// follows it and changes, the apps get `user.updated`.
pub fn set_browser_lang(conn: &Connection, id: &str, lang: Language) -> rusqlite::Result<bool> {
    if lang == Language::System || browser_lang(conn, id)? == Some(lang) {
        return Ok(false);
    }
    events::tracking_user(conn, id, |conn| {
        let changed = conn.execute(
            "UPDATE users SET browser_lang = ?2 WHERE id = ?1",
            (id, lang.code()),
        )?;
        Ok(changed > 0)
    })
}

/// The language a browser last named, at the sign-in or from a page.
pub fn browser_lang(conn: &Connection, id: &str) -> rusqlite::Result<Option<Language>> {
    let code: Option<String> = conn
        .query_row(
            "SELECT browser_lang FROM users WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()?
        .flatten();
    Ok(code.and_then(|code| match code.as_str() {
        "de" => Some(Language::German),
        "en" => Some(Language::English),
        _ => None,
    }))
}

/// Administrators for `roedy-hub reset-admin`, oldest first.
pub fn admins(conn: &Connection) -> rusqlite::Result<Vec<Credentials>> {
    conn.prepare(&format!(
        "{CREDENTIALS} WHERE role = 'admin' ORDER BY created_at, rowid"
    ))?
    .query_map([], credentials)?
    .collect()
}

/// Whether `id` is an administrator and there is no other active one: then
/// nobody in the hub can lock the account, take its role or reset its second
/// factor, and it cannot delete itself – only the operator with `roedy-hub
/// reset-admin`. Locked administrators do not count.
pub fn sole_admin(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM users WHERE id = ?1 AND role = 'admin') \
            AND NOT EXISTS (SELECT 1 FROM users \
                            WHERE role = 'admin' AND status = 'active' AND id <> ?1)",
        [id],
        |row| row.get(0),
    )
}

/// An entry of the directory (`GET directory`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirectoryEntry {
    pub id: String,
    pub name: String,
    pub email: String,
}

/// The active users by name (then address), with `app_id` only those
/// with access to that app. Locked users are left out; deleted ones and open
/// invitations are no users.
pub fn directory(conn: &Connection, app_id: Option<&str>) -> rusqlite::Result<Vec<DirectoryEntry>> {
    conn.prepare(
        "SELECT u.id, u.display_name, u.email FROM users u \
         WHERE u.status = 'active' AND (?1 IS NULL OR EXISTS \
             (SELECT 1 FROM app_access x WHERE x.user_id = u.id AND x.app_id = ?1)) \
         ORDER BY u.display_name COLLATE NOCASE, u.email",
    )?
    .query_map([app_id], |row| {
        Ok(DirectoryEntry {
            id: row.get(0)?,
            name: row.get(1)?,
            email: row.get(2)?,
        })
    })?
    .collect()
}

/// Unlocks the user (`reset-admin`, Administration › Users) with
/// `user.unlocked` for the apps; `true` if they were locked.
pub fn unlock(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    db::atomic(conn, |conn| {
        let n = conn.execute(
            "UPDATE users SET status = 'active' WHERE id = ?1 AND status <> 'active'",
            [id],
        )?;
        if n == 1 {
            events::user_unlocked(conn, id)?;
        }
        Ok(n == 1)
    })
}

/// Locks the user with `user.locked` for the apps; `true` if they were
/// active. Their sessions stop being valid immediately
/// (`sessions::authenticate`); the caller deletes them.
pub fn lock(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    db::atomic(conn, |conn| {
        let n = conn.execute(
            "UPDATE users SET status = 'locked' WHERE id = ?1 AND status = 'active'",
            [id],
        )?;
        if n == 1 {
            events::user_locked(conn, id)?;
        }
        Ok(n == 1)
    })
}

/// New role with `user.updated` for the apps; `true` if it changed.
pub fn set_role(conn: &Connection, id: &str, role: Role) -> rusqlite::Result<bool> {
    events::tracking_user(conn, id, |conn| {
        let n = conn.execute(
            "UPDATE users SET role = ?2 WHERE id = ?1 AND role <> ?2",
            (id, role.as_str()),
        )?;
        Ok(n == 1)
    })
}

/// Entry of the list under Administration › Users.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listed {
    pub profile: Profile,
    pub active: bool,
    /// An authenticator app is confirmed.
    pub mfa: bool,
    pub last_seen_at: Option<String>,
    pub created_at: String,
    /// The colour of the avatar's initials (`avatars`); `None`: none picked.
    pub avatar_color: Option<String>,
}

const LISTED: &str = "SELECT u.id, u.email, u.display_name, u.role, u.status, \
                              EXISTS (SELECT 1 FROM totp_devices t \
                                      WHERE t.user_id = u.id AND t.confirmed_at IS NOT NULL), \
                              u.last_seen_at, u.created_at, a.color \
                       FROM users u LEFT JOIN avatars a ON a.user_id = u.id";

fn listed(row: &rusqlite::Row<'_>) -> rusqlite::Result<Listed> {
    let (profile, active) = profile(row)?;
    Ok(Listed {
        profile,
        active,
        mfa: row.get(5)?,
        last_seen_at: row.get(6)?,
        created_at: row.get(7)?,
        avatar_color: row.get(8)?,
    })
}

/// All users, oldest first (the page sorts on its own).
pub fn list(conn: &Connection) -> rusqlite::Result<Vec<Listed>> {
    conn.prepare(&format!("{LISTED} ORDER BY u.created_at, u.rowid"))?
        .query_map([], listed)?
        .collect()
}

/// One entry as in [`list`].
pub fn get_listed(conn: &Connection, id: &str) -> rusqlite::Result<Option<Listed>> {
    conn.query_row(&format!("{LISTED} WHERE u.id = ?1"), [id], listed)
        .optional()
}

/// Removes the user with everything attached to them (`ON DELETE CASCADE`:
/// sessions, authenticator apps, codes, settings, app access); their name
/// stays in the audit log, their ID in `deleted_users` for the apps, which
/// get `user.deleted` (and no events for the sessions and access that go
/// with it).
pub fn delete(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    db::atomic(conn, |conn| {
        if conn.execute("DELETE FROM users WHERE id = ?1", [id])? != 1 {
            return Ok(false);
        }
        deleted_users::record(conn, id)?;
        events::user_deleted(conn, id)?;
        Ok(true)
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db::migrations;

    pub(crate) fn conn() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrations::run(&mut conn).unwrap();
        conn
    }

    /// Adds an active user; returns the ID.
    pub(crate) fn add(conn: &Connection, email: &str, role: Role) -> String {
        insert(
            conn,
            &NewUser {
                email,
                display_name: "Max Example",
                role,
                password_hash: "$argon2id$test",
            },
        )
        .unwrap()
    }

    #[test]
    fn admin_exists_only_with_the_admin_role() {
        let conn = conn();
        assert!(!admin_exists(&conn).unwrap());
        add(&conn, "eva@example.com", Role::User);
        assert!(!admin_exists(&conn).unwrap());
        add(&conn, "max@example.com", Role::Admin);
        assert!(admin_exists(&conn).unwrap());
    }

    #[test]
    fn since_compares_password_and_status() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        let checked = credentials_by_id(&conn, &id).unwrap().unwrap();
        let at = checked.password_changed_at;
        assert!(matches!(since(&conn, &id, &at).unwrap(), Since::Unchanged(p) if p.id == id));
        conn.execute("UPDATE users SET display_name = 'New' WHERE id = ?1", [&id])
            .unwrap();
        // The current profile, not the one at the check.
        assert!(
            matches!(since(&conn, &id, &at).unwrap(), Since::Unchanged(p) if p.display_name == "New")
        );
        // Explicitly later: `set_password` right after creation might fall
        // into the same millisecond.
        let changed = "2099-01-01T00:00:00.000Z";
        conn.execute(
            "UPDATE users SET password_changed_at = ?2 WHERE id = ?1",
            (&id, changed),
        )
        .unwrap();
        assert!(matches!(
            since(&conn, &id, &at).unwrap(),
            Since::PasswordChanged
        ));
        conn.execute("UPDATE users SET status = 'locked' WHERE id = ?1", [&id])
            .unwrap();
        assert!(matches!(
            since(&conn, &id, changed).unwrap(),
            Since::Inactive
        ));
        assert!(matches!(
            since(&conn, "missing", changed).unwrap(),
            Since::Removed
        ));
    }

    #[test]
    fn email_is_unique_without_case() {
        let conn = conn();
        add(&conn, "Max@Example.com", Role::User);
        let err = insert(
            &conn,
            &NewUser {
                email: " max@example.COM ",
                display_name: "Max",
                role: Role::User,
                password_hash: "x",
            },
        )
        .unwrap_err();
        let code = err
            .downcast_ref::<rusqlite::Error>()
            .and_then(rusqlite::Error::sqlite_error_code);
        assert_eq!(code, Some(rusqlite::ErrorCode::ConstraintViolation));
    }

    #[test]
    fn finds_users_by_email() {
        let conn = conn();
        let id = add(&conn, "Max@Example.com", Role::Admin);
        for login in ["max@example.com", " MAX@EXAMPLE.COM "] {
            let found = find_for_login(&conn, login).unwrap().unwrap();
            assert_eq!(found.user.id, id, "{login}");
            assert!(found.active);
        }
        for login in ["", "max", "moritz", "max@example", "max@example.com.x"] {
            assert!(find_for_login(&conn, login).unwrap().is_none(), "{login}");
        }
        assert_eq!(
            credentials_by_id(&conn, &id).unwrap().unwrap().user.email,
            "Max@Example.com"
        );
        let debug = format!("{:?}", credentials_by_id(&conn, &id).unwrap().unwrap());
        assert!(!debug.contains("argon2"), "{debug}");
    }

    #[test]
    fn password_updates() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::Admin);
        let before = credentials_by_id(&conn, &id).unwrap().unwrap();
        assert!(!rehash_password(&conn, &id, "other", "new").unwrap());
        assert!(rehash_password(&conn, &id, "$argon2id$test", "new").unwrap());
        let rehashed = credentials_by_id(&conn, &id).unwrap().unwrap();
        assert_eq!(rehashed.password_hash, "new");
        assert_eq!(rehashed.password_changed_at, before.password_changed_at);

        conn.execute(
            "UPDATE users SET password_changed_at = '2000-01-01T00:00:00.000Z' WHERE id = ?1",
            [&id],
        )
        .unwrap();
        let changed = set_password(&conn, &id, "newer").unwrap();
        assert!(changed.as_str() > "2000-01-01T00:00:00.000Z");
        assert_eq!(
            credentials_by_id(&conn, &id)
                .unwrap()
                .unwrap()
                .password_hash,
            "newer"
        );
    }

    #[test]
    fn profile_updates() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        set_display_name(&conn, &max, " Max M. ").unwrap();
        let user = credentials_by_id(&conn, &max).unwrap().unwrap().user;
        assert_eq!(user.display_name, "Max M.");
    }

    #[test]
    fn browser_language() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        assert_eq!(browser_lang(&conn, &max).unwrap(), None);
        assert!(set_browser_lang(&conn, &max, Language::German).unwrap());
        assert!(!set_browser_lang(&conn, &max, Language::German).unwrap());
        assert!(!set_browser_lang(&conn, &max, Language::System).unwrap());
        assert_eq!(browser_lang(&conn, &max).unwrap(), Some(Language::German));
        assert!(!set_browser_lang(&conn, "missing", Language::German).unwrap());
        assert_eq!(browser_lang(&conn, "missing").unwrap(), None);
    }

    #[test]
    fn sole_admin_counts_only_other_active_admins() {
        let conn = conn();
        let anna = add(&conn, "anna@example.com", Role::Admin);
        let max = add(&conn, "max@example.com", Role::User);
        assert!(sole_admin(&conn, &anna).unwrap());
        assert!(!sole_admin(&conn, &max).unwrap(), "not an administrator");

        let lukas = add(&conn, "lukas@example.com", Role::Admin);
        assert!(!sole_admin(&conn, &anna).unwrap());
        conn.execute("UPDATE users SET status = 'locked' WHERE id = ?1", [&lukas])
            .unwrap();
        assert!(
            sole_admin(&conn, &anna).unwrap(),
            "locked ones do not count"
        );
        assert!(!sole_admin(&conn, "unknown").unwrap());

        assert!(delete(&conn, &max).unwrap());
        assert!(!delete(&conn, &max).unwrap());
    }

    #[test]
    fn role_round_trips() {
        for role in [Role::Admin, Role::User] {
            assert_eq!(Role::parse(role.as_str()), Some(role));
        }
        assert_eq!(Role::parse("root"), None);
    }

    #[test]
    fn lock_unlock_and_role() {
        let conn = conn();
        let max = add(&conn, "max@example.com", Role::User);
        assert!(lock(&conn, &max).unwrap());
        assert!(!lock(&conn, &max).unwrap(), "already locked");
        assert!(!credentials_by_id(&conn, &max).unwrap().unwrap().active);
        assert!(unlock(&conn, &max).unwrap());
        assert!(!unlock(&conn, &max).unwrap(), "already active");
        assert!(set_role(&conn, &max, Role::Admin).unwrap());
        assert!(!set_role(&conn, &max, Role::Admin).unwrap(), "unchanged");
        assert_eq!(
            credentials_by_id(&conn, &max).unwrap().unwrap().user.role,
            Role::Admin
        );
        assert!(!lock(&conn, "missing").unwrap());
    }

    #[test]
    fn list_admins_and_listed_rows() {
        let conn = conn();
        let anna = add(&conn, "anna@example.com", Role::Admin);
        let max = add(&conn, "max@example.com", Role::User);
        let eva = add(&conn, "eva@example.com", Role::Admin);
        lock(&conn, &eva).unwrap();
        conn.execute(
            "INSERT INTO totp_devices (id, user_id, name, secret_enc, confirmed_at) \
             VALUES ('t1', ?1, 'Phone', x'00', '2026-01-01T00:00:00.000Z'), \
                    ('t2', ?2, NULL, x'00', NULL)",
            (&anna, &max),
        )
        .unwrap();
        let ids: Vec<String> = admins(&conn)
            .unwrap()
            .into_iter()
            .map(|c| c.user.id)
            .collect();
        assert_eq!(ids, [anna.clone(), eva.clone()], "locked ones too");

        let rows = list(&conn).unwrap();
        let summary: Vec<(&str, bool, bool)> = rows
            .iter()
            .map(|row| (row.profile.email.as_str(), row.active, row.mfa))
            .collect();
        assert_eq!(
            summary,
            [
                ("anna@example.com", true, true),
                ("max@example.com", true, false),
                ("eva@example.com", false, false)
            ],
            "only confirmed apps count"
        );
        assert_eq!(get_listed(&conn, &max).unwrap().as_ref(), Some(&rows[1]));
        assert_eq!(get_listed(&conn, "missing").unwrap(), None);
    }
}
