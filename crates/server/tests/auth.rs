//! Sign-in via the API: email address, authenticator apps with codes
//! valid only once, recovery codes, a fresh sign-in in the same session,
//! sign-out and `GET session`. Taken over from Roedy Mail
//! (`crates/server/tests/auth.rs`), trimmed to the hub.

mod common;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
};
use common::{Env, PASSWORD, code, env, wrong_code};
use roedy_hub_server::{
    app::router,
    auth::{
        challenge,
        policy::{self, MfaRequired},
        recovery, session,
    },
    db::{self, repo::users::Role},
};
use serde_json::{Value, json};
use tower::ServiceExt as _;

#[tokio::test]
async fn login_with_email() {
    let env = env().await;
    let id = env.add_user("Max@Example.com", Role::User).await;

    for login in ["max@example.com", " MAX@EXAMPLE.COM ", "Max@Example.com"] {
        let reply = env.login(login, PASSWORD).await;
        assert_eq!(reply.status, StatusCode::OK, "{login}: {}", reply.body);
        assert_eq!(reply.json()["status"], "ok");
        assert_eq!(reply.json()["user"]["id"], id);
        assert_eq!(reply.json()["user"]["email"], "Max@Example.com");
        let cookie = reply
            .set_cookies()
            .into_iter()
            .find(|c| c.starts_with(session::COOKIE))
            .unwrap();
        assert!(
            cookie.ends_with("; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax"),
            "{cookie}"
        );
    }
    let actions = env.audit_actions().await;
    assert_eq!(actions, ["auth.login", "auth.login", "auth.login"]);
    let (method, ip): (String, String) = env
        .sql(|c| {
            c.query_row(
                "SELECT details ->> 'method', ip FROM audit_log LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
        })
        .await;
    assert_eq!((method.as_str(), ip.as_str()), ("password", "203.0.113.7"));
}

#[tokio::test]
async fn wrong_password_unknown_and_suspended_look_the_same() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let suspended = env.add_user("eva@example.com", Role::User).await;
    env.sql(|c| {
        c.execute(
            "UPDATE users SET status = 'locked' WHERE email = 'eva@example.com'",
            [],
        )
    })
    .await;

    let mut replies = Vec::new();
    for (login, password) in [
        ("max@example.com", "Summer2026?"),
        ("moritz@example.com", PASSWORD),
        // Only the address signs in, not its local part.
        ("max", PASSWORD),
        // A suspended account with a wrong password: nothing tells it apart.
        ("eva@example.com", "Summer2026?"),
    ] {
        let reply = env.login(login, password).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{login}");
        // One attempt of ten per spelling used up, for known and unknown input alike.
        assert_eq!(
            reply.json(),
            json!({ "error": "invalid_credentials", "remaining": 9 })
        );
        assert!(reply.set_cookies().is_empty(), "{login}");
        replies.push(reply);
    }
    // The suspended account's answer is the unknown account's, byte for byte:
    // status, body and headers.
    let (unknown, locked) = (&replies[1], &replies[3]);
    assert_eq!(locked.status, unknown.status);
    assert_eq!(locked.body, unknown.body);
    assert_eq!(locked.headers, unknown.headers);
    // Only known accounts in the audit log, never the input – and the
    // suspended one like any other with a wrong password.
    env.wait_for_audit("auth.login_failed", 2).await;
    let rows: Vec<(String, String, String)> = env
        .sql(|c| {
            c.prepare("SELECT action, target, details FROM audit_log ORDER BY id")?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect()
        })
        .await;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].1, id);
    assert_eq!(rows[0].2, r#"{"reason":"password"}"#);
    assert_eq!(rows[1].1, suspended);
    assert_eq!(rows[1].2, r#"{"reason":"password"}"#);

    let reply = env.login(" ", "").await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        reply.json()["fields"],
        json!({ "login": { "code": "required" }, "password": { "code": "required" } })
    );
}

#[tokio::test]
async fn a_suspended_account_is_told_so_after_the_right_password() {
    let env = env().await;
    let plain = env.add_user("max@example.com", Role::User).await;
    // With an authenticator app: said before the code is asked for.
    let with_app = env.add_user("eva@example.com", Role::User).await;
    env.add_device(&with_app, "Phone").await;
    env.sql(|c| c.execute("UPDATE users SET status = 'locked'", []))
        .await;

    for (n, login) in ["max@example.com", " EVA@example.com "]
        .into_iter()
        .enumerate()
    {
        let reply = env.login(login, PASSWORD).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{login}");
        assert_eq!(reply.json(), json!({ "error": "account_suspended" }));
        // Neither a session nor the intermediate step.
        assert!(reply.set_cookies().is_empty(), "{login}");
        env.wait_for_audit("auth.login_failed", i64::try_from(n).unwrap() + 1)
            .await;
    }
    assert_eq!(env.count("sessions").await, 0);
    let rows: Vec<(String, String)> = env
        .sql(|c| {
            c.prepare("SELECT target, details FROM audit_log ORDER BY id")?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect()
        })
        .await;
    assert_eq!(
        rows,
        [
            (plain, r#"{"reason":"locked"}"#.to_owned()),
            (with_app, r#"{"reason":"locked"}"#.to_owned()),
        ]
    );

    // The right password used up no attempt: a wrong one is the first of ten.
    let reply = env.login("max@example.com", "Summer2026?").await;
    assert_eq!(
        reply.json(),
        json!({ "error": "invalid_credentials", "remaining": 9 })
    );
    // Active again, the same password signs in.
    env.sql(|c| c.execute("UPDATE users SET status = 'active'", []))
        .await;
    let reply = env.login("max@example.com", PASSWORD).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["status"], "ok");
}

#[tokio::test]
async fn wrong_passwords_lock_the_address() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    env.add_user("eva@example.com", Role::User).await;
    for left in (1..10).rev() {
        let reply = env.login("max@example.com", "Summer2026?").await;
        assert_eq!(reply.error(), "invalid_credentials");
        assert_eq!(reply.json()["remaining"], left);
    }
    // The tenth wrong password locks at once, for every letter case.
    let reply = env.login("max@example.com", "Summer2026?").await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    let reply = env.login(" MAX@Example.COM ", PASSWORD).await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(reply.header("retry-after").is_some());
    // Another address has its own counter.
    let reply = env.login("eva@example.com", PASSWORD).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
}

#[tokio::test]
async fn the_lock_names_the_longest_wait_of_the_limits() {
    let env = env().await;
    for spelling in ["max@example.com", "eva@example.com"] {
        for _ in 0..9 {
            let reply = env.login(spelling, "Summer2026?").await;
            assert_eq!(reply.error(), "invalid_credentials");
        }
    }
    // The 19th wrong password from this IP address: one left for it, none for "max@example.com".
    let reply = env.login("max@example.com", "Summer2026?").await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    // The 20th: the IP address and "eva@example.com" are locked; the answer names the longer wait (the account's five minutes).
    let reply = env.login("eva@example.com", "Summer2026?").await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    let wait: u64 = reply.header("retry-after").unwrap().parse().unwrap();
    assert!(wait > 60, "{wait}");
}

#[tokio::test]
async fn remember_me_controls_cookie_lifetime() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let reply = env
        .request(
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "max@example.com", "password": PASSWORD, "remember": false })),
            &[],
        )
        .await;
    let cookie = reply
        .set_cookies()
        .into_iter()
        .find(|c| c.starts_with(session::COOKIE))
        .unwrap();
    assert!(!cookie.contains("Max-Age"), "{cookie}");
    let token = reply.cookie(session::COOKIE).unwrap();

    // The renewed cookie also stays without a lifetime.
    env.sql(|c| {
        c.execute(
            "UPDATE sessions SET last_seen_at = '2000-01-01T00:00:00.000Z'",
            [],
        )
    })
    .await;
    let me = env.as_user(&token, Method::GET, "/auth/me", None).await;
    assert_eq!(me.status, StatusCode::OK);
    let renewed = me.set_cookies();
    assert_eq!(renewed.len(), 1, "{renewed:?}");
    assert!(!renewed[0].contains("Max-Age"), "{renewed:?}");
}

#[tokio::test]
async fn an_unknown_session_cookie_is_cleared() {
    let env = env().await;
    let reply = env
        .as_user(&"0".repeat(64), Method::GET, "/session", None)
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    assert_eq!(reply.json(), json!({ "error": "unauthorized" }));
    assert!(reply.clears(session::COOKIE));
    // Without a cookie nothing to clear.
    let reply = env.request(Method::GET, "/session", None, &[]).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    assert!(reply.set_cookies().is_empty());
}

#[tokio::test]
async fn second_factor_with_codes_valid_once() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let secret = env.add_device(&id, "Phone").await;

    let first = env.login("max@example.com", PASSWORD).await;
    assert_eq!(first.status, StatusCode::OK);
    let device = env.device_id(&id, "Phone").await;
    let confirmed: String = env
        .sql(|c| c.query_row("SELECT confirmed_at FROM totp_devices", [], |r| r.get(0)))
        .await;
    // Not used since its confirmation: that is its last use.
    assert_eq!(
        first.json(),
        json!({
            "status": "totp_required",
            "devices": [{ "id": device, "name": "Phone", "last_used_at": confirmed }],
        })
    );
    assert!(first.cookie(session::COOKIE).is_none(), "no session yet");
    let mfa = first.cookie(challenge::COOKIE).unwrap();
    let step = |code: String| {
        let (mfa, device) = (mfa.clone(), device.clone());
        let env = &env;
        async move {
            env.request(
                Method::POST,
                "/auth/totp",
                Some(json!({ "code": code, "code_app": device })),
                &[(challenge::COOKIE, &mfa)],
            )
            .await
        }
    };

    assert_eq!(step("12345".into()).await.error(), "invalid_code");
    assert_eq!(step(wrong_code(&secret)).await.error(), "invalid_code");
    env.wait_for_audit("auth.login_failed", 1).await;
    let current = code(&secret, 0);
    let reply = step(current.clone()).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["user"]["id"], id);
    assert!(reply.cookie(session::COOKIE).is_some());
    assert!(reply.clears(challenge::COOKIE));
    // The intermediate step is used up.
    assert_eq!(step(current.clone()).await.error(), "login_expired");

    // The same code cannot sign in a second time; it uses up no attempt.
    let again = env.login_with_code("max@example.com", &current).await;
    assert_eq!(again.error(), "code_used", "{}", again.body);
    // One wrong code above: four left, the used one took none.
    assert_eq!(again.json()["remaining"], 4);
    let method: String = env
        .sql(|c| {
            c.query_row(
                "SELECT details ->> 'method' FROM audit_log WHERE action = 'auth.login'",
                [],
                |r| r.get(0),
            )
        })
        .await;
    assert_eq!(method, "totp");
}

#[tokio::test]
async fn the_code_counts_for_the_chosen_app_only() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let phone = env.add_device(&id, "Phone").await;
    let tablet = env.add_device(&id, "Tablet").await;
    let eva = env.add_user("eva@example.com", Role::User).await;
    env.add_device(&eva, "Eva's phone").await;
    let foreign = env.device_id(&eva, "Eva's phone").await;
    env.sql(|c| {
        c.execute(
            "UPDATE totp_devices SET last_used_at = '2026-11-30T08:00:00.000Z' WHERE name = 'Tablet'",
            [],
        )
    })
    .await;

    // The step offers the account's apps, oldest first, with their last use.
    let first = env.login("max@example.com", PASSWORD).await;
    let devices = first.json()["devices"].clone();
    let names: Vec<&str> = devices
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Phone", "Tablet"]);
    assert_eq!(devices[1]["last_used_at"], "2026-11-30T08:00:00.000Z");

    let mfa = first.cookie(challenge::COOKIE).unwrap();
    let step = |app: Value, code: String| {
        let mfa = mfa.clone();
        let env = &env;
        async move {
            env.request(
                Method::POST,
                "/auth/totp",
                Some(json!({ "code": code, "code_app": app })),
                &[(challenge::COOKIE, &mfa)],
            )
            .await
        }
    };
    // The tablet's code with the phone chosen, an unknown app and another
    // account's app: wrong codes like any other, each an attempt.
    let wrong = [
        (devices[0]["id"].clone(), code(&tablet, 0)),
        (json!("unknown"), code(&phone, 0)),
        (json!(foreign), code(&phone, 0)),
    ];
    for (left, (app, code)) in (2..5).rev().zip(wrong) {
        let reply = step(app, code).await;
        assert_eq!(reply.error(), "invalid_code", "{}", reply.body);
        assert_eq!(reply.json()["remaining"], left);
    }
    // Without the app: not a sign-in request at all.
    let reply = env
        .request(
            Method::POST,
            "/auth/totp",
            Some(json!({ "code": code(&phone, 0) })),
            &[(challenge::COOKIE, &mfa)],
        )
        .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);

    // The code the tablet signs in with, kept: a new one after a 30-second
    // boundary would be valid again.
    let tablet_code = code(&tablet, 0);
    let reply = step(devices[1]["id"].clone(), tablet_code.clone()).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let used: String = env
        .sql(|c| {
            c.query_row(
                "SELECT details ->> 'device' FROM audit_log WHERE action = 'auth.login'",
                [],
                |r| r.get(0),
            )
        })
        .await;
    assert_eq!(used, "Tablet");
    // The phone's code is still unused: only the chosen app took one.
    let reply = env
        .login_with_code_from("max@example.com", Some("Phone"), &code(&phone, 0))
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    // The tablet's code is used up, named as such for the tablet.
    let reply = env
        .login_with_code_from("max@example.com", Some("Tablet"), &tablet_code)
        .await;
    assert_eq!(reply.error(), "code_used", "{}", reply.body);
}

#[tokio::test]
async fn five_wrong_codes_lock_the_second_step() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let secret = env.add_device(&id, "Phone").await;
    let wrong = wrong_code(&secret);
    for left in (1..5).rev() {
        let reply = env.login_with_code("max@example.com", &wrong).await;
        assert_eq!(reply.error(), "invalid_code");
        assert_eq!(reply.json()["remaining"], left);
    }
    // The fifth wrong code locks at once.
    let reply = env.login_with_code("max@example.com", &wrong).await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    let reply = env
        .login_with_code("max@example.com", &code(&secret, 0))
        .await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn recovery_codes_sign_in_once() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    env.add_device(&id, "Phone").await;
    let user = id.clone();
    let codes = db::call(&env.state.db, move |conn| recovery::replace(conn, &user))
        .await
        .unwrap();

    let recover = |code: String| {
        let env = &env;
        async move {
            let first = env.login("max@example.com", PASSWORD).await;
            let mfa = first.cookie(challenge::COOKIE).unwrap();
            env.request(
                Method::POST,
                "/auth/recovery",
                Some(json!({ "code": code })),
                &[(challenge::COOKIE, &mfa)],
            )
            .await
        }
    };
    let reply = recover(codes[0].to_lowercase()).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(recover(codes[0].clone()).await.error(), "code_used");
    assert_eq!(recover("ZZZZ-ZZZZ".into()).await.error(), "invalid_code");
    assert_eq!(recover("short".into()).await.error(), "invalid_code");
    let remaining: String = env
        .sql(|c| {
            c.query_row(
                "SELECT details ->> 'remaining' FROM audit_log WHERE action = 'auth.login'",
                [],
                |r| r.get::<_, i64>(0).map(|n| n.to_string()),
            )
        })
        .await;
    assert_eq!(remaining, "9");
}

#[tokio::test]
async fn second_step_without_or_with_an_outdated_challenge() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let secret = env.add_device(&id, "Phone").await;
    let device = env.device_id(&id, "Phone").await;
    let body = || Some(json!({ "code": code(&secret, 0), "code_app": device }));
    let reply = env.request(Method::POST, "/auth/totp", body(), &[]).await;
    assert_eq!(reply.error(), "login_expired");

    // The password changed after the first step.
    let first = env.login("max@example.com", PASSWORD).await;
    let mfa = first.cookie(challenge::COOKIE).unwrap();
    env.sql(|c| {
        c.execute(
            "UPDATE users SET password_changed_at = '2099-01-01T00:00:00.000Z'",
            [],
        )
    })
    .await;
    let reply = env
        .request(
            Method::POST,
            "/auth/totp",
            body(),
            &[(challenge::COOKIE, &mfa)],
        )
        .await;
    assert_eq!(reply.error(), "login_expired");
    assert_eq!(env.count("sessions").await, 0);
}

#[tokio::test]
async fn a_fresh_sign_in_keeps_the_session_and_renews_auth_time() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let secret = env.add_device(&id, "Phone").await;
    let token = env
        .login_with_code("max@example.com", &code(&secret, 0))
        .await
        .cookie(session::COOKIE)
        .unwrap();
    env.sql(|c| {
        c.execute(
            "UPDATE sessions SET auth_time = '2026-01-01T00:00:00.000Z'",
            [],
        )
    })
    .await;
    let before = env.as_user(&token, Method::GET, "/session", None).await;
    assert_eq!(before.json()["session"]["auth_time"], 1_767_225_600);
    let sid = before.json()["session"]["id"].clone();

    // `/login?reauth=1`: password and code again, in the same browser.
    let first = env
        .request(
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "max@example.com", "password": PASSWORD })),
            &[(session::COOKIE, &token)],
        )
        .await;
    assert_eq!(first.json()["status"], "totp_required");
    let mfa = first.cookie(challenge::COOKIE).unwrap();
    let reply = env
        .request(
            Method::POST,
            "/auth/totp",
            Some(json!({ "code": code(&secret, 1), "code_app": first.json()["devices"][0]["id"] })),
            &[(session::COOKIE, &token), (challenge::COOKIE, &mfa)],
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert!(
        reply.cookie(session::COOKIE).is_none(),
        "the cookie stays the same"
    );
    assert!(reply.clears(challenge::COOKIE));

    let after = env.as_user(&token, Method::GET, "/session", None).await;
    assert_eq!(after.json()["session"]["id"], sid);
    assert!(after.json()["session"]["auth_time"].as_i64().unwrap() > 1_767_225_600);
    assert_eq!(env.count("sessions").await, 1);
    assert_eq!(env.audit_actions().await, ["auth.login", "auth.reauth"]);
}

#[tokio::test]
async fn another_account_ends_the_previous_session() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    env.add_user("eva@example.com", Role::User).await;
    let max = env.session_for("max@example.com").await;
    let reply = env
        .request(
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "eva@example.com", "password": PASSWORD })),
            &[(session::COOKIE, &max)],
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK);
    let eva = reply.cookie(session::COOKIE).unwrap();
    assert_ne!(eva, max);
    assert_eq!(
        env.as_user(&max, Method::GET, "/session", None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(env.count("sessions").await, 1);
}

#[tokio::test]
async fn session_describes_user_session_and_hub() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let reply = env.as_user(&token, Method::GET, "/session", None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.header("cache-control"), Some("no-store"));
    let body = reply.json();
    let sid = body["session"]["id"].as_str().unwrap().to_owned();
    assert_eq!(sid.len(), 26, "ULID");
    assert!(body["session"]["auth_time"].as_i64().unwrap() > 1_700_000_000);
    assert_eq!(
        body,
        json!({
            "user": {
                "id": id, "email": "max@example.com",
                "name": "Max Example", "role": "user", "locale": "en",
                "avatar": { "color": null, "photo": null },
            },
            "prefs": {
                "theme": "system", "font_size": "medium", "density": "normal",
                "animations": true, "language": "en", "region": null,
                "time_zone": "Europe/Berlin", "time_zone_auto": true, "date_format": "iso",
                "time_format": "24h", "week_start": "monday", "number_format": "1,234.56",
                "confirm_delete": true, "undo_delay": 5, "shortcuts": true, "developer": false,
            },
            "session": { "id": sid, "auth_time": body["session"]["auth_time"] },
            "hub": {
                "start": "/hub/start", "account": "/hub/account", "admin": null,
                "version": env!("CARGO_PKG_VERSION"),
            },
        })
    );

    // German browser, settings on `system`: the language of the sign-in.
    let reply = env
        .send(
            common::CLIENT,
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "max@example.com", "password": PASSWORD })),
            &[],
            &[("accept-language", "de-DE,de;q=0.9")],
        )
        .await;
    let german = reply.cookie(session::COOKIE).unwrap();
    let settings = env.as_user(&german, Method::GET, "/settings", None).await;
    let reply = env
        .as_user(
            &german,
            Method::PUT,
            "/settings",
            Some(json!({ "version": settings.json()["version"], "settings": { "lang": "system", "mode": "light" } })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let reply = env.as_user(&german, Method::GET, "/session", None).await;
    assert_eq!(reply.json()["user"]["locale"], "de");
    assert_eq!(reply.json()["prefs"]["theme"], "light");
    assert_eq!(reply.json()["prefs"]["language"], "system");
    // Formats without a region follow the language of the sign-in.
    assert_eq!(reply.json()["prefs"]["date_format"], "de");
}

/// With `system` the hub writes in the language of the browser that last
/// opened a page: every page tells it with its first requests.
#[tokio::test]
async fn language_of_the_browser_that_opens_a_page() {
    const GERMAN: &str = "de-DE,de;q=0.9,en;q=0.8";
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let ask = async |method: Method, path: &str, body: Option<Value>, lang: &str| {
        let cookies = [(session::COOKIE, token.as_str())];
        let headers = [("accept-language", lang)];
        let reply = env
            .send(common::CLIENT, method, path, body, &cookies, &headers)
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{path}: {}", reply.body);
        reply.json()
    };
    let choose = async |version: i64, choice: &str, lang: &str| {
        let body = json!({ "version": version, "settings": { "lang": choice } });
        ask(Method::PUT, "/settings", Some(body), lang).await;
    };
    let locale = async |lang: &str| {
        let session = ask(Method::GET, "/session", None, lang).await;
        session["user"]["locale"].as_str().unwrap().to_owned()
    };

    // Chosen, the language stays; the browser's is known for later.
    assert_eq!(locale(GERMAN).await, "en");
    choose(0, "system", "*").await;
    assert_eq!(locale("").await, "de");
    // This very answer is in the new one, and so is what follows.
    assert_eq!(locale("en-GB,en;q=0.9").await, "en");
    assert_eq!(locale("").await, "en");
    ask(Method::GET, "/settings", None, GERMAN).await;
    assert_eq!(locale("").await, "de");
    // "System" goes by the browser in which it is chosen.
    choose(1, "en", "*").await;
    choose(2, "system", "fr-FR").await;
    assert_eq!(locale("").await, "en");
    // What else a page asks for changes nothing.
    ask(Method::GET, "/apps", None, GERMAN).await;
    assert_eq!(locale("").await, "en");
}

#[tokio::test]
async fn logout_ends_the_session_and_clears_site_data() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let reply = env
        .as_user(&token, Method::POST, "/auth/logout", None)
        .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
    assert!(reply.clears(session::COOKIE));
    assert_eq!(
        reply.header("clear-site-data"),
        Some(r#""cache", "storage""#)
    );
    assert_eq!(env.count("sessions").await, 0);
    assert_eq!(env.audit_actions().await, ["auth.login", "auth.logout"]);
    assert_eq!(
        env.as_user(&token, Method::GET, "/session", None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    // Without a session too.
    let reply = env.request(Method::POST, "/auth/logout", None, &[]).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
    assert!(reply.clears(session::COOKIE));
}

#[tokio::test]
async fn sign_in_needs_the_csrf_header() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let request = Request::post("/api/v1/auth/login")
        .header("content-type", "application/json")
        .body(Body::from(
            json!({ "login": "max@example.com", "password": PASSWORD }).to_string(),
        ))
        .unwrap();
    let response = router(env.state.clone()).oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert_eq!(env.count("sessions").await, 0);
}

/// A new installation requires multi-factor for administrators: one without
/// an app sets it up at sign-in, a user signs in with the password.
#[tokio::test]
async fn a_new_installation_requires_an_app_of_administrators() {
    let env = env().await;
    env.as_installed().await;
    env.add_user("ada@example.com", Role::Admin).await;
    env.add_user("max@example.com", Role::User).await;
    let admin = env.login("ada@example.com", PASSWORD).await;
    assert_eq!(
        admin.json()["status"],
        "totp_setup_required",
        "{}",
        admin.body
    );
    assert!(admin.cookie(session::COOKIE).is_none());
    let user = env.login("max@example.com", PASSWORD).await;
    assert_eq!(user.json()["status"], "ok", "{}", user.body);
    assert_eq!(env.count("sessions").await, 1);
}

/// The organization requires multi-factor (`auth::policy`): an account
/// without an app sets one up at sign-in – the key with the setup step's
/// cookie, no session before the code –, gets its recovery codes once and is
/// signed in; then it can't remove its only app.
#[tokio::test]
async fn a_required_app_is_set_up_at_sign_in() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let require = |value: MfaRequired| {
        let env = &env;
        async move {
            db::call(&env.state.db, move |c| policy::store(c, value))
                .await
                .unwrap();
        }
    };
    // Only administrators: a user signs in with the password.
    require(MfaRequired::Admins).await;
    let reply = env.login("max@example.com", PASSWORD).await;
    assert_eq!(reply.json()["status"], "ok", "{}", reply.body);
    let session = reply.cookie(session::COOKIE).unwrap();
    let me = env.as_user(&session, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["mfa_required"], false);

    require(MfaRequired::All).await;
    let me = env.as_user(&session, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["mfa_required"], true, "the session stays");
    let first = env.login("max@example.com", PASSWORD).await;
    assert_eq!(first.json(), json!({ "status": "totp_setup_required" }));
    assert!(first.cookie(session::COOKIE).is_none(), "no session yet");
    let cookie = first
        .set_cookies()
        .into_iter()
        .find(|c| c.starts_with(challenge::COOKIE))
        .unwrap();
    assert!(cookie.contains("; Max-Age=900;"), "{cookie}");
    let step = first.cookie(challenge::COOKIE).unwrap();
    let post = |path: &'static str, body: Option<serde_json::Value>| {
        let (env, step) = (&env, step.clone());
        async move {
            env.request(Method::POST, path, body, &[(challenge::COOKIE, &step)])
                .await
        }
    };

    // The second step's endpoints don't take a setup step (it is gone then).
    let other = env.login("max@example.com", PASSWORD).await;
    let other = other.cookie(challenge::COOKIE).unwrap();
    let reply = env
        .request(
            Method::POST,
            "/auth/totp",
            Some(json!({ "code": "123456", "code_app": "none" })),
            &[(challenge::COOKIE, &other)],
        )
        .await;
    assert_eq!(reply.error(), "login_expired");
    // Without a key nothing to confirm.
    let verify =
        |id: &str, code: String| Some(json!({ "id": id, "name": " Phone ", "code": code }));
    let reply = post("/auth/totp/setup/verify", verify("x", "123456".into())).await;
    assert_eq!(reply.error(), "totp_required", "{}", reply.body);

    let key = post("/auth/totp/setup", None).await;
    assert_eq!(key.status, StatusCode::OK, "{}", key.body);
    let device = key.json()["id"].as_str().unwrap().to_owned();
    assert!(
        key.json()["uri"]
            .as_str()
            .unwrap()
            .starts_with("otpauth://totp/")
    );
    let secret = totp_rs::Secret::try_from_base32(key.json()["secret"].as_str().unwrap())
        .unwrap()
        .to_vec();
    let reply = post(
        "/auth/totp/setup/verify",
        verify(&device, wrong_code(&secret)),
    )
    .await;
    assert_eq!(reply.error(), "invalid_code");
    assert_eq!(reply.json()["remaining"], 4);
    // The failed attempt is logged in the background.
    env.wait_for_audit("auth.login_failed", 1).await;
    let reply = post(
        "/auth/totp/setup/verify",
        Some(json!({ "id": device, "name": "a\u{7}b", "code": code(&secret, 0) })),
    )
    .await;
    assert_eq!(reply.json()["fields"]["name"]["code"], "invalid");
    assert_eq!(env.count("sessions").await, 1, "only the first one");

    let reply = post("/auth/totp/setup/verify", verify(&device, code(&secret, 0))).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["user"]["id"], id);
    assert_eq!(reply.json()["recovery_codes"].as_array().unwrap().len(), 10);
    assert!(reply.cookie(session::COOKIE).is_some());
    assert!(reply.clears(challenge::COOKIE));
    let session = reply.cookie(session::COOKIE).unwrap();
    // Nothing opens until the codes are confirmed.
    let devices = env
        .as_user(&session, Method::GET, "/auth/totp/devices", None)
        .await;
    assert_eq!(devices.error(), "codes_unconfirmed");
    let confirm = env
        .as_user(
            &session,
            Method::POST,
            "/auth/totp/setup/confirm",
            Some(json!({ "id": device })),
        )
        .await;
    assert_eq!(confirm.status, StatusCode::NO_CONTENT, "{}", confirm.body);
    let devices = env
        .as_user(&session, Method::GET, "/auth/totp/devices", None)
        .await;
    assert_eq!(devices.json()["devices"][0]["name"], "Phone");
    assert_eq!(devices.json()["recovery"]["unused"], 10);
    // The step is used up; the next sign-in asks for a code.
    let reply = post("/auth/totp/setup", None).await;
    assert_eq!(reply.error(), "login_expired");
    let next = env.login("max@example.com", PASSWORD).await;
    assert_eq!(next.json()["status"], "totp_required");

    // The only app stays while multi-factor is required; the refusal uses
    // up no code.
    let reply = env
        .as_user(
            &session,
            Method::DELETE,
            &format!("/auth/totp/devices/{device}"),
            Some(json!({ "password": PASSWORD, "code": code(&secret, 1) })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::CONFLICT);
    assert_eq!(reply.error(), "mfa_required");
    require(MfaRequired::None).await;
    let reply = env
        .as_user(
            &session,
            Method::DELETE,
            &format!("/auth/totp/devices/{device}"),
            Some(json!({ "password": PASSWORD, "code": code(&secret, 1) })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);

    let actions = env.audit_actions().await;
    assert_eq!(
        actions,
        [
            "auth.login",
            "auth.login_failed",
            "auth.totp_add",
            "auth.login",
            "auth.totp_remove"
        ]
    );
    let device_name: String = env
        .sql(|c| {
            c.query_row(
                "SELECT details ->> 'device' FROM audit_log \
                 WHERE action = 'auth.login' ORDER BY rowid DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
        })
        .await;
    assert_eq!(device_name, "Phone");
}

/// The answer of the setup step got lost (the browser gave up waiting, the
/// body broke off): the same request again gets it once more – with the
/// step's cookie, or with the session's if only the cookies arrived – and
/// creates nothing new. Another code, a removed app or a used step get none.
#[tokio::test]
async fn a_lost_setup_answer_is_sent_again() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    db::call(&env.state.db, |c| policy::store(c, MfaRequired::All))
        .await
        .unwrap();
    let first = env.login("max@example.com", PASSWORD).await;
    assert_eq!(first.json()["status"], "totp_setup_required");
    let step = first.cookie(challenge::COOKIE).unwrap();
    let key = env
        .request(
            Method::POST,
            "/auth/totp/setup",
            None,
            &[(challenge::COOKIE, &step)],
        )
        .await;
    let device = key.json()["id"].as_str().unwrap().to_owned();
    let secret = totp_rs::Secret::try_from_base32(key.json()["secret"].as_str().unwrap())
        .unwrap()
        .to_vec();
    let confirmed = code(&secret, 0);
    let body = |code: &str| Some(json!({ "id": device, "name": "Phone", "code": code }));
    let verify = |cookies: Vec<(&'static str, String)>, code: String| {
        let (env, body) = (&env, body(&code));
        async move {
            let cookies: Vec<(&str, &str)> =
                cookies.iter().map(|(n, v)| (*n, v.as_str())).collect();
            env.request(Method::POST, "/auth/totp/setup/verify", body, &cookies)
                .await
        }
    };

    let lost = verify(vec![(challenge::COOKIE, step.clone())], confirmed.clone()).await;
    assert_eq!(lost.status, StatusCode::OK, "{}", lost.body);
    let codes = lost.json()["recovery_codes"].clone();
    let session = lost.cookie(session::COOKIE).unwrap();
    let sessions = env.count("sessions").await;
    let actions = env.audit_actions().await;

    // Nothing arrived: the step's cookie again, the same answer.
    let again = verify(vec![(challenge::COOKIE, step.clone())], confirmed.clone()).await;
    assert_eq!(again.status, StatusCode::OK, "{}", again.body);
    assert_eq!(again.json(), lost.json());
    assert_eq!(
        again.cookie(session::COOKIE).as_deref(),
        Some(session.as_str())
    );
    assert!(again.clears(challenge::COOKIE));
    // Only the cookies arrived: the session's cookie, the same answer.
    let again = verify(vec![(session::COOKIE, session.clone())], confirmed.clone()).await;
    assert_eq!(again.status, StatusCode::OK, "{}", again.body);
    assert_eq!(again.json()["recovery_codes"], codes);
    // No new session, codes, notice or audit entry.
    assert_eq!(env.count("sessions").await, sessions);
    assert_eq!(env.audit_actions().await, actions);
    // The repeat hands out the same restricted session.
    let me = env.as_user(&session, Method::GET, "/session", None).await;
    assert_eq!(me.error(), "codes_unconfirmed");
    confirm(&env, &session, &device).await;
    let devices = env
        .as_user(&session, Method::GET, "/auth/totp/devices", None)
        .await;
    assert_eq!(devices.json()["devices"].as_array().unwrap().len(), 1);
    assert_eq!(devices.json()["recovery"]["unused"], 10);

    // Another code is not the same request.
    let other = verify(vec![(challenge::COOKIE, step.clone())], code(&secret, 1)).await;
    assert_eq!(other.error(), "login_expired", "{}", other.body);
    // A recovery code used since: the codes are no longer the account's set.
    let next = env.login("max@example.com", PASSWORD).await;
    let mfa = next.cookie(challenge::COOKIE).unwrap();
    let first_code = codes[0].as_str().unwrap();
    let reply = env
        .request(
            Method::POST,
            "/auth/recovery",
            Some(json!({ "code": first_code })),
            &[(challenge::COOKIE, &mfa)],
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let again = verify(vec![(challenge::COOKIE, step.clone())], confirmed.clone()).await;
    assert_eq!(again.error(), "login_expired", "{}", again.body);
}

/// Continue after the setup step's recovery codes (`auth/totp/setup/confirm`).
async fn confirm(env: &Env, session: &str, device: &str) {
    let reply = env
        .as_user(
            session,
            Method::POST,
            "/auth/totp/setup/confirm",
            Some(json!({ "id": device })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
}

/// Confirming the codes drops the kept answer: they are not handed out again.
#[tokio::test]
async fn confirmed_codes_end_the_kept_setup_answer() {
    let env = env().await;
    let (step, body, session, device, _) = kept_setup(&env).await;
    confirm(&env, &session, &device).await;
    let cookies = [(session::COOKIE, session.as_str())];
    let reply = env
        .request(
            Method::POST,
            "/auth/totp/setup/verify",
            body.clone(),
            &cookies,
        )
        .await;
    assert_eq!(reply.error(), "login_expired", "{}", reply.body);
    let cookies = [(challenge::COOKIE, step.as_str())];
    let reply = env
        .request(Method::POST, "/auth/totp/setup/verify", body, &cookies)
        .await;
    assert_eq!(reply.error(), "login_expired", "{}", reply.body);
}

/// Minutes until the only session expires.
async fn lifetime(env: &Env) -> i64 {
    env.sql(|c| {
        c.query_row(
            "SELECT CAST((julianday(expires_at) - julianday('now')) * 1440 AS INTEGER) \
             FROM sessions",
            [],
            |r| r.get(0),
        )
    })
    .await
}

/// The session of the sign-in's required setup opens nothing but `GET
/// session` (which says why), sign-out and the confirmation until the user
/// confirms the recovery codes – with no help from the browser. It is not
/// extended and ends after 30 minutes; the confirmation makes it a full
/// session.
#[tokio::test]
async fn the_setup_session_waits_for_its_recovery_codes() {
    let env = env().await;
    let (_, _, session, device, _) = kept_setup(&env).await;
    assert!((28..=30).contains(&lifetime(&env).await));
    for (method, path) in [
        (Method::GET, "/session"),
        (Method::GET, "/auth/me"),
        (Method::GET, "/auth/totp/devices"),
        (Method::GET, "/settings"),
        (Method::GET, "/apps"),
        (Method::GET, "/auth/sessions"),
    ] {
        let reply = env.as_user(&session, method, path, None).await;
        assert_eq!(
            reply.status,
            StatusCode::UNAUTHORIZED,
            "{path}: {}",
            reply.body
        );
        assert_eq!(reply.error(), "codes_unconfirmed", "{path}");
        // The session stays, its cookie too.
        assert!(reply.set_cookies().is_empty(), "{path}");
    }
    // Public endpoints see a guest.
    let reply = env
        .as_user(&session, Method::GET, "/public/config", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);

    // Bound to the setup that showed the codes.
    let wrong = env
        .as_user(
            &session,
            Method::POST,
            "/auth/totp/setup/confirm",
            Some(json!({ "id": "01JDX0000000000000000000" })),
        )
        .await;
    assert_eq!(wrong.error(), "login_expired", "{}", wrong.body);
    let reply = env
        .request(
            Method::POST,
            "/auth/totp/setup/confirm",
            Some(json!({ "id": device })),
            &[],
        )
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    confirm(&env, &session, &device).await;
    // The same request again after a lost answer.
    confirm(&env, &session, &device).await;
    let me = env.as_user(&session, Method::GET, "/session", None).await;
    assert_eq!(me.status, StatusCode::OK, "{}", me.body);
    assert!(lifetime(&env).await > 29 * 24 * 60);
}

/// Sign-out ends a session whose codes are unconfirmed.
#[tokio::test]
async fn a_session_with_unconfirmed_codes_signs_out() {
    let env = env().await;
    let (_, _, session, device, _) = kept_setup(&env).await;
    let reply = env
        .as_user(&session, Method::POST, "/auth/logout", None)
        .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    assert!(reply.clears(session::COOKIE));
    assert_eq!(env.count("sessions").await, 0);
    let reply = env
        .as_user(
            &session,
            Method::POST,
            "/auth/totp/setup/confirm",
            Some(json!({ "id": device })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.body);
}

/// Two required setups of different accounts in the same browser (one
/// cookie jar): the second ends the first one's session, and the first
/// one's Continue cannot confirm the second one's codes.
#[tokio::test]
async fn concurrent_setups_in_one_browser_do_not_mix() {
    let env = env().await;
    env.add_user("eva@example.com", Role::User).await;
    let (_, _, first, first_device, _) = kept_setup(&env).await;
    let step = env
        .login("eva@example.com", PASSWORD)
        .await
        .cookie(challenge::COOKIE)
        .unwrap();
    let cookies = [
        (challenge::COOKIE, step.as_str()),
        (session::COOKIE, first.as_str()),
    ];
    let key = env
        .request(Method::POST, "/auth/totp/setup", None, &cookies)
        .await;
    let device = key.json()["id"].as_str().unwrap().to_owned();
    let secret = totp_rs::Secret::try_from_base32(key.json()["secret"].as_str().unwrap())
        .unwrap()
        .to_vec();
    let reply = env
        .request(
            Method::POST,
            "/auth/totp/setup/verify",
            Some(json!({ "id": device, "code": code(&secret, 0) })),
            &cookies,
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let second = reply.cookie(session::COOKIE).unwrap();
    // The new sign-in replaced the restricted session.
    assert_eq!(env.count("sessions").await, 1);
    let reply = env
        .as_user(
            &second,
            Method::POST,
            "/auth/totp/setup/confirm",
            Some(json!({ "id": first_device })),
        )
        .await;
    assert_eq!(reply.error(), "login_expired", "{}", reply.body);
    let me = env.as_user(&second, Method::GET, "/session", None).await;
    assert_eq!(me.error(), "codes_unconfirmed");
    confirm(&env, &second, &device).await;
    let me = env.as_user(&second, Method::GET, "/session", None).await;
    assert_eq!(me.json()["user"]["email"], "eva@example.com");
}

/// A fresh sign-in of an account whose session is full renews it; when the
/// required setup comes with it, the session waits for the codes like a new
/// one, and a later sign-in with the app makes it full again.
#[tokio::test]
async fn a_renewed_session_waits_for_new_codes_too() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let session = env.session_for("max@example.com").await;
    db::call(&env.state.db, |c| policy::store(c, MfaRequired::All))
        .await
        .unwrap();
    let cookies = |step: &str| -> Vec<(&'static str, String)> {
        vec![
            (session::COOKIE, session.clone()),
            (challenge::COOKIE, step.to_owned()),
        ]
    };
    let login = env
        .request(
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "max@example.com", "password": PASSWORD })),
            &[(session::COOKIE, session.as_str())],
        )
        .await;
    let step = login.cookie(challenge::COOKIE).unwrap();
    let jar = cookies(&step);
    let jar: Vec<(&str, &str)> = jar.iter().map(|(n, v)| (*n, v.as_str())).collect();
    let key = env
        .request(Method::POST, "/auth/totp/setup", None, &jar)
        .await;
    let device = key.json()["id"].as_str().unwrap().to_owned();
    let secret = totp_rs::Secret::try_from_base32(key.json()["secret"].as_str().unwrap())
        .unwrap()
        .to_vec();
    let reply = env
        .request(
            Method::POST,
            "/auth/totp/setup/verify",
            Some(json!({ "id": device, "code": code(&secret, 0) })),
            &jar,
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert!(
        reply.cookie(session::COOKIE).is_none(),
        "the session renewed"
    );
    let me = env.as_user(&session, Method::GET, "/session", None).await;
    assert_eq!(me.error(), "codes_unconfirmed");

    // Signing in with the app instead: a full session again.
    let login = env
        .request(
            Method::POST,
            "/auth/login",
            Some(json!({ "login": "max@example.com", "password": PASSWORD })),
            &[(session::COOKIE, session.as_str())],
        )
        .await;
    assert_eq!(login.json()["status"], "totp_required", "{}", login.body);
    let step = login.cookie(challenge::COOKIE).unwrap();
    let jar = cookies(&step);
    let jar: Vec<(&str, &str)> = jar.iter().map(|(n, v)| (*n, v.as_str())).collect();
    let reply = env
        .request(
            Method::POST,
            "/auth/totp",
            Some(json!({ "code": code(&secret, 1), "code_app": device })),
            &jar,
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let me = env.as_user(&session, Method::GET, "/session", None).await;
    assert_eq!(me.status, StatusCode::OK, "{}", me.body);
}

/// A completed setup step whose answer is kept: the step's cookie, the
/// verify body, the session's cookie, the app's id and its secret.
async fn kept_setup(env: &Env) -> (String, Option<serde_json::Value>, String, String, Vec<u8>) {
    env.add_user("max@example.com", Role::User).await;
    db::call(&env.state.db, |c| policy::store(c, MfaRequired::All))
        .await
        .unwrap();
    let step = env
        .login("max@example.com", PASSWORD)
        .await
        .cookie(challenge::COOKIE)
        .unwrap();
    let cookies = [(challenge::COOKIE, step.as_str())];
    let key = env
        .request(Method::POST, "/auth/totp/setup", None, &cookies)
        .await;
    let device = key.json()["id"].as_str().unwrap().to_owned();
    let secret = totp_rs::Secret::try_from_base32(key.json()["secret"].as_str().unwrap())
        .unwrap()
        .to_vec();
    let body = Some(json!({ "id": device, "code": code(&secret, 0) }));
    let reply = env
        .request(
            Method::POST,
            "/auth/totp/setup/verify",
            body.clone(),
            &cookies,
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let session = reply.cookie(session::COOKIE).unwrap();
    (step, body, session, device, secret)
}

/// Removing the app (here an administrator's reset) drops the kept answer
/// with the user's steps.
#[tokio::test]
async fn a_removed_app_ends_the_kept_setup_answer() {
    let env = env().await;
    env.add_user("anna@example.com", Role::Admin).await;
    let admin = env.session_for("anna@example.com").await;
    let (step, body, _, _, _) = kept_setup(&env).await;
    let max = env
        .sql(|c| {
            c.query_row(
                "SELECT id FROM users WHERE email = 'max@example.com'",
                [],
                |r| r.get::<_, String>(0),
            )
        })
        .await;
    let reply = env
        .as_user(
            &admin,
            Method::POST,
            &format!("/users/{max}/reset-mfa"),
            None,
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let cookies = [(challenge::COOKIE, step.as_str())];
    let reply = env
        .request(Method::POST, "/auth/totp/setup/verify", body, &cookies)
        .await;
    assert_eq!(reply.error(), "login_expired", "{}", reply.body);
}

/// A session that ended (signed out, revoked) is not handed out again.
#[tokio::test]
async fn an_ended_session_ends_the_kept_setup_answer() {
    let env = env().await;
    let (step, body, session, _, _) = kept_setup(&env).await;
    let reply = env
        .as_user(&session, Method::POST, "/auth/logout", None)
        .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    let cookies = [(challenge::COOKIE, step.as_str())];
    let reply = env
        .request(Method::POST, "/auth/totp/setup/verify", body, &cookies)
        .await;
    assert_eq!(reply.error(), "login_expired", "{}", reply.body);
}
