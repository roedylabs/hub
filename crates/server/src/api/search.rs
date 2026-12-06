//! `GET search/<slug>?q=&entry=`: the hits of one app, or of one of its
//! entries, for the search across apps on the home page
//! (docs/app-contract.md › Browser API of the hub, › Search). The web app
//! asks every app and entry with `"search": true` in `GET apps` in parallel
//! and shows each group as soon as it arrives.
//!
//! The hub asks the app `GET <internal address>/<slug>/_roedy/v1/search?q=&limit=`
//! (with `&entry=<id>` for an entry) with the user's identity, as the
//! gateway would forward it, and gives it [`TIMEOUT`] to answer. Hits that
//! break the rules are left out (see `roedy_hub_contract::search`); `url` is
//! the hit's path below the app's prefix. An app the user cannot open, one
//! switched off or pending, and one whose manifest names no `search` for
//! what is asked – the app without `entry`, else that entry – is `404
//! not_found`; one that is offline, does not answer in time or answers with
//! anything but `200` and the answer's shape is `503 app_unavailable` – the
//! page then names it below the hits.

use std::{sync::LazyLock, time::Duration};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::get,
};
use roedy_hub_contract::{
    IDENTITY_HEADER,
    search::{self, Answer},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::ApiError;
use crate::{
    app::AppState,
    apps,
    auth::CurrentUser,
    db::{
        self,
        repo::{
            app_access,
            apps::{Health, Status},
        },
    },
    identity::Subject,
    settings,
};

/// How long the hub waits for an app's answer.
pub const TIMEOUT: Duration = Duration::from_secs(3);
/// Hits per app: the home page shows three and "n more in the app".
pub const LIMIT: usize = 3;
/// Largest answer read from an app.
const MAX_ANSWER_BYTES: usize = 256 * 1024;

static CLIENT: LazyLock<Option<reqwest::Client>> = LazyLock::new(|| {
    apps::client_with(TIMEOUT, TIMEOUT)
        .inspect_err(|error| tracing::error!("search client not created: {error:#}"))
        .ok()
});

pub fn routes() -> Router<AppState> {
    Router::new().route("/search/{slug}", get(search_app))
}

#[derive(Deserialize)]
struct SearchQuery {
    #[serde(default)]
    q: String,
    /// An entry of the app (`entries` in its manifest).
    entry: Option<String>,
}

fn unavailable() -> ApiError {
    ApiError::rejected(StatusCode::SERVICE_UNAVAILABLE, "app_unavailable")
}

/// `200 {"results": [{"title", "detail"?, "url", "icon"?, "initials"?}], "total"}`;
/// `422 invalid` for an empty or too long `q`.
async fn search_app(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path(slug): Path<String>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<Value>, ApiError> {
    let q = query.q.trim().to_owned();
    if q.is_empty() || q.chars().count() > search::MAX_QUERY_CHARS {
        let mut fields = serde_json::Map::new();
        let code = if q.is_empty() { "required" } else { "too_long" };
        fields.insert("q".into(), json!({ "code": code }));
        return Err(ApiError::invalid(fields));
    }
    let app = state
        .apps
        .get(&slug)
        .filter(|app| app.status == Status::Paired && app.enabled)
        .filter(|app| {
            app.manifest.as_ref().is_some_and(|m| match &query.entry {
                None => m.search.is_some(),
                Some(id) => m.entry(id).is_some_and(|entry| entry.search.is_some()),
            })
        })
        .ok_or(ApiError::NotFound)?;
    let user_id = user.id.clone();
    let app_slug = app.slug.clone();
    let (role, locale) = db::call(&state.db, move |conn| {
        let role = app_access::of_user(conn, &user_id)?.remove(&app_slug);
        Ok((role, settings::lang_of(conn, &user_id)?))
    })
    .await?;
    let role = role.ok_or(ApiError::NotFound)?;
    if app.health != Some(Health::Online) {
        return Err(unavailable());
    }
    let subject = Subject::new(&user, role, locale);
    let token = state
        .identities
        .issue(&state.keys, &app.slug, &subject, jiff::Timestamp::now())
        .map_err(ApiError::Internal)?;
    let client = CLIENT.as_ref().ok_or_else(unavailable)?;
    let mut url = url::Url::parse(&format!(
        "{}/{}{}",
        app.internal_url.as_str().trim_end_matches('/'),
        app.slug,
        search::PATH
    ))
    .map_err(|error| ApiError::Internal(error.into()))?;
    url.query_pairs_mut()
        .append_pair("q", &q)
        .append_pair("limit", &LIMIT.to_string());
    if let Some(entry) = &query.entry {
        url.query_pairs_mut().append_pair("entry", entry);
    }
    let answer = async {
        let mut response = client
            .get(url)
            .header(IDENTITY_HEADER, token.as_ref())
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|error| format!("not reached: {error}"))?;
        if response.status() != reqwest::StatusCode::OK {
            return Err(format!("answered {}", response.status()));
        }
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| format!("answer not read: {error}"))?
        {
            if body.len() + chunk.len() > MAX_ANSWER_BYTES {
                return Err("answer too large".to_owned());
            }
            body.extend_from_slice(&chunk);
        }
        let value: Value =
            serde_json::from_slice(&body).map_err(|_| "answer is no JSON".to_owned())?;
        Answer::parse(&value, LIMIT).ok_or_else(|| "answer has no results".to_owned())
    };
    let answer = match tokio::time::timeout(TIMEOUT, answer).await {
        Ok(Ok(answer)) => answer,
        Ok(Err(error)) => {
            tracing::info!(slug = app.slug, error, "search not answered");
            return Err(unavailable());
        }
        Err(_) => {
            tracing::info!(slug = app.slug, "search not answered in time");
            return Err(unavailable());
        }
    };
    let results: Vec<Value> = answer
        .results
        .into_iter()
        .map(|hit| {
            json!({
                "title": hit.title,
                "detail": hit.detail,
                "url": format!("/{}{}", app.slug, hit.path),
                "icon": hit.icon,
                "initials": hit.initials,
            })
        })
        .collect();
    Ok(Json(json!({ "results": results, "total": answer.total })))
}
