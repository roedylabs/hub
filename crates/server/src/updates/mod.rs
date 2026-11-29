//! Update check: the hub's own releases and the paired apps' (docs/ops.md ›
//! Update check, contract § 8 `updates`).
//!
//! - The hub asks [`github`] for `roedylabs/hub`; an app's manifest may
//!   name a GitHub repository or a release [`feed`]. Several installations
//!   with the same source share one request. Requests carry nothing about
//!   the instance: no host name, no counts, no token, no cookies, the
//!   user agent is `Roedy-Hub` without a version.
//! - The job `update_check` asks every source whose last check is older
//!   than `ROEDY_UPDATE_CHECK_INTERVAL` (the hub's and those of the paired
//!   apps that are switched on); Administration › Updates asks all of them
//!   at once ("Check now"). `ROEDY_UPDATE_CHECK=off` sends no request at
//!   all.
//! - The result per source is in `update_sources`; a failed check keeps the
//!   version found before. Each new version that someone is behind on gets
//!   one entry `updates.available` in the audit log.
//!
//! Taken over in parts from Roedy Mail (`crates/server/src/updates`): the
//! GitHub query; without the schedule, the token, the notices for everyone
//! and the notifications (milestone 10).

pub mod feed;
pub mod github;

use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};

use anyhow::Context as _;
use jiff::{SignedDuration, Timestamp};
use roedy_hub_contract::{UpdateSource, compare_semver, manifest::Texts};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::json;
use url::Url;

use crate::{
    app::AppState,
    apps,
    config::Config,
    db::{
        self,
        repo::{
            apps::{self as apps_repo, Status},
            audit_log::{self, Category, Entry},
            update_sources::{self, Row},
        },
    },
    notifications,
    stalwart::outbound,
};

/// The installed version of the hub.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// The hub's own releases.
pub const HUB_REPOSITORY: &str = "roedylabs/hub";
/// The hub's name in the list and the audit log.
const HUB_NAME: &str = "Roedy Hub";
/// Without the version: requests say nothing about the instance.
const USER_AGENT: &str = "Roedy-Hub";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const TIMEOUT: Duration = Duration::from_secs(10);
/// Longest link to release notes.
const MAX_LINK: usize = 512;

/// What the update check needs at run time (`AppState::updates`).
pub struct Updates {
    /// `ROEDY_UPDATE_CHECK`.
    pub enabled: bool,
    /// `ROEDY_UPDATE_CHECK_INTERVAL`.
    pub interval: Duration,
    /// GitHub's API ([`github::API`]); tests put a fake there.
    pub github_api: Url,
    /// Client for GitHub; it follows `HTTPS_PROXY`.
    pub http: reqwest::Client,
    /// Client for the apps' feeds: public addresses only, no proxy.
    pub feed_http: reqwest::Client,
    /// Feeds must point to public addresses; only tests turn it off.
    pub public_only: bool,
    /// One check at a time (the job and "Check now").
    running: tokio::sync::Mutex<()>,
}

impl Updates {
    pub fn new(config: &Config) -> anyhow::Result<Self> {
        Ok(Self {
            enabled: config.update_check,
            interval: config.update_check_interval,
            github_api: Url::parse(github::API).context("GitHub API address")?,
            http: client_builder()
                .build()
                .context("HTTP client for the update check not created")?,
            feed_http: outbound::public_only(client_builder())
                .build()
                .context("HTTP client for release feeds not created")?,
            public_only: true,
            running: tokio::sync::Mutex::new(()),
        })
    }
}

fn client_builder() -> reqwest::ClientBuilder {
    // As in `stalwart::http_client`: ring for the whole process.
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
}

/// The newest version of a source with its release notes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Release {
    pub version: String,
    pub notes_url: Option<String>,
}

/// Why a check failed; the code is in `update_sources.reason` and
/// `GET admin/updates`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// No such repository or feed (or not public).
    NotFound,
    /// The source limits requests.
    RateLimited,
    /// Not reachable, timed out or an unexpected status.
    Unreachable,
    /// The answer is not what the contract describes.
    Invalid,
    /// A feed's address is not `https` or points to a non-public network.
    Blocked,
}

impl Failure {
    pub fn code(self) -> &'static str {
        match self {
            Self::NotFound => "not_found",
            Self::RateLimited => "rate_limited",
            Self::Unreachable => "unreachable",
            Self::Invalid => "invalid",
            Self::Blocked => "blocked",
        }
    }

    /// Passes on its own; the others need someone to act.
    fn temporary(self) -> bool {
        matches!(self, Self::RateLimited | Self::Unreachable)
    }
}

/// Reads at most `max` bytes of the body; a larger one is
/// [`Failure::Invalid`].
async fn read_limited(mut response: reqwest::Response, max: usize) -> Result<Vec<u8>, Failure> {
    if response
        .content_length()
        .is_some_and(|length| length > max as u64)
    {
        return Err(Failure::Invalid);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| Failure::Unreachable)? {
        if body.len() + chunk.len() > max {
            return Err(Failure::Invalid);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// A link to release notes the page may show: `https`, short, without
/// spaces or control characters.
fn is_link(url: &str) -> bool {
    url.len() <= MAX_LINK
        && url.starts_with("https://")
        && !url.chars().any(|c| c.is_control() || c.is_whitespace())
        && Url::parse(url).is_ok_and(|url| url.host().is_some())
}

/// Whether `version` is newer than `than` by SemVer precedence; anything
/// that is no SemVer version is never newer.
pub fn newer(version: &str, than: &str) -> bool {
    compare_semver(version, than) == Some(std::cmp::Ordering::Greater)
}

/// Key of a source in `update_sources`. GitHub's names ignore case.
pub fn key(source: &UpdateSource) -> String {
    match source {
        UpdateSource::Github(repo) => format!("github:{}", repo.to_ascii_lowercase()),
        UpdateSource::Url(url) => format!("url:{url}"),
    }
}

/// Where people find the releases of a source.
fn source_url(source: &UpdateSource) -> String {
    match source {
        UpdateSource::Github(repo) => format!("https://github.com/{repo}/releases"),
        UpdateSource::Url(url) => url.clone(),
    }
}

/// An app in the list: the hub itself has none.
#[derive(Debug, Clone)]
pub struct AppRef {
    pub id: String,
    pub slug: String,
    pub icon: String,
    pub enabled: bool,
}

/// Something with a version: the hub or a paired app.
#[derive(Debug, Clone)]
pub struct Product {
    pub app: Option<AppRef>,
    pub name: Texts,
    pub version: String,
    pub source: Option<UpdateSource>,
}

impl Product {
    /// Its source is checked: the hub, and apps that are switched on.
    fn checked(&self) -> bool {
        self.app.as_ref().is_none_or(|app| app.enabled)
    }

    fn name_en(&self) -> &str {
        roedy_hub_contract::manifest::text_in(&self.name, "en")
    }
}

/// The hub, then the paired apps in their order.
pub fn products(conn: &Connection) -> anyhow::Result<Vec<Product>> {
    let hub = Product {
        app: None,
        name: [("en", HUB_NAME), ("de", HUB_NAME)]
            .map(|(lang, name)| (lang.to_owned(), name.to_owned()))
            .into(),
        version: VERSION.to_owned(),
        source: Some(UpdateSource::Github(HUB_REPOSITORY.to_owned())),
    };
    let apps = apps_repo::list(conn)?
        .into_iter()
        .filter(|app| app.status == Status::Paired)
        .filter_map(|app| {
            let enabled = app.enabled();
            let manifest = app.manifest?;
            Some(Product {
                app: Some(AppRef {
                    icon: apps::icon_url(&app.slug, &manifest),
                    id: app.id,
                    slug: app.slug,
                    enabled,
                }),
                name: manifest.name,
                version: manifest.version,
                source: manifest.updates,
            })
        });
    Ok(std::iter::once(hub).chain(apps).collect())
}

/// Whether a source's last check is older than `interval`.
fn due(row: Option<&Row>, now: Timestamp, interval: Duration) -> bool {
    next_check(row, interval).is_none_or(|next| next <= now)
}

/// When a source is next due; `None` before its first check.
fn next_check(row: Option<&Row>, interval: Duration) -> Option<Timestamp> {
    let checked: Timestamp = row?.checked_at.as_deref()?.parse().ok()?;
    let interval = SignedDuration::try_from(interval).ok()?;
    checked.checked_add(interval).ok()
}

/// Asks one source.
async fn fetch(updates: &Updates, source: &UpdateSource) -> Result<Option<Release>, Failure> {
    match source {
        UpdateSource::Github(repo) => {
            github::newest(&updates.http, &updates.github_api, repo).await
        }
        UpdateSource::Url(url) => feed::newest(&updates.feed_http, url, updates.public_only)
            .await
            .map(Some),
    }
}

/// Checks the sources that are due (all of them with `all`) and records the
/// results; returns how many it asked. Nothing while the check is off.
pub async fn check(state: &AppState, all: bool) -> anyhow::Result<usize> {
    let updates = state.updates.clone();
    if !updates.enabled {
        return Ok(0);
    }
    let _running = updates.running.lock().await;
    let interval = updates.interval;
    let now = Timestamp::now();
    let due_sources = db::call(&state.db, move |conn| {
        let known = update_sources::all(conn)?;
        let mut seen = HashSet::new();
        Ok(products(conn)?
            .into_iter()
            .filter(Product::checked)
            .filter_map(|product| product.source)
            .filter(|source| seen.insert(key(source)))
            .filter(|source| all || due(known.get(&key(source)), now, interval))
            .collect::<Vec<_>>())
    })
    .await?;
    let mut results = Vec::with_capacity(due_sources.len());
    // One after the other: a handful of small requests.
    for source in due_sources {
        let result = fetch(&updates, &source).await;
        match result {
            Err(failure) if failure.temporary() => {
                tracing::info!(
                    source = key(&source),
                    reason = failure.code(),
                    "update check failed"
                );
            }
            Err(failure) => {
                tracing::warn!(
                    source = key(&source),
                    reason = failure.code(),
                    "update check failed"
                );
            }
            Ok(_) => {}
        }
        results.push((source, result));
    }
    let count = results.len();
    let reached: Vec<String> = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        let at = Timestamp::now().to_string();
        let mut reached = Vec::new();
        for (source, result) in &results {
            reached.extend(record(&tx, source, result.clone(), &at)?);
        }
        let keep: Vec<String> = products(&tx)?
            .iter()
            .filter_map(|product| product.source.as_ref().map(key))
            .collect();
        update_sources::retain(&tx, &keep)?;
        tx.commit()?;
        Ok(reached)
    })
    .await?;
    for admin in reached {
        state.notifier.changed(&admin);
    }
    Ok(count)
}

/// Records the result of a check of `source` and reports a new version once
/// per version: per product that is behind on it, in the audit log and to
/// the administrators (`notifications::update_available`, topic `updates`).
/// Returns the administrators whose bell got it, for waking their streams
/// after the commit.
pub fn record(
    conn: &Connection,
    source: &UpdateSource,
    result: Result<Option<Release>, Failure>,
    at: &str,
) -> anyhow::Result<Vec<String>> {
    let key = key(source);
    let release = match result {
        Ok(release) => release,
        Err(failure) => {
            update_sources::failed(conn, &key, failure.code(), at)?;
            return Ok(Vec::new());
        }
    };
    let (latest, notes) = release.map_or((None, None), |r| (Some(r.version), r.notes_url));
    update_sources::succeeded(conn, &key, latest.as_deref(), notes.as_deref(), at)?;
    let Some(latest) = latest else {
        return Ok(Vec::new());
    };
    let notified = update_sources::all(conn)?
        .remove(&key)
        .and_then(|row| row.notified_version);
    if notified.is_some_and(|notified| !newer(&latest, &notified)) {
        return Ok(Vec::new());
    }
    let behind: Vec<Product> = products(conn)?
        .into_iter()
        .filter(|product| product.source.as_ref().is_some_and(|s| self::key(s) == key))
        .filter(|product| newer(&latest, &product.version))
        .collect();
    let mut reached = Vec::new();
    for product in &behind {
        let target = product.app.as_ref().map_or("hub", |app| app.slug.as_str());
        audit_log::insert(
            conn,
            &Entry::new(Category::System, "updates.available")
                .target(target)
                .details(json!({ "name": product.name_en(), "version": latest })),
        )?;
        for admin in notifications::update_available(conn, &product.name, &latest)? {
            if !reached.contains(&admin) {
                reached.push(admin);
            }
        }
    }
    if !behind.is_empty() {
        update_sources::set_notified(conn, &key, &latest)?;
    }
    Ok(reached)
}

/// A newer version of an app (`GET admin/apps` › `update`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Available {
    pub latest: String,
    pub notes_url: Option<String>,
}

/// The apps that are behind, by ID.
pub fn available_by_app(conn: &Connection) -> anyhow::Result<HashMap<String, Available>> {
    let known = update_sources::all(conn)?;
    Ok(products(conn)?
        .into_iter()
        .filter_map(|product| {
            let row = known.get(&key(product.source.as_ref()?))?;
            let latest = row.latest.as_ref().filter(|l| newer(l, &product.version))?;
            Some((
                product.app?.id,
                Available {
                    latest: latest.clone(),
                    notes_url: row.notes_url.clone(),
                },
            ))
        })
        .collect())
}

/// One row of Administration › Updates.
#[derive(Debug, Serialize)]
pub struct Item {
    /// `hub` or `app`.
    pub kind: &'static str,
    pub slug: Option<String>,
    pub name: Texts,
    pub icon: Option<String>,
    /// `false` for an app that is switched off: its source is not checked.
    pub enabled: bool,
    pub version: String,
    pub source: Option<UpdateSource>,
    /// Where people find the releases.
    pub source_url: Option<String>,
    pub latest: Option<String>,
    pub available: bool,
    pub notes_url: Option<String>,
    pub checked_at: Option<String>,
    /// Why the last check failed.
    pub reason: Option<String>,
}

/// Administration › Updates (`GET admin/updates`).
#[derive(Debug, Serialize)]
pub struct View {
    pub enabled: bool,
    pub interval_hours: u64,
    /// The most recent check of a source in the list.
    pub checked_at: Option<String>,
    /// When the job checks next; `null` while the check is off.
    pub next_at: Option<String>,
    /// Items with a newer version.
    pub available: usize,
    pub items: Vec<Item>,
}

pub fn view(conn: &Connection, updates: &Updates, now: Timestamp) -> anyhow::Result<View> {
    let known = update_sources::all(conn)?;
    let products = products(conn)?;
    let mut next: Option<Timestamp> = None;
    let mut checked_at: Option<&str> = None;
    for product in products.iter().filter(|p| p.checked()) {
        let Some(source) = &product.source else {
            continue;
        };
        let row = known.get(&key(source));
        let at = next_check(row, updates.interval).unwrap_or(now);
        next = Some(next.map_or(at, |next| next.min(at)));
        if let Some(at) = row.and_then(|row| row.checked_at.as_deref()) {
            checked_at = Some(checked_at.map_or(at, |last| last.max(at)));
        }
    }
    let checked_at = checked_at.map(str::to_owned);
    let items: Vec<Item> = products
        .into_iter()
        .map(|product| {
            let row = product.source.as_ref().and_then(|s| known.get(&key(s)));
            let latest = row.and_then(|row| row.latest.clone());
            Item {
                kind: if product.app.is_some() { "app" } else { "hub" },
                slug: product.app.as_ref().map(|app| app.slug.clone()),
                icon: product.app.as_ref().map(|app| app.icon.clone()),
                enabled: product.app.as_ref().is_none_or(|app| app.enabled),
                available: latest
                    .as_deref()
                    .is_some_and(|latest| newer(latest, &product.version)),
                latest,
                notes_url: row.and_then(|row| row.notes_url.clone()),
                checked_at: row.and_then(|row| row.checked_at.clone()),
                reason: row.and_then(|row| row.reason.clone()),
                source_url: product.source.as_ref().map(source_url),
                source: product.source,
                name: product.name,
                version: product.version,
            }
        })
        .collect();
    Ok(View {
        enabled: updates.enabled,
        interval_hours: updates.interval.as_secs() / 3600,
        checked_at,
        // A missed date does not lie in the past: the job catches up at once.
        next_at: next
            .filter(|_| updates.enabled)
            .map(|at| at.max(now).to_string()),
        available: items.iter().filter(|item| item.available).count(),
        items,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;
    use crate::db::repo::{
        apps::tests::manifest,
        notifications as bell,
        users::{
            Role,
            tests::{add, conn},
        },
    };

    fn release(version: &str) -> Option<Release> {
        Some(Release {
            version: version.to_owned(),
            notes_url: Some(format!("https://example.com/{version}")),
        })
    }

    fn hub() -> UpdateSource {
        UpdateSource::Github(HUB_REPOSITORY.into())
    }

    fn reported(conn: &Connection) -> Vec<Value> {
        let mut statement = conn
            .prepare("SELECT details FROM audit_log WHERE action = 'updates.available' ORDER BY id")
            .unwrap();
        statement
            .query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(|details| serde_json::from_str(&details.unwrap()).unwrap())
            .collect()
    }

    /// Pairs an app named `Example` at version 1.0.0 with `source`.
    fn pair(conn: &Connection, slug: &str, source: Option<UpdateSource>) {
        let id = apps_repo::insert(conn, slug, &format!("http://{slug}.test:8080")).unwrap();
        let mut manifest = manifest();
        manifest.updates = source;
        let mut secret_hash = [0; 32];
        secret_hash[..slug.len()].copy_from_slice(slug.as_bytes());
        apps_repo::pair(conn, &id, &manifest, &secret_hash).unwrap();
    }

    #[test]
    fn versions_compare_as_semver() {
        assert!(newer("0.10.0", "0.9.9"));
        assert!(newer("1.0.0", "1.0.0-rc.1"));
        assert!(!newer("0.7.0", "0.7.0"));
        assert!(!newer("unreadable", "0.7.0"));
        assert!(!newer("0.7.0", "unreadable"));
    }

    #[test]
    fn keys_ignore_the_case_of_github_names() {
        assert_eq!(
            key(&UpdateSource::Github("RoedyLabs/Hub".into())),
            "github:roedylabs/hub"
        );
        assert_eq!(
            key(&UpdateSource::Url("https://example.com/Feed".into())),
            "url:https://example.com/Feed"
        );
    }

    #[test]
    fn a_new_version_is_reported_once_per_product_behind() {
        let conn = conn();
        let mail = UpdateSource::Github("roedylabs/mail".into());
        pair(&conn, "mail", Some(mail.clone()));
        pair(
            &conn,
            "mail2",
            Some(UpdateSource::Github("RoedyLabs/Mail".into())),
        );
        pair(&conn, "notes", None);

        let admin = add(&conn, "alex", "alex@example.com", Role::Admin);
        let user = add(&conn, "kim", "kim@example.com", Role::User);

        // Installed 1.0.0: nothing to report.
        assert!(
            record(&conn, &mail, Ok(release("1.0.0")), "t1")
                .unwrap()
                .is_empty()
        );
        assert!(reported(&conn).is_empty());
        // Both installations are behind; the administrator's bell gets one
        // notification each, other users none.
        assert_eq!(
            record(&conn, &mail, Ok(release("1.1.0")), "t2").unwrap(),
            std::slice::from_ref(&admin)
        );
        let shown = bell::list(&conn, &admin, None, 10).unwrap();
        assert_eq!(shown.len(), 2);
        assert_eq!(shown[0].topic, "updates");
        assert_eq!(shown[0].link.as_deref(), Some("/admin/updates"));
        assert!(shown[0].body.as_deref().unwrap().contains("1.1.0"));
        assert!(bell::list(&conn, &user, None, 10).unwrap().is_empty());
        assert_eq!(
            reported(&conn),
            [
                json!({ "name": "Example", "version": "1.1.0" }),
                json!({ "name": "Example", "version": "1.1.0" }),
            ]
        );
        // The same version again, an older one, a failure: nothing new.
        record(&conn, &mail, Ok(release("1.1.0")), "t3").unwrap();
        record(&conn, &mail, Ok(release("1.0.5")), "t4").unwrap();
        record(&conn, &mail, Err(Failure::RateLimited), "t5").unwrap();
        assert_eq!(reported(&conn).len(), 2);
        record(&conn, &mail, Ok(release("1.2.0")), "t6").unwrap();
        assert_eq!(reported(&conn).len(), 4);

        let available = available_by_app(&conn).unwrap();
        assert_eq!(available.len(), 2);
        assert!(available.values().all(|a| a.latest == "1.2.0"));
    }

    #[test]
    fn the_view_lists_the_hub_and_the_paired_apps() {
        let conn = conn();
        pair(
            &conn,
            "mail",
            Some(UpdateSource::Url(
                "https://updates.example.com/m.json".into(),
            )),
        );
        pair(&conn, "notes", None);
        apps_repo::insert(&conn, "pending", "http://pending.test:8080").unwrap();
        let updates = Updates::new(&Config::default()).unwrap();
        let now: Timestamp = "2026-11-28T10:00:00Z".parse().unwrap();

        let shown = super::view(&conn, &updates, now).unwrap();
        let slugs: Vec<_> = shown.items.iter().map(|i| i.slug.as_deref()).collect();
        assert_eq!(slugs, [None, Some("mail"), Some("notes")]);
        assert_eq!(shown.items[0].version, VERSION);
        assert_eq!(
            shown.items[0].source_url.as_deref(),
            Some("https://github.com/roedylabs/hub/releases")
        );
        // Nothing checked yet: due right away.
        assert_eq!(shown.checked_at, None);
        assert_eq!(shown.next_at.as_deref(), Some("2026-11-28T10:00:00Z"));

        record(
            &conn,
            &hub(),
            Ok(release("999.0.0")),
            "2026-11-28T09:00:00Z",
        )
        .unwrap();
        record(
            &conn,
            &UpdateSource::Url("https://updates.example.com/m.json".into()),
            Err(Failure::Blocked),
            "2026-11-28T09:30:00Z",
        )
        .unwrap();
        let shown = super::view(&conn, &updates, now).unwrap();
        assert_eq!(shown.available, 1);
        assert!(shown.items[0].available);
        assert_eq!(shown.items[1].reason.as_deref(), Some("blocked"));
        assert_eq!(shown.items[2].source_url, None);
        assert_eq!(shown.checked_at.as_deref(), Some("2026-11-28T09:30:00Z"));
        assert_eq!(shown.next_at.as_deref(), Some("2026-11-29T09:00:00Z"));

        let off = Updates {
            enabled: false,
            ..Updates::new(&Config::default()).unwrap()
        };
        assert_eq!(super::view(&conn, &off, now).unwrap().next_at, None);
    }

    #[test]
    fn due_after_the_interval() {
        let now: Timestamp = "2026-11-28T10:00:00Z".parse().unwrap();
        let day = Duration::from_secs(86_400);
        let row = |at: &str| Row {
            checked_at: Some(at.into()),
            ..Row::default()
        };
        assert!(due(None, now, day));
        assert!(due(Some(&Row::default()), now, day));
        assert!(due(Some(&row("2026-11-27T10:00:00Z")), now, day));
        assert!(!due(Some(&row("2026-11-27T10:00:01Z")), now, day));
        assert!(due(Some(&row("garbage")), now, day));
    }

    #[test]
    fn links_are_https_only() {
        assert!(is_link(
            "https://github.com/roedylabs/hub/releases/tag/v1.0.0"
        ));
        assert!(!is_link("http://example.com/"));
        assert!(!is_link("javascript:alert(1)"));
        assert!(!is_link("https://exa mple.com/"));
        assert!(!is_link(&format!(
            "https://example.com/{}",
            "a".repeat(600)
        )));
    }
}
