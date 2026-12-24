//! Slugs (contract § 1, § 3.1), pairing codes and app secrets (§ 9), and
//! the bodies of the internal API (§ 7, § 9) as shared types.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::Jwks;

/// First path segments that belong to the hub and can never be a slug
/// (contract § 3.1 › Reserved paths). Some can never match the slug format
/// anyway (`.well-known`, `_hub`, `favicon.ico`, `robots.txt`); they are
/// listed so that the list reads like the contract.
pub const RESERVED_SLUGS: [&str; 24] = [
    "login",
    "hub",
    "confirm-email",
    "setup",
    "invite",
    "api",
    "internal",
    "healthz",
    "readyz",
    ".well-known",
    "_hub",
    "favicon.ico",
    "robots.txt",
    // Kept free for later.
    "account",
    "admin",
    "apps",
    "auth",
    "branding",
    "error",
    "help",
    "logout",
    "oauth",
    "settings",
    "static",
];

/// The slug format `^[a-z][a-z0-9-]{0,30}[a-z0-9]$` (2–32 characters);
/// reserved names pass this check, see [`is_reserved_slug`].
pub fn is_valid_slug(slug: &str) -> bool {
    let bytes = slug.as_bytes();
    (2..=32).contains(&bytes.len())
        && bytes[0].is_ascii_lowercase()
        && bytes
            .last()
            .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

/// Whether the hub keeps this first path segment for itself.
pub fn is_reserved_slug(slug: &str) -> bool {
    RESERVED_SLUGS.contains(&slug)
}

/// Characters of a pairing code without its hyphens (80 bits).
pub const PAIRING_CODE_CHARS: usize = 16;
/// Characters between two hyphens of a pairing code.
const PAIRING_CODE_GROUP: usize = 4;
/// Prefix of an app secret.
pub const APP_SECRET_PREFIX: &str = "rhs_";

/// Crockford's Base32 alphabet.
pub const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// A pairing code as typed: with or without hyphens and white space,
/// wherever they are, in any case, with Crockford's look-alikes (`I`, `L` →
/// `1`, `O` → `0`). Returns the one form a code has, four groups of four
/// with hyphens (`7K2M-Q9XA-4HT1-VB8N`), or `None` if it cannot be a code.
pub fn normalize_pairing_code(input: &str) -> Option<String> {
    let mut code = String::new();
    let mut chars = 0;
    for c in input.chars().filter(|c| !c.is_whitespace() && *c != '-') {
        let c = match c.to_ascii_uppercase() {
            'I' | 'L' => '1',
            'O' => '0',
            c => c,
        };
        if !c.is_ascii() || !CROCKFORD.contains(&(c as u8)) {
            return None;
        }
        if chars > 0 && chars % PAIRING_CODE_GROUP == 0 {
            code.push('-');
        }
        code.push(c);
        chars += 1;
    }
    (chars == PAIRING_CODE_CHARS).then_some(code)
}

/// Body of `POST /internal/v1/pair` (contract § 9). The manifest stays raw
/// JSON so that the hub can name every broken field.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairRequest {
    pub code: String,
    pub public_url: String,
    pub manifest: Value,
}

/// Response of `POST /internal/v1/pair`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Paired {
    pub app_id: String,
    pub slug: String,
    pub app_secret: String,
    pub issuer: String,
    pub public_url: String,
    pub jwks: Jwks,
    pub contract: u64,
}

/// Response of `PUT /internal/v1/manifest` (contract § 7).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestAccepted {
    pub app_id: String,
    pub slug: String,
    pub issuer: String,
    pub public_url: String,
}

/// A user with access, as `GET /internal/v1/users[/<sub>]` lists them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct User {
    pub sub: String,
    pub email: String,
    pub name: String,
    /// Hub role: `admin` or `user`.
    pub role: String,
    pub app_role: String,
    /// `en` or `de`.
    pub locale: String,
    /// `active` or `locked`.
    pub status: String,
    /// Time zone, region and formats for texts the app writes for the user.
    pub prefs: UserPrefs,
}

/// A user's shared settings that an app's backend needs for texts and mails
/// (contract § 7, also in `user.updated`); values as the contract lists them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserPrefs {
    /// IANA time zone, e.g. `Europe/Berlin`.
    pub time_zone: String,
    /// `DE`, `AT`, `CH`, `FR`, `IT`, `NL`, `ES`, `GB`, `US`; `None`: not set.
    pub region: Option<String>,
    /// `de` (25.10.2026), `dmy` (25/10/2026), `iso` (2026-10-25) or `us` (10/25/2026).
    pub date_format: String,
    /// `24h` or `12h`.
    pub time_format: String,
    /// `monday`, `sunday` or `saturday`.
    pub week_start: String,
    /// `1.234,56`, `1,234.56`, `1\u{a0}234,56` or `1\u{2019}234.56`.
    pub number_format: String,
}

/// Response of `GET /internal/v1/users`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Users {
    pub users: Vec<User>,
    pub next_cursor: Option<String>,
}

/// Response of `GET /internal/v1/events` (contract § 10.3): event JWTs,
/// oldest first, each verified like a delivery.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EventPage {
    pub events: Vec<String>,
    /// Further events follow after the last one.
    pub more: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_format() {
        for slug in ["mail", "ab", "a1", "mail-archive", "x0-9", &"a".repeat(32)] {
            assert!(is_valid_slug(slug), "{slug}");
        }
        for slug in [
            "",
            "a",
            "Mail",
            "1mail",
            "-mail",
            "mail-",
            "ma_il",
            "ma.il",
            "mäil",
            &"a".repeat(33),
        ] {
            assert!(!is_valid_slug(slug), "{slug}");
        }
    }

    #[test]
    fn reserved_slugs() {
        for slug in [
            "login",
            "hub",
            "confirm-email",
            "setup",
            "invite",
            "api",
            "internal",
            "healthz",
            "readyz",
            "account",
            "admin",
            "apps",
            "auth",
            "branding",
            "error",
            "help",
            "logout",
            "oauth",
            "settings",
            "static",
        ] {
            assert!(is_valid_slug(slug) && is_reserved_slug(slug), "{slug}");
        }
        for slug in [".well-known", "_hub", "favicon.ico", "robots.txt"] {
            assert!(is_reserved_slug(slug) && !is_valid_slug(slug), "{slug}");
        }
        assert!(!is_reserved_slug("mail") && !is_reserved_slug("logins"));
    }

    /// `week_start` stays a string: `saturday` and a value a later hub may
    /// add (contract § 14) arrive as sent.
    #[test]
    fn user_prefs_keep_the_week_start_as_sent() {
        for day in ["saturday", "a-later-value"] {
            let prefs: UserPrefs = serde_json::from_value(serde_json::json!({
                "time_zone": "Europe/Berlin", "region": null, "date_format": "iso",
                "time_format": "24h", "week_start": day, "number_format": "1,234.56",
            }))
            .unwrap();
            assert_eq!(prefs.week_start, day);
        }
    }

    #[test]
    fn pairing_codes_are_read_leniently() {
        let code = "7K2M-Q9XA-4HT1-VB80";
        for typed in [
            code,
            "7k2m-q9xa-4ht1-vb80",
            "7K2MQ9XA4HT1VB80",
            "7k2mq9xa4ht1vb80",
            "7K2M Q9XA 4HT1 VB80",
            " 7K2M - Q9XA - 4HT1 - VB80 ",
            "7K-2MQ9 XA4H-T1V--B80-",
            "7K2M-Q9XA-4HTI-VB8O",
            "7k2m-q9xa-4htl-vb8o",
            "7K2M-Q9XA-4HTL-VB80",
            "7K2M-Q9XA-4HTi-VB80",
            "7K2M-Q9XA-4HT1-VB80\n",
            "7K2M-Q9XA\r\n4HT1-VB80\r\n",
            "\t7K2M\u{a0}Q9XA\u{a0}4HT1\u{a0}VB80",
        ] {
            assert_eq!(
                normalize_pairing_code(typed).as_deref(),
                Some(code),
                "{typed:?}"
            );
        }
    }

    #[test]
    fn what_cannot_be_a_pairing_code() {
        for wrong in [
            "",
            "-",
            "---",
            "7K2M",
            "7K2M-Q9XA-4HT1-VB8",
            "7K2M-Q9XA-4HT1-VB8NN",
            "7K2M-Q9XA-4HT1-VB8N-C3RW",
            "7K2M-Q9XA-4HT1-VB8U",
            "7K2M-Q9XA-4HT1-VB8u",
            "7K2M-Q9XA-4HT1-VB8Ä",
            "7K2M-Q9XA-4HT1-VB8Ä7",
            "7K2M_Q9XA_4HT1_VB8N",
            "7K2M.Q9XA.4HT1.VB8N",
            // A prefix is for app secrets, a code has none.
            "rhp_7K2MQ9XA4HT1VB8N",
            "rhp_7K2MQ9XA4HT1VB8NC3RWP6YD0EJF5GSZ",
            "rhs_7K2MQ9XA4HT1VB8N",
        ] {
            assert_eq!(normalize_pairing_code(wrong), None, "{wrong:?}");
        }
    }
}
