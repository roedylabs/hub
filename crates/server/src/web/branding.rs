//! Public branding files: the mail logo that the mail templates embed with an
//! absolute URL and the uploaded logo that `public/config` names. Mail
//! clients and the sign-in page load them without signing in, which is why
//! they live outside `/api`. The hub's icons and web manifest are files of the
//! web app (`apps/web/static/_hub/`).
//!
//! The drawn mail logo keeps its address while the content follows the
//! branding: the browser revalidates via the ETag as with `static_files`
//! (`no-cache`); mails append the version (`?v=…`), which does not matter
//! here. The uploaded logo, by contrast, has one address per content and
//! stays in the cache (`immutable`).
//!
//! Taken over from Roedy Mail (`crates/server/src/web/branding.rs`) without
//! the push icon, the web manifest and the icons of the installed app.

use axum::{
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::Response,
};

use super::static_files::{CACHE_IMMUTABLE, CACHE_REVALIDATE, cached, plain};
use crate::{app::AppState, logo::Png};

/// For the logo, even if someone opens an SVG directly: no scripts, no
/// external references (usvg has sanitized it anyway).
const IMAGE_CSP: &str = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox";

/// `GET /branding/mail-logo.png` – from the same branding as the mails
/// (`AppState::brand` takes the logos from there too).
pub async fn mail_logo(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let branding = state.instance.branding();
    png(branding.logos.as_deref().map(|logos| &logos.mail), &headers)
}

/// Without a PNG 404, otherwise the image or 304.
fn png(png: Option<&Png>, headers: &HeaderMap) -> Response {
    let Some(png) = png else {
        return plain(StatusCode::NOT_FOUND);
    };
    cached(
        headers,
        &png.etag,
        CACHE_REVALIDATE,
        "image/png",
        png.bytes.clone(),
    )
}

/// `GET /branding/image/<id>.<extension>` – the uploaded logo; only the
/// current one, earlier addresses are 404.
pub async fn image(
    State(state): State<AppState>,
    Path(file): Path<String>,
    headers: HeaderMap,
) -> Response {
    let branding = state.instance.branding();
    let Some(image) = branding
        .image
        .as_ref()
        .filter(|image| file == format!("{}.{}", image.id, image.format.extension()))
    else {
        return plain(StatusCode::NOT_FOUND);
    };
    let mut response = cached(
        &headers,
        &format!("\"{}\"", image.id),
        CACHE_IMMUTABLE,
        image.format.mime(),
        image.data.clone(),
    );
    response.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(IMAGE_CSP),
    );
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn not_found_without_png() {
        let response = png(None, &HeaderMap::new());
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            response.headers().get(header::CACHE_CONTROL).unwrap(),
            "no-store"
        );
    }
}
