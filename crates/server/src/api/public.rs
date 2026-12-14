//! `GET public/config`: what the web app needs before any sign-in – sign-in,
//! setup, invitation and error pages. Readable without a session; so nothing
//! here concerns administrators only.
//!
//! - `name`: the hub's name (the organization's, otherwise "Roedy Hub").
//! - `org`: details of the organization like `instance::Org` (name, website,
//!   help, support, legal notice, privacy, terms of use, source code),
//!   `null` = not given.
//! - `branding`: logo and colours with the fields of `instance::Branding`;
//!   `image` is the URL of the uploaded logo (`/branding/image/…`) or
//!   `null`.
//! - `setup_required`: setup is pending (no administrator yet).
//! - `system_mail_configured`: a sending account for system mails is stored
//!   (Administration › Email). Without one "Forgot password" sends no link
//!   and a new invitation reaches the person only through an administrator.
//! - `maintenance`: `null` while maintenance mode is off, else as in `GET
//!   notices` (`api::notices`) – the sign-in, the maintenance page and the
//!   gateway's error page show it.
//!
//! Organization and branding come from `AppState::instance`, from which
//! `AppState::brand` also takes the details for mails – one source for mails
//! and web app.
//!
//! Taken over from Roedy Mail (`crates/server/src/api/public.rs`) without
//! the banner (`GET notices` has it, for the frame), version and update
//! hint.

use axum::{Json, Router, extract::State, routing::get};
use serde_json::{Value, json};

use super::{ApiError, branding, notices};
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
    let org = state.instance.org();
    let mut shown = branding::view(&state.instance.branding());
    for field in branding::ADMIN_ONLY {
        shown.remove(field);
    }
    Ok(Json(json!({
        "name": org.hub_name(),
        "org": org,
        "branding": shown,
        "setup_required": !admin_exists,
        "system_mail_configured": system_mail,
        "maintenance": notices::maintenance(&state.instance.maintenance(), false, jiff::Timestamp::now()),
    })))
}
