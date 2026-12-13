//! Session per request and extractors for handlers.
//!
//! [`resolve`] sits as middleware in front of the whole API: it reads the
//! session cookie, checks the session, puts the [`AuthUser`] into the
//! request extensions and renews or deletes the cookie in the response.
//! Handlers then require [`CurrentUser`] (else 401) or [`AdminUser`]
//! (else 401 or 403); `Option<CurrentUser>` for endpoints that work with and
//! without sign-in.
//!
//! A session whose recovery codes are unconfirmed (the sign-in's required
//! setup showed them, Continue has not come yet; `sessions::restrict`) is no
//! signed-in user: it goes into the extensions as [`Unconfirmed`], so
//! [`CurrentUser`] answers 401 `codes_unconfirmed` and `Option<CurrentUser>`
//! sees a guest. Only [`AnySession`] takes it: a new sign-in replaces it,
//! sign-out ends it, and `auth/totp/setup/confirm` makes it a full session.
//! It is not extended, so its cookie is not renewed either.
//!
//! A request with `Authorization: Bearer rh_pat_…` is the access token's
//! account instead (`auth::access_token`): the cookie is ignored, an
//! unknown, expired or revoked token or a locked account is 401, a route
//! outside the tokens' reach 403 `token_not_allowed` – before any handler.
//!
//! Taken over from Roedy Mail (`crates/server/src/auth/extract.rs`).

use std::convert::Infallible;

use axum::{
    extract::{FromRequestParts, MatchedPath, OptionalFromRequestParts, Request, State},
    http::{HeaderValue, StatusCode, header, request::Parts},
    middleware::Next,
    response::{IntoResponse as _, Response},
};

use super::{
    access_token::{self, Secret},
    session::{self, AuthUser, Token},
};
use crate::{
    api::{self, ApiError},
    app::AppState,
    db,
    db::repo::{access_tokens, sessions},
};

/// Middleware: resolve the session from the cookie, or the account of an
/// access token.
pub async fn resolve(State(state): State<AppState>, mut request: Request, next: Next) -> Response {
    if let Some(value) = access_token::bearer(request.headers()) {
        return match with_token(&state, value.to_owned(), &mut request).await {
            Ok(()) => next.run(request).await,
            Err(ApiError::Unauthorized) => invalid_token(),
            Err(error) => error.into_response(),
        };
    }
    let mut renew = None;
    let mut clear = false;
    if let Some(value) = session::cookie_value(request.headers()) {
        let found = match Token::parse(value) {
            Some(token) => {
                let hash = token.hash();
                match db::call(&state.db, move |conn| sessions::authenticate(conn, &hash)).await {
                    Ok(found) => found.map(|found| (token, found)),
                    Err(error) => return ApiError::Internal(error).into_response(),
                }
            }
            None => None,
        };
        match found {
            Some((token, found)) => {
                if found.touched {
                    renew = Some((token, found.persistent));
                }
                if found.codes_pending.is_some() {
                    request.extensions_mut().insert(Unconfirmed(found.user));
                } else {
                    request.extensions_mut().insert(found.user);
                }
            }
            // Unknown, expired, revoked or user locked.
            None => clear = true,
        }
    }

    let mut response = next.run(request).await;
    // If the handler sets the cookie itself (sign-in, sign-out), its cookie wins.
    if !session::sets_cookie(response.headers()) {
        let cookie = match (renew, clear) {
            (Some((token, persistent)), _) => Some(token.cookie(persistent)),
            (None, true) => Some(session::clear_cookie()),
            (None, false) => None,
        };
        if let Some(cookie) = cookie {
            response.headers_mut().append(header::SET_COOKIE, cookie);
        }
    }
    response
}

/// Puts the account of the access token `value` into the request's
/// extensions. 401 `unauthorized` if the token is unknown, expired or revoked
/// or its account locked; 403 `token_not_allowed` if it does not reach the
/// request's route.
async fn with_token(
    state: &AppState,
    value: String,
    request: &mut Request,
) -> Result<(), ApiError> {
    let found = match Secret::parse(&value) {
        Some(secret) => {
            let hash = secret.hash();
            db::call(&state.db, move |conn| {
                Ok(access_tokens::authenticate(conn, &hash)?)
            })
            .await?
        }
        None => None,
    };
    let user = found.ok_or(ApiError::Unauthorized)?;
    // The route the router matched (it routes before this middleware runs),
    // not the path: no value in it is taken for another route. Without one –
    // no route, the API's fallback – nothing is reached.
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .and_then(|matched| matched.as_str().strip_prefix(api::PREFIX));
    if !route.is_some_and(|route| access_token::reaches(request.method(), route)) {
        return Err(token_not_allowed());
    }
    request.extensions_mut().insert(user);
    Ok(())
}

/// 401 `unauthorized` for a bearer token that is not (or no longer) valid,
/// with the challenge of RFC 6750.
fn invalid_token() -> Response {
    let mut response = ApiError::Unauthorized.into_response();
    response.headers_mut().insert(
        header::WWW_AUTHENTICATE,
        HeaderValue::from_static("Bearer error=\"invalid_token\""),
    );
    response
}

/// 403 `token_not_allowed`: outside the reach of access tokens
/// (`auth::access_token::REACH`).
pub fn token_not_allowed() -> ApiError {
    ApiError::rejected(StatusCode::FORBIDDEN, "token_not_allowed")
}

/// The user of a session whose recovery codes are unconfirmed (see the
/// module).
#[derive(Debug, Clone)]
pub struct Unconfirmed(pub AuthUser);

/// 401 `codes_unconfirmed`: the session waits for its recovery codes to be
/// confirmed and opens nothing else (docs/app-contract.md › `GET
/// /api/v1/session`).
pub fn codes_unconfirmed() -> ApiError {
    ApiError::rejected(StatusCode::UNAUTHORIZED, "codes_unconfirmed")
}

/// Signed-in, active user.
#[derive(Debug, Clone)]
pub struct CurrentUser(pub AuthUser);

impl<S: Send + Sync> FromRequestParts<S> for CurrentUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        if let Some(user) = parts.extensions.get::<AuthUser>() {
            return Ok(Self(user.clone()));
        }
        if parts.extensions.get::<Unconfirmed>().is_some() {
            return Err(codes_unconfirmed());
        }
        Err(ApiError::Unauthorized)
    }
}

/// The browser's session, full or with unconfirmed recovery codes; `None`
/// without one. For what a session with unconfirmed codes may still do:
/// sign in anew (it replaces the session), sign out, confirm the codes.
#[derive(Debug, Clone)]
pub struct AnySession(pub Option<CurrentUser>);

impl<S: Send + Sync> FromRequestParts<S> for AnySession {
    type Rejection = Infallible;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        let user = parts.extensions.get::<AuthUser>().cloned().or_else(|| {
            parts
                .extensions
                .get::<Unconfirmed>()
                .map(|Unconfirmed(user)| user.clone())
        });
        Ok(Self(user.map(CurrentUser)))
    }
}

impl<S: Send + Sync> OptionalFromRequestParts<S> for CurrentUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Option<Self>, Self::Rejection> {
        Ok(parts.extensions.get::<AuthUser>().cloned().map(Self))
    }
}

/// Signed-in administrator.
#[derive(Debug, Clone)]
pub struct AdminUser(pub AuthUser);

impl<S: Send + Sync> FromRequestParts<S> for AdminUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let CurrentUser(user) =
            <CurrentUser as FromRequestParts<S>>::from_request_parts(parts, state).await?;
        if user.is_admin() {
            Ok(Self(user))
        } else {
            Err(ApiError::Forbidden)
        }
    }
}
