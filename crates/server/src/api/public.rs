//! `GET public/config`: what the web app needs before any sign-in – sign-in,
//! setup, invitation and error pages. Readable without a session; so nothing
//! here concerns administrators only.
//!
//! - `setup_required`: setup is pending (no administrator yet).
//! - `system_mail_configured`: a sending account for system mails is stored
//!   (Administration › Email). Without one "Forgot password" sends no link
//!   and a new invitation reaches the person only through an administrator.
//! - `maintenance`: `null` while maintenance mode is off, else as in `GET
//!   notices` (`api::notices`) – the sign-in, the maintenance page and the
//!   gateway's error page show it.
//! - `source`: where the source code of this hub is (`ROEDY_SOURCE_URL`) and
//!   under which licence, `{"url", "license"}` as an app names its own in its
//!   manifest. Every user finds it under Account › General.
//!
//! Taken over from Roedy Mail (`crates/server/src/api/public.rs`) without
//! the banner (`GET notices` has it, for the frame), version, update hint,
//! name and organization: the hub's name is fixed, "Roedy Hub".

use axum::{Json, Router, extract::State, routing::get};
use serde_json::{Value, json};

use super::{ApiError, notices};
use crate::{app::AppState, db, db::repo::users, mailer::system_mail};

pub fn routes() -> Router<AppState> {
    Router::new().route("/public/config", get(config))
}

async fn config(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let (admin_exists, system_mail) = db::call(&state.db, |conn| {
        Ok((
            users::admin_exists(conn)?,
            system_mail::is_configured(conn)?,
        ))
    })
    .await?;
    Ok(Json(json!({
        "setup_required": !admin_exists,
        "system_mail_configured": system_mail,
        "maintenance": notices::maintenance(&state.instance.maintenance(), false, jiff::Timestamp::now()),
        "source": &*state.source,
    })))
}
