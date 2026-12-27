//! "Download your data" (Account › Profile): request, state, cancel,
//! download and delete through the API; the job that builds the copies and
//! removes them after seven days; the notice at the bell and by mail; other
//! accounts, locked and removed ones; the limit, the logs and a restore.

mod common;
mod fake_stalwart;

use std::{
    collections::BTreeMap, fs, io::Read as _, net::SocketAddr, path::PathBuf, time::Duration,
};

use axum::{
    Router,
    body::Body,
    extract::connect_info::MockConnectInfo,
    http::{HeaderMap, Method, Request, StatusCode, header},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use common::{CLIENT, Env, PASSWORD, Reply, env};
use fake_stalwart::{MAIL_PASSWORD, MAIL_USER, MailState, Server};
use http_body_util::BodyExt as _;
use jiff::Timestamp;
use roedy_hub_server::{api, app::router, auth::session, data_export, db::repo::users::Role};
use serde_json::{Value, json};
use tower::ServiceExt as _;

/// A 1 × 1 PNG as the profile picture.
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/// An administrator (`anna`) and a user (`max`), both signed in.
struct Team {
    env: Env,
    admin: String,
    user: String,
    anna_id: String,
    max_id: String,
}

async fn team() -> Team {
    let env = env().await;
    let anna_id = env.add_user("anna@example.com", Role::Admin).await;
    let max_id = env.add_user("max@example.com", Role::User).await;
    let admin = env.session_for("anna@example.com").await;
    let user = env.session_for("max@example.com").await;
    Team {
        env,
        admin,
        user,
        anna_id,
        max_id,
    }
}

impl Team {
    async fn admin(&self, method: Method, path: &str, body: Option<Value>) -> Reply {
        self.env.as_user(&self.admin, method, path, body).await
    }
}

/// `{export}` of `GET auth/me/export`.
async fn state(env: &Env, session: &str) -> Value {
    let reply = env
        .as_user(session, Method::GET, "/auth/me/export", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    reply.json()["export"].clone()
}

/// "Request a copy" for the account `id` the page shows.
async fn request(env: &Env, session: &str, id: &str) -> Reply {
    env.as_user(
        session,
        Method::POST,
        "/auth/me/export",
        Some(json!({ "id": id })),
    )
    .await
}

/// "Cancel" or "Delete copy" for the account `id` the page shows.
async fn remove(env: &Env, session: &str, id: &str) -> Reply {
    env.as_user(
        session,
        Method::DELETE,
        "/auth/me/export",
        Some(json!({ "id": id })),
    )
    .await
}

/// One run of the job `data_export`.
async fn build(env: &Env) {
    data_export::run(&env.state).await.unwrap();
}

/// `GET auth/me/export/download` with `session`: status, headers, bytes.
async fn download(env: &Env, session: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
    let request = Request::get("/api/v1/auth/me/export/download")
        .header(api::CSRF_HEADER, "fetch")
        .header(
            header::USER_AGENT,
            "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0",
        )
        .header(header::COOKIE, format!("{}={session}", session::COOKIE))
        .body(Body::empty())
        .unwrap();
    let app: Router =
        router(env.state.clone()).layer(MockConnectInfo(SocketAddr::from((CLIENT, 4711))));
    let response = app.oneshot(request).await.unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, headers, bytes.to_vec())
}

fn dir(env: &Env) -> PathBuf {
    env.tmp.path().join(data_export::DIR)
}

/// The names in the copies' directory, sorted.
fn files(env: &Env) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir(env)) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

/// The ID of the account's copy, from the database.
async fn copy_id(env: &Env, user_id: &str) -> Option<String> {
    let user_id = user_id.to_owned();
    env.sql(move |c| {
        use rusqlite::OptionalExtension as _;
        c.query_row(
            "SELECT id FROM data_exports WHERE user_id = ?1",
            [user_id],
            |r| r.get(0),
        )
        .optional()
    })
    .await
}

/// The files in a ZIP archive by name, unpacked.
fn unzip(zip: &[u8]) -> BTreeMap<String, Vec<u8>> {
    let u16_at = |at: usize| u16::from_le_bytes([zip[at], zip[at + 1]]);
    let u32_at = |at: usize| u32::from_le_bytes(zip[at..at + 4].try_into().unwrap());
    let mut files = BTreeMap::new();
    let mut at = 0;
    while u32_at(at) == 0x0403_4b50 {
        let method = u16_at(at + 8);
        let size = usize::try_from(u32_at(at + 18)).unwrap();
        let name_len = usize::from(u16_at(at + 26));
        let start = at + 30 + name_len + usize::from(u16_at(at + 28));
        let name = String::from_utf8(zip[at + 30..at + 30 + name_len].to_vec()).unwrap();
        let data = &zip[start..start + size];
        let data = match method {
            0 => data.to_vec(),
            8 => {
                let mut out = Vec::new();
                flate2::read::DeflateDecoder::new(data)
                    .read_to_end(&mut out)
                    .unwrap();
                out
            }
            other => panic!("compression {other}"),
        };
        files.insert(name, data);
        at = start + size;
    }
    assert_eq!(u32_at(at), 0x0201_4b50, "the central directory follows");
    files
}

fn json_of(files: &BTreeMap<String, Vec<u8>>, name: &str) -> Value {
    serde_json::from_slice(&files[name]).unwrap_or_else(|_| panic!("{name} is no JSON"))
}

/// Sets the language of the account behind `session` (first change).
async fn speak(env: &Env, session: &str, lang: &str) {
    let reply = env
        .as_user(
            session,
            Method::PUT,
            "/settings",
            Some(json!({ "version": 0, "settings": { "lang": lang } })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
}

#[tokio::test]
async fn request_build_download_and_delete() {
    let t = team().await;
    assert_eq!(state(&t.env, &t.user).await, Value::Null);

    let reply = request(&t.env, &t.user, &t.max_id).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.body);
    let preparing = reply.json()["export"].clone();
    assert_eq!(preparing["state"], "preparing");
    assert!(preparing["requested_at"].is_string());
    assert_eq!(preparing.as_object().unwrap().len(), 2, "{preparing}");
    // Asking again changes nothing.
    let again = request(&t.env, &t.user, &t.max_id).await;
    assert_eq!(again.status, StatusCode::OK, "{}", again.body);
    assert_eq!(again.json()["export"], preparing);
    assert_eq!(state(&t.env, &t.user).await, preparing);
    let (status, _, _) = download(&t.env, &t.user).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    build(&t.env).await;
    let ready = state(&t.env, &t.user).await;
    assert_eq!(ready["state"], "ready", "{ready}");
    assert_eq!(ready["requested_at"], preparing["requested_at"]);
    assert_eq!(ready["file"], "roedy-hub-max-example.zip");
    let ready_at: Timestamp = ready["ready_at"].as_str().unwrap().parse().unwrap();
    let expires_at: Timestamp = ready["expires_at"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        expires_at.duration_since(ready_at).as_secs(),
        7 * 24 * 60 * 60
    );
    let id = copy_id(&t.env, &t.max_id).await.unwrap();
    assert_eq!(files(&t.env), [format!("{id}.zip")]);

    let (status, headers, bytes) = download(&t.env, &t.user).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "application/zip");
    assert_eq!(headers[header::CACHE_CONTROL], "no-store");
    assert_eq!(
        headers[header::CONTENT_DISPOSITION],
        "attachment; filename=\"roedy-hub-max-example.zip\"; \
         filename*=UTF-8''roedy-hub-max-example.zip"
    );
    assert_eq!(Some(bytes.len() as u64), ready["size"].as_u64());
    let names: Vec<String> = unzip(&bytes).into_keys().collect();
    assert_eq!(
        names,
        [
            "log.json",
            "notifications.json",
            "profile.json",
            "security.json",
            "settings.json"
        ]
    );

    let reply = remove(&t.env, &t.user, &t.max_id).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json(), json!({ "export": null }));
    assert_eq!(state(&t.env, &t.user).await, Value::Null);
    assert!(files(&t.env).is_empty());
    let (status, _, _) = download(&t.env, &t.user).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Deleting again is no error and no entry.
    let reply = remove(&t.env, &t.user, &t.max_id).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);

    let actions: Vec<String> = t
        .env
        .audit_actions()
        .await
        .into_iter()
        .filter(|action| action.starts_with("auth.export"))
        .collect();
    assert_eq!(
        actions,
        [
            "auth.export_request",
            "auth.export_download",
            "auth.export_delete"
        ]
    );
}

#[tokio::test]
async fn a_new_request_replaces_the_copy_and_cancelling_stops_it() {
    let t = team().await;
    request(&t.env, &t.user, &t.max_id).await;
    build(&t.env).await;
    let first = copy_id(&t.env, &t.max_id).await.unwrap();

    // A second request: the ready copy and its file go at once.
    let reply = request(&t.env, &t.user, &t.max_id).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.body);
    assert_eq!(reply.json()["export"]["state"], "preparing");
    let second = copy_id(&t.env, &t.max_id).await.unwrap();
    assert_ne!(first, second);
    assert!(files(&t.env).is_empty());

    // Cancelled before the job ran: nothing is built, nothing announced.
    let reply = remove(&t.env, &t.user, &t.max_id).await;
    assert_eq!(reply.json(), json!({ "export": null }));
    let notices = t.env.count("notifications").await;
    build(&t.env).await;
    assert!(files(&t.env).is_empty());
    assert_eq!(state(&t.env, &t.user).await, Value::Null);
    assert_eq!(t.env.count("notifications").await, notices);

    let actions: Vec<String> = t
        .env
        .audit_actions()
        .await
        .into_iter()
        .filter(|action| action.starts_with("auth.export"))
        .collect();
    assert_eq!(
        actions,
        [
            "auth.export_request",
            "auth.export_request",
            "auth.export_cancel"
        ]
    );
}

#[tokio::test]
async fn the_copy_holds_the_account_without_secrets() {
    let t = team().await;
    let token = t
        .env
        .as_user(
            &t.user,
            Method::POST,
            "/auth/tokens",
            Some(json!({ "name": "Script", "password": PASSWORD })),
        )
        .await;
    assert_eq!(token.status, StatusCode::CREATED, "{}", token.body);
    let token = token.json()["token"].as_str().unwrap().to_owned();
    let secret = t.env.add_device(&t.max_id, "Pixel").await;
    let picture = t
        .env
        .as_user(
            &t.user,
            Method::PUT,
            "/auth/me/avatar",
            Some(json!({ "image": PNG, "id": t.max_id })),
        )
        .await;
    assert_eq!(picture.status, StatusCode::OK, "{}", picture.body);
    let mode = t
        .env
        .as_user(
            &t.user,
            Method::PUT,
            "/settings",
            Some(json!({ "version": 0, "settings": { "mode": "dark" } })),
        )
        .await;
    assert_eq!(mode.status, StatusCode::OK, "{}", mode.body);

    request(&t.env, &t.user, &t.max_id).await;
    build(&t.env).await;
    let (status, _, bytes) = download(&t.env, &t.user).await;
    assert_eq!(status, StatusCode::OK);
    let files = unzip(&bytes);

    let profile = json_of(&files, "profile.json");
    assert_eq!(profile["id"], t.max_id.as_str());
    assert_eq!(profile["email"], "max@example.com");
    assert_eq!(profile["display_name"], "Max Example");
    assert_eq!(profile["role"], "user");
    assert_eq!(profile["profile_picture"], "profile-picture.png");
    assert_eq!(profile["apps"], json!([]));
    assert!(profile["created_at"].is_string() && profile["password_changed_at"].is_string());
    let png = STANDARD.decode(PNG.split_once(',').unwrap().1).unwrap();
    assert_eq!(files["profile-picture.png"], png);

    let settings = json_of(&files, "settings.json");
    assert_eq!(settings["settings"]["mode"], "dark");
    assert_eq!(settings["notification_channels"], json!([]));

    let security = json_of(&files, "security.json");
    assert_eq!(security["authenticator_apps"][0]["name"], "Pixel");
    assert_eq!(security["access_tokens"][0]["name"], "Script");
    assert_eq!(security["passkeys"], json!([]));
    let sessions = security["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 1);
    assert!(sessions[0].get("current").is_none(), "{}", sessions[0]);
    assert_eq!(sessions[0]["ip"], "203.0.x.x");
    assert_eq!(sessions[0]["device"], "Firefox on Linux");

    let log = json_of(&files, "log.json");
    let actions: Vec<&str> = log["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["action"].as_str().unwrap())
        .collect();
    assert!(actions.contains(&"auth.export_request"), "{actions:?}");
    assert!(actions.contains(&"auth.token_create"), "{actions:?}");
    let bell = json_of(&files, "notifications.json");
    assert!(bell["notifications"].is_array(), "{bell}");
    assert!(bell.get("session").is_none(), "{bell}");

    // No secret, hash or code in any file.
    let text: String = files
        .iter()
        .filter(|(name, _)| name.ends_with(".json"))
        .map(|(_, data)| String::from_utf8(data.clone()).unwrap())
        .collect();
    let base32 = totp_rs::Secret::from(secret).to_base32();
    for secret in [
        "$argon2",
        "password_hash",
        "token_hash",
        "rh_pat_",
        token.as_str(),
        base32.as_str(),
        t.user.as_str(),
        "203.0.113.7",
    ] {
        assert!(!text.contains(secret), "{secret} in the copy");
    }
}

#[tokio::test]
async fn nobody_reaches_another_accounts_copy() {
    let t = team().await;
    request(&t.env, &t.user, &t.max_id).await;
    build(&t.env).await;
    let id = copy_id(&t.env, &t.max_id).await.unwrap();
    // The API never names the copy's ID: there is nothing to guess.
    let reply = t
        .env
        .as_user(&t.user, Method::GET, "/auth/me/export", None)
        .await;
    assert!(!reply.body.contains(&id), "{}", reply.body);

    // Anna sees, downloads and deletes only her own copy: none.
    assert_eq!(state(&t.env, &t.admin).await, Value::Null);
    let (status, _, _) = download(&t.env, &t.admin).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let reply = remove(&t.env, &t.admin, &t.anna_id).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    // Another account's ID in the body changes nothing.
    let reply = request(&t.env, &t.admin, &t.max_id).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(reply.error(), "account_mismatch");
    let reply = remove(&t.env, &t.user, &t.anna_id).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(reply.error(), "account_mismatch");
    assert_eq!(copy_id(&t.env, &t.anna_id).await, None);
    assert_eq!(state(&t.env, &t.user).await["state"], "ready");
    // Without a session nothing at all.
    for path in ["/auth/me/export", "/auth/me/export/download"] {
        let reply = t.env.request(Method::GET, path, None, &[]).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{path}");
    }
    // Only the hub reads the file.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let mode = |path: PathBuf| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(dir(&t.env)), 0o700);
        assert_eq!(mode(dir(&t.env).join(format!("{id}.zip"))), 0o600);
    }
    let (status, _, _) = download(&t.env, &t.user).await;
    assert_eq!(status, StatusCode::OK);
}

/// Moves the account's copy in time: ready at `ready`, expiring at `expires`
/// (SQLite modifiers from now, such as `-6 days`).
async fn age(env: &Env, user_id: &str, ready: &'static str, expires: &'static str) {
    let user_id = user_id.to_owned();
    env.sql(move |c| {
        c.execute(
            "UPDATE data_exports SET \
                 ready_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?2), \
                 expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?3) \
             WHERE user_id = ?1",
            (user_id, ready, expires),
        )
    })
    .await;
}

#[tokio::test]
async fn a_copy_is_gone_after_seven_days() {
    let t = team().await;
    request(&t.env, &t.user, &t.max_id).await;
    request(&t.env, &t.admin, &t.anna_id).await;
    build(&t.env).await;
    // Six days later: one day left.
    for id in [&t.max_id, &t.anna_id] {
        age(&t.env, id, "-6 days", "+1 days").await;
    }
    build(&t.env).await;
    assert_eq!(state(&t.env, &t.user).await["state"], "ready");
    assert_eq!(files(&t.env).len(), 2);

    // Seven days: gone for the page at once.
    for id in [&t.max_id, &t.anna_id] {
        age(&t.env, id, "-7 days", "-1 seconds").await;
    }
    assert_eq!(state(&t.env, &t.user).await, Value::Null);
    assert_eq!(state(&t.env, &t.admin).await, Value::Null);
    let (status, _, _) = download(&t.env, &t.user).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // "Delete" on a page still showing it: no error, the file goes.
    let reply = remove(&t.env, &t.admin, &t.anna_id).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json(), json!({ "export": null }));
    assert_eq!(files(&t.env).len(), 1);
    // The job removes the rest.
    build(&t.env).await;
    assert!(files(&t.env).is_empty());
    assert_eq!(t.env.count("data_exports").await, 0);
    // Expiry is no step of the person's: no entry.
    let actions = t.env.audit_actions().await;
    assert!(
        !actions.iter().any(|action| action == "auth.export_delete"),
        "{actions:?}"
    );
}

#[tokio::test]
async fn locked_and_removed_accounts_lose_their_copy() {
    let t = team().await;
    let eva_id = t.env.add_user("eva@example.com", Role::User).await;
    let eva = t.env.session_for("eva@example.com").await;
    request(&t.env, &t.user, &t.max_id).await;
    request(&t.env, &eva, &eva_id).await;
    build(&t.env).await;
    assert_eq!(files(&t.env).len(), 2);

    // Max asks for a new one, then is locked before the job runs.
    request(&t.env, &t.user, &t.max_id).await;
    let reply = t
        .admin(Method::POST, &format!("/users/{}/lock", t.max_id), None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(copy_id(&t.env, &t.max_id).await, None);
    let reply = t
        .admin(Method::DELETE, &format!("/users/{eva_id}"), None)
        .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    assert_eq!(copy_id(&t.env, &eva_id).await, None);

    let notices = t.env.count("notifications").await;
    build(&t.env).await;
    assert!(files(&t.env).is_empty());
    assert_eq!(t.env.count("data_exports").await, 0);
    assert_eq!(t.env.count("notifications").await, notices);

    // Unlocked, the copy does not come back.
    let reply = t
        .admin(Method::POST, &format!("/users/{}/unlock", t.max_id), None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let max = t.env.session_for("max@example.com").await;
    assert_eq!(state(&t.env, &max).await, Value::Null);
}

/// Waits for the mail to `to` with `subject` (sent in the background).
async fn mail(fake: &Server, to: &str, subject: &str) -> Value {
    for _ in 0..300 {
        let sent: Vec<Value> = fake
            .mail()
            .sent_to(to)
            .into_iter()
            .filter(|mail| mail["subject"] == subject)
            .cloned()
            .collect();
        if let [mail] = sent.as_slice() {
            return mail.clone();
        }
        assert!(sent.len() < 2, "more than one mail {subject:?}");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("no mail {subject:?} to {to}: {:?}", fake.mail().submitted);
}

/// The bell's notice about the copy.
async fn notice(env: &Env, session: &str, title: &str) -> Value {
    let bell = env
        .as_user(session, Method::GET, "/notifications", None)
        .await
        .json();
    bell["notifications"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["title"] == title)
        .cloned()
        .unwrap_or_else(|| panic!("no notice {title:?}: {bell}"))
}

#[tokio::test]
async fn a_ready_copy_is_announced_at_the_bell_and_by_mail() {
    let t = team().await;
    let fake = Server::start().await;
    t.env
        .configure_mail(&fake.url, MAIL_USER, MAIL_PASSWORD)
        .await;
    request(&t.env, &t.user, &t.max_id).await;
    build(&t.env).await;

    let sent = mail(&fake, "max@example.com", "A copy of your data is ready").await;
    let text = MailState::text(&sent);
    assert!(text.contains("File: roedy-hub-max-example.zip"), "{text}");
    assert!(text.contains("Available until: "), "{text}");
    assert!(
        text.contains("https://app.example.com/hub/account/profile?show=data"),
        "{text}"
    );
    let notice = notice(&t.env, &t.user, "A copy of your data is ready").await;
    assert_eq!(notice["topic"], "security");
    assert_eq!(notice["link"], "/hub/account/profile?show=data");
    assert_eq!(notice["read"], false);
    let body = notice["body"].as_str().unwrap();
    assert!(
        body.starts_with("Available until ") && body.ends_with('.'),
        "{body}"
    );
}

/// Without a sending account the copy is ready all the same, and the bell
/// says so (here in German).
#[tokio::test]
async fn without_system_mail_only_the_bell_announces_it() {
    let t = team().await;
    speak(&t.env, &t.user, "de").await;
    request(&t.env, &t.user, &t.max_id).await;
    build(&t.env).await;

    assert_eq!(state(&t.env, &t.user).await["state"], "ready");
    let notice = notice(&t.env, &t.user, "Eine Kopie Ihrer Daten ist fertig").await;
    assert_eq!(notice["link"], "/hub/account/profile?show=data");
    let body = notice["body"].as_str().unwrap();
    assert!(body.starts_with("Verfügbar bis "), "{body}");
}

#[tokio::test]
async fn every_step_is_in_the_logs_in_both_languages() {
    let t = team().await;
    request(&t.env, &t.user, &t.max_id).await;
    build(&t.env).await;
    let (status, _, _) = download(&t.env, &t.user).await;
    assert_eq!(status, StatusCode::OK);
    remove(&t.env, &t.user, &t.max_id).await;
    request(&t.env, &t.user, &t.max_id).await;
    remove(&t.env, &t.user, &t.max_id).await;

    // The own log: every step, under Profile, with the session's browser.
    let log = t
        .env
        .as_user(&t.user, Method::GET, "/auth/log", None)
        .await
        .json();
    let own: Vec<(&str, &str)> = log["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|entry| entry["action"].as_str().unwrap().starts_with("auth.export"))
        .map(|entry| {
            assert_eq!(entry["device"]["label"], "Firefox on Linux", "{entry}");
            (
                entry["action"].as_str().unwrap(),
                entry["cat"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        own,
        [
            ("auth.export_cancel", "prof"),
            ("auth.export_request", "prof"),
            ("auth.export_delete", "prof"),
            ("auth.export_download", "prof"),
            ("auth.export_request", "prof"),
        ]
    );

    // Administration's audit log, in English and in German.
    let acts = |page: &Value| -> Vec<String> {
        page["entries"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|entry| entry["cat"] == "login")
            .map(|entry| entry["act"].as_str().unwrap().to_owned())
            .filter(|act| act.contains("copy") || act.contains("Kopie"))
            .collect()
    };
    let page = t.admin(Method::GET, "/admin/audit", None).await.json();
    assert_eq!(
        acts(&page),
        [
            " canceled the request for a copy of their data",
            " requested a copy of their data",
            " deleted a copy of their data",
            " downloaded a copy of their data",
            " requested a copy of their data",
        ]
    );
    speak(&t.env, &t.admin, "de").await;
    let page = t.admin(Method::GET, "/admin/audit", None).await.json();
    assert_eq!(
        acts(&page),
        [
            " hat die Anforderung einer Kopie der eigenen Daten abgebrochen",
            " hat eine Kopie der eigenen Daten angefordert",
            " hat eine Kopie der eigenen Daten gelöscht",
            " hat eine Kopie der eigenen Daten heruntergeladen",
            " hat eine Kopie der eigenen Daten angefordert",
        ]
    );
}

#[tokio::test]
async fn at_most_five_new_copies_an_hour() {
    let t = team().await;
    for n in 0..5 {
        let reply = request(&t.env, &t.user, &t.max_id).await;
        assert_eq!(reply.status, StatusCode::ACCEPTED, "{n}: {}", reply.body);
        // Asking again while it is being prepared does not count, and past
        // the limit (the fifth round) it still answers with that copy.
        let again = request(&t.env, &t.user, &t.max_id).await;
        assert_eq!(again.status, StatusCode::OK, "{n}: {}", again.body);
        assert_eq!(again.json()["export"]["state"], "preparing");
        remove(&t.env, &t.user, &t.max_id).await;
    }
    let reply = request(&t.env, &t.user, &t.max_id).await;
    assert_eq!(
        reply.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        reply.body
    );
    assert_eq!(reply.error(), "rate_limited");
    assert!(reply.header("retry-after").is_some());
    assert_eq!(state(&t.env, &t.user).await, Value::Null);
    // Another account has its own five.
    let reply = request(&t.env, &t.admin, &t.anna_id).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.body);
}

#[tokio::test]
async fn the_job_matches_copies_and_files() {
    let t = team().await;
    request(&t.env, &t.user, &t.max_id).await;
    build(&t.env).await;
    // After a restore with the hub stopped: a copy whose file is gone and a
    // file that belongs to no copy; also a work file left by a crash.
    let id = copy_id(&t.env, &t.max_id).await.unwrap();
    fs::remove_file(dir(&t.env).join(format!("{id}.zip"))).unwrap();
    let stray = "0123456789abcdef0123456789abcdef";
    fs::write(dir(&t.env).join(format!("{stray}.zip")), "old").unwrap();
    fs::write(dir(&t.env).join(format!(".tmp-{stray}")), "half").unwrap();
    // The download finds no file and leaves the copy to the job.
    let (status, _, _) = download(&t.env, &t.user).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    build(&t.env).await;
    assert!(files(&t.env).is_empty());
    assert_eq!(state(&t.env, &t.user).await, Value::Null);
}

#[tokio::test]
async fn a_restore_keeps_the_live_copies() {
    let t = team().await;
    // Max's first copy is in the backup's database, its file is not.
    request(&t.env, &t.user, &t.max_id).await;
    build(&t.env).await;
    let first = copy_id(&t.env, &t.max_id).await.unwrap();
    let backup = t.admin(Method::POST, "/admin/backups", None).await;
    assert_eq!(backup.status, StatusCode::CREATED, "{}", backup.body);
    let backup = backup.json()["id"].as_str().unwrap().to_owned();
    // Since then a new copy replaced it, and Anna asked for one.
    request(&t.env, &t.user, &t.max_id).await;
    build(&t.env).await;
    request(&t.env, &t.admin, &t.anna_id).await;
    let second = copy_id(&t.env, &t.max_id).await.unwrap();
    assert_ne!(first, second);

    for on in [true, false] {
        if !on {
            let reply = t
                .admin(
                    Method::POST,
                    &format!("/admin/backups/{backup}/restore"),
                    None,
                )
                .await;
            assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        }
        let reply = t
            .admin(Method::PUT, "/admin/maintenance", Some(json!({ "on": on })))
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }
    // The live copies stay as they are: Max's second one with its file,
    // Anna's request, which the job builds.
    assert_eq!(copy_id(&t.env, &t.max_id).await, Some(second.clone()));
    let anna = copy_id(&t.env, &t.anna_id).await.unwrap();
    assert_eq!(state(&t.env, &t.admin).await["state"], "preparing");
    build(&t.env).await;
    let mut expected = vec![format!("{anna}.zip"), format!("{second}.zip")];
    expected.sort();
    assert_eq!(files(&t.env), expected);
    let max = t.env.session_for("max@example.com").await;
    let (status, _, bytes) = download(&t.env, &max).await;
    assert_eq!(status, StatusCode::OK);
    assert!(unzip(&bytes).contains_key("profile.json"));
    assert_eq!(state(&t.env, &t.admin).await["state"], "ready");
}
