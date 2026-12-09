//! "Password link" in Administration › Users (`POST users/:id/password-link`):
//! who gets one, the answer with and without system mail, what the link does,
//! the limit – and that the link shows up in no answer, audit entry or log
//! line once a mail carries it.

mod common;
mod fake_stalwart;

use std::{
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};

use axum::http::{Method, StatusCode};
use common::{Env, PASSWORD, Reply, env};
use fake_stalwart::{MAIL_PASSWORD, MAIL_USER, MailState, Server};
use roedy_hub_server::{auth::session, db::repo::users::Role};
use serde_json::{Value, json};

/// Collects everything logged, at every level.
#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for Captured {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().write(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl Captured {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.0.lock().unwrap()).into_owned()
    }
}

/// Everything the test binary logs from the first call on, at every level
/// (a global subscriber, as in `dns01.rs`).
fn capture_logs() -> Captured {
    static LOGS: OnceLock<Captured> = OnceLock::new();
    LOGS.get_or_init(|| {
        let captured = Captured::default();
        let writer = captured.clone();
        tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_ansi(false)
            .with_writer(move || writer.clone())
            .init();
        captured
    })
    .clone()
}

/// The administrator Anna Example and the user Max Example, both signed in.
struct Team {
    env: Env,
    logs: Captured,
    admin_id: String,
    user_id: String,
    admin: String,
    user: String,
}

async fn team() -> Team {
    team_in(env().await).await
}

/// [`team`] with a sending account on a running fake server. The account is
/// there before the sign-ins, so that their "New sign-in" notices always go
/// out (set up afterwards, it got the notices whose background task ran only
/// then), and they are awaited: none is still on its way when a test checks
/// the mails sent or holds one back ([`Server::hold_mail`]).
async fn team_with_mail() -> (Team, Server) {
    let env = env().await;
    let fake = Server::start().await;
    env.configure_mail(&fake.url, MAIL_USER, MAIL_PASSWORD)
        .await;
    let t = team_in(env).await;
    for to in ["anna@example.com", "max@example.com"] {
        mail(&fake, to, NEW_SIGN_IN).await;
    }
    (t, fake)
}

/// Anna and Max in `env`, both signed in.
async fn team_in(env: Env) -> Team {
    let logs = capture_logs();
    let admin_id = env.add_user("anna@example.com", Role::Admin).await;
    let user_id = env.add_user("max@example.com", Role::User).await;
    let anna = admin_id.clone();
    env.sql(move |conn| {
        conn.execute(
            "UPDATE users SET display_name = 'Anna Example' WHERE id = ?1",
            [&anna],
        )
    })
    .await;
    let admin = env.session_for("anna@example.com").await;
    let user = env.session_for("max@example.com").await;
    Team {
        env,
        logs,
        admin_id,
        user_id,
        admin,
        user,
    }
}

impl Team {
    fn path(&self, id: &str) -> String {
        format!("/users/{id}/password-link")
    }

    /// "Password link" for `id`, as the administrator.
    async fn link_for(&self, id: &str) -> Reply {
        self.env
            .as_user(&self.admin, Method::POST, &self.path(id), None)
            .await
    }

    /// The page behind the link: whether `token` still works.
    async fn check(&self, token: &str) -> Reply {
        self.env
            .request(
                Method::GET,
                &format!("/auth/password/reset/{token}"),
                None,
                &[],
            )
            .await
    }

    /// "Set password" with the link.
    async fn reset(&self, token: &str, password: &str) -> Reply {
        self.env
            .request(
                Method::POST,
                &format!("/auth/password/reset/{token}"),
                Some(json!({ "password": password })),
                &[],
            )
            .await
    }

    /// `details` of the audit entries `users.password_link`, oldest first.
    async fn audit_details(&self) -> Vec<Value> {
        let rows: Vec<String> = self
            .env
            .sql(|conn| {
                conn.prepare(
                    "SELECT details FROM audit_log WHERE action = 'users.password_link' \
                     ORDER BY id",
                )?
                .query_map([], |row| row.get(0))?
                .collect()
            })
            .await;
        rows.iter()
            .map(|details| serde_json::from_str(details).unwrap())
            .collect()
    }

    /// Everything the audit log holds as text.
    async fn whole_audit_log(&self) -> String {
        let rows: Vec<String> = self
            .env
            .sql(|conn| {
                conn.prepare(
                    "SELECT category || '|' || action || '|' || coalesce(actor_name, '') || '|' \
                            || coalesce(target, '') || '|' || coalesce(user_agent, '') || '|' \
                            || coalesce(details, '') FROM audit_log ORDER BY id",
                )?
                .query_map([], |row| row.get(0))?
                .collect()
            })
            .await;
        rows.join("\n")
    }

    /// The newest text of the administrators' audit log, area Users.
    async fn newest_audit_text(&self) -> String {
        let page = self
            .env
            .as_user(&self.admin, Method::GET, "/admin/audit?cat=users", None)
            .await;
        assert_eq!(page.status, StatusCode::OK, "{}", page.body);
        let entry = &page.json()["entries"][0];
        format!(
            "{}{}",
            entry["who"].as_str().unwrap(),
            entry["act"].as_str().unwrap()
        )
    }

    /// The entry of the link in Max's own log, and the whole answer.
    async fn own_log_entry(&self) -> (Value, String) {
        let log = self
            .env
            .as_user(&self.user, Method::GET, "/auth/log", None)
            .await;
        assert_eq!(log.status, StatusCode::OK, "{}", log.body);
        let entry = log.json()["entries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["action"] == "users.password_link")
            .unwrap_or_else(|| panic!("no entry in {}", log.body))
            .clone();
        (entry, log.body)
    }
}

/// The token of a link like `https://app.example.com/login/reset/<token>`.
fn token_of(url: &str) -> String {
    let token = url
        .strip_prefix("https://app.example.com/login/reset/")
        .unwrap_or_else(|| panic!("not a reset link: {url}"));
    assert_eq!(token.len(), 64, "{url}");
    assert!(token.chars().all(|c| c.is_ascii_alphanumeric()), "{url}");
    token.to_owned()
}

/// Waits for the one mail to `to` with `subject`.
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
        assert!(sent.is_empty(), "more than one mail {subject:?} to {to}");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("no mail {subject:?} to {to}: {:?}", fake.mail().submitted);
}

/// The subjects of the mails sent to `to`, in order.
fn subjects(fake: &Server, to: &str) -> Vec<String> {
    fake.mail()
        .sent_to(to)
        .iter()
        .map(|mail| mail["subject"].as_str().unwrap_or_default().to_owned())
        .collect()
}

const SUBJECT: &str = "Set a new password for Roedy Hub";
const NEW_SIGN_IN: &str = "New sign-in to Roedy Hub";

#[tokio::test]
async fn only_an_administrator_gets_one_and_only_for_another_active_account() {
    let t = team().await;
    let path = t.path(&t.user_id);

    // Role: signed out, a user, and a request without `X-Requested-With`.
    let signed_out = t.env.request(Method::POST, &path, None, &[]).await;
    assert_eq!(signed_out.status, StatusCode::UNAUTHORIZED);
    let user = t.env.as_user(&t.user, Method::POST, &path, None).await;
    assert_eq!(
        (user.status, user.error().as_str()),
        (StatusCode::FORBIDDEN, "forbidden")
    );
    let foreign = t
        .env
        .without_csrf(
            Method::POST,
            &path,
            json!({}),
            &[(session::COOKIE, t.admin.as_str())],
        )
        .await;
    assert_eq!(foreign.error(), "csrf");

    // The own account: the password is changed under Settings › Security.
    let own = t.link_for(&t.admin_id).await;
    assert_eq!(
        (own.status, own.error().as_str()),
        (StatusCode::UNPROCESSABLE_ENTITY, "own_account")
    );

    // A suspended account: no link would work.
    let eva = t.env.add_user("eva@example.com", Role::User).await;
    let locked = t
        .env
        .as_user(&t.admin, Method::POST, &format!("/users/{eva}/lock"), None)
        .await;
    assert_eq!(locked.status, StatusCode::OK, "{}", locked.body);
    let suspended = t.link_for(&eva).await;
    assert_eq!(
        (suspended.status, suspended.error().as_str()),
        (StatusCode::CONFLICT, "user_locked")
    );

    // An invitation has no password yet, and an unknown ID nothing at all.
    let invited = t
        .env
        .as_user(
            &t.admin,
            Method::POST,
            "/invites",
            Some(json!({ "emails": ["jonas@example.com"], "role": "user" })),
        )
        .await;
    assert_eq!(invited.status, StatusCode::CREATED, "{}", invited.body);
    let invite = invited.json()["invites"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    for id in [invite.as_str(), "nobody"] {
        let reply = t.link_for(id).await;
        assert_eq!(
            (reply.status, reply.error().as_str()),
            (StatusCode::NOT_FOUND, "not_found"),
            "{id}"
        );
    }

    // A body is not part of the request.
    let with_body = t
        .env
        .as_user(
            &t.admin,
            Method::POST,
            &path,
            Some(json!({ "email": "eve@example.com" })),
        )
        .await;
    assert_eq!(with_body.status, StatusCode::OK, "{}", with_body.body);
    assert!(
        with_body.json().get("email").is_none(),
        "{}",
        with_body.body
    );

    // Only that last request created a link and its entry.
    assert_eq!(t.env.count("password_resets").await, 1);
    assert_eq!(t.audit_details().await.len(), 1);
}

#[tokio::test]
async fn without_system_mail_the_link_is_answered_and_works_once() {
    let t = team().await;
    // Max signs in with a code: the link leaves that as it is.
    t.env.add_device(&t.user_id, "Phone").await;

    let first = t.link_for(&t.user_id).await;
    assert_eq!(first.status, StatusCode::OK, "{}", first.body);
    let body = first.json();
    assert_eq!(body["sent"], false);
    assert_eq!(
        body.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["sent", "url"]
    );
    let old = token_of(body["url"].as_str().unwrap());
    assert_eq!(t.check(&old).await.json()["email"], "max@example.com");

    // A further link replaces the earlier one.
    let second = t.link_for(&t.user_id).await;
    let token = token_of(second.json()["url"].as_str().unwrap());
    assert_ne!(token, old);
    assert_eq!(t.check(&old).await.error(), "invalid_token");
    assert_eq!(t.reset(&old, "Winter2026!").await.error(), "invalid_token");
    assert_eq!(t.env.count("password_resets").await, 1);

    // The audit log and the person's own log have it, without the link:
    // only the answer carried it, once.
    assert_eq!(
        t.audit_details().await,
        vec![json!({ "name": "Max Example", "email": "max@example.com", "sent": false }); 2]
    );
    assert_eq!(
        t.newest_audit_text().await,
        "Anna Example created a password link for Max Example"
    );
    let (entry, own_log) = t.own_log_entry().await;
    assert_eq!(entry["by_admin"], true);
    assert_eq!(entry["cat"], "sec");
    assert!(entry["device"].is_null() && entry["ip"].is_null() && entry["place"].is_null());
    let shown = t
        .env
        .as_user(
            &t.admin,
            Method::GET,
            &format!("/users/{}", t.user_id),
            None,
        )
        .await;
    let audit = t.whole_audit_log().await;
    for token in [&old, &token] {
        for (what, text) in [
            ("the audit log", &audit),
            ("the own log", &own_log),
            ("the user's details", &shown.body),
            ("the log lines", &t.logs.text()),
        ] {
            assert!(!text.contains(token.as_str()), "the link is in {what}");
        }
    }

    // The link sets a password once and ends every session of the account.
    assert_eq!(
        t.reset(&token, "short").await.json()["fields"]["password"]["code"],
        "policy"
    );
    let done = t.reset(&token, "Winter2026!").await;
    assert_eq!(done.status, StatusCode::OK, "{}", done.body);
    assert_eq!(done.json()["sessions_ended"], 1);
    assert_eq!(
        t.reset(&token, "Spring2026!").await.error(),
        "invalid_token"
    );
    assert_eq!(t.check(&token).await.error(), "invalid_token");
    let session = t.env.as_user(&t.user, Method::GET, "/auth/me", None).await;
    assert_eq!(session.status, StatusCode::UNAUTHORIZED);
    // The administrator's session is another account's.
    let admin = t.env.as_user(&t.admin, Method::GET, "/auth/me", None).await;
    assert_eq!(admin.status, StatusCode::OK);

    // Multi-factor authentication is untouched: the new password alone does
    // not sign in.
    assert_eq!(
        t.env.login("max@example.com", PASSWORD).await.error(),
        "invalid_credentials"
    );
    let sign_in = t.env.login("max@example.com", "Winter2026!").await;
    assert_eq!(
        sign_in.json()["status"],
        "totp_required",
        "{}",
        sign_in.body
    );
    assert_eq!(t.env.count("totp_devices").await, 1);
    assert!(
        t.env
            .audit_actions()
            .await
            .contains(&"auth.password_reset".to_owned())
    );
}

#[tokio::test]
async fn with_system_mail_the_link_goes_to_the_account_and_nowhere_else() {
    let (t, fake) = team_with_mail().await;
    // An earlier link, as "Forgot password" creates it.
    let forgot = t
        .env
        .request(
            Method::POST,
            "/auth/password/forgot",
            Some(json!({ "email": "max@example.com" })),
            &[],
        )
        .await;
    assert_eq!(forgot.status, StatusCode::ACCEPTED);
    let earlier = mail(&fake, "max@example.com", "Reset your Roedy Hub password").await;
    let earlier = token_of(
        MailState::text(&earlier)
            .lines()
            .find(|line| line.contains("/login/reset/"))
            .unwrap(),
    );

    let reply = t.link_for(&t.user_id).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    // The answer says that it was sent and where to – not the link.
    assert_eq!(
        reply.json(),
        json!({ "sent": true, "email": "max@example.com" })
    );

    // The mail names the administrator and carries the link.
    let sent = mail(&fake, "max@example.com", SUBJECT).await;
    let text = MailState::text(&sent);
    assert!(
        text.starts_with(
            "Hi Max,\n\nAnna Example sent you a link to set a new password for your Roedy Hub \
             account.\n\nSet a new password:\nhttps://app.example.com/login/reset/"
        ),
        "{text}"
    );
    let token = token_of(
        text.lines()
            .find(|line| line.contains("/login/reset/"))
            .unwrap(),
    );
    // No copy for the administrator: all she got is the notice of her own
    // sign-in.
    assert_eq!(subjects(&fake, "anna@example.com"), [NEW_SIGN_IN]);
    // No copy stays in the sending account: whoever reads its "Sent" would
    // get ahead of the person.
    assert!(
        fake.mail()
            .emails
            .values()
            .all(|email| email["subject"] != SUBJECT),
        "a copy of the mail stays in the sending account"
    );

    // It replaced the earlier link and works.
    assert_eq!(t.check(&earlier).await.error(), "invalid_token");
    assert_eq!(t.check(&token).await.json()["email"], "max@example.com");

    // Recorded as sent, in the audit log and the person's own log.
    assert_eq!(
        t.audit_details().await,
        [json!({ "name": "Max Example", "email": "max@example.com", "sent": true })]
    );
    assert_eq!(
        t.newest_audit_text().await,
        "Anna Example sent Max Example a password link"
    );
    let (entry, own_log) = t.own_log_entry().await;
    assert_eq!(entry["by_admin"], true);

    // Neither the answer nor any log carries the link or its token.
    let logs = t.logs.text();
    assert!(logs.contains("system mail sent"), "logging captured");
    let audit = t.whole_audit_log().await;
    for (what, text) in [
        ("the answer", &reply.body),
        ("the audit log", &audit),
        ("the own log", &own_log),
        ("the log lines", &logs),
    ] {
        assert!(!text.contains(&token), "the token is in {what}");
        assert!(!text.contains("/login/reset/"), "a link is in {what}");
    }

    // Using it ends the account's sessions, as after "Forgot password".
    let done = t.reset(&token, "Winter2026!").await;
    assert_eq!(done.json()["sessions_ended"], 1, "{}", done.body);
    assert_eq!(
        t.reset(&token, "Spring2026!").await.error(),
        "invalid_token"
    );
    let session = t.env.as_user(&t.user, Method::GET, "/auth/me", None).await;
    assert_eq!(session.status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        t.env.login("max@example.com", "Winter2026!").await.status,
        StatusCode::OK
    );
}

/// The mail is in the recipient's language, not the administrator's.
#[tokio::test]
async fn the_mail_is_in_the_recipients_language() {
    let (t, fake) = team_with_mail().await;
    let reply = t
        .env
        .as_user(
            &t.user,
            Method::PUT,
            "/settings",
            Some(json!({ "version": 0, "settings": { "lang": "de" } })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(t.link_for(&t.user_id).await.json()["sent"], true);
    let sent = mail(
        &fake,
        "max@example.com",
        "Neues Passwort für Roedy Hub festlegen",
    )
    .await;
    let text = MailState::text(&sent);
    assert!(
        text.starts_with("Hallo Max,\n\nAnna Example hat Ihnen einen Link gesendet"),
        "{text}"
    );
}

/// A mail that does not go out: 502 `mail_failed`, and the link nobody got
/// is gone – no answer falls back to showing it.
#[tokio::test]
async fn a_mail_that_does_not_go_out_leaves_no_link() {
    let (t, fake) = team_with_mail().await;
    fake.reject_mail_to(Some("max@example.com"));
    let reply = t.link_for(&t.user_id).await;
    assert_eq!(
        (reply.status, reply.error().as_str()),
        (StatusCode::BAD_GATEWAY, "mail_failed"),
        "{}",
        reply.body
    );
    assert!(reply.json().get("url").is_none(), "{}", reply.body);
    assert_eq!(t.env.count("password_resets").await, 0);
    assert!(t.audit_details().await.is_empty());
    // Max got nothing but the notice of his sign-in.
    assert_eq!(subjects(&fake, "max@example.com"), [NEW_SIGN_IN]);

    // The same with a server nobody answers at.
    t.env
        .configure_mail(&fake_stalwart::unreachable_url(), MAIL_USER, MAIL_PASSWORD)
        .await;
    assert_eq!(t.link_for(&t.user_id).await.error(), "mail_failed");
    assert_eq!(t.env.count("password_resets").await, 0);

    // Once mail works again, so does the link.
    fake.reject_mail_to(None);
    t.env
        .configure_mail(&fake.url, MAIL_USER, MAIL_PASSWORD)
        .await;
    assert_eq!(t.link_for(&t.user_id).await.json()["sent"], true);
    mail(&fake, "max@example.com", SUBJECT).await;
    assert_eq!(t.audit_details().await.len(), 1);
}

/// Another administrator deletes the one who sent the link while the mail is
/// on its way: the person has the link, so it is recorded – with the name of
/// the administrator, who is no longer there to point at – and the answer
/// says that the mail went out, so that nobody sends a second one.
#[tokio::test]
async fn the_link_is_recorded_even_if_its_administrator_is_deleted_meanwhile() {
    let (t, fake) = team_with_mail().await;
    t.env.add_user("eva@example.com", Role::Admin).await;
    let eva = t.env.session_for("eva@example.com").await;
    // The notice of her sign-in goes out in the background: it is out before
    // mails are held back, so that the one that waits below is the link's and
    // nothing else.
    mail(&fake, "eva@example.com", NEW_SIGN_IN).await;

    fake.hold_mail();
    let (reply, ()) = tokio::join!(t.link_for(&t.user_id), async {
        fake.mail_waits().await;
        let removed = t
            .env
            .as_user(
                &eva,
                Method::DELETE,
                &format!("/users/{}", t.admin_id),
                None,
            )
            .await;
        assert_eq!(removed.status, StatusCode::NO_CONTENT, "{}", removed.body);
        fake.release_mail();
    });
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        reply.json(),
        json!({ "sent": true, "email": "max@example.com" })
    );

    // The link in the mail works.
    let sent = mail(&fake, "max@example.com", SUBJECT).await;
    let token = token_of(
        MailState::text(&sent)
            .lines()
            .find(|line| line.contains("/login/reset/"))
            .unwrap(),
    );
    assert_eq!(t.check(&token).await.json()["email"], "max@example.com");

    let entries: Vec<(Option<String>, String, String)> = t
        .env
        .sql(|conn| {
            conn.prepare(
                "SELECT actor_id, actor_name, details FROM audit_log \
                 WHERE action = 'users.password_link'",
            )?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect()
        })
        .await;
    let [(actor_id, actor_name, details)] = entries.as_slice() else {
        panic!("not one entry: {entries:?}");
    };
    assert_eq!(actor_id, &None, "the administrator is gone");
    assert_eq!(actor_name, "Anna Example");
    let details: Value = serde_json::from_str(details).unwrap();
    assert_eq!(details["sent"], true);
    // Max still reads it in the own log.
    let (entry, _) = t.own_log_entry().await;
    assert_eq!(entry["by_admin"], true);
}

/// 20 links per administrator at once; what is refused before a link exists
/// does not count.
#[tokio::test]
async fn links_are_limited_per_administrator() {
    let t = team().await;
    for id in [t.admin_id.as_str(), "nobody"] {
        for _ in 0..3 {
            assert_ne!(t.link_for(id).await.status, StatusCode::OK);
        }
    }
    for n in 0..20 {
        let reply = t.link_for(&t.user_id).await;
        assert_eq!(reply.status, StatusCode::OK, "link {n}: {}", reply.body);
    }
    let reply = t.link_for(&t.user_id).await;
    assert_eq!(
        (reply.status, reply.error().as_str()),
        (StatusCode::TOO_MANY_REQUESTS, "rate_limited")
    );
    assert!(reply.header("retry-after").is_some());
    assert_eq!(t.audit_details().await.len(), 20);

    // Another administrator has their own allowance.
    t.env.add_user("eva@example.com", Role::Admin).await;
    let eva = t.env.session_for("eva@example.com").await;
    let reply = t
        .env
        .as_user(&eva, Method::POST, &t.path(&t.user_id), None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
}
