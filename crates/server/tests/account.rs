//! The own account via the API: profile, password, authenticator apps and
//! recovery codes, signed-in devices, settings and deleting the account.
//! Taken over from Roedy Mail (`crates/server/tests/account.rs`,
//! `sessions.rs`, `settings.rs`), trimmed to the hub.

mod common;

use axum::http::{Method, StatusCode};
use common::{CLIENT, PASSWORD, code, env, wrong_code};
use roedy_hub_server::{
    auth::{extract::ACCOUNT, session},
    db::repo::users::Role,
};
use serde_json::{Value, json};

#[tokio::test]
async fn me_shows_the_account() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::Admin).await;
    let token = env.session_for("max@example.com").await;
    let reply = env.as_user(&token, Method::GET, "/auth/me", None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let me = reply.json();
    assert_eq!(me["id"], id);
    assert_eq!(me["role"], "admin");
    assert_eq!(me["mfa_enabled"], false);
    assert_eq!(me["recovery_unused"], Value::Null);
    assert_eq!(me["sole_admin"], true);
    assert!(me["password_changed_at"].as_str().unwrap().ends_with('Z'));
    assert_eq!(
        env.request(Method::GET, "/auth/me", None, &[]).await.status,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn profile_changes_the_name() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let patch = |body: Value| env.as_user(&token, Method::PATCH, "/auth/me", Some(body));

    let reply = patch(json!({ "display_name": " Max Miller " })).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["user"]["display_name"], "Max Miller");
    assert!(reply.json()["user"].get("username").is_none());
    let me = env.as_user(&token, Method::GET, "/session", None).await;
    assert_eq!(me.json()["user"]["name"], "Max Miller");

    let reply = patch(json!({ "display_name": "Max 2" })).await;
    assert_eq!(
        reply.json()["fields"],
        json!({ "display_name": { "code": "invalid" } })
    );
    // There is no username.
    let reply = patch(json!({ "username": "maxi" })).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    // A new email address waits for the password (second step, `email.rs`).
    let reply = patch(json!({ "email": "new@example.com" })).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.json()["status"], "reauth_required");
    let me = env.as_user(&token, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["email"], "max@example.com");
    assert_eq!(me.json()["email_change"], Value::Null);
    // Nothing changed: no audit entry.
    let reply = patch(json!({ "display_name": "Max Miller" })).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(
        env.audit_actions().await,
        ["auth.login", "auth.profile_change"]
    );
}

/// All tabs of a browser share the session's cookie: a page still shows Anna
/// when another tab has signed in Max, and then its requests come in his
/// session.
#[tokio::test]
async fn a_request_counts_only_for_the_account_its_page_shows() {
    let env = env().await;
    let anna = env.add_user("anna@example.com", Role::User).await;
    let max = env.add_user("max@example.com", Role::User).await;
    let session = env.session_for("max@example.com").await;
    let cookie = [(session::COOKIE, session.as_str())];
    let account = ACCOUNT.as_str();

    let named: [(&[(&str, &str)], bool); 6] = [
        // A form, an image, a script.
        (&[], true),
        (&[(account, &max)], true),
        (&[(account, &anna)], false),
        (&[(account, "")], false),
        (&[(account, &max), (account, &max)], false),
        (&[(account, &max), (account, &anna)], false),
    ];
    for (headers, his) in named {
        for (method, path, body) in [
            (Method::GET, "/auth/me", None),
            (
                Method::PATCH,
                "/auth/me",
                Some(json!({ "display_name": "Max Miller" })),
            ),
            // Not for every signed-in user, or not there at all.
            (Method::GET, "/users", None),
            (Method::GET, "/no/such/path", None),
        ] {
            let what = format!("{method} {path} {headers:?}");
            let reply = env.send(CLIENT, method, path, body, &cookie, headers).await;
            assert_eq!(reply.status != StatusCode::CONFLICT, his, "{what}");
            assert_eq!(reply.header("cache-control"), Some("no-store"), "{what}");
            assert_eq!(
                reply.header("cross-origin-resource-policy"),
                Some("same-origin"),
                "{what}"
            );
            if !his {
                assert_eq!(
                    reply.json(),
                    json!({ "error": "account_mismatch" }),
                    "{what}"
                );
            } else if path == "/auth/me" {
                assert_eq!(reply.status, StatusCode::OK, "{what}: {}", reply.body);
            }
        }
    }

    // Who is signed in the page can always ask.
    let reply = env
        .as_page_of(&anna, &session, Method::GET, "/session", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["user"]["id"], json!(max));
    // Without a session it hears that, as ever, and gets what needs none.
    for (path, status) in [
        ("/auth/me", StatusCode::UNAUTHORIZED),
        ("/session", StatusCode::UNAUTHORIZED),
        ("/notices", StatusCode::OK),
    ] {
        let headers = [(account, anna.as_str())];
        let reply = env
            .send(CLIENT, Method::GET, path, None, &[], &headers)
            .await;
        assert_eq!(reply.status, status, "{path}: {}", reply.body);
    }
    // It is the account that counts, not the session: Anna, signed in again,
    // goes on with the page that was still open.
    let again = env.session_for("anna@example.com").await;
    let reply = env
        .as_page_of(&anna, &again, Method::GET, "/auth/me", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);

    // A sign-in that waits for its recovery codes to be confirmed is no less
    // somebody else's: "Sign out" on Anna's page does not end it.
    let pending = |value: Option<&'static str>| {
        let max = max.clone();
        env.sql(move |c| {
            c.execute(
                "UPDATE sessions SET codes_pending = ?2 WHERE user_id = ?1",
                (&max, value),
            )
        })
    };
    pending(Some("app")).await;
    let sign_out = |account| env.as_page_of(account, &session, Method::POST, "/auth/logout", None);
    let reply = sign_out(&anna).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(reply.error(), "account_mismatch");
    pending(None).await;
    let reply = env.as_user(&session, Method::GET, "/session", None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(sign_out(&max).await.status, StatusCode::NO_CONTENT);
}

/// Nothing on Anna's page changes anything for Max, who has signed in since:
/// neither what is his own nor what he may do as an administrator.
#[tokio::test]
async fn a_page_changes_nothing_of_an_account_it_does_not_show() {
    let env = env().await;
    let anna = env.add_user("anna@example.com", Role::Admin).await;
    env.add_user("max@example.com", Role::Admin).await;
    let other = env.session_for("max@example.com").await;
    let session = env.session_for("max@example.com").await;
    let state = async |session: &str| {
        let me = env.as_user(session, Method::GET, "/auth/me", None).await;
        let settings = env.as_user(session, Method::GET, "/settings", None).await;
        let export = env
            .as_user(session, Method::GET, "/auth/me/export", None)
            .await;
        (me.json(), settings.json(), export.json())
    };
    let (before, log) = (state(&session).await, env.audit_actions().await);

    let user = format!("/users/{anna}");
    for (method, path, body, must_name) in [
        // What the body says does not matter.
        (
            Method::PUT,
            "/settings",
            Some(json!({ "version": 0, "settings": { "mode": "dark" } })),
            false,
        ),
        (
            Method::PUT,
            "/settings",
            Some(json!({ "version": 7, "settings": { "font": "large" } })),
            false,
        ),
        (
            Method::PATCH,
            "/auth/me",
            Some(json!({ "display_name": "Anna Example" })),
            false,
        ),
        (
            Method::PUT,
            "/auth/me/avatar",
            Some(json!({ "image": "data:," })),
            true,
        ),
        (Method::DELETE, "/auth/me/avatar", None, true),
        (
            Method::PUT,
            "/auth/me/avatar/color",
            Some(json!({ "color": "sky" })),
            true,
        ),
        (Method::POST, "/auth/me/export", None, true),
        (Method::DELETE, "/auth/me/export", None, true),
        (
            Method::DELETE,
            "/auth/me",
            Some(json!({ "confirm": "delete" })),
            true,
        ),
        (Method::POST, "/auth/logout", None, false),
        (Method::POST, "/auth/sessions/revoke-others", None, false),
        (Method::POST, "/auth/me/email/resend", None, false),
        (Method::DELETE, user.as_str(), None, false),
    ] {
        let what = format!("{method} {path}");
        let reply = env
            .as_page_of(&anna, &session, method.clone(), path, body.clone())
            .await;
        assert_eq!(
            (reply.status, reply.error().as_str()),
            (StatusCode::CONFLICT, "account_mismatch"),
            "{what}"
        );
        if must_name {
            // Nor may a page leave open which account it shows.
            let reply = env.as_user(&session, method, path, body).await;
            assert_eq!(
                (reply.status, reply.error().as_str()),
                (StatusCode::PRECONDITION_REQUIRED, "account_required"),
                "{what}"
            );
        }
    }
    assert_eq!(state(&session).await, before);
    assert_eq!(state(&other).await, before, "still signed in there");
    assert_eq!(env.count("users").await, 2);
    assert_eq!(env.audit_actions().await, log);
}

#[tokio::test]
async fn changing_the_password_ends_the_other_sessions() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let other = env.session_for("max@example.com").await;
    let change = |current: &str, new: &str| {
        env.as_user(
            &token,
            Method::PUT,
            "/auth/password",
            Some(json!({ "current_password": current, "new_password": new })),
        )
    };

    let reply = change(PASSWORD, "short").await;
    assert_eq!(reply.json()["fields"]["new_password"]["code"], "policy");
    let reply = change("Summer2026?", "Winter2026!").await;
    assert_eq!(reply.error(), "invalid_password");
    let reply = change(PASSWORD, "Winter2026!").await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["sessions_ended"], 1);

    assert_eq!(
        env.as_user(&other, Method::GET, "/session", None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        env.as_user(&token, Method::GET, "/session", None)
            .await
            .status,
        StatusCode::OK
    );
    assert_eq!(
        env.login("max@example.com", PASSWORD).await.error(),
        "invalid_credentials"
    );
    assert_eq!(
        env.login("max@example.com", "Winter2026!").await.status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn changing_the_password_needs_the_code_with_an_app() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let secret = env.add_device(&id, "Phone").await;
    let token = env
        .login_with_code("max@example.com", &code(&secret, 0))
        .await
        .cookie(session::COOKIE)
        .unwrap();
    let change = |code: Option<String>| {
        env.as_user(
            &token,
            Method::PUT,
            "/auth/password",
            Some(json!({
                "current_password": PASSWORD, "new_password": "Winter2026!", "code": code,
            })),
        )
    };
    assert_eq!(
        change(None).await.json()["fields"],
        json!({ "code": { "code": "required" } })
    );
    assert_eq!(
        change(Some(wrong_code(&secret))).await.error(),
        "invalid_code"
    );
    let reply = change(Some(code(&secret, 1))).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
}

#[tokio::test]
async fn wrong_passwords_in_the_session_lock_after_five() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    for _ in 0..5 {
        let reply = env
            .as_user(
                &token,
                Method::PUT,
                "/auth/password",
                Some(json!({ "current_password": "Summer2026?", "new_password": "Winter2026!" })),
            )
            .await;
        assert_eq!(reply.error(), "invalid_password");
    }
    let reply = env
        .as_user(
            &token,
            Method::PUT,
            "/auth/password",
            Some(json!({ "current_password": PASSWORD, "new_password": "Winter2026!" })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn adding_and_removing_authenticator_apps() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;

    let enroll = env
        .as_user(&token, Method::POST, "/auth/totp/devices/enroll", None)
        .await;
    assert_eq!(enroll.status, StatusCode::OK, "{}", enroll.body);
    let id = enroll.json()["id"].as_str().unwrap().to_owned();
    assert!(
        enroll.json()["uri"]
            .as_str()
            .unwrap()
            .starts_with("otpauth://totp/Roedy%20Hub:max%40example.com?")
    );
    let secret = totp_rs::Secret::try_from_base32(enroll.json()["secret"].as_str().unwrap())
        .unwrap()
        .to_vec();
    let confirm = |code: String| {
        env.as_user(
            &token,
            Method::POST,
            "/auth/totp/devices/confirm",
            Some(json!({ "id": id, "name": " Phone ", "password": PASSWORD, "code": code })),
        )
    };
    assert_eq!(confirm(wrong_code(&secret)).await.error(), "invalid_code");
    let first = code(&secret, 0);
    let reply = confirm(first.clone()).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let body = reply.json();
    assert_eq!(body["devices"][0]["name"], "Phone");
    assert_eq!(body["recovery"]["unused"], 10);
    assert_eq!(body["recovery_codes"].as_array().unwrap().len(), 10);
    let device = body["devices"][0]["id"].as_str().unwrap().to_owned();
    let me = env.as_user(&token, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["mfa_enabled"], true);
    assert_eq!(me.json()["recovery_unused"], 10);
    // Used codes no longer count (the sidebar warns when few are left).
    env.sql(|c| {
        c.execute(
            "UPDATE recovery_codes SET used_at = '2026-01-01T00:00:00.000Z' \
             WHERE id IN (SELECT id FROM recovery_codes LIMIT 8)",
            [],
        )
    })
    .await;
    let me = env.as_user(&token, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["recovery_unused"], 2);

    // A second app: no new recovery codes; the default name is numbered.
    let enroll = env
        .as_user(&token, Method::POST, "/auth/totp/devices/enroll", None)
        .await;
    let second_id = enroll.json()["id"].as_str().unwrap().to_owned();
    let second = totp_rs::Secret::try_from_base32(enroll.json()["secret"].as_str().unwrap())
        .unwrap()
        .to_vec();
    let reply = env
        .as_user(
            &token,
            Method::POST,
            "/auth/totp/devices/confirm",
            Some(json!({ "id": second_id, "password": PASSWORD, "code": code(&second, 0) })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["recovery_codes"], Value::Null);
    assert_eq!(reply.json()["devices"][1]["name"], "Authenticator app 2");

    // New codes need password and a code of one of the apps.
    let reply = env
        .as_user(
            &token,
            Method::POST,
            "/auth/recovery-codes",
            Some(json!({ "password": PASSWORD, "code": code(&second, 1) })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["recovery_codes"].as_array().unwrap().len(), 10);

    // Removing both: the last one takes the recovery codes along.
    let remove = async |device: &str, code: String| {
        env.as_user(
            &token,
            Method::DELETE,
            &format!("/auth/totp/devices/{device}"),
            Some(json!({ "password": PASSWORD, "code": code })),
        )
        .await
    };
    let reply = remove(&device, code(&secret, 1)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["devices"].as_array().unwrap().len(), 1);
    assert_eq!(
        remove(&device, code(&second, 1)).await.status,
        StatusCode::NOT_FOUND
    );
    // The second app's code of step +1 is used up; take a fresh device code.
    let reply = remove(&second_id, wrong_code(&second)).await;
    assert_eq!(reply.error(), "invalid_code");
    env.sql(|c| c.execute("UPDATE totp_devices SET last_step = NULL", []))
        .await;
    let reply = remove(&second_id, code(&second, 0)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json(), json!({ "devices": [], "recovery": null }));
    let me = env.as_user(&token, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["recovery_unused"], Value::Null);
    let reply = env
        .as_user(
            &token,
            Method::POST,
            "/auth/recovery-codes",
            Some(json!({ "password": PASSWORD, "code": "123456" })),
        )
        .await;
    assert_eq!(reply.error(), "mfa_disabled");
    assert_eq!(
        env.audit_actions().await,
        [
            "auth.login",
            "auth.totp_add",
            "auth.totp_add",
            "auth.recovery_codes",
            "auth.totp_remove",
            "auth.totp_remove",
        ]
    );
}

#[tokio::test]
async fn signed_in_devices_and_signing_them_out() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let other = env.session_for("max@example.com").await;
    let third = env.session_for("max@example.com").await;

    let reply = env
        .as_user(&token, Method::GET, "/auth/sessions", None)
        .await;
    let sessions = reply.json()["sessions"].as_array().unwrap().clone();
    assert_eq!(sessions.len(), 3);
    assert_eq!(sessions[0]["current"], true, "the own one first");
    assert_eq!(sessions[0]["device"], "Firefox on Linux");
    assert_eq!(sessions[0]["device_type"], "desktop");
    assert_eq!(sessions[0]["ip"], "203.0.x.x");
    let other_id = sessions[1]["id"].as_str().unwrap().to_owned();

    let reply = env
        .as_user(
            &token,
            Method::DELETE,
            &format!("/auth/sessions/{other_id}"),
            None,
        )
        .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
    assert!(!reply.clears(session::COOKIE));
    let reply = env
        .as_user(
            &token,
            Method::DELETE,
            &format!("/auth/sessions/{other_id}"),
            None,
        )
        .await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);

    let reply = env
        .as_user(&token, Method::POST, "/auth/sessions/revoke-others", None)
        .await;
    assert_eq!(reply.json(), json!({ "sessions_ended": 1 }));
    for gone in [&other, &third] {
        assert_eq!(
            env.as_user(gone, Method::GET, "/session", None)
                .await
                .status,
            StatusCode::UNAUTHORIZED
        );
    }

    // The own session signs out like `auth/logout`.
    let own = env.as_user(&token, Method::GET, "/session", None).await;
    let own_id = own.json()["session"]["id"].as_str().unwrap().to_owned();
    let reply = env
        .as_user(
            &token,
            Method::DELETE,
            &format!("/auth/sessions/{own_id}"),
            None,
        )
        .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
    assert!(reply.clears(session::COOKIE));
    assert_eq!(env.count("sessions").await, 0);
}

/// The settings document without a stored row.
fn default_settings() -> Value {
    json!({
        "lang": "en", "mode": null, "font_size": "medium", "density": "normal",
        "animations": true, "region": null, "time_zone_auto": true,
        "time_zone": "Europe/Berlin", "date_format": null, "time_format": null,
        "week_start": null, "number_format": null, "confirm_delete": true, "undo_delay": 5,
        "shortcuts": true, "developer": false, "email_digest": "daily", "quiet_hours": false,
        "quiet_from": "22:00", "quiet_to": "07:00", "quiet_weekend": "night", "bell": true,
        "pause_until": null,
    })
}

#[tokio::test]
async fn settings_with_versions() {
    let env = env().await;
    let id = env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let reply = env.as_user(&token, Method::GET, "/settings", None).await;
    assert_eq!(
        reply.json(),
        json!({ "id": id, "version": 0, "settings": default_settings() })
    );
    let put = |body: Value| env.as_user(&token, Method::PUT, "/settings", Some(body));

    let reply = put(json!({ "version": 0, "settings": { "mode": "dark" } })).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let mut expected = default_settings();
    expected["mode"] = json!("dark");
    assert_eq!(
        reply.json(),
        json!({ "id": id, "version": 1, "settings": expected })
    );
    // Nothing changes: the version stays.
    let reply = put(json!({ "version": 1, "settings": { "mode": "dark" } })).await;
    assert_eq!(reply.json()["version"], 1);

    let reply = put(json!({ "version": 0, "settings": { "lang": "de" } })).await;
    assert_eq!(reply.status, StatusCode::CONFLICT);
    assert_eq!(reply.error(), "version_conflict");
    assert_eq!(reply.json()["version"], 1);
    assert_eq!(reply.json()["settings"]["mode"], "dark");

    // Every app has its own colour: there is no accent to set.
    let reply = put(json!({ "version": 1, "settings": {
        "lang": "fr", "font": "large", "undo_delay": 7, "time_zone": "Europe/Atlantis",
        "accent": "sage",
    } }))
    .await;
    assert_eq!(
        reply.json()["fields"],
        json!({
            "settings.lang": { "code": "invalid" }, "settings.font": { "code": "unknown" },
            "settings.undo_delay": { "code": "invalid" },
            "settings.time_zone": { "code": "invalid" },
            "settings.accent": { "code": "unknown" },
        })
    );
    let reply = env.as_user(&token, Method::GET, "/settings", None).await;
    assert_eq!(reply.json()["settings"]["lang"], "en", "nothing changed");
}

#[tokio::test]
async fn settings_and_the_changes_to_them_say_whose_they_are() {
    let env = env().await;
    let anna = env.add_user("anna@example.com", Role::User).await;
    let max = env.add_user("max@example.com", Role::User).await;
    let maxs = env.session_for("max@example.com").await;
    let body = json!({ "version": 0, "settings": { "lang": "de" } });
    let reply = env
        .as_page_of(&max, &maxs, Method::PUT, "/settings", Some(body))
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let mut expected = default_settings();
    expected["lang"] = json!("de");
    let stored = json!({ "id": max, "version": 1, "settings": expected });
    assert_eq!(reply.json(), stored);
    let reply = env.as_user(&maxs, Method::GET, "/settings", None).await;
    assert_eq!(reply.json(), stored);

    // An access token has only the one account, and may name it.
    let created = env
        .as_user(
            &maxs,
            Method::POST,
            "/auth/tokens",
            Some(json!({ "name": "Script", "password": PASSWORD })),
        )
        .await;
    let bearer = format!("Bearer {}", created.json()["token"].as_str().unwrap());
    let with_token = async |method: Method, body: Option<Value>, account: Option<&String>| {
        let mut headers = vec![("authorization", bearer.as_str())];
        headers.extend(account.map(|id| (ACCOUNT.as_str(), id.as_str())));
        env.send(CLIENT, method, "/settings", body, &[], &headers)
            .await
    };
    for (version, account, mode, status) in [
        (1, None, "dark", StatusCode::OK),
        (2, Some(&max), "light", StatusCode::OK),
        (3, Some(&anna), "dark", StatusCode::CONFLICT),
    ] {
        let body = json!({ "version": version, "settings": { "mode": mode } });
        let reply = with_token(Method::PUT, Some(body), account).await;
        assert_eq!(reply.status, status, "{account:?}: {}", reply.body);
    }
    let now = with_token(Method::GET, None, None).await.json();
    assert_eq!((&now["id"], &now["version"]), (&json!(max), &json!(3)));
    assert_eq!(now["settings"]["mode"], "light");
}

#[tokio::test]
async fn shared_settings_with_region_and_formats() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let put = |version: i64, settings: Value| {
        env.as_user(
            &token,
            Method::PUT,
            "/settings",
            Some(json!({ "version": version, "settings": settings })),
        )
    };
    let reply = put(
        0,
        json!({
            "font_size": "large", "density": "comfortable", "animations": false,
            "region": "CH", "time_zone_auto": false, "time_zone": "europe/zurich",
            "time_format": "12h", "confirm_delete": false, "undo_delay": 3,
            "shortcuts": false, "developer": true,
        }),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let settings = &reply.json()["settings"];
    assert_eq!(settings["time_zone"], "Europe/Zurich");
    assert_eq!(settings["time_format"], "12h");
    assert_eq!(settings["date_format"], Value::Null);

    // `prefs` in `GET session`: the formats resolved by the region.
    let prefs = env
        .as_user(&token, Method::GET, "/session", None)
        .await
        .json()["prefs"]
        .clone();
    assert_eq!(
        prefs,
        json!({
            "theme": "system", "font_size": "large", "density": "comfortable",
            "animations": false, "language": "en", "region": "CH",
            "time_zone": "Europe/Zurich", "time_zone_auto": false, "date_format": "de",
            "time_format": "12h", "week_start": "monday", "number_format": "1\u{2019}234.56",
            "confirm_delete": false, "undo_delay": 3, "shortcuts": false, "developer": true,
        })
    );

    // Another region sets the own formats back to automatic.
    let reply = put(1, json!({ "region": "FR" })).await;
    assert_eq!(reply.json()["settings"]["time_format"], Value::Null);
    let prefs = env
        .as_user(&token, Method::GET, "/session", None)
        .await
        .json()["prefs"]
        .clone();
    assert_eq!(
        (
            &prefs["date_format"],
            &prefs["time_format"],
            &prefs["number_format"]
        ),
        (&json!("dmy"), &json!("24h"), &json!("1\u{a0}234,56"))
    );
}

#[tokio::test]
async fn the_week_may_start_on_saturday() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    let put = |settings: Value| {
        env.as_user(
            &token,
            Method::PUT,
            "/settings",
            Some(json!({ "version": 0, "settings": settings })),
        )
    };
    // No other day: the version stays 0.
    for day in [json!("friday"), json!("Saturday"), json!(6)] {
        let reply = put(json!({ "week_start": day })).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{day}");
        assert_eq!(
            reply.json()["fields"],
            json!({ "settings.week_start": { "code": "invalid" } })
        );
    }

    let reply = put(json!({ "region": "US", "week_start": "saturday" })).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let reply = env.as_user(&token, Method::GET, "/settings", None).await;
    assert_eq!(reply.json()["settings"]["week_start"], "saturday");
    // The apps get it in `prefs`, instead of the region's Sunday.
    let session = env
        .as_user(&token, Method::GET, "/session", None)
        .await
        .json();
    assert_eq!(session["prefs"]["week_start"], "saturday");
}

#[tokio::test]
async fn directory_of_active_users() {
    let env = env().await;
    env.add_user("max@example.com", Role::User).await;
    let anna = env.add_user("anna@example.com", Role::Admin).await;
    let eva = env.add_user("eva@example.com", Role::User).await;
    let token = env.session_for("max@example.com").await;
    env.sql(move |c| {
        c.execute(
            "UPDATE users SET display_name = 'Anna Admin' WHERE id = ?1",
            [&anna],
        )?;
        c.execute("UPDATE users SET status = 'locked' WHERE id = ?1", [&eva])
    })
    .await;
    let reply = env.as_user(&token, Method::GET, "/directory", None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let users = reply.json()["users"].clone();
    let names: Vec<&str> = users
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u["name"].as_str().unwrap())
        .collect();
    // Sorted by name, without the locked user.
    assert_eq!(names, ["Anna Admin", "Max Example"]);
    assert_eq!(
        users[0].as_object().unwrap().keys().collect::<Vec<_>>(),
        ["email", "id", "name"]
    );
    assert_eq!(users[0]["email"], "anna@example.com");

    // Unknown app.
    let reply = env
        .as_user(&token, Method::GET, "/directory?app=nothing", None)
        .await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    // Signed out.
    let reply = env
        .send(common::CLIENT, Method::GET, "/directory", None, &[], &[])
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn deleting_the_account() {
    let env = env().await;
    env.add_user("anna@example.com", Role::Admin).await;
    env.add_user("max@example.com", Role::User).await;
    let anna = env.session_for("anna@example.com").await;
    let max = env.session_for("max@example.com").await;
    let anna_id: String = env
        .sql(|c| {
            c.query_row(
                "SELECT id FROM users WHERE email = 'anna@example.com'",
                [],
                |r| r.get(0),
            )
        })
        .await;
    let max_id: String = env
        .sql(|c| {
            c.query_row(
                "SELECT id FROM users WHERE email = 'max@example.com'",
                [],
                |r| r.get(0),
            )
        })
        .await;
    let delete = async |token: &str, word: &str, id: &str| {
        env.as_page_of(
            id,
            token,
            Method::DELETE,
            "/auth/me",
            Some(json!({ "confirm": word })),
        )
        .await
    };

    assert_eq!(
        delete(&max, "löschen", &max_id).await.json()["fields"],
        json!({ "confirm": { "code": "invalid" } })
    );
    let reply = delete(&anna, "delete", &anna_id).await;
    assert_eq!(reply.status, StatusCode::CONFLICT);
    assert_eq!(reply.error(), "last_admin");

    let reply = delete(&max, "delete", &max_id).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
    assert!(reply.clears(session::COOKIE));
    assert_eq!(env.count("users").await, 1);
    assert_eq!(
        env.as_user(&max, Method::GET, "/session", None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    let (name, actor): (String, Option<String>) = env
        .sql(|c| {
            c.query_row(
                "SELECT actor_name, actor_id FROM audit_log WHERE action = 'users.delete_self'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
        })
        .await;
    assert_eq!((name.as_str(), actor), ("Max Example", None));
}
