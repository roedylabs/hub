//! `GET notices` (docs/app-contract.md › `GET /api/v1/notices`): what the
//! frame's notice bar shows at the top of the hub and of every app –
//! maintenance mode and the banner. Public: the sign-in page and an app's
//! pages without a session show them too.
//!
//! - `maintenance`: `null` while off; else the administrators' notice
//!   (`message`, both languages, `null` for the default text), the expected
//!   end (`until`, `null` without one or once it has passed) and, for
//!   administrators, the page to manage it (`manage`).
//! - `banner`: `null` while off, without a title or past its end; else its
//!   texts in both languages (a missing language has the other's text,
//!   `null` where neither has one), link, look, whether it can be closed,
//!   its end and its `revision`, which the notice bar remembers when
//!   someone closes it.
//!
//! Plus [`TextsInput`], the body of a text in English and German for the
//! pages that change them (`api::maintenance`, `api::banner`).

use axum::{Json, Router, extract::State, routing::get};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};

use crate::{
    app::AppState, auth::CurrentUser, banner::Banner, instance::Localized, maintenance::Mode,
};

/// Where administrators manage maintenance mode.
pub const MANAGE_PATH: &str = "/hub/admin/maintenance";

pub fn routes() -> Router<AppState> {
    Router::new().route("/notices", get(notices))
}

/// A text in English and German as the pages send it.
#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TextsInput {
    #[serde(default)]
    pub en: String,
    #[serde(default)]
    pub de: String,
}

impl TextsInput {
    /// Without leading and trailing whitespace.
    pub fn trimmed(self) -> Localized {
        Localized {
            en: self.en.trim().to_owned(),
            de: self.de.trim().to_owned(),
        }
    }
}

/// Both languages, `None` where neither has a text.
fn shown(texts: &Localized) -> Option<Localized> {
    (!texts.is_empty()).then(|| texts.filled())
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct MaintenanceView {
    message: Option<Localized>,
    until: Option<String>,
    manage: Option<&'static str>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
struct BannerView {
    revision: u64,
    title: Localized,
    text: Option<Localized>,
    link: Option<String>,
    link_label: Option<Localized>,
    tone: String,
    icon: String,
    closable: bool,
    ends_at: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
struct Notices {
    maintenance: Option<MaintenanceView>,
    banner: Option<BannerView>,
}

/// What the notice bar shows of maintenance mode: `None` while off; the
/// page to manage it only for administrators (`admin`).
pub fn maintenance(mode: &Mode, admin: bool, now: Timestamp) -> Option<MaintenanceView> {
    mode.on.then(|| MaintenanceView {
        message: shown(&mode.message),
        until: mode
            .until()
            .filter(|until| *until > now)
            .map(|until| until.to_string()),
        manage: admin.then_some(MANAGE_PATH),
    })
}

impl Notices {
    fn of(mode: &Mode, banner: &Banner, admin: bool, now: Timestamp) -> Self {
        let maintenance = maintenance(mode, admin, now);
        let banner = banner.shown(now).then(|| BannerView {
            revision: banner.revision,
            title: banner.title.filled(),
            text: shown(&banner.text),
            link: (!banner.link.is_empty()).then(|| banner.link.clone()),
            link_label: (!banner.link.is_empty())
                .then(|| shown(&banner.link_label))
                .flatten(),
            tone: banner.tone.clone(),
            icon: banner.icon.clone(),
            closable: banner.closable,
            ends_at: banner.ends_at().map(|at| at.to_string()),
        });
        Self {
            maintenance,
            banner,
        }
    }
}

async fn notices(State(state): State<AppState>, user: Option<CurrentUser>) -> Json<Notices> {
    let admin = user.is_some_and(|CurrentUser(user)| user.is_admin());
    Json(Notices::of(
        &state.instance.maintenance(),
        &state.instance.banner(),
        admin,
        Timestamp::now(),
    ))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn now() -> Timestamp {
        "2026-11-28T18:00:00Z".parse().unwrap()
    }

    fn view(mode: &Mode, banner: &Banner, admin: bool) -> serde_json::Value {
        serde_json::to_value(Notices::of(mode, banner, admin, now())).unwrap()
    }

    #[test]
    fn nothing_while_both_are_off() {
        assert_eq!(
            view(&Mode::default(), &Banner::default(), true),
            json!({ "maintenance": null, "banner": null })
        );
    }

    #[test]
    fn maintenance_with_notice_end_and_link_for_administrators() {
        let mut mode = Mode {
            on: true,
            message: Localized {
                en: String::new(),
                de: "Gleich zurück".into(),
            },
            until: Some("2026-11-28T19:30:00Z".into()),
            since: Some("2026-11-28T17:00:00Z".into()),
        };
        assert_eq!(
            view(&mode, &Banner::default(), false)["maintenance"],
            json!({
                "message": { "en": "Gleich zurück", "de": "Gleich zurück" },
                "until": "2026-11-28T19:30:00Z",
                "manage": null,
            })
        );
        mode.message = Localized::default();
        mode.until = Some("2026-11-28T17:30:00Z".into());
        assert_eq!(
            view(&mode, &Banner::default(), true)["maintenance"],
            json!({ "message": null, "until": null, "manage": "/hub/admin/maintenance" })
        );
    }

    #[test]
    fn banner_while_shown() {
        let mut banner = Banner {
            on: true,
            title: Localized {
                en: "New: Calendar".into(),
                de: "Neu: Kalender".into(),
            },
            link_label: Localized {
                en: "Open".into(),
                de: String::new(),
            },
            tone: "soft".into(),
            ends_at: Some("2026-11-29T00:00:00+01:00".into()),
            revision: 3,
            ..Banner::default()
        };
        // The label belongs to a link.
        assert_eq!(
            view(&Mode::default(), &banner, false)["banner"],
            json!({
                "revision": 3,
                "title": { "en": "New: Calendar", "de": "Neu: Kalender" },
                "text": null, "link": null, "link_label": null,
                "tone": "soft", "icon": "ti-speakerphone", "closable": true,
                "ends_at": "2026-11-28T23:00:00Z",
            })
        );
        banner.link = "https://example.com/calendar".into();
        let shown = view(&Mode::default(), &banner, false)["banner"].clone();
        assert_eq!(shown["link"], "https://example.com/calendar");
        assert_eq!(shown["link_label"], json!({ "en": "Open", "de": "Open" }));
        banner.ends_at = Some("2026-11-28T18:00:00Z".into());
        assert_eq!(
            view(&Mode::default(), &banner, false)["banner"],
            json!(null)
        );
    }
}
