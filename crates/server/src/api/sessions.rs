//! Signed-in devices under Settings › Security.
//!
//! - `GET auth/sessions`: valid sessions, the current one first, then the
//!   most recently active. Per session the device ("Firefox on Linux"), the
//!   kind for the icon, the place at sign-in (GeoIP, in the account's
//!   language), the shortened IP address, start and last activity; with
//!   `place_sources`, whom to credit for the places shown (each place
//!   carries its database's credit, `geoip::Credit`).
//! - `DELETE auth/sessions/:id`: signs out one session; the own one like
//!   "Sign out" (cookie cleared).
//! - `POST auth/sessions/revoke-others`: "Sign out all others", returns the
//!   count (`sessions_ended`).
//!
//! "Undo" in the page's toast waits in the client before it sends the
//! request; here it takes effect immediately.
//!
//! Taken over from Roedy Mail (`crates/server/src/api/sessions.rs`) without
//! the installed app; the IP address also when there is a place.

use std::net::IpAddr;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{IntoResponse as _, Response},
    routing::{delete, get, post},
};
use serde_json::{Value, json};

use super::{ApiError, auth};
use crate::{
    app::AppState,
    auth::{CurrentUser, device::Device, session},
    client_ip::ClientIp,
    db::{
        self,
        repo::{
            self,
            audit_log::{self, Category, Entry},
            events::Reason,
            sessions,
        },
    },
    geoip,
    settings::{self, Language},
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/sessions", get(list))
        .route("/auth/sessions/{id}", delete(revoke))
        .route("/auth/sessions/revoke-others", post(revoke_others))
}

/// A signed-in device as `GET auth/sessions` lists it (also in the copy of
/// the account's data, there without `current`).
pub(crate) fn session_json(listed: &sessions::Listed, current: bool, lang: Language) -> Value {
    let device = Device::parse(listed.user_agent.as_deref());
    let ip = listed
        .ip
        .as_deref()
        .and_then(|ip| ip.parse().ok())
        .map(short_ip);
    json!({
        "id": listed.id,
        "current": current,
        "device": device.label(lang),
        "device_type": device.kind.as_str(),
        "place": listed.place.as_ref().map(|place| place.name(lang)),
        "ip": ip,
        "created_at": listed.created_at,
        "last_seen_at": listed.last_seen_at,
    })
}

async fn list(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let id = user.id.clone();
    let (mut listed, lang) = db::call(&state.db, move |conn| {
        Ok((sessions::list(conn, &id)?, settings::lang_of(conn, &id)?))
    })
    .await?;
    // The current one first, the rest stay sorted by last activity.
    listed.sort_by_key(|s| s.id != user.session_id);
    let sessions: Vec<Value> = listed
        .iter()
        .map(|s| session_json(s, s.id == user.session_id, lang))
        .collect();
    Ok(Json(json!({
        "sessions": sessions,
        "place_sources": geoip::credits(listed.iter().filter_map(|s| s.place.as_ref())),
    })))
}

/// "Sign out" for one device. The own session ends like with
/// `auth/logout`; someone else's, an expired or an already ended one is 404.
async fn revoke(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let current = id == user.session_id;
    let ended = id.clone();
    let revoked = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        // As with "Sign out all others": only from a still valid session
        // (the list shows only valid ones).
        if !sessions::is_valid(&tx, &user.id, &user.session_id)? {
            return Ok(Err(ApiError::Unauthorized));
        }
        if current {
            auth::end_own_session(&tx, &user, ip)?;
        } else {
            if !sessions::is_valid(&tx, &user.id, &id)? {
                return Ok(Err(ApiError::NotFound));
            }
            sessions::delete(&tx, &user.id, &id, Reason::Revoked)?;
            audit_log::insert(
                &tx,
                &Entry::new(Category::Login, "auth.session_revoke")
                    .actor(&user)
                    .ip(ip.0)
                    .target(&id),
            )?;
        }
        tx.commit()?;
        Ok(Ok(()))
    })
    .await?;
    revoked?;
    state.end_session(&ended);
    let mut response = StatusCode::NO_CONTENT.into_response();
    if current {
        response
            .headers_mut()
            .append(header::SET_COOKIE, session::clear_cookie());
    }
    Ok(response)
}

/// "Sign out all others": ends all sessions except the own one and discards
/// open links from mails (password reset, email change – one of the steps
/// `security_email` advises). If the own
/// one has ended in the meantime (e.g. through a password change on another
/// device), the request is rejected (401).
async fn revoke_others(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
) -> Result<Json<Value>, ApiError> {
    let (user_id, kept) = (user.id.clone(), user.session_id.clone());
    let ended = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if !sessions::is_valid(&tx, &user.id, &user.session_id)? {
            return Ok(None);
        }
        let ended =
            sessions::delete_for_user(&tx, &user.id, Some(&user.session_id), Reason::Revoked)?;
        repo::discard_links(&tx, &user.id)?;
        audit_log::insert(
            &tx,
            &Entry::new(Category::Login, "auth.sessions_revoke")
                .actor(&user)
                .ip(ip.0)
                .target(&user.id)
                .details(json!({ "sessions_ended": ended })),
        )?;
        tx.commit()?;
        Ok(Some(ended))
    })
    .await?
    .ok_or(ApiError::Unauthorized)?;
    state.end_user_sessions(&user_id, Some(&kept));
    Ok(Json(json!({ "sessions_ended": ended })))
}

/// Truncated IP address ("198.51.x.x"); IPv6 with the first two groups.
/// Taken over from Roedy Mail (`crates/server/src/mailer/format.rs`).
pub fn short_ip(ip: IpAddr) -> String {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, ..] = ip.octets();
            format!("{a}.{b}.x.x")
        }
        IpAddr::V6(ip) => match ip.to_ipv4_mapped() {
            Some(ip) => short_ip(IpAddr::V4(ip)),
            None => {
                let [a, b, ..] = ip.segments();
                format!("{a:x}:{b:x}:x:x:x:x:x:x")
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ip_addresses_are_shortened() {
        let short = |ip: &str| short_ip(ip.parse().unwrap());
        assert_eq!(short("198.51.100.56"), "198.51.x.x");
        assert_eq!(short("::ffff:198.51.100.56"), "198.51.x.x");
        assert_eq!(short("2001:db8:1:2::1"), "2001:db8:x:x:x:x:x:x");
    }

    #[test]
    fn sessions_show_device_and_short_ip() {
        let listed = sessions::Listed {
            id: "s1".into(),
            user_agent: Some(
                "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Safari/604.1".into(),
            ),
            ip: Some("198.51.100.56".into()),
            place: None,
            created_at: "2026-11-25T10:00:00.000Z".into(),
            last_seen_at: "2026-11-25T11:00:00.000Z".into(),
        };
        assert_eq!(
            session_json(&listed, true, Language::English),
            json!({
                "id": "s1",
                "current": true,
                "device": "Safari on iPhone",
                "device_type": "mobile",
                "place": null,
                "ip": "198.51.x.x",
                "created_at": "2026-11-25T10:00:00.000Z",
                "last_seen_at": "2026-11-25T11:00:00.000Z",
            })
        );
        let unknown = sessions::Listed {
            user_agent: None,
            ip: Some("not an address".into()),
            ..listed
        };
        let json = session_json(&unknown, false, Language::English);
        assert_eq!(json["device"], "Unknown device");
        assert_eq!(json["ip"], Value::Null);

        let placed = sessions::Listed {
            place: Some(crate::geoip::Place {
                en: "Vienna, Austria".into(),
                de: "Wien, Österreich".into(),
                by: None,
            }),
            ..unknown
        };
        assert_eq!(
            session_json(&placed, false, Language::German)["place"],
            "Wien, Österreich"
        );
        assert_eq!(
            session_json(&placed, false, Language::English)["place"],
            "Vienna, Austria"
        );
    }
}
