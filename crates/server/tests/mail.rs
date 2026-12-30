//! System mails through the API against a fake JMAP server: the sending
//! account under Administration › Email, "Forgot password", the email
//! change, invitations and the security notices.

mod common;
mod fake_stalwart;

use std::{sync::Arc, time::Duration};

use axum::http::{Method, StatusCode};
use common::{Env, PASSWORD, code, env};
use fake_stalwart::{MAIL_PASSWORD, MAIL_USER, MailState, Server};
use roedy_hub_server::{auth::session, config::Config, db::repo::users::Role, geoip::GeoIp};

#[allow(dead_code, reason = "only the sample database")]
#[path = "../src/geoip/test_db.rs"]
mod test_db;
use serde_json::{Value, json};

/// Environment with a sending account on a running fake server.
async fn with_mail() -> (Env, Server) {
    let env = env().await;
    let fake = Server::start().await;
    env.configure_mail(&fake.url, MAIL_USER, MAIL_PASSWORD)
        .await;
    (env, fake)
}

/// Waits until `n` mails to `to` with `subject` were sent and returns them
/// (the API sends some in the background).
async fn mails(fake: &Server, to: &str, subject: &str, n: usize) -> Vec<Value> {
    for _ in 0..300 {
        let sent: Vec<Value> = fake
            .mail()
            .sent_to(to)
            .into_iter()
            .filter(|mail| mail["subject"] == subject)
            .cloned()
            .collect();
        if sent.len() >= n {
            assert_eq!(sent.len(), n, "more mails to {to} than expected");
            return sent;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!(
        "not {n} mails {subject:?} to {to}: {:?}",
        fake.mail().submitted
    );
}

/// The one mail to `to` with `subject`.
async fn mail(fake: &Server, to: &str, subject: &str) -> Value {
    mails(fake, to, subject, 1).await.remove(0)
}

const NEW_SIGN_IN: &str = "New sign-in to Roedy Hub";

/// Gives background tasks time; then nothing more must have been sent.
async fn settle() {
    tokio::time::sleep(Duration::from_millis(100)).await;
}

/// What the hub says about system mail: to each of the `sessions`
/// (`auth/me`), then before any sign-in (`public/config`).
async fn says_system_mail(env: &Env, sessions: &[&str]) -> Vec<Value> {
    let mut said = Vec::new();
    for session in sessions {
        let me = env.as_user(session, Method::GET, "/auth/me", None).await;
        said.push(me.json()["system_mail_configured"].clone());
    }
    let public = env.request(Method::GET, "/public/config", None, &[]).await;
    said.push(public.json()["system_mail_configured"].clone());
    said
}

/// The token after `path` in the mail's text.
fn token_after(mail: &Value, path: &str) -> String {
    let text = MailState::text(mail);
    let start = text
        .find(path)
        .unwrap_or_else(|| panic!("{path} not in {text}"))
        + path.len();
    text[start..]
        .chars()
        .take_while(char::is_ascii_alphanumeric)
        .collect()
}

#[tokio::test]
async fn administrators_set_and_test_the_sending_account() {
    let env = env().await;
    let fake = Server::start().await;
    env.add_user("anna@example.com", Role::Admin).await;
    env.add_user("max@example.com", Role::User).await;
    let admin = env.session_for("anna@example.com").await;
    let user = env.session_for("max@example.com").await;

    let shown = env
        .as_user(&admin, Method::GET, "/admin/system-mail", None)
        .await;
    assert_eq!(shown.status, StatusCode::OK);
    assert_eq!(shown.json()["status"], "none");
    assert_eq!(shown.json()["server_url"], Value::Null);
    // Whether mails can go out, every account learns, and so does the
    // sign-in; the account itself only administrators.
    assert_eq!(
        says_system_mail(&env, &[&admin, &user]).await,
        [false, false, false]
    );
    let reply = env
        .as_user(&user, Method::GET, "/admin/system-mail", None)
        .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);

    // Without an account there is nothing to test.
    let test =
        |body: Value| env.as_user(&admin, Method::POST, "/admin/system-mail/test", Some(body));
    for body in [json!({}), json!({ "to": "anna@example.com" })] {
        let reply = test(body).await;
        assert_eq!(reply.status, StatusCode::BAD_GATEWAY);
        assert_eq!(reply.json(), json!({ "error": "mail_failed" }));
    }

    // A wrong password is stored, but checked right away.
    let put = |body: Value| env.as_user(&admin, Method::PUT, "/admin/system-mail", Some(body));
    let reply = put(json!({
        "server_url": fake.url, "user": MAIL_USER, "app_password": "wrong",
    }))
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["status"], "err");
    assert_eq!(reply.json()["reason"], "auth_failed");
    assert!(!reply.body.contains("wrong"));
    let reply = test(json!({ "to": "anna@example.com" })).await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reply.error(), "mail_failed");
    assert_eq!(reply.json()["reason"], "auth_failed");

    let reply = put(json!({ "app_password": MAIL_PASSWORD, "server_url": fake.url })).await;
    let view = reply.json();
    assert_eq!(view["status"], "ok", "{view}");
    assert_eq!(view["server_url"], fake.url);
    assert_eq!(view["has_secret"], true);
    assert_eq!(view["identities"].as_array().unwrap().len(), 2);
    assert!(!reply.body.contains(MAIL_PASSWORD));
    assert_eq!(
        says_system_mail(&env, &[&admin, &user]).await,
        [true, true, true]
    );

    // Another server does not get the stored password.
    let reply = put(json!({ "server_url": "https://mail.example.com" })).await;
    assert_eq!(
        reply.json()["fields"],
        json!({ "app_password": { "code": "required" } })
    );
    // An address that is no origin, and plain HTTP outside the machine.
    for url in ["https://mail.example.com/jmap", "http://mail.example.com"] {
        let reply = put(json!({ "server_url": url })).await;
        assert_eq!(
            reply.json()["fields"],
            json!({ "server_url": { "code": "invalid" } }),
            "{url}"
        );
    }

    // The connection alone, then a test email.
    let reply = test(json!({})).await;
    assert_eq!(reply.json()["sent"], false, "{}", reply.body);
    let reply = test(json!({ "to": "anna@example.com" })).await;
    assert_eq!(reply.json()["sent"], true, "{}", reply.body);
    mail(&fake, "anna@example.com", "Test email from Roedy Hub").await;
    // The test takes no account of its own, saving no recipient.
    let reply = test(json!({ "app_password": "wrong", "server_url": fake.url })).await;
    assert_eq!(reply.error(), "bad_request");
    let reply = put(json!({ "to": "anna@example.com" })).await;
    assert_eq!(reply.error(), "bad_request");

    // Saving without `X-Requested-With` is a CSRF error.
    let reply = env
        .without_csrf(
            Method::PUT,
            "/admin/system-mail",
            json!({}),
            &[(session::COOKIE, &admin)],
        )
        .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
    assert_eq!(reply.error(), "csrf");
    assert!(
        env.audit_actions()
            .await
            .contains(&"system_mail.update".to_owned())
    );
}

/// "Test connection" keeps its result as the account's status.
#[tokio::test]
async fn testing_the_account_updates_its_status() {
    let (env, fake) = with_mail().await;
    env.add_user("anna@example.com", Role::Admin).await;
    let admin = env.session_for("anna@example.com").await;
    // The mail about the sign-in updates the status too: once it is out, the
    // account is stored anew, unchecked.
    mail(&fake, "anna@example.com", NEW_SIGN_IN).await;
    env.configure_mail(&fake.url, MAIL_USER, MAIL_PASSWORD)
        .await;
    let status = async || {
        let shown = env
            .as_user(&admin, Method::GET, "/admin/system-mail", None)
            .await
            .json();
        (shown["status"].clone(), shown["reason"].clone())
    };
    let test = async || {
        env.as_user(
            &admin,
            Method::POST,
            "/admin/system-mail/test",
            Some(json!({})),
        )
        .await
    };
    assert_eq!(status().await, (json!("unchecked"), Value::Null));
    let reply = test().await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(status().await, (json!("ok"), Value::Null));
    fake.stop().await;
    let reply = test().await;
    assert_eq!(reply.status, StatusCode::BAD_GATEWAY, "{}", reply.body);
    assert_eq!(reply.json()["reason"], "unreachable");
    assert_eq!(status().await, (json!("err"), json!("unreachable")));
}

#[tokio::test]
async fn forgot_password_sends_a_link_that_works_once() {
    let (env, fake) = with_mail().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let other = env.session_for("max@example.com").await;
    let forgot = |email: &str| {
        env.request(
            Method::POST,
            "/auth/password/forgot",
            Some(json!({ "email": email })),
            &[],
        )
    };
    // Unknown addresses get the same answer, but no mail.
    assert_eq!(
        forgot("nobody@example.com").await.status,
        StatusCode::ACCEPTED
    );
    assert_eq!(forgot("MAX@example.com").await.status, StatusCode::ACCEPTED);
    let sent = mail(&fake, "max@example.com", "Reset your Roedy Hub password").await;
    let token = token_after(&sent, "/login/reset/");
    assert_eq!(token.len(), 64);
    assert!(fake.mail().sent_to("nobody@example.com").is_empty());

    // The page behind the link checks it first: the account's address, without using it up.
    let check = async |token: &str| {
        env.request(
            Method::GET,
            &format!("/auth/password/reset/{token}"),
            None,
            &[],
        )
        .await
    };
    let reply = check(&token).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["email"], "max@example.com");
    assert_eq!(check("abc").await.error(), "invalid_token");
    assert_eq!(check(&"0".repeat(64)).await.error(), "invalid_token");

    let reset = async |token: &str, password: &str| {
        env.request(
            Method::POST,
            &format!("/auth/password/reset/{token}"),
            Some(json!({ "password": password })),
            &[],
        )
        .await
    };
    // The policy applies.
    let reply = reset(&token, "short").await;
    assert_eq!(reply.json()["fields"]["password"]["code"], "policy");
    let reply = reset(&token, "Winter2026!").await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["sessions_ended"], 1);
    // Used up, and the other session is gone.
    assert_eq!(reset(&token, "Spring2026!").await.error(), "invalid_token");
    assert_eq!(check(&token).await.error(), "invalid_token");
    assert_eq!(reset("abc", "Spring2026!").await.error(), "invalid_token");
    let me = env.as_user(&other, Method::GET, "/auth/me", None).await;
    assert_eq!(me.status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        env.login("max@example.com", PASSWORD).await.error(),
        "invalid_credentials"
    );
    assert_eq!(
        env.login("max@example.com", "Winter2026!").await.status,
        StatusCode::OK
    );

    // "Password reset" notice to the account.
    mail(&fake, "max@example.com", "Your password was reset").await;
    let actions = env.audit_actions().await;
    assert!(actions.contains(&"auth.password_forgot".to_owned()));
    assert!(actions.contains(&"auth.password_reset".to_owned()));
    let _ = id;
}

#[tokio::test]
async fn forgot_password_needs_csrf_and_a_valid_address() {
    let (env, _fake) = with_mail().await;
    let reply = env
        .request(
            Method::POST,
            "/auth/password/forgot",
            Some(json!({ "email": "no-address" })),
            &[],
        )
        .await;
    assert_eq!(reply.json()["fields"]["email"]["code"], "invalid");
    let reply = env
        .without_csrf(
            Method::POST,
            "/auth/password/forgot",
            json!({ "email": "max@example.com" }),
            &[],
        )
        .await;
    assert_eq!(reply.error(), "csrf");
    // The other new public endpoints as well.
    for path in [
        "/auth/password/reset/abc",
        "/auth/email/confirm",
        "/invites/abc/accept",
        "/invites/abc/totp",
        "/invites/abc/totp/verify",
    ] {
        let reply = env.without_csrf(Method::POST, path, json!({}), &[]).await;
        assert_eq!(reply.error(), "csrf", "{path}");
    }
    // The link check too (it answers the account's address).
    let reply = env
        .without_csrf(Method::GET, "/auth/password/reset/abc", json!({}), &[])
        .await;
    assert_eq!(reply.error(), "csrf");
}

/// Ten requests per IP at once, then 429.
#[tokio::test]
async fn forgot_password_is_limited_per_ip() {
    let (env, _fake) = with_mail().await;
    for _ in 0..10 {
        let reply = env
            .request(
                Method::POST,
                "/auth/password/forgot",
                Some(json!({ "email": "max@example.com" })),
                &[],
            )
            .await;
        assert_eq!(reply.status, StatusCode::ACCEPTED);
    }
    let reply = env
        .request(
            Method::POST,
            "/auth/password/forgot",
            Some(json!({ "email": "max@example.com" })),
            &[],
        )
        .await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn email_change_in_two_steps_with_confirmation() {
    let (env, fake) = with_mail().await;
    env.add_user("max@example.com", Role::User).await;
    env.add_user("eva@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let patch = |body: Value| env.as_user(&token, Method::PATCH, "/auth/me", Some(body));

    // Taken by another account.
    let reply = patch(json!({ "email": "eva@example.com" })).await;
    assert_eq!(reply.error(), "email_taken");
    // First step: the name applies, the address waits.
    let reply = patch(json!({ "display_name": "Max Miller", "email": "new@example.com" })).await;
    assert_eq!(reply.json()["status"], "reauth_required", "{}", reply.body);
    assert_eq!(reply.json()["user"]["display_name"], "Max Miller");
    assert_eq!(reply.json()["user"]["email"], "max@example.com");
    // Second step with a wrong password: nothing sent.
    let reply = patch(json!({ "email": "new@example.com", "password": "wrong" })).await;
    assert_eq!(reply.error(), "invalid_password");
    let reply = patch(json!({ "email": "new@example.com", "password": PASSWORD })).await;
    assert_eq!(reply.json()["status"], "email_sent", "{}", reply.body);
    assert_eq!(reply.json()["email_change"]["email"], "new@example.com");
    let me = env.as_user(&token, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["email_change"]["email"], "new@example.com");
    assert_eq!(me.json()["email"], "max@example.com");

    // The notice to the previous address, the link to the new one.
    let notice = mail(
        &fake,
        "max@example.com",
        "Your email address for Roedy Hub is being changed",
    )
    .await;
    assert!(MailState::text(&notice).contains("New address: new@example.com"));
    let subject = "Confirm your new email address for Roedy Hub";
    let confirm = mail(&fake, "new@example.com", subject).await;
    let link = token_after(&confirm, "/confirm-email?token=");

    // Checking changes nothing; confirming applies the address.
    let check = env
        .request(
            Method::POST,
            "/auth/email/check",
            Some(json!({ "token": link })),
            &[],
        )
        .await;
    assert_eq!(
        check.json(),
        json!({ "state": "valid", "own_session": false, "email": "new@example.com" })
    );
    // The owner's own session also learns the address the account has now.
    let own = env
        .as_user(
            &token,
            Method::POST,
            "/auth/email/check",
            Some(json!({ "token": link })),
        )
        .await;
    assert_eq!(
        own.json(),
        json!({
            "state": "valid", "own_session": true, "email": "new@example.com",
            "current_email": "max@example.com",
        })
    );
    // Meanwhile another account got the address: "taken", nothing to confirm.
    let other = env.add_user("new@example.com", Role::User).await;
    let taken = env
        .request(
            Method::POST,
            "/auth/email/confirm",
            Some(json!({ "token": link })),
            &[],
        )
        .await;
    assert_eq!(taken.json()["state"], "taken", "{}", taken.body);
    env.sql(move |conn| conn.execute("DELETE FROM users WHERE id = ?1", [&other]))
        .await;
    let confirmed = env
        .as_user(
            &token,
            Method::POST,
            "/auth/email/confirm",
            Some(json!({ "token": link })),
        )
        .await;
    assert_eq!(confirmed.json()["state"], "confirmed", "{}", confirmed.body);
    assert_eq!(confirmed.json()["own_session"], true);
    let me = env.as_user(&token, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["email"], "new@example.com");
    assert_eq!(me.json()["email_change"], Value::Null);
    // Again: already confirmed; unknown: invalid.
    let again = env
        .request(
            Method::POST,
            "/auth/email/confirm",
            Some(json!({ "token": link })),
            &[],
        )
        .await;
    assert_eq!(again.json()["state"], "already_confirmed");
    let unknown = env
        .request(
            Method::POST,
            "/auth/email/check",
            Some(json!({ "token": "f".repeat(64) })),
            &[],
        )
        .await;
    assert_eq!(unknown.json()["state"], "invalid");
    assert_eq!(
        env.login("new@example.com", PASSWORD).await.status,
        StatusCode::OK
    );
}

/// With GeoIP the notice names the place of the request: in the mail and at
/// the bell.
#[tokio::test]
async fn email_change_notice_with_the_place() {
    let (mut env, fake) = with_mail().await;
    let path = env.tmp.path().join("GeoLite2-City.mmdb");
    std::fs::write(&path, test_db::sample()).unwrap();
    let config = Config {
        geoip_db: Some(path),
        ..Config::default()
    };
    env.state.geoip = Some(Arc::new(GeoIp::open(&config).unwrap().unwrap()));
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let reply = env
        .as_user(
            &token,
            Method::PATCH,
            "/auth/me",
            Some(json!({ "email": "new@example.com", "password": PASSWORD })),
        )
        .await;
    assert_eq!(reply.json()["status"], "email_sent", "{}", reply.body);
    let notice = mail(
        &fake,
        "max@example.com",
        "Your email address for Roedy Hub is being changed",
    )
    .await;
    let text = MailState::text(&notice);
    assert!(text.contains("Location: Hamburg, Germany"), "{text}");
    let list = env
        .as_user(&token, Method::GET, "/notifications", None)
        .await
        .json();
    let bodies: Vec<&str> = list["notifications"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|n| n["body"].as_str())
        .collect();
    assert!(
        bodies
            .iter()
            .any(|b| b.contains("requested from Firefox on Linux in Hamburg, Germany")),
        "{list}"
    );
}

/// Changing the password and "Sign out all others" discard open links from
/// mails (the steps `security_email` advises).
#[tokio::test]
async fn open_links_end_with_password_change_and_sign_out() {
    let (env, fake) = with_mail().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let patch = |body: Value| env.as_user(&token, Method::PATCH, "/auth/me", Some(body));
    let reply = patch(json!({ "email": "new@example.com", "password": PASSWORD })).await;
    assert_eq!(reply.json()["status"], "email_sent", "{}", reply.body);
    assert_eq!(env.count("email_changes").await, 1);
    let reply = env
        .as_user(&token, Method::POST, "/auth/sessions/revoke-others", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(env.count("email_changes").await, 0);

    let reply = patch(json!({ "email": "new@example.com", "password": PASSWORD })).await;
    assert_eq!(reply.json()["status"], "email_sent", "{}", reply.body);
    env.request(
        Method::POST,
        "/auth/password/forgot",
        Some(json!({ "email": "max@example.com" })),
        &[],
    )
    .await;
    let changing = "Your email address for Roedy Hub is being changed";
    mails(&fake, "max@example.com", changing, 2).await;
    mail(&fake, "max@example.com", "Reset your Roedy Hub password").await;
    assert_eq!(env.count("password_resets").await, 1);
    let reply = env
        .as_user(
            &token,
            Method::PUT,
            "/auth/password",
            Some(json!({ "current_password": PASSWORD, "new_password": "Winter2026!" })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(env.count("email_changes").await, 0);
    assert_eq!(env.count("password_resets").await, 0);
    mail(&fake, "max@example.com", "Your password was changed").await;
}

/// Without a sending account no link can go out: after the password the
/// new address is kept as an unconfirmed change, without a link and without
/// expiry. The account keeps its address – for signing in and for the apps
/// – and a further change replaces the kept one.
#[tokio::test]
async fn without_system_mail_a_new_address_stays_unconfirmed() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let patch = |body: Value| env.as_user(&token, Method::PATCH, "/auth/me", Some(body));
    let me = async || {
        env.as_user(&token, Method::GET, "/auth/me", None)
            .await
            .json()
    };

    // Password and code are checked all the same.
    let reply = patch(json!({ "email": "new@example.com", "password": "wrong" })).await;
    assert_eq!(reply.error(), "invalid_password");
    assert_eq!(env.count("email_changes").await, 0);

    let reply = patch(json!({
        "display_name": "Max Miller", "email": "new@example.com", "password": PASSWORD,
    }))
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let kept = json!({ "email": "new@example.com", "expires_at": null });
    assert_eq!(reply.json()["status"], "email_unconfirmed");
    assert_eq!(reply.json()["email_change"], kept);
    assert_eq!(reply.json()["user"]["email"], "max@example.com");
    assert_eq!(reply.json()["user"]["display_name"], "Max Miller");
    let shown = me().await;
    assert_eq!(
        (&shown["email"], &shown["email_change"]),
        (&json!("max@example.com"), &kept)
    );

    // Signing in and the apps keep the confirmed address.
    assert_eq!(
        env.login("new@example.com", PASSWORD).await.error(),
        "invalid_credentials"
    );
    assert_eq!(
        env.login("max@example.com", PASSWORD).await.status,
        StatusCode::OK
    );
    let session = env.as_user(&token, Method::GET, "/session", None).await;
    assert_eq!(session.json()["user"]["email"], "max@example.com");

    // The notice at the bell, and the request in the audit log.
    let bell = env
        .as_user(&token, Method::GET, "/notifications", None)
        .await
        .json();
    assert!(
        bell["notifications"]
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n["body"]
                .as_str()
                .is_some_and(|body| body.starts_with("New address new@example.com"))),
        "{bell}"
    );
    assert!(
        env.audit_actions()
            .await
            .contains(&"auth.email_change_request".to_owned())
    );

    // A further change replaces it.
    let reply = patch(json!({ "email": "other@example.com", "password": PASSWORD })).await;
    assert_eq!(
        reply.json()["status"],
        "email_unconfirmed",
        "{}",
        reply.body
    );
    assert_eq!(me().await["email_change"]["email"], "other@example.com");
    assert_eq!(env.count("email_changes").await, 1);

    // Its link cannot go out yet; the change stays.
    let resend = env
        .as_user(&token, Method::POST, "/auth/me/email/resend", None)
        .await;
    assert_eq!(resend.status, StatusCode::BAD_GATEWAY);
    assert_eq!(
        resend.json(),
        json!({ "error": "mail_failed", "previous_link_valid": false })
    );
    assert_eq!(me().await["email_change"]["email"], "other@example.com");

    // "Discard change" ends it like a change with a link.
    let discard = env
        .as_user(&token, Method::DELETE, "/auth/me/email", None)
        .await;
    assert_eq!(discard.status, StatusCode::NO_CONTENT);
    assert_eq!(me().await["email_change"], Value::Null);
    assert_eq!(env.count("email_changes").await, 0);
}

/// Once system mail is set up, every mail still goes to the confirmed
/// address – "Forgot password", the test email, an administrator's password
/// link – until Profile asks for the link of the kept change: the notice to
/// the confirmed address, the link to the new one (the only mail it gets),
/// and the address applies when the link is opened.
#[tokio::test]
async fn a_kept_address_is_confirmed_once_system_mail_is_set_up() {
    let env = env().await;
    env.add_user("anna@example.com", Role::Admin).await;
    let id = env.add_user("max@example.com", Role::User).await;
    let admin = env.session_for("anna@example.com").await;
    let token = env.session_for("max@example.com").await;
    let reply = env
        .as_user(
            &token,
            Method::PATCH,
            "/auth/me",
            Some(json!({ "email": "new@example.com", "password": PASSWORD })),
        )
        .await;
    assert_eq!(
        reply.json()["status"],
        "email_unconfirmed",
        "{}",
        reply.body
    );
    let fake = Server::start().await;
    env.configure_mail(&fake.url, MAIL_USER, MAIL_PASSWORD)
        .await;
    assert_eq!(
        says_system_mail(&env, &[&admin, &token]).await,
        [true, true, true]
    );

    for email in ["new@example.com", "max@example.com"] {
        let forgot = env
            .request(
                Method::POST,
                "/auth/password/forgot",
                Some(json!({ "email": email })),
                &[],
            )
            .await;
        assert_eq!(forgot.status, StatusCode::ACCEPTED);
    }
    mail(&fake, "max@example.com", "Reset your Roedy Hub password").await;
    let test = env
        .as_user(&token, Method::POST, "/notifications/test-email", None)
        .await;
    assert_eq!(test.status, StatusCode::OK, "{}", test.body);
    mail(&fake, "max@example.com", "Test email").await;
    let link = env
        .as_user(
            &admin,
            Method::POST,
            &format!("/users/{id}/password-link"),
            None,
        )
        .await;
    assert_eq!(
        link.json(),
        json!({ "sent": true, "email": "max@example.com" })
    );
    settle().await;
    assert!(fake.mail().sent_to("new@example.com").is_empty());

    // Profile asks for the link: a fresh 24 hours, the account's address
    // unchanged until it is opened.
    let sent = env
        .as_user(&token, Method::POST, "/auth/me/email/resend", None)
        .await;
    assert_eq!(sent.status, StatusCode::OK, "{}", sent.body);
    assert_eq!(sent.json()["email"], "new@example.com");
    assert!(sent.json()["expires_at"].is_string(), "{}", sent.body);
    let me = env
        .as_user(&token, Method::GET, "/auth/me", None)
        .await
        .json();
    assert_eq!(me["email"], "max@example.com");
    assert_eq!(me["email_change"], sent.json());
    let notice = mail(
        &fake,
        "max@example.com",
        "Your email address for Roedy Hub is being changed",
    )
    .await;
    assert!(MailState::text(&notice).contains("New address: new@example.com"));
    let confirm = mail(
        &fake,
        "new@example.com",
        "Confirm your new email address for Roedy Hub",
    )
    .await;
    settle().await;
    assert_eq!(fake.mail().sent_to("new@example.com").len(), 1);

    // Recorded as the first link, with its own text.
    let actions = env.audit_actions().await;
    assert!(actions.contains(&"auth.email_change_link".to_owned()));
    assert!(!actions.contains(&"auth.email_change_resend".to_owned()));
    let audit = env
        .as_user(&admin, Method::GET, "/admin/audit?cat=login", None)
        .await;
    assert!(
        audit.json()["entries"]
            .as_array()
            .unwrap()
            .iter()
            .any(|entry| entry["act"] == " requested the confirmation link for new@example.com"),
        "{}",
        audit.body
    );
    let own = env.as_user(&token, Method::GET, "/auth/log", None).await;
    assert!(
        own.json()["entries"]
            .as_array()
            .unwrap()
            .iter()
            .any(|entry| entry["action"] == "auth.email_change_link"
                && entry["details"] == json!({ "email": "new@example.com" })),
        "{}",
        own.body
    );

    // Opening the link applies the address.
    let link = token_after(&confirm, "/confirm-email?token=");
    let confirmed = env
        .request(
            Method::POST,
            "/auth/email/confirm",
            Some(json!({ "token": link })),
            &[],
        )
        .await;
    assert_eq!(confirmed.json()["state"], "confirmed", "{}", confirmed.body);
    let me = env
        .as_user(&token, Method::GET, "/auth/me", None)
        .await
        .json();
    assert_eq!(
        (&me["email"], &me["email_change"]),
        (&json!("new@example.com"), &Value::Null)
    );
    assert_eq!(
        env.login("new@example.com", PASSWORD).await.status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn invitations_are_sent_and_accepted() {
    let (env, fake) = with_mail().await;
    env.add_user("anna@example.com", Role::Admin).await;
    env.add_user("max@example.com", Role::User).await;
    let admin = env.session_for("anna@example.com").await;
    let user = env.session_for("max@example.com").await;

    let create = async |session: &str, body: Value| {
        env.as_user(session, Method::POST, "/invites", Some(body))
            .await
    };
    assert_eq!(
        create(
            &user,
            json!({ "emails": ["x@example.com"], "role": "user" })
        )
        .await
        .status,
        StatusCode::FORBIDDEN
    );
    let reply = create(
        &admin,
        json!({ "emails": ["jonas@example.com", "max@example.com"], "role": "user" }),
    )
    .await;
    assert_eq!(
        reply.json()["fields"],
        json!({ "emails.1": { "code": "taken" } })
    );
    // An open change of another account to the address ends with the
    // invitation, also after a later revocation.
    let change = env
        .as_user(
            &user,
            Method::PATCH,
            "/auth/me",
            Some(json!({ "email": "jonas@example.com", "password": PASSWORD })),
        )
        .await;
    assert_eq!(change.json()["status"], "email_sent", "{}", change.body);
    let reply = create(
        &admin,
        json!({ "emails": ["jonas@example.com"], "role": "user", "name": "Jonas Example" }),
    )
    .await;
    assert_eq!(env.count("email_changes").await, 0);
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    assert_eq!(reply.json()["system_mail"], true);
    assert_eq!(reply.json()["invites"][0]["sent"], true);
    let id = reply.json()["invites"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    mail(
        &fake,
        "jonas@example.com",
        "Confirm your new email address for Roedy Hub",
    )
    .await;
    let sent = mail(&fake, "jonas@example.com", "Invitation to Roedy Hub").await;
    let token = token_after(&sent, "/invite/");

    let list = env.as_user(&admin, Method::GET, "/invites", None).await;
    assert_eq!(list.json()["invites"][0]["email"], "jonas@example.com");
    assert!(list.json()["invites"][0]["mail_sent_at"].is_string());
    let link = env
        .as_user(&admin, Method::GET, &format!("/invites/{id}/link"), None)
        .await;
    assert_eq!(
        link.json()["url"],
        format!("https://app.example.com/invite/{token}")
    );
    let resent = env
        .as_user(&admin, Method::POST, &format!("/invites/{id}/resend"), None)
        .await;
    assert_eq!(resent.status, StatusCode::OK, "{}", resent.body);
    mails(&fake, "jonas@example.com", "Invitation to Roedy Hub", 2).await;

    // The invitation page.
    let shown = env
        .request(Method::GET, &format!("/invites/{token}"), None, &[])
        .await;
    assert_eq!(shown.json()["name"], "Jonas Example");
    assert_eq!(shown.json()["inviter"], "Max Example");
    assert_eq!(shown.json()["expired"], false);
    let unknown = env
        .request(
            Method::GET,
            &format!("/invites/{}", "a".repeat(64)),
            None,
            &[],
        )
        .await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);

    let accept = async |body: Value| {
        env.request(
            Method::POST,
            &format!("/invites/{token}/accept"),
            Some(body),
            &[],
        )
        .await
    };
    let reply = accept(json!({ "name": "Jonas Example", "password": "short", "key": "" })).await;
    assert_eq!(reply.json()["fields"]["password"]["code"], "policy");
    // A key that is not the confirmed one: not with it, also where the
    // organization requires no app (without a key: `admin.rs`).
    assert_eq!(shown.json()["mfa_required"], false);
    let reply =
        accept(json!({ "name": "Jonas Example", "password": "Winter2026!", "key": "" })).await;
    assert_eq!(reply.error(), "totp_required");
    // Another tab replaced the key and confirmed its own: the first one's
    // recovery codes no longer belong to the account, so not with its key.
    let first = env.confirm_invite_key(&token).await;
    let key = env.confirm_invite_key(&token).await;
    assert_ne!(first, key);
    let reply =
        accept(json!({ "name": "Jonas Example", "password": "Winter2026!", "key": first })).await;
    assert_eq!(reply.error(), "totp_required");
    let reply =
        accept(json!({ "name": "Jonas Example", "password": "Winter2026!", "key": key })).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    assert_eq!(reply.json()["user"]["email"], "jonas@example.com");
    let cookie = reply.cookie(session::COOKIE).unwrap();
    let me = env.as_user(&cookie, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["mfa_enabled"], true);
    // The link is used up; the device of the acceptance is known.
    assert_eq!(
        accept(json!({ "name": "J", "password": "Winter2026!", "key": key }))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(env.count("invitations").await, 0);
    assert_eq!(
        env.login("jonas@example.com", "Winter2026!").await.status,
        StatusCode::OK
    );
    settle().await;
    assert!(
        fake.mail()
            .sent_to("jonas@example.com")
            .iter()
            .all(|mail| mail["subject"] != NEW_SIGN_IN)
    );
    let actions = env.audit_actions().await;
    for action in ["users.invite", "users.invite_resend", "users.invite_accept"] {
        assert!(actions.contains(&action.to_owned()), "{action}");
    }
}

#[tokio::test]
async fn invitations_with_an_authenticator_app() {
    let (env, _fake) = with_mail().await;
    env.add_user("anna@example.com", Role::Admin).await;
    let admin = env.session_for("anna@example.com").await;
    let reply = env
        .as_user(
            &admin,
            Method::POST,
            "/invites",
            Some(json!({ "emails": ["lena@example.com"], "role": "admin" })),
        )
        .await;
    let id = reply.json()["invites"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let link = env
        .as_user(&admin, Method::GET, &format!("/invites/{id}/link"), None)
        .await;
    let url = link.json()["url"].as_str().unwrap().to_owned();
    let token = url.rsplit('/').next().unwrap().to_owned();
    let accept = async |body: Value| {
        env.request(
            Method::POST,
            &format!("/invites/{token}/accept"),
            Some(body),
            &[],
        )
        .await
    };
    let verify = async |code: String, name: &str| {
        env.request(
            Method::POST,
            &format!("/invites/{token}/totp/verify"),
            Some(json!({ "code": code, "name": name })),
            &[],
        )
        .await
    };
    // No key yet.
    let reply = verify("123456".into(), "iPhone").await;
    assert_eq!(reply.error(), "totp_required");

    let enrolled = env
        .request(Method::POST, &format!("/invites/{token}/totp"), None, &[])
        .await;
    assert_eq!(enrolled.status, StatusCode::OK, "{}", enrolled.body);
    assert!(
        enrolled.json()["uri"]
            .as_str()
            .unwrap()
            .starts_with("otpauth://totp/")
    );
    let secret = totp_rs::Secret::try_from_base32(enrolled.json()["secret"].as_str().unwrap())
        .unwrap()
        .to_vec();
    // The app's name like on the page: required, no special characters, at
    // most 64 characters; no attempt used.
    for (name, error) in [("", "required"), ("iPhone (Pro)", "invalid")] {
        let reply = verify(code(&secret, 0), name).await;
        assert_eq!(reply.json()["fields"]["name"]["code"], error, "{name}");
    }
    let reply = verify(common::wrong_code(&secret), "iPhone").await;
    assert_eq!(reply.error(), "invalid_code");
    assert_eq!(reply.json()["remaining"], 4);
    // Not confirmed: no account yet.
    let reply = accept(json!({ "name": "Lena", "password": "Winter2026!", "key": "" })).await;
    assert_eq!(reply.error(), "totp_required");
    // The code of the confirmation, kept for the replay: a new one could already
    // be the next time step's.
    let confirmed = code(&secret, 0);
    let reply = verify(confirmed.clone(), "Pixel").await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let codes = reply.json()["recovery_codes"].as_array().unwrap().clone();
    assert_eq!(codes.len(), 10);
    let key = reply.json()["key"].as_str().unwrap().to_owned();
    // The same request again (its answer got lost): the same answer.
    let reply = verify(confirmed.clone(), "Pixel").await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["recovery_codes"].as_array().unwrap(), &codes);
    assert_eq!(reply.json()["key"], key);
    // The same time step under another name only once; a later code renames
    // the app and keeps the codes.
    let reply = verify(confirmed, "Galaxy").await;
    assert_eq!(reply.error(), "code_used");
    let reply = verify(code(&secret, 1), "iPhone").await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["recovery_codes"].as_array().unwrap(), &codes);
    // The same key under its new name: the same key name.
    assert_eq!(reply.json()["key"], key);

    let reply = accept(json!({ "name": "Lena", "password": "Winter2026!", "key": key })).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    assert_eq!(reply.json()["user"]["role"], "admin");
    assert_eq!(reply.json().get("recovery_codes"), None);
    let cookie = reply.cookie(session::COOKIE).unwrap();
    let me = env.as_user(&cookie, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["mfa_enabled"], true);
    // The app under the name of the last confirmation, the ten confirmed codes.
    let overview = env
        .as_user(&cookie, Method::GET, "/auth/totp/devices", None)
        .await;
    assert_eq!(
        overview.json()["devices"][0]["name"],
        "iPhone",
        "{}",
        overview.body
    );
    assert_eq!(overview.json()["recovery"]["unused"], 10);
}

/// Five wrong codes from the app lock the "Multi-factor" step; the fifth
/// answers 429 at once.
#[tokio::test]
async fn wrong_invitation_codes_lock_the_step() {
    let (env, _fake) = with_mail().await;
    env.add_user("anna@example.com", Role::Admin).await;
    let admin = env.session_for("anna@example.com").await;
    let reply = env
        .as_user(
            &admin,
            Method::POST,
            "/invites",
            Some(json!({ "emails": ["lena@example.com"], "role": "user" })),
        )
        .await;
    let id = reply.json()["invites"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let link = env
        .as_user(&admin, Method::GET, &format!("/invites/{id}/link"), None)
        .await;
    let url = link.json()["url"].as_str().unwrap().to_owned();
    let token = url.rsplit('/').next().unwrap().to_owned();
    let enrolled = env
        .request(Method::POST, &format!("/invites/{token}/totp"), None, &[])
        .await;
    let secret = totp_rs::Secret::try_from_base32(enrolled.json()["secret"].as_str().unwrap())
        .unwrap()
        .to_vec();
    for left in (1..=4).rev() {
        let reply = env
            .request(
                Method::POST,
                &format!("/invites/{token}/totp/verify"),
                Some(json!({ "code": common::wrong_code(&secret), "name": "iPhone" })),
                &[],
            )
            .await;
        assert_eq!(reply.json()["remaining"], left);
    }
    let reply = env
        .request(
            Method::POST,
            &format!("/invites/{token}/totp/verify"),
            Some(json!({ "code": common::wrong_code(&secret), "name": "iPhone" })),
            &[],
        )
        .await;
    assert_eq!(
        reply.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        reply.body
    );
    // The right code too, until the lock runs out.
    let reply = env
        .request(
            Method::POST,
            &format!("/invites/{token}/totp/verify"),
            Some(json!({ "code": code(&secret, 0), "name": "iPhone" })),
            &[],
        )
        .await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn invitations_without_system_mail_are_only_created_and_can_be_revoked() {
    let env = env().await;
    env.add_user("anna@example.com", Role::Admin).await;
    let admin = env.session_for("anna@example.com").await;
    let reply = env
        .as_user(
            &admin,
            Method::POST,
            "/invites",
            Some(json!({ "emails": ["jonas@example.com"], "role": "user" })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::CREATED);
    assert_eq!(reply.json()["system_mail"], false);
    assert_eq!(reply.json()["invites"][0]["sent"], false);
    let id = reply.json()["invites"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let resent = env
        .as_user(&admin, Method::POST, &format!("/invites/{id}/resend"), None)
        .await;
    assert_eq!(resent.error(), "mail_failed");
    let revoked = env
        .as_user(&admin, Method::DELETE, &format!("/invites/{id}"), None)
        .await;
    assert_eq!(revoked.status, StatusCode::NO_CONTENT);
    let again = env
        .as_user(&admin, Method::DELETE, &format!("/invites/{id}"), None)
        .await;
    assert_eq!(again.status, StatusCode::NOT_FOUND);
    assert_eq!(env.count("invitations").await, 0);
}

/// Another administrator deletes the one who resent an invitation while the
/// mail is on its way: the person has the mail, so it is recorded – with the
/// name of the administrator, who is no longer there to point at – and the
/// answer is the invitation as sent, so that nobody sends the mail again.
#[tokio::test]
async fn a_resent_invitation_is_recorded_even_if_its_administrator_is_deleted_meanwhile() {
    let (env, fake) = with_mail().await;
    let anna = env.add_user("anna@example.com", Role::Admin).await;
    env.add_user("eva@example.com", Role::Admin).await;
    let renamed = anna.clone();
    env.sql(move |conn| {
        conn.execute(
            "UPDATE users SET display_name = 'Anna Example' WHERE id = ?1",
            [&renamed],
        )
    })
    .await;
    let admin = env.session_for("anna@example.com").await;
    let eva = env.session_for("eva@example.com").await;
    // The notices of the two sign-ins go out in the background: they are out
    // before mails are held back, so that the one that waits below is the
    // mail of "Resend" and nothing else.
    mail(&fake, "anna@example.com", NEW_SIGN_IN).await;
    mail(&fake, "eva@example.com", NEW_SIGN_IN).await;

    // The first mail does not go out ("Not sent"): what is recorded below is
    // the one of "Resend".
    fake.reject_mail_to(Some("jonas@example.com"));
    let reply = env
        .as_user(
            &admin,
            Method::POST,
            "/invites",
            Some(json!({ "emails": ["jonas@example.com"], "role": "user" })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    assert_eq!(reply.json()["invites"][0]["sent"], false);
    let id = reply.json()["invites"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let list = env.as_user(&admin, Method::GET, "/invites", None).await;
    assert_eq!(list.json()["invites"][0]["mail_sent_at"], Value::Null);
    fake.reject_mail_to(None);

    fake.hold_mail();
    let resend = format!("/invites/{id}/resend");
    let (resent, ()) = tokio::join!(env.as_user(&admin, Method::POST, &resend, None), async {
        fake.mail_waits().await;
        let removed = env
            .as_user(&eva, Method::DELETE, &format!("/users/{anna}"), None)
            .await;
        assert_eq!(removed.status, StatusCode::NO_CONTENT, "{}", removed.body);
        fake.release_mail();
    });
    assert_eq!(resent.status, StatusCode::OK, "{}", resent.body);
    let invite = &resent.json()["invite"];
    assert_eq!(invite["id"], id.as_str());
    assert!(invite["mail_sent_at"].is_string(), "{invite}");
    // Nobody is left to count as the inviter.
    assert_eq!(invite["invited_by"], Value::Null);
    settle().await;
    mail(&fake, "jonas@example.com", "Invitation to Roedy Hub").await;

    let entries: Vec<(Option<String>, String, String, String)> = env
        .sql(|conn| {
            conn.prepare(
                "SELECT actor_id, actor_name, target, details FROM audit_log \
                 WHERE action = 'users.invite_resend'",
            )?
            .query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })?
            .collect()
        })
        .await;
    let [(actor_id, actor_name, target, details)] = entries.as_slice() else {
        panic!("not one entry: {entries:?}");
    };
    assert_eq!(actor_id, &None, "the administrator is gone");
    assert_eq!(actor_name, "Anna Example");
    assert_eq!(target, &id);
    let details: Value = serde_json::from_str(details).unwrap();
    assert_eq!(details, json!({ "email": "jonas@example.com" }));
}

/// A sign-in from another network or browser is a new device; the same
/// device again sends nothing.
#[tokio::test]
async fn new_devices_get_a_sign_in_notice() {
    let (env, fake) = with_mail().await;
    env.add_user("max@example.com", Role::User).await;
    env.session_for("max@example.com").await;
    let first = mail(&fake, "max@example.com", NEW_SIGN_IN).await;
    assert!(MailState::text(&first).contains("Firefox on Linux"));
    assert!(MailState::text(&first).contains("203.0.x.x"));
    env.session_for("max@example.com").await;
    settle().await;
    assert_eq!(fake.mail().sent_to("max@example.com").len(), 1);

    let reply = env
        .send(
            [198, 51, 100, 9],
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "max@example.com", "password": PASSWORD })),
            &[],
            &[],
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK);
    let sent = mails(&fake, "max@example.com", NEW_SIGN_IN, 2).await;
    assert!(MailState::text(&sent[1]).contains("198.51.x.x"));
    assert_eq!(env.count("known_devices").await, 2);
}

#[tokio::test]
async fn authenticator_changes_send_notices() {
    let (env, fake) = with_mail().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    mail(&fake, "max@example.com", NEW_SIGN_IN).await;
    let secret = env.add_device(&id, "Phone").await;
    let reply = env
        .as_user(
            &token,
            Method::POST,
            "/auth/recovery-codes",
            Some(json!({ "password": PASSWORD, "code": code(&secret, 0) })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    mail(&fake, "max@example.com", "New recovery codes generated").await;
    let codes: Vec<String> =
        serde_json::from_value(reply.json()["recovery_codes"].clone()).unwrap();

    // Sign-in with a recovery code: its own notice, no "New sign-in".
    let first = env.login("max@example.com", PASSWORD).await;
    let mfa = first
        .cookie(roedy_hub_server::auth::challenge::COOKIE)
        .unwrap();
    let reply = env
        .request(
            Method::POST,
            "/auth/recovery",
            Some(json!({ "code": codes[0] })),
            &[(roedy_hub_server::auth::challenge::COOKIE, &mfa)],
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let used = "Recovery code used to sign in to Roedy Hub";
    let sent = mail(&fake, "max@example.com", used).await;
    assert!(MailState::text(&sent).contains("Unused: 9 of 10"));
    // The same device: no further "New sign-in".
    mails(&fake, "max@example.com", NEW_SIGN_IN, 1).await;

    let devices = env
        .as_user(&token, Method::GET, "/auth/totp/devices", None)
        .await;
    let device = devices.json()["devices"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let reply = env
        .as_user(
            &token,
            Method::DELETE,
            &format!("/auth/totp/devices/{device}"),
            Some(json!({ "password": PASSWORD, "code": code(&secret, 1) })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    mail(&fake, "max@example.com", "Authenticator app removed").await;
}

/// Without a reachable server notices are only logged; the change itself
/// succeeds.
#[tokio::test]
async fn unreachable_server_does_not_block_sign_in() {
    let env = env().await;
    env.configure_mail(&fake_stalwart::unreachable_url(), MAIL_USER, MAIL_PASSWORD)
        .await;
    env.add_user("max@example.com", Role::User).await;
    assert_eq!(
        env.login("max@example.com", PASSWORD).await.status,
        StatusCode::OK
    );
}

/// 50 invitation mails per administrator per hour count every mail that goes
/// out – also those of a request that was cancelled while sending.
#[tokio::test]
async fn invitation_mails_count_even_when_the_request_is_cancelled() {
    let (env, fake) = with_mail().await;
    env.add_user("anna@example.com", Role::Admin).await;
    let admin = env.session_for("anna@example.com").await;
    let emails: Vec<String> = (0..50).map(|i| format!("u{i}@example.com")).collect();
    let request = env.as_user(
        &admin,
        Method::POST,
        "/invites",
        Some(json!({ "emails": emails, "role": "user" })),
    );
    // Drop the request as soon as the first mail is out.
    let first_out = async {
        while fake.mail().sent_to("u0@example.com").is_empty() {
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
    };
    tokio::select! {
        reply = request => panic!("request finished before it was cancelled: {}", reply.body),
        () = first_out => {}
    }
    // The worker keeps its reservations: right away no further mail fits,
    // while it is still sending the rest.
    let reply = env
        .as_user(
            &admin,
            Method::POST,
            "/invites",
            Some(json!({ "emails": ["late@example.com"], "role": "user" })),
        )
        .await;
    assert_eq!(
        reply.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        reply.body
    );
    assert_eq!(env.count("invitations").await, 50);
}

/// "Send test email" on Account › Notifications: a notification by email to
/// the own address, at once; without system mail `mail_failed`.
#[tokio::test]
async fn test_email_goes_to_the_own_address() {
    let (env, fake) = with_mail().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let reply = env
        .as_user(&token, Method::POST, "/notifications/test-email", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let sent = mail(&fake, "max@example.com", "Test email").await;
    assert!(MailState::text(&sent).contains("Notifications by email reach you at this address."));

    let plain = common::env().await;
    plain.add_user("eva@example.com", Role::User).await;
    let token = plain.session_for("eva@example.com").await;
    let reply = plain
        .as_user(&token, Method::POST, "/notifications/test-email", None)
        .await;
    assert_eq!(reply.error(), "mail_failed");
}
