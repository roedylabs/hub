//! Backups via the API (Administration › Maintenance): only for
//! administrators, "Back up now", list, schedule, download, delete, one at
//! a time, the storage's share, and the restore – only in maintenance mode,
//! only of this instance's backups, with what it resets and what it keeps.
//! The events after a restore are in `events.rs`.
//! Taken over from Roedy Mail's API tests (`crates/server/tests/backups.rs`),
//! trimmed to the hub.

mod common;

use std::{net::SocketAddr, path::PathBuf};

use axum::{
    Router,
    body::Body,
    extract::connect_info::MockConnectInfo,
    http::{HeaderMap, Method, Request, StatusCode, header},
};
use common::{CLIENT, Env, env};
use http_body_util::BodyExt as _;
use jiff::Timestamp;
use roedy_hub_server::{
    api,
    app::router,
    auth::session,
    backups::{archive, restore::Refused},
    crypto::SecretKey,
    db::{self, repo::users::Role},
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

impl Team {
    async fn admin(&self, method: Method, path: &str, body: Option<Value>) -> common::Reply {
        self.env.as_user(&self.admin, method, path, body).await
    }

    /// "Back up now"; returns the new row.
    async fn back_up(&self) -> Value {
        let reply = self.admin(Method::POST, "/admin/backups", None).await;
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
        reply.json()
    }

    fn dir(&self) -> PathBuf {
        self.env.tmp.path().join("backups")
    }

    async fn maintenance(&self, on: bool) {
        let reply = self
            .admin(Method::PUT, "/admin/maintenance", Some(json!({ "on": on })))
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }

    async fn restore(&self, id: &str) -> common::Reply {
        self.admin(Method::POST, &format!("/admin/backups/{id}/restore"), None)
            .await
    }

    async fn set_banner_title(&self, title: &str) {
        let reply = self
            .admin(
                Method::PUT,
                "/admin/banner",
                Some(json!({ "title": { "en": title } })),
            )
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }

    async fn banner_title(&self) -> Value {
        let reply = self.admin(Method::GET, "/admin/banner", None).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        reply.json()["title"]["en"].clone()
    }

    /// `GET` of a download with `session`: status, headers and the bytes.
    async fn download(&self, session: &str, id: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
        let request = Request::get(format!("/api/v1/admin/backups/{id}/download"))
            .header(api::CSRF_HEADER, "fetch")
            .header(header::COOKIE, format!("{}={session}", session::COOKIE))
            .body(Body::empty())
            .unwrap();
        let app: Router =
            router(self.env.state.clone()).layer(MockConnectInfo(SocketAddr::from((CLIENT, 4711))));
        let response = app.oneshot(request).await.unwrap();
        let (status, headers) = (response.status(), response.headers().clone());
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (status, headers, bytes.to_vec())
    }
}

#[tokio::test]
async fn backups_need_an_administrator() {
    let t = team().await;
    let id = "01KA0000000000000000000000";
    let endpoints: Vec<(Method, String, Option<Value>)> = vec![
        (Method::GET, "/admin/backups".into(), None),
        (Method::POST, "/admin/backups".into(), None),
        (
            Method::PUT,
            "/admin/backups/schedule".into(),
            Some(json!({ "auto": false })),
        ),
        (Method::POST, format!("/admin/backups/{id}/restore"), None),
        (Method::DELETE, format!("/admin/backups/{id}"), None),
    ];
    for (method, path, body) in endpoints {
        let reply = t
            .env
            .as_user(&t.user, method.clone(), &path, body.clone())
            .await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{method} {path}");
        let reply = t.env.request(method.clone(), &path, body, &[]).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{method} {path}");
    }
    let (status, _, _) = t.download(&t.user, id).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(!t.dir().exists(), "nothing written");
}

#[tokio::test]
async fn back_up_list_download_and_delete() {
    let t = team().await;
    let reply = t.admin(Method::GET, "/admin/backups", None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let empty = reply.json();
    assert_eq!(empty["backups"], json!([]));
    assert_eq!(
        (&empty["auto"], &empty["every"], &empty["keep"]),
        (&json!(true), &json!("daily"), &json!(30))
    );
    // Without any backup the scheduled one is due right away.
    assert!(empty["next_at"].is_string(), "{empty}");

    let row = t.back_up().await;
    let id = row["id"].as_str().unwrap().to_owned();
    assert_eq!(row["auto"], false);
    let size = row["size"].as_u64().unwrap();
    assert!(size > 0, "{row}");
    let files: Vec<String> = std::fs::read_dir(t.dir())
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(files.len(), 1, "no intermediate files left: {files:?}");
    let file = &files[0];
    assert!(
        file.starts_with("roedy-hub-") && file.ends_with(&format!("-manual-{id}.tar.gz")),
        "{file}"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let mode = |path: PathBuf| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(t.dir()), 0o700);
        assert_eq!(mode(t.dir().join(file)), 0o600);
    }

    let list = t.admin(Method::GET, "/admin/backups", None).await.json();
    assert_eq!(list["backups"], json!([row]));
    let storage = t.admin(Method::GET, "/admin/storage", None).await.json();
    assert_eq!(storage["backups"], json!({ "size": size, "count": 1 }));

    let (status, headers, bytes) = t.download(&t.admin, &id).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "application/gzip");
    assert_eq!(headers[header::CACHE_CONTROL], "no-store");
    assert_eq!(
        headers[header::CONTENT_DISPOSITION],
        format!("attachment; filename=\"{file}\"").as_str()
    );
    assert_eq!(bytes, std::fs::read(t.dir().join(file)).unwrap());
    // The download holds the hub's database, never the instance key.
    let database = t.env.tmp.path().join("check.sqlite3");
    let manifest = archive::read(&t.dir().join(file), &database, &t.env.state.secrets).unwrap();
    assert!(!manifest.auto);
    let (status, _, _) = t.download(&t.admin, "01KA0000000000000000000000").await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let path = format!("/admin/backups/{id}");
    let reply = t.admin(Method::DELETE, &path, None).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    assert_eq!(std::fs::read_dir(t.dir()).unwrap().count(), 0);
    let reply = t.admin(Method::DELETE, &path, None).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);

    let actions = t.env.audit_actions().await;
    let backups: Vec<&str> = actions
        .iter()
        .map(String::as_str)
        .filter(|a| a.starts_with("backups."))
        .collect();
    assert_eq!(
        backups,
        ["backups.create", "backups.download", "backups.delete"]
    );
}

#[tokio::test]
async fn one_backup_or_restore_at_a_time() {
    let t = team().await;
    let row = t.back_up().await;
    let id = row["id"].as_str().unwrap();
    let running = t.env.state.backups.try_begin().unwrap();
    for (method, path) in [
        (Method::POST, "/admin/backups".to_owned()),
        (Method::DELETE, format!("/admin/backups/{id}")),
        (Method::POST, format!("/admin/backups/{id}/restore")),
    ] {
        let reply = t.admin(method.clone(), &path, None).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{method} {path}");
        assert_eq!(reply.error(), "backup_running");
    }
    drop(running);
    t.back_up().await;
}

#[tokio::test]
async fn the_schedule_changes_the_given_fields() {
    let t = team().await;
    let schedule = |body: Value| t.admin(Method::PUT, "/admin/backups/schedule", Some(body));

    let reply = schedule(json!({ "keep": 14 })).await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        reply.json()["fields"],
        json!({ "keep": { "code": "invalid" } })
    );
    let reply = schedule(json!({ "every": "hourly" })).await;
    assert!(reply.status.is_client_error(), "{}", reply.status);

    let view = schedule(json!({ "auto": false })).await.json();
    assert_eq!(
        (&view["auto"], &view["next_at"]),
        (&json!(false), &Value::Null)
    );
    let view = schedule(json!({ "auto": true, "every": "weekly", "keep": 90 }))
        .await
        .json();
    assert_eq!(
        (&view["auto"], &view["every"], &view["keep"]),
        (&json!(true), &json!("weekly"), &json!(90))
    );
    // Not while the job applies the retention it read before.
    let retention = t.env.state.backups.retention().await;
    let waiting = tokio::time::timeout(
        std::time::Duration::from_millis(200),
        schedule(json!({ "keep": 7 })),
    )
    .await;
    assert!(waiting.is_err(), "the change waits for the retention");
    drop(retention);
    let view = schedule(json!({ "keep": 90 })).await.json();
    assert_eq!(view["keep"], 90);
    // Unchanged: no entry.
    schedule(json!({ "keep": 90 })).await;
    let actions = t.env.audit_actions().await;
    let count = actions.iter().filter(|a| *a == "backups.schedule").count();
    assert_eq!(count, 2);
}

#[tokio::test]
async fn the_job_backs_up_when_due() {
    let t = team().await;
    roedy_hub_server::backups::scheduled(&t.env.state)
        .await
        .unwrap();
    let list = t.admin(Method::GET, "/admin/backups", None).await.json();
    assert_eq!(list["backups"].as_array().unwrap().len(), 1, "{list}");
    assert_eq!(list["backups"][0]["auto"], true);
    // The next one a day later; until then the job does nothing.
    let next: Timestamp = list["next_at"].as_str().unwrap().parse().unwrap();
    let at: Timestamp = list["backups"][0]["at"].as_str().unwrap().parse().unwrap();
    assert!(next.duration_since(at).as_hours() >= 23, "{list}");
    roedy_hub_server::backups::scheduled(&t.env.state)
        .await
        .unwrap();
    let list = t.admin(Method::GET, "/admin/backups", None).await.json();
    assert_eq!(list["backups"].as_array().unwrap().len(), 1);
    assert!(t.env.audit_actions().await.contains(&"backups.auto".into()));
}

/// An automatic backup from `days` ago as a file (its content does not
/// matter for retention); returns its path.
fn old_backup(t: &Team, days: i64) -> PathBuf {
    std::fs::create_dir_all(t.dir()).unwrap();
    let at = Timestamp::now() - jiff::SignedDuration::from_hours(24 * days);
    let name = format!(
        "roedy-hub-{}-auto-01KC0000000000000000000000.tar.gz",
        at.strftime("%Y%m%dT%H%M%SZ")
    );
    let path = t.dir().join(name);
    std::fs::write(&path, b"old").unwrap();
    path
}

/// The job prunes with the retention saved when it prunes: 7 days deletes a
/// backup of 20 days ago, 90 days saved meanwhile keeps it.
#[tokio::test]
async fn the_job_prunes_with_the_retention_saved_then() {
    let t = team().await;
    t.admin(
        Method::PUT,
        "/admin/backups/schedule",
        Some(json!({ "keep": 7 })),
    )
    .await;
    let old = old_backup(&t, 20);
    roedy_hub_server::backups::scheduled(&t.env.state)
        .await
        .unwrap();
    assert!(!old.exists(), "pruned with 7 days");
    let list = t.admin(Method::GET, "/admin/backups", None).await.json();
    assert_eq!(list["backups"].as_array().unwrap().len(), 1, "{list}");

    // Again from an empty directory, a schedule change between the backup
    // and its retention.
    std::fs::remove_dir_all(t.dir()).unwrap();
    t.env
        .sql(|c| {
            c.execute(
                "DELETE FROM app_settings WHERE key = ?1",
                [roedy_hub_server::backups::ATTEMPTED_AT],
            )
        })
        .await;
    let old = old_backup(&t, 20);
    let retention = t.env.state.backups.retention().await;
    let state = t.env.state.clone();
    let job = tokio::spawn(async move { roedy_hub_server::backups::scheduled(&state).await });
    // The new backup is published (not just its workspace): the job waits
    // for the retention.
    let published = || {
        std::fs::read_dir(t.dir())
            .unwrap()
            .filter_map(|e| e.unwrap().file_name().into_string().ok())
            .filter(|name| name.contains("-auto-") && !name.contains("01KC"))
            .count()
    };
    for _ in 0..500 {
        if published() == 1 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert_eq!(published(), 1);
    db::call(&t.env.state.db, |conn| {
        roedy_hub_server::backups::save(
            conn,
            &roedy_hub_server::backups::Settings {
                keep: 90,
                ..roedy_hub_server::backups::Settings::default()
            },
        )
    })
    .await
    .unwrap();
    drop(retention);
    job.await.unwrap().unwrap();
    assert!(old.exists(), "kept with the 90 days saved meanwhile");
}

#[tokio::test]
async fn a_restore_resets_the_data_in_maintenance_mode() {
    let t = team().await;
    t.env.add_user("lea@example.com", Role::User).await;
    t.set_banner_title("Before").await;
    let row = t.back_up().await;
    let id = row["id"].as_str().unwrap().to_owned();

    // After the backup: another banner, a new user, a deleted one, and a
    // session the backup does not know.
    t.set_banner_title("After").await;
    let eva_id = t.env.add_user("eva@example.com", Role::User).await;
    let reply = t
        .admin(Method::DELETE, &format!("/users/{}", t.max_id), None)
        .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    let lea = t.env.session_for("lea@example.com").await;

    // Only in maintenance mode.
    let entries = t.env.count("audit_log").await;
    let reply = t.restore(&id).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(reply.error(), "maintenance_required");
    assert_eq!(t.env.count("audit_log").await, entries, "no entry");
    t.maintenance(true).await;

    let reply = t.restore(&id).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["backups"], json!([row]));

    assert_eq!(t.banner_title().await, "Before");
    // Deletion is final; a user created since counts as deleted.
    let (users, deleted): (Vec<String>, Vec<String>) = t
        .env
        .sql(|c| {
            let users = c
                .prepare("SELECT email FROM users ORDER BY email")?
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            let deleted = c
                .prepare("SELECT sub FROM deleted_users ORDER BY sub")?
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            Ok((users, deleted))
        })
        .await;
    assert_eq!(users, ["anna@example.com", "lea@example.com"]);
    let mut expected = vec![t.max_id.clone(), eva_id];
    expected.sort();
    assert_eq!(deleted, expected);
    // Anna's session stays, Lea's (not in the backup) is gone.
    let reply = t.admin(Method::GET, "/admin/backups", None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let reply = t.env.as_user(&lea, Method::GET, "/session", None).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.body);
    // Maintenance mode stays on, the audit log keeps everything since.
    let mode = t
        .admin(Method::GET, "/admin/maintenance", None)
        .await
        .json();
    assert_eq!(mode["on"], true);
    let actions = t.env.audit_actions().await;
    for action in ["users.remove", "maintenance.on"] {
        assert!(
            actions.contains(&action.to_owned()),
            "{action}: {actions:?}"
        );
    }
    assert_eq!(actions.last().map(String::as_str), Some("backups.restore"));
    let page = t.admin(Method::GET, "/admin/audit", None).await.json();
    assert_eq!(page["entries"][0]["act"], " restored a backup");
    assert!(
        page["entries"][0]["meta"]
            .as_str()
            .unwrap()
            .ends_with(" UTC")
    );

    // The backup is still there, and restores again.
    let reply = t.restore(&id).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
}

/// Packs a fresh database with `secrets` into the backup directory under a
/// regular name; returns its ID.
fn foreign_backup(t: &Team, secrets: &SecretKey) -> String {
    let source = tempfile::tempdir().unwrap();
    drop(db::open(source.path()).unwrap());
    let id = "01KB0000000000000000000000";
    let name = format!("roedy-hub-20261127T030000Z-manual-{id}.tar.gz");
    std::fs::create_dir_all(t.dir()).unwrap();
    archive::write(
        &db::db_path(source.path()),
        &archive::Manifest::new(Timestamp::now(), false, 1),
        secrets,
        &t.dir().join(name),
    )
    .unwrap();
    id.to_owned()
}

#[tokio::test]
async fn only_backups_of_this_instance_restore() {
    let t = team().await;
    t.maintenance(true).await;
    let entries = t.env.count("audit_log").await;

    let other = foreign_backup(&t, &SecretKey::random().unwrap());
    let reply = t.restore(&other).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(reply.error(), "backup_other_key");
    std::fs::remove_dir_all(t.dir()).unwrap();

    // Changed after it was packed: the MAC no longer fits.
    let id = foreign_backup(&t, &t.env.state.secrets);
    let file = std::fs::read_dir(t.dir())
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let source = tempfile::tempdir().unwrap();
    let database = source.path().join("db");
    let manifest = archive::read(&file, &database, &t.env.state.secrets).unwrap();
    let mut forged = serde_json::to_value(&manifest).unwrap();
    forged["schema"] = json!(0);
    archive::pack(
        &file,
        &[
            ("manifest.json", forged.to_string().as_bytes()),
            (db::DB_FILE, &std::fs::read(&database).unwrap()),
        ],
    )
    .unwrap();
    let reply = t.restore(&id).await;
    assert_eq!(
        reply.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        reply.body
    );
    assert_eq!(reply.error(), "backup_unverified");

    std::fs::write(&file, b"not a backup").unwrap();
    let reply = t.restore(&id).await;
    assert_eq!(
        reply.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        reply.body
    );
    assert_eq!(reply.error(), "backup_invalid");

    let reply = t.restore("01KA0000000000000000000000").await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    assert_eq!(t.env.count("audit_log").await, entries, "no entries");
    assert_eq!(t.env.count("users").await, 2, "nothing changed");
    // The refusals are typed for the API.
    assert_eq!(
        Refused::OtherKey.to_string(),
        "backup with a different instance key"
    );
}
