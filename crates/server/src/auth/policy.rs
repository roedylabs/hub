//! Who must use multi-factor authentication (Administration › Security):
//! nobody, administrators or everyone. Stored in `app_settings` under
//! [`KEY`]; without an entry administrators.
//!
//! An account it covers without an authenticator app sets one up at its
//! next sign-in before it gets a session (`api::auth`, setup step), and it
//! cannot remove its last app (`api::mfa`, 409 `mfa_required`). Sessions
//! that exist when it is switched on stay. An invitation for a role it
//! covers is accepted with an app only; one it does not cover may leave the
//! app for later (`api::invites`, "Set up later").

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::db::repo::{app_settings, users::Role};

/// Key in `app_settings`.
pub const KEY: &str = "mfa_required";

/// Accounts that must use multi-factor authentication.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MfaRequired {
    None,
    #[default]
    Admins,
    All,
}

impl MfaRequired {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Admins => "admins",
            Self::All => "all",
        }
    }

    /// Whether it covers an account with this role.
    pub fn covers(self, role: Role) -> bool {
        match self {
            Self::None => false,
            Self::Admins => role == Role::Admin,
            Self::All => true,
        }
    }
}

/// The stored choice; administrators without one.
pub fn load(conn: &Connection) -> anyhow::Result<MfaRequired> {
    Ok(app_settings::get(conn, KEY)?.unwrap_or_default())
}

/// Whether an account with this role must use multi-factor.
pub fn required_for(conn: &Connection, role: Role) -> anyhow::Result<bool> {
    Ok(load(conn)?.covers(role))
}

/// Stores the choice.
pub fn store(conn: &Connection, value: MfaRequired) -> anyhow::Result<()> {
    app_settings::set(conn, KEY, &value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;

    #[test]
    fn administrators_until_chosen_then_by_role() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations::run(&mut conn).unwrap();
        assert_eq!(load(&conn).unwrap(), MfaRequired::Admins);
        assert!(required_for(&conn, Role::Admin).unwrap());
        assert!(!required_for(&conn, Role::User).unwrap());
        store(&conn, MfaRequired::None).unwrap();
        assert!(!required_for(&conn, Role::Admin).unwrap());
        store(&conn, MfaRequired::All).unwrap();
        assert!(required_for(&conn, Role::User).unwrap());
        assert_eq!(
            serde_json::to_value(MfaRequired::Admins).unwrap(),
            serde_json::json!("admins")
        );
    }
}
