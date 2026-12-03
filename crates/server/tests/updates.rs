//! Update check against a fake GitHub API and a fake release feed on
//! `127.0.0.1`: what the requests carry, the job's interval, "Check now",
//! failures that keep the version found before, the audit log, the apps'
//! list and `ROEDY_UPDATE_CHECK=off`. No test leaves the machine.

mod common;

use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, Method, StatusCode},
    response::IntoResponse,
    routing::get,
};
use common::{Env, env};
use roedy_hub_contract::{Manifest, UpdateSource};
use roedy_hub_server::{
    config::Config,
    db::repo::{apps, users::Role},
    updates::{self, Updates},
};
use serde_json::{Value, json};
use tokio::net::TcpListener;
use url::Url;

/// What the fake answers and what it saw.
#[derive(Default)]
struct Fake {
    /// Per repository (`owner/name`) or `feed`: status and body.
    answers: Vec<(String, StatusCode, Value)>,
    /// Per request: the path and the headers the hub sent.
    seen: Vec<(String, HeaderMap)>,
}

type Shared = Arc<Mutex<Fake>>;

impl Fake {
    fn answer(&self, key: &str) -> (StatusCode, Value) {
        self.answers
            .iter()
            .rev()
            .find(|(k, ..)| k == key)
            .map_or((StatusCode::NOT_FOUND, json!({})), |(_, status, body)| {
                (*status, body.clone())
            })
    }
}

/// Answers `owner/name#<page>` if given, else `owner/name` for every page.
async fn releases(
    State(fake): State<Shared>,
    Path((owner, name)): Path<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let mut fake = fake.lock().unwrap();
    fake.seen
        .push((format!("/repos/{owner}/{name}/releases"), headers));
    let page = query.get("page").map_or("1", String::as_str);
    let paged = format!("{owner}/{name}#{page}");
    let key = if fake.answers.iter().any(|(k, ..)| *k == paged) {
        paged
    } else {
        format!("{owner}/{name}")
    };
    let (status, body) = fake.answer(&key);
    (status, Json(body))
}

async fn feed(State(fake): State<Shared>, headers: HeaderMap) -> impl IntoResponse {
    let mut fake = fake.lock().unwrap();
    fake.seen.push(("/feed.json".into(), headers));
    let (status, body) = fake.answer("feed");
    (status, Json(body))
}

async fn start_fake() -> (Shared, SocketAddr) {
    let fake = Shared::default();
    let app = Router::new()
        .route("/repos/{owner}/{name}/releases", get(releases))
        .route("/feed.json", get(feed))
        .with_state(fake.clone());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (fake, addr)
}

fn release(tag: &str) -> Value {
    json!({
        "tag_name": tag,
        "html_url": format!("https://github.com/roedylabs/hub/releases/tag/{tag}"),
        "draft": false,
        "prerelease": false,
        "body": "- **server:** Something new",
    })
}

struct Setup {
    env: Env,
    fake: Shared,
    addr: SocketAddr,
    admin: String,
    user: String,
}

/// The hub with the check pointed at the fake, an administrator and a user.
async fn setup(config: &Config) -> Setup {
    let (fake, addr) = start_fake().await;
    let mut env = env().await;
    let mut checker = Updates::new(config).unwrap();
    checker.github_api = Url::parse(&format!("http://{addr}/")).unwrap();
    // The fake listens on a loopback address, which the guard refuses.
    checker.public_only = false;
    checker.feed_http = checker.http.clone();
    env.state.updates = Arc::new(checker);
    env.add_user("anna@example.com", Role::Admin).await;
    env.add_user("max@example.com", Role::User).await;
    let admin = env.session_for("anna@example.com").await;
    let user = env.session_for("max@example.com").await;
    Setup {
        env,
        fake,
        addr,
        admin,
        user,
    }
}

impl Setup {
    fn answer(&self, key: &str, status: StatusCode, body: Value) {
        self.fake
            .lock()
            .unwrap()
            .answers
            .push((key.into(), status, body));
    }

    fn seen(&self) -> Vec<String> {
        self.fake
            .lock()
            .unwrap()
            .seen
            .iter()
            .map(|(path, _)| path.clone())
            .collect()
    }

    /// Pairs an app at version 1.0.0 with `source` directly in the
    /// database.
    async fn pair(&self, slug: &'static str, source: Option<UpdateSource>) {
        self.env
            .sql(move |conn| {
                let id = apps::insert(conn, slug, &format!("http://{slug}.test:8080")).unwrap();
                let mut manifest = Manifest::parse(&roedy_hub_example::manifest()).unwrap();
                manifest.version = "1.0.0".into();
                manifest.updates = source;
                let mut secret_hash = [0; 32];
                secret_hash[..slug.len()].copy_from_slice(slug.as_bytes());
                apps::pair(conn, &id, &manifest, &secret_hash).unwrap();
                Ok(())
            })
            .await;
    }

    async fn check_now(&self) -> common::Reply {
        self.env
            .as_user(&self.admin, Method::POST, "/admin/updates/check", None)
            .await
    }

    async fn view(&self) -> Value {
        let reply = self
            .env
            .as_user(&self.admin, Method::GET, "/admin/updates", None)
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        reply.json()
    }
}

#[tokio::test]
async fn only_administrators_see_and_check() {
    let s = setup(&Config::default()).await;
    for (method, path) in [
        (Method::GET, "/admin/updates"),
        (Method::POST, "/admin/updates/check"),
    ] {
        let signed_out = s.env.request(method.clone(), path, None, &[]).await;
        assert_eq!(signed_out.status, StatusCode::UNAUTHORIZED, "{path}");
        let user = s.env.as_user(&s.user, method.clone(), path, None).await;
        assert_eq!(user.status, StatusCode::FORBIDDEN, "{path}");
    }
    assert!(s.seen().is_empty());
}

#[tokio::test]
async fn the_hub_and_the_apps_are_checked_without_instance_data() {
    let s = setup(&Config::default()).await;
    s.answer(
        "roedylabs/hub",
        StatusCode::OK,
        json!([
            release("v999.0.0"),
            release("v1000.0.0-rc.1"),
            release("v0.0.1")
        ]),
    );
    s.answer("roedylabs/mail", StatusCode::OK, json!([release("v1.1.0")]));
    s.answer(
        "feed",
        StatusCode::OK,
        json!({ "version": "1.0.0", "notes": "https://notes.example.com/1.0.0" }),
    );
    s.pair("mail", Some(UpdateSource::Github("roedylabs/mail".into())))
        .await;
    // A second installation of the same app shares the request.
    s.pair("mail2", Some(UpdateSource::Github("RoedyLabs/Mail".into())))
        .await;
    let feed_url = format!("http://{}/feed.json", s.addr);
    s.pair("notes", Some(UpdateSource::Url(feed_url.clone())))
        .await;
    s.pair("plain", None).await;

    let before = s.view().await;
    assert_eq!(before["enabled"], true);
    assert_eq!(before["interval_hours"], 24);
    assert_eq!(before["checked_at"], Value::Null);
    assert_eq!(before["available"], 0);
    assert_eq!(before["items"].as_array().unwrap().len(), 5);
    assert!(s.seen().is_empty(), "GET reads only the database");

    let reply = s.check_now().await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let view = reply.json();
    let mut seen = s.seen();
    seen.sort();
    assert_eq!(
        seen,
        [
            "/feed.json",
            "/repos/roedylabs/hub/releases",
            "/repos/roedylabs/mail/releases",
        ]
    );
    for (_, headers) in &s.fake.lock().unwrap().seen {
        assert_eq!(headers["user-agent"], "Roedy-Hub");
        for header in ["cookie", "authorization", "referer", "x-forwarded-for"] {
            assert!(!headers.contains_key(header), "{header}");
        }
    }

    let items = view["items"].as_array().unwrap();
    let hub = &items[0];
    assert_eq!(hub["kind"], "hub");
    assert_eq!(hub["version"], updates::VERSION);
    assert_eq!(hub["latest"], "999.0.0");
    assert_eq!(hub["available"], true);
    assert_eq!(
        hub["notes_url"],
        "https://github.com/roedylabs/hub/releases/tag/v999.0.0"
    );
    assert_eq!(hub["source"], json!({ "github": "roedylabs/hub" }));
    let by_slug = |slug: &str| {
        items
            .iter()
            .find(|item| item["slug"] == slug)
            .unwrap()
            .clone()
    };
    assert_eq!(by_slug("mail")["latest"], "1.1.0");
    assert_eq!(by_slug("mail2")["available"], true);
    assert_eq!(by_slug("notes")["latest"], "1.0.0");
    assert_eq!(by_slug("notes")["available"], false);
    assert_eq!(
        by_slug("notes")["notes_url"],
        "https://notes.example.com/1.0.0"
    );
    assert_eq!(by_slug("plain")["source"], Value::Null);
    assert_eq!(by_slug("plain")["checked_at"], Value::Null);
    assert_eq!(view["available"], 3);
    assert!(view["checked_at"].is_string());

    // Audit: "Check now" and one entry per product behind.
    let actions = s.env.audit_actions().await;
    assert_eq!(
        actions
            .iter()
            .filter(|a| a.as_str() == "updates.available")
            .count(),
        3
    );
    assert!(actions.iter().any(|a| a == "updates.check"));

    // Administration › Apps shows the newer version.
    let apps = s
        .env
        .as_user(&s.admin, Method::GET, "/admin/apps", None)
        .await
        .json();
    let app = |slug: &str| {
        apps["apps"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["slug"] == slug)
            .unwrap()
            .clone()
    };
    assert_eq!(
        app("mail")["update"],
        json!({ "latest": "1.1.0", "notes_url": "https://github.com/roedylabs/hub/releases/tag/v1.1.0" })
    );
    assert_eq!(app("notes")["update"], Value::Null);

    // Checking again reports nothing twice.
    s.check_now().await;
    let actions = s.env.audit_actions().await;
    assert_eq!(
        actions
            .iter()
            .filter(|a| a.as_str() == "updates.available")
            .count(),
        3
    );
}

#[tokio::test]
async fn the_job_waits_for_the_interval() {
    let s = setup(&Config::default()).await;
    s.answer("roedylabs/hub", StatusCode::OK, json!([release("v0.0.1")]));
    assert_eq!(updates::check(&s.env.state, false).await.unwrap(), 1);
    // Within the interval: no request, also after a restart.
    assert_eq!(updates::check(&s.env.state, false).await.unwrap(), 0);
    assert_eq!(s.seen().len(), 1);
    // A newly paired app is due at once, the hub not.
    s.answer("roedylabs/mail", StatusCode::OK, json!([]));
    s.pair("mail", Some(UpdateSource::Github("roedylabs/mail".into())))
        .await;
    assert_eq!(updates::check(&s.env.state, false).await.unwrap(), 1);
    assert_eq!(s.seen().last().unwrap(), "/repos/roedylabs/mail/releases");
    let view = s.view().await;
    assert!(view["next_at"].is_string());
    // No release yet: checked, nothing found, no failure.
    let mail = &view["items"][1];
    assert_eq!(mail["latest"], Value::Null);
    assert_eq!(mail["reason"], Value::Null);
    assert!(mail["checked_at"].is_string());
}

#[tokio::test]
async fn later_pages_are_read_while_only_pre_releases_come() {
    let s = setup(&Config::default()).await;
    let pre: Vec<Value> = (0..20)
        .map(|i| release(&format!("v1000.0.0-rc.{i}")))
        .collect();
    s.answer("roedylabs/hub#1", StatusCode::OK, json!(pre));
    s.answer(
        "roedylabs/hub#2",
        StatusCode::OK,
        json!([release("v999.0.0"), release("v998.0.0")]),
    );
    s.answer(
        "roedylabs/hub#3",
        StatusCode::OK,
        json!([release("v2000.0.0")]),
    );
    let view = s.check_now().await.json();
    assert_eq!(view["items"][0]["latest"], "999.0.0");
    // Page 2 is short and holds a stable version: no third request.
    assert_eq!(s.seen().len(), 2);
}

#[tokio::test]
async fn a_failure_keeps_the_version_found_before() {
    let s = setup(&Config::default()).await;
    s.answer(
        "roedylabs/hub",
        StatusCode::OK,
        json!([release("v999.0.0")]),
    );
    s.check_now().await;
    s.answer(
        "roedylabs/hub",
        StatusCode::FORBIDDEN,
        json!({ "message": "API rate limit exceeded" }),
    );
    // GitHub's rate limit as 403 with the header.
    let view = s.check_now().await.json();
    let hub = &view["items"][0];
    assert_eq!(hub["latest"], "999.0.0");
    assert_eq!(hub["available"], true);
    // Without `x-ratelimit-remaining: 0` a 403 means no access.
    assert_eq!(hub["reason"], "not_found");

    s.answer("roedylabs/hub", StatusCode::OK, json!("not a list"));
    let view = s.check_now().await.json();
    assert_eq!(view["items"][0]["reason"], "invalid");
    assert_eq!(view["items"][0]["latest"], "999.0.0");
}

#[tokio::test]
async fn feeds_follow_the_contract() {
    let s = setup(&Config::default()).await;
    s.answer("roedylabs/hub", StatusCode::OK, json!([]));
    let feed_url = format!("http://{}/feed.json", s.addr);
    s.pair("notes", Some(UpdateSource::Url(feed_url))).await;
    for (status, body, reason) in [
        (StatusCode::OK, json!({ "version": "v2" }), "invalid"),
        (StatusCode::NOT_FOUND, json!({}), "not_found"),
        (StatusCode::TOO_MANY_REQUESTS, json!({}), "rate_limited"),
        (StatusCode::BAD_GATEWAY, json!({}), "unreachable"),
    ] {
        s.answer("feed", status, body);
        let view = s.check_now().await.json();
        assert_eq!(view["items"][1]["reason"], reason, "{status}");
    }

    // With the guard on, as in production, a loopback feed is refused
    // before any request.
    let mut guarded = Updates::new(&Config::default()).unwrap();
    guarded.github_api = Url::parse(&format!("http://{}/", s.addr)).unwrap();
    let mut env = s.env;
    env.state.updates = Arc::new(guarded);
    let requests = s.fake.lock().unwrap().seen.len();
    updates::check(&env.state, true).await.unwrap();
    let reply = env
        .as_user(&s.admin, Method::GET, "/admin/updates", None)
        .await
        .json();
    assert_eq!(reply["items"][1]["reason"], "blocked");
    // Only the hub's own request reached the fake.
    assert_eq!(s.fake.lock().unwrap().seen.len(), requests + 1);
}

#[tokio::test]
async fn switched_off_it_sends_nothing() {
    let config = Config {
        update_check: false,
        update_check_interval: Duration::from_secs(12 * 3600),
        ..Config::default()
    };
    let s = setup(&config).await;
    s.pair("mail", Some(UpdateSource::Github("roedylabs/mail".into())))
        .await;
    let reply = s.check_now().await;
    assert_eq!(reply.status, StatusCode::CONFLICT);
    assert_eq!(reply.error(), "updates_off");
    assert_eq!(updates::check(&s.env.state, true).await.unwrap(), 0);
    let view = s.view().await;
    assert_eq!(view["enabled"], false);
    assert_eq!(view["interval_hours"], 12);
    assert_eq!(view["next_at"], Value::Null);
    assert_eq!(view["items"][1]["version"], "1.0.0");
    assert!(s.seen().is_empty());
}

#[tokio::test]
async fn switched_off_apps_are_not_checked() {
    let s = setup(&Config::default()).await;
    s.answer("roedylabs/hub", StatusCode::OK, json!([]));
    s.pair("mail", Some(UpdateSource::Github("roedylabs/mail".into())))
        .await;
    s.env
        .sql(|conn| {
            conn.execute(
                "UPDATE apps SET disabled_at = '2026-11-28T00:00:00Z' WHERE slug = 'mail'",
                [],
            )
        })
        .await;
    s.check_now().await;
    assert_eq!(s.seen(), ["/repos/roedylabs/hub/releases"]);
    let view = s.view().await;
    assert_eq!(view["items"][1]["enabled"], false);
}
