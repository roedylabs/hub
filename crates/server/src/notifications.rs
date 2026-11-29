//! Notifications at the bell (docs/app-contract.md › Notifications, plan
//! § 9.6 milestone 10.1).
//!
//! - **Topics:** the apps declare theirs in the manifest
//!   (`notifications.topics`, with default channels); the hub has its own
//!   ([`HubTopic`]): `security` (sign-ins, password, second factor, email
//!   change – in the app and by email always, so that a hijacked session
//!   cannot switch the warning off) and `accounts` (a Stalwart account
//!   needs a new sign-in or is almost full).
//! - **Channels** per topic and user ([`Channel`]): only `app` (the bell) is
//!   delivered yet; `email` and `push` are stored for milestone 10.2. A user's
//!   choice is stored only where it differs from the topic's defaults
//!   (`notification_channels`); locked channels are always on.
//! - **Storage:** texts by language (`{"en": …, "de": …}`), picked when
//!   reading in the user's language (`db::repo::notifications`, retention by
//!   the job `notification_retention`).
//! - **Live:** [`Notifier`] wakes the user's streams
//!   (`GET /api/v1/notifications/stream`) after every change that was
//!   committed – new, read or removed.
//!
//! Taken over in part from Roedy Mail (`events/mod.rs`: topics, channels and
//! the locked security channels).

use std::{
    collections::{BTreeMap, HashMap},
    sync::{Mutex, PoisonError},
};

pub use roedy_hub_contract::Channel;
use roedy_hub_contract::manifest::Texts;
use rusqlite::Connection;
use tokio::sync::watch;

use crate::{
    db::{
        self,
        repo::{
            notifications::{self as repo, Inserted, New},
            stalwart_accounts::{self, Account},
        },
    },
    i18n::{t, tf},
    settings::Language,
};

/// Languages the hub writes its own notifications in.
pub const LANGUAGES: [Language; 2] = [Language::English, Language::German];

/// Texts in every language of [`LANGUAGES`], built by `text`.
pub fn texts(text: impl Fn(Language) -> String) -> Texts {
    LANGUAGES
        .into_iter()
        .map(|lang| (lang.code().to_owned(), text(lang)))
        .collect()
}

/// The text of `texts` in `lang`, else in English.
pub fn pick(texts: &Texts, lang: Language) -> &str {
    roedy_hub_contract::manifest::text_in(texts, lang.code())
}

/// The hub's own topics.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HubTopic {
    /// Sign-ins, password, second factor and email change.
    Security,
    /// The user's Stalwart accounts: a new sign-in needed, storage almost
    /// full.
    Accounts,
}

impl HubTopic {
    pub const ALL: [Self; 2] = [Self::Security, Self::Accounts];

    pub fn id(self) -> &'static str {
        match self {
            Self::Security => "security",
            Self::Accounts => "accounts",
        }
    }

    pub fn parse(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|topic| topic.id() == id)
    }

    pub fn name(self, lang: Language) -> &'static str {
        t(lang, &format!("notification.topic.{}", self.id()))
    }

    pub fn description(self, lang: Language) -> &'static str {
        t(
            lang,
            &format!("notification.topic.{}.description", self.id()),
        )
    }

    /// The channels until the user chooses others.
    pub fn defaults(self) -> &'static [Channel] {
        &[Channel::App, Channel::Email]
    }

    /// Channels that are always on.
    pub fn locked(self) -> &'static [Channel] {
        match self {
            Self::Security => &[Channel::App, Channel::Email],
            Self::Accounts => &[],
        }
    }
}

/// The channels a user gets a topic on: their choice (or the defaults)
/// plus the locked ones, sorted.
pub fn effective(
    chosen: Option<&[Channel]>,
    defaults: &[Channel],
    locked: &[Channel],
) -> Vec<Channel> {
    let mut channels: Vec<Channel> = chosen.unwrap_or(defaults).to_vec();
    channels.extend_from_slice(locked);
    channels.sort_unstable();
    channels.dedup();
    channels
}

/// The channels the user gets a topic of `app_id` (`None`: the hub) on.
pub fn channels_for(
    conn: &Connection,
    user_id: &str,
    app_id: Option<&str>,
    topic: &str,
    defaults: &[Channel],
    locked: &[Channel],
) -> rusqlite::Result<Vec<Channel>> {
    let chosen = repo::channels_of(conn, user_id, repo::source(app_id), topic)?;
    Ok(effective(chosen.as_deref(), defaults, locked))
}

/// A notification to store, texts by language.
#[derive(Debug, Clone)]
pub struct Notification<'a> {
    pub user_id: &'a str,
    pub app_id: Option<&'a str>,
    pub topic: &'a str,
    pub title: &'a Texts,
    pub body: Option<&'a Texts>,
    pub link: Option<&'a str>,
    pub key: Option<&'a str>,
}

/// Stores a notification in the caller's transaction; the caller wakes the
/// user's streams after the commit ([`Notifier::changed`]).
pub fn store(conn: &Connection, n: &Notification<'_>) -> anyhow::Result<Inserted> {
    let id = db::new_id()?;
    let title = serde_json::to_string(n.title)?;
    let body = n.body.map(serde_json::to_string).transpose()?;
    Ok(repo::insert(
        conn,
        New {
            id: &id,
            user_id: n.user_id,
            app_id: n.app_id,
            topic: n.topic,
            title: &title,
            body: body.as_deref(),
            link: n.link,
            key: n.key,
        },
    )?)
}

/// Stores one of the hub's notifications in the caller's transaction, if
/// the user gets the topic at the bell; returns whether it did. The caller
/// wakes the user's streams after the commit.
pub fn hub(
    conn: &Connection,
    user_id: &str,
    topic: HubTopic,
    title: &Texts,
    body: Option<&Texts>,
    link: Option<&str>,
) -> anyhow::Result<bool> {
    let channels = channels_for(
        conn,
        user_id,
        None,
        topic.id(),
        topic.defaults(),
        topic.locked(),
    )?;
    if !channels.contains(&Channel::App) {
        return Ok(false);
    }
    store(
        conn,
        &Notification {
            user_id,
            app_id: None,
            topic: topic.id(),
            title,
            body,
            link,
            key: None,
        },
    )?;
    Ok(true)
}

/// From this share of its storage on, an account is almost full.
pub const QUOTA_ALERT_PERCENT: u64 = 90;

/// "Sign in to your account again" for the user's Stalwart account, in the
/// caller's transaction; returns whether it reached the bell.
pub fn account_needs_sign_in(
    conn: &Connection,
    user_id: &str,
    account_id: &str,
) -> anyhow::Result<bool> {
    let Some(account) = stalwart_accounts::get(conn, user_id, account_id)? else {
        return Ok(false);
    };
    let title = texts(|lang| t(lang, "notification.accounts.needs_sign_in.title").to_owned());
    let body = texts(|lang| {
        tf(
            lang,
            "notification.accounts.needs_sign_in.text",
            &[("email", &account.email)],
        )
    });
    let link = format!("/account/accounts/{account_id}");
    hub(
        conn,
        user_id,
        HubTopic::Accounts,
        &title,
        Some(&body),
        Some(&link),
    )
}

/// The used share of a storage in whole percent; `None` without a limit.
pub fn percent(used: Option<i64>, total: Option<i64>) -> Option<u64> {
    let (used, total) = (u64::try_from(used?).ok()?, u64::try_from(total?).ok()?);
    (total > 0).then(|| used.saturating_mul(100) / total)
}

/// "Storage almost full" when a check finds the account at
/// [`QUOTA_ALERT_PERCENT`] or more and the previous one did not (or there
/// was none), in the caller's transaction; returns whether it reached the
/// bell.
pub fn account_quota(
    conn: &Connection,
    account: &Account,
    before: Option<u64>,
    now: Option<u64>,
) -> anyhow::Result<bool> {
    let Some(now) = now.filter(|now| *now >= QUOTA_ALERT_PERCENT) else {
        return Ok(false);
    };
    if before.is_some_and(|before| before >= QUOTA_ALERT_PERCENT) {
        return Ok(false);
    }
    let title = texts(|lang| t(lang, "notification.accounts.quota.title").to_owned());
    let body = texts(|lang| {
        tf(
            lang,
            "notification.accounts.quota.text",
            &[("email", &account.email), ("percent", &now)],
        )
    });
    let link = format!("/account/accounts/{}", account.id);
    hub(
        conn,
        &account.user_id,
        HubTopic::Accounts,
        &title,
        Some(&body),
        Some(&link),
    )
}

/// Wakes the streams of a user's browsers after a change of their
/// notifications. Each user has a counter that grows with every change; a
/// stream waits for it to change and then reads the unread count.
#[derive(Default)]
pub struct Notifier {
    users: Mutex<HashMap<String, watch::Sender<u64>>>,
}

impl Notifier {
    /// A receiver that changes with every change of the user's
    /// notifications.
    pub fn subscribe(&self, user_id: &str) -> watch::Receiver<u64> {
        let mut users = self.users.lock().unwrap_or_else(PoisonError::into_inner);
        // Entries without streams are dropped while others are added.
        users.retain(|_, sender| sender.receiver_count() > 0);
        users
            .entry(user_id.to_owned())
            .or_insert_with(|| watch::Sender::new(0))
            .subscribe()
    }

    /// Tells the user's streams that something changed (after the commit).
    pub fn changed(&self, user_id: &str) {
        let users = self.users.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(sender) = users.get(user_id) {
            sender.send_modify(|count| *count = count.wrapping_add(1));
        }
    }

    /// How many users have open streams, for tests.
    pub fn watched(&self) -> usize {
        let users = self.users.lock().unwrap_or_else(PoisonError::into_inner);
        users.values().filter(|s| s.receiver_count() > 0).count()
    }
}

/// Topics by ID, for the settings and checks.
pub fn app_topics(
    manifest: &roedy_hub_contract::Manifest,
) -> BTreeMap<&str, &roedy_hub_contract::Topic> {
    manifest
        .notifications
        .iter()
        .flat_map(|n| n.topics.iter())
        .map(|topic| (topic.id.as_str(), topic))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::users::{
        Role,
        tests::{add, conn},
    };

    #[test]
    fn locked_channels_stay_on() {
        assert_eq!(
            effective(Some(&[]), &[Channel::App], &[Channel::Email, Channel::App]),
            [Channel::App, Channel::Email]
        );
        assert_eq!(
            effective(None, &[Channel::Push, Channel::App], &[]),
            [Channel::App, Channel::Push]
        );
        assert!(effective(Some(&[]), &[Channel::App], &[]).is_empty());
    }

    #[test]
    fn hub_topics_follow_the_users_choice_except_security() {
        let conn = conn();
        let alex = add(&conn, "alex", "alex@example.com", Role::User);
        let title = texts(|lang| lang.code().to_owned());
        for topic in HubTopic::ALL {
            repo::set_channels(&conn, &alex, "", topic.id(), Some(&[])).unwrap();
        }
        assert!(hub(&conn, &alex, HubTopic::Security, &title, None, None).unwrap());
        assert!(
            !hub(
                &conn,
                &alex,
                HubTopic::Accounts,
                &title,
                None,
                Some("/account")
            )
            .unwrap()
        );
        let list = repo::list(&conn, &alex, None, 10).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].topic, "security");
        assert_eq!(list[0].title, r#"{"de":"de","en":"en"}"#);
    }

    #[test]
    fn texts_by_language() {
        let both = texts(|lang| t(lang, "notification.topic.security").to_owned());
        assert_eq!(pick(&both, Language::German), "Sicherheit");
        assert_eq!(pick(&both, Language::English), "Security");
        assert_eq!(HubTopic::parse("accounts"), Some(HubTopic::Accounts));
        assert_eq!(HubTopic::parse("other"), None);
    }

    #[tokio::test]
    async fn the_notifier_wakes_the_users_streams() {
        let notifier = Notifier::default();
        let mut alex = notifier.subscribe("alex");
        let kim = notifier.subscribe("kim");
        notifier.changed("alex");
        notifier.changed("nobody");
        assert!(alex.has_changed().unwrap());
        alex.mark_unchanged();
        assert!(!kim.has_changed().unwrap());
        assert_eq!(notifier.watched(), 2);
        drop(kim);
        assert_eq!(notifier.watched(), 1);
    }
}
