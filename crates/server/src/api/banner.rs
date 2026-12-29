//! Administration › Banner.
//!
//! - `GET admin/banner`: the fields of [`Banner`] with `on` and `revision`.
//! - `PUT admin/banner`: changes the given fields. Texts per language
//!   (`{"en": …, "de": …}`, empty: not given), the link only `https://` with
//!   a dot in the host, tone and icon from `banner::TONES` and
//!   `banner::ICONS`, `ends_at` ahead (422 `ends_at: past`) or `null`. A
//!   banner that is on needs a title in one language at least (422 `title:
//!   required`). Every change raises `revision`, so that a closed banner
//!   shows again. Recorded in the audit log: on (`banner.enable`), off
//!   (`banner.disable`), a change of the shown banner (`banner.update`).
//!
//! Taken over from Roedy Mail (`crates/server/src/api/instance.rs` ›
//! banner) with texts per language and the end time.

use axum::{Json, Router, extract::State, routing::get};
use jiff::Timestamp;
use serde::Deserialize;
use serde_json::json;
use url::Url;

use super::{ApiError, FieldErrors, JsonBody, notices::TextsInput, nullable, text_error};
use crate::{
    app::AppState,
    auth::{AdminUser, AuthUser},
    banner::{Banner, ICONS, TONES},
    client_ip::ClientIp,
    db::{
        self,
        repo::audit_log::{self, Category, Entry},
    },
    instance::Localized,
};

/// Longest texts per language in characters.
pub const MAX_TITLE: usize = 40;
pub const MAX_TEXT: usize = 140;
pub const MAX_LINK_LABEL: usize = 24;
pub const MAX_LINK: usize = 2048;

pub fn routes() -> Router<AppState> {
    Router::new().route("/admin/banner", get(show).put(update))
}

async fn show(State(state): State<AppState>, _: AdminUser) -> Json<Banner> {
    Json(state.instance.banner())
}

/// The link as the page checks it: `https://` only, with a dot in the host
/// and without whitespace and control characters (which the URL parser would
/// otherwise silently remove).
pub fn is_banner_link(value: &str) -> bool {
    value
        .get(..8)
        .is_some_and(|start| start.eq_ignore_ascii_case("https://"))
        && !value.chars().any(|c| c.is_whitespace() || c.is_control())
        && Url::parse(value).is_ok_and(|url| url.host_str().is_some_and(|host| host.contains('.')))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Body {
    on: Option<bool>,
    title: Option<TextsInput>,
    text: Option<TextsInput>,
    link: Option<String>,
    link_label: Option<TextsInput>,
    tone: Option<String>,
    icon: Option<String>,
    closable: Option<bool>,
    #[serde(default, deserialize_with = "nullable")]
    ends_at: Option<Option<String>>,
}

/// The checked changes of a [`Body`].
#[derive(Debug, Default)]
struct Change {
    on: Option<bool>,
    title: Option<Localized>,
    text: Option<Localized>,
    link: Option<String>,
    link_label: Option<Localized>,
    tone: Option<String>,
    icon: Option<String>,
    closable: Option<bool>,
    ends_at: Option<Option<String>>,
}

impl Body {
    /// Trims the texts and checks the given fields at `now`; whether a
    /// banner that is on has a title is checked on the result ([`next`]).
    fn checked(self, now: Timestamp) -> Result<Change, ApiError> {
        let mut errors = FieldErrors::default();
        let mut texts = |field: &str, value: Option<TextsInput>, max: usize| {
            value.map(|value| {
                let texts = value.trimmed();
                for (lang, text) in [("en", &texts.en), ("de", &texts.de)] {
                    if let Some(code) = text_error(text, max) {
                        errors.code(&format!("{field}.{lang}"), code);
                    }
                }
                texts
            })
        };
        let title = texts("title", self.title, MAX_TITLE);
        let text = texts("text", self.text, MAX_TEXT);
        let link_label = texts("link_label", self.link_label, MAX_LINK_LABEL);
        let link = self.link.map(|link| link.trim().to_owned());
        if let Some(link) = link.as_deref().filter(|link| !link.is_empty()) {
            if link.chars().count() > MAX_LINK {
                errors.code("link", "too_long");
            } else if !is_banner_link(link) {
                errors.code("link", "invalid");
            }
        }
        if self
            .tone
            .as_deref()
            .is_some_and(|tone| !TONES.contains(&tone))
        {
            errors.code("tone", "invalid");
        }
        if self
            .icon
            .as_deref()
            .is_some_and(|icon| !ICONS.contains(&icon))
        {
            errors.code("icon", "invalid");
        }
        let ends_at = self.ends_at.map(|at| {
            let at = at.map(|value| value.trim().to_owned());
            match at.as_deref().filter(|value| !value.is_empty()) {
                None => None,
                Some(value) => match value.parse::<Timestamp>() {
                    Ok(at) if at <= now => {
                        errors.code("ends_at", "past");
                        None
                    }
                    Ok(at) => Some(at.to_string()),
                    Err(_) => {
                        errors.code("ends_at", "invalid");
                        None
                    }
                },
            }
        });
        if !errors.is_empty() {
            return Err(errors.into_error());
        }
        Ok(Change {
            on: self.on,
            title,
            text,
            link,
            link_label,
            tone: self.tone,
            icon: self.icon,
            closable: self.closable,
            ends_at,
        })
    }
}

/// The banner after `change`, its revision raised when anything changed;
/// 422 `title: required` for a banner that is on without a title.
fn next(current: &Banner, change: Change) -> Result<Banner, ApiError> {
    let mut next = current.clone();
    let Change {
        on,
        title,
        text,
        link,
        link_label,
        tone,
        icon,
        closable,
        ends_at,
    } = change;
    for (slot, value) in [
        (&mut next.title, title),
        (&mut next.text, text),
        (&mut next.link_label, link_label),
    ] {
        if let Some(value) = value {
            *slot = value;
        }
    }
    for (slot, value) in [
        (&mut next.link, link),
        (&mut next.tone, tone),
        (&mut next.icon, icon),
    ] {
        if let Some(value) = value {
            *slot = value;
        }
    }
    next.on = on.unwrap_or(next.on);
    next.closable = closable.unwrap_or(next.closable);
    if let Some(ends_at) = ends_at {
        next.ends_at = ends_at;
    }
    if next.on && next.title.is_empty() {
        let mut errors = FieldErrors::default();
        errors.code("title", "required");
        return Err(errors.into_error());
    }
    if !next.same_as(current) {
        next.revision = current.revision + 1;
    }
    Ok(next)
}

fn entry(action: &'static str, user: &AuthUser, ip: ClientIp) -> Entry {
    Entry::new(Category::Settings, action).actor(user).ip(ip.0)
}

/// Turning on, turning off and "Save" on the Banner page.
async fn update(
    State(state): State<AppState>,
    AdminUser(user): AdminUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<Body>,
) -> Result<Json<Banner>, ApiError> {
    let change = body.checked(Timestamp::now())?;
    let instance = state.instance.clone();
    let banner = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        let current = Banner::load(&tx)?;
        let next = match next(&current, change) {
            Ok(next) => next,
            Err(error) => return Ok(Err(error)),
        };
        if next.revision != current.revision {
            next.save(&tx)?;
            let action = match (current.on, next.on) {
                (false, true) => Some("banner.enable"),
                (true, false) => Some("banner.disable"),
                (true, true) => Some("banner.update"),
                (false, false) => None,
            };
            if let Some(action) = action {
                let title = if next.title.en.is_empty() {
                    &next.title.de
                } else {
                    &next.title.en
                };
                audit_log::insert(
                    &tx,
                    &entry(action, &user, ip)
                        .details(json!({ "title": title, "revision": next.revision })),
                )?;
            }
            tx.commit()?;
        }
        instance.set_banner(next.clone());
        Ok(Ok(next))
    })
    .await??;
    Ok(Json(banner))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> Timestamp {
        "2026-11-28T18:00:00Z".parse().unwrap()
    }

    fn change(value: serde_json::Value) -> Result<Change, ApiError> {
        serde_json::from_value::<Body>(value)
            .unwrap()
            .checked(now())
    }

    fn fields(error: ApiError) -> serde_json::Value {
        match error {
            ApiError::Rejected { extra, .. } => extra["fields"].clone(),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn links_only_https_with_a_dot() {
        for good in ["https://example.com/new", "HTTPS://a.b"] {
            assert!(is_banner_link(good), "{good}");
        }
        for bad in [
            "http://example.com",
            "https://localhost",
            "example.com",
            "javascript:alert(1)",
            "data:text/html,x",
            "https://",
            "https://exa mple.com",
            "https://example.com/\n",
        ] {
            assert!(!is_banner_link(bad), "{bad}");
        }
    }

    #[test]
    fn checks_the_given_fields() {
        let error = change(json!({
            "title": { "en": "x".repeat(MAX_TITLE + 1), "de": "ok" },
            "text": { "de": "line\nbreak" },
            "link_label": { "en": "y".repeat(MAX_LINK_LABEL + 1) },
            "link": "http://example.com",
            "tone": "pink",
            "icon": "ti-skull",
            "ends_at": "2026-11-28T17:00:00Z",
        }))
        .unwrap_err();
        assert_eq!(
            fields(error),
            json!({
                "title.en": { "code": "too_long" },
                "text.de": { "code": "invalid" },
                "link_label.en": { "code": "too_long" },
                "link": { "code": "invalid" },
                "tone": { "code": "invalid" },
                "icon": { "code": "invalid" },
                "ends_at": { "code": "past" },
            })
        );
        let error = change(json!({ "ends_at": "Friday" })).unwrap_err();
        assert_eq!(fields(error), json!({ "ends_at": { "code": "invalid" } }));
        assert!(serde_json::from_value::<Body>(json!({ "colour": "red" })).is_err());
    }

    #[test]
    fn a_change_raises_the_revision_and_on_needs_a_title() {
        let current = Banner::default();
        let error = next(&current, change(json!({ "on": true })).unwrap()).unwrap_err();
        assert_eq!(fields(error), json!({ "title": { "code": "required" } }));

        let on = next(
            &current,
            change(json!({
                "on": true,
                "title": { "en": "  Welcome  " },
                "link": " https://example.com/news ",
                "ends_at": "2026-11-29T00:00:00+01:00",
            }))
            .unwrap(),
        )
        .unwrap();
        assert!(on.on);
        assert_eq!(
            (on.title.en.as_str(), on.title.de.as_str()),
            ("Welcome", "")
        );
        assert_eq!(on.link, "https://example.com/news");
        assert_eq!(on.ends_at.as_deref(), Some("2026-11-28T23:00:00Z"));
        assert_eq!(on.revision, 1);

        // The same values again: no new revision.
        let same = next(
            &on,
            change(json!({ "title": { "en": "Welcome" } })).unwrap(),
        )
        .unwrap();
        assert_eq!(same.revision, 1);
        // `ends_at: null` removes the end; other fields stay.
        let open = next(&on, change(json!({ "ends_at": null })).unwrap()).unwrap();
        assert_eq!((open.ends_at.as_deref(), open.revision), (None, 2));
        assert_eq!(open.link, on.link);
        // Off without a title is fine.
        let off = next(
            &open,
            change(json!({ "on": false, "title": { "en": "" } })).unwrap(),
        )
        .unwrap();
        assert!(!off.on);
    }
}
