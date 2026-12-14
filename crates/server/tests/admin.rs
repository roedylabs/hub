//! Administration via the API: users (role, lock, second factor, removal,
//! bulk actions), invitations (role, "Extend", "Request a new invitation"),
//! the audit log with its texts, organization and branding, the
//! organization's multi-factor requirement (also for invitations), banner,
//! maintenance mode's page and storage, `reset-admin`.
//! Taken over from Roedy Mail's API tests (`crates/server/tests/users.rs`,
//! `audit.rs`, `branding.rs`), trimmed to the hub.

mod common;

use axum::http::{Method, StatusCode};
use common::{Env, PASSWORD, code, env};
use roedy_hub_server::{
    auth::{challenge, session},
    db,
    db::repo::users::Role,
    reset_admin::{self, Secret},
};
use serde_json::{Value, json};

/// An administrator (`anna`) and a user (`max`), both signed in.
struct Team {
    env: Env,
    admin_id: String,
    user_id: String,
    admin: String,
    user: String,
}

async fn team() -> Team {
    let env = env().await;
    let admin_id = env.add_user("anna@example.com", Role::Admin).await;
    let user_id = env.add_user("max@example.com", Role::User).await;
    let admin = env.session_for("anna@example.com").await;
    let user = env.session_for("max@example.com").await;
    Team {
        env,
        admin_id,
        user_id,
        admin,
        user,
    }
}

impl Team {
    async fn admin(&self, method: Method, path: &str, body: Option<Value>) -> common::Reply {
        self.env.as_user(&self.admin, method, path, body).await
    }
}

#[tokio::test]
async fn administration_needs_an_administrator() {
    let t = team().await;
    let user_id = t.user_id.clone();
    let id = |path: &str| path.replace("{id}", &user_id);
    let endpoints: Vec<(Method, String, Option<Value>)> = vec![
        (Method::GET, "/users".into(), None),
        (Method::GET, id("/users/{id}"), None),
        (
            Method::PATCH,
            id("/users/{id}"),
            Some(json!({ "role": "admin" })),
        ),
        (Method::POST, id("/users/{id}/lock"), None),
        (Method::POST, id("/users/{id}/unlock"), None),
        (Method::POST, id("/users/{id}/reset-mfa"), None),
        (Method::POST, id("/users/{id}/password-link"), None),
        (Method::DELETE, id("/users/{id}"), None),
        (
            Method::POST,
            "/users/bulk".into(),
            Some(json!({ "action": "lock", "ids": [user_id] })),
        ),
        (
            Method::PATCH,
            "/invites/x".into(),
            Some(json!({ "role": "admin" })),
        ),
        (Method::POST, "/invites/x/renew".into(), None),
        (Method::GET, "/admin/audit".into(), None),
        (Method::POST, "/admin/audit/export".into(), None),
        (Method::GET, "/admin/audit/retention".into(), None),
        (
            Method::PUT,
            "/admin/audit/retention".into(),
            Some(json!({ "days": 30 })),
        ),
        (Method::GET, "/admin/org".into(), None),
        (
            Method::PUT,
            "/admin/org".into(),
            Some(json!({ "name": "X" })),
        ),
        (Method::GET, "/admin/security".into(), None),
        (
            Method::PUT,
            "/admin/security".into(),
            Some(json!({ "mfa_required": "all" })),
        ),
        (Method::GET, "/admin/branding".into(), None),
        (
            Method::PUT,
            "/admin/branding".into(),
            Some(json!({ "color": "sage" })),
        ),
        (Method::GET, "/admin/banner".into(), None),
        (
            Method::PUT,
            "/admin/banner".into(),
            Some(json!({ "on": false })),
        ),
        (Method::GET, "/admin/maintenance".into(), None),
        (
            Method::PUT,
            "/admin/maintenance".into(),
            Some(json!({ "on": false })),
        ),
        (Method::GET, "/admin/storage".into(), None),
        (Method::POST, "/admin/storage/compact".into(), None),
    ];
    for (method, path, body) in endpoints {
        let signed_out = t
            .env
            .request(method.clone(), &path, body.clone(), &[])
            .await;
        assert_eq!(
            signed_out.status,
            StatusCode::UNAUTHORIZED,
            "{method} {path}"
        );
        let user = t
            .env
            .as_user(&t.user, method.clone(), &path, body.clone())
            .await;
        assert_eq!(user.status, StatusCode::FORBIDDEN, "{method} {path}");
        assert_eq!(user.error(), "forbidden", "{method} {path}");
        // Modifying requests need `X-Requested-With`, also from an administrator.
        if method != Method::GET {
            let foreign = t
                .env
                .without_csrf(
                    method.clone(),
                    &path,
                    body.unwrap_or(json!({})),
                    &[(session::COOKIE, &t.admin)],
                )
                .await;
            assert_eq!(foreign.error(), "csrf", "{method} {path}");
        }
    }
    assert!(
        t.env
            .audit_actions()
            .await
            .iter()
            .all(|a| a == "auth.login"),
        "nothing changed"
    );
}

#[tokio::test]
async fn list_and_details_show_users_and_invitations() {
    let t = team().await;
    t.env.add_device(&t.user_id, "Phone").await;
    let reply = t
        .admin(
            Method::POST,
            "/invites",
            Some(json!({ "emails": ["jonas@example.com"], "role": "user" })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let reply = t
        .env
        .as_user(
            &t.user,
            Method::PUT,
            "/auth/me/avatar/color",
            Some(json!({ "color": "sage", "id": t.user_id })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);

    let list = t.admin(Method::GET, "/users", None).await.json();
    // Users carry `mfa` as a boolean; invitations have none.
    let rows: Vec<(&str, &str, Option<bool>)> = list["users"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            let mfa = row
                .get("mfa")
                .map(|mfa| mfa.as_bool().expect("mfa is a boolean"));
            (
                row["email"].as_str().unwrap(),
                row["status"].as_str().unwrap(),
                mfa,
            )
        })
        .collect();
    assert_eq!(
        rows,
        [
            ("anna@example.com", "active", Some(false)),
            ("max@example.com", "active", Some(true)),
            ("jonas@example.com", "invited", None),
        ]
    );
    assert!(list["users"][2]["requested_at"].is_null());
    // The colour of the initials as picked; none picked is apricot in the
    // web app, as everywhere. Invitations have no avatar yet.
    assert_eq!(list["users"][0]["avatar"], json!({ "color": null }));
    assert_eq!(list["users"][1]["avatar"], json!({ "color": "sage" }));
    assert!(list["users"][2].get("avatar").is_none(), "{list}");

    let reply = t
        .admin(Method::GET, &format!("/users/{}", t.user_id), None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let user = &reply.json()["user"];
    assert_eq!(user["email"], "max@example.com");
    assert_eq!(user["avatar"], json!({ "color": "sage" }));
    assert_eq!(user["sessions"].as_array().unwrap().len(), 1);
    assert!(user["sessions"][0].get("ip").is_none(), "no IP addresses");
    assert!(user["recovery_codes"].is_null());
    assert_eq!(
        t.admin(Method::GET, "/users/missing", None).await.status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn the_own_account_is_not_changed_here() {
    let t = team().await;
    let own = format!("/users/{}", t.admin_id);
    for (method, path, body) in [
        (Method::PATCH, own.clone(), Some(json!({ "role": "user" }))),
        (Method::POST, format!("{own}/lock"), None),
        (Method::POST, format!("{own}/reset-mfa"), None),
        (Method::POST, format!("{own}/password-link"), None),
        (Method::DELETE, own.clone(), None),
    ] {
        let reply = t.admin(method.clone(), &path, body).await;
        assert_eq!(
            (reply.status, reply.error().as_str()),
            (StatusCode::UNPROCESSABLE_ENTITY, "own_account"),
            "{method} {path}"
        );
    }
    // In bulk actions the own account is skipped.
    let reply = t
        .admin(
            Method::POST,
            "/users/bulk",
            Some(json!({ "action": "lock", "ids": [t.admin_id] })),
        )
        .await;
    assert_eq!(reply.json(), json!({ "changed": [] }));
    let me = t.admin(Method::GET, "/session", None).await;
    assert_eq!(me.status, StatusCode::OK);
}

#[tokio::test]
async fn locking_ends_sessions_and_pending_sign_ins() {
    let t = team().await;
    let secret = t.env.add_device(&t.user_id, "Phone").await;
    // A sign-in waiting for the code.
    let first = t.env.login("max@example.com", PASSWORD).await;
    let challenge = first.cookie(challenge::COOKIE).unwrap();

    let reply = t
        .admin(Method::POST, &format!("/users/{}/lock", t.user_id), None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["user"]["status"], "locked");
    let session = t.env.as_user(&t.user, Method::GET, "/session", None).await;
    assert_eq!(session.status, StatusCode::UNAUTHORIZED);
    let again = t.env.login("max@example.com", PASSWORD).await;
    assert_ne!(again.status, StatusCode::OK);

    // Locking twice changes nothing; unlocking lets the user in again – but
    // not with the sign-in step from before the lock.
    t.admin(Method::POST, &format!("/users/{}/lock", t.user_id), None)
        .await;
    let reply = t
        .admin(Method::POST, &format!("/users/{}/unlock", t.user_id), None)
        .await;
    assert_eq!(reply.json()["user"]["status"], "active");
    let device = t.env.device_id(&t.user_id, "Phone").await;
    let totp = async |challenge: &str| {
        t.env
            .request(
                Method::POST,
                "/auth/totp",
                Some(json!({ "code": code(&secret, 0), "code_app": device })),
                &[(challenge::COOKIE, challenge)],
            )
            .await
    };
    let old_step = totp(&challenge).await;
    assert_eq!(
        (old_step.status, old_step.error().as_str()),
        (StatusCode::UNPROCESSABLE_ENTITY, "login_expired"),
        "{}",
        old_step.body
    );
    assert!(old_step.cookie(session::COOKIE).is_none());
    let reply = t.env.login("max@example.com", PASSWORD).await;
    assert_eq!(reply.json()["status"], "totp_required", "{}", reply.body);
    let fresh = reply.cookie(challenge::COOKIE).unwrap();
    let signed_in = totp(&fresh).await;
    assert_eq!(signed_in.status, StatusCode::OK, "{}", signed_in.body);
    assert!(signed_in.cookie(session::COOKIE).is_some());

    let entries = audit_rows(&t.env, "users.%").await;
    assert_eq!(
        entries,
        [
            (
                "users.lock".into(),
                r#"{"email":"max@example.com","name":"Max Example","sessions_ended":1,"tokens_ended":0}"#
                    .into()
            ),
            (
                "users.unlock".into(),
                r#"{"email":"max@example.com","name":"Max Example"}"#.into()
            ),
        ]
    );
}

/// `(action, details)` of the audit entries matching `pattern`.
async fn audit_rows(env: &Env, pattern: &'static str) -> Vec<(String, String)> {
    env.sql(move |conn| {
        conn.prepare(
            "SELECT action, coalesce(details, '') FROM audit_log WHERE action LIKE ?1 ORDER BY id",
        )?
        .query_map([pattern], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect()
    })
    .await
}

#[tokio::test]
async fn roles_change_and_a_demoted_admin_can_no_longer_act() {
    let t = team().await;
    let reply = t
        .admin(
            Method::PATCH,
            &format!("/users/{}", t.user_id),
            Some(json!({ "role": "admin" })),
        )
        .await;
    assert_eq!(reply.json()["user"]["role"], "admin", "{}", reply.body);
    // The new administrator takes the role of the first one …
    let reply = t
        .env
        .as_user(
            &t.user,
            Method::PATCH,
            &format!("/users/{}", t.admin_id),
            Some(json!({ "role": "user" })),
        )
        .await;
    assert_eq!(reply.json()["user"]["role"], "user", "{}", reply.body);
    // … who cannot act any more, although the session still says admin.
    let reply = t
        .admin(Method::POST, &format!("/users/{}/lock", t.user_id), None)
        .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
    let rows = audit_rows(&t.env, "users.role").await;
    assert_eq!(rows.len(), 2);
    assert!(rows[1].1.contains(r#""previous":"admin""#), "{}", rows[1].1);
    let reply = t
        .admin(
            Method::PATCH,
            &format!("/users/{}", t.user_id),
            Some(json!({ "role": "owner" })),
        )
        .await;
    assert_eq!(
        reply.status,
        StatusCode::FORBIDDEN,
        "checked before the body"
    );
}

#[tokio::test]
async fn a_locked_admin_session_can_no_longer_act() {
    let t = team().await;
    let eva_id = t.env.add_user("eva@example.com", Role::Admin).await;
    let eva = t.env.session_for("eva@example.com").await;
    t.admin(Method::POST, &format!("/users/{eva_id}/lock"), None)
        .await;
    let reply = t
        .env
        .as_user(
            &eva,
            Method::POST,
            &format!("/users/{}/lock", t.admin_id),
            None,
        )
        .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    let me = t.admin(Method::GET, "/session", None).await;
    assert_eq!(me.status, StatusCode::OK, "anna stays");
}

#[tokio::test]
async fn reset_mfa_removes_apps_codes_and_passkeys() {
    let t = team().await;
    let path = format!("/users/{}/reset-mfa", t.user_id);
    let reply = t.admin(Method::POST, &path, None).await;
    assert_eq!(
        (reply.status, reply.error().as_str()),
        (StatusCode::CONFLICT, "mfa_disabled")
    );
    t.env.add_device(&t.user_id, "Phone").await;
    t.env.add_device(&t.user_id, "Tablet").await;
    let user_id = t.user_id.clone();
    t.env
        .sql(move |conn| {
            conn.execute(
                "INSERT INTO recovery_codes (user_id, code_hash) VALUES (?1, zeroblob(32))",
                [&user_id],
            )?;
            conn.execute(
                "INSERT INTO passkeys (id, user_id, credential_id, public_key, alg, aaguid, \
                                       backup_eligible, name) \
                 VALUES ('p1', ?1, x'01', x'02', -7, zeroblob(16), 1, 'Phone')",
                [&user_id],
            )
        })
        .await;
    let reply = t.admin(Method::POST, &path, None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["user"]["mfa"], false);
    assert_eq!(t.env.count("totp_devices").await, 0);
    assert_eq!(t.env.count("recovery_codes").await, 0);
    assert_eq!(t.env.count("passkeys").await, 0);
    // The session stays; the password alone signs in now.
    let session = t.env.as_user(&t.user, Method::GET, "/session", None).await;
    assert_eq!(session.status, StatusCode::OK);
    let reply = t.env.login("max@example.com", PASSWORD).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let rows = audit_rows(&t.env, "users.mfa_reset").await;
    assert!(rows[0].1.contains(r#""devices":2"#), "{}", rows[0].1);
    assert!(rows[0].1.contains(r#""passkeys":1"#), "{}", rows[0].1);
}

#[tokio::test]
async fn removing_a_user_deletes_the_account() {
    let t = team().await;
    let reply = t
        .admin(Method::DELETE, &format!("/users/{}", t.user_id), None)
        .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    assert_eq!(
        t.env
            .as_user(&t.user, Method::GET, "/session", None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(t.env.count("users").await, 1);
    assert_eq!(
        t.admin(Method::DELETE, &format!("/users/{}", t.user_id), None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    let rows = audit_rows(&t.env, "users.remove").await;
    assert_eq!(
        rows,
        [(
            "users.remove".into(),
            r#"{"email":"max@example.com","name":"Max Example","role":"user"}"#.into()
        )]
    );
}

#[tokio::test]
async fn bulk_actions_change_what_fits() {
    let t = team().await;
    let eva = t.env.add_user("eva@example.com", Role::User).await;
    let created = t
        .admin(
            Method::POST,
            "/invites",
            Some(json!({ "emails": ["jonas@example.com"], "role": "user" })),
        )
        .await
        .json();
    let invite = created["invites"][0]["id"].as_str().unwrap().to_owned();
    let bulk = async |body: Value| t.admin(Method::POST, "/users/bulk", Some(body)).await;

    let reply = bulk(json!({ "action": "role", "ids": [eva] })).await;
    assert_eq!(
        reply.json()["fields"],
        json!({ "role": { "code": "required" } })
    );
    let reply = bulk(json!({ "action": "lock", "ids": [] })).await;
    assert_eq!(
        reply.json()["fields"],
        json!({ "ids": { "code": "required" } })
    );

    let reply = bulk(json!({ "action": "role", "role": "admin", "ids": [eva, invite, "x"] })).await;
    let mut changed: Vec<String> = serde_json::from_value(reply.json()["changed"].clone()).unwrap();
    changed.sort();
    let mut expected = vec![eva.clone(), invite.clone()];
    expected.sort();
    assert_eq!(changed, expected);
    let reply = bulk(json!({ "action": "lock", "ids": [eva, t.user_id, invite] })).await;
    let mut changed: Vec<String> = serde_json::from_value(reply.json()["changed"].clone()).unwrap();
    changed.sort();
    let mut expected = vec![eva.clone(), t.user_id.clone()];
    expected.sort();
    assert_eq!(changed, expected, "an invitation is not locked");
    assert_eq!(
        t.env
            .as_user(&t.user, Method::GET, "/session", None)
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    let reply = bulk(json!({ "action": "remove", "ids": [eva, invite] })).await;
    assert_eq!(reply.json()["changed"].as_array().unwrap().len(), 2);
    assert_eq!(t.env.count("invitations").await, 0);
    assert_eq!(t.env.count("users").await, 2);
}

/// A new invitation for `email` as `role` (without system mail it is only
/// created): its ID and the token of its link.
async fn invitation(t: &Team, email: &str, role: &str) -> (String, String) {
    let created = t
        .admin(
            Method::POST,
            "/invites",
            Some(json!({ "emails": [email], "role": role })),
        )
        .await
        .json();
    let id = created["invites"][0]["id"].as_str().unwrap().to_owned();
    let link = t
        .admin(Method::GET, &format!("/invites/{id}/link"), None)
        .await
        .json();
    let token = link["url"]
        .as_str()
        .unwrap()
        .rsplit('/')
        .next()
        .unwrap()
        .to_owned();
    (id, token)
}

#[tokio::test]
async fn invitations_change_role_extend_and_can_be_requested_again() {
    let t = team().await;
    let (id, token) = invitation(&t, "jonas@example.com", "user").await;

    let reply = t
        .admin(
            Method::PATCH,
            &format!("/invites/{id}"),
            Some(json!({ "role": "admin" })),
        )
        .await;
    assert_eq!(reply.json()["invite"]["role"], "admin", "{}", reply.body);

    let request = async || {
        t.env
            .request(
                Method::POST,
                &format!("/invites/{token}/request"),
                None,
                &[],
            )
            .await
    };
    let reply = request().await;
    assert_eq!(
        (reply.status, reply.error().as_str()),
        (StatusCode::UNPROCESSABLE_ENTITY, "invite_valid")
    );
    t.env
        .sql(|conn| {
            conn.execute(
                "UPDATE invitations SET expires_at = '2000-01-01T00:00:00.000Z'",
                [],
            )
        })
        .await;
    for _ in 0..2 {
        assert_eq!(request().await.status, StatusCode::ACCEPTED);
    }
    let rows = audit_rows(&t.env, "users.invite_request").await;
    assert_eq!(rows.len(), 1, "once per 24 hours");
    let list = t.admin(Method::GET, "/invites", None).await.json();
    assert!(list["invites"][0]["requested_at"].is_string());
    assert_eq!(list["invites"][0]["expired"], true);
    assert_eq!(
        t.env
            .request(Method::POST, "/invites/unknown/request", None, &[])
            .await
            .status,
        StatusCode::NOT_FOUND
    );

    let reply = t
        .admin(Method::POST, &format!("/invites/{id}/renew"), None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["invite"]["expired"], false);
    assert!(reply.json()["invite"]["mail_sent_at"].is_null(), "no mail");
    let show = t
        .env
        .request(Method::GET, &format!("/invites/{token}"), None, &[])
        .await;
    assert_eq!(show.json()["expired"], false, "the same link works again");
    assert_eq!(show.json()["role"], "admin");

    let actions = t.env.audit_actions().await;
    for action in [
        "users.invite_role",
        "users.invite_request",
        "users.invite_renew",
    ] {
        assert!(actions.iter().any(|a| a == action), "{action}: {actions:?}");
    }
}

/// The page of the audit log for `query` (`?…`).
async fn audit_page(t: &Team, query: &str) -> Value {
    let reply = t
        .admin(Method::GET, &format!("/admin/audit{query}"), None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    reply.json()
}

#[tokio::test]
async fn audit_log_pages_filters_and_searches() {
    let t = team().await;
    t.admin(Method::POST, &format!("/users/{}/lock", t.user_id), None)
        .await;
    t.admin(
        Method::PUT,
        "/admin/org",
        Some(json!({ "name": "Example Org" })),
    )
    .await;

    let page = audit_page(&t, "").await;
    let acts: Vec<&str> = page["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["act"].as_str().unwrap())
        .collect();
    assert_eq!(
        acts,
        [
            " changed the organization",
            " suspended Max Example",
            " signed in",
            " signed in"
        ]
    );
    assert_eq!(
        page["counts"],
        json!({ "all": 4, "login": 2, "users": 1, "apps": 0, "settings": 1, "system": 0 })
    );
    let first = &page["entries"][1];
    assert_eq!(first["cat"], "users");
    assert_eq!(first["icon"], "ti-lock");
    assert_eq!(first["who"], "Max Example");
    assert_eq!(first["warn"], false);
    assert_eq!(
        page["entries"][2]["meta"], "203.0.x.x",
        "sign-ins show the IP"
    );
    assert!(page["next"].is_null());

    let users = audit_page(&t, "?cat=users").await;
    assert_eq!(users["entries"].as_array().unwrap().len(), 1);
    assert_eq!(users["counts"]["all"], 4, "counts ignore the category");

    // Paging with `before`.
    let one = audit_page(&t, "?limit=1").await;
    let next = one["next"].as_i64().unwrap();
    let two = audit_page(&t, &format!("?limit=1&before={next}")).await;
    assert_eq!(two["entries"][0]["act"], " suspended Max Example");

    // The search matches the shown text.
    let found = audit_page(&t, "?q=SUSPENDED").await;
    assert_eq!(found["entries"].as_array().unwrap().len(), 1);
    assert_eq!(found["counts"]["all"], 1);
    let found = audit_page(&t, "?q=sign-in&cat=login").await;
    assert_eq!(
        found["entries"].as_array().unwrap().len(),
        2,
        "category label"
    );
    // A search counts towards a limit, so only from the web app.
    let foreign = t
        .env
        .without_csrf(
            Method::GET,
            "/admin/audit?q=x",
            json!(null),
            &[(session::COOKIE, &t.admin)],
        )
        .await;
    assert_eq!(foreign.error(), "csrf");

    for bad in ["?cat=Sign-in", "?from=yesterday", "?limit=x"] {
        let reply = t
            .admin(Method::GET, &format!("/admin/audit{bad}"), None)
            .await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{bad}");
    }
    let future = audit_page(&t, "?from=2999-01-01T00:00:00Z").await;
    assert_eq!(future["counts"]["all"], 0);
}

#[tokio::test]
async fn audit_texts_follow_the_administrators_language() {
    let t = team().await;
    t.admin(Method::POST, &format!("/users/{}/lock", t.user_id), None)
        .await;
    let reply = t
        .admin(
            Method::PUT,
            "/settings",
            Some(json!({ "version": 0, "settings": { "lang": "de" } })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let page = audit_page(&t, "").await;
    // The newest: the language just changed, then the lock and the sign-in.
    assert_eq!(page["entries"][0]["act"], " hat die Einstellungen geändert");
    assert_eq!(page["entries"][1]["act"], " hat Max Example gesperrt");
    assert_eq!(page["entries"][2]["act"], " hat sich angemeldet");
    let found = audit_page(&t, "?q=gesperrt").await;
    assert_eq!(
        found["counts"]["all"], 1,
        "the search uses the same language"
    );
    let found = audit_page(&t, "?q=Anmeldung").await;
    assert_eq!(found["counts"]["login"], 2);
}

#[tokio::test]
async fn audit_export_is_csv_recorded_and_limited() {
    let t = team().await;
    t.admin(Method::POST, &format!("/users/{}/lock", t.user_id), None)
        .await;
    let reply = t
        .admin(Method::POST, "/admin/audit/export?cat=users", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        reply.header("content-type"),
        Some("text/csv; charset=utf-8")
    );
    assert!(
        reply
            .header("content-disposition")
            .unwrap()
            .starts_with("attachment; filename=\"audit-log-")
    );
    assert_eq!(reply.header("cache-control"), Some("no-store"));
    let lines: Vec<&str> = reply.body.split("\r\n").collect();
    assert_eq!(
        lines[0],
        "\u{feff}\"Time\";\"Category\";\"Person\";\"Action\";\"Details\""
    );
    assert!(
        lines[1].ends_with(r#";"Users";"Max Example";"suspended Max Example";"""#),
        "{}",
        lines[1]
    );
    assert_eq!(lines.len(), 3, "one entry and the final line break");
    let rows = audit_rows(&t.env, "audit.export").await;
    assert_eq!(rows, [("audit.export".into(), r#"{"count":1}"#.into())]);

    // Ten exports per administrator, then a pause.
    for _ in 1..10 {
        let reply = t.admin(Method::POST, "/admin/audit/export", None).await;
        assert_eq!(reply.status, StatusCode::OK);
    }
    let reply = t.admin(Method::POST, "/admin/audit/export", None).await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(reply.header("retry-after").is_some());
}

#[tokio::test]
async fn audit_retention_is_one_of_the_choices() {
    let t = team().await;
    let path = "/admin/audit/retention";
    assert_eq!(
        t.admin(Method::GET, path, None).await.json(),
        json!({ "days": 90 })
    );
    let reply = t.admin(Method::PUT, path, Some(json!({ "days": 7 }))).await;
    assert_eq!(
        reply.json()["fields"],
        json!({ "days": { "code": "invalid" } })
    );
    for _ in 0..2 {
        let reply = t
            .admin(Method::PUT, path, Some(json!({ "days": 365 })))
            .await;
        assert_eq!(reply.json(), json!({ "days": 365 }));
    }
    assert_eq!(
        t.admin(Method::GET, path, None).await.json(),
        json!({ "days": 365 })
    );
    let rows = audit_rows(&t.env, "audit.retention").await;
    assert_eq!(
        rows,
        [(
            "audit.retention".into(),
            r#"{"days":365,"previous":90}"#.into()
        )],
        "only a change is recorded"
    );
    let page = audit_page(&t, "?cat=settings").await;
    assert_eq!(
        page["entries"][0]["act"],
        " changed the audit log retention to 1 year"
    );
}

#[tokio::test]
async fn the_organization_names_the_hub() {
    let t = team().await;
    let session = t.admin(Method::GET, "/session", None).await.json();
    assert_eq!(session["hub"]["name"], "Roedy Hub");
    let public = t
        .env
        .request(Method::GET, "/public/config", None, &[])
        .await;
    assert_eq!(
        public.json(),
        json!({
            "name": "Roedy Hub",
            "org": {
                "name": null, "website": null, "help": null, "email": null,
                "imprint": null, "privacy": null, "terms": null, "source": null,
            },
            "branding": {
                "kind": "standard", "letter": "", "icon": "ti-mountain", "image": null,
                "fit": "padded", "plate": "accent", "tilt": true, "color": "apricot",
                "userAccent": true,
            },
            "setup_required": false,
            "system_mail_configured": false,
            "maintenance": null,
        })
    );

    let reply = t
        .admin(
            Method::PUT,
            "/admin/org",
            Some(json!({
                "name": " Example: Org ", "website": "https://example.com",
                "email": "help@example.com", "privacy": "javascript:alert(1)",
            })),
        )
        .await;
    assert_eq!(
        reply.json()["fields"],
        json!({ "privacy": { "code": "invalid" } })
    );
    let reply = t
        .admin(
            Method::PUT,
            "/admin/org",
            Some(json!({
                "name": " Example: Org ", "website": "https://example.com",
                "email": "help@example.com", "privacy": "",
            })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["name"], "Example: Org");
    let reply = t
        .admin(Method::PUT, "/admin/org", Some(json!({ "fax": "0" })))
        .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);

    for session in [&t.admin, &t.user] {
        let me = t.env.as_user(session, Method::GET, "/session", None).await;
        assert_eq!(me.json()["hub"]["name"], "Example: Org");
    }
    let public = t
        .env
        .request(Method::GET, "/public/config", None, &[])
        .await;
    assert_eq!(public.json()["name"], "Example: Org");
    assert_eq!(public.json()["org"]["email"], "help@example.com");
    // The issuer of authenticator apps, without the colon of the label.
    let enroll = t
        .env
        .as_user(&t.user, Method::POST, "/auth/totp/devices/enroll", None)
        .await;
    assert_eq!(enroll.status, StatusCode::OK, "{}", enroll.body);
    let uri = enroll.json()["uri"].as_str().unwrap().to_owned();
    assert!(uri.contains("issuer=Example%20%20Org"), "{uri}");

    let rows = audit_rows(&t.env, "org.update").await;
    assert_eq!(
        rows,
        [(
            "org.update".into(),
            r#"{"fields":["name","website","email"]}"#.into()
        )]
    );
    // Deleting the name returns to "Roedy Hub".
    t.admin(Method::PUT, "/admin/org", Some(json!({ "name": null })))
        .await;
    let me = t.admin(Method::GET, "/session", None).await.json();
    assert_eq!(me["hub"]["name"], "Roedy Hub");
}

fn svg_data_url(svg: &str) -> String {
    use base64::Engine as _;
    format!(
        "data:image/svg+xml;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(svg)
    )
}

/// Branding: logo, plate and colours, the logo as data URL validated and
/// sanitized, `public/config`, mail logo, manifest and mails from the same
/// source, from the database after a restart.
#[tokio::test]
async fn branding_is_checked_saved_drawn_and_public() {
    let t = team().await;
    let put = async |body: Value| t.admin(Method::PUT, "/admin/branding", Some(body)).await;
    let brand0 = json!({
        "kind": "standard", "letter": "", "icon": "ti-mountain", "image": null,
        "imageName": "", "imageMeta": "", "fit": "padded", "plate": "accent",
        "tilt": true, "color": "apricot", "userAccent": true,
    });
    let get = t.admin(Method::GET, "/admin/branding", None).await;
    assert_eq!(get.json(), brand0, "{}", get.body);
    let (_, _, standard_logo) = t.env.file("/branding/mail-logo.png").await;
    let standard_logos = t.env.state.brand().logos.clone().unwrap();

    // Validated per field; unknown fields are 400.
    let invalid = put(json!({ "letter": "abc", "color": "Grass", "icon": "ti-mail" })).await;
    assert_eq!(
        invalid.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        invalid.body
    );
    assert_eq!(
        invalid.json()["fields"],
        json!({
            "letter": { "code": "too_long" }, "color": { "code": "invalid" },
            "icon": { "code": "invalid" },
        })
    );
    for unknown in [json!({ "name": "Post" }), json!({ "loginTitle": "Hi" })] {
        assert_eq!(put(unknown).await.status, StatusCode::BAD_REQUEST);
    }
    let required = put(json!({ "kind": "image" })).await;
    assert_eq!(required.json()["fields"]["image"]["code"], "required");
    for (url, code) in [
        ("data:image/gif;base64,R0lGODlh".to_owned(), "unsupported"),
        (
            svg_data_url(r#"<svg xmlns="http://www.w3.org/2000/svg"><text>Post</text></svg>"#),
            "svg_text",
        ),
        ("/branding/image/foreign.png".to_owned(), "invalid"),
    ] {
        let reply = put(json!({ "kind": "image", "image": url })).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{code}");
        assert_eq!(reply.json()["fields"]["image"]["code"], code);
    }
    assert!(audit_rows(&t.env, "branding.%").await.is_empty());

    // An SVG with a script is stored sanitized.
    let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10" fill="#ff0000" onclick="alert(2)"/></svg>"##;
    let saved = put(json!({
        "kind": "image", "image": svg_data_url(svg), "imageName": "logo.svg",
        "imageMeta": "SVG · 1 KB", "fit": "fill", "plate": "dark", "color": "sage",
        "userAccent": false,
    }))
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    let saved = saved.json();
    let image = saved["image"].as_str().unwrap().to_owned();
    assert!(
        image.starts_with("/branding/image/") && image.ends_with(".svg"),
        "{image}"
    );
    assert_eq!(saved["imageName"], "logo.svg");
    let (status, headers, body) = t.env.file(&image).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers["content-type"], "image/svg+xml");
    assert_eq!(
        headers["cache-control"],
        "public, max-age=31536000, immutable"
    );
    assert!(
        headers["content-security-policy"]
            .to_str()
            .unwrap()
            .starts_with("default-src 'none'")
    );
    let body = String::from_utf8(body).unwrap();
    assert!(!body.contains("alert") && body.contains("<path"), "{body}");
    assert_eq!(
        t.env.file("/branding/image/0000.svg").await.0,
        StatusCode::NOT_FOUND
    );

    // public/config without details of the file, mail logo drawn anew.
    let config = t
        .env
        .request(Method::GET, "/public/config", None, &[])
        .await
        .json();
    assert_eq!(config["branding"]["image"], image);
    assert_eq!(config["branding"]["userAccent"], false);
    assert_eq!(config["branding"]["plate"], "dark");
    assert!(config["branding"].get("imageName").is_none(), "{config}");
    let (status, _, logo) = t.env.file("/branding/mail-logo.png").await;
    assert_eq!(status, StatusCode::OK);
    assert_ne!(logo, standard_logo);
    assert_eq!(logo, t.env.state.brand().mail_logo().unwrap().bytes);

    // Web manifest: name, colours and new icons with version.
    let (status, _, manifest) = t.env.file("/manifest.webmanifest").await;
    assert_eq!(status, StatusCode::OK);
    let manifest: Value = serde_json::from_slice(&manifest).unwrap();
    assert_eq!(manifest["name"], "Roedy Hub");
    assert_eq!(manifest["background_color"], "#2b221c");
    let brand = t.env.state.brand();
    let logos = brand.logos.as_ref().unwrap();
    assert_eq!(
        manifest["icons"][1]["src"],
        format!("/branding/app-icon.png?v={}", logos.icon.version)
    );
    assert_ne!(logos.icon, standard_logos.icon);
    for (path, png) in [
        ("/branding/app-icon.png", &logos.icon),
        ("/branding/app-icon-192.png", &logos.small),
        ("/branding/app-icon-maskable.png", &logos.maskable),
        ("/branding/apple-touch-icon.png", &logos.touch),
    ] {
        let (status, _, bytes) = t.env.file(path).await;
        assert_eq!(
            (status, bytes.as_slice()),
            (StatusCode::OK, png.bytes.as_ref()),
            "{path}"
        );
    }
    // The mails take the plate, the accent and the logo with its version.
    assert_eq!(brand.accent.base, "#94c48d");

    // Previous URL: the logo stays; without a change no entry.
    let kept = put(json!({ "image": image, "tilt": false })).await.json();
    assert_eq!(kept["image"], image);
    assert_eq!(kept["imageName"], "logo.svg");
    let same = put(json!({ "tilt": false })).await;
    assert_eq!(same.status, StatusCode::OK);

    // After a restart from the database, with the same logo.
    let restarted = roedy_hub_server::app::AppState::new(
        t.env.state.db.clone(),
        std::sync::Arc::new(roedy_hub_server::web::static_files::WebAssets::None),
        &roedy_hub_server::config::Config::default(),
        url::Url::parse("https://app.example.com").unwrap(),
        roedy_hub_server::crypto::SecretKey::random().unwrap(),
    )
    .unwrap();
    let instance = restarted.instance.clone();
    db::call(&restarted.db, move |conn| instance.load(conn))
        .await
        .unwrap();
    assert_eq!(
        restarted.instance.branding().image_path(),
        Some(image.clone())
    );
    assert_eq!(
        restarted.brand().mail_logo(),
        t.env.state.brand().mail_logo()
    );

    // Reset to the defaults: logo gone, also from `assets`.
    let reset = put(brand0.clone()).await.json();
    assert_eq!(reset, brand0);
    assert_eq!(t.env.file(&image).await.0, StatusCode::NOT_FOUND);
    assert_eq!(t.env.file("/branding/mail-logo.png").await.2, standard_logo);
    assert_eq!(t.env.count("assets").await, 0);

    let rows = audit_rows(&t.env, "branding.update").await;
    assert_eq!(rows.len(), 3, "{rows:?}");
    assert!(rows[1].1.contains(r#""fields":["tilt"]"#), "{}", rows[1].1);
}

/// The initial of the logo is the hub's name: a new organization name draws
/// it anew.
#[tokio::test]
async fn the_initial_follows_the_organization_name() {
    let t = team().await;
    t.admin(
        Method::PUT,
        "/admin/branding",
        Some(json!({ "kind": "initial" })),
    )
    .await;
    let hub = t.env.file("/branding/mail-logo.png").await.2;
    t.admin(
        Method::PUT,
        "/admin/org",
        Some(json!({ "name": "Example Org" })),
    )
    .await;
    let org = t.env.file("/branding/mail-logo.png").await.2;
    assert_ne!(hub, org, "R for Roedy Hub, E for Example Org");
    t.admin(
        Method::PUT,
        "/admin/org",
        Some(json!({ "website": "https://example.com" })),
    )
    .await;
    assert_eq!(t.env.file("/branding/mail-logo.png").await.2, org);
    // With a letter of its own, the name does not matter.
    t.admin(
        Method::PUT,
        "/admin/branding",
        Some(json!({ "letter": "Q" })),
    )
    .await;
    let letter = t.env.file("/branding/mail-logo.png").await.2;
    t.admin(Method::PUT, "/admin/org", Some(json!({ "name": "Other" })))
        .await;
    assert_eq!(t.env.file("/branding/mail-logo.png").await.2, letter);
}

#[tokio::test]
async fn public_config_reports_a_pending_setup() {
    let env = env().await;
    let reply = env.request(Method::GET, "/public/config", None, &[]).await;
    assert_eq!(reply.json()["setup_required"], true);
}

/// `reset-admin` on the hub's database: the administrator signs in with the
/// new password, without the second factor and after being locked.
#[tokio::test]
async fn reset_admin_restores_the_sign_in() {
    let t = team().await;
    t.env.add_device(&t.admin_id, "Phone").await;
    let admin_id = t.admin_id.clone();
    t.env
        .sql(move |conn| {
            conn.execute(
                "UPDATE users SET status = 'locked' WHERE id = ?1",
                [&admin_id],
            )
        })
        .await;
    let password = reset_admin::generate_password().unwrap();
    let hash = t.env.state.hasher.hash(&password).await.unwrap();
    let secret = Secret::Password(password.clone());
    let reset = db::call(&t.env.state.db, move |conn| {
        let admin = reset_admin::select(conn, None)?;
        reset_admin::reset(conn, &admin, secret, &hash)
    })
    .await
    .unwrap();
    assert_eq!(
        (reset.devices, reset.sessions, reset.unlocked),
        (1, 1, true)
    );
    assert_eq!(
        t.env
            .as_user(&t.admin, Method::GET, "/session", None)
            .await
            .status,
        StatusCode::UNAUTHORIZED,
        "the session is gone, also after unlocking"
    );
    let reply = t.env.login("anna@example.com", &password).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["status"], "ok", "{}", reply.body);
    let admin = reply.cookie(session::COOKIE).unwrap();
    let page = t
        .env
        .as_user(&admin, Method::GET, "/admin/audit?cat=system", None)
        .await
        .json();
    assert_eq!(page["entries"][0]["act"], " reset access for Max Example");
    assert_eq!(page["entries"][0]["who"], "System");
    assert_eq!(page["entries"][0]["warn"], true);
}

/// `PUT /admin/banner` as the administrator.
async fn banner(t: &Team, body: Value) -> common::Reply {
    t.env
        .as_user(&t.admin, Method::PUT, "/admin/banner", Some(body))
        .await
}

#[tokio::test]
async fn the_banner_for_everyone_until_it_is_off_or_ends() {
    let t = team().await;
    let notices = || async {
        let reply = t.env.request(Method::GET, "/notices", None, &[]).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        assert_eq!(reply.header("cache-control"), Some("no-store"));
        reply.json()
    };
    assert_eq!(
        notices().await,
        json!({ "maintenance": null, "banner": null })
    );

    // On needs a title; fields are checked.
    let reply = banner(&t, json!({ "on": true })).await;
    assert_eq!(
        reply.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        reply.body
    );
    assert_eq!(reply.json()["fields"]["title"]["code"], "required");
    let reply = banner(&t, json!({ "link": "http://example.com", "tone": "x" })).await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        reply.json()["fields"],
        json!({ "link": { "code": "invalid" }, "tone": { "code": "invalid" } })
    );

    let reply = banner(
        &t,
        json!({
            "on": true,
            "title": { "en": "Calendar is here", "de": "Der Kalender ist da" },
            "text": { "en": "Plan together." },
            "link": "https://example.com/calendar",
            "tone": "soft",
            "icon": "ti-calendar-event",
        }),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let saved = reply.json();
    assert_eq!(
        (&saved["on"], &saved["revision"]),
        (&json!(true), &json!(1))
    );
    let shown = notices().await["banner"].clone();
    assert_eq!(
        shown,
        json!({
            "revision": 1,
            "title": { "en": "Calendar is here", "de": "Der Kalender ist da" },
            "text": { "en": "Plan together.", "de": "Plan together." },
            "link": "https://example.com/calendar",
            "link_label": null,
            "tone": "soft",
            "icon": "ti-calendar-event",
            "closable": true,
            "ends_at": null,
        })
    );
    // The same for a signed-in user, and the administration reads it.
    let reply = t.env.as_user(&t.user, Method::GET, "/notices", None).await;
    assert_eq!(reply.json()["banner"], shown);
    let reply = t
        .env
        .as_user(&t.admin, Method::GET, "/admin/banner", None)
        .await;
    assert_eq!(reply.json(), saved);

    // Unchanged values keep the revision; a change raises it.
    let reply = banner(&t, json!({ "tone": "soft" })).await;
    assert_eq!(reply.json()["revision"], 1);
    let ends = (jiff::Timestamp::now() + jiff::SignedDuration::from_hours(2)).to_string();
    let reply = banner(&t, json!({ "closable": false, "ends_at": ends })).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let shown = notices().await["banner"].clone();
    assert_eq!(
        (&shown["revision"], &shown["closable"], &shown["ends_at"]),
        (&json!(2), &json!(false), &json!(ends))
    );

    // An end in the past is refused; off hides it.
    let reply = banner(&t, json!({ "ends_at": "2020-01-01T00:00:00Z" })).await;
    assert_eq!(reply.json()["fields"]["ends_at"]["code"], "past");
    let reply = banner(&t, json!({ "on": false })).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(notices().await["banner"], Value::Null);

    assert_eq!(
        t.env
            .audit_actions()
            .await
            .into_iter()
            .filter(|a| a.starts_with("banner."))
            .collect::<Vec<_>>(),
        ["banner.enable", "banner.update", "banner.disable"]
    );
    let page = t
        .env
        .as_user(
            &t.admin,
            Method::GET,
            "/admin/audit?category=settings",
            None,
        )
        .await
        .json();
    assert_eq!(page["entries"][0]["act"], " turned off the banner");
    assert_eq!(page["entries"][0]["meta"], "Calendar is here");
}

#[tokio::test]
async fn storage_and_compact() {
    let t = team().await;
    let reply = t
        .env
        .as_user(&t.admin, Method::GET, "/admin/storage", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let before = reply.json();
    assert!(before["database"].as_i64().unwrap() > 0, "{before}");
    assert!(before["free"].as_i64().unwrap() >= 0, "{before}");
    assert_eq!(before["compacted_at"], Value::Null);
    assert!(before.get("freed").is_none(), "{before}");

    let reply = t
        .env
        .as_user(&t.admin, Method::POST, "/admin/storage/compact", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let after = reply.json();
    assert_eq!(after["free"], 0, "{after}");
    assert!(after["freed"].as_i64().unwrap() >= 0, "{after}");
    assert!(after["compacted_at"].is_string(), "{after}");
    let actions = t.env.audit_actions().await;
    assert_eq!(actions.last().map(String::as_str), Some("storage.compact"));
}

/// Administration › Security: who must use multi-factor – administrators
/// until it is changed –, saved at once and recorded with the old and the
/// new value.
#[tokio::test]
async fn the_hub_requires_multi_factor() {
    let t = team().await;
    t.env.as_installed().await;
    let reply = t.admin(Method::GET, "/admin/security", None).await;
    assert_eq!(reply.json(), json!({ "mfa_required": "admins" }));
    let me = t.env.as_user(&t.admin, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["mfa_required"], true);
    let me = t.env.as_user(&t.user, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["mfa_required"], false);
    let reply = t
        .admin(
            Method::PUT,
            "/admin/security",
            Some(json!({ "mfa_required": "sometimes" })),
        )
        .await;
    assert!(reply.status.is_client_error(), "{}", reply.body);
    for value in ["none", "none", "admins", "all"] {
        let reply = t
            .admin(
                Method::PUT,
                "/admin/security",
                Some(json!({ "mfa_required": value })),
            )
            .await;
        assert_eq!(
            reply.json(),
            json!({ "mfa_required": value }),
            "{}",
            reply.body
        );
    }
    let reply = t.admin(Method::GET, "/admin/security", None).await;
    assert_eq!(reply.json(), json!({ "mfa_required": "all" }));
    let me = t.env.as_user(&t.user, Method::GET, "/auth/me", None).await;
    assert_eq!(me.json()["mfa_required"], true);
    // Without a change no entry.
    assert_eq!(
        audit_rows(&t.env, "security.mfa_required").await,
        [
            (
                "security.mfa_required".to_owned(),
                r#"{"from":"admins","to":"none"}"#.to_owned()
            ),
            (
                "security.mfa_required".to_owned(),
                r#"{"from":"none","to":"admins"}"#.to_owned()
            ),
            (
                "security.mfa_required".to_owned(),
                r#"{"from":"admins","to":"all"}"#.to_owned()
            ),
        ]
    );
}

/// Administration › Security set to `who`.
async fn require_mfa(t: &Team, who: &str) {
    let reply = t
        .admin(
            Method::PUT,
            "/admin/security",
            Some(json!({ "mfa_required": who })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
}

/// The invitation page's answer for the link's `token`.
async fn invitation_page(t: &Team, token: &str) -> Value {
    let reply = t
        .env
        .request(Method::GET, &format!("/invites/{token}"), None, &[])
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    reply.json()
}

/// "Activate account" on the invitation page, with the name of the
/// confirmed key or without one ("Set up later").
async fn activate(t: &Team, token: &str, key: Option<&str>) -> common::Reply {
    let mut body = json!({ "name": "Jonas Example", "password": "Winter2026!" });
    if let Some(key) = key {
        body["key"] = key.into();
    }
    t.env
        .request(
            Method::POST,
            &format!("/invites/{token}/accept"),
            Some(body),
            &[],
        )
        .await
}

/// The invitation sets up an authenticator app only where the organization
/// requires one for its role (`mfa_required` on the page): otherwise
/// "Activate account" without a key creates the account without an app,
/// signed in with a full session – there are no recovery codes to confirm.
/// Where it does, not without the confirmed key. With the key everything
/// stays as it was.
#[tokio::test]
async fn an_invitation_sets_up_multi_factor_only_where_the_organization_requires_it() {
    let t = team().await;
    for (who, role, required) in [
        ("none", "user", false),
        ("none", "admin", false),
        ("admins", "user", false),
        ("admins", "admin", true),
        ("all", "user", true),
        ("all", "admin", true),
    ] {
        require_mfa(&t, who).await;
        let case = format!("{who}, {role}");
        let (_, token) = invitation(&t, &format!("{who}-{role}@example.com"), role).await;
        let page = invitation_page(&t, &token).await;
        assert_eq!(page["mfa_required"], required, "{case}");

        let reply = activate(&t, &token, None).await;
        let session = if required {
            assert_eq!(
                (reply.status, reply.error().as_str()),
                (StatusCode::UNPROCESSABLE_ENTITY, "totp_required"),
                "{case}"
            );
            let key = t.env.confirm_invite_key(&token).await;
            let reply = activate(&t, &token, Some(&key)).await;
            assert_eq!(reply.status, StatusCode::CREATED, "{case}: {}", reply.body);
            reply.cookie(session::COOKIE).unwrap()
        } else {
            assert_eq!(reply.status, StatusCode::CREATED, "{case}: {}", reply.body);
            assert_eq!(reply.json()["user"]["role"], role, "{case}");
            reply.cookie(session::COOKIE).unwrap()
        };
        // A full session either way: it opens the account and is not held
        // for recovery codes (`codes_unconfirmed`).
        let reply = t.env.as_user(&session, Method::GET, "/session", None).await;
        assert_eq!(reply.status, StatusCode::OK, "{case}: {}", reply.body);
        let me = t.env.as_user(&session, Method::GET, "/auth/me", None).await;
        assert_eq!(me.json()["mfa_enabled"], required, "{case}");
        assert_eq!(me.json()["mfa_required"], required, "{case}");
        let apps = t
            .env
            .as_user(&session, Method::GET, "/auth/totp/devices", None)
            .await
            .json();
        let (devices, recovery) = (&apps["devices"], &apps["recovery"]);
        if required {
            assert_eq!(devices.as_array().unwrap().len(), 1, "{case}");
            assert_eq!(recovery["unused"], 10, "{case}");
        } else {
            assert_eq!((devices, recovery), (&json!([]), &Value::Null), "{case}");
        }
    }
    // The audit entry says whether the account got an app.
    let mfa: Vec<Value> = audit_rows(&t.env, "users.invite_accept")
        .await
        .into_iter()
        .map(|(_, details)| serde_json::from_str::<Value>(&details).unwrap()["mfa"].clone())
        .collect();
    assert_eq!(mfa, [false, false, false, true, true, true]);
}

/// What the invitation page loaded may be out of date by "Activate
/// account": the requirement was switched on, or the invitation's role
/// changed to one it covers – without a key 422 `totp_required` then, with
/// the confirmed key it goes through. Maintenance mode stays as it was, and
/// an account without an app sets one up at sign-in once the requirement
/// covers it.
#[tokio::test]
async fn an_invitation_without_an_app_follows_the_requirement_as_of_now() {
    let t = team().await;
    // Switched on after the page loaded.
    let (_, jonas) = invitation(&t, "jonas@example.com", "user").await;
    assert_eq!(invitation_page(&t, &jonas).await["mfa_required"], false);
    require_mfa(&t, "all").await;
    assert_eq!(activate(&t, &jonas, None).await.error(), "totp_required");
    let key = t.env.confirm_invite_key(&jonas).await;
    let reply = activate(&t, &jonas, Some(&key)).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);

    // The role changed to one the requirement covers.
    require_mfa(&t, "admins").await;
    let (id, lena) = invitation(&t, "lena@example.com", "user").await;
    assert_eq!(invitation_page(&t, &lena).await["mfa_required"], false);
    let reply = t
        .admin(
            Method::PATCH,
            &format!("/invites/{id}"),
            Some(json!({ "role": "admin" })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(activate(&t, &lena, None).await.error(), "totp_required");

    // Maintenance mode as before: a user's invitation waits, an
    // administrator's goes through – without an app where none is required.
    require_mfa(&t, "none").await;
    let (_, eva) = invitation(&t, "eva@example.com", "user").await;
    let maintenance = async |on: bool| {
        let reply = t
            .admin(Method::PUT, "/admin/maintenance", Some(json!({ "on": on })))
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    };
    maintenance(true).await;
    let reply = activate(&t, &eva, None).await;
    assert_eq!(
        (reply.status, reply.error().as_str()),
        (StatusCode::SERVICE_UNAVAILABLE, "maintenance")
    );
    let reply = activate(&t, &lena, None).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    maintenance(false).await;

    // Without an app until the requirement covers the account: then its
    // next sign-in sets one up first.
    let reply = activate(&t, &eva, None).await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let login = t.env.login("eva@example.com", "Winter2026!").await;
    assert_eq!(login.json()["status"], "ok", "{}", login.body);
    require_mfa(&t, "all").await;
    let login = t.env.login("eva@example.com", "Winter2026!").await;
    assert_eq!(login.json(), json!({ "status": "totp_setup_required" }));
}
