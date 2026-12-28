//! Notifications by email and web push against a push
//! service and a mail server in the test: the push API (VAPID key,
//! subscriptions per session, the test message, the end with the session),
//! a notification of an app on every channel, the bell switched off, quiet
//! hours and the digest – also for what has left the full bell –, security at
//! once, retries and unsubscribed browsers. The "browser" decrypts every
//! message like a real one (RFC 8291).
//!
//! Taken over in part from Roedy Mail (`crates/server/tests/push.rs`).

mod common;
mod fake_stalwart;

use std::{
    collections::VecDeque,
    net::SocketAddr,
    sync::{Arc, Mutex},
};

use axum::{
    Router,
    body::{Body, Bytes},
    extract::{State, connect_info::MockConnectInfo},
    http::{HeaderMap, Method, Request, StatusCode, header},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use common::{Env, Reply, env};
use fake_stalwart::{MAIL_PASSWORD, MAIL_USER, MailState, Server};
use http_body_util::BodyExt as _;
use jiff::Timestamp;
use ring::{
    agreement::{self, ECDH_P256, EphemeralPrivateKey, UnparsedPublicKey},
    rand::{SecureRandom as _, SystemRandom},
};
use roedy_hub_server::{
    api::push::test_text,
    app::internal_router,
    db::repo::{notifications::MAX_PER_USER, push_subscriptions, users::Role},
    jobs::{notification_mailer, notification_retention, push_sender},
    notifications::{self, Channel, HubTopic, Notification},
    push::ece,
    settings::Language,
    signing,
};
use serde_json::{Value, json};
use tower::ServiceExt as _;

const APP_IP: [u8; 4] = [10, 0, 0, 7];
/// 23:30 in Berlin, the default time zone (quiet hours 22:00 to 07:00).
const NIGHT: &str = "2026-11-04T22:30:00Z";
/// 08:30 in Berlin.
const MORNING: &str = "2026-11-05T07:30:00Z";
/// When the notifications of the timed tests were sent: 21:00 in Berlin.
const EVENING: &str = "2026-11-04T20:00:00Z";

/// What arrives at the push service.
struct Received {
    path: String,
    headers: HeaderMap,
    body: Vec<u8>,
}

/// Push service in the test: accepts everything (201) unless `answers`
/// names something else in turn.
#[derive(Clone, Default)]
struct PushService {
    received: Arc<Mutex<Vec<Received>>>,
    answers: Arc<Mutex<VecDeque<StatusCode>>>,
}

impl PushService {
    async fn start() -> (Self, String) {
        let service = Self::default();
        let app = Router::new().fallback(receive).with_state(service.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (service, url)
    }

    fn answer(&self, status: StatusCode) {
        self.answers.lock().unwrap().push_back(status);
    }

    fn take(&self) -> Vec<Received> {
        std::mem::take(&mut *self.received.lock().unwrap())
    }
}

async fn receive(State(service): State<PushService>, request: Request<Body>) -> StatusCode {
    let path = request.uri().path().to_owned();
    let headers = request.headers().clone();
    let body: Bytes = request.into_body().collect().await.unwrap().to_bytes();
    service.received.lock().unwrap().push(Received {
        path,
        headers,
        body: body.to_vec(),
    });
    service
        .answers
        .lock()
        .unwrap()
        .pop_front()
        .unwrap_or(StatusCode::CREATED)
}

/// A browser with key pair and secret; `ring` allows one key exchange per
/// key, so a new browser per message to read.
struct Browser {
    key: Option<EphemeralPrivateKey>,
    public: Vec<u8>,
    auth: [u8; 16],
}

impl Browser {
    fn new() -> Self {
        let rng = SystemRandom::new();
        let key = EphemeralPrivateKey::generate(&ECDH_P256, &rng).unwrap();
        let public = key.compute_public_key().unwrap().as_ref().to_vec();
        let mut auth = [0; 16];
        rng.fill(&mut auth).unwrap();
        Self {
            key: Some(key),
            public,
            auth,
        }
    }

    fn json(&self, endpoint: &str) -> Value {
        json!({
            "endpoint": endpoint,
            "expirationTime": null,
            "keys": {
                "p256dh": URL_SAFE_NO_PAD.encode(&self.public),
                "auth": URL_SAFE_NO_PAD.encode(self.auth),
            },
        })
    }

    fn read(&mut self, body: &[u8]) -> Value {
        let peer = UnparsedPublicKey::new(&ECDH_P256, ece::sender_key(body).unwrap().to_vec());
        let ecdh =
            agreement::agree_ephemeral(self.key.take().unwrap(), &peer, <[u8]>::to_vec).unwrap();
        let plain = ece::decrypt(&ecdh, &self.auth, &self.public, body).unwrap();
        serde_json::from_slice(&plain).unwrap()
    }
}

/// A hub with `anna` (administrator) and `alex` (user, signed in), the
/// example app paired as `mail` with its topic `greetings`, a push service
/// and a mail server.
struct Hub {
    env: Env,
    alex: String,
    alex_id: String,
    secret: String,
    push: PushService,
    push_url: String,
    mail: Server,
}

async fn hub() -> Hub {
    let env = env().await;
    signing::rotate_now(&env.state.db, env.state.secrets.clone(), &env.state.keys)
        .await
        .unwrap();
    env.add_user("anna@example.com", Role::Admin).await;
    let alex_id = env.add_user("alex@example.com", Role::User).await;
    let anna = env.session_for("anna@example.com").await;
    let alex = env.session_for("alex@example.com").await;
    let mail = Server::start().await;
    env.configure_mail(&mail.url, MAIL_USER, MAIL_PASSWORD)
        .await;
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
    let (push, push_url) = PushService::start().await;
    let mut hub = Hub {
        env,
        alex,
        alex_id,
        secret: String::new(),
        push,
        push_url,
        mail,
    };
    let reply = hub
        .internal(
            "/pair",
            None,
            json!({
                "code": code,
                "public_url": "https://app.example.com/mail",
                "manifest": roedy_hub_example::manifest(),
            }),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    hub.secret = reply.json()["app_secret"].as_str().unwrap().to_owned();
    // The sign-ins' security notices: start empty.
    hub.env
        .sql(|c| {
            c.execute("DELETE FROM notifications", [])?;
            Ok(())
        })
        .await;
    hub
}

impl Hub {
    async fn internal(&self, path: &str, secret: Option<&str>, body: Value) -> Reply {
        let mut builder = Request::builder()
            .method(Method::POST)
            .uri(format!("/internal/v1{path}"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(secret) = secret {
            builder = builder.header(header::AUTHORIZATION, format!("Bearer {secret}"));
        }
        let request = builder.body(Body::from(body.to_string())).unwrap();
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

    /// The example app sends `greetings` to alex.
    async fn greet(&self) -> Reply {
        self.internal(
            &format!("/users/{}/notifications", self.alex_id),
            Some(&self.secret),
            json!({
                "topic": "greetings",
                "title": { "en": "Hello", "de": "Hallo" },
                "body": { "en": "From the example", "de": "Vom Beispiel" },
                "link": "/mail/inbox",
            }),
        )
        .await
    }

    async fn alex(&self, method: Method, path: &str, body: Option<Value>) -> Reply {
        self.env.as_user(&self.alex, method, path, body).await
    }

    /// Changes alex's settings.
    async fn settings(&self, changes: Value) {
        let version = self.alex(Method::GET, "/settings", None).await.json()["version"].clone();
        let reply = self
            .alex(
                Method::PUT,
                "/settings",
                Some(json!({ "version": version, "settings": changes })),
            )
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }

    /// alex's channels for a topic of `app` (`null`: the hub).
    async fn channels(&self, app: Value, topic: &str, channels: Value) {
        let reply = self
            .alex(
                Method::PUT,
                "/notifications/settings",
                Some(json!({ "app": app, "topic": topic, "channels": channels })),
            )
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }

    /// Subscribes `browser` in alex's session through the API and points
    /// it at the push service in the test (the API takes `https` only).
    async fn subscribe(&self, browser: &Browser) -> String {
        let path = format!("/wpush/{}", self.env.count("push_subscriptions").await);
        let reply = self
            .alex(
                Method::POST,
                "/push/subscriptions",
                Some(browser.json(&format!("https://push.example.com{path}"))),
            )
            .await;
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
        let id = reply.json()["id"].as_str().unwrap().to_owned();
        // The same browser and session at the push service in the test, in
        // the subscription's place.
        let endpoint = format!("{}{path}", self.push_url);
        let (row, user, secrets) = (id, self.alex_id.clone(), self.env.state.secrets.clone());
        let (p256dh, auth) = (browser.public.clone(), browser.auth);
        self.env
            .sql(move |c| {
                let session: String = c.query_row(
                    "SELECT session_id FROM push_subscriptions WHERE id = ?1",
                    [&row],
                    |r| r.get(0),
                )?;
                c.execute("DELETE FROM push_subscriptions WHERE id = ?1", [&row])?;
                let new = push_subscriptions::New {
                    endpoint: &endpoint,
                    p256dh: &p256dh,
                    auth: &auth,
                    expires_at: None,
                };
                Ok(
                    push_subscriptions::upsert(c, &secrets, &user, &session, &new)
                        .unwrap()
                        .0,
                )
            })
            .await
    }

    async fn push_at(&self, now: &str) {
        push_sender::run_at(&self.env.state, now.parse().unwrap())
            .await
            .unwrap();
    }

    async fn mail_at(&self, now: &str) {
        notification_mailer::run_at(&self.env.state, now.parse().unwrap())
            .await
            .unwrap();
    }

    /// Mails to alex with `subject`.
    fn mails(&self, subject: &str) -> Vec<Value> {
        self.mail
            .mail()
            .sent_to("alex@example.com")
            .into_iter()
            .filter(|mail| mail["subject"] == subject)
            .cloned()
            .collect()
    }

    /// Mails to alex from the notifications (the sign-ins' security notices
    /// may still arrive from the background).
    fn notification_mails(&self) -> Vec<Value> {
        let mut mails = self.mails("Hello");
        mails.extend(self.mails("Hi"));
        mails.extend(self.mails("Your Roedy Hub digest"));
        mails
    }

    /// The notifications' time, for the tests with quiet hours and digests.
    async fn sent_at(&self, at: &'static str) {
        self.env
            .sql(move |c| {
                c.execute("UPDATE notifications SET created_at = ?1", [at])?;
                Ok(())
            })
            .await;
    }
}

#[tokio::test]
async fn push_subscriptions_belong_to_the_session() {
    let hub = hub().await;
    let reply = hub.alex(Method::GET, "/push/vapid-public-key", None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let key = URL_SAFE_NO_PAD
        .decode(reply.json()["key"].as_str().unwrap())
        .unwrap();
    assert_eq!((key.len(), key[0]), (65, 4));
    // The same key on every call (kept in the database).
    let again = hub.alex(Method::GET, "/push/vapid-public-key", None).await;
    assert_eq!(again.json()["key"], reply.json()["key"]);

    // Only `https`, never an address in a non-public network, valid keys.
    let browser = Browser::new();
    for (endpoint, code) in [
        ("http://push.example.com/x", "invalid"),
        ("https://10.1.2.3/x", "private"),
        ("https://[::1]/x", "private"),
    ] {
        let reply = hub
            .alex(
                Method::POST,
                "/push/subscriptions",
                Some(browser.json(endpoint)),
            )
            .await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{endpoint}");
        assert_eq!(
            reply.json()["fields"]["endpoint"]["code"],
            code,
            "{endpoint}"
        );
    }
    let mut bad = browser.json("https://push.example.com/x");
    bad["keys"]["auth"] = json!("AAAA");
    let reply = hub
        .alex(Method::POST, "/push/subscriptions", Some(bad))
        .await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);

    let endpoint = "https://push.example.com/wpush/one";
    let reply = hub
        .alex(
            Method::POST,
            "/push/subscriptions",
            Some(browser.json(endpoint)),
        )
        .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let id = reply.json()["id"].clone();
    assert_eq!(reply.json()["current"], true);
    assert_eq!(reply.json()["device"], "Firefox on Linux");
    // The same browser again (every start of the web app): the same entry.
    let reply = hub
        .alex(
            Method::POST,
            "/push/subscriptions",
            Some(browser.json(endpoint)),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["id"], id);
    let list = hub.alex(Method::GET, "/push/subscriptions", None).await;
    assert_eq!(list.json()["subscriptions"].as_array().unwrap().len(), 1);

    // Signing out ends the session and with it the subscription.
    let reply = hub.alex(Method::POST, "/auth/logout", None).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    assert_eq!(hub.env.count("push_subscriptions").await, 0);
}

#[tokio::test]
async fn the_test_message_reaches_this_browser() {
    let hub = hub().await;
    let reply = hub.alex(Method::POST, "/push/test", None).await;
    assert_eq!(reply.status, StatusCode::CONFLICT);
    assert_eq!(reply.error(), "no_subscription");

    let mut browser = Browser::new();
    hub.subscribe(&browser).await;
    let reply = hub.alex(Method::POST, "/push/test", None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["sent"], 1);
    let received = hub.push.take();
    assert_eq!(received.len(), 1);
    let message = browser.read(&received[0].body);
    assert_eq!(message["title"], "Roedy Hub");
    assert_eq!(message["body"], test_text(Language::English));
    assert_eq!(message["data"]["url"], "/hub/start");
    let auth = received[0].headers[header::AUTHORIZATION].to_str().unwrap();
    assert!(auth.starts_with("vapid t="), "{auth}");
    assert_eq!(received[0].headers[header::CONTENT_ENCODING], "aes128gcm");

    // The push service no longer knows the browser: gone, 409.
    hub.push.answer(StatusCode::GONE);
    let reply = hub.alex(Method::POST, "/push/test", None).await;
    assert_eq!(reply.error(), "no_subscription");
    assert_eq!(hub.env.count("push_subscriptions").await, 0);
}

#[tokio::test]
async fn a_notification_goes_out_on_every_channel_the_user_chose() {
    let hub = hub().await;
    hub.settings(json!({ "lang": "de", "email_digest": "instant" }))
        .await;
    hub.channels(json!("mail"), "greetings", json!(["app", "email", "push"]))
        .await;
    // Without a subscribed browser push is left out.
    let reply = hub.greet().await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    assert_eq!(reply.json()["channels"], json!(["app", "email"]));

    let mut browser = Browser::new();
    hub.subscribe(&browser).await;
    let reply = hub.greet().await;
    assert_eq!(reply.json()["channels"], json!(["app", "email", "push"]));
    let id = reply.json()["id"].as_str().unwrap().to_owned();

    let now = Timestamp::now().to_string();
    hub.push_at(&now).await;
    let received = hub.push.take();
    assert_eq!(received.len(), 1);
    assert!(received[0].path.starts_with("/wpush/"));
    assert_eq!(received[0].headers["urgency"], "normal");
    let message = browser.read(&received[0].body);
    assert_eq!(message["title"], "Hallo");
    assert_eq!(message["body"], "Vom Beispiel");
    assert_eq!(message["tag"], id.as_str());
    assert_eq!(message["data"]["url"], "/mail/inbox");

    hub.mail_at(&now).await;
    let mails = hub.mails("Hallo");
    assert_eq!(mails.len(), 2, "each on its own, in German");
    let text = MailState::text(&mails[0]);
    assert!(text.contains("Vom Beispiel"), "{text}");
    assert!(text.contains("Beispiel, "), "the app's name: {text}");
    assert!(
        text.contains("https://app.example.com/mail/inbox"),
        "{text}"
    );
    assert_eq!(hub.env.count("notification_deliveries").await, 0);

    // Nothing left: the next runs send nothing.
    hub.push_at(&now).await;
    hub.mail_at(&now).await;
    assert!(hub.push.take().is_empty());
    assert_eq!(hub.mails("Hallo").len(), 2);
}

/// Without a link of its own, push and email open the hub's home page.
#[tokio::test]
async fn a_notification_without_a_link_opens_the_home_page() {
    let hub = hub().await;
    hub.settings(json!({ "email_digest": "instant" })).await;
    hub.channels(json!("mail"), "greetings", json!(["email", "push"]))
        .await;
    let mut browser = Browser::new();
    hub.subscribe(&browser).await;
    let reply = hub
        .internal(
            &format!("/users/{}/notifications", hub.alex_id),
            Some(&hub.secret),
            json!({ "topic": "greetings", "title": { "en": "Hi", "de": "Hallo" } }),
        )
        .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);

    let now = Timestamp::now().to_string();
    hub.push_at(&now).await;
    let received = hub.push.take();
    assert_eq!(received.len(), 1);
    let message = browser.read(&received[0].body);
    assert_eq!(message["data"]["url"], "/hub/start");

    hub.mail_at(&now).await;
    let mails = hub.mails("Hi");
    assert_eq!(mails.len(), 1);
    let text = MailState::text(&mails[0]);
    assert!(
        text.lines()
            .any(|line| line == "https://app.example.com/hub/start"),
        "{text}"
    );
}

#[tokio::test]
async fn without_the_bell_only_email_and_push() {
    let hub = hub().await;
    hub.channels(json!("mail"), "greetings", json!(["email"]))
        .await;
    let reply = hub.greet().await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    assert_eq!(reply.json()["channels"], json!(["email"]));
    assert!(reply.json()["id"].is_string());
    let list = hub.alex(Method::GET, "/notifications", None).await;
    assert_eq!(list.json()["notifications"], json!([]));
    assert_eq!(list.json()["unread"], 0);
    assert_eq!(hub.env.count("notification_deliveries").await, 1);

    // A key used before still answers once every channel is off.
    let keyed = hub
        .internal(
            &format!("/users/{}/notifications", hub.alex_id),
            Some(&hub.secret),
            json!({ "topic": "greetings", "title": { "en": "Hi", "de": "Hallo" }, "key": "k1" }),
        )
        .await;
    assert_eq!(keyed.status, StatusCode::CREATED, "{}", keyed.body);
    hub.channels(json!("mail"), "greetings", json!([])).await;
    let again = hub
        .internal(
            &format!("/users/{}/notifications", hub.alex_id),
            Some(&hub.secret),
            json!({ "topic": "greetings", "title": { "en": "Hi", "de": "Hallo" }, "key": "k1" }),
        )
        .await;
    assert_eq!(again.status, StatusCode::OK, "{}", again.body);
    assert_eq!(again.json()["id"], keyed.json()["id"]);
    assert_eq!(again.json()["channels"], json!([]));

    // Push only, without a browser: nowhere to go.
    hub.channels(json!("mail"), "greetings", json!(["push"]))
        .await;
    let reply = hub.greet().await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json(), json!({ "id": null, "channels": [] }));

    // Email turned off before the digest: dropped when it is due.
    hub.mail_at(&Timestamp::now().to_string()).await;
    assert_eq!(hub.env.count("notification_deliveries").await, 0);
    assert!(hub.notification_mails().is_empty());
}

#[tokio::test]
async fn quiet_hours_and_the_digest_wait() {
    let hub = hub().await;
    hub.settings(json!({ "quiet_hours": true, "email_digest": "daily" }))
        .await;
    hub.channels(json!("mail"), "greetings", json!(["email", "push"]))
        .await;
    let mut browser = Browser::new();
    hub.subscribe(&browser).await;
    hub.greet().await;
    hub.greet().await;
    hub.sent_at(EVENING).await;

    // In the quiet hours: neither push nor the digest.
    hub.push_at(NIGHT).await;
    hub.mail_at(NIGHT).await;
    assert!(hub.push.take().is_empty());
    assert!(hub.notification_mails().is_empty());

    // In the morning: both pushes, and one digest with both.
    hub.push_at(MORNING).await;
    let received = hub.push.take();
    assert_eq!(received.len(), 2);
    assert_eq!(browser.read(&received[0].body)["title"], "Hello");
    hub.mail_at(MORNING).await;
    let digests = hub.mails("Your Roedy Hub digest");
    assert_eq!(digests.len(), 1);
    let text = MailState::text(&digests[0]);
    assert!(text.contains("2 new notifications"), "{text}");
    assert!(text.contains("* Hello (Example, 11 hours ago)"), "{text}");
    assert_eq!(hub.env.count("notification_deliveries").await, 0);
}

/// Neither a newer one at the full bell nor the daily retention takes
/// anything out of the digest; the user, who removes one, does.
#[tokio::test]
async fn what_leaves_the_full_bell_stays_in_the_digest() {
    let hub = hub().await;
    hub.settings(json!({ "email_digest": "daily" })).await;
    hub.channels(json!("mail"), "greetings", json!(["app", "email"]))
        .await;
    let oldest = hub.greet().await.json();
    assert_eq!(oldest["channels"], json!(["app", "email"]));
    let removed = hub
        .internal(
            &format!("/users/{}/notifications", hub.alex_id),
            Some(&hub.secret),
            json!({ "topic": "greetings", "title": { "en": "Bye", "de": "Tschüss" } }),
        )
        .await
        .json();
    let path = |sent: &Value| format!("/notifications/{}", sent["id"].as_str().unwrap());
    let reply = hub.alex(Method::DELETE, &path(&removed), None).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
    // As many newer ones as the bell holds, which go nowhere else.
    let alex = hub.alex_id.clone();
    hub.env
        .sql(move |c| {
            let tx = c.unchecked_transaction()?;
            let title = notifications::texts(|_| "New sign-in".to_owned());
            for _ in 0..MAX_PER_USER {
                let new = Notification {
                    user_id: &alex,
                    app_id: None,
                    topic: HubTopic::Security.id(),
                    title: &title,
                    body: None,
                    link: None,
                    key: None,
                };
                notifications::send(&tx, &new, &[Channel::App]).unwrap();
            }
            tx.commit()
        })
        .await;
    let reply = hub.alex(Method::DELETE, &path(&oldest), None).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND, "no longer at the bell");
    // Before the times below: the retention goes by the real clock.
    notification_retention::run(&hub.env.state).await.unwrap();

    hub.sent_at(EVENING).await;
    hub.mail_at(MORNING).await;
    let digests = hub.mails("Your Roedy Hub digest");
    assert_eq!(digests.len(), 1);
    let text = MailState::text(&digests[0]);
    assert!(text.contains("* Hello (Example"), "{text}");
    assert!(!text.contains("Bye"), "{text}");
    assert_eq!(hub.env.count("notification_deliveries").await, 0);
}

#[tokio::test]
async fn security_goes_out_at_once_also_in_quiet_hours() {
    let hub = hub().await;
    hub.settings(json!({ "quiet_hours": true })).await;
    hub.channels(Value::Null, "security", json!(["push"])).await;
    let mut browser = Browser::new();
    hub.subscribe(&browser).await;
    let alex = hub.alex_id.clone();
    let at_bell = hub
        .env
        .sql(move |c| {
            let title = notifications::texts(|_| "New sign-in".to_owned());
            Ok(notifications::hub(
                c,
                &alex,
                HubTopic::Security,
                &title,
                None,
                Some("/hub/account/security"),
            )
            .unwrap())
        })
        .await;
    assert!(at_bell, "the bell stays on");
    hub.sent_at(EVENING).await;
    hub.push_at(NIGHT).await;
    let received = hub.push.take();
    assert_eq!(received.len(), 1);
    assert_eq!(received[0].headers["urgency"], "high");
    let message = browser.read(&received[0].body);
    assert_eq!(message["data"]["url"], "/hub/account/security");
    // The security notices have their own mails: no email queued.
    assert_eq!(hub.env.count("notification_deliveries").await, 0);
}

#[tokio::test]
async fn failed_pushes_are_retried_and_gone_browsers_removed() {
    let hub = hub().await;
    hub.channels(json!("mail"), "greetings", json!(["push"]))
        .await;
    hub.subscribe(&Browser::new()).await;
    hub.greet().await;
    let now: Timestamp = Timestamp::now();
    hub.push.answer(StatusCode::SERVICE_UNAVAILABLE);
    hub.push_at(&now.to_string()).await;
    assert_eq!(hub.push.take().len(), 1);
    let attempts: i64 = hub
        .env
        .sql(|c| {
            c.query_row("SELECT attempts FROM notification_deliveries", [], |r| {
                r.get(0)
            })
        })
        .await;
    assert_eq!(attempts, 1);
    // Not before the retry.
    hub.push_at(&now.to_string()).await;
    assert!(hub.push.take().is_empty());
    // The push service no longer knows the browser: the subscription goes,
    // and with nobody left the message too.
    hub.push.answer(StatusCode::GONE);
    // The delay counts from the failed attempt: a minute beyond it.
    let later = now
        .checked_add(push_sender::RETRY)
        .and_then(|t| t.checked_add(jiff::SignedDuration::from_mins(1)))
        .unwrap()
        .to_string();
    hub.push_at(&later).await;
    assert_eq!(hub.push.take().len(), 1);
    assert_eq!(hub.env.count("push_subscriptions").await, 0);
    assert_eq!(hub.env.count("notification_deliveries").await, 0);
}

#[tokio::test]
async fn deliveries_go_with_the_access() {
    let hub = hub().await;
    hub.channels(json!("mail"), "greetings", json!(["email", "push"]))
        .await;
    hub.subscribe(&Browser::new()).await;
    hub.greet().await;
    let alex = hub.alex_id.clone();
    hub.env
        .sql(move |c| {
            c.execute("DELETE FROM app_access WHERE user_id = ?1", [&alex])?;
            Ok(())
        })
        .await;
    let now = Timestamp::now().to_string();
    hub.push_at(&now).await;
    hub.settings(json!({ "email_digest": "instant" })).await;
    hub.mail_at(&now).await;
    assert!(hub.push.take().is_empty());
    assert!(hub.notification_mails().is_empty());
    assert_eq!(hub.env.count("notification_deliveries").await, 0);
}
