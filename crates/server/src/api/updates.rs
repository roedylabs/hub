//! Administration › Updates (docs/ops.md › Update check).
//!
//! - `GET admin/updates`: whether the check is on, its interval, the last
//!   and the next check, and per item – the hub, then the paired apps – the
//!   installed version, the source from the manifest, the newest version
//!   found with its release notes, and why the last check failed
//!   ([`updates::View`]). Reads only the database.
//! - `POST admin/updates/check`: "Check now" – asks every source at once
//!   and returns the same view; `409 updates_off` with
//!   `ROEDY_UPDATE_CHECK=off`. Recorded as `updates.check`.
//!
//! Taken over from Roedy Mail (`crates/server/src/api/updates.rs`) without
//! the schedule, the display setting and the token.

use std::time::Duration;

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use jiff::Timestamp;

use super::ApiError;
use crate::{
    app::AppState,
    auth::AdminUser,
    client_ip::ClientIp,
    db::{
        self,
        repo::audit_log::{self, Category, Entry},
    },
    rate_limit::{Key, Policy},
    updates::{self, View},
};

/// "Check now" per administrator: enough for the page, too few to use up
/// GitHub's limit for anonymous requests.
const CHECK: Policy = Policy::rate("updates.check", 10, Duration::from_secs(10 * 60));

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/admin/updates", get(show))
        .route("/admin/updates/check", post(check))
}

async fn load(state: &AppState) -> Result<View, ApiError> {
    let updates = state.updates.clone();
    Ok(db::call(&state.db, move |conn| {
        updates::view(conn, &updates, Timestamp::now())
    })
    .await?)
}

async fn show(State(state): State<AppState>, _: AdminUser) -> Result<Json<View>, ApiError> {
    Ok(Json(load(&state).await?))
}

async fn check(
    State(state): State<AppState>,
    AdminUser(user): AdminUser,
    ip: ClientIp,
) -> Result<Json<View>, ApiError> {
    if !state.updates.enabled {
        return Err(ApiError::rejected(StatusCode::CONFLICT, "updates_off"));
    }
    state.limiter.acquire(&CHECK, Key::User(user.id.clone()))?;
    updates::check(&state, true).await?;
    db::call(&state.db, move |conn| {
        audit_log::insert(
            conn,
            &Entry::new(Category::System, "updates.check")
                .actor(&user)
                .ip(ip.0),
        )?;
        Ok(())
    })
    .await?;
    Ok(Json(load(&state).await?))
}
