//! Release feeds: an app whose manifest names `updates.url` publishes its
//! newest version there as `{"version": "1.2.0", "notes": "https://…"}`
//! (contract § 8). The address comes from the app, so the hub only asks
//! public addresses (the SSRF guard of `stalwart::outbound`, checked before
//! the request and again on every connection), follows no redirects, reads
//! at most 64 KiB and gives up after 10 seconds.

use reqwest::{Client, StatusCode, header::ACCEPT};
use roedy_hub_contract::manifest::{MAX_VERSION_LEN, is_semver};
use serde::Deserialize;
use url::Url;

use super::{Failure, Release, read_limited};
use crate::stalwart::outbound::{self, Blocked};

/// Largest feed.
const MAX_BODY: usize = 64 * 1024;

#[derive(Debug, Deserialize)]
struct Feed {
    version: String,
    #[serde(default)]
    notes: Option<String>,
}

/// The version the feed at `url` names. With `public_only` (always, except
/// in tests against a local fake) the address must be `https` and point to
/// public networks only.
pub async fn newest(http: &Client, url: &str, public_only: bool) -> Result<Release, Failure> {
    let url = Url::parse(url).map_err(|_| Failure::Invalid)?;
    if public_only {
        if url.scheme() != "https" {
            return Err(Failure::Blocked);
        }
        outbound::check_public(&url)
            .await
            .map_err(|blocked| match blocked {
                Blocked::Private => Failure::Blocked,
                Blocked::Unresolvable => Failure::Unreachable,
            })?;
    }
    let response = http
        .get(url)
        .header(ACCEPT, "application/json")
        .send()
        .await
        .map_err(|error| {
            tracing::debug!("release feed not reachable: {error:#}");
            Failure::Unreachable
        })?;
    match response.status() {
        StatusCode::OK => {}
        StatusCode::NOT_FOUND | StatusCode::GONE => return Err(Failure::NotFound),
        StatusCode::TOO_MANY_REQUESTS => return Err(Failure::RateLimited),
        // No redirects: the feed's address is the one in the manifest.
        status if status.is_redirection() => return Err(Failure::Invalid),
        status => {
            tracing::debug!(%status, "unexpected response from a release feed");
            return Err(Failure::Unreachable);
        }
    }
    let body = read_limited(response, MAX_BODY).await?;
    parse(&body)
}

/// The feed's version and the link to its notes, if it is an `https`
/// address.
fn parse(body: &[u8]) -> Result<Release, Failure> {
    let feed: Feed = serde_json::from_slice(body).map_err(|_| Failure::Invalid)?;
    if feed.version.len() > MAX_VERSION_LEN || !is_semver(&feed.version) {
        return Err(Failure::Invalid);
    }
    Ok(Release {
        version: feed.version,
        notes_url: feed.notes.filter(|notes| super::is_link(notes)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_version_and_notes() {
        let release =
            parse(br#"{"version": "1.2.0", "notes": "https://example.com/1.2", "x": 1}"#).unwrap();
        assert_eq!(release.version, "1.2.0");
        assert_eq!(
            release.notes_url.as_deref(),
            Some("https://example.com/1.2")
        );
        let release =
            parse(br#"{"version": "2.0.0-rc.1", "notes": "javascript:alert(1)"}"#).unwrap();
        assert_eq!(release.version, "2.0.0-rc.1");
        assert_eq!(release.notes_url, None);
    }

    #[test]
    fn rejects_what_is_no_version() {
        for body in [
            &br#"{"version": "v1.2.0"}"#[..],
            br#"{"version": 1}"#,
            br#"{}"#,
            br#"[]"#,
            b"<html>",
        ] {
            assert_eq!(parse(body), Err(Failure::Invalid));
        }
    }

    /// What the manifest accepts (`is_update_url`), the feed client can
    /// parse; what it rejects for its host, the URL parser rejects too.
    #[test]
    fn the_contract_and_the_url_parser_agree() {
        use roedy_hub_contract::manifest::is_update_url;
        for url in [
            "https://updates.example.com/app.json",
            "https://example.com:8443/feed?app=mail",
            "https://192.0.2.1/x",
            "https://[2001:db8::1]:8443/feed.json",
            "https://updates.example.com./app.json",
            "https://192.0.2.1./x",
        ] {
            assert!(is_update_url(url), "{url}");
            assert!(Url::parse(url).is_ok_and(|u| u.host().is_some()), "{url}");
        }
        for url in [
            "https://256.256.256.256/feed.json",
            "https://256.256.256.256./feed.json",
            "https://example.com:abc/feed.json",
            "https://example.com:65536/feed.json",
            "https://[not-an-ip]/feed.json",
        ] {
            assert!(!is_update_url(url), "{url}");
            assert!(Url::parse(url).is_err(), "{url}");
        }
    }

    #[tokio::test]
    async fn only_https_and_public_addresses() {
        let http = super::super::client_builder().build().unwrap();
        for url in ["http://example.com/feed.json", "ftp://example.com/x"] {
            assert_eq!(
                newest(&http, url, true).await,
                Err(Failure::Blocked),
                "{url}"
            );
        }
        for url in [
            "https://127.0.0.1/feed.json",
            "https://10.0.0.1/feed.json",
            "https://[::1]/feed.json",
        ] {
            assert_eq!(
                newest(&http, url, true).await,
                Err(Failure::Blocked),
                "{url}"
            );
        }
    }
}
