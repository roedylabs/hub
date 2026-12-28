//! The own account via the API: profile, password, authenticator apps and
//! recovery codes, signed-in devices, settings and deleting the account.
//! Taken over from Roedy Mail (`crates/server/tests/account.rs`,
//! `sessions.rs`, `settings.rs`), trimmed to the hub.

mod common;

use axum::http::{Method, StatusCode};
use common::{PASSWORD, code, env, wrong_code};
use roedy_hub_server::{auth::session, db::repo::users::Role};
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

#[tokio::test]
async fn the_name_changes_only_in_the_account_the_change_names() {
    let env = env().await;
    let anna = env.add_user("anna@example.com", Role::User).await;
    let max = env.add_user("max@example.com", Role::User).await;
    let maxs = env.session_for("max@example.com").await;
    let patch = |body| env.as_user(&maxs, Method::PATCH, "/auth/me", Some(body));

    // Anna's tab, after another one has signed in Max: it does not matter whether the name would do.
    for change in [
        json!({ "id": anna, "display_name": "Anna Example" }),
        json!({ "id": anna, "display_name": "Anna 2" }),
        json!({ "id": anna }),
    ] {
        let reply = patch(change).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
        assert_eq!(reply.json(), json!({ "error": "account_mismatch" }));
    }
    let names: i64 = env
        .sql(|c| {
            c.query_row(
                "SELECT COUNT(*) FROM users WHERE display_name = 'Max Example'",
                [],
                |r| r.get(0),
            )
        })
        .await;
    assert_eq!(names, 2, "both as they were");
    assert_eq!(env.audit_actions().await, ["auth.login"]);

    let reply = patch(json!({ "id": max, "display_name": "Max Miller" })).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["user"]["display_name"], "Max Miller");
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
async fn settings_are_changed_only_in_the_account_the_change_names() {
    let env = env().await;
    let anna = env.add_user("anna@example.com", Role::User).await;
    let max = env.add_user("max@example.com", Role::User).await;
    let annas = env.session_for("anna@example.com").await;
    let maxs = env.session_for("max@example.com").await;
    let put = |session, body| env.as_user(session, Method::PUT, "/settings", Some(body));
    let dark = json!({ "mode": "dark" });
    let reply = put(
        &maxs,
        json!({ "id": max, "version": 0, "settings": { "lang": "de" } }),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);

    // Anna's tab, after another one has signed in Max: neither the version nor the values matter, and nothing is said
    // of Max's settings.
    for (version, settings) in [
        (1, dark.clone()),
        (0, dark.clone()),
        (1, json!({ "mode": "pink", "font": "large" })),
        (1, json!({})),
    ] {
        let reply = put(
            &maxs,
            json!({ "id": anna, "version": version, "settings": settings }),
        )
        .await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
        assert_eq!(reply.json(), json!({ "error": "account_mismatch" }));
    }
    for (session, id, version, lang) in [(&annas, &anna, 0, "en"), (&maxs, &max, 1, "de")] {
        let reply = env.as_user(session, Method::GET, "/settings", None).await;
        let mut expected = default_settings();
        expected["lang"] = json!(lang);
        assert_eq!(
            reply.json(),
            json!({ "id": id, "version": version, "settings": expected })
        );
    }
    // Max's change is the only one in the log.
    let changes = async || {
        let actions = env.audit_actions().await;
        actions.iter().filter(|a| *a == "settings.change").count()
    };
    assert_eq!(changes().await, 1);

    // It is the account that counts, not the session: Anna, signed in again, gets what was still waiting.
    let again = env.session_for("anna@example.com").await;
    let reply = put(
        &again,
        json!({ "id": anna, "version": 0, "settings": dark }),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["settings"]["mode"], "dark");
    assert_eq!(changes().await, 2);

    // Without the account it is for whoever asks. An access token has only the one, and may name it.
    let reply = put(
        &maxs,
        json!({ "version": 1, "settings": { "shortcuts": false } }),
    )
    .await;
    assert_eq!(reply.json()["id"], json!(max));
    assert_eq!(reply.json()["version"], 2);
    let created = env
        .as_user(
            &maxs,
            Method::POST,
            "/auth/tokens",
            Some(json!({ "name": "Script", "password": PASSWORD })),
        )
        .await;
    let bearer = format!("Bearer {}", created.json()["token"].as_str().unwrap());
    let with_token = async |method: Method, body: Option<Value>| {
        env.send(
            common::CLIENT,
            method,
            "/settings",
            body,
            &[],
            &[("authorization", &bearer)],
        )
        .await
    };
    assert_eq!(with_token(Method::GET, None).await.json()["id"], json!(max));
    for (id, status) in [
        (None, StatusCode::OK),
        (Some(&max), StatusCode::OK),
        (Some(&anna), StatusCode::CONFLICT),
    ] {
        let version = with_token(Method::GET, None).await.json()["version"].clone();
        let mode = if id.is_some() { "light" } else { "dark" };
        let mut body = json!({ "version": version, "settings": { "mode": mode } });
        if let Some(id) = id {
            body["id"] = json!(id);
        }
        let reply = with_token(Method::PUT, Some(body)).await;
        assert_eq!(reply.status, status, "{id:?}: {}", reply.body);
    }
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
        env.as_user(
            token,
            Method::DELETE,
            "/auth/me",
            Some(json!({ "confirm": word, "id": id })),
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

    // The confirmation named another account (another tab signed in someone else meanwhile): nothing happens.
    let reply = delete(&max, "delete", &anna_id).await;
    assert_eq!(reply.status, StatusCode::CONFLICT);
    assert_eq!(reply.error(), "account_mismatch");
    assert_eq!(env.count("users").await, 2);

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
