//! Sign-in to the hub account: passwords, sessions, the second factor
//! (authenticator apps, recovery codes), passkeys, personal access tokens
//! and the extractors for handlers.

pub mod access_token;
pub mod challenge;
pub mod device;
pub mod email;
pub mod extract;
pub mod password;
pub mod policy;
pub mod recovery;
pub mod session;
pub mod totp;
pub mod webauthn;

pub use extract::{AdminUser, AnySession, CurrentUser, NamedUser};
pub use session::AuthUser;
