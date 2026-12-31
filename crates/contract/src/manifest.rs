//! The manifest an app describes itself with (contract § 8), and its rules.
//!
//! [`Manifest::parse`] checks a manifest as JSON the way the hub does when
//! an app pairs or sends it again: field by field, so that the answer names
//! every field that breaks a rule (`400 invalid_manifest` with `fields`).
//! Unknown fields are ignored. The icons (the manifest's and its entries')
//! are only checked for their type and size here; the hub sanitizes the SVGs
//! itself and rejects what it cannot sanitize or what has no square
//! `viewBox`.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// The contract versions this crate implements.
pub const SUPPORTED_CONTRACTS: [u64; 1] = [1];

/// Longest icon, in bytes of the SVG document.
pub const MAX_ICON_BYTES: usize = 64 * 1024;
/// Longest name per language, in characters.
pub const MAX_NAME_CHARS: usize = 40;
/// Longest description per language, in characters.
pub const MAX_DESCRIPTION_CHARS: usize = 200;
/// Most roles per app.
pub const MAX_ROLES: usize = 16;
/// Longest `home`, in bytes.
pub const MAX_HOME_LEN: usize = 256;
/// Longest `version`, in bytes.
pub const MAX_VERSION_LEN: usize = 64;
/// Most notification topics per app.
pub const MAX_TOPICS: usize = 32;
/// Most entries per app (`entries`).
pub const MAX_ENTRIES: usize = 8;
/// Longest address (`updates.url`, `source.url`), in bytes.
pub const MAX_URL_LEN: usize = 512;
/// Longest `source.license`, in characters.
pub const MAX_LICENSE_CHARS: usize = 100;
/// Languages every name and description has.
pub const REQUIRED_LANGUAGES: [&str; 2] = ["en", "de"];

/// Texts by language code, e.g. `{"en": "Mail", "de": "Mail"}`.
pub type Texts = BTreeMap<String, String>;

/// A manifest that keeps the rules of contract § 8.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub contract: u64,
    pub id: String,
    pub version: String,
    pub name: Texts,
    pub description: Texts,
    /// The SVG document.
    pub icon: String,
    #[serde(default = "default_home")]
    pub home: String,
    pub roles: Vec<Role>,
    /// The topics of the app's notifications (contract § 8, § 7.1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notifications: Option<Notifications>,
    /// Where the hub learns the app's newest version (contract § 8); without
    /// it the hub only shows the installed version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updates: Option<UpdateSource>,
    /// Where the app's source code is, for administrators and everyone who
    /// uses the app (contract § 8).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<Source>,
    /// The app lists the licences of what it ships, for its page in the hub's
    /// administration (contract § 8, § 7.3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub licenses: Option<Licenses>,
    /// The app answers the hub's search across apps (contract § 8, § 7.2);
    /// never together with `entries`, which name it per entry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search: Option<Search>,
    /// What the home page, the app switcher and the search show of the app
    /// in its place (contract § 8): up to [`MAX_ENTRIES`], each `id` and
    /// `home` once; empty for an app without entries, which is shown as
    /// one app from `name`, `description`, `icon`, `home` and `search`
    /// ([`Self::shown`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub entries: Vec<Entry>,
}

/// An entry of an app (`entries` in the manifest): shown on the home page,
/// in the app switcher and in the search like an app of its own, with the
/// app's access, roles and status.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    /// `^[a-z][a-z0-9-]{0,31}$`, unique in the app; stable, since the hub
    /// names it in addresses (the icon, the search).
    pub id: String,
    pub name: Texts,
    pub description: Texts,
    /// The SVG document, by the rules of the manifest's `icon`.
    pub icon: String,
    /// Start path relative to the app's prefix, by the rules of the
    /// manifest's `home` ([`is_valid_home`]).
    pub home: String,
    /// The entry answers the search across apps, asked with `entry=<id>`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search: Option<Search>,
}

/// What the hub shows in an app's place: an [`Entry`], or for an app
/// without entries the app itself (`id` `None`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Shown<'a> {
    /// The entry's `id`; `None` for the app itself.
    pub id: Option<&'a str>,
    pub name: &'a Texts,
    pub description: &'a Texts,
    pub icon: &'a str,
    pub home: &'a str,
    pub search: bool,
}

impl Shown<'_> {
    /// The name in `lang`, else in English.
    pub fn name_in(&self, lang: &str) -> &str {
        text_in(self.name, lang)
    }

    /// The description in `lang`, else in English.
    pub fn description_in(&self, lang: &str) -> &str {
        text_in(self.description, lang)
    }
}

/// The app takes part in the search across apps (`search` in the manifest):
/// it answers `GET /<slug>/_roedy/v1/search` (contract § 7.2). An object, so
/// that options can follow; unknown fields in it are ignored.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Search {}

/// The app's source code (`source` in the manifest): the hub links it, but
/// never asks its address for anything.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Source {
    /// Where the source code is, by the rules of `updates.url`
    /// ([`is_https_url`]).
    pub url: String,
    /// The app's own licence, best as an SPDX expression: `AGPL-3.0`.
    pub license: String,
}

/// The app lists the licences of what it ships (`licenses` in the manifest):
/// it answers `GET /<slug>/_roedy/v1/licenses` (contract § 7.3). An object,
/// so that options can follow; unknown fields in it are ignored.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Licenses {}

/// What the app tells its users about (`notifications` in the manifest).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Notifications {
    /// Up to [`MAX_TOPICS`], each `id` once.
    pub topics: Vec<Topic>,
}

/// A topic of notifications: what users turn on and off per channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Topic {
    /// `^[a-z][a-z0-9_-]{0,31}$`, as a role's.
    pub id: String,
    pub name: Texts,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<Texts>,
    /// The channels a user gets the topic on until they choose others.
    #[serde(default = "default_channels")]
    pub channels: Vec<Channel>,
}

/// A way a notification reaches the user: the bell, email (on its own or in
/// the user's digest) or web push to the user's browsers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    /// The bell in the hub's frame.
    App,
    /// By email.
    Email,
    /// Web push to the user's browsers.
    Push,
}

impl Channel {
    /// Every channel, in the order the settings show them.
    pub const ALL: [Self; 3] = [Self::App, Self::Email, Self::Push];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::App => "app",
            Self::Email => "email",
            Self::Push => "push",
        }
    }

    /// The channel of a name, `None` for an unknown one.
    pub fn parse(name: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|channel| channel.as_str() == name)
    }
}

fn default_channels() -> Vec<Channel> {
    vec![Channel::App]
}

impl Notifications {
    /// The topic with this ID.
    pub fn topic(&self, id: &str) -> Option<&Topic> {
        self.topics.iter().find(|topic| topic.id == id)
    }
}

/// Where the hub looks for an app's newest version (`updates` in the
/// manifest): exactly one of the two.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateSource {
    /// A public GitHub repository, `owner/name`: the newest release that is
    /// neither a draft nor a pre-release.
    Github(String),
    /// An `https` address of a release feed, `{"version": …, "notes": …}`.
    Url(String),
}

/// A role in the app (contract § 8, § 11).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Role {
    pub id: String,
    pub name: Texts,
    pub description: Texts,
    /// The role new users get.
    #[serde(default, skip_serializing_if = "is_false")]
    pub default: bool,
    /// The role that gives full control of the app.
    #[serde(default, skip_serializing_if = "is_false")]
    pub admin: bool,
}

#[expect(
    clippy::trivially_copy_pass_by_ref,
    reason = "serde passes a reference"
)]
fn is_false(value: &bool) -> bool {
    !*value
}

fn default_home() -> String {
    "/".to_owned()
}

/// Why a manifest is not accepted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManifestError {
    /// `contract` names a version the hub does not implement:
    /// `400 unsupported_contract` with `supported`.
    UnsupportedContract,
    /// Fields break the rules: `400 invalid_manifest` with `fields`, per
    /// field (a path such as `roles.1.id`) a code.
    Invalid(BTreeMap<String, &'static str>),
}

impl Manifest {
    /// Checks a manifest. `contract` is read first: a version this crate
    /// does not implement is [`ManifestError::UnsupportedContract`] whatever
    /// else the manifest holds. Every other rule is checked and all broken
    /// ones are named.
    pub fn parse(value: &Value) -> Result<Self, ManifestError> {
        let mut errors = Errors::default();
        let Some(object) = value.as_object() else {
            errors.add("manifest", "invalid");
            return Err(errors.into_error());
        };
        match object.get("contract") {
            None | Some(Value::Null) => errors.add("contract", "required"),
            Some(Value::Number(n)) if n.as_u64().is_some() => {
                if !n.as_u64().is_some_and(|v| SUPPORTED_CONTRACTS.contains(&v)) {
                    return Err(ManifestError::UnsupportedContract);
                }
            }
            Some(_) => errors.add("contract", "invalid"),
        }
        let id = errors.string(object, "id").filter(|id| {
            let valid = is_valid_manifest_id(id);
            if !valid {
                errors.add("id", "invalid");
            }
            valid
        });
        let version = errors.string(object, "version").filter(|version| {
            let valid = version.len() <= MAX_VERSION_LEN && is_semver(version);
            if !valid {
                errors.add("version", "invalid");
            }
            valid
        });
        let name = errors.texts(object, "name", 1, MAX_NAME_CHARS);
        let description = errors.texts(object, "description", 0, MAX_DESCRIPTION_CHARS);
        let icon = errors.string(object, "icon").filter(|icon| {
            let fits = icon.len() <= MAX_ICON_BYTES;
            if !fits {
                errors.add("icon", "too_large");
            }
            fits
        });
        let home = match object.get("home") {
            None | Some(Value::Null) => Some(default_home()),
            Some(Value::String(home)) if is_valid_home(home) => Some(home.clone()),
            Some(_) => {
                errors.add("home", "invalid");
                None
            }
        };
        let roles = errors.roles(object);
        let notifications = errors.notifications(object);
        let updates = errors.updates(object);
        let source = errors.source(object);
        let licenses = errors.options(object.get("licenses"), "licenses");
        let search = errors.options(object.get("search"), "search");
        let entries = errors.entries(object);
        let has_entries =
            matches!(object.get("entries"), Some(Value::Array(list)) if !list.is_empty());
        if search.is_some() && has_entries {
            // With entries, each entry names the search itself.
            errors.add("search", "invalid");
        }
        match (id, version, name, description, icon, home, roles, entries) {
            (
                Some(id),
                Some(version),
                Some(name),
                Some(description),
                Some(icon),
                Some(home),
                Some(roles),
                Some(entries),
            ) if errors.0.is_empty() => Ok(Self {
                contract: 1,
                id,
                version,
                name,
                description,
                icon,
                home,
                roles,
                notifications,
                updates,
                source,
                licenses,
                search,
                entries,
            }),
            _ => Err(errors.into_error()),
        }
    }

    /// The role new users get: exactly one after [`Self::parse`]; `None`
    /// only for a manifest built or deserialized without it.
    pub fn default_role(&self) -> Option<&Role> {
        self.roles.iter().find(|role| role.default)
    }

    /// The role that gives full control, if the app has one.
    pub fn admin_role(&self) -> Option<&Role> {
        self.roles.iter().find(|role| role.admin)
    }

    /// The role administrators of the hub get after pairing (contract
    /// § 11): the admin role, otherwise the default role.
    pub fn role_for_hub_admins(&self) -> Option<&Role> {
        self.admin_role().or_else(|| self.default_role())
    }

    /// Whether the app has a role with this ID.
    pub fn has_role(&self, id: &str) -> bool {
        self.roles.iter().any(|role| role.id == id)
    }

    /// The name in `lang`, else in English.
    pub fn name_in(&self, lang: &str) -> &str {
        text_in(&self.name, lang)
    }

    /// The description in `lang`, else in English.
    pub fn description_in(&self, lang: &str) -> &str {
        text_in(&self.description, lang)
    }

    /// What the home page, the app switcher and the search show in the
    /// app's place, in the manifest's order: its entries, or without
    /// entries the app itself. Never empty.
    pub fn shown(&self) -> Vec<Shown<'_>> {
        if self.entries.is_empty() {
            return vec![Shown {
                id: None,
                name: &self.name,
                description: &self.description,
                icon: &self.icon,
                home: &self.home,
                search: self.search.is_some(),
            }];
        }
        self.entries
            .iter()
            .map(|entry| Shown {
                id: Some(&entry.id),
                name: &entry.name,
                description: &entry.description,
                icon: &entry.icon,
                home: &entry.home,
                search: entry.search.is_some(),
            })
            .collect()
    }

    /// The entry with this ID.
    pub fn entry(&self, id: &str) -> Option<&Entry> {
        self.entries.iter().find(|entry| entry.id == id)
    }
}

/// The text in `lang`, else in English (always there after
/// [`Manifest::parse`]).
pub fn text_in<'a>(texts: &'a Texts, lang: &str) -> &'a str {
    texts
        .get(lang)
        .or_else(|| texts.get("en"))
        .map_or("", String::as_str)
}

/// Collects the broken rules.
#[derive(Default)]
struct Errors(BTreeMap<String, &'static str>);

impl Errors {
    fn add(&mut self, field: &str, code: &'static str) {
        self.0.entry(field.to_owned()).or_insert(code);
    }

    fn into_error(self) -> ManifestError {
        ManifestError::Invalid(self.0)
    }

    /// A required string field.
    fn string(&mut self, object: &Map<String, Value>, field: &str) -> Option<String> {
        self.string_at(object, field, field)
    }

    fn string_at(&mut self, object: &Map<String, Value>, key: &str, path: &str) -> Option<String> {
        match object.get(key) {
            None | Some(Value::Null) => {
                self.add(path, "required");
                None
            }
            Some(Value::String(value)) => Some(value.clone()),
            Some(_) => {
                self.add(path, "invalid");
                None
            }
        }
    }

    /// Texts by language with `en` and `de`, each `min..=max` characters.
    fn texts(
        &mut self,
        object: &Map<String, Value>,
        field: &str,
        min: usize,
        max: usize,
    ) -> Option<Texts> {
        self.texts_at(object.get(field), field, min, max)
    }

    fn texts_at(
        &mut self,
        value: Option<&Value>,
        path: &str,
        min: usize,
        max: usize,
    ) -> Option<Texts> {
        let object = match value {
            None | Some(Value::Null) => {
                self.add(path, "required");
                return None;
            }
            Some(Value::Object(object)) => object,
            Some(_) => {
                self.add(path, "invalid");
                return None;
            }
        };
        let before = self.0.len();
        let mut texts = Texts::new();
        for (lang, text) in object {
            let field = format!("{path}.{lang}");
            if !is_language(lang) {
                self.add(&field, "invalid");
                continue;
            }
            let Some(text) = text.as_str() else {
                self.add(&field, "invalid");
                continue;
            };
            let chars = text.chars().count();
            if chars < min || text.trim().len() < min {
                self.add(&field, "required");
            } else if chars > max {
                self.add(&field, "too_long");
            } else if text.chars().any(char::is_control) {
                self.add(&field, "invalid");
            } else {
                texts.insert(lang.clone(), text.to_owned());
            }
        }
        for lang in REQUIRED_LANGUAGES {
            if !object.contains_key(lang) {
                self.add(&format!("{path}.{lang}"), "required");
            }
        }
        (self.0.len() == before).then_some(texts)
    }

    /// An optional object that has no options yet (`search`, `licenses`);
    /// unknown fields in it are ignored.
    fn options<T: Default>(&mut self, value: Option<&Value>, path: &str) -> Option<T> {
        match value {
            None | Some(Value::Null) => None,
            Some(Value::Object(_)) => Some(T::default()),
            Some(_) => {
                self.add(path, "invalid");
                None
            }
        }
    }

    /// The optional `entries`: 1 to [`MAX_ENTRIES`] entries, each `id` and
    /// `home` once. `Some(vec![])` when absent, `None` when broken.
    fn entries(&mut self, object: &Map<String, Value>) -> Option<Vec<Entry>> {
        let list = match object.get("entries") {
            None | Some(Value::Null) => return Some(Vec::new()),
            Some(Value::Array(list)) => list,
            Some(_) => {
                self.add("entries", "invalid");
                return None;
            }
        };
        if list.is_empty() {
            self.add("entries", "required");
            return None;
        }
        if list.len() > MAX_ENTRIES {
            self.add("entries", "too_many");
            return None;
        }
        let before = self.0.len();
        let mut entries = Vec::with_capacity(list.len());
        let (mut ids, mut homes) = (
            std::collections::BTreeSet::new(),
            std::collections::BTreeSet::new(),
        );
        for (i, value) in list.iter().enumerate() {
            let path = format!("entries.{i}");
            let Some(entry) = value.as_object() else {
                self.add(&path, "invalid");
                continue;
            };
            let id = self
                .string_at(entry, "id", &format!("{path}.id"))
                .filter(|id| {
                    let valid = is_valid_entry_id(id);
                    if !valid {
                        self.add(&format!("{path}.id"), "invalid");
                    } else if !ids.insert(id.clone()) {
                        self.add(&format!("{path}.id"), "duplicate");
                    }
                    valid
                });
            let name = self.texts_at(
                entry.get("name"),
                &format!("{path}.name"),
                1,
                MAX_NAME_CHARS,
            );
            let description = self.texts_at(
                entry.get("description"),
                &format!("{path}.description"),
                0,
                MAX_DESCRIPTION_CHARS,
            );
            let icon = self
                .string_at(entry, "icon", &format!("{path}.icon"))
                .filter(|icon| {
                    let fits = icon.len() <= MAX_ICON_BYTES;
                    if !fits {
                        self.add(&format!("{path}.icon"), "too_large");
                    }
                    fits
                });
            let home = self
                .string_at(entry, "home", &format!("{path}.home"))
                .filter(|home| {
                    let valid = is_valid_home(home);
                    if !valid {
                        self.add(&format!("{path}.home"), "invalid");
                    } else if !homes.insert(home.clone()) {
                        self.add(&format!("{path}.home"), "duplicate");
                    }
                    valid
                });
            let search = self.options(entry.get("search"), &format!("{path}.search"));
            if let (Some(id), Some(name), Some(description), Some(icon), Some(home)) =
                (id, name, description, icon, home)
            {
                entries.push(Entry {
                    id,
                    name,
                    description,
                    icon,
                    home,
                    search,
                });
            }
        }
        (self.0.len() == before).then_some(entries)
    }

    /// The optional `notifications` object with up to [`MAX_TOPICS`] topics
    /// with unique IDs; unknown fields are ignored.
    fn notifications(&mut self, object: &Map<String, Value>) -> Option<Notifications> {
        let fields = match object.get("notifications") {
            None | Some(Value::Null) => return None,
            Some(Value::Object(fields)) => fields,
            Some(_) => {
                self.add("notifications", "invalid");
                return None;
            }
        };
        let list = match fields.get("topics") {
            None | Some(Value::Null) => return Some(Notifications::default()),
            Some(Value::Array(list)) => list,
            Some(_) => {
                self.add("notifications.topics", "invalid");
                return None;
            }
        };
        if list.len() > MAX_TOPICS {
            self.add("notifications.topics", "too_many");
            return None;
        }
        let mut topics = Vec::with_capacity(list.len());
        let mut ids = std::collections::BTreeSet::new();
        for (i, value) in list.iter().enumerate() {
            let path = format!("notifications.topics.{i}");
            let Some(topic) = value.as_object() else {
                self.add(&path, "invalid");
                continue;
            };
            let id = self
                .string_at(topic, "id", &format!("{path}.id"))
                .filter(|id| {
                    let valid = is_valid_role_id(id);
                    if !valid {
                        self.add(&format!("{path}.id"), "invalid");
                    } else if !ids.insert(id.clone()) {
                        self.add(&format!("{path}.id"), "duplicate");
                    }
                    valid
                });
            let name = self.texts_at(
                topic.get("name"),
                &format!("{path}.name"),
                1,
                MAX_NAME_CHARS,
            );
            let description = match topic.get("description") {
                None | Some(Value::Null) => Some(None),
                value => self
                    .texts_at(
                        value,
                        &format!("{path}.description"),
                        0,
                        MAX_DESCRIPTION_CHARS,
                    )
                    .map(Some),
            };
            let channels = self.channels(topic.get("channels"), &format!("{path}.channels"));
            if let (Some(id), Some(name), Some(description), Some(channels)) =
                (id, name, description, channels)
            {
                topics.push(Topic {
                    id,
                    name,
                    description,
                    channels,
                });
            }
        }
        Some(Notifications { topics })
    }

    /// A topic's default channels: missing means `["app"]`; each known
    /// channel at most once.
    fn channels(&mut self, value: Option<&Value>, path: &str) -> Option<Vec<Channel>> {
        let list = match value {
            None | Some(Value::Null) => return Some(default_channels()),
            Some(Value::Array(list)) => list,
            Some(_) => {
                self.add(path, "invalid");
                return None;
            }
        };
        let mut channels = Vec::with_capacity(list.len());
        for value in list {
            match value.as_str().and_then(Channel::parse) {
                Some(channel) if !channels.contains(&channel) => channels.push(channel),
                Some(_) => {
                    self.add(path, "duplicate");
                    return None;
                }
                None => {
                    self.add(path, "invalid");
                    return None;
                }
            }
        }
        channels.sort_unstable();
        Some(channels)
    }

    /// The optional `updates` object with exactly one of `github` and
    /// `url`; unknown fields in it are ignored like everywhere else.
    fn updates(&mut self, object: &Map<String, Value>) -> Option<UpdateSource> {
        let fields = match object.get("updates") {
            None | Some(Value::Null) => return None,
            Some(Value::Object(fields)) => fields,
            Some(_) => {
                self.add("updates", "invalid");
                return None;
            }
        };
        let field = |key: &str| fields.get(key).filter(|value| !value.is_null());
        match (field("github"), field("url")) {
            (Some(Value::String(repo)), None) if is_github_repository(repo) => {
                Some(UpdateSource::Github(repo.clone()))
            }
            (Some(_), None) => {
                self.add("updates.github", "invalid");
                None
            }
            (None, Some(Value::String(url))) if is_https_url(url) => {
                Some(UpdateSource::Url(url.clone()))
            }
            (None, Some(_)) => {
                self.add("updates.url", "invalid");
                None
            }
            // Neither, or both.
            _ => {
                self.add("updates", "invalid");
                None
            }
        }
    }

    /// The optional `source` object with both `url` and `license`; unknown
    /// fields in it are ignored.
    fn source(&mut self, object: &Map<String, Value>) -> Option<Source> {
        let fields = match object.get("source") {
            None | Some(Value::Null) => return None,
            Some(Value::Object(fields)) => fields,
            Some(_) => {
                self.add("source", "invalid");
                return None;
            }
        };
        let mut text = |key: &str, broken: fn(&str) -> Option<&'static str>| {
            let path = format!("source.{key}");
            let text = self.string_at(fields, key, &path)?;
            match broken(&text) {
                Some(code) => {
                    self.add(&path, code);
                    None
                }
                None => Some(text),
            }
        };
        let url = text("url", |url| match url {
            _ if url.len() > MAX_URL_LEN => Some("too_long"),
            _ if !is_https_url(url) => Some("invalid"),
            _ => None,
        });
        let license = text("license", |license| match license {
            _ if license.trim().is_empty() => Some("required"),
            _ if license.chars().count() > MAX_LICENSE_CHARS => Some("too_long"),
            _ if license.chars().any(char::is_control) => Some("invalid"),
            _ => None,
        });
        Some(Source {
            url: url?,
            license: license?,
        })
    }

    /// 1 to [`MAX_ROLES`] roles with unique IDs, exactly one default and at
    /// most one admin role.
    fn roles(&mut self, object: &Map<String, Value>) -> Option<Vec<Role>> {
        let list = match object.get("roles") {
            None | Some(Value::Null) => {
                self.add("roles", "required");
                return None;
            }
            Some(Value::Array(list)) => list,
            Some(_) => {
                self.add("roles", "invalid");
                return None;
            }
        };
        if list.is_empty() {
            self.add("roles", "required");
            return None;
        }
        if list.len() > MAX_ROLES {
            self.add("roles", "too_many");
            return None;
        }
        let before = self.0.len();
        let mut roles = Vec::with_capacity(list.len());
        // Every valid ID seen, also of roles with other broken fields, so
        // that a duplicate is named together with them.
        let mut ids = std::collections::BTreeSet::new();
        for (i, value) in list.iter().enumerate() {
            let path = format!("roles.{i}");
            let Some(role) = value.as_object() else {
                self.add(&path, "invalid");
                continue;
            };
            let id = self.string_at(role, "id", &format!("{path}.id"));
            let id = id.filter(|id| {
                let valid = is_valid_role_id(id);
                if !valid {
                    self.add(&format!("{path}.id"), "invalid");
                } else if !ids.insert(id.clone()) {
                    self.add(&format!("{path}.id"), "duplicate");
                }
                valid
            });
            let name = self.texts_at(role.get("name"), &format!("{path}.name"), 1, MAX_NAME_CHARS);
            let description = self.texts_at(
                role.get("description"),
                &format!("{path}.description"),
                0,
                MAX_DESCRIPTION_CHARS,
            );
            let mut flag = |key: &str| match role.get(key) {
                None | Some(Value::Null) => false,
                Some(Value::Bool(value)) => *value,
                Some(_) => {
                    self.add(&format!("{path}.{key}"), "invalid");
                    false
                }
            };
            let (default, admin) = (flag("default"), flag("admin"));
            if let (Some(id), Some(name), Some(description)) = (id, name, description) {
                roles.push(Role {
                    id,
                    name,
                    description,
                    default,
                    admin,
                });
            }
        }
        if self.0.len() != before {
            return None;
        }
        if roles.iter().filter(|role| role.default).count() != 1 {
            self.add("roles", "default_role");
            return None;
        }
        if roles.iter().filter(|role| role.admin).count() > 1 {
            self.add("roles", "admin_role");
            return None;
        }
        Some(roles)
    }
}

/// `id` of a manifest: `^[a-z][a-z0-9.-]{1,63}$`.
pub fn is_valid_manifest_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    (2..=64).contains(&bytes.len())
        && bytes[0].is_ascii_lowercase()
        && bytes[1..]
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-'))
}

/// `id` of a role: `^[a-z][a-z0-9_-]{0,31}$`.
pub fn is_valid_role_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    (1..=32).contains(&bytes.len())
        && bytes[0].is_ascii_lowercase()
        && bytes[1..]
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'))
}

/// `id` of an entry: `^[a-z][a-z0-9-]{0,31}$`.
pub fn is_valid_entry_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    (1..=32).contains(&bytes.len())
        && bytes[0].is_ascii_lowercase()
        && bytes[1..]
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

/// A language code as a key of [`Texts`]: two or three lowercase letters,
/// optionally followed by subtags (`pt-BR`, `zh-Hant`).
fn is_language(code: &str) -> bool {
    let mut parts = code.split('-');
    let primary = parts.next().unwrap_or_default();
    (2..=3).contains(&primary.len())
        && primary.bytes().all(|b| b.is_ascii_lowercase())
        && code.len() <= 35
        && parts.all(|part| {
            (1..=8).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_alphanumeric())
        })
}

/// `home`: a path up to [`MAX_HOME_LEN`] bytes that [`stays_below_prefix`]
/// and does not end with `/`, except for `/` itself: no address the hub
/// shows ends with one.
pub fn is_valid_home(home: &str) -> bool {
    let path = without_query(home);
    home.len() <= MAX_HOME_LEN && stays_below_prefix(home) && (path == "/" || !path.ends_with('/'))
}

/// A path, with or without a query, that starts with exactly one `/`,
/// without `\`, control characters, spaces, fragment or `.`/`..` segments, so
/// that `/<slug><path>` stays inside the app's prefix.
pub fn stays_below_prefix(path: &str) -> bool {
    path.starts_with('/')
        && !path.starts_with("//")
        && !path.contains(['\\', '#'])
        && !path.chars().any(|c| c.is_control() || c.is_whitespace())
        && without_query(path).split('/').all(|segment| {
            // Browsers read `%2e` as a dot in a path segment too.
            let segment = segment.to_ascii_lowercase().replace("%2e", ".");
            segment != "." && segment != ".."
        })
}

/// `path` up to its query.
fn without_query(path: &str) -> &str {
    path.split('?').next().unwrap_or_default()
}

/// `updates.github`: `owner/name` as GitHub allows them – the owner 1–39
/// letters, digits and inner hyphens, the name 1–100 letters, digits, `.`,
/// `_` and `-`, but not `.` or `..`.
pub fn is_github_repository(repo: &str) -> bool {
    let Some((owner, name)) = repo.split_once('/') else {
        return false;
    };
    (1..=39).contains(&owner.len())
        && owner
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && !owner.starts_with('-')
        && !owner.ends_with('-')
        && (1..=100).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && name != "."
        && name != ".."
}

/// `updates.url` and `source.url`: an absolute `https` address up to
/// [`MAX_URL_LEN`] bytes with a host, without credentials, fragment, spaces or
/// control characters. The hub also checks where a release feed points before
/// each request.
pub fn is_https_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let authority = rest.split(['/', '?']).next().unwrap_or_default();
    // `[IPv6]` or a name or IPv4 address, then optionally `:port`.
    let (host, port) = match authority.strip_prefix('[') {
        Some(inner) => match inner.split_once(']') {
            Some((ip, rest)) if ip.parse::<std::net::Ipv6Addr>().is_ok() => (ip, rest),
            _ => return false,
        },
        None => match authority.split_once(':') {
            Some((host, _)) => (host, &authority[host.len()..]),
            None => (authority, ""),
        },
    };
    // Browsers and URL parsers read a host whose last label is a number
    // (decimal or `0x…`) as an IPv4 address: then it must be one.
    // A trailing dot (a fully qualified name) does not change that.
    let name = host.strip_suffix('.').unwrap_or(host);
    let last = name
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let numeric =
        last.starts_with("0x") || (!last.is_empty() && last.bytes().all(|b| b.is_ascii_digit()));
    let valid_host = authority.starts_with('[')
        || (!host.is_empty()
            && host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'))
            && (!numeric || name.parse::<std::net::Ipv4Addr>().is_ok()));
    let valid_port = port.is_empty()
        || port
            .strip_prefix(':')
            .filter(|digits| !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|digits| digits.parse::<u16>().ok())
            .is_some_and(|port| port > 0);
    url.len() <= MAX_URL_LEN
        && valid_host
        && valid_port
        && !url.contains(['#', '\\'])
        && !url.chars().any(|c| c.is_control() || c.is_whitespace())
}

/// Orders two SemVer 2.0 versions by precedence (SemVer § 11): the core
/// numbers, then a pre-release below its release, identifiers compared
/// numerically or as text; build metadata does not count. `None` when one
/// of them is no SemVer version.
pub fn compare_semver(left: &str, right: &str) -> Option<std::cmp::Ordering> {
    use std::cmp::Ordering;

    fn parts(version: &str) -> Option<([u64; 3], Option<Vec<&str>>)> {
        if !is_semver(version) {
            return None;
        }
        let version = version.split_once('+').map_or(version, |(rest, _)| rest);
        let (core, pre) = match version.split_once('-') {
            Some((core, pre)) => (core, Some(pre.split('.').collect())),
            None => (version, None),
        };
        let mut numbers = [0; 3];
        for (slot, part) in numbers.iter_mut().zip(core.split('.')) {
            *slot = part.parse().ok()?;
        }
        Some((numbers, pre))
    }

    fn identifier(left: &str, right: &str) -> Ordering {
        match (left.parse::<u64>(), right.parse::<u64>()) {
            (Ok(left), Ok(right)) => left.cmp(&right),
            // Numeric identifiers have lower precedence than others.
            (Ok(_), Err(_)) => Ordering::Less,
            (Err(_), Ok(_)) => Ordering::Greater,
            (Err(_), Err(_)) => left.cmp(right),
        }
    }

    let (left_core, left_pre) = parts(left)?;
    let (right_core, right_pre) = parts(right)?;
    Some(left_core.cmp(&right_core).then_with(|| {
        match (left_pre, right_pre) {
            (None, None) => Ordering::Equal,
            (None, Some(_)) => Ordering::Greater,
            (Some(_), None) => Ordering::Less,
            (Some(left), Some(right)) => left
                .iter()
                .zip(&right)
                .map(|(l, r)| identifier(l, r))
                .find(|order| order.is_ne())
                .unwrap_or_else(|| left.len().cmp(&right.len())),
        }
    }))
}

/// SemVer 2.0: `MAJOR.MINOR.PATCH`, optionally `-pre.release` and
/// `+build.meta`; numbers without leading zeros.
pub fn is_semver(version: &str) -> bool {
    let (rest, build) = match version.split_once('+') {
        Some((rest, build)) => (rest, Some(build)),
        None => (version, None),
    };
    let (core, pre) = match rest.split_once('-') {
        Some((core, pre)) => (core, Some(pre)),
        None => (rest, None),
    };
    let number = |part: &str| {
        !part.is_empty()
            && part.bytes().all(|b| b.is_ascii_digit())
            && (part == "0" || !part.starts_with('0'))
    };
    let identifier = |part: &str| {
        !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    let core_parts: Vec<&str> = core.split('.').collect();
    core_parts.len() == 3
        && core_parts.iter().all(|part| number(part))
        && pre.is_none_or(|pre| {
            pre.split('.').all(|part| {
                identifier(part) && (!part.bytes().all(|b| b.is_ascii_digit()) || number(part))
            })
        })
        && build.is_none_or(|build| build.split('.').all(identifier))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    pub(crate) fn example() -> Value {
        json!({
            "contract": 1,
            "id": "roedy.mail",
            "version": "0.6.0",
            "name": { "en": "Mail", "de": "Mail" },
            "description": { "en": "Email for the team", "de": "E-Mail für das Team" },
            "icon": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path d=\"M0 0h24v24H0z\"/></svg>",
            "home": "/",
            "roles": [
                { "id": "user", "name": { "en": "User", "de": "Benutzer" },
                  "description": { "en": "Reads and sends email", "de": "Liest und sendet E-Mails" },
                  "default": true },
                { "id": "admin", "name": { "en": "Administrator", "de": "Administrator" },
                  "description": { "en": "Also manages mail servers", "de": "Verwaltet auch die Mailserver" },
                  "admin": true }
            ],
            "x-experiment": true
        })
    }

    fn fields(value: &Value) -> Vec<(String, &'static str)> {
        match Manifest::parse(value) {
            Err(ManifestError::Invalid(fields)) => fields.into_iter().collect(),
            other => panic!("not invalid: {other:?}"),
        }
    }

    fn with(change: impl FnOnce(&mut Value)) -> Value {
        let mut value = example();
        change(&mut value);
        value
    }

    #[test]
    fn the_contract_example_is_valid() {
        let manifest = Manifest::parse(&example()).unwrap();
        assert_eq!(manifest.id, "roedy.mail");
        assert_eq!(manifest.default_role().unwrap().id, "user");
        assert_eq!(manifest.admin_role().unwrap().id, "admin");
        assert_eq!(manifest.role_for_hub_admins().unwrap().id, "admin");
        assert_eq!(manifest.name_in("de"), "Mail");
        assert_eq!(manifest.name_in("fr"), "Mail");
        assert!(manifest.has_role("user") && !manifest.has_role("owner"));
        // Round trip: the stored form parses again.
        let stored = serde_json::to_value(&manifest).unwrap();
        assert_eq!(Manifest::parse(&stored).unwrap(), manifest);
        assert!(stored.get("x-experiment").is_none());
        // `home` defaults to `/`.
        let without = with(|v| {
            v.as_object_mut().unwrap().remove("home");
        });
        assert_eq!(Manifest::parse(&without).unwrap().home, "/");
        // Without an admin role, administrators get the default role.
        let no_admin = with(|v| {
            v["roles"][1]["admin"] = json!(false);
        });
        assert_eq!(
            Manifest::parse(&no_admin)
                .unwrap()
                .role_for_hub_admins()
                .unwrap()
                .id,
            "user"
        );
    }

    #[test]
    fn other_contract_versions_are_unsupported() {
        for contract in [json!(0), json!(2), json!(99)] {
            let value = with(|v| v["contract"] = contract.clone());
            assert_eq!(
                Manifest::parse(&value),
                Err(ManifestError::UnsupportedContract),
                "{contract}"
            );
        }
        // Unsupported wins over other errors.
        let value = with(|v| {
            v["contract"] = json!(2);
            v["id"] = json!("X");
        });
        assert_eq!(
            Manifest::parse(&value),
            Err(ManifestError::UnsupportedContract)
        );
        for contract in [json!("1"), json!(1.5), json!(-1)] {
            let value = with(|v| v["contract"] = contract.clone());
            assert_eq!(fields(&value), [("contract".into(), "invalid")]);
        }
    }

    #[test]
    fn names_every_broken_field() {
        let value = json!({
            "id": "Roedy Mail",
            "version": "1.0",
            "name": { "en": "", "fr": "Courrier" },
            "description": { "en": "x".repeat(201), "de": "ok" },
            "icon": 5,
            "home": "//evil.example",
            "roles": [],
        });
        assert_eq!(
            fields(&value),
            [
                ("contract".into(), "required"),
                ("description.en".into(), "too_long"),
                ("home".into(), "invalid"),
                ("icon".into(), "invalid"),
                ("id".into(), "invalid"),
                ("name.de".into(), "required"),
                ("name.en".into(), "required"),
                ("roles".into(), "required"),
                ("version".into(), "invalid"),
            ]
        );
        assert_eq!(fields(&json!([])), [("manifest".into(), "invalid")]);
    }

    #[test]
    fn icon_size_is_limited() {
        let big = format!("<svg>{}</svg>", " ".repeat(MAX_ICON_BYTES));
        assert_eq!(
            fields(&with(|v| v["icon"] = json!(big))),
            [("icon".into(), "too_large")]
        );
    }

    #[test]
    fn role_rules() {
        let two_defaults = with(|v| v["roles"][1]["default"] = json!(true));
        assert_eq!(fields(&two_defaults), [("roles".into(), "default_role")]);
        let no_default = with(|v| v["roles"][0]["default"] = json!(false));
        assert_eq!(fields(&no_default), [("roles".into(), "default_role")]);
        let two_admins = with(|v| v["roles"][0]["admin"] = json!(true));
        assert_eq!(fields(&two_admins), [("roles".into(), "admin_role")]);
        let duplicate = with(|v| v["roles"][1]["id"] = json!("user"));
        assert_eq!(fields(&duplicate), [("roles.1.id".into(), "duplicate")]);
        // Named together with another broken field of the first role.
        let duplicate_and_more = with(|v| {
            v["roles"][1]["id"] = json!("user");
            v["roles"][0]["name"] = json!({ "en": "User" });
        });
        assert_eq!(
            fields(&duplicate_and_more),
            [
                ("roles.0.name.de".into(), "required"),
                ("roles.1.id".into(), "duplicate"),
            ]
        );
        // Built without the rules: no default role, no panic.
        let mut unchecked = Manifest::parse(&example()).unwrap();
        unchecked.roles.clear();
        assert!(unchecked.default_role().is_none() && unchecked.role_for_hub_admins().is_none());
        let bad = with(|v| {
            v["roles"][0]["id"] = json!("User");
            v["roles"][1]["admin"] = json!("yes");
            v["roles"][1]["name"] = json!({ "en": "Admin" });
        });
        assert_eq!(
            fields(&bad),
            [
                ("roles.0.id".into(), "invalid"),
                ("roles.1.admin".into(), "invalid"),
                ("roles.1.name.de".into(), "required"),
            ]
        );
        let many = with(|v| {
            let role = v["roles"][1].clone();
            let roles = v["roles"].as_array_mut().unwrap();
            for i in 0..MAX_ROLES {
                let mut role = role.clone();
                role["id"] = json!(format!("r{i}"));
                role["admin"] = json!(false);
                roles.push(role);
            }
        });
        assert_eq!(fields(&many), [("roles".into(), "too_many")]);
    }

    #[test]
    fn identifiers() {
        for id in [
            "roedy.mail",
            "ab",
            "a-b.c9",
            &format!("a{}", "b".repeat(63)),
        ] {
            assert!(is_valid_manifest_id(id), "{id}");
        }
        for id in [
            "a",
            "9mail",
            "Mail",
            "roedy_mail",
            &format!("a{}", "b".repeat(64)),
        ] {
            assert!(!is_valid_manifest_id(id), "{id}");
        }
        for id in [
            "user",
            "a",
            "mail_admin",
            "r-2",
            &format!("a{}", "b".repeat(31)),
        ] {
            assert!(is_valid_role_id(id), "{id}");
        }
        for id in ["", "User", "_a", "a.b", &format!("a{}", "b".repeat(32))] {
            assert!(!is_valid_role_id(id), "{id}");
        }
    }

    #[test]
    fn languages_and_texts() {
        for code in ["en", "de", "pt-BR", "zh-Hant", "gsw"] {
            assert!(is_language(code), "{code}");
        }
        for code in ["", "e", "EN", "english", "en_US", "en-", "en-toolongsubtag"] {
            assert!(!is_language(code), "{code}");
        }
        let extra = with(|v| v["name"]["pt-BR"] = json!("Correio"));
        assert_eq!(Manifest::parse(&extra).unwrap().name["pt-BR"], "Correio");
        let control = with(|v| v["name"]["en"] = json!("Ma\u{7}il"));
        assert_eq!(fields(&control), [("name.en".into(), "invalid")]);
        let blank = with(|v| v["name"]["en"] = json!("   "));
        assert_eq!(fields(&blank), [("name.en".into(), "required")]);
        let empty_description = with(|v| v["description"]["en"] = json!(""));
        assert!(Manifest::parse(&empty_description).is_ok());
        let forty = with(|v| v["name"]["de"] = json!("ä".repeat(40)));
        assert!(Manifest::parse(&forty).is_ok(), "characters, not bytes");
    }

    #[test]
    fn search_across_apps() {
        assert_eq!(Manifest::parse(&example()).unwrap().search, None);
        let parsed = Manifest::parse(&with(|v| v["search"] = json!({ "x-later": 1 }))).unwrap();
        assert_eq!(parsed.search, Some(Search {}));
        // Stored as an empty object, and it parses again.
        let stored = serde_json::to_value(&parsed).unwrap();
        assert_eq!(stored["search"], json!({}));
        assert_eq!(Manifest::parse(&stored).unwrap(), parsed);
        let null = with(|v| v["search"] = Value::Null);
        assert_eq!(Manifest::parse(&null).unwrap().search, None);
        for wrong in [json!(true), json!("yes"), json!([])] {
            assert_eq!(
                fields(&with(|v| v["search"] = wrong)),
                [("search".to_owned(), "invalid")]
            );
        }
    }

    #[test]
    fn source_code() {
        assert_eq!(Manifest::parse(&example()).unwrap().source, None);
        let source =
            json!({ "url": "https://example.com/mail", "license": "AGPL-3.0", "x-later": 1 });
        let parsed = Manifest::parse(&with(|v| v["source"] = source.clone())).unwrap();
        assert_eq!(
            parsed.source,
            Some(Source {
                url: "https://example.com/mail".into(),
                license: "AGPL-3.0".into()
            })
        );
        // Stored without what the hub does not know, and it parses again.
        let stored = serde_json::to_value(&parsed).unwrap();
        assert_eq!(
            stored["source"],
            json!({ "url": "https://example.com/mail", "license": "AGPL-3.0" })
        );
        assert_eq!(Manifest::parse(&stored).unwrap(), parsed);
        let null = with(|v| v["source"] = Value::Null);
        assert_eq!(Manifest::parse(&null).unwrap().source, None);

        for wrong in [json!("https://example.com/mail"), json!(true), json!([])] {
            assert_eq!(
                fields(&with(|v| v["source"] = wrong)),
                [("source".to_owned(), "invalid")]
            );
        }
        assert_eq!(
            fields(&with(|v| v["source"] = json!({}))),
            [
                ("source.license".to_owned(), "required"),
                ("source.url".to_owned(), "required"),
            ],
            "both are named at once"
        );
        let long = format!("https://example.com/{}", "a".repeat(MAX_URL_LEN));
        for (field, value, code) in [
            ("url", Value::Null, "required"),
            ("url", json!(1), "invalid"),
            ("url", json!(""), "invalid"),
            ("url", json!("http://example.com/mail"), "invalid"),
            ("url", json!("https://user@example.com/mail"), "invalid"),
            ("url", json!("javascript:alert(1)"), "invalid"),
            ("url", json!(long), "too_long"),
            ("license", Value::Null, "required"),
            ("license", json!(["MIT"]), "invalid"),
            ("license", json!(""), "required"),
            ("license", json!(" "), "required"),
            ("license", json!("MIT\nApache-2.0"), "invalid"),
            (
                "license",
                json!("ä".repeat(MAX_LICENSE_CHARS + 1)),
                "too_long",
            ),
        ] {
            assert_eq!(
                fields(&with(|v| {
                    v["source"] = source.clone();
                    v["source"][field] = value.clone();
                })),
                [(format!("source.{field}"), code)],
                "{value}"
            );
        }
        let longest = with(|v| {
            v["source"] = json!({
                "url": &long[..MAX_URL_LEN],
                "license": "ä".repeat(MAX_LICENSE_CHARS),
            });
        });
        assert!(Manifest::parse(&longest).is_ok(), "characters, not bytes");
    }

    #[test]
    fn licenses_of_what_it_ships() {
        assert_eq!(Manifest::parse(&example()).unwrap().licenses, None);
        let parsed = Manifest::parse(&with(|v| v["licenses"] = json!({ "x-later": 1 }))).unwrap();
        assert_eq!(parsed.licenses, Some(Licenses {}));
        assert_eq!(parsed.source, None, "one goes without the other");
        let stored = serde_json::to_value(&parsed).unwrap();
        assert_eq!(stored["licenses"], json!({}));
        assert_eq!(Manifest::parse(&stored).unwrap(), parsed);
        let null = with(|v| v["licenses"] = Value::Null);
        assert_eq!(Manifest::parse(&null).unwrap().licenses, None);
        for wrong in [json!(true), json!("/licenses.json"), json!([])] {
            assert_eq!(
                fields(&with(|v| v["licenses"] = wrong)),
                [("licenses".to_owned(), "invalid")]
            );
        }
        // The app's own, also beside `entries`.
        let entries = with(|v| {
            v["licenses"] = json!({});
            v["entries"] = json!([entry("mail", "/mail")]);
        });
        assert_eq!(
            Manifest::parse(&entries).unwrap().licenses,
            Some(Licenses {})
        );
    }

    fn entry(id: &str, home: &str) -> Value {
        json!({
            "id": id,
            "name": { "en": id, "de": id },
            "description": { "en": "", "de": "" },
            "icon": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path d=\"M0 0h24v24H0z\"/></svg>",
            "home": home,
        })
    }

    #[test]
    fn entries() {
        // Without entries, the app itself is shown.
        let plain = Manifest::parse(&with(|v| v["search"] = json!({}))).unwrap();
        assert!(plain.entries.is_empty());
        let shown = plain.shown();
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0].id, None);
        assert_eq!(shown[0].name_in("de"), "Mail");
        assert_eq!(shown[0].home, "/");
        assert!(shown[0].search);
        assert_eq!(
            serde_json::to_value(&plain).unwrap().get("entries"),
            None,
            "not stored without entries"
        );
        assert_eq!(
            Manifest::parse(&with(|v| v["entries"] = Value::Null))
                .unwrap()
                .entries,
            []
        );

        let value = with(|v| {
            let mut mail = entry("mail", "/mail");
            mail["search"] = json!({ "x-later": 1 });
            mail["name"] = json!({ "en": "Mail", "de": "E-Mail", "fr": "Courriel" });
            mail["x-later"] = json!(true);
            v["entries"] = json!([mail, entry("calendar", "/calendar?view=week")]);
        });
        let parsed = Manifest::parse(&value).unwrap();
        assert_eq!(parsed.entries.len(), 2);
        assert_eq!(
            parsed.entry("calendar").unwrap().home,
            "/calendar?view=week"
        );
        assert!(parsed.entry("contacts").is_none());
        let shown = parsed.shown();
        assert_eq!(
            shown.iter().map(|s| s.id).collect::<Vec<_>>(),
            [Some("mail"), Some("calendar")]
        );
        assert_eq!(shown[0].name_in("de"), "E-Mail");
        assert_eq!(shown[0].name_in("it"), "Mail");
        assert!(shown[0].search && !shown[1].search);
        // Stored and read back the same.
        let stored = serde_json::to_value(&parsed).unwrap();
        assert_eq!(stored["entries"][0]["search"], json!({}));
        assert!(stored["entries"][1].get("search").is_none());
        assert_eq!(Manifest::parse(&stored).unwrap(), parsed);
        let read: Manifest = serde_json::from_value(stored).unwrap();
        assert_eq!(read, parsed);

        // The most entries.
        let most: Vec<Value> = (0..MAX_ENTRIES)
            .map(|i| entry(&format!("e{i}"), &format!("/e{i}")))
            .collect();
        assert!(Manifest::parse(&with(|v| v["entries"] = json!(most))).is_ok());
    }

    #[test]
    fn entry_rules() {
        let one = |change: &dyn Fn(&mut Value)| {
            with(|v| {
                let mut first = entry("mail", "/mail");
                change(&mut first);
                v["entries"] = json!([first, entry("contacts", "/contacts")]);
            })
        };
        for (value, field, code) in [
            (with(|v| v["entries"] = json!([])), "entries", "required"),
            (with(|v| v["entries"] = json!({})), "entries", "invalid"),
            (with(|v| v["entries"] = json!([7])), "entries.0", "invalid"),
            (
                one(&|e| {
                    e.as_object_mut().unwrap().remove("id");
                }),
                "entries.0.id",
                "required",
            ),
            (one(&|e| e["id"] = json!("Mail")), "entries.0.id", "invalid"),
            (
                one(&|e| e["id"] = json!("e_mail")),
                "entries.0.id",
                "invalid",
            ),
            (
                one(&|e| e["id"] = json!(format!("a{}", "b".repeat(32)))),
                "entries.0.id",
                "invalid",
            ),
            (
                one(&|e| e["id"] = json!("contacts")),
                "entries.1.id",
                "duplicate",
            ),
            (
                one(&|e| e["home"] = json!("/contacts")),
                "entries.1.home",
                "duplicate",
            ),
            (
                one(&|e| {
                    e.as_object_mut().unwrap().remove("home");
                }),
                "entries.0.home",
                "required",
            ),
            (
                one(&|e| e["home"] = json!("/../admin")),
                "entries.0.home",
                "invalid",
            ),
            (
                one(&|e| e["home"] = json!("/mail/")),
                "entries.0.home",
                "invalid",
            ),
            (
                one(&|e| e["name"] = json!({ "en": "Mail" })),
                "entries.0.name.de",
                "required",
            ),
            (
                one(&|e| e["description"]["de"] = json!("x".repeat(201))),
                "entries.0.description.de",
                "too_long",
            ),
            (
                one(&|e| {
                    e.as_object_mut().unwrap().remove("icon");
                }),
                "entries.0.icon",
                "required",
            ),
            (one(&|e| e["icon"] = json!(5)), "entries.0.icon", "invalid"),
            (
                one(&|e| e["icon"] = json!(format!("<svg>{}</svg>", " ".repeat(MAX_ICON_BYTES)))),
                "entries.0.icon",
                "too_large",
            ),
            (
                one(&|e| e["search"] = json!(true)),
                "entries.0.search",
                "invalid",
            ),
            // With entries, the search is named per entry.
            (
                with(|v| {
                    v["search"] = json!({});
                    v["entries"] = json!([entry("mail", "/mail")]);
                }),
                "search",
                "invalid",
            ),
        ] {
            assert_eq!(fields(&value), [(field.to_owned(), code)], "{field} {code}");
        }
        let many: Vec<Value> = (0..=MAX_ENTRIES)
            .map(|i| entry(&format!("e{i}"), &format!("/e{i}")))
            .collect();
        assert_eq!(
            fields(&with(|v| v["entries"] = json!(many))),
            [("entries".to_owned(), "too_many")]
        );
        // Every broken field is named, also next to other broken entries.
        let broken = with(|v| {
            v["entries"] = json!([
                { "id": "a", "name": { "en": "A" }, "description": {}, "icon": "<svg/>", "home": "x" },
                { "id": "a", "name": { "en": "A", "de": "A" }, "description": { "en": "", "de": "" } },
            ]);
        });
        assert_eq!(
            fields(&broken),
            [
                ("entries.0.description.de".to_owned(), "required"),
                ("entries.0.description.en".to_owned(), "required"),
                ("entries.0.home".to_owned(), "invalid"),
                ("entries.0.name.de".to_owned(), "required"),
                ("entries.1.home".to_owned(), "required"),
                ("entries.1.icon".to_owned(), "required"),
                ("entries.1.id".to_owned(), "duplicate"),
            ]
        );
        for id in ["a", "mail", "e-2", &format!("a{}", "b".repeat(31))] {
            assert!(is_valid_entry_id(id), "{id}");
        }
        for id in ["", "Mail", "-a", "2a", "a_b", "a.b"] {
            assert!(!is_valid_entry_id(id), "{id}");
        }
    }

    #[test]
    fn notification_topics() {
        assert_eq!(Manifest::parse(&example()).unwrap().notifications, None);
        let topics = with(|v| {
            v["notifications"] = json!({ "topics": [
                { "id": "invitations", "name": { "en": "Invitations", "de": "Einladungen" },
                  "channels": ["email", "app"], "x-later": 1 },
                { "id": "reminders", "name": { "en": "Reminders", "de": "Erinnerungen" },
                  "description": { "en": "Before an event", "de": "Vor einem Termin" } },
                { "id": "digest", "name": { "en": "Digest", "de": "Übersicht" }, "channels": [] }
            ] });
        });
        let parsed = Manifest::parse(&topics).unwrap().notifications.unwrap();
        assert_eq!(parsed.topics.len(), 3);
        assert_eq!(parsed.topics[0].channels, [Channel::App, Channel::Email]);
        assert_eq!(parsed.topics[1].channels, [Channel::App]);
        assert_eq!(
            parsed
                .topic("reminders")
                .unwrap()
                .description
                .as_ref()
                .unwrap()["de"],
            "Vor einem Termin"
        );
        assert!(parsed.topics[2].channels.is_empty());
        assert!(parsed.topic("unknown").is_none());
        // Stored and read back the same.
        let stored: Manifest = serde_json::from_value(
            serde_json::to_value(Manifest::parse(&topics).unwrap()).unwrap(),
        )
        .unwrap();
        assert_eq!(stored.notifications.unwrap(), parsed);

        let empty = with(|v| v["notifications"] = json!({}));
        assert_eq!(
            Manifest::parse(&empty).unwrap().notifications,
            Some(Notifications::default())
        );
        assert_eq!(
            fields(&with(|v| v["notifications"] = json!([]))),
            [("notifications".to_owned(), "invalid")]
        );
        let broken = with(|v| {
            v["notifications"] = json!({ "topics": [
                { "id": "Bad", "name": { "en": "X", "de": "X" } },
                { "id": "a", "name": { "en": "A" }, "channels": ["app", "app"] },
                { "id": "a", "name": { "en": "A", "de": "A" }, "channels": ["fax"] },
                { "id": "b", "name": { "en": "B", "de": "B" }, "description": "text" },
                7
            ] });
        });
        assert_eq!(
            fields(&broken),
            [
                ("notifications.topics.0.id".to_owned(), "invalid"),
                ("notifications.topics.1.channels".to_owned(), "duplicate"),
                ("notifications.topics.1.name.de".to_owned(), "required"),
                ("notifications.topics.2.channels".to_owned(), "invalid"),
                ("notifications.topics.2.id".to_owned(), "duplicate"),
                ("notifications.topics.3.description".to_owned(), "invalid"),
                ("notifications.topics.4".to_owned(), "invalid"),
            ]
        );
        let many: Vec<Value> = (0..=MAX_TOPICS)
            .map(|i| json!({ "id": format!("t{i}"), "name": { "en": "T", "de": "T" } }))
            .collect();
        assert_eq!(
            fields(&with(|v| v["notifications"] = json!({ "topics": many }))),
            [("notifications.topics".to_owned(), "too_many")]
        );
    }

    #[test]
    fn home_paths() {
        for home in ["/", "/inbox", "/a/b?x=1", "/a.b/c", "/?x=1", "/a?next=/b/"] {
            assert!(is_valid_home(home), "{home}");
        }
        for home in [
            "",
            "inbox",
            "//x",
            "/a\\b",
            "/a#b",
            "/a b",
            "/a?q=b\u{2028}c",
            "/../admin",
            "/a/./b",
            "/a/..",
            "/%2e%2e/admin",
            "/%2E%2E",
            "/a/.%2e/b",
            "/%2e/x?y",
        ] {
            assert!(!stays_below_prefix(home), "{home}");
            assert!(!is_valid_home(home), "{home}");
        }
        // Only `/` itself ends with a slash.
        for home in ["/inbox/", "/a/b/", "/a//", "/a/?x=1"] {
            assert!(stays_below_prefix(home), "{home}");
            assert!(!is_valid_home(home), "{home}");
        }
        assert_eq!(
            fields(&with(|v| v["home"] = json!("/inbox/"))),
            [("home".to_owned(), "invalid")]
        );
        let long = |bytes: usize| format!("/{}", "a".repeat(bytes - 1));
        assert!(is_valid_home(&long(MAX_HOME_LEN)));
        assert!(!is_valid_home(&long(MAX_HOME_LEN + 1)));
    }

    #[test]
    fn semantic_versions() {
        for version in [
            "0.6.0",
            "1.2.3",
            "10.20.30",
            "1.0.0-alpha",
            "1.0.0-alpha.1",
            "1.0.0-0.3.7",
            "1.0.0+20130313144700",
            "1.0.0-beta+exp.sha.5114f85",
            "1.0.0-x-y-z.--",
        ] {
            assert!(is_semver(version), "{version}");
        }
        for version in [
            "1",
            "1.2",
            "1.2.3.4",
            "01.2.3",
            "1.02.3",
            "1.2.3-",
            "1.2.3-01",
            "1.2.3+",
            "1.2.3-a..b",
            "v1.2.3",
            "1.2.3 ",
        ] {
            assert!(!is_semver(version), "{version}");
        }
    }

    #[test]
    fn update_sources() {
        assert_eq!(Manifest::parse(&example()).unwrap().updates, None);
        let github = with(|v| v["updates"] = json!({ "github": "roedylabs/mail", "x-later": 1 }));
        let parsed = Manifest::parse(&github).unwrap();
        assert_eq!(
            parsed.updates,
            Some(UpdateSource::Github("roedylabs/mail".into()))
        );
        let stored = serde_json::to_value(&parsed).unwrap();
        assert_eq!(stored["updates"], json!({ "github": "roedylabs/mail" }));
        assert_eq!(Manifest::parse(&stored).unwrap(), parsed);
        let feed =
            with(|v| v["updates"] = json!({ "url": "https://updates.example.com/app.json" }));
        assert_eq!(
            Manifest::parse(&feed).unwrap().updates,
            Some(UpdateSource::Url(
                "https://updates.example.com/app.json".into()
            ))
        );
        let null = with(|v| v["updates"] = Value::Null);
        assert_eq!(Manifest::parse(&null).unwrap().updates, None);
        for (updates, field) in [
            (json!("roedylabs/mail"), "updates"),
            (json!({}), "updates"),
            (
                json!({ "github": "a/b", "url": "https://example.com/" }),
                "updates",
            ),
            (json!({ "github": "roedylabs" }), "updates.github"),
            (json!({ "github": 1 }), "updates.github"),
            (
                json!({ "url": "http://example.com/app.json" }),
                "updates.url",
            ),
            (
                json!({ "url": "https://user@example.com/app.json" }),
                "updates.url",
            ),
        ] {
            assert_eq!(
                fields(&with(|v| v["updates"] = updates.clone())),
                [(field.to_owned(), "invalid")],
                "{updates}"
            );
        }
    }

    #[test]
    fn github_repositories() {
        for repo in ["roedylabs/hub", "a/b", "Some-Org/repo.name_2", "x/.github"] {
            assert!(is_github_repository(repo), "{repo}");
        }
        for repo in [
            "",
            "roedylabs",
            "/hub",
            "roedylabs/",
            "roedylabs/hub/x",
            "-org/hub",
            "org-/hub",
            "org/..",
            "org/.",
            "org/a b",
            "o_rg/hub",
            &format!("{}/hub", "a".repeat(40)),
            &format!("org/{}", "a".repeat(101)),
        ] {
            assert!(!is_github_repository(repo), "{repo}");
        }
    }

    #[test]
    fn https_urls() {
        for url in [
            "https://updates.example.com/app.json",
            "https://example.com:8443/feed?app=mail",
            "https://192.0.2.1/x",
            "https://[2001:db8::1]:8443/feed.json",
            "https://updates.example.com./app.json",
        ] {
            assert!(is_https_url(url), "{url}");
        }
        for url in [
            "http://example.com/app.json",
            "https:///app.json",
            "https://:443/app.json",
            "https://user:pw@example.com/",
            "https://example.com:abc/feed.json",
            "https://example.com:/feed.json",
            "https://example.com:0/feed.json",
            "https://example.com:65536/feed.json",
            "https://example.com:1:2/feed.json",
            "https://[not-an-ip]/feed.json",
            "https://[2001:db8::1]x/feed.json",
            "https://exa_mple.com/feed.json",
            "https://256.256.256.256/feed.json",
            "https://256.256.256.256./feed.json",
            "https://1.2.3/feed.json",
            "https://example.0x10/feed.json",
            "https://feeds.123/feed.json",
            "https://example.com/#x",
            "https://example.com/a b",
            "https://example.com/\\x",
            "ftp://example.com/",
            &format!("https://example.com/{}", "a".repeat(512)),
        ] {
            assert!(!is_https_url(url), "{url}");
        }
    }

    #[test]
    fn versions_compare_by_precedence() {
        use std::cmp::Ordering::{Equal, Greater, Less};
        // The example of SemVer § 11.4, in ascending order.
        let ordered = [
            "1.0.0-alpha",
            "1.0.0-alpha.1",
            "1.0.0-alpha.beta",
            "1.0.0-beta",
            "1.0.0-beta.2",
            "1.0.0-beta.11",
            "1.0.0-rc.1",
            "1.0.0",
            "1.0.1",
            "1.1.0",
            "1.10.0",
            "2.0.0",
        ];
        for pair in ordered.windows(2) {
            assert_eq!(compare_semver(pair[0], pair[1]), Some(Less), "{pair:?}");
            assert_eq!(compare_semver(pair[1], pair[0]), Some(Greater), "{pair:?}");
        }
        assert_eq!(compare_semver("1.2.3+build.5", "1.2.3"), Some(Equal));
        assert_eq!(compare_semver("1.2.3", "v1.2.4"), None);
        assert_eq!(compare_semver("nightly", "1.2.3"), None);
    }
}
