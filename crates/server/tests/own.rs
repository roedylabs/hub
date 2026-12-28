//! What the pages under Account do for the own account: the log (Log), the
//! avatar (Profile), codes checked against the chosen authenticator app
//! (Security), and the administrators' notification topics (Notifications).

mod common;

use axum::http::{Method, StatusCode};
use common::{CLIENT, Env, PASSWORD, Reply, code, env};
use roedy_hub_server::{auth::session, db::repo::users::Role};
use serde_json::{Value, json};

/// A 1 × 1 PNG as a data URL.
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

fn actions(log: &Value) -> Vec<&str> {
    log["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["action"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn the_own_log_shows_the_account_and_hides_the_administrator() {
    let env = env().await;
    let admin_id = env.add_user("anna@example.com", Role::Admin).await;
    let max_id = env.add_user("max@example.com", Role::User).await;
    let admin = env.session_for("anna@example.com").await;
    // A blocked attempt from another browser, then the sign-in.
    let wrong = env
        .send(
            [203, 0, 113, 9],
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "max@example.com", "password": "wrong" })),
            &[],
            &[(
                "user-agent",
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1",
            )],
        )
        .await;
    assert_eq!(wrong.error(), "invalid_credentials", "{}", wrong.body);
    env.wait_for_audit("auth.login_failed", 1).await;
    let max = env.session_for("max@example.com").await;
    // Two changes of the settings within minutes: one entry with both fields.
    for (version, change) in [
        (0, json!({ "font_size": "large" })),
        (1, json!({ "mode": "dark" })),
    ] {
        let reply = env
            .as_user(
                &max,
                Method::PUT,
                "/settings",
                Some(json!({ "version": version, "settings": change })),
            )
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }
    // The administrator makes Max an administrator and locks nobody else.
    let role = env
        .as_user(
            &admin,
            Method::PATCH,
            &format!("/users/{max_id}"),
            Some(json!({ "role": "admin" })),
        )
        .await;
    assert_eq!(role.status, StatusCode::OK, "{}", role.body);

    let log = env.as_user(&max, Method::GET, "/auth/log", None).await;
    assert_eq!(log.status, StatusCode::OK, "{}", log.body);
    let log = log.json();
    assert_eq!(log["days"], 90);
    assert_eq!(log["more"], false);
    assert_eq!(
        actions(&log),
        [
            "users.role",
            "settings.change",
            "auth.login",
            "auth.login_failed"
        ]
    );
    let entries = log["entries"].as_array().unwrap();
    // The administrator stays anonymous.
    assert_eq!(entries[0]["by_admin"], true);
    assert_eq!(entries[0]["cat"], "sec");
    assert!(entries[0]["device"].is_null() && entries[0]["ip"].is_null());
    assert_eq!(entries[0]["details"]["role"], "admin");
    assert!(
        entries[0]["details"]
            .get("name")
            .is_none_or(|n| n != "Anna Example")
    );
    // One entry for both settings, with the session's browser.
    assert_eq!(entries[1]["cat"], "set");
    assert_eq!(entries[1]["details"]["keys"], json!(["font_size", "mode"]));
    assert_eq!(entries[1]["device"]["label"], "Firefox on Linux");
    assert_eq!(entries[2]["unknown"], false);
    // The blocked attempt: from a device that never got in.
    assert_eq!(entries[3]["bad"], true);
    assert_eq!(entries[3]["unknown"], true);
    assert_eq!(entries[3]["device"]["kind"], "mobile");
    assert_eq!(entries[3]["ip"], "203.0.x.x");

    // The administrator's own log has their sign-in, not what they did to Max.
    let theirs = env
        .as_user(&admin, Method::GET, "/auth/log", None)
        .await
        .json();
    assert_eq!(actions(&theirs), ["auth.login"]);
    assert!(!theirs.to_string().contains(&max_id));
    let _ = admin_id;
    assert_eq!(
        env.request(Method::GET, "/auth/log", None, &[])
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn the_avatar_has_a_photo_and_a_colour() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    env.add_user("eva@example.com", Role::User).await;
    let max = env.session_for("max@example.com").await;
    let eva = env.session_for("eva@example.com").await;

    let reply = env
        .as_user(
            &max,
            Method::PUT,
            "/auth/me/avatar",
            Some(json!({ "image": PNG, "id": id })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let photo = reply.json()["avatar"]["photo"].as_str().unwrap().to_owned();
    assert!(
        photo.starts_with(&format!("/api/v1/users/{id}/avatar?v=")),
        "{photo}"
    );
    let session = env
        .as_user(&max, Method::GET, "/session", None)
        .await
        .json();
    assert_eq!(session["user"]["avatar"]["photo"], photo);
    // Every signed-in user sees it; without a session nobody.
    let path = photo.trim_start_matches("/api/v1");
    let seen = env.as_user(&eva, Method::GET, path, None).await;
    assert_eq!(seen.status, StatusCode::OK);
    assert_eq!(seen.header("content-type"), Some("image/png"));
    assert_eq!(
        env.request(Method::GET, path, None, &[]).await.status,
        StatusCode::UNAUTHORIZED
    );
    // No SVG, however the URL spells it, nothing that isn’t an image or isn’t
    // square. Read as an SVG, `<svg/>` would be `unreadable`.
    for (image, expected) in [
        ("data:image/svg+xml;base64,PHN2Zy8+", "unsupported"),
        ("DATA:Image/SVG+XML;base64,PHN2Zy8+", "unsupported"),
        ("data: image/svg+xml;base64,PHN2Zy8+", "unsupported"),
        ("data:\timage/svg+xml ; base64,PHN2Zy8+", "unsupported"),
        (
            "data:\n image/svg+xml;charset=utf-8;BASE64,PHN2Zy8+",
            "unsupported",
        ),
        ("data: image/svg+xml,<svg/>", "unsupported"),
        ("data:image/png;base64,bm90IGFuIGltYWdl", "unreadable"),
        // 2 × 1 pixels: not square.
        (
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8DwH4QBEfcD/ePF9e8AAAAASUVORK5CYII=",
            "not_square",
        ),
    ] {
        let reply = env
            .as_user(
                &max,
                Method::PUT,
                "/auth/me/avatar",
                Some(json!({ "image": image, "id": id })),
            )
            .await;
        assert_eq!(
            reply.json()["fields"]["image"]["code"],
            expected,
            "{}",
            reply.body
        );
    }
    // The colour stays when the photo goes.
    let reply = env
        .as_user(
            &max,
            Method::PUT,
            "/auth/me/avatar/color",
            Some(json!({ "color": "honey", "id": id })),
        )
        .await;
    assert_eq!(reply.json()["avatar"]["color"], "honey");
    let bad = env
        .as_user(
            &max,
            Method::PUT,
            "/auth/me/avatar/color",
            Some(json!({ "color": "purple", "id": id })),
        )
        .await;
    assert_eq!(bad.json()["fields"]["color"]["code"], "invalid");
    // Meant for another account (the page still showed it while another tab
    // signed in someone else): nothing changes.
    for (path, body) in [
        ("/auth/me/avatar", json!({ "image": PNG, "id": "01JOTHER" })),
        (
            "/auth/me/avatar/color",
            json!({ "color": "sky", "id": "01JOTHER" }),
        ),
    ] {
        let reply = env.as_user(&max, Method::PUT, path, Some(body)).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{path}");
        assert_eq!(reply.json()["error"], "account_mismatch", "{path}");
    }
    {
        let path = "/auth/me/avatar";
        let reply = env
            .as_user(
                &max,
                Method::DELETE,
                path,
                Some(json!({ "id": "01JOTHER" })),
            )
            .await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{path}");
        assert_eq!(reply.json()["error"], "account_mismatch", "{path}");
    }
    let me = env
        .as_user(&max, Method::GET, "/auth/me", None)
        .await
        .json();
    assert_eq!(me["avatar"]["color"], "honey");
    assert!(me["avatar"]["photo"].is_string(), "{me}");
    let reply = env
        .as_user(
            &max,
            Method::DELETE,
            "/auth/me/avatar",
            Some(json!({ "id": id })),
        )
        .await;
    assert_eq!(
        reply.json()["avatar"],
        json!({ "color": "honey", "photo": null })
    );
    assert_eq!(
        env.as_user(&eva, Method::GET, path, None).await.status,
        StatusCode::NOT_FOUND
    );
    let me = env
        .as_user(&max, Method::GET, "/auth/me", None)
        .await
        .json();
    assert_eq!(me["avatar"]["color"], "honey");
    assert!(me["created_at"].as_str().unwrap().ends_with('Z'));
    let log = env
        .as_user(&max, Method::GET, "/auth/log", None)
        .await
        .json();
    assert_eq!(
        actions(&log)[..3],
        [
            "auth.avatar_remove",
            "auth.profile_change",
            "auth.avatar_change"
        ]
    );
    // Which part of the profile changed: the colour, not the name.
    assert_eq!(
        log["entries"][1]["details"],
        json!({ "fields": ["avatar_color"] })
    );
}

/// `GET path` for a part of a page: what the browser loads it as (`dest`)
/// and how the page's origin relates to the hub's (`site`), as it says in
/// its Fetch Metadata. Whatever the answer, the browser must refuse it to a
/// page of another origin: from what it lets through, that page would see
/// whether somebody is signed in.
async fn embed(env: &Env, user: Option<&str>, path: &str, dest: &str, site: &str) -> Reply {
    let cookies: Vec<(&str, &str)> = user
        .map(|user| (session::COOKIE, user))
        .into_iter()
        .collect();
    let headers = [
        ("sec-fetch-dest", dest),
        ("sec-fetch-mode", "no-cors"),
        ("sec-fetch-site", site),
    ];
    let reply = env
        .send(CLIENT, Method::GET, path, None, &cookies, &headers)
        .await;
    assert_eq!(
        reply.header("cross-origin-resource-policy"),
        Some("same-origin"),
        "{path} as {dest}, {site}: {}",
        reply.status
    );
    reply
}

#[tokio::test]
async fn pages_show_the_photo_as_an_image_and_embed_nothing_else() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    env.add_user("eva@example.com", Role::User).await;
    env.add_user("anna@example.com", Role::Admin).await;
    let max = env.session_for("max@example.com").await;
    let eva = env.session_for("eva@example.com").await;
    let anna = env.session_for("anna@example.com").await;
    let reply = env
        .as_user(
            &max,
            Method::PUT,
            "/auth/me/avatar",
            Some(json!({ "image": PNG, "id": id })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let photo = reply.json()["avatar"]["photo"].as_str().unwrap().to_owned();
    let path = photo.trim_start_matches("/api/v1");

    // The hub's pages and the apps' show it to every signed-in user.
    let shown = embed(&env, Some(&eva), path, "image", "same-origin").await;
    assert_eq!(shown.status, StatusCode::OK, "{}", shown.body);
    assert_eq!(shown.header("content-type"), Some("image/png"));
    assert_eq!(
        shown.header("cache-control"),
        Some("private, max-age=31536000, immutable")
    );
    // The copy in the browser's cache is for the same requests only.
    assert_eq!(shown.header("vary"), Some("sec-fetch-dest, sec-fetch-site"));
    // Nobody else, and the browser does not keep the refusal.
    let guest = embed(&env, None, path, "image", "same-origin").await;
    assert_eq!(guest.status, StatusCode::UNAUTHORIZED);
    assert_eq!(guest.error(), "unauthorized");
    assert_eq!(guest.header("cache-control"), Some("no-store"));

    // Not as anything else, not for another origin – on the same site its
    // pages send the cookie, too – and no other address of the API.
    let user = format!("/users/{id}");
    let below = format!("/users/{id}/avatar/");
    for (path, dest, site) in [
        (path, "iframe", "same-origin"),
        (path, "object", "same-origin"),
        (path, "embed", "same-origin"),
        (path, "script", "same-origin"),
        (path, "style", "same-origin"),
        (path, "image", "same-site"),
        (path, "image", "cross-site"),
        ("/session", "image", "same-origin"),
        ("/auth/me", "image", "same-origin"),
        ("/auth/me/avatar", "image", "same-origin"),
        ("/directory", "image", "same-origin"),
        ("/users", "image", "same-origin"),
        (user.as_str(), "image", "same-origin"),
        (below.as_str(), "image", "same-origin"),
    ] {
        let refused = embed(&env, Some(&anna), path, dest, site).await;
        assert_eq!(
            (refused.status, refused.body.as_str()),
            (StatusCode::FORBIDDEN, r#"{"error":"csrf"}"#),
            "{path} as {dest}, {site}"
        );
    }

    // In maintenance mode only administrators see it, as everything else.
    let mode = env
        .as_user(
            &anna,
            Method::PUT,
            "/admin/maintenance",
            Some(json!({ "on": true })),
        )
        .await;
    assert_eq!(mode.status, StatusCode::OK, "{}", mode.body);
    let paused = embed(&env, Some(&eva), path, "image", "same-origin").await;
    assert_eq!(paused.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(paused.error(), "maintenance");
    let shown = embed(&env, Some(&anna), path, "image", "same-origin").await;
    assert_eq!(shown.status, StatusCode::OK, "{}", shown.body);
}

#[tokio::test]
async fn a_code_is_checked_against_the_chosen_app() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let phone = env.add_device(&id, "Phone").await;
    let tablet = env.add_device(&id, "Tablet").await;
    let token = env
        .login_with_code("max@example.com", &code(&phone, 0))
        .await
        .cookie(session::COOKIE)
        .unwrap();
    let devices = env
        .as_user(&token, Method::GET, "/auth/totp/devices", None)
        .await
        .json();
    let id_of = |name: &str| {
        devices["devices"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["name"] == name)
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let change = |code: String, app: String| {
        env.as_user(
            &token,
            Method::PUT,
            "/auth/password",
            Some(json!({
                "current_password": PASSWORD, "new_password": "Winter2026!",
                "code": code, "code_app": app,
            })),
        )
    };
    // The tablet's code, said to come from the phone: wrong.
    assert_eq!(
        change(code(&tablet, 1), id_of("Phone")).await.error(),
        "invalid_code"
    );
    let reply = change(code(&tablet, 1), id_of("Tablet")).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
}

#[tokio::test]
async fn administrators_get_the_topics_of_apps_and_users() {
    let env = env().await;
    env.add_user("anna@example.com", Role::Admin).await;
    env.add_user("max@example.com", Role::User).await;
    let topics = async |login: &str| -> Vec<String> {
        let token = env.session_for(login).await;
        let reply = env
            .as_user(&token, Method::GET, "/notifications/settings", None)
            .await;
        reply.json()["sources"][0]["topics"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["id"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(
        topics("anna@example.com").await,
        ["security", "apps", "updates", "users"]
    );
    assert_eq!(topics("max@example.com").await, ["security"]);
    // The hub's name fills the text of `updates`.
    let token = env.session_for("anna@example.com").await;
    let reply = env
        .as_user(&token, Method::GET, "/notifications/settings", None)
        .await;
    assert_eq!(
        reply.json()["sources"][0]["topics"][2]["description"],
        "When a new version of Roedy Hub is ready"
    );
}

/// With the bell off, nothing reaches it – the security notices neither.
#[tokio::test]
async fn the_bell_turned_off_gets_nothing() {
    let env = env().await;
    env.add_user("anna@example.com", Role::Admin).await;
    env.add_user("eva@example.com", Role::Admin).await;
    let anna = env.session_for("anna@example.com").await;
    let eva = env.session_for("eva@example.com").await;
    let off = env
        .as_user(
            &anna,
            Method::PUT,
            "/settings",
            Some(json!({ "version": 0, "settings": { "bell": false } })),
        )
        .await;
    assert_eq!(off.status, StatusCode::OK, "{}", off.body);
    let count = async |token: &str| {
        env.as_user(token, Method::GET, "/notifications", None)
            .await
            .json()["notifications"]
            .as_array()
            .unwrap()
            .len()
    };
    let (anna_before, eva_before) = (count(&anna).await, count(&eva).await);
    // A sign-in from another network is a security notice ("New sign-in").
    for login in ["anna@example.com", "eva@example.com"] {
        let reply = env
            .send(
                [198, 51, 100, 7],
                Method::POST,
                "/auth/login",
                Some(json!({ "login": login, "password": PASSWORD })),
                &[],
                &[],
            )
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }
    assert_eq!(count(&eva).await, eva_before + 1);
    assert_eq!(count(&anna).await, anna_before);
}
