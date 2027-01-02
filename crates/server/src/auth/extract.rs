//! Session per request and extractors for handlers.
//!
//! [`resolve`] sits as middleware in front of the whole API: it reads the
//! session cookie, checks the session, puts the [`AuthUser`] into the
//! request extensions and renews or deletes the cookie in the response. With
//! the requests that every page opens with it also notes the browser's
//! language ([`session::note_language`]).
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
//! All tabs of a browser share the session's cookie, so a page can still show
//! one account when another one has signed in since, in another tab. Its
//! requests therefore name the account it shows ([`ACCOUNT`]), and
//! [`same_account`] – in the gateway [`names_account`] – refuses them once
//! the session is another one's, before anything happens. Where the wrong
//! account must never be hit, such as when it is deleted, the handler takes
//! [`NamedUser`]: a page cannot leave the header out there.
//!
//! Taken over from Roedy Mail (`crates/server/src/auth/extract.rs`).

use std::convert::Infallible;

use axum::{
    extract::{FromRequestParts, OptionalFromRequestParts, Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header, request::Parts},
    middleware::Next,
    response::{IntoResponse as _, Response},
};

use super::{
    access_token::{self, Secret},
    session::{self, AuthUser, Token},
};
use crate::{
    api::{self, ApiError, session::SESSION_ROUTE, settings::SETTINGS_ROUTE},
    app::AppState,
    db,
    db::repo::{access_tokens, sessions},
    settings::Language,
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
        let lang = tells_language(&request);
        let found = match Token::parse(value) {
            Some(token) => {
                let hash = token.hash();
                let gateway = state.gateway.clone();
                let authenticated = db::call(&state.db, move |conn| {
                    let found = sessions::authenticate(conn, &hash)?;
                    if let Some(found) = &found
                        && session::note_language(conn, found, lang)
                    {
                        // The apps get it with the next request.
                        gateway.sessions.forget_user(&found.user.id, None);
                    }
                    Ok(found)
                });
                match authenticated.await {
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

/// The language of the browser, if this request tells it: every page of the
/// hub and every frame in an app asks for the session or the settings as it
/// opens, and again once the browser prefers another language. So does a page
/// whose lost connection is back: what it loads anew then has to be in its
/// language, whichever browser opened a page meanwhile. Storing the settings
/// tells it too, as `system` may just have been chosen. Other requests do
/// not: two browsers with different languages, open at the same time, would
/// change it all the time.
fn tells_language(request: &Request) -> Option<Language> {
    match api::matched_route(request) {
        Some(SESSION_ROUTE | SETTINGS_ROUTE) => session::accept_language(request.headers()),
        _ => None,
    }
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
    // Without a route – the API's fallback – nothing is reached.
    if !api::matched_route(request)
        .is_some_and(|route| access_token::reaches(request.method(), route))
    {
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

/// The account a page shows, as the user's ID (docs/app-contract.md › The
/// account of a page). Its requests carry it, to the hub's API and to the
/// apps, which never see it (`gateway::headers`).
pub static ACCOUNT: HeaderName = HeaderName::from_static("x-roedy-account");

/// Whether a request may act as the user `id`: it names no account – a form,
/// an image, a script with an access token –, or this one. With an empty
/// value or several it names none that anybody has.
pub fn names_account(headers: &HeaderMap, id: &str) -> bool {
    let mut named = headers.get_all(&ACCOUNT).iter();
    match (named.next(), named.next()) {
        (None, _) => true,
        (Some(account), None) => account.as_bytes() == id.as_bytes(),
        (Some(_), Some(_)) => false,
    }
}

/// Middleware right after [`resolve`]: a page that shows another account than
/// the one signed in by now neither changes nor sees anything of it, 409
/// `account_mismatch`. Without a session nothing is refused here, the handler
/// answers as ever. `GET session` ignores the header: there the page learns
/// who is signed in.
pub async fn same_account(request: Request, next: Next) -> Response {
    let user = match request.extensions().get::<Unconfirmed>() {
        Some(Unconfirmed(user)) => Some(user),
        None => request.extensions().get::<AuthUser>(),
    };
    if user.is_some_and(|user| !names_account(request.headers(), &user.id))
        && api::matched_route(&request) != Some(SESSION_ROUTE)
    {
        return ApiError::rejected(StatusCode::CONFLICT, "account_mismatch").into_response();
    }
    next.run(request).await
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

/// Signed-in user whose page names the account it shows ([`ACCOUNT`]; whether
/// it is this one, [`same_account`] has checked). Without the header 428
/// `account_required`, and nothing happens. An access token always acts as its
/// own account and need not name it.
#[derive(Debug, Clone)]
pub struct NamedUser(pub AuthUser);

impl<S: Send + Sync> FromRequestParts<S> for NamedUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let CurrentUser(user) =
            <CurrentUser as FromRequestParts<S>>::from_request_parts(parts, state).await?;
        if parts.headers.contains_key(&ACCOUNT) || access_token::bearer(&parts.headers).is_some() {
            Ok(Self(user))
        } else {
            Err(ApiError::rejected(
                StatusCode::PRECONDITION_REQUIRED,
                "account_required",
            ))
        }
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
