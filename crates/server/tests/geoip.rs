//! Places from GeoIP: a sign-in stores the place of its client IP with the
//! session and the audit entry, the session list and the audit log show it
//! in the reader's language, with the attribution of the database; local
//! addresses have none, and without GeoIP nothing changes. The download of
//! DB-IP's database runs against a fake on `127.0.0.1` with a database the
//! test builds from the documentation ranges. No test leaves the machine.

mod common;

use std::{
    net::SocketAddr,
    path::Path,
    sync::{Arc, Mutex},
};

use axum::{
    Router,
    extract::{Path as UrlPath, State},
    http::{HeaderMap, Method, StatusCode, header},
    response::IntoResponse,
    routing::get,
};
use common::{Env, env};
use flate2::{Compression, write::GzEncoder};
use roedy_hub_server::{
    config::{Config, GeoIpMode},
    db,
    db::repo::users::Role,
    geoip::{
        GeoIp, Source,
        download::{self, Edition, Month},
    },
    settings::{self, Language, Settings},
};
use serde_json::{Value, json};
use tokio::net::TcpListener;
use url::Url;

#[allow(dead_code, reason = "each test uses its own part")]
#[path = "../src/geoip/test_db.rs"]
mod test_db;

const NOVEMBER: Month = Month {
    year: 2026,
    month: 11,
};
const DECEMBER: Month = Month {
    year: 2026,
    month: 12,
};

/// GeoIP with the tests' database (`GeoLite2-City`) as an own file.
fn own_file(dir: &Path) -> GeoIp {
    let path = dir.join("GeoLite2-City.mmdb");
    std::fs::write(&path, test_db::sample()).unwrap();
    let config = Config {
        geoip_db: Some(path),
        ..Config::default()
    };
    GeoIp::open(&config).unwrap().unwrap()
}

async fn with_geoip() -> Env {
    let mut env = env().await;
    env.state.geoip = Some(Arc::new(own_file(env.tmp.path())));
    env
}

async fn speak_german(env: &Env, user_id: &str) {
    let id = user_id.to_owned();
    db::call(&env.state.db, move |conn| {
        let german = Settings {
            lang: Language::German,
            ..Settings::default()
        };
        settings::save(conn, &id, 0, &german)?;
        Ok(())
    })
    .await
    .unwrap();
}

/// The entry of the newest sign-in in the audit log.
fn newest_login(page: &Value) -> &Value {
    page["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["act"] == " signed in" || entry["act"] == " hat sich angemeldet")
        .unwrap_or_else(|| panic!("no sign-in: {page}"))
}

#[tokio::test]
async fn sessions_and_audit_log_show_the_place() {
    let env = with_geoip().await;
    let anna = env.add_user("anna@example.com", Role::Admin).await;
    let max = env.add_user("max@example.com", Role::User).await;
    speak_german(&env, &max).await;

    // From 203.0.113.7 (Hamburg in the tests' database).
    let session = env.session_for("max@example.com").await;
    let reply = env
        .as_user(&session, Method::GET, "/auth/sessions", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let body = reply.json();
    assert_eq!(body["sessions"][0]["place"], "Hamburg, Deutschland");
    assert_eq!(body["sessions"][0]["ip"], "203.0.x.x");
    assert_eq!(
        body["place_sources"],
        json!([{ "name": "MaxMind GeoLite2", "url": "https://www.maxmind.com" }])
    );

    // From a private network: no place, the IP address as before.
    let reply = env
        .send(
            [10, 0, 0, 7],
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "max@example.com", "password": common::PASSWORD })),
            &[],
            &[],
        )
        .await;
    let local = reply
        .cookie(roedy_hub_server::auth::session::COOKIE)
        .unwrap();
    let body = env
        .as_user(&local, Method::GET, "/auth/sessions", None)
        .await
        .json();
    let mine = body["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["current"] == true)
        .unwrap();
    assert_eq!(mine["place"], Value::Null);
    assert_eq!(mine["ip"], "10.0.x.x");

    // The audit log in the administrator's language, the place as it was at
    // the sign-in; a failed attempt gets it too.
    let wrong = env.login("max@example.com", "wrong password").await;
    assert_eq!(
        wrong.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        wrong.body
    );
    env.wait_for_audit("auth.login_failed", 1).await;
    let admin = env.session_for("anna@example.com").await;
    let page = env
        .as_user(&admin, Method::GET, "/admin/audit?cat=login", None)
        .await
        .json();
    assert_eq!(newest_login(&page)["meta"], "Hamburg, Germany");
    let failed = page["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["warn"] == true)
        .unwrap_or_else(|| panic!("no failed sign-in: {page}"));
    assert_eq!(failed["meta"], "Hamburg, Germany");
    assert_eq!(page["place_sources"][0]["name"], "MaxMind GeoLite2");
    assert_eq!(page["place_sources"].as_array().unwrap().len(), 1);

    // Stored, not looked up again: without GeoIP the place stays.
    let mut env = env;
    env.state.geoip = None;
    let body = env
        .as_user(&session, Method::GET, "/auth/sessions", None)
        .await
        .json();
    let first = body["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["current"] == true)
        .unwrap();
    assert_eq!(first["place"], "Hamburg, Deutschland");
    // The credit follows the stored place, not the current setting.
    assert_eq!(body["place_sources"][0]["name"], "MaxMind GeoLite2");

    // Another database since: each place keeps its own credit.
    let path = env.tmp.path().join("dbip-city-lite-2026-11.mmdb");
    std::fs::write(&path, test_db::sample_of("DBIP-City-Lite")).unwrap();
    let config = Config {
        geoip_db: Some(path),
        ..Config::default()
    };
    env.state.geoip = Some(Arc::new(GeoIp::open(&config).unwrap().unwrap()));
    let newer = env.session_for("max@example.com").await;
    let body = env
        .as_user(&newer, Method::GET, "/auth/sessions", None)
        .await
        .json();
    let names: Vec<&str> = body["place_sources"]
        .as_array()
        .unwrap()
        .iter()
        .map(|source| source["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["DB-IP", "MaxMind GeoLite2"]);
    let _ = anna;
}

#[tokio::test]
async fn without_geoip_only_the_ip_address() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let session = env.session_for("max@example.com").await;
    let body = env
        .as_user(&session, Method::GET, "/auth/sessions", None)
        .await
        .json();
    assert_eq!(body["sessions"][0]["place"], Value::Null);
    assert_eq!(body["sessions"][0]["ip"], "203.0.x.x");
    assert_eq!(body["place_sources"], json!([]));
}

/// What the fake answers per file and which paths it was asked for.
#[derive(Default)]
struct Fake {
    files: Vec<(String, StatusCode, Vec<u8>)>,
    seen: Vec<(String, HeaderMap)>,
}

type Shared = Arc<Mutex<Fake>>;

async fn file(
    State(fake): State<Shared>,
    UrlPath(name): UrlPath<String>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let mut fake = fake.lock().unwrap();
    fake.seen.push((name.clone(), headers));
    let (status, body) = fake
        .files
        .iter()
        .find(|(file, ..)| *file == name)
        .map_or((StatusCode::NOT_FOUND, Vec::new()), |(_, status, body)| {
            (*status, body.clone())
        });
    (
        status,
        [(header::CONTENT_TYPE, "application/octet-stream")],
        body,
    )
}

async fn start_fake() -> (Shared, SocketAddr) {
    let fake = Shared::default();
    let app = Router::new()
        .route("/free/{name}", get(file))
        .with_state(fake.clone());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (fake, addr)
}

fn gzip(bytes: &[u8]) -> Vec<u8> {
    use std::io::Write as _;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(bytes).unwrap();
    encoder.finish().unwrap()
}

fn serve(fake: &Shared, name: &str, status: StatusCode, body: Vec<u8>) {
    fake.lock().unwrap().files.push((name.into(), status, body));
}

fn dbip(dir: &Path, addr: SocketAddr, edition: Edition) -> GeoIp {
    let mut geoip = GeoIp::new(Source::DbIp {
        edition,
        dir: dir.to_owned(),
    })
    .unwrap();
    geoip.download_url = Url::parse(&format!("http://{addr}/free/")).unwrap();
    geoip
}

fn files(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn downloads_dbip_lite_once_a_month() {
    let (fake, addr) = start_fake().await;
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("geoip");
    std::fs::create_dir(&dir).unwrap();
    let country = gzip(&test_db::sample_of("DBIP-Country-Lite"));
    // November is not out yet: the first download takes October's.
    serve(
        &fake,
        "dbip-country-lite-2026-10.mmdb.gz",
        StatusCode::OK,
        country.clone(),
    );
    let geoip = dbip(&dir, addr, Edition::Country);
    assert_eq!(geoip.place("203.0.113.7".parse().unwrap()), None);
    let fetched = download::update(&geoip, NOVEMBER).await.unwrap();
    assert_eq!(fetched.map(|m| m.to_string()).as_deref(), Some("2026-10"));
    assert_eq!(files(&dir), ["dbip-country-lite-2026-10.mmdb"]);
    let place = geoip.place("203.0.113.7".parse().unwrap()).unwrap();
    assert_eq!(place.name(Language::German), "Hamburg, Deutschland");
    assert_eq!(place.by, Some(roedy_hub_server::geoip::Credit::Dbip));
    {
        let fake = fake.lock().unwrap();
        let asked: Vec<&str> = fake.seen.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(
            asked,
            [
                "dbip-country-lite-2026-11.mmdb.gz",
                "dbip-country-lite-2026-10.mmdb.gz"
            ]
        );
        // Nothing about the instance: a plain user agent, no cookies or
        // tokens.
        let (_, headers) = &fake.seen[0];
        assert_eq!(headers[header::USER_AGENT], "Roedy-Hub");
        assert!(headers.get(header::AUTHORIZATION).is_none());
        assert!(headers.get(header::COOKIE).is_none());
    }

    // Still no November: one request, the October edition stays.
    assert_eq!(download::update(&geoip, NOVEMBER).await.unwrap(), None);
    assert_eq!(fake.lock().unwrap().seen.len(), 3);

    // November's edition replaces it.
    serve(
        &fake,
        "dbip-country-lite-2026-11.mmdb.gz",
        StatusCode::OK,
        country,
    );
    assert_eq!(
        download::update(&geoip, NOVEMBER).await.unwrap(),
        Some(NOVEMBER)
    );
    assert_eq!(files(&dir), ["dbip-country-lite-2026-11.mmdb"]);
    // Then nothing more to fetch this month.
    assert_eq!(download::update(&geoip, NOVEMBER).await.unwrap(), None);
    assert_eq!(fake.lock().unwrap().seen.len(), 4);

    // After a restart the hub uses the file it has.
    let config = Config {
        data_dir: tmp.path().to_owned(),
        geoip: GeoIpMode::Country,
        ..Config::default()
    };
    let reopened = GeoIp::open(&config).unwrap().unwrap();
    assert!(reopened.place("2001:db8::1".parse().unwrap()).is_some());
    assert_eq!(download::update(&reopened, NOVEMBER).await.unwrap(), None);
    assert_eq!(fake.lock().unwrap().seen.len(), 4);
}

#[tokio::test]
async fn a_broken_download_keeps_the_database() {
    let (fake, addr) = start_fake().await;
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().to_owned();
    serve(
        &fake,
        "dbip-city-lite-2026-11.mmdb.gz",
        StatusCode::OK,
        gzip(&test_db::sample_of("DBIP-City-Lite")),
    );
    let geoip = dbip(&dir, addr, Edition::City);
    assert!(download::update(&geoip, NOVEMBER).await.unwrap().is_some());

    // December: not gzip, then gzip without a place database, then an error
    // status. Each fails, leaves no partial file and keeps November's.
    for body in [
        (StatusCode::OK, b"not gzip".to_vec()),
        (StatusCode::OK, gzip(b"not a database")),
        (StatusCode::INTERNAL_SERVER_ERROR, Vec::new()),
    ] {
        fake.lock().unwrap().files.clear();
        serve(&fake, "dbip-city-lite-2026-12.mmdb.gz", body.0, body.1);
        let error = download::update(&geoip, DECEMBER).await.unwrap_err();
        assert!(
            format!("{error:#}").contains("dbip-city-lite-2026-12.mmdb.gz"),
            "{error:#}"
        );
        assert_eq!(files(&dir), ["dbip-city-lite-2026-11.mmdb"]);
        assert!(geoip.place("203.0.113.7".parse().unwrap()).is_some());
    }
}

#[tokio::test]
async fn switching_editions_replaces_the_file() {
    let (fake, addr) = start_fake().await;
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().to_owned();
    serve(
        &fake,
        "dbip-country-lite-2026-11.mmdb.gz",
        StatusCode::OK,
        gzip(&test_db::sample_of("DBIP-Country-Lite")),
    );
    serve(
        &fake,
        "dbip-city-lite-2026-11.mmdb.gz",
        StatusCode::OK,
        gzip(&test_db::sample_of("DBIP-City-Lite")),
    );
    let country = dbip(&dir, addr, Edition::Country);
    download::update(&country, NOVEMBER).await.unwrap();
    let city = dbip(&dir, addr, Edition::City);
    download::update(&city, NOVEMBER).await.unwrap();
    assert_eq!(files(&dir), ["dbip-city-lite-2026-11.mmdb"]);
}
