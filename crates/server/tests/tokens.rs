//! Personal access tokens (Account › Security): create with the password
//! (and the code of an authenticator app), list, revoke; requests with
//! `Authorization: Bearer rh_pat_…` within the tokens' reach; expiry, locked
//! and removed accounts, a password reset, the notice about a new one, the
//! logs and a restore.

mod common;
mod fake_stalwart;

use std::{net::SocketAddr, time::Duration};

use axum::{
    Router,
    body::Body,
    extract::connect_info::MockConnectInfo,
    http::{Method, Request, StatusCode, header},
    routing::get,
};
use common::{CLIENT, Captured, Env, PASSWORD, Reply, capture_logs, code, env, wrong_code};
use fake_stalwart::{MAIL_PASSWORD, MAIL_USER, MailState, Server};
use http_body_util::BodyExt as _;
use roedy_hub_server::{
    api, app::router, auth::session, db::repo::users::Role, jobs::gateway_streams, settings,
};
use serde_json::{Value, json};
use tower::ServiceExt as _;

/// An administrator (`anna`) and a user (`max`), both signed in.
struct Team {
    env: Env,
    admin: String,
    user: String,
    max_id: String,
}

async fn team() -> Team {
    let env = env().await;
    env.add_user("anna@example.com", Role::Admin).await;
    let max_id = env.add_user("max@example.com", Role::User).await;
    let admin = env.session_for("anna@example.com").await;
    let user = env.session_for("max@example.com").await;
    Team {
        env,
        admin,
        user,
        max_id,
    }
}

/// "Create token" in the session `session`.
async fn create(env: &Env, session: &str, body: Value) -> Reply {
    env.as_user(session, Method::POST, "/auth/tokens", Some(body))
        .await
}

/// A new token named `name` for a session of an account without an
/// authenticator app; returns the token and its ID.
async fn token_for(env: &Env, session: &str, name: &str) -> (String, String) {
    let reply = create(env, session, json!({ "name": name, "password": PASSWORD })).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let body = reply.json();
    (
        body["token"].as_str().unwrap().to_owned(),
        body["id"].as_str().unwrap().to_owned(),
    )
}

/// A request with the token only: no cookie, no `X-Requested-With`.
async fn with_token(
    env: &Env,
    token: &str,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> Reply {
    with_headers(
        env,
        method,
        path,
        body,
        &[(header::AUTHORIZATION.as_str(), &format!("Bearer {token}"))],
    )
    .await
}

async fn with_headers(
    env: &Env,
    method: Method,
    path: &str,
    body: Option<Value>,
    headers: &[(&str, &str)],
) -> Reply {
    let mut builder = Request::builder()
        .method(method)
        .uri(format!("/api/v1{path}"));
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let request = match body {
        Some(body) => builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string())),
        None => builder.body(Body::empty()),
    }
    .unwrap();
    let app: Router =
        router(env.state.clone()).layer(MockConnectInfo(SocketAddr::from((CLIENT, 4711))));
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    Reply {
        status,
        headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

async fn list(env: &Env, session: &str) -> Vec<Value> {
    let reply = env
        .as_user(session, Method::GET, "/auth/tokens", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    reply.json()["tokens"].as_array().unwrap().clone()
}

fn names(tokens: &[Value]) -> Vec<&str> {
    tokens.iter().map(|t| t["name"].as_str().unwrap()).collect()
}

/// 19 valid tokens more ("Script 1" to "Script 19"), straight into the
/// table: creating them one by one would hit the limit of correct passwords
/// in a session.
async fn add_nineteen(env: &Env, user_id: &str) {
    let user = user_id.to_owned();
    env.sql(move |c| {
        for i in 1..20u8 {
            c.execute(
                "INSERT INTO access_tokens (id, user_id, name, token_hash, expires_at) \
                 VALUES (?1, ?2, ?3, ?4, '2999-01-01T00:00:00.000Z')",
                (
                    format!("t{i}"),
                    &user,
                    format!("Script {i}"),
                    [i; 32].as_slice(),
                ),
            )?;
        }
        Ok(())
    })
    .await;
}

/// The bell's notices about new tokens, newest first; the other ones there
/// are about the sign-ins.
async fn notices(env: &Env, session: &str) -> Vec<Value> {
    let bell = env
        .as_user(session, Method::GET, "/notifications", None)
        .await
        .json();
    bell["notifications"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|n| {
            ["Access token created", "Zugangstoken erstellt"]
                .contains(&n["title"].as_str().unwrap())
        })
        .cloned()
        .collect()
}

/// The mails about new tokens sent to `to` so far.
fn mails(fake: &Server, to: &str) -> Vec<Value> {
    fake.mail()
        .sent_to(to)
        .into_iter()
        .filter(|mail| mail["subject"] == "Access token created")
        .cloned()
        .collect()
}

/// Waits for the first mail about a new token to `to` (sent in the
/// background).
async fn mail(fake: &Server, to: &str) -> Value {
    for _ in 0..300 {
        if let Some(mail) = mails(fake, to).into_iter().next() {
            return mail;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("no mail to {to}: {:?}", fake.mail().submitted);
}

/// Everything logged once the hub has sent the mail about a new token through
/// `fake`: it logs that only after the server's answer, so later than [`mail`]
/// finds the mail there. The address tells this hub from those of other tests.
async fn logs_after_mail(logs: &Captured, fake: &Server) -> String {
    for _ in 0..300 {
        let text = logs.text();
        let sent = text.lines().any(|line| {
            ["system mail sent", "security_token", &fake.url]
                .iter()
                .all(|part| line.contains(part))
        });
        if sent {
            return text;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the hub did not log that it sent the mail");
}

/// Gives background tasks time; then nothing more must have been sent.
async fn settle() {
    tokio::time::sleep(Duration::from_millis(100)).await;
}

/// A running fake server whose sending account the hub uses.
async fn system_mail(env: &Env) -> Server {
    let fake = Server::start().await;
    env.configure_mail(&fake.url, MAIL_USER, MAIL_PASSWORD)
        .await;
    fake
}

#[tokio::test]
async fn a_token_is_shown_once_and_acts_as_the_account() {
    let t = team().await;
    assert_eq!(list(&t.env, &t.user).await, Vec::<Value>::new());

    let reply = create(
        &t.env,
        &t.user,
        json!({ "name": "  Home Assistant ", "password": PASSWORD }),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let body = reply.json();
    let token = body["token"].as_str().unwrap().to_owned();
    assert!(token.starts_with("rh_pat_"), "{token}");
    assert_eq!(token.len(), 50);
    let tokens = body["tokens"].as_array().unwrap();
    assert_eq!(tokens.len(), 1);
    let listed = &tokens[0];
    assert_eq!(listed["id"], body["id"]);
    assert_eq!(listed["name"], "Home Assistant");
    assert_eq!(listed["last_used_at"], Value::Null);
    assert_eq!(listed["expired"], false);
    let mut keys: Vec<&String> = listed.as_object().unwrap().keys().collect();
    keys.sort();
    assert_eq!(
        keys,
        [
            "created_at",
            "expired",
            "expires_at",
            "id",
            "last_used_at",
            "name"
        ]
    );
    // 90 days, and never again the token itself.
    let created: jiff::Timestamp = listed["created_at"].as_str().unwrap().parse().unwrap();
    let expires: jiff::Timestamp = listed["expires_at"].as_str().unwrap().parse().unwrap();
    assert_eq!(expires.duration_since(created).as_secs(), 90 * 24 * 60 * 60);
    let again = t
        .env
        .as_user(&t.user, Method::GET, "/auth/tokens", None)
        .await;
    assert!(!again.body.contains(&token));
    let stored: Vec<u8> = t
        .env
        .sql(|c| c.query_row("SELECT token_hash FROM access_tokens", [], |r| r.get(0)))
        .await;
    assert_eq!(stored.len(), 32, "only the hash");

    // The token is Max, without cookie or `X-Requested-With`.
    let me = with_token(&t.env, &token, Method::GET, "/auth/me", None).await;
    assert_eq!(me.status, StatusCode::OK, "{}", me.body);
    assert_eq!(me.json()["email"], "max@example.com");
    let saved = with_token(
        &t.env,
        &token,
        Method::PUT,
        "/settings",
        Some(json!({ "version": 0, "settings": { "lang": "de" } })),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    // A script shows no account that could be another one than the token's:
    // it need not name it where a page has to.
    let painted = with_token(
        &t.env,
        &token,
        Method::PUT,
        "/auth/me/avatar/color",
        Some(json!({ "color": "sky" })),
    )
    .await;
    assert_eq!(painted.status, StatusCode::OK, "{}", painted.body);
    // Its use is recorded.
    let used = &list(&t.env, &t.user).await[0];
    assert!(used["last_used_at"].is_string(), "{used}");
    // Administration stays the administrators'.
    let users = with_token(&t.env, &token, Method::GET, "/users", None).await;
    assert_eq!(users.status, StatusCode::FORBIDDEN);
    assert_eq!(users.error(), "forbidden");
}

#[tokio::test]
async fn the_reach_leaves_out_credentials_and_sign_in() {
    let t = team().await;
    let (token, _) = token_for(&t.env, &t.user, "Script").await;
    let (admin_token, _) = token_for(&t.env, &t.admin, "Backup").await;
    for (method, path, body) in [
        (Method::GET, "/auth/tokens", None),
        (
            Method::POST,
            "/auth/tokens",
            Some(json!({ "name": "More", "password": PASSWORD })),
        ),
        (
            Method::PUT,
            "/auth/password",
            Some(json!({ "current_password": PASSWORD, "new_password": "Winter2026!x" })),
        ),
        (
            Method::PATCH,
            "/auth/me",
            Some(json!({ "display_name": "Mallory" })),
        ),
        (
            Method::DELETE,
            "/auth/me",
            Some(json!({ "confirm": "delete" })),
        ),
        (Method::GET, "/auth/totp/devices", None),
        (Method::GET, "/auth/passkeys", None),
        (Method::GET, "/auth/sessions", None),
        (Method::POST, "/auth/sessions/revoke-others", None),
        (Method::GET, "/auth/me/export", None),
        (Method::POST, "/auth/me/export", None),
        (Method::DELETE, "/auth/me/export", None),
        (Method::GET, "/auth/me/export/download", None),
        (Method::POST, "/auth/logout", None),
        (Method::GET, "/session", None),
        (Method::GET, "/push/subscriptions", None),
        (Method::GET, "/no/such/path", None),
    ] {
        let reply = with_token(&t.env, &token, method.clone(), path, body).await;
        assert_eq!(
            reply.status,
            StatusCode::FORBIDDEN,
            "{method} {path}: {}",
            reply.body
        );
        assert_eq!(reply.error(), "token_not_allowed", "{method} {path}");
    }
    // Nothing of it happened.
    let me = t.env.as_user(&t.user, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["display_name"], "Max Example");
    assert_eq!(list(&t.env, &t.user).await.len(), 1);
    assert_eq!(t.env.count("data_exports").await, 0);

    // An administrator's token administers, also without `X-Requested-With`,
    // but only on the listed routes, not on whatever lies under them: the
    // `POST` route `/users/bulk` is no `GET /users/{id}`.
    for (method, path) in [
        (Method::GET, "/admin/not-a-route"),
        (Method::DELETE, "/admin/security"),
        (Method::POST, "/users"),
        (Method::GET, "/users/bulk"),
    ] {
        let reply = with_token(&t.env, &admin_token, method.clone(), path, None).await;
        assert_eq!(
            reply.status,
            StatusCode::FORBIDDEN,
            "{method} {path}: {}",
            reply.body
        );
        assert_eq!(reply.error(), "token_not_allowed", "{method} {path}");
    }
    let users = with_token(&t.env, &admin_token, Method::GET, "/users", None).await;
    assert_eq!(users.status, StatusCode::OK, "{}", users.body);
    let locked = with_token(
        &t.env,
        &admin_token,
        Method::POST,
        &format!("/users/{}/lock", t.max_id),
        None,
    )
    .await;
    assert_eq!(locked.status, StatusCode::OK, "{}", locked.body);
    let details: String = t
        .env
        .sql(|c| {
            c.query_row(
                "SELECT details FROM audit_log WHERE action = 'users.lock'",
                [],
                |r| r.get(0),
            )
        })
        .await;
    assert!(details.contains(r#""tokens_ended":1"#), "{details}");
}

#[tokio::test]
async fn a_route_added_beside_a_listed_one_is_not_reached() {
    let t = team().await;
    let (token, _) = token_for(&t.env, &t.admin, "Script").await;
    // `GET /users/{id}` is listed; a static route added later beside it is
    // not, though its path would fit the pattern.
    let routes = Router::new()
        .route("/users/{id}", get(|| async { "one user" }))
        .route("/users/export", get(|| async { "every user" }));
    let app: Router = Router::new()
        .nest("/api/v1", api::with_middleware(routes, t.env.state.clone()))
        .with_state(t.env.state.clone())
        .layer(MockConnectInfo(SocketAddr::from((CLIENT, 4711))));
    let send = |path: &str| {
        let request = Request::builder()
            .uri(format!("/api/v1{path}"))
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap();
        app.clone().oneshot(request)
    };
    let listed = send("/users/u1").await.unwrap();
    assert_eq!(listed.status(), StatusCode::OK);
    let later = send("/users/export").await.unwrap();
    assert_eq!(later.status(), StatusCode::FORBIDDEN);
    let body = later.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(body["error"], "token_not_allowed");
}

#[tokio::test]
async fn only_the_token_counts_when_one_is_sent() {
    let t = team().await;
    let (token, _) = token_for(&t.env, &t.user, "Script").await;
    let bearer = format!("Bearer {token}");
    let cookie = format!("{}={}", session::COOKIE, t.admin);
    // With Anna's cookie and Max's token the request is Max, and Anna's
    // cookie stays as it is.
    let reply = with_headers(
        &t.env,
        Method::GET,
        "/auth/me",
        None,
        &[("authorization", &bearer), ("cookie", &cookie)],
    )
    .await;
    assert_eq!(reply.json()["email"], "max@example.com");
    assert!(reply.set_cookies().is_empty());
    // A wrong token is 401 even with a valid cookie, and the cookie stays.
    let wrong = format!("Bearer rh_pat_{}", "A".repeat(43));
    for value in [wrong.as_str(), "Bearer rh_pat_short"] {
        let reply = with_headers(
            &t.env,
            Method::GET,
            "/auth/me",
            None,
            &[("authorization", value), ("cookie", &cookie)],
        )
        .await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{value}");
        assert_eq!(
            reply.header("www-authenticate"),
            Some(r#"Bearer error="invalid_token""#)
        );
        assert!(reply.set_cookies().is_empty());
    }
    // Other credentials (a proxy's) leave the request to the cookie, with
    // its CSRF rule.
    let reply = with_headers(
        &t.env,
        Method::GET,
        "/auth/me",
        None,
        &[("authorization", "Basic dXNlcjpwYXNz"), ("cookie", &cookie)],
    )
    .await;
    assert_eq!(reply.json()["email"], "anna@example.com");
    let reply = with_headers(
        &t.env,
        Method::PUT,
        "/settings",
        Some(json!({ "version": 0, "settings": {} })),
        &[("authorization", "Basic dXNlcjpwYXNz"), ("cookie", &cookie)],
    )
    .await;
    assert_eq!(reply.error(), "csrf");
}

#[tokio::test]
async fn creating_checks_name_count_and_password() {
    let t = team().await;
    for (body, field, code) in [
        (
            json!({ "name": " ", "password": PASSWORD }),
            "name",
            "required",
        ),
        (
            json!({ "name": "x".repeat(65), "password": PASSWORD }),
            "name",
            "too_long",
        ),
        (
            json!({ "name": "Home\u{202E}Assistant", "password": PASSWORD }),
            "name",
            "invalid",
        ),
        (
            json!({ "name": "Script", "password": "" }),
            "password",
            "required",
        ),
    ] {
        let reply = create(&t.env, &t.user, body).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{}",
            reply.body
        );
        assert_eq!(
            reply.json()["fields"][field]["code"],
            code,
            "{}",
            reply.body
        );
    }
    let wrong = create(
        &t.env,
        &t.user,
        json!({ "name": "Script", "password": "Wrong2026!" }),
    )
    .await;
    assert_eq!(wrong.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(wrong.error(), "invalid_password");

    token_for(&t.env, &t.user, "Home Assistant").await;
    // The name is taken whatever the case – before the password is checked.
    let taken = create(
        &t.env,
        &t.user,
        json!({ "name": "home assistant", "password": "Wrong2026!" }),
    )
    .await;
    assert_eq!(
        taken.json()["fields"]["name"]["code"],
        "taken",
        "{}",
        taken.body
    );
    // Another account may use it.
    token_for(&t.env, &t.admin, "Home Assistant").await;

    add_nineteen(&t.env, &t.max_id).await;
    let full = create(
        &t.env,
        &t.user,
        json!({ "name": "One more", "password": "Wrong2026!" }),
    )
    .await;
    assert_eq!(full.status, StatusCode::CONFLICT, "{}", full.body);
    assert_eq!(full.error(), "too_many_tokens");
    // An expired one does not count and frees its name.
    t.env
        .sql(|c| {
            c.execute(
                "UPDATE access_tokens SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE name = 'Home Assistant' \
                   AND user_id = (SELECT id FROM users WHERE email = 'max@example.com')",
                [],
            )
        })
        .await;
    token_for(&t.env, &t.user, "Home Assistant").await;

    // Five wrong passwords lock the check for a while (the limit of every
    // check in a session).
    let other = t.env.session_for("anna@example.com").await;
    let mut last = None;
    for _ in 0..6 {
        last = Some(
            create(
                &t.env,
                &other,
                json!({ "name": "Later", "password": "Wrong2026!" }),
            )
            .await,
        );
    }
    assert_eq!(last.unwrap().status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn with_an_authenticator_app_creating_needs_its_code() {
    let env = env().await;
    let id = env.add_user("eva@example.com", Role::User).await;
    let secret = env.add_device(&id, "Phone").await;
    let login = env
        .login_with_code("eva@example.com", &code(&secret, 0))
        .await;
    assert_eq!(login.status, StatusCode::OK, "{}", login.body);
    let session = login.cookie(session::COOKIE).unwrap();

    let without = create(
        &env,
        &session,
        json!({ "name": "n8n", "password": PASSWORD }),
    )
    .await;
    assert_eq!(
        without.json()["fields"]["code"]["code"],
        "required",
        "{}",
        without.body
    );
    let wrong = create(
        &env,
        &session,
        json!({ "name": "n8n", "password": PASSWORD, "code": wrong_code(&secret) }),
    )
    .await;
    assert_eq!(wrong.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(wrong.error(), "invalid_code");
    let done = create(
        &env,
        &session,
        json!({ "name": "n8n", "password": PASSWORD, "code": code(&secret, 1) }),
    )
    .await;
    assert_eq!(done.status, StatusCode::CREATED, "{}", done.body);
    // The same code again is used up.
    let used = create(
        &env,
        &session,
        json!({ "name": "n8n 2", "password": PASSWORD, "code": code(&secret, 1) }),
    )
    .await;
    assert_eq!(used.error(), "code_used", "{}", used.body);
}

#[tokio::test]
async fn revoked_and_expired_tokens_are_refused() {
    let t = team().await;
    let (revoked, revoked_id) = token_for(&t.env, &t.user, "Grafana").await;
    let (expired, expired_id) = token_for(&t.env, &t.user, "Old").await;

    // Revoking takes effect at once; another account's token is 404.
    let foreign = t
        .env
        .as_user(
            &t.admin,
            Method::DELETE,
            &format!("/auth/tokens/{revoked_id}"),
            None,
        )
        .await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);
    let reply = t
        .env
        .as_user(
            &t.user,
            Method::DELETE,
            &format!("/auth/tokens/{revoked_id}"),
            None,
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(names(reply.json()["tokens"].as_array().unwrap()), ["Old"]);
    let refused = with_token(&t.env, &revoked, Method::GET, "/auth/me", None).await;
    assert_eq!(refused.status, StatusCode::UNAUTHORIZED);
    let again = t
        .env
        .as_user(
            &t.user,
            Method::DELETE,
            &format!("/auth/tokens/{revoked_id}"),
            None,
        )
        .await;
    assert_eq!(again.status, StatusCode::NOT_FOUND);

    // Expired: refused, but listed until removed.
    let id = expired_id.clone();
    t.env
        .sql(move |c| {
            c.execute(
                "UPDATE access_tokens SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', \
                 '-1 seconds') WHERE id = ?1",
                [&id],
            )
        })
        .await;
    let refused = with_token(&t.env, &expired, Method::GET, "/auth/me", None).await;
    assert_eq!(refused.status, StatusCode::UNAUTHORIZED);
    let listed = list(&t.env, &t.user).await;
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0]["expired"], true);
    let removed = t
        .env
        .as_user(
            &t.user,
            Method::DELETE,
            &format!("/auth/tokens/{expired_id}"),
            None,
        )
        .await;
    assert_eq!(removed.status, StatusCode::OK, "{}", removed.body);
    assert_eq!(removed.json()["tokens"], json!([]));

    // Both in the audit log and in Max's own log, with the name.
    let log = t
        .env
        .as_user(&t.user, Method::GET, "/auth/log", None)
        .await
        .json();
    let rows: Vec<(&str, &str, &Value)> = log["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["action"].as_str().unwrap().starts_with("auth.token_"))
        .map(|e| {
            (
                e["action"].as_str().unwrap(),
                e["cat"].as_str().unwrap(),
                &e["details"],
            )
        })
        .collect();
    assert_eq!(
        rows,
        [
            (
                "auth.token_revoke",
                "sec",
                &json!({ "name": "Old", "expired": true })
            ),
            ("auth.token_revoke", "sec", &json!({ "name": "Grafana" })),
            ("auth.token_create", "sec", &json!({ "name": "Old" })),
            ("auth.token_create", "sec", &json!({ "name": "Grafana" })),
        ]
    );
    let audit = |lang: &'static str| {
        let t = &t;
        async move {
            let current = t
                .env
                .as_user(&t.admin, Method::GET, "/settings", None)
                .await;
            let version = current.json()["version"].clone();
            let reply = t
                .env
                .as_user(
                    &t.admin,
                    Method::PUT,
                    "/settings",
                    Some(json!({ "version": version, "settings": { "lang": lang } })),
                )
                .await;
            assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
            let page = t
                .env
                .as_user(&t.admin, Method::GET, "/admin/audit?cat=login", None)
                .await;
            page.json()["entries"]
                .as_array()
                .unwrap()
                .iter()
                .map(|e| e["act"].as_str().unwrap().to_owned())
                .filter(|act| act.contains("oken"))
                .collect::<Vec<_>>()
        }
    };
    assert_eq!(
        audit("en").await,
        [
            " removed the expired access token “Old”",
            " revoked the access token “Grafana”",
            " created the access token “Old”",
            " created the access token “Grafana”",
        ]
    );
    assert_eq!(
        audit("de").await,
        [
            " hat das abgelaufene Zugangstoken „Old“ entfernt",
            " hat das Zugangstoken „Grafana“ widerrufen",
            " hat das Zugangstoken „Old“ erstellt",
            " hat das Zugangstoken „Grafana“ erstellt",
        ]
    );
}

/// A new token is reported to its owner at the bell and by mail, with its
/// name, until when it is valid and where it came from. The token itself is
/// in the answer alone: in no notice, mail or log.
#[tokio::test]
async fn a_new_token_is_reported_without_the_token() {
    let logs = capture_logs();
    let t = team().await;
    let fake = system_mail(&t.env).await;
    let (token, _) = token_for(&t.env, &t.user, "Home Assistant").await;

    let sent = mail(&fake, "max@example.com").await;
    let text = MailState::text(&sent);
    let expires_at = list(&t.env, &t.user).await[0]["expires_at"].clone();
    let expires_at: jiff::Timestamp = expires_at.as_str().unwrap().parse().unwrap();
    let max_id = t.max_id.clone();
    let format = t
        .env
        .sql(move |c| Ok(settings::format_of(c, &max_id).unwrap()))
        .await;
    let (date, time) = (format.date(expires_at), format.time(expires_at));
    for part in [
        "An access token “Home Assistant” was created for your account max@example.com.",
        &format!("\nAccess token: Home Assistant\nValid until: {date} at {time}\n"),
        "\nDevice: Firefox on Linux\nIP address: 203.0.x.x\n",
        "\nhttps://app.example.com/hub/account/security\n",
    ] {
        assert!(text.contains(part), "{part:?} not in {text}");
    }

    let bell = notices(&t.env, &t.user).await;
    assert_eq!(bell.len(), 1, "{bell:?}");
    assert_eq!(bell[0]["topic"], "security");
    assert_eq!(bell[0]["title"], "Access token created");
    assert_eq!(
        bell[0]["body"],
        "“Home Assistant”, from Firefox on Linux, 203.0.x.x."
    );
    assert_eq!(bell[0]["link"], "/hub/account/security");
    assert_eq!(bell[0]["read"], false);

    // Nobody else hears of it.
    assert_eq!(notices(&t.env, &t.admin).await, Vec::<Value>::new());
    assert!(mails(&fake, "anna@example.com").is_empty());

    let secret = token.strip_prefix("rh_pat_").unwrap();
    let stored = |sql: &'static str| {
        t.env.sql(move |c| {
            let rows: Vec<String> = c
                .prepare(sql)?
                .query_map([], |r| r.get(0))?
                .collect::<Result<_, _>>()?;
            Ok(rows.join("\n"))
        })
    };
    let bell = stored("SELECT title || ' ' || body || ' ' || link FROM notifications").await;
    assert!(bell.contains("Home Assistant"), "{bell}");
    let audit = stored(
        "SELECT action || ' ' || ifnull(target, '') || ' ' || ifnull(details, '') FROM audit_log",
    )
    .await;
    assert!(audit.contains("Home Assistant"), "{audit}");
    let own_log = t.env.as_user(&t.user, Method::GET, "/auth/log", None).await;
    let logs = logs_after_mail(&logs, &fake).await;
    for (what, text) in [
        ("the mail", &sent.to_string()),
        ("the bell", &bell),
        ("the audit log", &audit),
        ("the own log", &own_log.body),
        ("the log lines", &logs),
    ] {
        assert!(!text.contains(secret), "the token is in {what}");
    }
}

/// Without a sending account the bell alone reports it (here in German), and
/// no mail waits for one.
#[tokio::test]
async fn without_system_mail_only_the_bell_reports_a_new_token() {
    let t = team().await;
    let german = t
        .env
        .as_user(
            &t.user,
            Method::PUT,
            "/settings",
            Some(json!({ "version": 0, "settings": { "lang": "de" } })),
        )
        .await;
    assert_eq!(german.status, StatusCode::OK, "{}", german.body);
    token_for(&t.env, &t.user, "Home Assistant").await;
    let bell = notices(&t.env, &t.user).await;
    assert_eq!(bell.len(), 1, "{bell:?}");
    assert_eq!(bell[0]["title"], "Zugangstoken erstellt");
    assert_eq!(
        bell[0]["body"],
        "„Home Assistant“, mit Firefox auf Linux, 203.0.x.x."
    );
    assert_eq!(bell[0]["link"], "/hub/account/security");
    assert_eq!(t.env.count("notification_deliveries").await, 0);
}

/// Only a token that was created is reported: a refused request is not, and
/// neither is revoking one.
#[tokio::test]
async fn only_a_created_token_is_reported() {
    let t = team().await;
    let fake = system_mail(&t.env).await;
    let (_, id) = token_for(&t.env, &t.user, "Home Assistant").await;
    mail(&fake, "max@example.com").await;

    let refused = |name: &'static str, password: &'static str| {
        create(
            &t.env,
            &t.user,
            json!({ "name": name, "password": password }),
        )
    };
    let wrong = refused("Script", "Wrong2026!").await;
    assert_eq!(wrong.error(), "invalid_password", "{}", wrong.body);
    let taken = refused("home assistant", PASSWORD).await;
    assert_eq!(
        taken.json()["fields"]["name"]["code"],
        "taken",
        "{}",
        taken.body
    );
    add_nineteen(&t.env, &t.max_id).await;
    let full = refused("One more", PASSWORD).await;
    assert_eq!(full.error(), "too_many_tokens", "{}", full.body);
    let revoked = t
        .env
        .as_user(&t.user, Method::DELETE, &format!("/auth/tokens/{id}"), None)
        .await;
    assert_eq!(revoked.status, StatusCode::OK, "{}", revoked.body);

    settle().await;
    assert_eq!(notices(&t.env, &t.user).await.len(), 1);
    assert_eq!(mails(&fake, "max@example.com").len(), 1);
}

/// Token, notice and log entry are stored together, and the mail goes out
/// only then: where one of them fails, there is none of them.
#[tokio::test]
async fn a_token_is_not_stored_without_its_notice() {
    let t = team().await;
    let fake = system_mail(&t.env).await;
    for table in ["notifications", "audit_log"] {
        t.env
            .sql(move |c| {
                c.execute_batch(&format!(
                    "CREATE TRIGGER refuse BEFORE INSERT ON {table} \
                     BEGIN SELECT RAISE(ABORT, 'refused'); END"
                ))
            })
            .await;
        let failed = create(
            &t.env,
            &t.user,
            json!({ "name": "Script", "password": PASSWORD }),
        )
        .await;
        assert_eq!(
            failed.status,
            StatusCode::INTERNAL_SERVER_ERROR,
            "{table}: {}",
            failed.body
        );
        t.env.sql(|c| c.execute_batch("DROP TRIGGER refuse")).await;
        assert_eq!(list(&t.env, &t.user).await, Vec::<Value>::new(), "{table}");
        assert_eq!(
            notices(&t.env, &t.user).await,
            Vec::<Value>::new(),
            "{table}"
        );
    }
    settle().await;
    assert!(mails(&fake, "max@example.com").is_empty());
}

#[tokio::test]
async fn each_change_with_a_token_is_an_entry_of_its_own() {
    let t = team().await;
    let (first, _) = token_for(&t.env, &t.user, "Script").await;
    let (second, _) = token_for(&t.env, &t.user, "Phone").await;
    // All within the minutes in which the browser's changes merge.
    for (version, token, change) in [
        (0, Some(&first), json!({ "confirm_delete": false })),
        (1, Some(&second), json!({ "mode": "dark" })),
        (2, Some(&second), json!({ "animations": false })),
        (3, None, json!({ "shortcuts": false })),
        (4, None, json!({ "developer": true })),
    ] {
        let body = Some(json!({ "version": version, "settings": change }));
        let reply = match token {
            Some(token) => with_token(&t.env, token, Method::PUT, "/settings", body).await,
            None => t.env.as_user(&t.user, Method::PUT, "/settings", body).await,
        };
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }
    let log = t
        .env
        .as_user(&t.user, Method::GET, "/auth/log", None)
        .await
        .json();
    let changes: Vec<(&Value, Option<&str>)> = log["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["action"] == "settings.change")
        .map(|e| (&e["details"]["keys"], e["device"]["label"].as_str()))
        .collect();
    // The browser's changes still merge; a token's never do.
    assert_eq!(
        changes,
        [
            (&json!(["shortcuts", "developer"]), Some("Firefox on Linux")),
            (&json!(["animations"]), None),
            (&json!(["mode"]), None),
            (&json!(["confirm_delete"]), None),
        ]
    );
}

#[tokio::test]
async fn locked_removed_and_reset_accounts_lose_their_tokens() {
    let t = team().await;
    let (token, _) = token_for(&t.env, &t.user, "Script").await;
    let lock = t
        .env
        .as_user(
            &t.admin,
            Method::POST,
            &format!("/users/{}/lock", t.max_id),
            None,
        )
        .await;
    assert_eq!(lock.status, StatusCode::OK, "{}", lock.body);
    let refused = with_token(&t.env, &token, Method::GET, "/auth/me", None).await;
    assert_eq!(refused.status, StatusCode::UNAUTHORIZED);
    // Unlocking does not bring it back.
    let unlock = t
        .env
        .as_user(
            &t.admin,
            Method::POST,
            &format!("/users/{}/unlock", t.max_id),
            None,
        )
        .await;
    assert_eq!(unlock.status, StatusCode::OK, "{}", unlock.body);
    let refused = with_token(&t.env, &token, Method::GET, "/auth/me", None).await;
    assert_eq!(refused.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.env.count("access_tokens").await, 0);

    // Changing the password keeps them; a reset with a link ends them.
    let user = t.env.session_for("max@example.com").await;
    let (token, _) = token_for(&t.env, &user, "Script").await;
    let changed = t
        .env
        .as_user(
            &user,
            Method::PUT,
            "/auth/password",
            Some(json!({ "current_password": PASSWORD, "new_password": "Winter2026!x" })),
        )
        .await;
    assert_eq!(changed.status, StatusCode::OK, "{}", changed.body);
    let me = with_token(&t.env, &token, Method::GET, "/auth/me", None).await;
    assert_eq!(me.status, StatusCode::OK, "{}", me.body);
    let link = t
        .env
        .as_user(
            &t.admin,
            Method::POST,
            &format!("/users/{}/password-link", t.max_id),
            None,
        )
        .await;
    assert_eq!(link.status, StatusCode::OK, "{}", link.body);
    let url = link.json()["url"].as_str().unwrap().to_owned();
    let reset_token = url.rsplit('/').next().unwrap();
    let reset = t
        .env
        .request(
            Method::POST,
            &format!("/auth/password/reset/{reset_token}"),
            Some(json!({ "password": "Spring2026!x" })),
            &[],
        )
        .await;
    assert_eq!(reset.status, StatusCode::OK, "{}", reset.body);
    let refused = with_token(&t.env, &token, Method::GET, "/auth/me", None).await;
    assert_eq!(refused.status, StatusCode::UNAUTHORIZED);

    // Removing the account takes the tokens along.
    let (token, _) = token_for(&t.env, &t.admin, "Admin script").await;
    let lea = t.env.add_user("lea@example.com", Role::Admin).await;
    let lea_session = t.env.session_for("lea@example.com").await;
    let (lea_token, _) = token_for(&t.env, &lea_session, "Lea's script").await;
    let removed = with_token(
        &t.env,
        &token,
        Method::DELETE,
        &format!("/users/{lea}"),
        None,
    )
    .await;
    assert_eq!(removed.status, StatusCode::NO_CONTENT, "{}", removed.body);
    let refused = with_token(&t.env, &lea_token, Method::GET, "/auth/me", None).await;
    assert_eq!(refused.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_restore_keeps_a_token_only_if_it_still_exists() {
    let t = team().await;
    let (kept, _) = token_for(&t.env, &t.user, "Kept").await;
    let (revoked, revoked_id) = token_for(&t.env, &t.user, "Revoked").await;
    let backup = t
        .env
        .as_user(&t.admin, Method::POST, "/admin/backups", None)
        .await;
    assert_eq!(backup.status, StatusCode::CREATED, "{}", backup.body);
    let id = backup.json()["id"].as_str().unwrap().to_owned();

    let reply = t
        .env
        .as_user(
            &t.user,
            Method::DELETE,
            &format!("/auth/tokens/{revoked_id}"),
            None,
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let (created, _) = token_for(&t.env, &t.user, "Created since").await;
    // Used since the backup: the restore keeps the live state of the row.
    let me = with_token(&t.env, &kept, Method::GET, "/auth/me", None).await;
    assert_eq!(me.status, StatusCode::OK);

    let on = t
        .env
        .as_user(
            &t.admin,
            Method::PUT,
            "/admin/maintenance",
            Some(json!({ "on": true })),
        )
        .await;
    assert_eq!(on.status, StatusCode::OK, "{}", on.body);
    let restored = t
        .env
        .as_user(
            &t.admin,
            Method::POST,
            &format!("/admin/backups/{id}/restore"),
            None,
        )
        .await;
    assert_eq!(restored.status, StatusCode::OK, "{}", restored.body);
    let off = t
        .env
        .as_user(
            &t.admin,
            Method::PUT,
            "/admin/maintenance",
            Some(json!({ "on": false })),
        )
        .await;
    assert_eq!(off.status, StatusCode::OK, "{}", off.body);

    let used: Option<String> = t
        .env
        .sql(|c| c.query_row("SELECT last_used_at FROM access_tokens", [], |r| r.get(0)))
        .await;
    assert!(used.is_some(), "the live row");
    for (token, status) in [
        (&kept, StatusCode::OK),
        (&revoked, StatusCode::UNAUTHORIZED),
        (&created, StatusCode::UNAUTHORIZED),
    ] {
        let reply = with_token(&t.env, token, Method::GET, "/auth/me", None).await;
        assert_eq!(reply.status, status, "{}", reply.body);
    }
}

/// Whether the SSE body ends within two seconds (keep-alive comments and
/// events before the end are skipped).
async fn ends(body: &mut Body) -> bool {
    tokio::time::timeout(std::time::Duration::from_secs(2), async {
        while let Some(frame) = body.frame().await {
            frame.unwrap();
        }
    })
    .await
    .is_ok()
}

#[tokio::test]
async fn a_token_streams_notifications_until_it_is_revoked() {
    let t = team().await;
    let (token, id) = token_for(&t.env, &t.user, "Bell").await;
    let request = Request::get("/api/v1/notifications/stream")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let app: Router =
        router(t.env.state.clone()).layer(MockConnectInfo(SocketAddr::from((CLIENT, 4711))));
    let response = app.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let mut body = response.into_body();
    // The job that closes the streams of ended sessions leaves it open.
    let closed = gateway_streams::run(&t.env.state).await.unwrap();
    assert!(closed.is_empty(), "{closed:?}");
    let reply = t
        .env
        .as_user(&t.user, Method::DELETE, &format!("/auth/tokens/{id}"), None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert!(ends(&mut body).await, "revoked: the stream ends");

    // Expired without the API: the job finds it.
    let (token, id) = token_for(&t.env, &t.user, "Bell 2").await;
    let request = Request::get("/api/v1/notifications/stream")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let app: Router =
        router(t.env.state.clone()).layer(MockConnectInfo(SocketAddr::from((CLIENT, 4711))));
    let mut body = app.oneshot(request).await.unwrap().into_body();
    let expired = id.clone();
    t.env
        .sql(move |c| {
            c.execute(
                "UPDATE access_tokens SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?1",
                [&expired],
            )
        })
        .await;
    assert_eq!(gateway_streams::run(&t.env.state).await.unwrap(), [id]);
    assert!(ends(&mut body).await, "expired: the stream ends");
}
