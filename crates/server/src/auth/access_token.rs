//! Personal access tokens (Account › Security › Access tokens): `rh_pat_`
//! and 43 characters `0-9A-Za-z` (256 random bits), shown once when created;
//! only their SHA-256 is stored (`db::repo::access_tokens`). They expire 90
//! days after creation.
//!
//! A request with `Authorization: Bearer rh_pat_…` is the token's account
//! and nothing else: the session cookie neither counts nor is renewed or
//! cleared (`auth::extract::resolve`), and the request needs no
//! `X-Requested-With` – a foreign page can set neither header without a CORS
//! preflight, which the API does not allow. Other `Authorization` values
//! (say a proxy's Basic authentication) leave the request to the cookie.
//!
//! What a token reaches is [`REACH`], checked on the route the router
//! matched before any handler runs: the hub's own API, without signing in
//! and the steps of guests, without the account's credentials (password,
//! authenticator apps, recovery codes, passkeys, signed-in devices, the
//! tokens themselves), without changing name or address or deleting the
//! account, without the copy of the account's data (it lists what a token
//! may not read), and without what belongs to a browser's session (`GET
//! session`, push). Everything else – routes added later too – answers 403
//! `token_not_allowed`. The handlers check the role as for a session. The
//! apps behind the gateway never see a token: the gateway reads only the
//! session cookie.

use axum::http::{HeaderMap, Method, header};
use sha2::{Digest as _, Sha256};

use crate::random;

/// Start of every token: tells the hub's tokens apart, also for secret
/// scanners.
pub const PREFIX: &str = "rh_pat_";
/// Characters after the prefix: 43 × log2(62) ≈ 256 bits.
const LEN: usize = 43;
const ALPHABET: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/// A token in this server's format. Only the hash goes to the database.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);

impl Secret {
    /// New token from the random source.
    pub fn generate() -> anyhow::Result<Self> {
        let mut token = String::with_capacity(PREFIX.len() + LEN);
        token.push_str(PREFIX);
        let mut missing = LEN;
        while missing > 0 {
            for b in random::bytes::<64>()? {
                // Below 4 × 62 every character is equally likely.
                if missing > 0 && b < 248 {
                    token.push(char::from(ALPHABET[usize::from(b % 62)]));
                    missing -= 1;
                }
            }
        }
        Ok(Self(token))
    }

    /// Checks the format; anything else is certainly not a valid token
    /// (saves the database query).
    pub fn parse(value: &str) -> Option<Self> {
        let rest = value.strip_prefix(PREFIX)?;
        let well_formed = rest.len() == LEN && rest.bytes().all(|b| b.is_ascii_alphanumeric());
        well_formed.then(|| Self(value.to_owned()))
    }

    /// The token, for the one answer that shows it.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// SHA-256 for `access_tokens.token_hash`.
    pub fn hash(&self) -> [u8; 32] {
        Sha256::digest(self.0.as_bytes()).into()
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(***)")
    }
}

/// The token of `Authorization: Bearer rh_pat_…`, not yet checked; `None`
/// for a request without one.
pub fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.trim().split_once(' ')?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && token.starts_with(PREFIX)).then_some(token)
}

/// Method and route under `/api/v1` a token reaches, one entry for each
/// method of a route; `*` stands for a parameter of the route, whatever its
/// name (`/users/{id}` is `/users/*`).
pub const REACH: &[(&str, &str)] = &[
    // The own account: read it, its log, the avatar.
    ("GET", "/auth/me"),
    ("GET", "/auth/log"),
    ("PUT", "/auth/me/avatar"),
    ("DELETE", "/auth/me/avatar"),
    ("PUT", "/auth/me/avatar/color"),
    // Preferences and notifications.
    ("GET", "/settings"),
    ("PUT", "/settings"),
    ("GET", "/notifications"),
    ("POST", "/notifications/read"),
    ("GET", "/notifications/stream"),
    ("GET", "/notifications/settings"),
    ("PUT", "/notifications/settings"),
    ("POST", "/notifications/test-email"),
    ("DELETE", "/notifications/*"),
    // The hub's home.
    ("GET", "/apps"),
    ("GET", "/directory"),
    ("GET", "/search/*"),
    ("GET", "/notices"),
    ("GET", "/public/config"),
    ("GET", "/users/*/avatar"),
    // Administration (the handlers answer 403 to users).
    ("GET", "/users"),
    ("POST", "/users/bulk"),
    ("GET", "/users/*"),
    ("PATCH", "/users/*"),
    ("DELETE", "/users/*"),
    ("POST", "/users/*/lock"),
    ("POST", "/users/*/unlock"),
    ("POST", "/users/*/reset-mfa"),
    ("POST", "/users/*/password-link"),
    ("PUT", "/users/*/apps/*"),
    ("DELETE", "/users/*/apps/*"),
    ("GET", "/invites"),
    ("POST", "/invites"),
    ("PATCH", "/invites/*"),
    ("DELETE", "/invites/*"),
    ("POST", "/invites/*/resend"),
    ("POST", "/invites/*/renew"),
    ("GET", "/invites/*/link"),
    ("GET", "/admin/apps"),
    ("POST", "/admin/apps"),
    ("PATCH", "/admin/apps"),
    ("GET", "/admin/apps/*"),
    ("PATCH", "/admin/apps/*"),
    ("DELETE", "/admin/apps/*"),
    ("GET", "/admin/apps/*/users"),
    ("POST", "/admin/apps/*/pairing-code"),
    ("GET", "/admin/audit"),
    ("POST", "/admin/audit/export"),
    ("GET", "/admin/audit/retention"),
    ("PUT", "/admin/audit/retention"),
    ("GET", "/admin/org"),
    ("PUT", "/admin/org"),
    ("GET", "/admin/branding"),
    ("PUT", "/admin/branding"),
    ("GET", "/admin/security"),
    ("PUT", "/admin/security"),
    ("GET", "/admin/banner"),
    ("PUT", "/admin/banner"),
    ("GET", "/admin/system-mail"),
    ("PUT", "/admin/system-mail"),
    ("POST", "/admin/system-mail/test"),
    ("GET", "/admin/maintenance"),
    ("PUT", "/admin/maintenance"),
    ("GET", "/admin/storage"),
    ("POST", "/admin/storage/compact"),
    ("GET", "/admin/backups"),
    ("POST", "/admin/backups"),
    ("PUT", "/admin/backups/schedule"),
    ("DELETE", "/admin/backups/*"),
    ("GET", "/admin/backups/*/download"),
    ("POST", "/admin/backups/*/restore"),
    ("GET", "/admin/updates"),
    ("POST", "/admin/updates/check"),
];

/// Whether a token reaches `method` on `route`: the route the router
/// matched, under `/api/v1` and with its parameters (`/users/{id}/lock`),
/// never the path with their values, so that no value is taken for another
/// route (`/users/bulk` is not `/users/{id}`). `HEAD` counts as `GET`.
pub fn reaches(method: &Method, route: &str) -> bool {
    let method = if method == Method::HEAD {
        "GET"
    } else {
        method.as_str()
    };
    let route = generic(route);
    REACH.iter().any(|&(m, r)| m == method && r == route)
}

/// `route` with `*` for each parameter, so the list does not depend on their
/// names. A catch-all (`{*rest}`) stays as it is: the list has none.
fn generic(route: &str) -> String {
    route
        .split('/')
        .map(
            |segment| match segment.strip_prefix('{').and_then(|s| s.strip_suffix('}')) {
                Some(name) if !name.starts_with('*') => "*",
                _ => segment,
            },
        )
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    #[test]
    fn tokens_are_random_base62_with_the_prefix() {
        let a = Secret::generate().unwrap();
        let b = Secret::generate().unwrap();
        assert_ne!(a, b);
        assert_eq!(a.as_str().len(), PREFIX.len() + LEN);
        assert_eq!(Secret::parse(a.as_str()).as_ref(), Some(&a));
        assert_ne!(a.hash(), b.hash());
        let rest = &a.as_str()[PREFIX.len()..];
        for bad in [
            String::new(),
            rest.to_owned(),
            format!("rh_pat_{}", &rest[1..]),
            format!("{}0", a.as_str()),
            format!("rh_pat_-{}", &rest[1..]),
            format!("RH_PAT_{rest}"),
        ] {
            assert_eq!(Secret::parse(&bad), None, "{bad}");
        }
        assert_eq!(format!("{a:?}"), "Secret(***)");
    }

    #[test]
    fn only_bearer_tokens_of_the_hub_count() {
        let with = |value: &'static str| {
            let mut headers = HeaderMap::new();
            headers.insert(header::AUTHORIZATION, HeaderValue::from_static(value));
            bearer(&headers).map(str::to_owned)
        };
        assert_eq!(bearer(&HeaderMap::new()), None);
        assert_eq!(with("Bearer rh_pat_abc").as_deref(), Some("rh_pat_abc"));
        assert_eq!(with("bearer  rh_pat_abc ").as_deref(), Some("rh_pat_abc"));
        // A proxy's credentials stay with it; the cookie decides.
        assert_eq!(with("Basic dXNlcjpwYXNz"), None);
        assert_eq!(with("Bearer eyJhbGciOiJIUzI1NiJ9"), None);
        assert_eq!(with("rh_pat_abc"), None);
    }

    #[test]
    fn the_reach_leaves_out_credentials_and_sign_in() {
        let (get, put, post, patch, delete) = (
            Method::GET,
            Method::PUT,
            Method::POST,
            Method::PATCH,
            Method::DELETE,
        );
        for (method, route) in [
            (&get, "/auth/me"),
            (&Method::HEAD, "/auth/me"),
            (&get, "/auth/log"),
            (&put, "/auth/me/avatar/color"),
            (&put, "/settings"),
            (&get, "/notifications/stream"),
            (&delete, "/notifications/{id}"),
            (&get, "/search/{slug}"),
            (&get, "/users/{id}/avatar"),
            (&get, "/users"),
            (&post, "/users/bulk"),
            (&get, "/users/{id}"),
            // Whatever the parameter's name.
            (&get, "/users/{user}"),
            (&post, "/users/{id}/lock"),
            (&put, "/users/{id}/apps/{slug}"),
            (&put, "/admin/security"),
            (&patch, "/admin/apps"),
            (&get, "/admin/apps/{slug}/users"),
            (&delete, "/admin/backups/{id}"),
            (&get, "/admin/backups/{id}/download"),
            (&post, "/admin/backups/{id}/restore"),
            (&post, "/invites"),
            (&patch, "/invites/{key}"),
            (&get, "/invites/{key}/link"),
        ] {
            assert!(reaches(method, route), "{method} {route}");
        }
        for (method, route) in [
            // Sign-in, guests and the session of a browser.
            (&post, "/auth/login"),
            (&post, "/auth/logout"),
            (&post, "/auth/totp/setup/confirm"),
            (&post, "/setup/complete"),
            (&post, "/auth/password/forgot"),
            (&get, "/auth/password/reset/{token}"),
            (&post, "/auth/email/confirm"),
            (&get, "/invites/{key}"),
            (&post, "/invites/{key}/accept"),
            (&post, "/invites/{key}/totp/verify"),
            (&get, "/session"),
            (&post, "/push/subscriptions"),
            // Credentials and the account itself.
            (&put, "/auth/password"),
            (&patch, "/auth/me"),
            (&delete, "/auth/me"),
            (&delete, "/auth/me/email"),
            (&get, "/auth/totp/devices"),
            (&post, "/auth/recovery-codes"),
            (&get, "/auth/passkeys"),
            (&get, "/auth/sessions"),
            (&post, "/auth/sessions/revoke-others"),
            (&get, "/auth/tokens"),
            (&post, "/auth/tokens"),
            (&delete, "/auth/tokens/{id}"),
            // Under Administration, but not listed: only the listed methods
            // and routes count. `/users/bulk` has no `GET`, and a route
            // added later beside a listed one (`/users/export` beside
            // `/users/{id}`) is not reached either.
            (&get, "/users/bulk"),
            (&get, "/users/export"),
            (&get, "/admin/not-a-route"),
            (&delete, "/admin/security"),
            (&Method::OPTIONS, "/admin/security"),
            (&get, "/admin/backups/{id}/restore"),
            (&post, "/users"),
            (&get, "/users/{id}/apps"),
            (&get, "/users/{*rest}"),
            // Routes no router has, and odd spellings.
            (&get, "/"),
            (&get, ""),
            (&get, "/admin"),
            (&get, "/admin/"),
            (&get, "/settings/"),
            (&get, "/auth//me"),
            (&get, "auth/me"),
            (&get, "/users//avatar"),
            (&delete, "/notifications/"),
        ] {
            assert!(!reaches(method, route), "{method} {route}");
        }
    }
}
