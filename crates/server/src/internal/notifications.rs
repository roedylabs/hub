//! `POST /internal/v1/users/<sub>/notifications` (docs/app-contract.md ›
//! Notifications for a user): an app puts a notification on a user's bell.
//!
//! Only a topic of the app's manifest; only for users with access (`404
//! no_access`, also for an unknown `sub`), not for locked ones (`403
//! user_locked`), not while the app is switched off (`503 app_disabled`).
//! Texts in English and German (others optional), plain text; the link a
//! path below the app's prefix. A `key` the app used before for the user
//! answers with that notification (`200`) instead of a new one (`201`).
//! The notification goes out on the channels the user gets the topic on
//! (`notifications::send`): the bell, email and push; on none, nothing is
//! stored (`200`, `id` null). Limits: [`PER_USER`] per app and user,
//! [`PER_APP`] per app.

use std::{collections::BTreeMap, time::Duration};

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse as _, Response},
};
use roedy_hub_contract::manifest::{REQUIRED_LANGUAGES, Texts, stays_below_prefix};
use serde_json::{Map, Value, json};

use super::PairedApp;
use crate::{
    api::{ApiError, JsonBody},
    app::AppState,
    db::{
        self,
        repo::{app_access, notifications::Inserted},
    },
    notifications::{self, Notification},
    rate_limit::{Key, Policy},
};

/// Longest title per language, in characters.
pub const MAX_TITLE_CHARS: usize = 120;
/// Longest body per language, in characters.
pub const MAX_BODY_CHARS: usize = 500;
/// Longest link, in bytes.
pub const MAX_LINK_LEN: usize = 2048;
/// Longest key, in bytes.
pub const MAX_KEY_LEN: usize = 128;

/// Notifications per app and user.
pub const PER_USER: Policy = Policy::rate("notifications.user", 60, Duration::from_secs(60));
/// Notifications per app.
pub const PER_APP: Policy = Policy::rate("notifications.app", 1200, Duration::from_secs(60));

/// `400 invalid_notification` with `fields`, per field `{"code": …}`.
fn invalid(fields: Errors) -> ApiError {
    let fields: Map<String, Value> = fields
        .into_iter()
        .map(|(field, code)| (field, json!({ "code": code })))
        .collect();
    ApiError::rejected(StatusCode::BAD_REQUEST, "invalid_notification").with("fields", fields)
}

/// A checked request.
#[derive(Debug)]
struct Checked {
    topic: String,
    title: Texts,
    body: Option<Texts>,
    link: Option<String>,
    key: Option<String>,
}

/// Texts by language with `en` and `de`, each 1 to `max` characters;
/// `lines` allows line breaks (the body).
fn texts(
    value: Option<&Value>,
    path: &str,
    max: usize,
    lines: bool,
    errors: &mut Errors,
) -> Option<Texts> {
    let Some(Value::Object(object)) = value else {
        let code = if value.is_none_or(Value::is_null) {
            "required"
        } else {
            "invalid"
        };
        errors.insert(path.to_owned(), code);
        return None;
    };
    let before = errors.len();
    let mut texts = Texts::new();
    for (lang, text) in object {
        let field = format!("{path}.{lang}");
        let language = lang.len() <= 35
            && lang.split('-').next().is_some_and(|primary| {
                (2..=3).contains(&primary.len()) && primary.bytes().all(|b| b.is_ascii_lowercase())
            })
            && lang.split('-').skip(1).all(|part| {
                (1..=8).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_alphanumeric())
            });
        let Some(text) = text.as_str().filter(|_| language) else {
            errors.insert(field, "invalid");
            continue;
        };
        if text.trim().is_empty() {
            errors.insert(field, "required");
        } else if text.chars().count() > max {
            errors.insert(field, "too_long");
        } else if text
            .chars()
            .any(|c| c.is_control() && !(lines && c == '\n'))
        {
            errors.insert(field, "invalid");
        } else {
            texts.insert(lang.clone(), text.to_owned());
        }
    }
    for lang in REQUIRED_LANGUAGES {
        if !object.contains_key(lang) {
            errors.insert(format!("{path}.{lang}"), "required");
        }
    }
    (errors.len() == before).then_some(texts)
}

/// Field errors by path.
type Errors = BTreeMap<String, &'static str>;

/// Checks the body against the rules and the app's manifest.
fn check(body: &Value, slug: &str, topics: &[&str]) -> Result<Checked, Errors> {
    let mut errors = BTreeMap::new();
    let Some(object) = body.as_object() else {
        errors.insert("notification".to_owned(), "invalid");
        return Err(errors);
    };
    let topic = match object.get("topic") {
        None | Some(Value::Null) => {
            errors.insert("topic".to_owned(), "required");
            None
        }
        Some(Value::String(topic)) if topics.contains(&topic.as_str()) => Some(topic.clone()),
        Some(Value::String(_)) => {
            errors.insert("topic".to_owned(), "unknown_topic");
            None
        }
        Some(_) => {
            errors.insert("topic".to_owned(), "invalid");
            None
        }
    };
    let title = texts(
        object.get("title"),
        "title",
        MAX_TITLE_CHARS,
        false,
        &mut errors,
    );
    let body = match object.get("body") {
        None | Some(Value::Null) => Some(None),
        value => texts(value, "body", MAX_BODY_CHARS, true, &mut errors).map(Some),
    };
    let link = match object.get("link") {
        None | Some(Value::Null) => Some(None),
        Some(Value::String(link)) if is_app_link(link, slug) => Some(Some(link.clone())),
        Some(_) => {
            errors.insert("link".to_owned(), "invalid");
            None
        }
    };
    let key = match object.get("key") {
        None | Some(Value::Null) => Some(None),
        Some(Value::String(key))
            if !key.is_empty()
                && key.len() <= MAX_KEY_LEN
                && key.bytes().all(|b| (0x20..=0x7e).contains(&b)) =>
        {
            Some(Some(key.clone()))
        }
        Some(_) => {
            errors.insert("key".to_owned(), "invalid");
            None
        }
    };
    match (topic, title, body, link, key) {
        (Some(topic), Some(title), Some(body), Some(link), Some(key)) if errors.is_empty() => {
            Ok(Checked {
                topic,
                title,
                body,
                link,
                key,
            })
        }
        _ => Err(errors),
    }
}

/// A path below the app's prefix: `/<slug>` or `/<slug>/…`, up to
/// [`MAX_LINK_LEN`] bytes, where the rest [`stays_below_prefix`] (no `..`, no
/// `\`, no fragment, no control characters or spaces). Unlike the manifest's
/// `home`, it may end with a slash.
pub fn is_app_link(link: &str, slug: &str) -> bool {
    let Some(rest) = link
        .strip_prefix('/')
        .and_then(|link| link.strip_prefix(slug))
    else {
        return false;
    };
    link.len() <= MAX_LINK_LEN
        && (rest.is_empty() || rest.starts_with(['/', '?']))
        && stays_below_prefix(if rest.starts_with('/') { rest } else { "/" })
        && !rest.contains(['\\', '#'])
        && !rest.chars().any(|c| c.is_control() || c.is_whitespace())
}

pub async fn send(
    State(state): State<AppState>,
    PairedApp(app, _): PairedApp,
    Path(sub): Path<String>,
    JsonBody(body): JsonBody<Value>,
) -> Result<Response, ApiError> {
    // Paired apps have a manifest.
    let topics = app
        .manifest
        .as_ref()
        .map(notifications::app_topics)
        .unwrap_or_default();
    let ids: Vec<&str> = topics.keys().copied().collect();
    let checked = check(&body, &app.slug, &ids).map_err(invalid)?;
    if !app.enabled() {
        return Err(ApiError::rejected(
            StatusCode::SERVICE_UNAVAILABLE,
            "app_disabled",
        ));
    }
    let topic = topics
        .get(checked.topic.as_str())
        .map(|topic| topic.channels.clone())
        .unwrap_or_default();
    let (app_id, user_id) = (app.id.clone(), sub.clone());
    let access = db::call(&state.db, move |conn| {
        Ok(app_access::member_of(conn, &app_id, &user_id)?.map(|member| member.active))
    })
    .await?;
    match access {
        None => return Err(ApiError::rejected(StatusCode::NOT_FOUND, "no_access")),
        Some(false) => return Err(ApiError::rejected(StatusCode::FORBIDDEN, "user_locked")),
        Some(true) => {}
    }
    state.limiter.acquire(&PER_APP, Key::User(app.id.clone()))?;
    state
        .limiter
        .acquire(&PER_USER, Key::User(format!("{}:{sub}", app.id)))?;

    let (app_id, user_id) = (app.id.clone(), sub.clone());
    let sent = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        // Access again in the transaction: removed meanwhile, nothing is
        // stored.
        if app_access::member_of(&tx, &app_id, &user_id)?.is_none_or(|member| !member.active) {
            return Ok(None);
        }
        let channels =
            notifications::channels_for(&tx, &user_id, Some(&app_id), &checked.topic, &topic, &[])?;
        let sent = notifications::send(
            &tx,
            &Notification {
                user_id: &user_id,
                app_id: Some(&app_id),
                topic: &checked.topic,
                title: &checked.title,
                body: checked.body.as_ref(),
                link: checked.link.as_deref(),
                key: checked.key.as_deref(),
            },
            &channels,
        )?;
        tx.commit()?;
        Ok(Some(sent))
    })
    .await?;
    let Some(sent) = sent else {
        return Err(ApiError::rejected(StatusCode::NOT_FOUND, "no_access"));
    };
    if sent.at_bell() {
        state.notifier.changed(&sub);
    }
    let channels: Vec<&str> = sent.channels.iter().map(|c| c.as_str()).collect();
    Ok(match sent.stored {
        Some(Inserted::New(id)) => (
            StatusCode::CREATED,
            Json(json!({ "id": id, "channels": channels })),
        )
            .into_response(),
        Some(Inserted::Existing(id)) => {
            Json(json!({ "id": id, "channels": channels })).into_response()
        }
        None => Json(json!({ "id": null, "channels": [] })).into_response(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_stay_below_the_prefix() {
        for ok in [
            "/mail",
            "/mail/",
            "/mail/inbox/",
            "/mail/inbox/1?x=y",
            "/mail/inbox/?x=y",
            "/mail?tab=2",
        ] {
            assert!(is_app_link(ok, "mail"), "{ok}");
        }
        for bad in [
            "/mailer/x",
            "/calendar/x",
            "mail/x",
            "//mail/x",
            "/mail//inbox",
            "/mail/../admin",
            "/mail/%2e%2e/admin",
            "/mail/a b",
            "/mail/?q=a\u{2028}b",
            "/mail/a#b",
            "/mail/a\\b",
            "https://example.com/mail",
        ] {
            assert!(!is_app_link(bad, "mail"), "{bad}");
        }
        let long = |bytes: usize| format!("/mail/{}", "a".repeat(bytes - "/mail/".len()));
        assert!(is_app_link(&long(MAX_LINK_LEN), "mail"));
        assert!(!is_app_link(&long(MAX_LINK_LEN + 1), "mail"));
    }

    fn fields(body: Value) -> Vec<(String, String)> {
        check(&body, "mail", &["shared"])
            .unwrap_err()
            .into_iter()
            .map(|(field, code)| (field, code.to_owned()))
            .collect()
    }

    #[test]
    fn checks_every_field() {
        let ok = check(
            &json!({ "topic": "shared", "title": { "en": "Shared", "de": "Geteilt", "fr": "Partagé" },
                     "body": { "en": "Two\nlines", "de": "Zwei\nZeilen" }, "link": "/mail/x",
                     "key": "share 1" }),
            "mail",
            &["shared"],
        )
        .unwrap();
        assert_eq!(ok.title["fr"], "Partagé");
        assert_eq!(ok.key.as_deref(), Some("share 1"));
        assert_eq!(
            fields(json!({})),
            [
                ("title".to_owned(), "required".to_owned()),
                ("topic".to_owned(), "required".to_owned())
            ]
        );
        assert_eq!(
            fields(
                json!({ "topic": "other", "title": { "en": "x".repeat(121), "de": " " },
                           "body": { "en": "a\tb" }, "link": "/other", "key": "a\u{7f}b" })
            ),
            [
                ("body.de".to_owned(), "required".to_owned()),
                ("body.en".to_owned(), "invalid".to_owned()),
                ("key".to_owned(), "invalid".to_owned()),
                ("link".to_owned(), "invalid".to_owned()),
                ("title.de".to_owned(), "required".to_owned()),
                ("title.en".to_owned(), "too_long".to_owned()),
                ("topic".to_owned(), "unknown_topic".to_owned()),
            ]
        );
        assert_eq!(
            fields(json!({ "topic": 1, "title": "x", "body": null })),
            [
                ("title".to_owned(), "invalid".to_owned()),
                ("topic".to_owned(), "invalid".to_owned())
            ]
        );
    }
}
