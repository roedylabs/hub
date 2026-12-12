//! Administration › Security.
//!
//! - `GET admin/security`, `PUT admin/security`
//!   (`{mfa_required: none|admins|all}`): who must use multi-factor
//!   authentication (`auth::policy`; administrators until it is changed).
//!   Saved at once, recorded as `security.mfa_required` (category settings)
//!   with the old and the new value; without a change nothing.
//!
//! The accounts a choice would send to set up an authenticator app are not
//! part of the answer: `GET admin/users` has each account's role, status and
//! `mfa`.

use axum::{Json, Router, extract::State, routing::get};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::{ApiError, JsonBody, invites::admin_holds};
use crate::{
    app::AppState,
    auth::{
        AdminUser,
        policy::{self, MfaRequired},
    },
    client_ip::ClientIp,
    db::{
        self,
        repo::audit_log::{self, Category, Entry},
    },
};

pub fn routes() -> Router<AppState> {
    Router::new().route("/admin/security", get(get_security).put(put_security))
}

/// Who must use multi-factor authentication.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Security {
    mfa_required: MfaRequired,
}

async fn get_security(
    State(state): State<AppState>,
    _: AdminUser,
) -> Result<Json<Security>, ApiError> {
    let mfa_required = db::call(&state.db, |conn| policy::load(conn)).await?;
    Ok(Json(Security { mfa_required }))
}

/// The choice; the audit log records the old and the new value
/// (`security.mfa_required`), without a change nothing.
async fn put_security(
    State(state): State<AppState>,
    AdminUser(user): AdminUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<Security>,
) -> Result<Json<Security>, ApiError> {
    let new = body.mfa_required;
    db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if let Err(error) = admin_holds(&tx, &user)? {
            return Ok(Err(error));
        }
        let old = policy::load(&tx)?;
        if old != new {
            policy::store(&tx, new)?;
            audit_log::insert(
                &tx,
                &Entry::new(Category::Settings, "security.mfa_required")
                    .actor(&user)
                    .ip(ip.0)
                    .details(json!({ "from": old.as_str(), "to": new.as_str() })),
            )?;
            tx.commit()?;
        }
        Ok(Ok(()))
    })
    .await??;
    Ok(Json(Security { mfa_required: new }))
}
