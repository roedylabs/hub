//! The branding's public file: the uploaded logo that `public/config` names,
//! without signing in, which is why it lives outside `/api`. It has one
//! address per content and stays in the cache (`immutable`). The hub's
//! icons, web manifest and mail logo are files of the web app
//! (`apps/web/static/_hub/`).
//!
//! Taken over from Roedy Mail (`crates/server/src/web/branding.rs`) without
//! the mail logo, the push icon, the web manifest and the icons of the
//! installed app.

use axum::{
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::Response,
};

use super::static_files::{CACHE_IMMUTABLE, cached, plain};
use crate::app::AppState;

/// For the logo, even if someone opens an SVG directly: no scripts, no
/// external references (usvg has sanitized it anyway).
const IMAGE_CSP: &str = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox";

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
