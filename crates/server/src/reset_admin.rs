//! `roedy-hub reset-admin`: restores an administrator's access, e.g. after a
//! lost password and a lost authenticator app. Sets a new random password,
//! removes authenticator apps, recovery codes and passkeys, ends all sessions
//! and access tokens, discards open links from mails and unlocks the account.
//! With `--link` the new password stays unknown and the command prints a
//! password reset link instead (valid for an hour), so the operator never
//! learns the password. Whoever can run the command has access to the
//! container and the database anyway.
//!
//! Taken over from Roedy Mail (`crates/server/src/reset_admin.rs`) plus the
//! reset link.

use anyhow::{bail, ensure};
use rusqlite::Connection;
use serde_json::json;

use crate::{
    auth::{password, session::Token},
    db::repo::{
        self, access_tokens,
        audit_log::{self, Category, Entry},
        events::Reason,
        passkeys, password_resets, recovery_codes, sessions, totp_devices,
        users::{self, Credentials},
    },
    random,
};

/// Characters of the new password, without easily confused ones (I, l, O, 0, 1).
const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
/// Four groups of five characters with hyphens: 23 characters, about 117 bits.
const GROUPS: usize = 4;
const GROUP_LEN: usize = 5;

/// What `reset-admin` did (for the output). No `Debug`: it contains the new
/// password or the reset token.
pub struct Reset {
    pub display_name: String,
    pub email: String,
    /// The new password, or the token of the reset link (`--link`).
    pub secret: Secret,
    pub devices: usize,
    pub passkeys: usize,
    pub sessions: usize,
    pub unlocked: bool,
    /// The reset link, filled in by the command (which knows the address).
    pub link: Option<String>,
}

/// How the administrator gets back in.
pub enum Secret {
    /// The new password to pass on.
    Password(String),
    /// Token of a password reset link (`/login/reset/<token>`).
    Link(Token),
}

/// New password that satisfies the policy (the hyphen is the special
/// character).
pub fn generate_password() -> anyhow::Result<String> {
    loop {
        let mut password = String::with_capacity(GROUPS * (GROUP_LEN + 1));
        let mut chars = 0;
        while chars < GROUPS * GROUP_LEN {
            for b in random::bytes::<32>()? {
                // Only bytes below a multiple of the length: uniformly distributed.
                let limit = 256 - 256 % ALPHABET.len();
                if usize::from(b) >= limit || chars == GROUPS * GROUP_LEN {
                    continue;
                }
                if chars > 0 && chars % GROUP_LEN == 0 {
                    password.push('-');
                }
                password.push(char::from(ALPHABET[usize::from(b) % ALPHABET.len()]));
                chars += 1;
            }
        }
        if password::violations(&password).is_empty() {
            return Ok(password);
        }
    }
}

/// Selects the administrator: without `login` the only one, otherwise the one
/// with this email address.
pub fn select(conn: &Connection, login: Option<&str>) -> anyhow::Result<Credentials> {
    let admins = users::admins(conn)?;
    ensure!(
        !admins.is_empty(),
        "There is no administrator yet – the initial setup is not complete \
         (setup token: `roedy-hub setup-token`)."
    );
    let Some(login) = login else {
        if let [admin] = admins.as_slice() {
            return Ok(admin.clone());
        }
        let list: Vec<&str> = admins.iter().map(|a| a.user.email.as_str()).collect();
        bail!(
            "There are several administrators ({}); please choose one with \
             --user <email address>.",
            list.join(", ")
        );
    };
    match users::find_for_login(conn, login)? {
        Some(found) if admins.iter().any(|a| a.user.id == found.user.id) => Ok(found),
        Some(_) => bail!("\"{login}\" is not an administrator."),
        None => bail!("No user \"{login}\"."),
    }
}

/// Resets the access in one transaction; `password_hash` is the hash of the
/// new password (Argon2id, computed beforehand). With `Secret::Link` the
/// password stays unknown and the link's token is stored.
pub fn reset(
    conn: &mut Connection,
    admin: &Credentials,
    secret: Secret,
    password_hash: &str,
) -> anyhow::Result<Reset> {
    let tx = conn.transaction()?;
    let id = &admin.user.id;
    users::set_password(&tx, id, password_hash)?;
    let devices = totp_devices::delete_all(&tx, id)?;
    recovery_codes::delete_all(&tx, id)?;
    let passkeys = passkeys::delete_all(&tx, id)?;
    let sessions = sessions::delete_for_user(&tx, id, None, Reason::PasswordChanged)?;
    // Like "reset password": the access tokens end and open links from mails
    // are no longer valid.
    let tokens = access_tokens::delete_for_user(&tx, id)?;
    repo::discard_links(&tx, id)?;
    if let Secret::Link(token) = &secret {
        password_resets::insert(&tx, id, &token.hash())?;
    }
    let unlocked = users::unlock(&tx, id)?;
    let mut entry = Entry::new(Category::System, "auth.reset_admin")
        .target(id)
        .details(json!({
            "user": admin.user.display_name,
            "email": admin.user.email,
            "devices": devices,
            "passkeys": passkeys,
            "sessions": sessions,
            "tokens": tokens,
            "unlocked": unlocked,
            "link": matches!(secret, Secret::Link(_)),
        }));
    // Like the initial setup: the actor is the system.
    entry.actor_name = Some("System".into());
    audit_log::insert(&tx, &entry)?;
    tx.commit()?;
    Ok(Reset {
        display_name: admin.user.display_name.clone(),
        email: admin.user.email.clone(),
        secret,
        devices,
        passkeys,
        sessions,
        unlocked,
        link: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        auth::{
            recovery,
            session::{self, Client},
        },
        db::repo::{
            email_changes,
            users::{
                Role,
                tests::{add, conn},
            },
        },
    };

    #[test]
    fn passwords_follow_policy() {
        for _ in 0..50 {
            // The messages never show the generated password.
            let password = generate_password().unwrap();
            assert_eq!(password.len(), GROUPS * GROUP_LEN + GROUPS - 1);
            assert_eq!(password.matches('-').count(), GROUPS - 1);
            assert!(password::violations(&password).is_empty());
            assert!(password.bytes().all(|b| b == b'-' || ALPHABET.contains(&b)));
        }
        assert_ne!(generate_password().unwrap(), generate_password().unwrap());
    }

    #[test]
    fn selects_the_only_or_named_admin() {
        let conn = conn();
        assert!(
            select(&conn, None)
                .unwrap_err()
                .to_string()
                .contains("setup-token")
        );
        let max = add(&conn, "max@example.com", Role::Admin);
        add(&conn, "eva@example.com", Role::User);
        assert_eq!(select(&conn, None).unwrap().user.id, max);
        let anna = add(&conn, "anna@example.com", Role::Admin);
        let err = select(&conn, None).unwrap_err().to_string();
        assert!(err.contains("max@example.com, anna@example.com"), "{err}");
        assert_eq!(
            select(&conn, Some("ANNA@example.com")).unwrap().user.id,
            anna
        );
        assert_eq!(
            select(&conn, Some(" max@example.com ")).unwrap().user.id,
            max
        );
        assert!(
            select(&conn, Some("max"))
                .unwrap_err()
                .to_string()
                .contains("No user")
        );
        assert!(
            select(&conn, Some("eva@example.com"))
                .unwrap_err()
                .to_string()
                .contains("not an administrator")
        );
        assert!(
            select(&conn, Some("moritz@example.com"))
                .unwrap_err()
                .to_string()
                .contains("No user")
        );
    }

    /// An administrator with everything `reset` removes: authenticator app,
    /// recovery codes, a passkey, two sessions, open links, locked.
    fn compromised(conn: &Connection) -> String {
        let max = add(conn, "max@example.com", Role::Admin);
        // Open links from mails (such as a change made by an attacker).
        let change = email_changes::reserve(conn, &max, "stranger@example.com", &[1; 32]).unwrap();
        email_changes::release(conn, &change).unwrap();
        password_resets::insert(conn, &max, &[2; 32]).unwrap();
        totp_devices::insert_pending(conn, "t1", &max, b"x").unwrap();
        totp_devices::confirm(conn, "t1", "Phone", 1).unwrap();
        recovery::replace(conn, &max).unwrap();
        passkeys::insert(
            conn,
            &passkeys::NewPasskey {
                id: "p1",
                user_id: &max,
                credential_id: b"credential",
                public_key: b"key",
                alg: -7,
                sign_count: 0,
                transports: "[]",
                aaguid: &[0; 16],
                backup_eligible: true,
                name: "Stranger",
            },
        )
        .unwrap();
        session::start(conn, &max, &Client::default(), true).unwrap();
        session::start(conn, &max, &Client::default(), false).unwrap();
        conn.execute("UPDATE users SET status = 'locked' WHERE id = ?1", [&max])
            .unwrap();
        max
    }

    #[test]
    fn reset_removes_factors_and_sessions() {
        let mut conn = conn();
        let max = compromised(&conn);
        let admin = select(&conn, None).unwrap();
        let reset = reset(
            &mut conn,
            &admin,
            Secret::Password("New-Password-1".into()),
            "$argon2id$new",
        )
        .unwrap();
        assert_eq!(
            (
                reset.devices,
                reset.passkeys,
                reset.sessions,
                reset.unlocked
            ),
            (1, 1, 2, true)
        );
        let after = users::credentials_by_id(&conn, &max).unwrap().unwrap();
        assert_eq!(after.password_hash, "$argon2id$new");
        assert!(after.active);
        assert!(!totp_devices::has_confirmed(&conn, &max).unwrap());
        assert_eq!(recovery_codes::summary(&conn, &max).unwrap(), None);
        assert_eq!(passkeys::count(&conn, &max).unwrap(), 0);
        assert_eq!(email_changes::open(&conn, &max).unwrap(), None);
        assert_eq!(
            password_resets::lookup(&conn, &[2; 32]).unwrap(),
            password_resets::Lookup::Unknown
        );
        let (action, actor, details): (String, Option<String>, String) = conn
            .query_row(
                "SELECT action, actor_name, details FROM audit_log",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(action, "auth.reset_admin");
        assert_eq!(actor.as_deref(), Some("System"));
        assert!(!details.contains("New-Password"), "{details}");
        assert!(details.contains(r#""link":false"#), "{details}");
    }

    #[test]
    fn reset_with_a_link_stores_only_the_link() {
        let mut conn = conn();
        let max = compromised(&conn);
        let admin = select(&conn, Some("max@example.com")).unwrap();
        let token = Token::generate().unwrap();
        let hash = token.hash();
        let reset = reset(&mut conn, &admin, Secret::Link(token), "$argon2id$unknown").unwrap();
        assert!(matches!(reset.secret, Secret::Link(_)));
        // The old password no longer works either.
        let after = users::credentials_by_id(&conn, &max).unwrap().unwrap();
        assert_eq!(after.password_hash, "$argon2id$unknown");
        assert!(matches!(
            password_resets::lookup(&conn, &hash).unwrap(),
            password_resets::Lookup::Valid { .. }
        ));
        assert_eq!(
            password_resets::lookup(&conn, &[2; 32]).unwrap(),
            password_resets::Lookup::Unknown,
            "the earlier link is gone"
        );
    }
}
