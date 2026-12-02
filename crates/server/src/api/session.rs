//! `GET session`: who is signed in, for the apps' web front ends on the same
//! origin (docs/app-contract.md › Browser API of the hub). Part of the
//! contract: fields are only added within version 1. `user.avatar` is the
//! colour and photo of the user's avatar (`api::avatar`).

use axum::{Json, Router, extract::State, routing::get};
use serde_json::{Value, json};

use super::ApiError;
use super::avatar::avatar_json;
use crate::{
    app::AppState,
    auth::CurrentUser,
    db::{self, repo::avatars},
    settings,
};

pub fn routes() -> Router<AppState> {
    Router::new().route("/session", get(current))
}

/// `200` with user, session, the user's shared settings (`prefs`,
/// `settings::Stored::browser_prefs`) and the hub's links while signed in,
/// otherwise `401 unauthorized`. `locale` is the user's language (`en` or
/// `de`, for `system` the one of the last sign-in).
async fn current(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let id = user.id.clone();
    let (stored, avatar) = db::call(&state.db, move |conn| {
        Ok((settings::load(conn, &id)?, avatars::get(conn, &id)?))
    })
    .await?;
    Ok(Json(json!({
        "user": {
            "id": user.id,
            "email": user.email,
            "name": user.display_name,
            "role": user.role.as_str(),
            "locale": stored.lang.code(),
            "avatar": avatar_json(&user.id, &avatar),
        },
        "prefs": stored.browser_prefs(state.instance.branding().branding.user_accent),
        "session": { "id": user.session_id, "auth_time": user.auth_time },
        "hub": {
            "name": state.instance.name(),
            "home": "/",
            "account": "/settings",
            "admin": user.is_admin().then_some("/admin"),
            "version": env!("CARGO_PKG_VERSION"),
        },
    })))
}
