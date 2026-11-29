//! Web push: the job sends what `notifications::send` queued with
//! `channel = 'push'` in `notification_deliveries` to every subscribed
//! browser of the recipient. It runs every minute and also as soon as a new
//! notification wakes it (`push::wake`), so usually right after it.
//!
//! The hub's security notices go out at once, also during quiet hours; quiet
//! hours hold everything else back until they end ([`Schedule::open`]).
//! Channels and status apply at sending time, as for email
//! (`notification_mailer::wanted`). Title and text in the recipient's
//! language, `tag` the notification's ID, the link opens on a click.
//!
//! Subscriptions the push service no longer knows (404, 410) are removed, as
//! are those past their `expirationTime`. If no browser accepted the message
//! and an error was temporary (429, 5xx, network), it is tried again after
//! [`RETRY`], at most [`MAX_ATTEMPTS`] times; if one accepted it, it counts as
//! delivered.
//!
//! Taken over from Roedy Mail (`crates/server/src/jobs/push_sender.rs`) with
//! the notifications' own texts and links.

use std::time::Duration;

use jiff::{SignedDuration, Timestamp};
use roedy_hub_contract::Channel;

use super::{
    Job,
    notification_mailer::{apps_by_id, text_in, wanted},
};
use crate::{
    app::AppState,
    db::{
        self,
        repo::{
            notification_deliveries::{self as deliveries, Owner, Pending},
            push_subscriptions,
        },
    },
    notifications::{HubTopic, schedule::Schedule},
    push::{self, Data, Message, Outcome, START_PATH, Sender, TTL, Urgency},
    settings::{self, Language},
};

/// Attempts per message.
pub const MAX_ATTEMPTS: u32 = 3;
/// Delay after a temporary error.
pub const RETRY: SignedDuration = SignedDuration::from_mins(5);

pub fn job() -> Job<AppState> {
    Job {
        name: "push_sender",
        first: Duration::from_secs(60),
        every: Duration::from_secs(60),
        run: |state| Box::pin(async move { run_at(&state, Timestamp::now()).await }),
        wake: Some(&push::WAKE),
    }
}

/// One run with `now` as the point in time (tests call it with their own).
pub async fn run_at(state: &AppState, now: Timestamp) -> anyhow::Result<()> {
    let at = now.to_string();
    let owners = db::call(&state.db, move |conn| {
        let expired = push_subscriptions::delete_expired(conn, &at)?;
        if expired > 0 {
            tracing::debug!(expired, "expired push subscriptions removed");
        }
        Ok(deliveries::owners(conn, Channel::Push, &at)?)
    })
    .await?;
    if owners.is_empty() {
        return Ok(());
    }
    let run = Run {
        state,
        now,
        sender: Sender::of(state).await?,
    };
    for owner in owners {
        let id = owner.profile.id.clone();
        if let Err(error) = run.owner(owner).await {
            tracing::warn!(user = %id, "push messages not sent: {error:#}");
        }
    }
    Ok(())
}

/// The hub's security notices: at once, with high urgency.
fn is_security(pending: &Pending) -> bool {
    pending.app_id.is_none() && pending.topic == HubTopic::Security.id()
}

/// What may go out at `now`: security always, everything else only outside
/// quiet hours.
fn due(schedule: &Schedule, pending: Vec<Pending>, now: Timestamp) -> Vec<Pending> {
    let open = schedule.open(now);
    pending
        .into_iter()
        .filter(|p| open || is_security(p))
        .collect()
}

struct Run<'a> {
    state: &'a AppState,
    now: Timestamp,
    sender: Sender,
}

impl Run<'_> {
    async fn owner(&self, owner: Owner) -> anyhow::Result<()> {
        let (user, at) = (owner.profile.id.clone(), self.now.to_string());
        let (stored, mut subscriptions, pending) = db::call(&self.state.db, move |conn| {
            let stored = settings::load(conn, &user)?;
            let apps = apps_by_id(conn)?;
            let subscriptions = push_subscriptions::of_user(conn, &user)?;
            let mut keep = Vec::new();
            let mut gone = Vec::new();
            for pending in deliveries::pending(conn, Channel::Push, &user, &at)? {
                // Without a browser there is nobody to deliver it to later.
                if !subscriptions.is_empty()
                    && wanted(conn, &owner, &apps, &pending, Channel::Push)?
                {
                    keep.push(pending);
                } else {
                    gone.push(pending.id);
                }
            }
            deliveries::delete(conn, &gone)?;
            Ok((stored, subscriptions, keep))
        })
        .await?;
        for one in due(&Schedule::of(&stored.settings), pending, self.now) {
            if subscriptions.is_empty() {
                // All of them gone with an earlier message of this run.
                self.settle(true, one).await?;
                continue;
            }
            let message = self.message(stored.lang, &one);
            let urgency = if is_security(&one) {
                Urgency::High
            } else {
                Urgency::Normal
            };
            let outcomes = self
                .sender
                .send_all(&subscriptions, &message, urgency, TTL)
                .await;
            let delivered = outcomes.contains(&Outcome::Delivered);
            let retry = outcomes.contains(&Outcome::Retry);
            let mut gone = Vec::new();
            let mut outcome = outcomes.iter();
            subscriptions.retain(|s| {
                let alive = outcome.next() != Some(&Outcome::Gone);
                if !alive {
                    gone.push(s.id.clone());
                }
                alive
            });
            if !gone.is_empty() {
                db::call(&self.state.db, move |conn| {
                    push_subscriptions::delete_gone(conn, &gone)
                })
                .await?;
            }
            self.settle(delivered || !retry, one).await?;
        }
        Ok(())
    }

    /// Title, text and link in the recipient's language.
    fn message(&self, lang: Language, pending: &Pending) -> Message {
        Message {
            title: text_in(Some(&pending.title), lang),
            body: text_in(pending.body.as_deref(), lang),
            icon: self.sender.icon.clone(),
            tag: pending.notification_id.clone(),
            data: Data {
                url: pending
                    .link
                    .clone()
                    .unwrap_or_else(|| START_PATH.to_owned()),
            },
        }
    }

    /// Gone when done, otherwise tried again later.
    async fn settle(&self, done: bool, pending: Pending) -> anyhow::Result<()> {
        let ids = vec![pending.id];
        if done {
            db::call(&self.state.db, move |conn| deliveries::delete(conn, &ids)).await?;
            return Ok(());
        }
        let retry = self.now.checked_add(RETRY).unwrap_or(self.now).to_string();
        let given_up = db::call(&self.state.db, move |conn| {
            deliveries::failed(conn, &ids, &retry, MAX_ATTEMPTS)
        })
        .await?;
        if given_up > 0 {
            tracing::warn!("push message dropped after {MAX_ATTEMPTS} attempts");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use jiff::{civil, tz::TimeZone};

    use super::*;
    use crate::{notifications::schedule::Quiet, settings::Digest};

    fn pending(id: &str, app: Option<&str>, topic: &str) -> Pending {
        Pending {
            id: id.into(),
            notification_id: format!("N{id}"),
            app_id: app.map(str::to_owned),
            topic: topic.into(),
            title: r#"{"en":"Title"}"#.into(),
            body: None,
            link: None,
            created_at: "2026-11-04T10:00:00Z".into(),
            attempts: 0,
            live: true,
        }
    }

    #[test]
    fn quiet_hours_hold_back_all_but_security() {
        let quiet = Quiet::new(civil::time(22, 0, 0, 0), civil::time(7, 0, 0, 0));
        let schedule = Schedule::new(
            Digest::Instant,
            quiet,
            TimeZone::get("Europe/Berlin").unwrap(),
        );
        let night: Timestamp = "2026-11-04T23:30:00Z".parse().unwrap();
        let morning: Timestamp = "2026-11-05T06:00:00Z".parse().unwrap();
        let list = || {
            vec![
                pending("1", None, "accounts"),
                pending("2", None, "security"),
                pending("3", Some("app"), "security"),
            ]
        };
        let ids = |list: Vec<Pending>| list.into_iter().map(|p| p.id).collect::<Vec<_>>();
        assert_eq!(ids(due(&schedule, list(), night)), ["2"]);
        assert_eq!(ids(due(&schedule, list(), morning)), ["1", "2", "3"]);
    }
}
