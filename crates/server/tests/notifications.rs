//! Notifications: the internal endpoint for the apps
//! (secret, access, topics, texts, link, key, limits, switched off), the
//! browser API (list in the user's language, read – only in the list's
//! session –, remove, hidden without access), the limit of the bell, the
//! stream (first count, a new notification, the end with the session), the
//! channels per topic (the hub's security topic stays on) and the retention
//! job.

mod common;

use std::{net::SocketAddr, time::Duration};

use axum::{
    Router,
    body::Body,
    extract::connect_info::MockConnectInfo,
    http::{Method, Request, StatusCode, header},
};
use common::{Env, Reply, env};
use http_body_util::BodyExt as _;
use roedy_hub_server::{
    api,
    app::{internal_router, router},
    auth::session,
    db::repo::{notifications::MAX_PER_USER, users::Role},
    jobs::notification_retention,
    notifications::{self, Channel, Notification},
    signing,
};
use serde_json::{Value, json};
use tower::ServiceExt as _;

const APP_IP: [u8; 4] = [10, 0, 0, 7];

/// A hub with `anna` (administrator, signed in), `max` (user, signed in,
/// German) and `eva` (user), the example app paired as `mail` with its
/// topic `greetings`.
struct Hub {
    env: Env,
    anna: String,
    max: String,
    max_id: String,
    eva_id: String,
    secret: String,
}

async fn hub() -> Hub {
    let env = env().await;
    signing::rotate_now(&env.state.db, env.state.secrets.clone(), &env.state.keys)
        .await
        .unwrap();
    env.add_user("anna@example.com", Role::Admin).await;
    let max_id = env.add_user("max@example.com", Role::User).await;
    let eva_id = env.add_user("eva@example.com", Role::User).await;
    let anna = env.session_for("anna@example.com").await;
    let max = env.session_for("max@example.com").await;
    let reply = env
        .as_user(
            &anna,
            Method::POST,
            "/admin/apps",
            Some(json!({ "slug": "mail", "internal_url": "http://127.0.0.1:9" })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let code = reply.json()["pairing"]["code"].as_str().unwrap().to_owned();
    let mut hub = Hub {
        env,
        anna,
        max,
        max_id,
        eva_id,
        secret: String::new(),
    };
    let reply = hub
        .internal(
            Method::POST,
            "/pair",
            None,
            Some(json!({
                "code": code,
                "public_url": "https://app.example.com/mail",
                "manifest": roedy_hub_example::manifest(),
            })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    hub.secret = reply.json()["app_secret"].as_str().unwrap().to_owned();
    // German for max: texts at the bell follow the user's language.
    let reply = hub
        .env
        .as_user(&hub.max, Method::GET, "/settings", None)
        .await;
    let version = reply.json()["version"].clone();
    let reply = hub
        .env
        .as_user(
            &hub.max,
            Method::PUT,
            "/settings",
            Some(json!({ "version": version, "settings": { "lang": "de" } })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    // Sign-ins from new devices put security notices on the bell; start
    // empty.
    hub.env
        .sql(|c| c.execute("DELETE FROM notifications", []))
        .await;
    hub
}

fn greeting(key: Option<&str>) -> Value {
    json!({
        "topic": "greetings",
        "title": { "en": "Hello", "de": "Hallo" },
        "body": { "en": "From the example", "de": "Vom Beispiel" },
        "link": "/mail/inbox",
        "key": key,
    })
}

impl Hub {
    async fn internal(
        &self,
        method: Method,
        path: &str,
        secret: Option<&str>,
        body: Option<Value>,
    ) -> Reply {
        let mut builder = Request::builder()
            .method(method)
            .uri(format!("/internal/v1{path}"));
        if let Some(secret) = secret {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {secret}"));
        }
        let request = match body {
            Some(body) => builder
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body.to_string())),
            None => builder.body(Body::empty()),
        }
        .unwrap();
        let router: Router = internal_router(self.env.state.clone())
            .layer(MockConnectInfo(SocketAddr::from((APP_IP, 4711))));
        let response = router.oneshot(request).await.unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        Reply {
            status,
            headers,
            body: String::from_utf8(bytes.to_vec()).unwrap(),
        }
    }

    async fn send(&self, sub: &str, body: Value) -> Reply {
        self.internal(
            Method::POST,
            &format!("/users/{sub}/notifications"),
            Some(&self.secret),
            Some(body),
        )
        .await
    }

    async fn max(&self, method: Method, path: &str, body: Option<Value>) -> Reply {
        self.env.as_user(&self.max, method, path, body).await
    }

    /// `count` notifications of the hub at max's bell, "No. 1" the oldest:
    /// more than the internal endpoint takes in a minute.
    async fn fill(&self, count: usize) {
        let max = self.max_id.clone();
        self.env
            .sql(move |c| {
                let tx = c.unchecked_transaction()?;
                for i in 1..=count {
                    let title = notifications::texts(|_| format!("No. {i}"));
                    let new = Notification {
                        user_id: &max,
                        app_id: None,
                        topic: "security",
                        title: &title,
                        body: None,
                        link: None,
                        key: None,
                    };
                    let sent = notifications::send(&tx, &new, &[Channel::App]).unwrap();
                    assert!(sent.at_bell());
                }
                tx.commit()
            })
            .await;
    }

    /// The body of max's stream.
    async fn stream(&self) -> Body {
        let request = Request::get("/api/v1/notifications/stream")
            .header(header::COOKIE, format!("{}={}", session::COOKIE, self.max))
            .header(api::CSRF_HEADER, "fetch")
            .body(Body::empty())
            .unwrap();
        let app: Router = router(self.env.state.clone())
            .layer(MockConnectInfo(SocketAddr::from((common::CLIENT, 4711))));
        let response = app.oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()["content-type"], "text/event-stream");
        response.into_body()
    }
}

#[tokio::test]
async fn an_app_sends_a_notification_to_a_user_with_access() {
    let hub = hub().await;
    let reply = hub.send(&hub.max_id, greeting(Some("hello-1"))).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let id = reply.json()["id"].as_str().unwrap().to_owned();
    assert_eq!(reply.json()["channels"], json!(["app"]));
    // The same key again: the same notification, nothing new.
    let again = hub.send(&hub.max_id, greeting(Some("hello-1"))).await;
    assert_eq!(again.status, StatusCode::OK, "{}", again.body);
    assert_eq!(again.json()["id"], id.as_str());

    let list = hub.max(Method::GET, "/notifications", None).await;
    assert_eq!(list.status, StatusCode::OK, "{}", list.body);
    let json = list.json();
    assert_eq!(json["unread"], 1);
    assert_eq!(json["more"], false);
    let n = &json["notifications"][0];
    assert_eq!(n["id"], id.as_str());
    assert_eq!(n["title"], "Hallo");
    assert_eq!(n["body"], "Vom Beispiel");
    assert_eq!(n["link"], "/mail/inbox");
    assert_eq!(n["topic"], "greetings");
    assert_eq!(n["read"], false);
    assert_eq!(n["app"]["slug"], "mail");
    assert_eq!(n["app"]["name"], "Beispiel");
    assert!(
        n["app"]["icon"]
            .as_str()
            .unwrap()
            .starts_with("/api/v1/apps/mail/icon.svg?v=")
    );
    // Nobody else sees it.
    let anna = hub
        .env
        .as_user(&hub.anna, Method::GET, "/notifications", None)
        .await;
    assert_eq!(anna.json()["notifications"], json!([]));
}

#[tokio::test]
async fn the_internal_endpoint_checks_secret_access_and_fields() {
    let hub = hub().await;
    let path = format!("/users/{}/notifications", hub.max_id);
    let wrong = hub
        .internal(Method::POST, &path, Some("rhs_wrong"), Some(greeting(None)))
        .await;
    assert_eq!(wrong.status, StatusCode::UNAUTHORIZED);
    assert_eq!(wrong.error(), "invalid_app_credentials");

    let fields = hub
        .send(
            &hub.max_id,
            json!({ "topic": "other", "title": { "en": "Hi" }, "link": "/hub/admin" }),
        )
        .await;
    assert_eq!(fields.status, StatusCode::BAD_REQUEST, "{}", fields.body);
    assert_eq!(fields.error(), "invalid_notification");
    assert_eq!(
        fields.json()["fields"],
        json!({
            "topic": { "code": "unknown_topic" },
            "title.de": { "code": "required" },
            "link": { "code": "invalid" },
        })
    );

    let unknown = hub.send("01JUNKNOWN", greeting(None)).await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
    assert_eq!(unknown.error(), "no_access");

    // Without access to the app.
    let eva = hub.eva_id.clone();
    hub.env
        .sql(move |c| c.execute("DELETE FROM app_access WHERE user_id = ?1", [eva]))
        .await;
    let none = hub.send(&hub.eva_id, greeting(None)).await;
    assert_eq!(none.status, StatusCode::NOT_FOUND);
    assert_eq!(none.error(), "no_access");

    let max = hub.max_id.clone();
    hub.env
        .sql(move |c| c.execute("UPDATE users SET status = 'locked' WHERE id = ?1", [max]))
        .await;
    let locked = hub.send(&hub.max_id, greeting(None)).await;
    assert_eq!(locked.status, StatusCode::FORBIDDEN);
    assert_eq!(locked.error(), "user_locked");
}

#[tokio::test]
async fn switched_off_apps_send_nothing_and_their_notifications_hide() {
    let hub = hub().await;
    assert_eq!(
        hub.send(&hub.max_id, greeting(None)).await.status,
        StatusCode::CREATED
    );
    let off = hub
        .env
        .as_user(
            &hub.anna,
            Method::PATCH,
            "/admin/apps/mail",
            Some(json!({ "enabled": false })),
        )
        .await;
    assert_eq!(off.status, StatusCode::OK, "{}", off.body);
    let refused = hub.send(&hub.max_id, greeting(None)).await;
    assert_eq!(refused.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(refused.error(), "app_disabled");
    let list = hub.max(Method::GET, "/notifications", None).await;
    assert_eq!(list.json()["unread"], 0);
    assert_eq!(list.json()["notifications"], json!([]));
    let on = hub
        .env
        .as_user(
            &hub.anna,
            Method::PATCH,
            "/admin/apps/mail",
            Some(json!({ "enabled": true })),
        )
        .await;
    assert_eq!(on.status, StatusCode::OK, "{}", on.body);
    let list = hub.max(Method::GET, "/notifications", None).await;
    assert_eq!(list.json()["unread"], 1);
}

#[tokio::test]
async fn sending_is_limited_per_user() {
    let hub = hub().await;
    for _ in 0..60 {
        let reply = hub.send(&hub.max_id, greeting(None)).await;
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    }
    let limited = hub.send(&hub.max_id, greeting(None)).await;
    assert_eq!(limited.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(limited.header("retry-after").is_some());
    // Another user is not affected.
    let eva = hub.send(&hub.eva_id, greeting(None)).await;
    assert_eq!(eva.status, StatusCode::CREATED, "{}", eva.body);
}

#[tokio::test]
async fn read_page_and_remove() {
    let hub = hub().await;
    let mut ids = Vec::new();
    for i in 0..3 {
        let reply = hub
            .send(&hub.max_id, greeting(Some(&format!("k{i}"))))
            .await;
        ids.push(reply.json()["id"].as_str().unwrap().to_owned());
    }
    let page = hub.max(Method::GET, "/notifications?limit=2", None).await;
    let json = page.json();
    assert_eq!(json["more"], true);
    assert_eq!(json["notifications"][0]["id"], ids[2].as_str());
    let rest = hub
        .max(
            Method::GET,
            &format!("/notifications?limit=2&before={}", ids[1]),
            None,
        )
        .await;
    assert_eq!(rest.json()["notifications"][0]["id"], ids[0].as_str());
    assert_eq!(rest.json()["more"], false);
    let bad = hub.max(Method::GET, "/notifications?limit=0", None).await;
    assert_eq!(bad.status, StatusCode::BAD_REQUEST);

    let read = hub
        .max(
            Method::POST,
            "/notifications/read",
            Some(json!({ "ids": [ids[0]] })),
        )
        .await;
    assert_eq!(read.status, StatusCode::OK, "{}", read.body);
    assert_eq!(read.json()["unread"], 2);
    let conflict = hub
        .max(
            Method::POST,
            "/notifications/read",
            Some(json!({ "ids": [], "all": true })),
        )
        .await;
    assert_eq!(conflict.status, StatusCode::UNPROCESSABLE_ENTITY);
    let all = hub
        .max(
            Method::POST,
            "/notifications/read",
            Some(json!({ "all": true })),
        )
        .await;
    assert_eq!(all.json()["unread"], 0);

    let others = hub
        .env
        .as_user(
            &hub.anna,
            Method::DELETE,
            &format!("/notifications/{}", ids[1]),
            None,
        )
        .await;
    assert_eq!(others.status, StatusCode::NOT_FOUND);
    let removed = hub
        .max(Method::DELETE, &format!("/notifications/{}", ids[1]), None)
        .await;
    assert_eq!(removed.status, StatusCode::NO_CONTENT);
    let list = hub.max(Method::GET, "/notifications", None).await;
    assert_eq!(list.json()["notifications"].as_array().unwrap().len(), 2);
    // A removed one still holds its key.
    let again = hub.send(&hub.max_id, greeting(Some("k1"))).await;
    assert_eq!(again.status, StatusCode::OK);
    assert_eq!(again.json()["id"], ids[1].as_str());
    // Modifying requests need the CSRF header.
    let csrf = hub
        .env
        .without_csrf(
            Method::POST,
            "/notifications/read",
            json!({ "all": true }),
            &[(session::COOKIE, &hub.max)],
        )
        .await;
    assert_eq!(csrf.status, StatusCode::FORBIDDEN);
    let signed_out = hub
        .env
        .request(Method::GET, "/notifications", None, &[])
        .await;
    assert_eq!(signed_out.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn read_ids_limit_and_user_isolation() {
    let hub = hub().await;
    let own = hub.send(&hub.max_id, greeting(None)).await;
    let other = hub.send(&hub.eva_id, greeting(None)).await;
    for reply in [&own, &other] {
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    }
    let own_id = own.json()["id"].as_str().unwrap().to_owned();
    let other_id = other.json()["id"].as_str().unwrap().to_owned();

    let mut ids = vec!["unknown".to_owned(); 198];
    ids.extend([other_id.clone(), own_id.clone()]);
    let mut oversized = ids.clone();
    oversized.push(own_id);
    let rejected = hub
        .max(
            Method::POST,
            "/notifications/read",
            Some(json!({ "ids": oversized })),
        )
        .await;
    assert_eq!(rejected.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(rejected.json()["fields"]["ids"]["code"], "too_many");
    let list = hub.max(Method::GET, "/notifications", None).await;
    assert_eq!(list.json()["unread"], 1);

    let read = hub
        .max(
            Method::POST,
            "/notifications/read",
            Some(json!({ "ids": ids })),
        )
        .await;
    assert_eq!(read.status, StatusCode::OK, "{}", read.body);
    assert_eq!(read.json(), json!({ "unread": 0 }));

    let eva_id = hub.eva_id.clone();
    let unread = hub
        .env
        .sql(move |conn| roedy_hub_server::db::repo::notifications::unread(conn, &eva_id))
        .await;
    assert_eq!(unread, 1);
}

/// The list names its account and its session; what is read in it counts only there.
#[tokio::test]
async fn reading_belongs_to_the_session_of_the_list() {
    let hub = hub().await;
    let mut ids = Vec::new();
    for _ in 0..2 {
        let reply = hub.send(&hub.max_id, greeting(None)).await;
        ids.push(reply.json()["id"].as_str().unwrap().to_owned());
    }
    let list = hub.max(Method::GET, "/notifications", None).await.json();
    let own = list["session"].as_str().unwrap().to_owned();
    let session = hub.max(Method::GET, "/session", None).await.json();
    assert_eq!(own, session["session"]["id"]);
    assert_eq!(list["account"], session["user"]["id"]);
    let path = "/notifications/read";

    // Made in another session (another tab signed in since): nothing changes.
    let anna = hub
        .env
        .as_user(&hub.anna, Method::GET, "/notifications", None)
        .await
        .json()["session"]
        .clone();
    assert_ne!(own, anna);
    for body in [
        json!({ "all": true, "session": anna }),
        json!({ "ids": [ids[0]], "session": anna }),
    ] {
        let reply = hub.max(Method::POST, path, Some(body)).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
        assert_eq!(reply.error(), "session_mismatch");
    }
    let list = hub.max(Method::GET, "/notifications", None).await;
    assert_eq!(list.json()["unread"], 2);

    // In the list's own session, and without naming one.
    let one = json!({ "ids": [ids[0]], "session": own });
    let one = hub.max(Method::POST, path, Some(one)).await;
    assert_eq!(one.status, StatusCode::OK, "{}", one.body);
    assert_eq!(one.json(), json!({ "unread": 1 }));
    let all = json!({ "all": true, "session": own });
    let all = hub.max(Method::POST, path, Some(all)).await;
    assert_eq!(all.json(), json!({ "unread": 0 }));
    hub.send(&hub.max_id, greeting(None)).await;
    let any = hub
        .max(Method::POST, path, Some(json!({ "all": true })))
        .await;
    assert_eq!(any.json(), json!({ "unread": 0 }));
}

#[tokio::test]
async fn channels_per_topic() {
    let hub = hub().await;
    let settings = hub.max(Method::GET, "/notifications/settings", None).await;
    assert_eq!(settings.status, StatusCode::OK, "{}", settings.body);
    let sources = settings.json()["sources"].clone();
    assert_eq!(sources[0]["app"], Value::Null);
    assert_eq!(sources[0]["topics"][0]["id"], "security");
    assert_eq!(sources[0]["topics"][0]["name"], "Sicherheit");
    assert_eq!(sources[0]["topics"][0]["locked"], json!(["app", "email"]));
    assert_eq!(sources[0]["topics"].as_array().unwrap().len(), 1);
    assert_eq!(sources[1]["app"]["slug"], "mail");
    assert_eq!(
        sources[1]["topics"][0],
        json!({
            "id": "greetings", "name": "Grüße",
            "description": "Von der Seite des Beispiels gesendet",
            "channels": ["app"], "defaults": ["app"], "locked": [],
        })
    );

    // Off at the bell: the app's notification is not stored.
    let off = hub
        .max(
            Method::PUT,
            "/notifications/settings",
            Some(json!({ "app": "mail", "topic": "greetings", "channels": [] })),
        )
        .await;
    assert_eq!(off.status, StatusCode::OK, "{}", off.body);
    assert_eq!(off.json()["sources"][1]["topics"][0]["channels"], json!([]));
    let skipped = hub.send(&hub.max_id, greeting(None)).await;
    assert_eq!(skipped.status, StatusCode::OK, "{}", skipped.body);
    assert_eq!(skipped.json(), json!({ "id": null, "channels": [] }));
    // Eva still gets it.
    assert_eq!(
        hub.send(&hub.eva_id, greeting(None)).await.status,
        StatusCode::CREATED
    );
    // Back to the defaults.
    let reset = hub
        .max(
            Method::PUT,
            "/notifications/settings",
            Some(json!({ "app": "mail", "topic": "greetings", "channels": null })),
        )
        .await;
    assert_eq!(
        reset.json()["sources"][1]["topics"][0]["channels"],
        json!(["app"])
    );

    // The security topic cannot be switched off.
    let security = hub
        .max(
            Method::PUT,
            "/notifications/settings",
            Some(json!({ "app": null, "topic": "security", "channels": ["push"] })),
        )
        .await;
    assert_eq!(
        security.json()["sources"][0]["topics"][0]["channels"],
        json!(["app", "email", "push"])
    );
    for (body, status) in [
        (
            json!({ "app": null, "topic": "nope", "channels": [] }),
            StatusCode::NOT_FOUND,
        ),
        (
            json!({ "app": "other", "topic": "greetings", "channels": [] }),
            StatusCode::NOT_FOUND,
        ),
        (
            json!({ "app": "mail", "topic": "greetings", "channels": ["fax"] }),
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
        // Made in another session (the page's tab is behind): nothing changes.
        (
            json!({ "app": null, "topic": "security", "channels": [], "session": "01JOTHER" }),
            StatusCode::CONFLICT,
        ),
    ] {
        let reply = hub
            .max(Method::PUT, "/notifications/settings", Some(body))
            .await;
        assert_eq!(reply.status, status, "{}", reply.body);
    }
}

#[tokio::test]
async fn security_notices_reach_the_bell() {
    let hub = hub().await;
    // A sign-in from another device.
    let reply = hub
        .env
        .send(
            [198, 51, 100, 20],
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "max@example.com", "password": common::PASSWORD })),
            &[],
            &[],
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let list = hub.max(Method::GET, "/notifications", None).await;
    let n = &list.json()["notifications"][0];
    assert_eq!(n["app"], Value::Null);
    assert_eq!(n["topic"], "security");
    assert_eq!(n["title"], "Neue Anmeldung");
    assert_eq!(n["link"], "/hub/account/security");
}

/// The next `data:` of an SSE body, within a second; `None` at its end.
async fn next_event(body: &mut Body) -> Option<String> {
    loop {
        let frame = tokio::time::timeout(Duration::from_secs(2), body.frame())
            .await
            .expect("no event within 2 s")?
            .unwrap();
        let Ok(data) = frame.into_data() else {
            continue;
        };
        let text = String::from_utf8(data.to_vec()).unwrap();
        if let Some(line) = text.lines().find(|line| line.starts_with("data:")) {
            return Some(line.trim_start_matches("data:").trim().to_owned());
        }
    }
}

#[tokio::test]
async fn the_stream_tells_every_change_and_ends_with_the_session() {
    let hub = hub().await;
    hub.send(&hub.max_id, greeting(None)).await;
    let mut body = hub.stream().await;
    assert_eq!(next_event(&mut body).await.unwrap(), r#"{"unread":1}"#);

    // Changing app visibility updates an already open bell without a reconnect.
    for (enabled, unread) in [(false, 0), (true, 1)] {
        let reply = hub
            .env
            .as_user(
                &hub.anna,
                Method::PATCH,
                "/admin/apps/mail",
                Some(json!({ "enabled": enabled })),
            )
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        let event = next_event(&mut body).await.unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&event).unwrap(),
            json!({ "unread": unread })
        );
    }

    hub.send(&hub.max_id, greeting(None)).await;
    assert_eq!(next_event(&mut body).await.unwrap(), r#"{"unread":2}"#);
    hub.max(
        Method::POST,
        "/notifications/read",
        Some(json!({ "all": true })),
    )
    .await;
    assert_eq!(next_event(&mut body).await.unwrap(), r#"{"unread":0}"#);

    let out = hub.max(Method::POST, "/auth/logout", None).await;
    assert!(out.status.is_success(), "{}", out.body);
    assert_eq!(next_event(&mut body).await, None);

    // Signed out: no stream.
    let signed_out = hub
        .env
        .request(Method::GET, "/notifications/stream", None, &[])
        .await;
    assert_eq!(signed_out.status, StatusCode::UNAUTHORIZED);
}

/// At any time, not only once the retention job has run.
#[tokio::test]
async fn the_bell_holds_the_newest_200() {
    let hub = hub().await;
    hub.fill(MAX_PER_USER + 1).await;
    let all = format!("/notifications?limit={MAX_PER_USER}");
    let list = hub.max(Method::GET, &all, None).await.json();
    let shown = list["notifications"].as_array().unwrap();
    assert_eq!(shown.len(), 200);
    assert_eq!(shown[0]["title"], "No. 201");
    assert_eq!(shown[199]["title"], "No. 2");
    assert_eq!(list["more"], false);
    assert_eq!(list["unread"], 200);
    // The oldest is off the bell, not deleted.
    assert_eq!(hub.env.count("notifications").await, 201);

    // The next one changes the list, but not the number: the stream tells it
    // all the same.
    let mut body = hub.stream().await;
    assert_eq!(next_event(&mut body).await.unwrap(), r#"{"unread":200}"#);
    let sent = hub.send(&hub.max_id, greeting(None)).await;
    assert_eq!(sent.status, StatusCode::CREATED, "{}", sent.body);
    assert_eq!(next_event(&mut body).await.unwrap(), r#"{"unread":200}"#);
    let list = hub.max(Method::GET, &all, None).await.json();
    assert_eq!(list["notifications"][0]["id"], sent.json()["id"]);
    assert_eq!(list["notifications"][199]["title"], "No. 3");
    assert_eq!(list["more"], false);
}

#[tokio::test]
async fn retention_keeps_the_newest() {
    let hub = hub().await;
    for _ in 0..3 {
        hub.send(&hub.max_id, greeting(None)).await;
    }
    hub.env
        .sql(|c| {
            c.execute(
                "UPDATE notifications SET created_at = '2020-01-01T00:00:00.000Z' \
                 WHERE rowid = (SELECT min(rowid) FROM notifications)",
                [],
            )
        })
        .await;
    assert_eq!(
        notification_retention::run(&hub.env.state).await.unwrap(),
        1
    );
    assert_eq!(hub.env.count("notifications").await, 2);
}
