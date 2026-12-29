//! The user's avatar (Account › Profile): a photo, or the initials on a
//! colour of the palette (without one: apricot, the hub's colour, in every
//! app).
//!
//! - `PUT auth/me/avatar` (`{image}`): the photo as a data URL – PNG, JPEG or
//!   WebP up to 1 MB, checked by content (`images`);
//!   the web app cuts it to a square and scales it to 512 px first, which
//!   also drops metadata such as the place it was taken. 422 with
//!   `fields.image` = `unsupported`, `too_large`, `unreadable` or
//!   `dimensions`; 503 `busy` while too many photos wait for their check.
//! - `DELETE auth/me/avatar`: back to the initials.
//! - `PUT auth/me/avatar/color` (`{color}`): one of [`avatars::COLORS`], or
//!   `null` for apricot; 422 `fields.color` = `invalid`.
//!
//!   All three answer `{avatar}` ([`avatar_json`]), also part of `auth/me`
//!   and of `GET session` (docs/app-contract.md › Browser API of the hub).
//! - `GET users/<id>/avatar`: the photo of any user, for every signed-in
//!   user and app front end (`404` without one); the address carries the
//!   photo's version (`?v=`), so it may be cached. The one endpoint of the
//!   API that pages load as an image (`super::require_csrf_header`).

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{IntoResponse as _, Response},
    routing::{get, put},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{ApiError, FieldErrors, JsonBody};
use crate::{
    app::AppState,
    auth::CurrentUser,
    client_ip::ClientIp,
    db::{
        self,
        repo::{
            audit_log::{self, Category, Entry},
            avatars::{self, Avatar},
        },
    },
    images::{self, Image, Rejected},
};

/// The route of a user's photo.
pub const PHOTO_ROUTE: &str = "/users/{id}/avatar";

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/me/avatar", put(set_photo).delete(remove_photo))
        .route("/auth/me/avatar/color", put(set_color))
        .route(PHOTO_ROUTE, get(photo))
}

/// `{color, photo}`: the colour's name (`null`: apricot) and the photo's
/// address (`null`: the initials).
pub fn avatar_json(user_id: &str, avatar: &Avatar) -> Value {
    json!({
        "color": avatar.color,
        "photo": avatar.photo.as_ref().map(|version| photo_url(user_id, version)),
    })
}

fn photo_url(user_id: &str, version: &str) -> String {
    let version: String = version.chars().filter(char::is_ascii_digit).collect();
    format!("/api/v1/users/{user_id}/avatar?v={version}")
}

/// Checks an uploaded photo (a data URL), in a process of its own
/// (`image_check`): no SVG for a person's picture, whatever it would draw,
/// and a square one, as the contract promises – the web app crops before the
/// upload, other clients get `not_square`.
pub fn check_photo(url: &str) -> Result<Image, &'static str> {
    let image = images::raster_from_data_url(url).map_err(Rejected::code)?;
    if imagesize::blob_size(&image.data).is_ok_and(|size| size.width == size.height) {
        Ok(image)
    } else {
        Err("not_square")
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PhotoBody {
    image: String,
    /// The account the page shows (its ID): if the session belongs to another
    /// account by now – another tab signed in someone else –, nothing is
    /// stored: 409 `account_mismatch`.
    id: String,
}

async fn set_photo(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<PhotoBody>,
) -> Result<Json<Value>, ApiError> {
    if body.id != user.id {
        return Err(ApiError::rejected(StatusCode::CONFLICT, "account_mismatch"));
    }
    let image = state.images.photo(&body.image).await?.map_err(|code| {
        let mut errors = FieldErrors::default();
        errors.code("image", code);
        errors.into_error()
    })?;
    let avatar = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        avatars::set_photo(&tx, &user.id, image.format.mime(), &image.data)?;
        audit_log::insert(
            &tx,
            &Entry::new(Category::Login, "auth.avatar_change")
                .actor(&user)
                .ip(ip.0)
                .target(&user.id),
        )?;
        let avatar = avatar_json(&user.id, &avatars::get(&tx, &user.id)?);
        tx.commit()?;
        Ok(avatar)
    })
    .await?;
    Ok(Json(json!({ "avatar": avatar })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RemoveBody {
    /// As in [`PhotoBody`].
    id: String,
}

async fn remove_photo(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<RemoveBody>,
) -> Result<Json<Value>, ApiError> {
    if body.id != user.id {
        return Err(ApiError::rejected(StatusCode::CONFLICT, "account_mismatch"));
    }
    let avatar = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if avatars::remove_photo(&tx, &user.id)? {
            audit_log::insert(
                &tx,
                &Entry::new(Category::Login, "auth.avatar_remove")
                    .actor(&user)
                    .ip(ip.0)
                    .target(&user.id),
            )?;
        }
        let avatar = avatar_json(&user.id, &avatars::get(&tx, &user.id)?);
        tx.commit()?;
        Ok(avatar)
    })
    .await?;
    Ok(Json(json!({ "avatar": avatar })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ColorBody {
    color: Option<String>,
    /// As in [`PhotoBody`].
    id: String,
}

async fn set_color(
    State(state): State<AppState>,
    CurrentUser(user): CurrentUser,
    ip: ClientIp,
    JsonBody(body): JsonBody<ColorBody>,
) -> Result<Json<Value>, ApiError> {
    if body.id != user.id {
        return Err(ApiError::rejected(StatusCode::CONFLICT, "account_mismatch"));
    }
    if body
        .color
        .as_deref()
        .is_some_and(|c| !avatars::COLORS.contains(&c))
    {
        let mut errors = FieldErrors::default();
        errors.code("color", "invalid");
        return Err(errors.into_error());
    }
    let avatar = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        let before = avatars::get(&tx, &user.id)?;
        if before.color != body.color {
            avatars::set_color(&tx, &user.id, body.color.as_deref())?;
            audit_log::insert(
                &tx,
                &Entry::new(Category::Login, "auth.profile_change")
                    .actor(&user)
                    .ip(ip.0)
                    .target(&user.id)
                    .details(json!({ "fields": ["avatar_color"] })),
            )?;
        }
        let avatar = avatar_json(&user.id, &avatars::get(&tx, &user.id)?);
        tx.commit()?;
        Ok(avatar)
    })
    .await?;
    Ok(Json(json!({ "avatar": avatar })))
}

async fn photo(
    State(state): State<AppState>,
    CurrentUser(_): CurrentUser,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let found = db::call(&state.db, move |conn| Ok(avatars::photo(conn, &id)?)).await?;
    let (mime, data, _) = found.ok_or(ApiError::NotFound)?;
    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, mime),
            // The address changes with the photo (`?v=`).
            (
                header::CACHE_CONTROL,
                "private, max-age=31536000, immutable".to_owned(),
            ),
            // What `super::require_csrf_header` decides by. Otherwise the
            // browser would answer from its cache what the API refuses.
            (header::VARY, "sec-fetch-dest, sec-fetch-site".to_owned()),
        ],
        data,
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_address_carries_the_version() {
        let avatar = Avatar {
            color: Some("sky".into()),
            photo: Some("2026-12-02T10:11:12.345Z".into()),
        };
        assert_eq!(
            avatar_json("u1", &avatar),
            json!({ "color": "sky", "photo": "/api/v1/users/u1/avatar?v=20261202101112345" })
        );
        assert_eq!(
            avatar_json("u1", &Avatar::default()),
            json!({ "color": null, "photo": null })
        );
    }
}
