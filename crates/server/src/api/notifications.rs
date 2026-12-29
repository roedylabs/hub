//! Notifications at the bell (docs/app-contract.md › Browser API of the hub;
//! the bell of the hub's frame and the hub's web app use them):
//!
//! - `GET notifications?before=<id>&limit=<n>`: the newest visible ones,
//!   texts in the user's language, with the sending app (`null`: the hub),
//!   `unread`, `more` and the request's `account` and `session`.
//! - `POST notifications/read`: `{"ids": […]}` marks those, `{"all": true}`
//!   all as read; answers `unread`. With the `session` of the list they are
//!   in, only as long as that is the request's ([`same_session`]).
//! - `DELETE notifications/<id>`: removes one (`204`, `404` for one that is
//!   not the user's or not shown).
//! - `GET notifications/stream`: Server-Sent Events, `event: unread` with
//!   `{"unread": n}` at once and after every change (new, read, removed –
//!   in any browser of the user), a comment every [`KEEP_ALIVE`]. It ends
//!   with the session like the gateway's streams (`gateway::sessions::
//!   Streams`: sign-out, revocation, locking, maintenance mode).
//! - `GET notifications/settings`, `PUT notifications/settings`: the topics
//!   of the hub (`updates` only for administrators) and of the user's apps
//!   with the user's channels (Account › Notifications; the hub's own, not
//!   part of the contract). Digest and quiet hours are user settings
//!   (`settings`), the browsers for push `push`.
//! - `POST notifications/test-email`: a test notification by email to the
//!   user's own address, at once (no digest, no quiet hours); at most
//!   [`TEST_EMAIL`] per hour; 502 `mail_failed` when it can't be sent.

use std::{collections::HashMap, convert::Infallible, time::Duration};

use axum::{
    Json, Router,
    extract::{Path, Query, State, rejection::QueryRejection},
    http::StatusCode,
    response::{
        IntoResponse as _, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{delete, get, post},
};
use futures_util::stream;
use roedy_hub_contract::{Channel, manifest::Texts};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::watch;

use super::{ApiError, FieldErrors, JsonBody};
use crate::{
    app::AppState,
    apps::icon_url,
    auth::{CurrentUser, session::AuthUser},
    db::{
        self,
        repo::{
            app_access,
            apps::{self, App, Status},
            notifications::{self as repo, MAX_PER_USER, Notification},
            sessions,
            users::Role,
        },
    },
    gateway::sessions::{Owner, Watch},
    notifications::{self as hub, HubTopic},
    settings::{self, Language},
};
use crate::{
    mailer::{
        delivery::Delivery,
        mail_failed,
        templates::{APP_NAME, DigestInstant, Notice},
    },
    rate_limit::{Key, Policy},
};

/// Notifications per page without `limit`.
pub const DEFAULT_LIMIT: usize = 50;
/// Interval of the stream's keep-alive comments.
pub const KEEP_ALIVE: Duration = Duration::from_secs(30);
/// The "app" the streams are registered under (`Streams`): no app's ID.
const STREAMS: &str = "hub:notifications";

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/notifications", get(list))
        .route("/notifications/read", post(mark_read))
        .route("/notifications/stream", get(live))
        .route("/notifications/settings", get(settings).put(set_channel))
        .route("/notifications/test-email", post(test_email))
        .route("/notifications/{id}", delete(remove))
}

/// The user's apps that may show notifications: with access, paired and
/// switched on, in the administrator's order.
fn user_apps(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<App>> {
    let access = app_access::app_ids_of(conn, user_id)?;
    Ok(apps::list(conn)?
        .into_iter()
        .filter(|app| app.status == Status::Paired && app.enabled() && access.contains(&app.id))
        .collect())
}

/// An app as the bell shows it.
fn app_json(app: &App, lang: Language) -> Value {
    let manifest = app.manifest.as_ref();
    json!({
        "slug": app.slug,
        "name": manifest.map_or(app.slug.as_str(), |m| m.name_in(lang.code())),
        "icon": manifest.map(|m| icon_url(&app.slug, m)),
    })
}

fn texts_in(json: &str, lang: Language) -> String {
    let texts: Texts = serde_json::from_str(json).unwrap_or_default();
    hub::pick(&texts, lang).to_owned()
}

fn notification_json(n: &Notification, apps: &HashMap<String, Value>, lang: Language) -> Value {
    json!({
        "id": n.id,
        "app": n.app_id.as_ref().and_then(|id| apps.get(id)).cloned().unwrap_or(Value::Null),
        "topic": n.topic,
        "title": texts_in(&n.title, lang),
        "body": n.body.as_deref().map(|body| texts_in(body, lang)),
        "link": n.link,
        "created_at": n.created_at,
        "read": n.read_at.is_some(),
    })
}

#[derive(Deserialize)]
struct Page {
    before: Option<String>,
    limit: Option<usize>,
}

async fn list(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    page: Result<Query<Page>, QueryRejection>,
) -> Result<Json<Value>, ApiError> {
    let Query(page) = page.map_err(|rejection| ApiError::BadRequest(rejection.body_text()))?;
    let limit = page.limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=MAX_PER_USER).contains(&limit) {
        return Err(ApiError::BadRequest(format!(
            "limit must be 1 to {MAX_PER_USER}"
        )));
    }
    let AuthUser { id, session_id, .. } = user;
    let account = id.clone();
    let mut body = db::call(&state.db, move |conn| {
        page_json(conn, &id, page.before.as_deref(), limit)
    })
    .await?;
    body["account"] = account.into();
    body["session"] = session_id.into();
    Ok(Json(body))
}

/// A page of the bell, newest first, as `GET notifications` answers it but
/// for the `account` and the `session`: at most `limit` notifications before
/// `before` (from the newest without it), `unread` and `more`. Also the bell in
/// the copy of the account's data.
pub(crate) fn page_json(
    conn: &Connection,
    user_id: &str,
    before: Option<&str>,
    limit: usize,
) -> anyhow::Result<Value> {
    let lang = settings::lang_of(conn, user_id)?;
    let mut listed = repo::list(conn, user_id, before, limit + 1)?;
    let more = listed.len() > limit;
    listed.truncate(limit);
    let apps: HashMap<String, Value> = user_apps(conn, user_id)?
        .iter()
        .map(|app| (app.id.clone(), app_json(app, lang)))
        .collect();
    let items: Vec<Value> = listed
        .iter()
        .map(|n| notification_json(n, &apps, lang))
        .collect();
    let unread = repo::unread(conn, user_id)?;
    Ok(json!({ "notifications": items, "unread": unread, "more": more }))
}

/// Refuses a change made in another session (`made_in`, as the page sends it;
/// `None`: it names none) than the one the request comes with by now –
/// another tab signed in, or the account signed in again: nothing changes,
/// 409 `session_mismatch`.
fn same_session(made_in: Option<&str>, user: &AuthUser) -> Result<(), ApiError> {
    if made_in.is_some_and(|session| session != user.session_id) {
        return Err(ApiError::rejected(StatusCode::CONFLICT, "session_mismatch"));
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadBody {
    #[serde(default)]
    ids: Option<Vec<String>>,
    #[serde(default)]
    all: bool,
    /// The session of the list they are in ([`same_session`]).
    #[serde(default)]
    session: Option<String>,
}

async fn mark_read(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    JsonBody(body): JsonBody<ReadBody>,
) -> Result<Json<Value>, ApiError> {
    same_session(body.session.as_deref(), &user)?;
    let mut errors = FieldErrors::default();
    match (&body.ids, body.all) {
        (Some(_), true) => errors.code("all", "conflict"),
        (None, false) => errors.code("ids", "required"),
        (Some(ids), false) if ids.len() > MAX_PER_USER => errors.code("ids", "too_many"),
        _ => {}
    }
    if !errors.is_empty() {
        return Err(errors.into_error());
    }
    let user_id = user.id.clone();
    let (changed, unread) = db::call(&state.db, move |conn| {
        let changed = repo::mark_read(conn, &user.id, body.ids.as_deref())?;
        Ok((changed, repo::unread(conn, &user.id)?))
    })
    .await?;
    if changed > 0 {
        state.notifier.changed(&user_id);
    }
    Ok(Json(json!({ "unread": unread })))
}

async fn remove(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let user_id = user.id.clone();
    let deleted = db::call(&state.db, move |conn| {
        Ok(repo::delete(conn, &user.id, &id)?)
    })
    .await?;
    if !deleted {
        return Err(ApiError::NotFound);
    }
    state.notifier.changed(&user_id);
    Ok(StatusCode::NO_CONTENT)
}

/// What the stream needs between its events.
struct Live {
    state: AppState,
    user_id: String,
    changes: watch::Receiver<u64>,
    /// Ends with the session (and the server).
    session: Watch,
    first: bool,
}

/// The next event: at once the first, then after a change; `None` once the
/// session ended or the count cannot be read.
async fn next(mut live: Live) -> Option<(Result<Event, Infallible>, Live)> {
    if live.first {
        live.first = false;
    } else {
        tokio::select! {
            biased;
            () = live.session.ended() => return None,
            changed = live.changes.changed() => changed.ok()?,
        }
    }
    let user_id = live.user_id.clone();
    let unread = db::call(&live.state.db, move |conn| {
        Ok(repo::unread(conn, &user_id)?)
    })
    .await
    .inspect_err(|error| tracing::warn!("notification count not read: {error:#}"))
    .ok()?;
    let event = Event::default()
        .event("unread")
        .data(json!({ "unread": unread }).to_string());
    Some((Ok(event), live))
}

async fn live(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Response, ApiError> {
    let AuthUser { id, session_id, .. } = &user;
    let admin = user.is_admin();
    // Registered before the checks below, so that an end in between is not
    // missed.
    let session = state.gateway.streams.watch(Owner {
        sid: session_id,
        user_id: id,
        app_id: STREAMS,
        exempt: admin,
    });
    let changes = state.notifier.subscribe(id);
    let (user_id, sid) = (id.clone(), session_id.clone());
    let valid = db::call(&state.db, move |conn| {
        Ok(sessions::holds(conn, &user_id, &sid)?)
    })
    .await?;
    if !valid || session.has_ended() {
        return Err(ApiError::Unauthorized);
    }
    let mode = state.instance.maintenance();
    if mode.blocks(admin) {
        return Err(mode.error(jiff::Timestamp::now()));
    }
    let live = Live {
        state,
        user_id: user.id,
        changes,
        session,
        first: true,
    };
    let events = stream::unfold(live, next);
    Ok((
        // Proxies such as nginx would otherwise hold the events back.
        [("x-accel-buffering", "no")],
        Sse::new(events).keep_alive(KeepAlive::new().interval(KEEP_ALIVE)),
    )
        .into_response())
}

/// A topic with the user's channels.
fn topic_json(
    id: &str,
    name: &str,
    description: Option<&str>,
    defaults: &[Channel],
    locked: &[Channel],
    chosen: Option<&Vec<Channel>>,
) -> Value {
    let names = |channels: &[Channel]| channels.iter().map(|c| c.as_str()).collect::<Vec<_>>();
    json!({
        "id": id,
        "name": name,
        "description": description,
        "channels": names(&hub::effective(chosen.map(Vec::as_slice), defaults, locked)),
        "defaults": names(defaults),
        "locked": names(locked),
    })
}

/// Account › Notifications: per source (the hub first, then the user's apps
/// with topics) the topics with the user's channels.
fn settings_json(conn: &Connection, user: &AuthUser) -> anyhow::Result<Value> {
    let user_id = user.id.as_str();
    let lang = settings::lang_of(conn, user_id)?;
    let chosen = repo::channels(conn, user_id)?;
    let admin = user.role == Role::Admin;
    let hub_topics: Vec<Value> = HubTopic::ALL
        .into_iter()
        .filter(|topic| topic.applies(admin))
        .map(|topic| {
            topic_json(
                topic.id(),
                topic.name(lang),
                Some(&topic.description(lang, APP_NAME)),
                topic.defaults(),
                topic.locked(),
                chosen.get(&(String::new(), topic.id().to_owned())),
            )
        })
        .collect();
    let mut sources = vec![json!({ "app": null, "topics": hub_topics })];
    for app in user_apps(conn, user_id)? {
        let Some(topics) = app.manifest.as_ref().and_then(|m| m.notifications.as_ref()) else {
            continue;
        };
        if topics.topics.is_empty() {
            continue;
        }
        let topics: Vec<Value> = topics
            .topics
            .iter()
            .map(|topic| {
                topic_json(
                    &topic.id,
                    hub::pick(&topic.name, lang),
                    topic
                        .description
                        .as_ref()
                        .map(|d| hub::pick(d, lang))
                        .filter(|d| !d.is_empty()),
                    &topic.channels,
                    &[],
                    chosen.get(&(app.id.clone(), topic.id.clone())),
                )
            })
            .collect();
        sources.push(json!({ "app": app_json(&app, lang), "topics": topics }));
    }
    Ok(json!({ "sources": sources }))
}

async fn settings(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    let body = db::call(&state.db, move |conn| settings_json(conn, &user)).await?;
    Ok(Json(body))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ChannelBody {
    /// The app's slug; `null` for the hub's topics.
    app: Option<String>,
    topic: String,
    /// The channels; `null` goes back to the topic's defaults.
    channels: Option<Vec<String>>,
    /// The session the change was made in ([`same_session`]).
    #[serde(default)]
    session: Option<String>,
}

/// `PUT notifications/settings`: one topic's channels; answers with the
/// whole settings. Locked channels stay on whatever is sent.
async fn set_channel(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    JsonBody(body): JsonBody<ChannelBody>,
) -> Result<Json<Value>, ApiError> {
    same_session(body.session.as_deref(), &user)?;
    let mut errors = FieldErrors::default();
    let channels = match &body.channels {
        None => None,
        Some(names) => {
            let mut channels = Vec::new();
            for name in names {
                match Channel::parse(name) {
                    Some(channel) if !channels.contains(&channel) => channels.push(channel),
                    _ => errors.code("channels", "invalid"),
                }
            }
            channels.sort_unstable();
            Some(channels)
        }
    };
    if !errors.is_empty() {
        return Err(errors.into_error());
    }
    let body = db::call(&state.db, move |conn| {
        let admin = user.role == Role::Admin;
        let source = match body.app.as_deref() {
            None if HubTopic::parse(&body.topic).is_some_and(|topic| topic.applies(admin)) => {
                String::new()
            }
            None => return Ok(Err(ApiError::NotFound)),
            Some(slug) => {
                let app = user_apps(conn, &user.id)?
                    .into_iter()
                    .find(|app| app.slug == slug);
                let known = app.as_ref().is_some_and(|app| {
                    app.manifest
                        .as_ref()
                        .and_then(|m| m.notifications.as_ref())
                        .is_some_and(|n| n.topic(&body.topic).is_some())
                });
                match app {
                    Some(app) if known => app.id,
                    _ => return Ok(Err(ApiError::NotFound)),
                }
            }
        };
        repo::set_channels(conn, &user.id, &source, &body.topic, channels.as_deref())?;
        Ok(Ok(settings_json(conn, &user)?))
    })
    .await??;
    Ok(Json(body))
}

/// Test emails per user and hour.
const TEST_EMAIL: Policy =
    Policy::rate("notifications.test_email", 3, Duration::from_secs(60 * 60));

/// `POST notifications/test-email`: "Send test email" on Account › Notifications.
async fn test_email(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
) -> Result<Json<Value>, ApiError> {
    state
        .limiter
        .acquire(&TEST_EMAIL, Key::User(user.id.clone()))?;
    let delivery = Delivery::prepare(&state)
        .await?
        .map_err(|_| mail_failed())?;
    let id = user.id.clone();
    let format = db::call(&state.db, move |conn| settings::format_of(conn, &id)).await?;
    let lang = format.lang();
    let notice = Notice {
        title: crate::i18n::t(lang, "notification.test.title").to_owned(),
        text: crate::i18n::t(lang, "notification.test.text").to_owned(),
        source: APP_NAME.to_owned(),
        path: Some("/hub/account/notifications".to_owned()),
        at: jiff::Timestamp::now(),
    };
    let to = user.email.clone();
    let sent = delivery
        .send(&state, &format, |ctx| {
            DigestInstant {
                to: &to,
                name: &user.display_name,
                notice: &notice,
            }
            .render(ctx)
        })
        .await?;
    sent.map_err(|_| mail_failed())?;
    Ok(Json(json!({ "sent": true })))
}
