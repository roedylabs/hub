//! The user's own log (Account › Log, and "Recent activity" on Security):
//!
//! - `GET auth/log`: what happened in the signed-in user's account in the
//!   last 90 days (fewer when the administrators keep the audit log for a
//!   shorter time), newest first, at most [`LIMIT`] entries (`more: true`
//!   when there are more). The web app filters and counts in the browser.
//!
//! Each entry: `id`, `at`, the `action` key, its category `cat` – `in`
//! (sign-ins), `sec` (security), `prof` (profile), `set` (settings) –, the
//! details the text needs (never codes, tokens or passwords), the device
//! (`key`, `label`, `kind`) and place of the request, the shortened IP
//! address, `bad` for a blocked sign-in and `unknown` for a device that
//! never got into the account in that time.
//!
//! What an administrator did to the account (role, lock, unlock, reset of
//! the second factor, a password link) shows with `by_admin` and without the
//! administrator's name, address, device or place.

use std::collections::HashSet;

use axum::{Json, Router, extract::State, routing::get};
use rusqlite::Connection;
use serde_json::{Map, Value, json};

use super::ApiError;
use crate::{
    api::sessions::short_ip,
    app::AppState,
    auth::{CurrentUser, device::Device},
    db::{
        self,
        repo::audit_log::{self, OwnRow},
    },
    settings::{self, Language},
};

/// Days the own log reaches back (at most; the audit log's retention may be shorter).
pub const DAYS: u32 = 90;
/// Most entries in one answer.
pub const LIMIT: usize = 1000;

pub fn routes() -> Router<AppState> {
    Router::new().route("/auth/log", get(list))
}

/// Category of an action in the own log.
fn category(action: &str) -> &'static str {
    match action {
        "auth.login" | "auth.reauth" | "auth.login_failed" => "in",
        "auth.profile_change"
        | "auth.avatar_change"
        | "auth.avatar_remove"
        | "auth.email_change_request"
        | "auth.email_change_link"
        | "auth.email_change_resend"
        | "auth.email_change_confirm"
        | "auth.email_change_discard"
        | "auth.export_request"
        | "auth.export_cancel"
        | "auth.export_download"
        | "auth.export_delete"
        | "users.invite_accept" => "prof",
        "settings.change" => "set",
        _ => "sec",
    }
}

/// Details an entry's text needs; everything else stays on the server.
const DETAIL_KEYS: &[&str] = &[
    "method",
    "reason",
    "name",
    "email",
    "sessions_ended",
    "keys",
    "role",
    "device",
    "expired",
];

/// What a change of the profile names in `fields`: the text tells a new
/// avatar colour from a new name. Only these names go out, whatever else an
/// entry holds there.
const PROFILE_FIELDS: &[&str] = &["display_name", "avatar_color"];

fn details_of(row: &OwnRow) -> Value {
    let mut out = Map::new();
    if let Some(Value::Object(details)) = &row.details {
        for key in DETAIL_KEYS {
            if let Some(value) = details.get(*key) {
                out.insert((*key).to_owned(), value.clone());
            }
        }
        if let Some(Value::Array(fields)) = details.get("fields") {
            let named: Vec<&str> = fields
                .iter()
                .filter_map(Value::as_str)
                .filter(|field| PROFILE_FIELDS.contains(field))
                .collect();
            out.insert("fields".to_owned(), json!(named));
        }
    }
    Value::Object(out)
}

/// Device of an entry: a key that stays the same across languages, its name and its kind.
fn device_of(user_agent: Option<&str>, lang: Language) -> Option<(String, Value)> {
    let user_agent = user_agent?;
    let device = Device::parse(Some(user_agent));
    let key = format!(
        "{}|{}|{}",
        device.browser.unwrap_or_default(),
        device.os.unwrap_or_default(),
        device.kind.as_str()
    );
    let json = json!({ "key": key, "label": device.label(lang), "kind": device.kind.as_str() });
    Some((key, json))
}

/// The entries as the page gets them.
pub fn entries_json(rows: &[OwnRow], user_id: &str, lang: Language) -> Vec<Value> {
    // Devices that signed in or did something in the account in this time
    // are known (a session may be older than the log reaches back).
    let known: HashSet<String> = rows
        .iter()
        .filter(|row| row.action != "auth.login_failed" && !row.action.starts_with("users."))
        .filter_map(|row| device_of(row.user_agent.as_deref(), lang).map(|(key, _)| key))
        .collect();
    rows.iter()
        .map(|row| {
            let by_admin = row.action.starts_with("users.") && row.actor_id.as_deref() != Some(user_id);
            let device = if by_admin { None } else { device_of(row.user_agent.as_deref(), lang) };
            let bad = row.action == "auth.login_failed";
            let unknown = device.as_ref().is_some_and(|(key, _)| !known.contains(key));
            json!({
                "id": row.id,
                "at": row.at,
                "action": row.action,
                "cat": category(&row.action),
                "details": details_of(row),
                "device": device.map(|(_, json)| json),
                "place": if by_admin { None } else { row.place.as_ref().map(|place| place.name(lang)) },
                "ip": if by_admin { None } else { row.ip.as_deref().and_then(|ip| ip.parse().ok()).map(short_ip) },
                "by_admin": by_admin,
                "bad": bad,
                "unknown": unknown,
            })
        })
        .collect()
}

/// The own log as `GET auth/log` answers it (also in the copy of the
/// account's data).
pub(crate) fn log_json(conn: &Connection, user_id: &str) -> anyhow::Result<Value> {
    let lang = settings::lang_of(conn, user_id)?;
    let days = audit_log::keep_days(conn)?.min(DAYS);
    let mut rows = audit_log::own(conn, user_id, days, LIMIT + 1)?;
    let more = rows.len() > LIMIT;
    rows.truncate(LIMIT);
    Ok(json!({
        "days": days,
        "more": more,
        "entries": entries_json(&rows, user_id, lang),
    }))
}

async fn list(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let body = db::call(&state.db, move |conn| log_json(conn, &user.id)).await?;
    Ok(Json(body))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(action: &str, actor: &str, user_agent: Option<&str>) -> OwnRow {
        OwnRow {
            id: 1,
            at: "2026-11-30T10:00:00.000Z".into(),
            action: action.into(),
            actor_id: Some(actor.into()),
            ip: Some("203.0.113.7".into()),
            place: None,
            user_agent: user_agent.map(str::to_owned),
            details: Some(json!({ "name": "Phone", "secret": "never" })),
        }
    }

    const FIREFOX: &str = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
    const SAFARI: &str = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1";

    #[test]
    fn categories_follow_the_action() {
        assert_eq!(category("auth.login_failed"), "in");
        assert_eq!(category("auth.totp_add"), "sec");
        assert_eq!(category("auth.passkey_add"), "sec");
        assert_eq!(category("auth.passkey_remove"), "sec");
        assert_eq!(category("auth.token_create"), "sec");
        assert_eq!(category("auth.token_revoke"), "sec");
        assert_eq!(category("users.mfa_reset"), "sec");
        assert_eq!(category("users.password_link"), "sec");
        assert_eq!(category("auth.email_change_confirm"), "prof");
        assert_eq!(category("settings.change"), "set");
    }

    #[test]
    fn admins_stay_anonymous_and_unknown_devices_stand_out() {
        let rows = [
            row("auth.login", "u1", Some(FIREFOX)),
            row("auth.login_failed", "u1", Some(SAFARI)),
            row("users.role", "admin", Some(FIREFOX)),
            row("auth.totp_add", "u1", Some(FIREFOX)),
        ];
        let entries = entries_json(&rows, "u1", Language::English);
        assert_eq!(entries[0]["device"]["label"], "Firefox on Linux");
        assert_eq!(entries[0]["unknown"], false);
        assert_eq!(entries[0]["ip"], "203.0.x.x");
        // A blocked sign-in from a device that never got in.
        assert_eq!(entries[1]["bad"], true);
        assert_eq!(entries[1]["unknown"], true);
        assert_eq!(entries[1]["device"]["kind"], "mobile");
        // The administrator: no device, place or address.
        assert_eq!(entries[2]["by_admin"], true);
        assert!(entries[2]["device"].is_null());
        assert!(entries[2]["ip"].is_null());
        // Only the details the text needs.
        assert_eq!(entries[3]["details"], json!({ "name": "Phone" }));
    }

    #[test]
    fn a_profile_change_names_its_known_fields_only() {
        let details = |details: Value| {
            let mut row = row("auth.profile_change", "u1", None);
            row.details = Some(details);
            details_of(&row)
        };
        assert_eq!(
            details(json!({ "fields": ["avatar_color"] })),
            json!({ "fields": ["avatar_color"] })
        );
        assert_eq!(
            details(json!({ "fields": ["display_name", "Max Example", 7] })),
            json!({ "fields": ["display_name"] })
        );
        assert_eq!(details(json!({ "fields": "Max Example" })), json!({}));
    }
}
