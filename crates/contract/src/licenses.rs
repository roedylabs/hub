//! The licences of an app (contract § 7.3): an app with `licenses` in its
//! manifest answers `GET /<slug>/_roedy/v1/licenses` with the list of what it
//! ships that others wrote, with the licence texts. The hub asks for it when
//! an administrator opens the list on the app's page, without an identity: it
//! is the same for everyone and nothing secret.

/// Path of the request below the app's prefix (`/<slug>`).
pub const PATH: &str = "/_roedy/v1/licenses";
/// Longest list, in bytes.
pub const MAX_LEN: usize = 4 * 1024 * 1024;
