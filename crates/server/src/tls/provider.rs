//! The cryptography behind every TLS connection of the hub: rustls with
//! ring. Everything that needs a provider gets it here.

use rustls::crypto::CryptoProvider;

/// rustls' ring provider with its default suites and key exchange groups.
#[expect(
    deprecated,
    reason = "rustls deprecates ring for its lack of post-quantum algorithms; aws-lc-rs, which \
              has them, needs C tools for cross-compiling and makes the image larger"
)]
pub fn ring() -> CryptoProvider {
    rustls::crypto::ring::default_provider()
}

/// Makes [`ring`] the provider of the whole process; one that is already set
/// stays. To be called before building an HTTP client: with
/// `rustls-no-provider` reqwest brings no cryptography of its own.
pub fn install() {
    let _ = ring().install_default();
}
