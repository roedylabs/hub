//! Notifications by email: every minute the job looks for recipients with
//! queued notifications (`notification_deliveries`, from
//! `notifications::send`) and sends them by their plan ([`Schedule`]):
//! "Each on its own" one mail per notification, otherwise the digest daily
//! or on Mondays at 07:00 in their time zone (each notification with its own
//! slot; at most [`MAX_NOTICES`] per digest, the rest in the next one), never
//! during quiet hours. Mails held back by quiet hours arrive at their end,
//! one by one, oldest first.
//!
//! Channels and status apply at sending time, checked again before every
//! mail, as are the quiet hours: whoever has since turned off
//! email for the topic, is locked, lost access to the app (or the app is
//! off), removed the notification at the bell, or whose topic left the app's
//! manifest no longer gets it. Title and text in the recipient's language,
//! times in their zone and formats. Without a system mail due notifications
//! are dropped (log); after a sending error the next attempt follows after
//! [`RETRY`], after [`MAX_ATTEMPTS`] the notification is dropped. A waiting
//! one does not hold up newer ones.
//!
//! Taken over from Roedy Mail (`crates/server/src/jobs/notification_mailer.rs`)
//! with the notifications' own texts instead of the event catalogue.

use std::{collections::HashMap, time::Duration};

use jiff::{SignedDuration, Timestamp};
use roedy_hub_contract::{Channel, manifest::Texts};
use rusqlite::Connection;

use super::Job;
use crate::{
    app::AppState,
    db::{
        self,
        repo::{
            apps::{self, App},
            notification_deliveries::{self as deliveries, Owner, Pending},
            users::{self, Role},
        },
    },
    mailer::{
        Mail,
        delivery::{Delivery, Unavailable},
        format::Format,
        templates::{Context, Digest, DigestInstant, Notice},
    },
    notifications::{self, HubTopic, schedule::Schedule},
    settings::{self, Digest as Rhythm, Language},
};

/// At most this many notifications in a digest, the oldest first; the rest
/// goes in the next one.
pub const MAX_NOTICES: usize = 50;
/// Attempts per notification.
pub const MAX_ATTEMPTS: u32 = 3;
/// Delay after a sending error.
pub const RETRY: SignedDuration = SignedDuration::from_mins(30);

pub fn job() -> Job<AppState> {
    Job {
        name: "notification_mailer",
        first: Duration::from_secs(60),
        every: Duration::from_secs(60),
        run: |state| Box::pin(async move { run_at(&state, Timestamp::now()).await }),
        wake: None,
    }
}

/// One run with `now` as the point in time (tests call it with their own).
pub async fn run_at(state: &AppState, now: Timestamp) -> anyhow::Result<()> {
    // Before the first wait for the database: `Run::now` counts from here.
    let began = std::time::Instant::now();
    let at = now.to_string();
    let owners = db::call(&state.db, move |conn| {
        Ok(deliveries::owners(conn, Channel::Email, &at)?)
    })
    .await?;
    if owners.is_empty() {
        return Ok(());
    }
    let mut run = Run {
        state,
        start: now,
        began,
        hub: state.brand().app,
        delivery: None,
        dropped: 0,
    };
    for owner in owners {
        let id = owner.profile.id.clone();
        if let Err(error) = run.owner(owner).await {
            tracing::warn!(user = %id, "notifications by email not sent: {error:#}");
        }
    }
    if run.dropped > 0 && matches!(run.delivery, Some(Err(Unavailable::NoSystemMail))) {
        tracing::debug!(
            dropped = run.dropped,
            "no system mail configured, notifications by email are dropped"
        );
    }
    Ok(())
}

/// A notification to mail, as the recipient reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Item {
    pub pending: Pending,
    pub notice: Notice,
}

/// What goes to a recipient now.
#[derive(Debug, PartialEq, Eq)]
enum Plan {
    Wait,
    /// One mail each, oldest first.
    Instant(Vec<Item>),
    /// One digest with all of them.
    Digest(Vec<Item>),
}

/// When the notification was sent; `None` if it cannot be read.
fn created(pending: &Pending) -> Option<Timestamp> {
    pending.created_at.parse().ok()
}

/// For the plan an unreadable time counts as long past: the notification
/// goes out at once instead of pushing every digest to tomorrow as "just
/// now".
fn scheduled(item: &Item) -> Timestamp {
    created(&item.pending).unwrap_or(Timestamp::UNIX_EPOCH)
}

/// The plan for the pending notifications (oldest first): outside quiet
/// hours, those whose own slot has come go out (a notification after this
/// digest's 07:00 waits for the next one).
fn plan(schedule: &Schedule, mut items: Vec<Item>, now: Timestamp) -> Plan {
    if !schedule.open(now) {
        return Plan::Wait;
    }
    items.retain(|item| schedule.due(scheduled(item)) <= now);
    if items.is_empty() {
        return Plan::Wait;
    }
    match schedule.digest {
        Rhythm::Instant => Plan::Instant(items),
        Rhythm::Daily | Rhythm::Weekly => Plan::Digest(items),
    }
}

/// Whether the user still gets `pending` on `channel` now: active, the
/// notification still meant for them (`live`), the topic still on for the
/// channel. The hub's security notices have their own mails.
pub(crate) fn wanted(
    conn: &Connection,
    owner: &Owner,
    apps: &HashMap<String, App>,
    pending: &Pending,
    channel: Channel,
) -> anyhow::Result<bool> {
    if !owner.active || !pending.live {
        return Ok(false);
    }
    if channel == Channel::Email
        && pending.app_id.is_none()
        && pending.topic == HubTopic::Security.id()
    {
        return Ok(false);
    }
    let app = match &pending.app_id {
        None => None,
        Some(id) => match apps.get(id) {
            Some(app) => Some(app),
            None => return Ok(false),
        },
    };
    let admin = owner.profile.role == Role::Admin;
    let channels =
        notifications::channels_now(conn, &owner.profile.id, admin, app, &pending.topic)?;
    Ok(channels.is_some_and(|channels| channels.contains(&channel)))
}

/// Whether the delivery `id` on `channel` is still wanted right before it
/// goes out at `now`: still queued, the user's current status (not the one
/// the run began with) and [`wanted`]. For the jobs' checks before every
/// message.
pub(crate) async fn still_wanted(
    state: &AppState,
    id: &str,
    channel: Channel,
    now: Timestamp,
) -> anyhow::Result<bool> {
    let (id, at) = (id.to_owned(), now.to_string());
    db::call(&state.db, move |conn| {
        let Some(user_id) = deliveries::owner_of(conn, &id)? else {
            return Ok(false);
        };
        let Some(current) = users::credentials_by_id(conn, &user_id)? else {
            return Ok(false);
        };
        let owner = Owner {
            profile: current.user,
            active: current.active,
        };
        let apps = apps_by_id(conn)?;
        match deliveries::pending(conn, channel, &user_id, &at)?
            .into_iter()
            .find(|pending| pending.id == id)
        {
            Some(pending) => wanted(conn, &owner, &apps, &pending, channel),
            None => Ok(false),
        }
    })
    .await
}

/// The apps by ID, for [`wanted`] and the senders' names.
pub(crate) fn apps_by_id(conn: &Connection) -> rusqlite::Result<HashMap<String, App>> {
    Ok(apps::list(conn)?
        .into_iter()
        .map(|app| (app.id.clone(), app))
        .collect())
}

/// A text of the notification (JSON by language) in `lang`.
pub(crate) fn text_in(json: Option<&str>, lang: Language) -> String {
    json.and_then(|json| serde_json::from_str::<Texts>(json).ok())
        .map(|texts| notifications::pick(&texts, lang).to_owned())
        .unwrap_or_default()
}

/// The sender's name in `lang`: the app's, or the hub's (`hub`).
pub(crate) fn source_name(
    apps: &HashMap<String, App>,
    pending: &Pending,
    lang: Language,
    hub: &str,
) -> String {
    pending
        .app_id
        .as_ref()
        .and_then(|id| apps.get(id))
        .map_or_else(
            || hub.to_owned(),
            |app| {
                app.manifest
                    .as_ref()
                    .map_or(app.slug.as_str(), |m| m.name_in(lang.code()))
                    .to_owned()
            },
        )
}

fn ids(items: &[Item]) -> Vec<String> {
    items.iter().map(|item| item.pending.id.clone()).collect()
}

/// A run's state; the sending account is loaded by the first recipient with
/// something due.
struct Run<'a> {
    state: &'a AppState,
    /// The run's point in time (tests set their own) and when it began:
    /// [`Self::now`] moves on from it.
    start: Timestamp,
    began: std::time::Instant,
    /// The hub's name, the sender of its own notifications.
    hub: String,
    delivery: Option<Result<Delivery, Unavailable>>,
    dropped: usize,
}

impl Run<'_> {
    /// The current point in time: the run's start plus the time since.
    fn now(&self) -> Timestamp {
        jiff::SignedDuration::try_from(self.began.elapsed())
            .ok()
            .and_then(|elapsed| self.start.checked_add(elapsed).ok())
            .unwrap_or(self.start)
    }

    async fn owner(&mut self, owner: Owner) -> anyhow::Result<()> {
        let now = self.now();
        let (at, hub) = (now.to_string(), self.hub.clone());
        let user = owner.profile.id.clone();
        let (stored, items) = db::call(&self.state.db, move |conn| {
            let stored = settings::load(conn, &user)?;
            let apps = apps_by_id(conn)?;
            let mut keep = Vec::new();
            let mut gone = Vec::new();
            for pending in deliveries::pending(conn, Channel::Email, &user, &at)? {
                if !wanted(conn, &owner, &apps, &pending, Channel::Email)? {
                    gone.push(pending.id);
                    continue;
                }
                let notice = Notice {
                    title: text_in(Some(&pending.title), stored.lang),
                    text: text_in(pending.body.as_deref(), stored.lang),
                    source: source_name(&apps, &pending, stored.lang, &hub),
                    path: pending.link.clone(),
                    at: created(&pending).unwrap_or(now),
                };
                keep.push(Item { pending, notice });
            }
            deliveries::delete(conn, &gone)?;
            Ok((stored, (owner, keep)))
        })
        .await?;
        let (owner, items) = items;
        let schedule = Schedule::of(&stored.settings);
        let plan = plan(&schedule, items, now);
        let due = match &plan {
            Plan::Wait => return Ok(()),
            Plan::Instant(due) | Plan::Digest(due) => due,
        };
        if self.unavailable().await? {
            self.dropped += due.len();
            return self.done(due).await;
        }
        // Preparing the account took a while: the quiet hours may have begun.
        if !schedule.open(self.now()) {
            return Ok(());
        }
        let format = stored.format();
        let to = Recipient {
            owner: &owner,
            format: &format,
        };
        match plan {
            Plan::Instant(items) => {
                for item in items {
                    // Each mail takes a while: the user may turn the topic
                    // off or lose access, the quiet hours may begin – the
                    // latter checked last, right before the mail.
                    if !still_wanted(self.state, &item.pending.id, Channel::Email, self.now())
                        .await?
                    {
                        self.done(std::slice::from_ref(&item)).await?;
                        continue;
                    }
                    if !schedule.open(self.now()) {
                        break;
                    }
                    let sent = self.send_instant(&to, &item).await;
                    self.settle(sent, std::slice::from_ref(&item)).await?;
                }
            }
            Plan::Digest(mut items) => {
                items.truncate(MAX_NOTICES);
                // Checked again right before the mail, as for single ones.
                let mut keep = Vec::with_capacity(items.len());
                for item in items {
                    if still_wanted(self.state, &item.pending.id, Channel::Email, self.now())
                        .await?
                    {
                        keep.push(item);
                    } else {
                        self.done(std::slice::from_ref(&item)).await?;
                    }
                }
                if keep.is_empty() || !schedule.open(self.now()) {
                    return Ok(());
                }
                let items = keep;
                let sent = self.send_digest(&to, &items).await;
                self.settle(sent, &items).await?;
            }
            Plan::Wait => {}
        }
        Ok(())
    }

    /// Loads the sending account on first use; `true` if there is none.
    async fn unavailable(&mut self) -> anyhow::Result<bool> {
        if self.delivery.is_none() {
            self.delivery = Some(Delivery::prepare(self.state).await?);
        }
        Ok(matches!(self.delivery, Some(Err(_))))
    }

    /// One mail for `item`, its button to the notification's link.
    async fn send_instant(&self, to: &Recipient<'_>, item: &Item) -> bool {
        let (email, name) = (&to.owner.profile.email, &to.owner.profile.display_name);
        self.deliver(to, |ctx| {
            DigestInstant {
                to: email,
                name,
                notice: &item.notice,
            }
            .render(ctx)
        })
        .await
    }

    /// The digest of `items` (at most [`MAX_NOTICES`]), newest first, each
    /// with its link.
    async fn send_digest(&self, to: &Recipient<'_>, items: &[Item]) -> bool {
        let notices: Vec<Notice> = items.iter().rev().map(|item| item.notice.clone()).collect();
        let (email, name) = (&to.owner.profile.email, &to.owner.profile.display_name);
        self.deliver(to, |ctx| {
            Digest {
                to: email,
                name,
                notices: &notices,
            }
            .render(ctx)
        })
        .await
    }

    /// Renders with `render` and sends; `false` on an error (logged).
    async fn deliver(
        &self,
        to: &Recipient<'_>,
        render: impl FnOnce(&Context<'_>) -> anyhow::Result<Mail>,
    ) -> bool {
        let Some(Ok(delivery)) = &self.delivery else {
            return false;
        };
        match delivery
            .send_at(self.state, to.format, self.now(), render)
            .await
        {
            Ok(Ok(())) => true,
            // The mailer logs the cause itself.
            Ok(Err(_)) => false,
            Err(error) => {
                tracing::warn!(
                    user = %to.owner.profile.id,
                    "notification not rendered: {error:#}"
                );
                false
            }
        }
    }

    /// After sending: delivered ones go, the others are tried again later.
    async fn settle(&self, sent: bool, items: &[Item]) -> anyhow::Result<()> {
        if sent {
            return self.done(items).await;
        }
        let ids = ids(items);
        // From the failure on, not from the run's start.
        let now = self.now();
        let retry = now.checked_add(RETRY).unwrap_or(now).to_string();
        let given_up = db::call(&self.state.db, move |conn| {
            deliveries::failed(conn, &ids, &retry, MAX_ATTEMPTS)
        })
        .await?;
        if given_up > 0 {
            tracing::warn!(
                given_up,
                "notifications by email dropped after {MAX_ATTEMPTS} attempts"
            );
        }
        Ok(())
    }

    async fn done(&self, items: &[Item]) -> anyhow::Result<()> {
        let ids = ids(items);
        db::call(&self.state.db, move |conn| deliveries::delete(conn, &ids)).await?;
        Ok(())
    }
}

/// A recipient with their time zone, formats and language.
struct Recipient<'a> {
    owner: &'a Owner,
    format: &'a Format,
}

#[cfg(test)]
mod tests {
    use jiff::tz::TimeZone;

    use super::*;
    use crate::notifications::schedule::Quiet;

    fn item(id: &str, created_at: &str) -> Item {
        Item {
            pending: Pending {
                id: id.into(),
                notification_id: format!("N{id}"),
                app_id: None,
                topic: "accounts".into(),
                title: r#"{"en":"Title"}"#.into(),
                body: None,
                link: None,
                created_at: created_at.into(),
                attempts: 0,
                live: true,
            },
            notice: Notice {
                title: "Title".into(),
                text: String::new(),
                source: "Roedy Hub".into(),
                path: None,
                at: Timestamp::UNIX_EPOCH,
            },
        }
    }

    fn at(text: &str) -> Timestamp {
        text.parse().unwrap()
    }

    #[test]
    fn plan_waits_for_the_digest_and_the_quiet_hours() {
        let berlin = TimeZone::get("Europe/Berlin").unwrap();
        let quiet = Quiet::new("22:00".parse().unwrap(), "07:00".parse().unwrap());
        let a = item("a", "2026-11-04T21:30:00Z"); // 22:30 local time
        let b = item("b", "2026-11-04T22:00:00Z");
        let both = || vec![a.clone(), b.clone()];

        let instant = Schedule::new(Rhythm::Instant, quiet, berlin.clone());
        assert_eq!(
            plan(&instant, both(), at("2026-11-05T05:59:00Z")),
            Plan::Wait
        );
        assert_eq!(
            plan(&instant, both(), at("2026-11-05T06:00:00Z")),
            Plan::Instant(both()),
            "one by one at the end of the quiet hours"
        );
        assert_eq!(
            plan(&instant, both(), at("2026-11-04T21:45:00Z")),
            Plan::Wait,
            "during the quiet hours, b not there yet"
        );

        let daily = Schedule::new(Rhythm::Daily, None, berlin);
        assert_eq!(plan(&daily, both(), at("2026-11-05T05:59:00Z")), Plan::Wait);
        assert_eq!(
            plan(&daily, both(), at("2026-11-05T06:00:00Z")),
            Plan::Digest(both())
        );
        assert_eq!(
            plan(&daily, Vec::new(), at("2026-11-06T06:00:00Z")),
            Plan::Wait
        );

        // Each with its own slot: one after this digest's 07:00 waits for
        // the next (07:00 Berlin = 06:00Z).
        let early = item("e", "2026-11-05T05:59:00Z");
        let late = item("l", "2026-11-05T06:01:00Z");
        assert_eq!(
            plan(
                &daily,
                vec![early.clone(), late],
                at("2026-11-05T06:02:00Z")
            ),
            Plan::Digest(vec![early])
        );

        // An unreadable time does not push the digest to tomorrow.
        let broken = item("c", "broken");
        let now = at("2026-11-05T12:00:00Z");
        assert_eq!(
            plan(&daily, vec![broken.clone()], now),
            Plan::Digest(vec![broken])
        );
    }

    #[test]
    fn texts_in_the_users_language() {
        let json = Some(r#"{"en":"Hello","de":"Hallo"}"#);
        assert_eq!(text_in(json, Language::German), "Hallo");
        assert_eq!(
            text_in(Some(r#"{"en":"Hello"}"#), Language::German),
            "Hello"
        );
        assert_eq!(text_in(None, Language::English), "");
    }
}
