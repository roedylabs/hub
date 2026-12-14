//! Administration › Audit log through the API: several categories at once
//! (`cat=login,users`), `total` next to the hit counts, and the export with
//! the same filters. Texts, paging, the search's limit and the retention are
//! tested in `admin.rs`.

mod common;

use axum::http::{Method, StatusCode};
use common::{Env, Reply, env};
use roedy_hub_server::db::repo::users::Role;
use serde_json::{Value, json};

/// A signed-in administrator over a log of four entries, newest first:
/// settings (the retention, now a year), users (`max` suspended) and the
/// two sign-ins (login).
struct Admin {
    env: Env,
    session: String,
}

async fn admin() -> Admin {
    let env = env().await;
    env.add_user("anna@example.com", Role::Admin).await;
    let max = env.add_user("max@example.com", Role::User).await;
    let session = env.session_for("anna@example.com").await;
    env.session_for("max@example.com").await;
    let admin = Admin { env, session };
    let reply = admin
        .call(Method::POST, &format!("/users/{max}/lock"), None)
        .await;
    assert!(reply.status.is_success(), "{}", reply.body);
    let reply = admin
        .call(
            Method::PUT,
            "/admin/audit/retention",
            Some(json!({ "days": 365 })),
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    admin
}

impl Admin {
    async fn call(&self, method: Method, path: &str, body: Option<Value>) -> Reply {
        self.env.as_user(&self.session, method, path, body).await
    }

    /// The page of the audit log for `query` (`?…`).
    async fn page(&self, query: &str) -> Value {
        let reply = self
            .call(Method::GET, &format!("/admin/audit{query}"), None)
            .await;
        assert_eq!(reply.status, StatusCode::OK, "{query}: {}", reply.body);
        reply.json()
    }

    /// The categories of the entries on the page for `query`.
    async fn cats(&self, query: &str) -> Vec<String> {
        cats(&self.page(query).await)
    }

    /// The details of each export so far (`{"count": n}`).
    async fn exports(&self) -> Vec<String> {
        self.env
            .sql(|conn| {
                conn.prepare(
                    "SELECT coalesce(details, '') FROM audit_log \
                     WHERE action = 'audit.export' ORDER BY id",
                )?
                .query_map([], |row| row.get(0))?
                .collect()
            })
            .await
    }
}

fn cats(page: &Value) -> Vec<String> {
    page["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["cat"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn several_categories_at_once() {
    let admin = admin().await;
    let page = admin.page("?cat=login,users").await;
    assert_eq!(cats(&page), ["users", "login", "login"]);
    assert_eq!(
        page["counts"],
        json!({ "all": 4, "login": 2, "users": 1, "apps": 0, "settings": 1, "system": 0 }),
        "the counts do not follow the categories"
    );
    assert_eq!(page["total"], 4);
    assert_eq!(
        admin.cats("?cat=users,login,users").await,
        ["users", "login", "login"],
        "in any order, also twice"
    );
    assert_eq!(
        admin.cats("?cat=settings,users").await,
        ["settings", "users"]
    );
    assert!(admin.cats("?cat=apps,system").await.is_empty());
    let everything = admin.cats("").await;
    assert_eq!(everything, ["settings", "users", "login", "login"]);
    assert_eq!(
        admin.cats("?cat=login,users,apps,settings,system").await,
        everything,
        "all of them filter nothing"
    );

    // The pages stay within the categories.
    let first = admin.page("?cat=login,users&limit=2").await;
    assert_eq!(cats(&first), ["users", "login"]);
    let next = first["next"].as_i64().unwrap();
    let rest = admin
        .page(&format!("?cat=login,users&limit=2&before={next}"))
        .await;
    assert_eq!(cats(&rest), ["login"]);
    assert!(rest["next"].is_null());

    // A search too, and its counts follow the search alone.
    assert_eq!(
        admin.cats("?q=suspended&cat=users,settings").await,
        ["users"]
    );
    let found = admin.page("?q=suspended&cat=login,settings").await;
    assert!(cats(&found).is_empty());
    assert_eq!(found["counts"]["all"], 1);
    assert_eq!(found["counts"]["users"], 1);
}

#[tokio::test]
async fn one_category_as_before() {
    let admin = admin().await;
    let page = admin.page("?cat=users").await;
    assert_eq!(cats(&page), ["users"]);
    assert_eq!(page["counts"]["all"], 4);
    assert_eq!(page["total"], 4);
    assert_eq!(admin.cats("?cat=").await.len(), 4, "an empty one is none");
    let found = admin.page("?q=sign-in&cat=login").await;
    assert_eq!(cats(&found), ["login", "login"]);
}

#[tokio::test]
async fn total_counts_every_entry_kept_whatever_the_filters() {
    let admin = admin().await;
    let page = admin.page("").await;
    assert_eq!(page["total"], 4);
    assert_eq!(page["counts"]["all"], 4);

    let found = admin.page("?q=suspended").await;
    assert_eq!(found["counts"]["all"], 1);
    assert_eq!(found["total"], 4, "whatever the search");
    let none = admin.page("?q=nobody").await;
    assert!(cats(&none).is_empty());
    assert_eq!(none["counts"]["all"], 0);
    assert_eq!(none["total"], 4);
    assert_eq!(
        admin.page("?cat=apps").await["total"],
        4,
        "whatever the categories"
    );
    let future = admin.page("?from=2999-01-01T00:00:00Z").await;
    assert_eq!(future["counts"]["all"], 0);
    assert_eq!(future["total"], 4, "whatever the time range");

    // Only what the retention keeps: the first sign-in, older than a year,
    // is gone even before the cleanup.
    admin
        .env
        .sql(|conn| {
            conn.execute(
                "UPDATE audit_log SET at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-400 days') \
                 WHERE id = (SELECT min(id) FROM audit_log)",
                [],
            )
        })
        .await;
    let page = admin.page("").await;
    assert_eq!(page["total"], 3);
    assert_eq!(page["counts"]["all"], 3);
}

#[tokio::test]
async fn export_takes_several_categories() {
    let admin = admin().await;
    let reply = admin
        .call(Method::POST, "/admin/audit/export?cat=login,users", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let lines: Vec<&str> = reply.body.split("\r\n").collect();
    assert_eq!(
        lines.len(),
        5,
        "the head, three entries and the final line break"
    );
    let categories: Vec<&str> = lines[1..4]
        .iter()
        .map(|line| line.split(';').nth(1).unwrap())
        .collect();
    assert_eq!(categories, [r#""Users""#, r#""Sign-in""#, r#""Sign-in""#]);
    assert_eq!(admin.exports().await, [r#"{"count":3}"#]);

    // One category as before: the first export is the system's only entry,
    // and with the second one the log holds six.
    let reply = admin
        .call(Method::POST, "/admin/audit/export?cat=system", None)
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body.split("\r\n").count(), 3, "{}", reply.body);
    assert_eq!(admin.exports().await, [r#"{"count":3}"#, r#"{"count":1}"#]);
    assert_eq!(admin.page("").await["total"], 6);
}

#[tokio::test]
async fn an_unknown_category_is_refused() {
    let admin = admin().await;
    for query in [
        "?cat=nope",
        "?cat=login,Sign-in",
        "?cat=login,%20users",
        "?cat=login&cat=users",
    ] {
        let reply = admin
            .call(Method::GET, &format!("/admin/audit{query}"), None)
            .await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{query}");
        assert_eq!(reply.error(), "bad_request", "{query}");
        let reply = admin
            .call(Method::POST, &format!("/admin/audit/export{query}"), None)
            .await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "export {query}");
    }
    assert!(admin.exports().await.is_empty(), "nothing was exported");
}
