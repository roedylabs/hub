//! What the copy of an account's data contains: JSON files (UTF-8, times in
//! UTC as in the API, texts in the user's language) and the profile picture.
//!
//! - `profile.json`: ID, name, email address, role, member since, password
//!   last changed, the avatar's colour and picture, the apps with the user's
//!   role in each.
//! - `settings.json`: the settings as `GET settings` holds them and the
//!   notification channels the user chose (topics left at their defaults
//!   are not listed).
//! - `security.json`: authenticator apps, recovery codes (how many, not the
//!   codes), passkeys, access tokens and the signed-in devices, as their
//!   pages list them.
//! - `log.json`: the own log as `GET auth/log` answers it.
//! - `notifications.json`: the bell as `GET notifications` answers it.
//! - `profile-picture.<png|jpg|webp>`: only with a photo.
//!
//! Hashes, secrets, codes, links from mails, push subscriptions,
//! invitations, other people's data and the apps' own data stay out.

use std::collections::HashMap;

use jiff::{Timestamp, civil::DateTime};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{Value, json};

use crate::{
    api,
    db::repo::{
        app_access,
        apps::{self, Status},
        avatars,
        notifications::{self, MAX_PER_USER},
        users,
    },
    geoip,
    images::Format,
    mailer::format::{full_name, named_zone},
    settings,
};

/// Prefix and suffix of the download's name (`roedy-hub-<name>.zip`).
const NAME_PREFIX: &str = "roedy-hub";
const NAME_SUFFIX: &str = ".zip";
/// Longest `<name>` in the download's name, in characters.
const NAME_MAX: usize = 48;

/// An account's data, ready to be packed.
#[derive(Debug)]
pub struct Content {
    /// Name of the download ([`file_name`]).
    pub file_name: String,
    /// Time of the entries in the archive: now, in the user's time zone
    /// (ZIP knows no zones; unpacking shows it as local time).
    pub at: DateTime,
    /// Path in the archive and content, in this order.
    pub files: Vec<(String, Vec<u8>)>,
}

/// Collects the data of `user_id`; `None` if the account is not active
/// (locked or removed). One snapshot: the caller runs it in a transaction.
pub fn collect(conn: &Connection, user_id: &str) -> anyhow::Result<Option<Content>> {
    let Some(credentials) = users::credentials_by_id(conn, user_id)? else {
        return Ok(None);
    };
    if !credentials.active {
        return Ok(None);
    }
    let user = &credentials.user;
    let stored = settings::load(conn, user_id)?;
    let lang = stored.lang;
    let apps = apps::list(conn)?;

    let photo = avatars::photo(conn, user_id)?.and_then(|(mime, data, _)| {
        let format = Format::of_mime(&mime)?;
        Some((format!("profile-picture.{}", format.extension()), data))
    });
    let avatar = avatars::get(conn, user_id)?;
    let created_at: String = conn.query_row(
        "SELECT created_at FROM users WHERE id = ?1",
        [user_id],
        |row| row.get(0),
    )?;
    let roles: HashMap<String, String> = app_access::roles(conn, user_id)?.into_iter().collect();
    let app_roles: Vec<Value> = apps
        .iter()
        .filter(|app| app.status == Status::Paired)
        .filter_map(|app| {
            let role = roles.get(&app.id)?;
            let name = app
                .manifest
                .as_ref()
                .map_or(app.slug.as_str(), |m| m.name_in(lang.code()));
            Some(json!({ "app": app.slug, "name": name, "role": role }))
        })
        .collect();
    let profile = json!({
        "id": user.id,
        "display_name": user.display_name,
        "email": user.email,
        "role": user.role.as_str(),
        "created_at": created_at,
        "password_changed_at": credentials.password_changed_at,
        "avatar_color": avatar.color,
        "profile_picture": photo.as_ref().map(|(name, _)| name),
        "apps": app_roles,
    });

    let slugs: HashMap<&str, &str> = apps
        .iter()
        .map(|app| (app.id.as_str(), app.slug.as_str()))
        .collect();
    let mut channels: Vec<(Option<&str>, String, Vec<_>)> = notifications::channels(conn, user_id)?
        .into_iter()
        .filter_map(|((source, topic), channels)| {
            let app = if source.is_empty() {
                None
            } else {
                Some(*slugs.get(source.as_str())?)
            };
            Some((app, topic, channels))
        })
        .collect();
    channels.sort();
    let channels: Vec<Value> = channels
        .into_iter()
        .map(|(app, topic, channels)| json!({ "app": app, "topic": topic, "channels": channels }))
        .collect();
    let settings = json!({
        "settings": serde_json::to_value(&stored.settings)?,
        "notification_channels": channels,
    });

    let totp = api::mfa::overview(conn, user_id)?;
    let sessions = crate::db::repo::sessions::list(conn, user_id)?;
    let devices: Vec<Value> = sessions
        .iter()
        .map(|listed| {
            let mut session = api::sessions::session_json(listed, false, lang);
            if let Some(fields) = session.as_object_mut() {
                fields.remove("current");
            }
            session
        })
        .collect();
    let security = json!({
        "authenticator_apps": totp["devices"],
        "recovery_codes": totp["recovery"],
        "passkeys": api::passkeys::overview(conn, user_id)?["passkeys"],
        "access_tokens": api::tokens::overview(conn, user_id)?["tokens"],
        "sessions": devices,
        "place_sources": geoip::credits(sessions.iter().filter_map(|s| s.place.as_ref())),
    });

    let mut files = vec![
        ("profile.json".to_owned(), pretty(&profile)?),
        ("settings.json".to_owned(), pretty(&settings)?),
        ("security.json".to_owned(), pretty(&security)?),
        (
            "log.json".to_owned(),
            pretty(&api::log::log_json(conn, user_id)?)?,
        ),
        (
            "notifications.json".to_owned(),
            pretty(&api::notifications::page_json(
                conn,
                user_id,
                None,
                MAX_PER_USER,
            )?)?,
        ),
    ];
    files.extend(photo);
    let at = Timestamp::now()
        .to_zoned_datetime(named_zone(stored.settings.time_zone.as_str()))
        .datetime();
    Ok(Some(Content {
        file_name: file_name(&user.display_name),
        at,
        files,
    }))
}

/// JSON with indentation and a final line break, for reading.
fn pretty(value: &impl Serialize) -> anyhow::Result<Vec<u8>> {
    let mut out = serde_json::to_vec_pretty(value)?;
    out.push(b'\n');
    Ok(out)
}

/// `roedy-hub-<name>.zip`: the name in reading order ("Example, Max" →
/// `max-example`), lowercase letters and digits of any script, everything
/// else one hyphen, at most [`NAME_MAX`] characters; `roedy-hub.zip` if
/// nothing is left.
pub fn file_name(display_name: &str) -> String {
    let mut slug = String::new();
    for c in full_name(display_name).chars() {
        if slug.chars().count() >= NAME_MAX {
            break;
        }
        if c.is_alphanumeric() {
            slug.extend(c.to_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let slug: String = slug.chars().take(NAME_MAX).collect();
    let slug = slug.trim_end_matches('-');
    if slug.is_empty() {
        format!("{NAME_PREFIX}{NAME_SUFFIX}")
    } else {
        format!("{NAME_PREFIX}-{slug}{NAME_SUFFIX}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_name_follows_the_display_name() {
        assert_eq!(file_name("Max Example"), "roedy-hub-max-example.zip");
        assert_eq!(file_name("Example, Max"), "roedy-hub-max-example.zip");
        assert_eq!(file_name("  Zoë  O'Neil "), "roedy-hub-zoë-o-neil.zip");
        assert_eq!(file_name("ÄRGER über Öl"), "roedy-hub-ärger-über-öl.zip");
        assert_eq!(file_name("山田 太郎"), "roedy-hub-山田-太郎.zip");
        assert_eq!(file_name("../../etc/passwd"), "roedy-hub-etc-passwd.zip");
        assert_eq!(file_name("\"; rm -rf /"), "roedy-hub-rm-rf.zip");
        assert_eq!(file_name("---"), "roedy-hub.zip");
        assert_eq!(file_name(""), "roedy-hub.zip");
        let long = file_name(&"a".repeat(100));
        assert_eq!(long, format!("roedy-hub-{}.zip", "a".repeat(NAME_MAX)));
        let cut = file_name(&format!("{} b", "a".repeat(NAME_MAX - 1)));
        assert_eq!(cut, format!("roedy-hub-{}.zip", "a".repeat(NAME_MAX - 1)));
    }
}
