//! `GET admin/apps/:slug/licenses`: the licences of what an app ships, for
//! the app's page in Administration › Apps (docs/app-contract.md § 7.3).
//!
//! The hub asks the app `GET <internal address>/<slug>/_roedy/v1/licenses`
//! and passes the list on as it is; the page checks it (`parseLicenseList` in
//! `packages/ui`). Not through the gateway: that turns an administrator
//! without access to the app away, and everybody once it is switched off.
//! Nor does the last health check count: somebody has just asked, and it may
//! be out of date.
//!
//! An app that is unknown, pending or names no `licenses` in its manifest is
//! `404 not_found`; one that is not reached, takes longer than [`TIMEOUT`]
//! or answers with anything but `200` and at most [`licenses::MAX_LEN`]
//! bytes is `503 app_unavailable`. The hub reads the whole list before it
//! answers: broken off halfway, it would look like a lost connection to the
//! hub.

use std::{sync::LazyLock, time::Duration};

use axum::{
    Router,
    extract::{Path, State},
    http::{StatusCode, header},
    response::IntoResponse,
    routing::get,
};
use roedy_hub_contract::licenses;

use super::ApiError;
use crate::{app::AppState, apps, auth::AdminUser, db::repo::apps::Status};

/// How long the hub waits for the list.
const TIMEOUT: Duration = Duration::from_secs(10);
/// How long it waits for the connection: an app that is not running is named
/// soon.
const CONNECT: Duration = Duration::from_secs(3);

static CLIENT: LazyLock<Option<reqwest::Client>> = LazyLock::new(|| {
    apps::client_with(CONNECT, TIMEOUT)
        .inspect_err(|error| tracing::error!("licence client not created: {error:#}"))
        .ok()
});

pub fn routes() -> Router<AppState> {
    Router::new().route("/admin/apps/{slug}/licenses", get(of_app))
}

fn unavailable() -> ApiError {
    ApiError::rejected(StatusCode::SERVICE_UNAVAILABLE, "app_unavailable")
}

async fn of_app(
    State(state): State<AppState>,
    _: AdminUser,
    Path(slug): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let app = state
        .apps
        .get(&slug)
        .filter(|app| app.status == Status::Paired)
        .filter(|app| app.manifest.as_ref().is_some_and(|m| m.licenses.is_some()))
        .ok_or(ApiError::NotFound)?;
    let request = CLIENT
        .as_ref()
        .ok_or_else(unavailable)?
        .get(app.internal(licenses::PATH))
        .header(reqwest::header::ACCEPT, "application/json");
    let list = apps::ask(request, licenses::MAX_LEN)
        .await
        .map_err(|error| {
            tracing::info!(slug = app.slug, error, "licences not answered");
            unavailable()
        })?;
    Ok(([(header::CONTENT_TYPE, "application/json")], list))
}
