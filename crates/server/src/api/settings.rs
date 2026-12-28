//! Per-user settings: language and appearance (`crate::settings`).
//!
//! - `GET settings`: `{id, version, settings}` with all fields; `id` is the
//!   account they belong to. Without stored settings the defaults with
//!   version 0.
//! - `PUT settings` (`{id, version, settings}`): takes over the given fields,
//!   the others stay, and answers as `GET`. `id` is the account the change was
//!   made in: if the session belongs to another one by now (another tab signed
//!   in someone else), 409 `account_mismatch`, before anything else is looked
//!   at. Without it the change is for whoever asks, as with an access token,
//!   which never changes its account. `version` is the version the change is
//!   based on; if another one applies by now (second tab, other device), 409
//!   `version_conflict` with the current state (`version`, `settings`), so the
//!   client can apply its change to it again. Unknown fields and values the
//!   hub does not offer are 422 `invalid` with `fields` (`settings.<field>`:
//!   `unknown` or `invalid`), and nothing changes. If nothing changes, the
//!   version stays too – unless the stored document contains something this
//!   version ignores; then it is rewritten. A change is recorded in the audit
//!   log (`settings.change` with the changed fields as `keys`); changes from
//!   the same browser within [`MERGE_MINUTES`] of the first merge into its
//!   entry, so the user's own log shows "Colour scheme changed" once, not for
//!   every click. A change made with an access token has no browser and is
//!   always an entry of its own.
//!
//! Taken over from Roedy Mail (`crates/server/src/api/settings.rs`) without
//! the default mail account and "clear local data".

use axum::{Json, Router, extract::State, http::StatusCode, routing::get};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::{ApiError, FieldErrors, JsonBody};
use crate::{
    app::AppState,
    auth::CurrentUser,
    db::{
        self,
        repo::{
            audit_log::{self, Category, Entry},
            sessions,
        },
    },
    settings::{self, Rejected, Settings, Stored},
};

/// Changes of the settings within this many minutes are one entry of the log.
pub const MERGE_MINUTES: u32 = 10;

/// Fields that differ between two versions of the settings, in their order.
fn changed_keys(before: &Settings, after: &Settings) -> anyhow::Result<Vec<String>> {
    let (Value::Object(before), Value::Object(after)) =
        (serde_json::to_value(before)?, serde_json::to_value(after)?)
    else {
        return Ok(Vec::new());
    };
    Ok(after
        .iter()
        .filter(|(key, value)| before.get(*key) != Some(*value))
        .map(|(key, _)| key.clone())
        .collect())
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/settings", get(get_settings).put(put_settings))
}

/// The settings `stored` of the account `id`, as `GET` and `PUT` answer.
fn stored_json(id: &str, stored: &Stored) -> anyhow::Result<Value> {
    Ok(json!({
        "id": id,
        "version": stored.version,
        "settings": serde_json::to_value(&stored.settings)?,
    }))
}

async fn get_settings(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let id = user.id.clone();
    let stored = db::call(&state.db, move |conn| settings::load(conn, &user.id)).await?;
    Ok(Json(stored_json(&id, &stored)?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PutBody {
    /// The account the change was made in (its ID): if the session belongs to
    /// another account by now – another tab signed in someone else –, nothing
    /// is stored: 409 `account_mismatch`.
    id: Option<String>,
    version: i64,
    settings: Map<String, Value>,
}

enum Outcome {
    Saved(Stored),
    Conflict(Stored),
    Invalid(FieldErrors),
    SessionEnded,
}

async fn put_settings(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    JsonBody(body): JsonBody<PutBody>,
) -> Result<Json<Value>, ApiError> {
    if body.id.as_ref().is_some_and(|id| *id != user.id) {
        return Err(ApiError::rejected(StatusCode::CONFLICT, "account_mismatch"));
    }
    let id = user.id.clone();
    let outcome = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        // Revoked meanwhile (e.g. "Sign out all others" on another device).
        if !sessions::holds(&tx, &user.id, &user.session_id)? {
            return Ok(Outcome::SessionEnded);
        }
        let current = settings::load(&tx, &user.id)?;
        let next = match current.settings.apply(&body.settings) {
            Ok(next) => next,
            Err(Rejected(fields)) => {
                let mut inner = FieldErrors::default();
                for (field, code) in fields {
                    inner.code(&field, code);
                }
                let mut errors = FieldErrors::default();
                errors.nest("settings", inner);
                return Ok(Outcome::Invalid(errors));
            }
        };
        if body.version != current.version {
            return Ok(Outcome::Conflict(current));
        }
        if next == current.settings && !current.rewrite {
            return Ok(Outcome::Saved(current));
        }
        // Read in the same transaction, so the version still applies.
        settings::save(&tx, &user.id, current.version, &next)?
            .ok_or_else(|| anyhow::anyhow!("settings version has changed"))?;
        let mut keys = changed_keys(&current.settings, &next)?;
        if !keys.is_empty() {
            // From the same browser within the minutes: added to that entry,
            // which keeps its time and device.
            if let Some((id, details)) = audit_log::recent_own(
                &tx,
                &user.id,
                &user.session_id,
                "settings.change",
                MERGE_MINUTES,
            )? {
                let earlier = details
                    .as_ref()
                    .and_then(|d| d.get("keys"))
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .filter(|key| !keys.iter().any(|k| k == key))
                    .map(str::to_owned)
                    .collect::<Vec<_>>();
                keys.splice(0..0, earlier);
                audit_log::set_details(&tx, id, &json!({ "keys": keys }))?;
            } else {
                audit_log::insert(
                    &tx,
                    &Entry::new(Category::Settings, "settings.change")
                        .actor(&user)
                        .target(&user.id)
                        .details(json!({ "keys": keys })),
                )?;
            }
        }
        let saved = settings::load(&tx, &user.id)?;
        tx.commit()?;
        Ok(Outcome::Saved(saved))
    })
    .await?;
    match outcome {
        Outcome::Saved(stored) => Ok(Json(stored_json(&id, &stored)?)),
        Outcome::Conflict(current) => {
            let settings = serde_json::to_value(&current.settings).map_err(anyhow::Error::from)?;
            Err(ApiError::rejected(StatusCode::CONFLICT, "version_conflict")
                .with("version", current.version)
                .with("settings", settings))
        }
        Outcome::Invalid(errors) => Err(errors.into_error()),
        Outcome::SessionEnded => Err(ApiError::Unauthorized),
    }
}
