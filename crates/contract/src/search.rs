//! The search across apps (contract § 7.2): the hub asks every app with
//! `search` in its manifest for a user's search, `GET
//! /<slug>/_roedy/v1/search?q=&limit=` with the user's identity – of an app
//! with entries every entry with `search`, adding `&entry=<id>` – and shows
//! the hits on its home page, grouped by app or entry.
//!
//! [`Answer::parse`] reads an app's answer the way the hub does: leniently
//! per hit – a hit that breaks a rule is left out, an unknown `icon` or
//! invalid `initials` are dropped – but strictly for the answer itself (an
//! object with a `results` list).

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Path of the request below the app's prefix (`/<slug>`).
pub const PATH: &str = "/_roedy/v1/search";
/// Longest search, in characters after trimming.
pub const MAX_QUERY_CHARS: usize = 200;
/// Longest `title` and `detail`, in characters.
pub const MAX_TEXT_CHARS: usize = 200;
/// Longest `path`, in bytes.
pub const MAX_PATH_LEN: usize = 1024;
/// Most hits the hub asks for (`limit`).
pub const MAX_LIMIT: usize = 20;
/// The symbols a hit may name (`icon`); the hub draws them.
pub const ICONS: [&str; 10] = [
    "mail", "event", "contact", "document", "folder", "task", "note", "chat", "link", "file",
];

/// One hit of an app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hit {
    /// 1–[`MAX_TEXT_CHARS`] characters.
    pub title: String,
    /// Up to [`MAX_TEXT_CHARS`] characters, e.g. sender and date.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Where the hit opens, relative to the app's prefix like the manifest's
    /// `home` (a fragment is allowed).
    pub path: String,
    /// One of [`ICONS`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// One or two letters shown in place of the symbol, e.g. for a person.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initials: Option<String>,
}

/// An app's answer: its first hits and how many it has in all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Answer {
    pub results: Vec<Hit>,
    /// All hits of the app for the search, at least `results.len()`.
    pub total: u64,
}

impl Answer {
    /// The answer in `value`, at most `limit` hits; `None` when it is not an
    /// object with a `results` list. `total` is at least the number of hits
    /// kept.
    pub fn parse(value: &Value, limit: usize) -> Option<Self> {
        let results: Vec<Hit> = value
            .get("results")?
            .as_array()?
            .iter()
            .filter_map(Hit::parse)
            .take(limit)
            .collect();
        let total = value
            .get("total")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            .max(results.len() as u64);
        Some(Self { results, total })
    }
}

impl Hit {
    /// A hit that keeps the rules, `None` otherwise; an unknown `icon` and
    /// invalid `initials` are dropped, texts trimmed.
    pub fn parse(value: &Value) -> Option<Self> {
        let text = |key: &str| {
            value
                .get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|text| !text.is_empty() && text.chars().count() <= MAX_TEXT_CHARS)
                .map(str::to_owned)
        };
        let title = text("title")?;
        // Optional: missing, `null` and empty are the same; any other text keeps the rules.
        let detail = match value.get("detail") {
            None | Some(Value::Null) => None,
            Some(Value::String(detail)) if detail.trim().is_empty() => None,
            Some(_) => Some(text("detail")?),
        };
        let path = value
            .get("path")
            .and_then(Value::as_str)
            .filter(|path| is_valid_path(path))?
            .to_owned();
        let icon = value
            .get("icon")
            .and_then(Value::as_str)
            .filter(|icon| ICONS.contains(icon))
            .map(str::to_owned);
        let initials = value
            .get("initials")
            .and_then(Value::as_str)
            .filter(|initials| {
                (1..=2).contains(&initials.chars().count())
                    && initials.chars().all(char::is_alphanumeric)
            })
            .map(str::to_owned);
        Some(Self {
            title,
            detail,
            path,
            icon,
            initials,
        })
    }
}

/// A path below the app's prefix: starts with one `/`, no `\`, no control
/// characters or spaces, no `.` or `..` segments, up to [`MAX_PATH_LEN`]
/// bytes; query and fragment allowed.
pub fn is_valid_path(path: &str) -> bool {
    let route = path.split(['?', '#']).next().unwrap_or_default();
    path.len() <= MAX_PATH_LEN
        && path.starts_with('/')
        && !path.starts_with("//")
        && !path.contains('\\')
        && !path.chars().any(|c| c.is_control() || c.is_whitespace())
        && route.split('/').all(|segment| {
            // Browsers read `%2e` as a dot in a path segment too.
            let segment = segment.to_ascii_lowercase().replace("%2e", ".");
            segment != "." && segment != ".."
        })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn hits_keep_the_rules() {
        let answer = Answer::parse(
            &json!({
                "results": [
                    { "title": " Quarterly figures ", "detail": "Sam · 10:42", "path": "/m/1#read", "icon": "mail" },
                    { "title": "Sam Rivera", "path": "/c/2", "initials": "SR", "icon": "rocket" },
                    { "title": "", "path": "/x" },
                    { "title": "No path" },
                    { "title": "Outside", "path": "//evil.example/" },
                    { "title": "Up", "path": "/a/%2E%2e/b" },
                    { "title": "Back", "path": "/a\\b" },
                    { "title": "Bad detail", "path": "/d", "detail": 3 },
                    { "title": "Bad initials", "path": "/e", "initials": "ABC" },
                    { "title": "Empty detail", "path": "/f", "detail": " " },
                ],
                "total": 1,
            }),
            10,
        )
        .unwrap();
        assert_eq!(
            answer.results,
            [
                Hit {
                    title: "Quarterly figures".into(),
                    detail: Some("Sam · 10:42".into()),
                    path: "/m/1#read".into(),
                    icon: Some("mail".into()),
                    initials: None,
                },
                Hit {
                    title: "Sam Rivera".into(),
                    detail: None,
                    path: "/c/2".into(),
                    icon: None,
                    initials: Some("SR".into()),
                },
                Hit {
                    title: "Bad initials".into(),
                    detail: None,
                    path: "/e".into(),
                    icon: None,
                    initials: None,
                },
                Hit {
                    title: "Empty detail".into(),
                    detail: None,
                    path: "/f".into(),
                    icon: None,
                    initials: None,
                },
            ]
        );
        // `total` is at least the hits kept.
        assert_eq!(answer.total, 4);
    }

    #[test]
    fn limit_total_and_broken_answers() {
        let many: Vec<Value> = (0..5)
            .map(|i| json!({ "title": format!("Hit {i}"), "path": "/" }))
            .collect();
        let answer = Answer::parse(&json!({ "results": many, "total": 12 }), 3).unwrap();
        assert_eq!(answer.results.len(), 3);
        assert_eq!(answer.total, 12);
        assert_eq!(
            Answer::parse(&json!({ "results": [] }), 3),
            Some(Answer {
                results: vec![],
                total: 0
            })
        );
        assert_eq!(Answer::parse(&json!([]), 3), None);
        assert_eq!(Answer::parse(&json!({ "results": {} }), 3), None);
        let long = "x".repeat(MAX_TEXT_CHARS + 1);
        assert_eq!(Hit::parse(&json!({ "title": long, "path": "/" })), None);
        assert!(Hit::parse(&json!({ "title": "ä".repeat(MAX_TEXT_CHARS), "path": "/" })).is_some());
    }
}
