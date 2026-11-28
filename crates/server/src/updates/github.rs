//! GitHub's releases API: the newest version of a public repository, for the
//! hub's own (`roedylabs/hub`) and for apps whose manifest names
//! `updates.github`. Without a token: one request per source and interval
//! stays far below GitHub's limit for anonymous requests. The list of
//! releases allows comparing by SemVer instead of by date and tells "no
//! release yet" apart from "no such repository".
//!
//! Taken over from Roedy Mail (`crates/server/src/updates/github.rs`)
//! without the token and the summary; the link to the release notes instead.

use reqwest::{
    Client, StatusCode,
    header::{ACCEPT, HeaderMap},
};
use roedy_hub_contract::manifest::is_semver;
use serde::Deserialize;
use url::Url;

use super::{Failure, Release, read_limited};

/// Address of the API, replaceable for tests in `Updates::github_api`.
pub const API: &str = "https://api.github.com/";
/// The newest version is among the latest releases.
const PER_PAGE: usize = 20;
/// Pages read at most while they hold only drafts, pre-releases and other
/// tags.
const MAX_PAGES: usize = 3;
/// Largest response: release notes can be long.
const MAX_BODY: usize = 1024 * 1024;
/// Where release pages live; any other `html_url` is not linked.
const RELEASES: &str = "https://github.com/";

#[derive(Debug, Deserialize)]
struct RawRelease {
    tag_name: String,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

/// The newest release of `repo` (`owner/name`); `None` if there is none
/// yet. GitHub lists releases newest first: the next page is read only while
/// the ones so far hold no stable version, up to [`MAX_PAGES`]. A higher
/// version on a later page is not seen (contract § 8 says so); one request
/// per check is the rule.
pub async fn newest(http: &Client, api: &Url, repo: &str) -> Result<Option<Release>, Failure> {
    let mut releases = Vec::new();
    for number in 1..=MAX_PAGES {
        let page = page(http, api, repo, number).await?;
        let last = page.len() < PER_PAGE;
        releases.extend(page);
        if last || newest_of(&releases).is_some() {
            break;
        }
    }
    Ok(newest_of(&releases))
}

/// One page of releases.
async fn page(
    http: &Client,
    api: &Url,
    repo: &str,
    number: usize,
) -> Result<Vec<RawRelease>, Failure> {
    let url = api
        .join(&format!(
            "repos/{repo}/releases?per_page={PER_PAGE}&page={number}"
        ))
        .map_err(|_| Failure::Invalid)?;
    let response = http
        .get(url)
        .header(ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .await
        .map_err(|error| {
            tracing::debug!(repo, "GitHub not reachable: {error:#}");
            Failure::Unreachable
        })?;
    match response.status() {
        StatusCode::OK => {}
        // Without a token GitHub answers a private repository like a
        // missing one.
        StatusCode::NOT_FOUND | StatusCode::UNAUTHORIZED => return Err(Failure::NotFound),
        StatusCode::TOO_MANY_REQUESTS => return Err(Failure::RateLimited),
        StatusCode::FORBIDDEN if limited(response.headers()) => return Err(Failure::RateLimited),
        StatusCode::FORBIDDEN => return Err(Failure::NotFound),
        status => {
            tracing::debug!(repo, %status, "unexpected response from GitHub");
            return Err(Failure::Unreachable);
        }
    }
    let body = read_limited(response, MAX_BODY).await?;
    serde_json::from_slice(&body).map_err(|error| {
        tracing::debug!(repo, "response from GitHub not readable: {error}");
        Failure::Invalid
    })
}

/// GitHub also reports its rate limit as 403.
fn limited(headers: &HeaderMap) -> bool {
    headers.contains_key("retry-after")
        || headers
            .get("x-ratelimit-remaining")
            .is_some_and(|remaining| remaining == "0")
}

/// The highest version, without drafts, pre-releases and tags that are no
/// version (`v1.2.3` or `1.2.3`).
fn newest_of(releases: &[RawRelease]) -> Option<Release> {
    releases
        .iter()
        .filter(|release| !release.draft && !release.prerelease)
        .filter_map(|release| {
            let tag = release
                .tag_name
                .strip_prefix('v')
                .unwrap_or(&release.tag_name);
            let plain = tag.split_once('+').map_or(tag, |(core, _)| core);
            (is_semver(tag) && !plain.contains('-')).then(|| Release {
                version: tag.to_owned(),
                notes_url: release
                    .html_url
                    .clone()
                    .filter(|url| url.starts_with(RELEASES) && super::is_link(url)),
            })
        })
        .reduce(|best, release| {
            if super::newer(&release.version, &best.version) {
                release
            } else {
                best
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str) -> RawRelease {
        RawRelease {
            tag_name: tag.to_owned(),
            html_url: Some(format!(
                "https://github.com/roedylabs/hub/releases/tag/{tag}"
            )),
            draft: false,
            prerelease: false,
        }
    }

    #[test]
    fn picks_the_highest_version_not_the_first() {
        let newest =
            newest_of(&[release("v0.9.0"), release("v0.10.0"), release("v0.2.1")]).unwrap();
        assert_eq!(newest.version, "0.10.0");
        assert_eq!(
            newest.notes_url.as_deref(),
            Some("https://github.com/roedylabs/hub/releases/tag/v0.10.0")
        );
    }

    #[test]
    fn skips_drafts_prereleases_and_other_tags() {
        let mut draft = release("v9.0.0");
        draft.draft = true;
        let mut pre = release("v8.0.0");
        pre.prerelease = true;
        let newest = newest_of(&[
            draft,
            pre,
            release("v7.0.0-rc.1"),
            release("nightly"),
            release("v01.2.3"),
            release("1.2.4"),
            release("v1.2.3"),
        ]);
        assert_eq!(newest.unwrap().version, "1.2.4");
        assert_eq!(newest_of(&[release("nightly")]), None);
        assert_eq!(newest_of(&[]), None);
    }

    #[test]
    fn links_only_to_github() {
        let mut other = release("v1.0.0");
        other.html_url = Some("https://example.com/notes".into());
        assert_eq!(newest_of(&[other]).unwrap().notes_url, None);
        let mut script = release("v1.0.0");
        script.html_url = Some("javascript:alert(1)".into());
        assert_eq!(newest_of(&[script]).unwrap().notes_url, None);
    }

    #[test]
    fn rate_limit_shows_in_the_headers() {
        let mut headers = HeaderMap::new();
        assert!(!limited(&headers));
        headers.insert("x-ratelimit-remaining", "12".parse().unwrap());
        assert!(!limited(&headers));
        headers.insert("x-ratelimit-remaining", "0".parse().unwrap());
        assert!(limited(&headers));
        let mut headers = HeaderMap::new();
        headers.insert("retry-after", "60".parse().unwrap());
        assert!(limited(&headers));
    }
}
