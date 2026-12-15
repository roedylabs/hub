//! Web app from the build of `apps/web` (`pnpm build`): embedded in the binary
//! (feature `embed-web`, as in the image) or from `ROEDY_WEB_DIR`.
//!
//! - The build's own files live under `/_hub/` (SvelteKit's `appDir`, a path
//!   no app can take as its slug). Files under `_hub/immutable/` carry a hash
//!   in their name and may be cached for a year. Everything else, above all `index.html`, the browser
//!   revalidates on every load via the ETag (`no-cache`, then mostly 304).
//! - Unknown paths return `index.html` (SPA fallback), so that the SPA's
//!   routes (`/login`, `/hub/account/…`) also work on reload – even with a dot in
//!   the last segment (`/invite/a.b`). Missing files under `_hub/` or with a
//!   known file extension (`.js`, `.png` …, table [`known_type`]) and
//!   everything under `/api` and `/internal` give 404 – otherwise a missing
//!   script would get HTML. The paths of the apps go to the gateway
//!   (`gateway`), which uses [`error_page`] for its own errors.
//!
//! Taken over from Roedy Mail (`crates/server/src/web/static_files.rs`) with
//! `_hub` instead of `_app`.

use std::path::{Path, PathBuf};

use anyhow::{Context as _, ensure};
use axum::{
    body::{Body, Bytes},
    extract::State,
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use percent_encoding::percent_decode_str;
use sha2::{Digest as _, Sha256};

use super::security_headers::InlineScripts;
use crate::app::AppState;

const INDEX: &str = "index.html";
/// SvelteKit's `appDir` (apps/web/vite.config.ts).
const APP_DIR: &str = "_hub";
const IMMUTABLE_DIR: &str = "_hub/immutable/";
pub(super) const CACHE_IMMUTABLE: &str = "public, max-age=31536000, immutable";
pub(super) const CACHE_REVALIDATE: &str = "no-cache";

#[cfg(feature = "embed-web")]
#[derive(rust_embed::RustEmbed)]
#[folder = "../../apps/web/build/"]
struct Embedded;

/// Where the files of the web app come from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebAssets {
    /// Embedded in the binary (feature `embed-web`).
    Embedded,
    /// From a directory (`ROEDY_WEB_DIR`), canonical path.
    Dir(PathBuf),
    /// No web app, only API and operational endpoints (development with `pnpm dev`).
    None,
}

impl WebAssets {
    /// `ROEDY_WEB_DIR` takes precedence over the embedded web app. The directory
    /// must contain an `index.html`.
    pub fn new(web_dir: Option<&Path>) -> anyhow::Result<Self> {
        match web_dir {
            Some(dir) => {
                let dir = std::fs::canonicalize(dir).with_context(|| {
                    format!("ROEDY_WEB_DIR: directory {} not readable", dir.display())
                })?;
                ensure!(
                    dir.join(INDEX).is_file(),
                    "ROEDY_WEB_DIR: {} contains no {INDEX} – run `pnpm build` first",
                    dir.display()
                );
                Ok(Self::Dir(dir))
            }
            None if cfg!(feature = "embed-web") => Ok(Self::Embedded),
            None => Ok(Self::None),
        }
    }

    /// Short description for the startup message.
    pub fn describe(&self) -> String {
        match self {
            Self::Embedded => "embedded".into(),
            Self::Dir(dir) => dir.display().to_string(),
            Self::None => "none".into(),
        }
    }

    pub(super) async fn get(&self, name: &str) -> Option<Asset> {
        match self {
            Self::Embedded => embedded(name),
            Self::Dir(root) => from_dir(root, name).await,
            Self::None => None,
        }
    }
}

pub(super) struct Asset {
    pub(super) body: Bytes,
    pub(super) etag: String,
}

/// Strong ETag from the SHA-256 of the content.
pub(crate) fn etag_of(sha256: &[u8]) -> String {
    use std::fmt::Write as _;

    sha256.iter().fold(String::from("\""), |mut tag, byte| {
        let _ = write!(tag, "{byte:02x}");
        tag
    }) + "\""
}

#[cfg(feature = "embed-web")]
fn embedded(name: &str) -> Option<Asset> {
    use std::borrow::Cow;

    let file = Embedded::get(name)?;
    let etag = etag_of(&file.metadata.sha256_hash());
    let body = match file.data {
        Cow::Borrowed(data) => Bytes::from_static(data),
        Cow::Owned(data) => Bytes::from(data),
    };
    Some(Asset { body, etag })
}

#[cfg(not(feature = "embed-web"))]
fn embedded(_name: &str) -> Option<Asset> {
    None
}

async fn from_dir(root: &Path, name: &str) -> Option<Asset> {
    let path = tokio::fs::canonicalize(root.join(name)).await.ok()?;
    // Symbolic links must not lead out of the directory either.
    if !path.starts_with(root) {
        return None;
    }
    if !tokio::fs::metadata(&path).await.ok()?.is_file() {
        return None;
    }
    let body = tokio::fs::read(&path).await.ok()?;
    // From the bytes that are sent: a file replaced during a deployment can
    // never pair an old ETag with new content (and its script hashes).
    Some(Asset {
        etag: etag_of(&Sha256::digest(&body)),
        body: body.into(),
    })
}

/// What a decoded path (with leading `/`) asks for.
#[derive(Debug, PartialEq, Eq)]
enum Target<'a> {
    /// A file of the build; if it is missing and `fallback` is set, `index.html` applies.
    File { name: &'a str, fallback: bool },
    /// Never from the web app: `/api`, `/internal`, invalid paths.
    NotFound,
}

fn target(path: &str) -> Target<'_> {
    let Some(rel) = path.strip_prefix('/') else {
        return Target::NotFound;
    };
    if rel.is_empty() {
        return Target::File {
            name: INDEX,
            fallback: false,
        };
    }
    let first = rel.split('/').next().unwrap_or(rel);
    if first == "api" || first == "internal" {
        return Target::NotFound;
    }
    let (name, dir) = match rel.strip_suffix('/') {
        Some(name) => (name, true),
        None => (rel, false),
    };
    if name
        .split('/')
        .any(|part| part.is_empty() || part == "." || part == ".." || part.contains(['\\', '\0']))
    {
        return Target::NotFound;
    }
    let fallback = name.split('/').next() != Some(APP_DIR) && known_type(name).is_none();
    match (dir, fallback) {
        (false, _) => Target::File { name, fallback },
        // With a trailing `/` never a file, but a route of the SPA.
        (true, true) => Target::File {
            name: INDEX,
            fallback: false,
        },
        (true, false) => Target::NotFound,
    }
}

/// Content type by the extension of the last segment, if known.
fn known_type(name: &str) -> Option<&'static str> {
    let last = name.rsplit('/').next().unwrap_or(name);
    let (_, ext) = last.rsplit_once('.')?;
    Some(match ext.to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "webmanifest" => "application/manifest+json",
        "txt" => "text/plain; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        _ => return None,
    })
}

/// `If-None-Match` with weak comparison (RFC 9110, 13.1.2): `*` as the whole
/// value, or a list of entity tags, in which commas inside the quotes belong
/// to the tag.
fn not_modified(headers: &HeaderMap, etag: &str) -> bool {
    headers
        .get_all(header::IF_NONE_MATCH)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .any(|value| value.trim() == "*" || entity_tags(value).any(|tag| tag == etag))
}

/// The entity tags of a list (`"a", W/"b"`) with their quotes and without
/// `W/`; ends at the first element that is not an entity tag.
fn entity_tags(list: &str) -> impl Iterator<Item = &str> {
    let mut rest = list;
    std::iter::from_fn(move || {
        rest = rest.trim_start_matches(|c: char| c == ',' || c.is_ascii_whitespace());
        let tag = rest.strip_prefix("W/").unwrap_or(rest);
        let end = tag.strip_prefix('"')?.find('"')? + 2;
        rest = &tag[end..];
        Some(&tag[..end])
    })
}

pub(super) fn plain(status: StatusCode) -> Response {
    (
        status,
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
    )
        .into_response()
}

/// Router fallback: everything that is not an API or operational route.
pub async fn serve(
    State(state): State<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let Ok(path) = percent_decode_str(uri.path()).decode_utf8() else {
        return plain(StatusCode::NOT_FOUND);
    };
    let (name, fallback) = match target(&path) {
        Target::NotFound => return plain(StatusCode::NOT_FOUND),
        Target::File { name, fallback } => (name, fallback),
    };
    if method != Method::GET && method != Method::HEAD {
        let mut response = plain(StatusCode::METHOD_NOT_ALLOWED);
        response
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return response;
    }

    let mut found = state.web.get(name).await.map(|asset| (name, asset));
    if found.is_none() && fallback {
        found = state.web.get(INDEX).await.map(|asset| (INDEX, asset));
    }
    let Some((name, asset)) = found else {
        return plain(StatusCode::NOT_FOUND);
    };

    let cache = if name.starts_with(IMMUTABLE_DIR) {
        CACHE_IMMUTABLE
    } else {
        CACHE_REVALIDATE
    };
    // Also on 304: the browser copies the headers into the stored response,
    // and a CSP without hashes would then block the startup script.
    let scripts = name
        .ends_with(".html")
        .then(|| InlineScripts::of_html(&asset.body));
    let content_type = known_type(name).unwrap_or("application/octet-stream");
    let mut response = cached(&headers, &asset.etag, cache, content_type, asset.body);
    if let Some(scripts) = scripts {
        response.extensions_mut().insert(scripts);
    }
    response
}

/// The web app's page for an error the gateway answers itself
/// (docs/app-contract.md › Errors): `index.html` with
/// `<meta name="roedy-error" content="<code>">` in its head, so that the page
/// shows that error at the requested address. Not cached. `None` without a
/// web app (or with one that has no head).
pub async fn error_page(state: &AppState, status: StatusCode, code: &str) -> Option<Response> {
    let asset = state.web.get(INDEX).await?;
    let html = &asset.body;
    let end = html
        .windows(7)
        .position(|window| window.eq_ignore_ascii_case(b"</head>"))?;
    let meta = format!("<meta name=\"roedy-error\" content=\"{code}\">");
    let mut page = Vec::with_capacity(html.len() + meta.len());
    page.extend_from_slice(&html[..end]);
    page.extend_from_slice(meta.as_bytes());
    page.extend_from_slice(&html[end..]);
    let scripts = InlineScripts::of_html(&page);
    let mut response = (
        status,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/html; charset=utf-8"),
            ),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        page,
    )
        .into_response();
    response.extensions_mut().insert(scripts);
    Some(response)
}

/// File with ETag and `Cache-Control`: 304 if the browser already has this
/// version.
pub(super) fn cached(
    request: &HeaderMap,
    etag: &str,
    cache: &'static str,
    content_type: &'static str,
    body: impl Into<Body>,
) -> Response {
    let mut response = if not_modified(request, etag) {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        let mut response = Response::new(body.into());
        response
            .headers_mut()
            .insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
        response
    };
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    if let Ok(etag) = HeaderValue::from_str(etag) {
        headers.insert(header::ETAG, etag);
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str, fallback: bool) -> Target<'_> {
        Target::File { name, fallback }
    }

    #[test]
    fn classifies_paths() {
        assert_eq!(target("/"), file(INDEX, false));
        assert_eq!(target("/index.html"), file(INDEX, false));
        assert_eq!(target("/login"), file("login", true));
        assert_eq!(
            target("/hub/admin/users/01J"),
            file("hub/admin/users/01J", true)
        );
        assert_eq!(
            target("/hub/account/profile"),
            file("hub/account/profile", true)
        );
        assert_eq!(target("/hub/account/profile/"), file(INDEX, false));
        assert_eq!(target("/invite/abc.def"), file("invite/abc.def", true));
        assert_eq!(target("/missing.php"), file("missing.php", true));
        assert_eq!(target("/favicon.png"), file("favicon.png", false));
        // No gateway yet: the path of an app gets the SPA.
        assert_eq!(target("/mail/inbox"), file("mail/inbox", true));
        assert_eq!(target("/apis"), file("apis", true));
        assert_eq!(target("/internals/x"), file("internals/x", true));
        assert_eq!(
            target("/_hub/immutable/entry/app.js"),
            file("_hub/immutable/entry/app.js", false)
        );
        assert_eq!(
            target("/_hub/version.json"),
            file("_hub/version.json", false)
        );
        assert_eq!(target("/_hub/version"), file("_hub/version", false));
        assert_eq!(target("/_hub"), file("_hub", false));
        assert_eq!(target("/_hub/"), Target::NotFound);
        assert_eq!(target("/_hubs/x"), file("_hubs/x", true));
        assert_eq!(target("/file.txt/"), Target::NotFound);
    }

    #[test]
    fn never_serves_api_internal_or_unsafe_paths() {
        for path in [
            "/api",
            "/api/",
            "/api/v1/auth/me",
            "/internal",
            "/internal/",
            "/internal/v1/jwks",
            "/../Cargo.toml",
            "/_hub/../../secret",
            "/./index.html",
            "//etc/passwd",
            "/a//b",
            "/a\\..\\b",
            "/a\0b",
            "no-slash",
        ] {
            assert_eq!(target(path), Target::NotFound, "{path:?}");
        }
    }

    #[test]
    fn content_types() {
        assert_eq!(known_type("index.html"), Some("text/html; charset=utf-8"));
        assert_eq!(
            known_type("_hub/immutable/entry/start.A1b2.js"),
            Some("text/javascript; charset=utf-8")
        );
        assert_eq!(known_type("a/b.CSS"), Some("text/css; charset=utf-8"));
        assert_eq!(known_type("licenses.json"), Some("application/json"));
        assert_eq!(known_type("x.woff2"), Some("font/woff2"));
        assert_eq!(known_type("favicon.svg"), Some("image/svg+xml"));
        assert_eq!(known_type("no-extension"), None);
        assert_eq!(known_type("a.b/no-extension"), None);
        assert_eq!(known_type("token.abc123"), None);
    }

    #[test]
    fn if_none_match() {
        let etag = "\"abc\"";
        let with = |value: &'static str| {
            let mut headers = HeaderMap::new();
            headers.insert(header::IF_NONE_MATCH, HeaderValue::from_static(value));
            headers
        };
        assert!(!not_modified(&HeaderMap::new(), etag));
        assert!(not_modified(&with("\"abc\""), etag));
        assert!(not_modified(&with("W/\"abc\""), etag));
        assert!(not_modified(&with("\"x\", \"abc\""), etag));
        assert!(not_modified(&with("*"), etag));
        assert!(not_modified(&with(" * "), etag));
        assert!(!not_modified(&with("\"abcd\""), etag));
        // Commas and `*` inside the quotes belong to the tag.
        assert!(!not_modified(&with("\"other,*,tag\""), etag));
        assert!(!not_modified(&with("\"a,\"abc\"\""), etag));
        assert!(not_modified(&with("\"x,y\", W/\"abc\""), etag));
        assert!(not_modified(&with("\"x\",\"abc\""), etag));
        // A malformed list ends where it stops being one.
        assert!(!not_modified(&with("abc, \"abc\""), etag));
        assert!(!not_modified(&with("\"abc"), etag));
    }

    #[tokio::test]
    async fn directory_etag_follows_the_content() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        std::fs::write(root.join(INDEX), "first").unwrap();
        let first = from_dir(&root, INDEX).await.unwrap();
        assert_eq!(first.etag, etag_of(&Sha256::digest(b"first")));
        // Same size and, on coarse file systems, the same modification time:
        // only the content tells them apart.
        std::fs::write(root.join(INDEX), "secnd").unwrap();
        let second = from_dir(&root, INDEX).await.unwrap();
        assert_ne!(first.etag, second.etag);
        assert_eq!(second.body.as_ref(), b"secnd");
    }

    #[test]
    fn web_dir_needs_index() {
        let tmp = tempfile::tempdir().unwrap();
        let err = WebAssets::new(Some(tmp.path())).unwrap_err().to_string();
        assert!(err.contains("index.html"), "{err}");
        std::fs::write(tmp.path().join(INDEX), "<!doctype html>").unwrap();
        assert_eq!(
            WebAssets::new(Some(tmp.path())).unwrap(),
            WebAssets::Dir(tmp.path().canonicalize().unwrap())
        );
        assert!(WebAssets::new(Some(&tmp.path().join("missing"))).is_err());
    }

    #[test]
    fn without_web_dir_depends_on_feature() {
        let expected = if cfg!(feature = "embed-web") {
            WebAssets::Embedded
        } else {
            WebAssets::None
        };
        assert_eq!(WebAssets::new(None).unwrap(), expected);
    }
}
