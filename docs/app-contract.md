# Roedy Hub app contract – version 1

> **Status: version 1, agreed on 2026-11-25.** Until the hub's first release
> the contract may still change in any way, compatible or not, and stays
> version 1: there are no apps built against an earlier state to keep working.
> Every change is noted in the PR that makes it. The rules of
> [§ 14](#14-versioning-and-extensions) apply from the first release on.

This document is everything an app needs to run behind Roedy Hub. It is written
so that an app can implement it without reading the hub's code. The key words
MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## Contents

1. [Terms](#1-terms)
2. [Trust model](#2-trust-model)
3. [Routing](#3-routing)
4. [Identity](#4-identity)
5. [Signing in and out](#5-signing-in-and-out)
6. [Browser API of the hub](#6-browser-api-of-the-hub)
7. [Internal API](#7-internal-api)
8. [Manifest](#8-manifest)
9. [Pairing](#9-pairing)
10. [Events](#10-events)
11. [Access and roles](#11-access-and-roles)
12. [Errors](#12-errors)
13. [Obligations of an app (checklist)](#13-obligations-of-an-app-checklist)
14. [Versioning and extensions](#14-versioning-and-extensions)
15. [Examples](#15-examples)

## 1. Terms

| Term | Meaning |
|---|---|
| **Hub** | Roedy Hub: gateway, sign-in and home page at the root of the public origin, e.g. `https://app.example.com`. |
| **App** | A Roedy app (Mail, Contacts, …) that runs in its own container and is reached through the hub: one slug, one pairing, one secret, one set of roles and one access per user. An app MAY offer several **entries** ([§ 8](#8-manifest)). |
| **Entry** | What the home page, the app switcher and the search show of an app as if it were an app of its own, with its own name, description, icon and start path below the app's prefix – e.g. Mail, Calendar and Contacts of one image `webmail` at `/webmail/mail`, `/webmail/calendar` and `/webmail/contacts`. Entries share everything else with their app: slug, namespace, access, role, status. An app without entries is shown as one entry made of itself. |
| **Slug** | Path prefix of an app, e.g. `mail`. Format `^[a-z][a-z0-9-]{0,30}[a-z0-9]$` (2–32 characters), not one of the [reserved names](#reserved-paths). Chosen by the administrator in the hub. |
| **Public URL of the app** | `<hub public URL>/<slug>`, e.g. `https://app.example.com/mail`. The app's `ROEDY_PUBLIC_URL` MUST be exactly this. |
| **Internal address** | Scheme, host and port at which the hub reaches the app, e.g. `http://roedy-mail:8080`. No path. |
| **Hub internal address** | Address of the hub's internal listener, e.g. `http://roedy-hub:8081` (`ROEDY_INTERNAL_LISTEN` on the hub). |
| **Hub mode** | The app runs behind the hub and leaves sign-in, users and permissions to it. The opposite is **standalone**. |
| **Issuer** | The hub's public URL without trailing slash, e.g. `https://app.example.com`. Value of `iss`. |

## 2. Trust model

- **One origin for all apps.** The hub and every app share the origin
  `https://app.example.com`. The browser does not isolate them: script running
  in one app (including an XSS) can read and change the client-side storage of
  every other app and call every app's API with the user's session. **Only
  install apps you trust as much as the hub itself.** The namespace rules in
  [§ 3.6](#36-namespaces-in-the-browser) prevent accidents, not attacks.
- **The hub is the only way in.** In hub mode the app's port MUST be reachable
  only by the hub (a private container network), never from the internet or
  from other untrusted hosts. The app nevertheless verifies every identity
  header cryptographically ([§ 4](#4-identity)).
- **The internal listener is private.** The hub's internal API
  ([§ 7](#7-internal-api)) is reachable only on the container network and is
  never published.
- **The hub decides who may use an app; the app decides what they may do in
  it,** based on `app_role` ([§ 11](#11-access-and-roles)).

## 3. Routing

### 3.1 Path prefix

The hub forwards every request whose path is `/<slug>` or starts with
`/<slug>/` to the app's internal address **with the path unchanged**:

```
https://app.example.com/mail/api/v1/messages?x=1  →  http://roedy-mail:8080/mail/api/v1/messages?x=1
```

The app MUST serve everything under its prefix: pages, assets, API, service
worker, web app manifest, health endpoints. It derives the prefix from the path
of its `ROEDY_PUBLIC_URL`. A request for `/<slug>` without trailing slash is
the app's business; it SHOULD redirect to `/<slug>/`.

### Reserved paths

These first path segments belong to the hub and can never be a slug:

`login`, `hub`, `confirm-email`, `setup`, `invite`, `api`,
`internal`, `healthz`, `readyz`, `.well-known`, `_hub` (the hub's web app assets), `favicon.ico`,
`robots.txt`, `service-worker.js` (the hub's service worker,
[§ 3.6](#36-namespaces-in-the-browser)), and, kept free for later: `account`, `admin`, `apps`, `auth`, `branding`,
`error`, `help`, `logout`, `oauth`, `settings`, `static`.

Inside an app's prefix, `/<slug>/_roedy/` is reserved for calls from the hub
to the app: events ([§ 10](#10-events)), the search
([§ 7.2](#72-search-across-apps)) and the licence list
([§ 7.3](#73-licences-of-what-an-app-ships)). The hub answers 404 to any
request from outside for this path and never forwards it – also in the
spellings a server may normalize to it (percent-encoded, with empty, `.` or
`..` segments).

### 3.2 Request headers the hub sends to the app

| Header | What the hub does |
|---|---|
| `X-Roedy-*` (any) | Compares `X-Roedy-Account` with the session ([§ 4.6](#46-the-account-of-a-page)), then removes all of them from the client's request and sets its own (below). |
| `X-Roedy-Identity` | Signed identity, only when the request carries a valid hub session ([§ 4](#4-identity)). |
| `X-Roedy-Request-Id` | A ULID per request. The app SHOULD log it. |
| `Cookie` | Forwards only cookies in the app's namespace (names starting with `__Host-roedy-<slug>_`, [§ 3.6](#36-namespaces-in-the-browser)). The hub's session cookie `__Host-roedy_hub_session` and other apps' cookies never reach the app. |
| `Host` | The public host, e.g. `app.example.com`. |
| `X-Forwarded-Host`, `X-Forwarded-Proto` | Public host and scheme from the hub's `ROEDY_PUBLIC_URL`; values from the client are replaced. |
| `X-Forwarded-For` | The entries the hub trusts (per its `ROEDY_TRUST_PROXY`) plus the address of the hub's TCP peer; untrusted entries are dropped. The app sets **its** `ROEDY_TRUST_PROXY` to the hub's value plus one (e.g. TLS proxy → hub → app: `2`). |
| `Forwarded` | Removed (RFC 7239; not used). |
| Hop-by-hop headers | Removed as in RFC 9110 § 7.6.1, except for WebSocket upgrades ([§ 3.5](#35-streaming-and-websocket)). |
| Everything else | Unchanged, in particular `Origin`, `Referer`, `Sec-Fetch-*`, `X-Requested-With`, `Authorization`, `Accept-Language`. |

### 3.3 Response headers the hub changes

The app's response passes through unchanged except:

| Header | What the hub does |
|---|---|
| `Set-Cookie` | Drops every cookie whose name is not in the app's namespace (logged as a warning). |
| `Clear-Site-Data` | Removed: it would clear every app on the origin. |
| `Service-Worker-Allowed` | Removed: an app's service worker scope stays inside its prefix. |
| `Strict-Transport-Security` | Replaced by the hub's own (sent when the hub terminates TLS itself or runs behind a TLS proxy). |
| Hop-by-hop headers | Removed. |
| `X-Content-Type-Options` | Set to `nosniff` if the app sent none. |

Content Security Policy, `Cross-Origin-Opener-Policy`, `Referrer-Policy`,
`Permissions-Policy` and cache headers are the app's own; the hub does not add
or replace them. The app SHOULD send a CSP with `frame-ancestors 'self'` or
stricter.

### 3.4 Limits and timeouts

| Limit | Value |
|---|---|
| Connect to the app (name lookup, TCP, TLS) | 5 s, then 502 `app_unreachable` |
| Until the app's response headers | 300 s after the hub has taken the request body's last part to send it (an earlier response counts at once), then 504 `app_timeout`. The upload itself has no time limit; an app that stops reading the last bytes counts as not answering. |
| Response and request bodies | Streamed in both directions without buffering; no total time limit, no size limit at the hub |
| Request headers | 64 KiB in total, then 431 `headers_too_large` |
| Protocol to the app | HTTP/1.1 (the hub does not speak h2c to apps) |
| Compression | None by the hub; `Accept-Encoding` and `Content-Encoding` pass through, so an app compresses its responses itself if it wants (a TLS proxy in front, if any, may compress as well) |

The hub, or a TLS proxy in front of it, may close idle connections. Apps SHOULD send
a keep-alive at least every 30 s on long-lived streams (SSE comment line,
WebSocket ping).

### 3.5 Streaming and WebSocket

- **Server-Sent Events and downloads:** the hub passes every chunk on as soon
  as it arrives.
- **Uploads:** the hub streams the request body to the app as it arrives;
  `Expect: 100-continue` is passed on.
- **WebSocket:** the hub forwards `GET` requests with `Connection: upgrade` and
  `Upgrade: websocket` including all `Sec-WebSocket-*` headers, and after the
  app's `101` relays both directions. The hub refuses an upgrade whose `Origin`
  is present and is not the hub's public origin (403). The app MUST check
  `Origin` as well.
- **End of a session:** when a hub session ends (sign-out, revoked, user
  locked or deleted), the hub closes the session's open streams and WebSocket
  connections to all apps within 5 seconds. Sessions that end without the
  hub's own action (they expire, or another process such as the hub's
  command line ends them) are found by a periodic check; while the hub's
  database is too busy to answer that check, their streams stay open until
  it does. Apps learn about every ended session from `session.revoked`
  ([§ 10](#10-events)) as well.
- **End of an access:** when an administrator removes a user's access to an
  app, the hub closes that user's open streams and WebSocket connections to
  this app at once (their other apps' stay open); the app learns about it
  from `access.changed` with `access: false`. A new role applies to the
  next request, whose identity carries it.
- **App switched off:** when an administrator switches the app off
  ([§ 3.7](#37-switched-off)) or removes it, the hub closes every open stream
  and WebSocket connection to it at once, with a session or without.
- **Maintenance mode:** when an administrator turns maintenance mode on
  ([§ 3.8](#38-maintenance-mode)), the hub closes the open streams and
  WebSocket connections of everyone but the hub's administrators at once,
  to every app, with a session or without.

### 3.6 Namespaces in the browser

All apps share one origin, so everything the browser stores per origin MUST
carry the app's slug. `<slug>` is the app's slug as configured in the hub
(not its manifest `id`): two instances of one app get separate namespaces.
An app's entries ([§ 8](#8-manifest)) share its one namespace.
Every prefix ends with a character no slug can contain (`.` or `_`), so that
a name belongs to exactly one slug: `roedy.mail.` is not a prefix of
`roedy.mail-archive.…`.

| What | Rule |
|---|---|
| URLs | Only below `/<slug>/`, plus the hub endpoints of [§ 6](#6-browser-api-of-the-hub) and the links of [§ 5](#5-signing-in-and-out). |
| `localStorage`, `sessionStorage` | Keys start with `roedy.<slug>.` |
| IndexedDB | Database names start with `roedy.<slug>.` |
| Cache Storage | Cache names start with `roedy.<slug>.` |
| `BroadcastChannel`, Web Locks | Names start with `roedy.<slug>.` |
| Service worker | Script under `/<slug>/`, scope `/<slug>/` (the default for a script there) |
| Web app manifest | Served under `/<slug>/`; `id`, `scope` and `start_url` under `/<slug>/` |
| Cookies | Apps SHOULD NOT set cookies in hub mode. If they must: name starts with `__Host-roedy-<slug>_` (e.g. `__Host-roedy-mail_token`), `Path=/`, `Secure`, `HttpOnly`, `SameSite=Lax` or `Strict`. Other cookies are dropped by the hub ([§ 3.3](#33-response-headers-the-hub-changes)). |

The hub itself uses the namespace `hub` (`roedy.hub.`; its session cookie
`__Host-roedy_hub_session` lies outside every app's namespace). Apps MAY
read `localStorage["roedy.hub.prefs"]` – the user's shared settings as a JSON
object with the fields of `prefs` in `GET /api/v1/session`
([§ 6.1](#61-shared-settings)) – to apply them before their first request, and
follow its `storage` events to apply a change the user makes in another tab.
The hub's pages write it whenever a setting changes, and the frame's account
menu once a choice made there is stored. Of that one the app on the same page
hears from the menu's event `change` ([§ 5.5](#55-the-hubs-frame)), since a tab
gets no `storage` events for what it writes itself. Any field may be missing or
hold a value the app does not know; the app then keeps its default. After
signing out it holds only `theme`, `language`, `font_size` and `animations`
(for the pages without sign-in). It is a copy for the first paint: the
response of `GET /api/v1/session` is authoritative.
The frame's notification bell ([§ 5.5](#55-the-hubs-frame)) uses the Web
Lock and the `BroadcastChannel` `roedy.hub.notifications`, so that one tab
keeps the notification stream for all tabs of the browser; its account menu
and the hub's own pages tell each other on `roedy.hub.session` that someone
signed in or out or changed their account or settings. Both channels are the
hub's own and may change.
Apps MUST NOT write any key outside their namespace.

**The hub's service worker.** For web push the hub registers its own
service worker, `/service-worker.js` with the scope `/`, once the user turns
push on for a browser (Account › Notifications). It shows the notifications
of the hub and of every app ([§ 7.1](#71-notifications-for-a-user)) and opens
their link on a click; apps do not subscribe to push for hub notifications
themselves. It has **no `fetch` handler** and does not claim open pages: an
app's requests never reach it. An app's own worker under `/<slug>/` is the
narrower scope and therefore controls the app's pages; on the pages of an
app without a worker of its own, `navigator.serviceWorker.controller` may be
the hub's worker, and `navigator.serviceWorker.ready` may resolve to the
hub's registration. Apps MUST therefore look up their own registration with
`navigator.serviceWorker.getRegistration("/<slug>/")` (as `@roedy/ui`'s
`AppWorker` does), MUST NOT unregister or post messages to a registration
outside their scope, and MUST NOT subscribe to push on it. An app's own
push (such as Mail's JMAP push for new mail) stays on its own registration
under its prefix.

### 3.7 Switched off

An administrator can switch a paired or pending app off in the hub
(Administration › Apps) and on again; operators also stop its container, which
is a separate matter (the hub then answers `502 app_unreachable`). While the
app is switched off:

- **Browsers:** the hub answers every request under `/<slug>/` itself with
  `503 {"error": "app_disabled"}` (or its error page for page loads,
  [§ 12](#12-errors)) – for everyone, hub administrators included, signed in
  or not. Nothing reaches the app, and its open streams and WebSockets are
  closed ([§ 3.5](#35-streaming-and-websocket)).
- **Listing:** `GET /api/v1/apps` leaves the app out
  ([§ 6](#6-browser-api-of-the-hub)), so the home page and every app
  switcher do as well. Its icon stays available.
- **Internal API:** keeps working ([§ 7](#7-internal-api)), so that the app's
  container can start cleanly, send its manifest, catch up on events and read
  users – except new notifications ([§ 7.1](#71-notifications-for-a-user)),
  which get `503 app_disabled`: a switched-off app does not reach the users
  on the bell.
- **Events** are still written for the app but not delivered
  ([§ 10.1](#101-delivery)); the health check pauses ([§ 9](#9-pairing)).
- Its pairing, secret, access entries and roles stay. Switching it on again
  restores forwarding and listing at once, delivers the waiting events in
  order right away and checks its health.

An app needs nothing special for this: it sees no requests from browsers and
no deliveries, and finds the events it missed in its stream as usual. Events
older than the retention of 30 days are gone by then, which the app handles
like any other gap ([§ 10.3](#103-catching-up)).

### 3.8 Maintenance mode

An administrator can turn maintenance mode on for the whole instance
(Administration › Maintenance), with an optional notice in English and German
and an optional expected end. It ends only when an administrator turns it
off. While it is on:

- **Browsers:** the hub answers every request under `/<slug>/` itself with
  `503 {"error": "maintenance"}` and `Retry-After` (seconds until the
  expected end, at least 30; 300 without one) – or its maintenance page for
  page loads ([§ 12](#12-errors)) – for everyone except the hub's
  administrators, signed in or not, the app's health paths included.
  Requests of administrators reach the app as usual, with their identity.
  The open streams and WebSockets of everyone else are closed
  ([§ 3.5](#35-streaming-and-websocket)), also a request still waiting for
  the app's response, which then gets the `503`.
- **Sessions stay:** nobody is signed out. People without administrator
  rights cannot sign in, and the hub's own pages show them the maintenance
  page; once the mode is off, they go on where they were.
- **Notice:** the notice bar of the hub's frame
  ([§ 5.5](#55-the-hubs-frame)) shows maintenance mode, in the hub and in
  every app's pages (administrators see it there with a link to manage it);
  `GET /api/v1/notices` ([§ 6](#6-browser-api-of-the-hub)) names it.
- **Backend:** the internal API ([§ 7](#7-internal-api)), the delivery of
  events to the app ([§ 10](#10-events)) and health checks go on as
  usual. There is no event about maintenance mode itself: the hub keeps
  people out, and the app's background work (say sending scheduled mail)
  continues.

An app needs nothing special for this. Switching the app off
([§ 3.7](#37-switched-off)) takes precedence: then everyone, administrators
included, gets `503 app_disabled`.

## 4. Identity

### 4.1 The header

Every forwarded request with a valid hub session carries exactly one
`X-Roedy-Identity` header: a JWT (RFC 7519) in compact JWS serialization,
signed with Ed25519.

Requests without a session, with an expired or revoked session, with a
session whose sign-in is not complete yet (see `codes_unconfirmed` in
[`GET /api/v1/session`](#get-apiv1session)), or from a locked user carry
**no** identity header. The hub never forwards a request of
a signed-in user who has no access to the app ([§ 11](#11-access-and-roles));
it answers 403 itself.

### 4.2 Format

JOSE header:

```json
{ "alg": "EdDSA", "typ": "roedy-id+jwt", "kid": "01JDX3…" }
```

Header, claims and signature are base64url without padding, joined by dots
(RFC 7515 compact serialization); header and claims are JSON objects.

Claims:

| Claim | Type | Meaning |
|---|---|---|
| `iss` | string | Issuer: the hub's public URL without trailing slash, e.g. `https://app.example.com` |
| `aud` | string | The app's slug, e.g. `mail` (always a string, never an array) |
| `sub` | string | User ID: a ULID, stable for the user's lifetime; never reused |
| `email` | string | Confirmed email address; may change |
| `name` | string | Display name; may change |
| `role` | string | Hub role: `admin` or `user` |
| `app_role` | string | The user's role in this app, an `id` from the app's manifest |
| `locale` | string | The user's language, `en` or `de` |
| `sid` | string | ID of the hub session (ULID); not secret |
| `auth_time` | number | When the user last signed in fully in this session – password (and second factor) or a passkey –, Unix seconds |
| `iat` | number | Issued at, Unix seconds |
| `exp` | number | Expires, Unix seconds; `exp - iat` ≤ 60 |

Apps MUST ignore claims they do not know.

### 4.3 Verification

For every request, the app:

1. takes the `X-Roedy-Identity` header; none, or more than one, means **not
   signed in**;
2. parses the compact JWS; the header MUST have `alg` = `EdDSA`,
   `typ` = `roedy-id+jwt` and a `kid`. Any other `alg` (including `none`) is
   rejected, regardless of the key. Values compare exactly (case-sensitive).
   A header with `crit` is rejected: the contract defines no extensions;
3. looks up `kid` in its cached JWKS; if unknown, refreshes the JWKS
   ([§ 4.4](#44-keys-jwks)) at most once per 30 s and tries again;
4. verifies the Ed25519 signature over the signing input;
5. checks `iss` = the issuer stored at pairing, `aud` = its own slug,
   `exp` > now − 10 s, `iat` ≤ now + 10 s and 0 ≤ `exp − iat` ≤ 60.

The test vectors ([§ 15](#15-examples)) cover each step.

If any step fails, the request counts as **not signed in** – the app does not
answer 400 for it. It SHOULD log the reason at most once a minute (a failing
signature usually means the hub was re-installed or the app needs re-pairing).

### 4.4 Keys (JWKS)

The hub signs with Ed25519 keys and publishes their public parts as a JWK Set
(RFC 7517, OKP keys per RFC 8037):

```json
{
  "keys": [
    { "kty": "OKP", "crv": "Ed25519", "x": "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
      "kid": "01JDX3…", "use": "sig", "alg": "EdDSA" }
  ]
}
```

- The app gets the JWKS in the pairing response and from
  `GET /internal/v1/jwks` ([§ 7](#7-internal-api)). It keeps a copy across
  restarts and refreshes it at least every hour and whenever it meets an
  unknown `kid`.
- **Rotation:** the hub publishes a new key at least 10 minutes before it
  signs with it, and keeps a retired key in the set for at least 10 minutes
  after its last signature. An app that refreshes as above never rejects a
  valid header. The hub rotates every 90 days; apps MUST NOT rely on that
  interval.
- The one exception: if the hub can no longer decrypt its key (its instance
  key was replaced), it signs with a new key at once. Apps pick it up through
  the refresh for an unknown `kid`.
- Only `EdDSA` keys with `use` = `sig` are valid.

### 4.5 Users in the app

- The app identifies users **only by `sub`**. Email address and name can change.
- On the first request of an unknown `sub`, the app creates its local user
  record (just in time). When `email`, `name`, `locale` or
  `app_role` differ from the stored values, it updates them.
- Permissions inside the app come from `app_role` alone. The hub role `admin`
  does **not** make anyone an administrator of the app.
- In hub mode the app MUST NOT accept any sign-in of its own (passwords,
  tokens, its own session cookies): otherwise a user locked in the hub could
  still get in. Features that belong to the identity – profile, password,
  two-factor authentication, signed-in devices, users, invitations – are
  hidden in the app and link to the hub instead ([§ 5.4](#54-links-to-the-hub)).

### 4.6 The account of a page

All tabs of a browser share the hub's session cookie. When someone else signs
in in another tab, a page that is open already still shows the one before, but
its requests come with the new session: what Anna clicks there would happen to
Max. So every request that a page's script sends – to the app's own API and to
the hub's ([§ 6](#6-browser-api-of-the-hub)), `GET` as well – names the account
the page shows, by its `sub` (`user.id` of `GET /api/v1/session`):

```http
X-Roedy-Account: 01JDX2Q7B5W3Y1Z9X7V5T3R1P0
```

If another account is signed in, the hub answers `409 {"error":
"account_mismatch"}` before anything happens: nothing of the request reaches the
app, not even a part of an upload. So it does when the header is empty or there
more than once. Without a session the request goes on as without the header:
without identity to the app, and with a 401 from the hub. The app never sees the
header ([§ 3.2](#32-request-headers-the-hub-sends-to-the-app)).

- **Where the page has it from:** the identity of the request it was made for,
  or `GET /api/v1/session` before it asks for anything else. It names that one
  for as long as it shows it, whoever a later answer says is signed in.
- **After the 409** nobody sends the request again, least of all in the other
  account's name. The app loads the page anew, for whoever is signed in now; one
  with something unsaved may ask before.
- **What is kept to be sent later,** in an outbox or a service worker, names the
  account it was written in.
- **What cannot carry the header:** a form that the browser sends itself,
  `sendBeacon()`, `EventSource` and `WebSocket`. An app sends the form with
  `fetch`, or compares a hidden field with `sub` itself; instead of the beacon it
  uses `fetch` with `keepalive: true`. A stream or a WebSocket belongs to the
  session that opened it and is closed with it
  ([§ 3.5](#35-streaming-and-websocket)). Connected again, it may be someone
  else's: the app has its backend say first whose it is, and compares before it
  sends or shows anything.
- **A redirect to another origin** takes the header along, and that origin has to
  allow it (CORS). So the app's API answers with such an address, or the page
  links to it, instead of redirecting a request there; `appFetch` does not follow
  a `GET` to another origin.

`connectHub()` of `@roedy/ui` does all this for the requests of `appFetch` (see
its README). Without the package it is a few lines; the example app
([§ 15](#15-examples)) sends its test notification like this:

```js
/** `account`: the `sub` that the page was made for. */
async function send(url, init = {}) {
  const headers = new Headers(init.headers);
  headers.set('X-Roedy-Account', account);
  const response = await fetch(url, { ...init, headers });
  if (response.status === 409) {
    const body = await response.clone().json().catch(() => null);
    if (body?.error === 'account_mismatch') location.reload();
  }
  return response;
}
```

## 5. Signing in and out

### 5.1 Not signed in

The hub forwards requests without a session without identity. The app decides
what is public (for example its HTML shell, assets, health endpoints, images
that mail clients load) and answers everything else with **401**.

When the app learns that the user is not signed in – a 401 from its own API or
a page that needs a user – it navigates the whole page to:

```
/login?next=<path, query and fragment of the current page, URL-encoded>
```

Example: `/login?next=%2Fmail%2Fmailbox%2Finbox`. The hub only follows `next`
when it is a path on the same origin (starts with exactly one `/`, contains no
`\`, no control characters); otherwise it goes to the home page `/hub/start`
after sign-in.

### 5.2 Fresh sign-in for sensitive actions

For an action that needs proof of a recent sign-in (such as deleting data
irreversibly), the app compares `auth_time` with the current time. If it is
too old (the app's choice, e.g. 10 minutes), it navigates to
`/login?reauth=1&next=…`; the hub asks for the password and the second factor
(or a passkey) again and returns with a new `auth_time`. The person can
cancel there: the hub then returns to `next` as well, so the app compares
`auth_time` again before it acts. Only `auth_time` says whether the sign-in
was confirmed: it is unchanged when the person cancelled before the hub
accepted the password or passkey, and new once the hub accepted it – also
when the person left afterwards, because the hub's page did not go on. While
the session is still valid, it stays the same, with the same `sid`; if it
ended in the meantime (expired, revoked), the sign-in starts a new session
with a new `sid`.

### 5.3 Signing out

The account menu of the hub's frame ([§ 5.5](#55-the-hubs-frame)) does all of
this behind its "Sign out", and an app with something unsaved can hold it back
there. An app that signs out itself does so through the hub:

```http
POST /api/v1/auth/logout
X-Requested-With: fetch
X-Roedy-Account: 01JDX2Q7B5W3Y1Z9X7V5T3R1P0
```

→ `204`. The hub ends the session, removes its cookie, sends
`Clear-Site-Data: "cache", "storage"` for the whole origin, sends
`session.revoked` to all apps ([§ 10](#10-events)) and closes the session's
open streams. The app then navigates to `/login`. Apps MUST cope with their
client-side storage being cleared at sign-out. If someone else has signed in
since, the answer is `409 {"error": "account_mismatch"}`
([§ 4.6](#46-the-account-of-a-page)) and their session stays: the app loads the
page anew.

### 5.4 Links to the hub

The app MUST show a visible link to the hub's home page `/hub/start` in its
main navigation. It SHOULD offer the app switcher and the account menu of
the hub's frame ([§ 5.5](#55-the-hubs-frame)) rather than building its own from
`GET /api/v1/apps` and `GET /api/v1/session` ([§ 6](#6-browser-api-of-the-hub)).

The hub's pages are the hub's entries, as an app's pages are its own: Start
(the home page and the notifications), Account (the user's profile,
security, notification settings, appearance and language) and, for
administrators, Administration. They have no settings of their own. An app's
gear – and its shortcut `,`, if it has one – SHOULD open the settings of
that app, never Account; an app without settings of its own shows no gear.
Account is reached through the app switcher and the account menu behind the
avatar ("Manage account", `hub.account` of `GET /api/v1/session`), which
also leads administrators to the administration (`hub.admin`). Other links
into the hub:

| Purpose | Link |
|---|---|
| Home page with all apps | `/hub/start` |
| Every notification of the hub and of the apps | `/hub/start/notifications` |
| Account: profile, security, notification settings, appearance, language | `/hub/account` |
| Name, email address, profile picture | `/hub/account/profile` |
| Password, two-factor authentication, signed-in devices | `/hub/account/security` |
| Which notifications come where, quiet hours, pause | `/hub/account/notifications` |
| Administration (only for `role` = `admin`) | `/hub/admin` |
| Access to this app (only for `role` = `admin`) | `/hub/admin/apps/<slug>` |

### 5.5 The hub's frame

What every app needs around its own content belongs to the hub, so that the
apps look and behave alike and contain only what is their own. The hub serves
these shared parts as web components in one dependency-free script, the
**frame**. Including it defines the elements; the app places the notice bar
at the very top of its page and the notification bell, the app switcher and
the account menu, in this order, at the end of its header:

```html
<script type="module" src="/api/v1/frame.js"></script>
…
<roedy-notice-bar></roedy-notice-bar>
<header>
  …
  <roedy-notification-bell></roedy-notification-bell>
  <roedy-app-switcher></roedy-app-switcher>
  <roedy-account-menu></roedy-account-menu>
</header>
```

For the frame as a whole:

- **CSP:** it needs `script-src 'self'`, `connect-src 'self'` (it reads the
  endpoints of [§ 6](#6-browser-api-of-the-hub) with the session cookie) and
  `img-src 'self'` (the apps' icons and the user's photo; the hub's logos it
  draws itself). It has no inline script or style and needs no `style-src` (its
  styles are constructed style sheets in shadow roots) and no `font-src`; it
  makes no request to another origin. This is the policy of the example app:
  `default-src 'none'; script-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'self'`.
- **Look:** the design tokens of `@roedy/tokens`. Custom properties reach
  into the shadow DOM: an app that sets the tokens' properties on its page
  (`--pop`, `--fg`, `--acc`, `--font-sans` …) gets its colours, accent, mode
  and fonts in the frame as well. Where a property is not set, the frame uses
  the tokens' values for light or dark: those of `theme="light"` or
  `theme="dark"` on the element, else of `prefers-color-scheme`. Further
  adjustments go through `::part()`.
- **Language:** English or German (`de…`) from `lang` on the element, else
  the closest `lang` in the page, else the browser's language.
- **Account:** the bell, the app switcher and the account menu name the account
  they show ([§ 4.6](#46-the-account-of-a-page)). Once someone else has signed in
  they all show that person, even while the app's page around them still shows
  the one before.
- **Following the user's settings:** `theme` and `lang` on an element apply at
  once, while a new `lang` further up in the page does not. So an app that
  changes its colour scheme or language without a new load
  ([§ 6.1](#61-shared-settings)) sets both on every element of the frame, and
  takes `theme` off for `system`. The font size needs nothing there: the frame
  has no zoom of its own, it shows as large as the page around it, and its
  panels open at their button also in an app that zooms only a part of its page.
- **Panels:** the bell's panel, the app switcher's menu and the account menu
  open at their button, one of them at a time. In a window narrower than 640 px,
  whatever the font size, each is a bottom sheet over a scrim: edge to edge, its
  top corners rounded, with a grab handle. A sheet follows the finger down and
  closes past 30 % of its height or when flicked, springs back otherwise, and
  what is scrolled down in it scrolls first; Escape and a tap on the scrim let
  it glide down (380 ms, taking no taps or keys meanwhile) before it closes and
  the focus is back on the button – at once with the system's reduced motion or
  when the page sets `--dur: 0ms` (the tokens' "animations off"). The keyboard
  stays in a sheet, a modal dialog (`aria-modal="true"`): Tab and Shift+Tab go
  round in it. At its button a panel is part of the page: Tab goes on from it
  and closes it. The page around stays as it is, the frame sets nothing
  `inert`.
- **From a button of the app's own,** say in its bar at the bottom of a phone,
  the method `show(opener?)` opens each of the three: the focus moves into the
  panel, and Escape returns it to `opener` instead of the element's button. An
  app that then does not need that button hides it with
  `::part(button) { display: none }`, not the element, whose panel would be
  hidden with it. While the page shows a modal dialog in the top layer –
  opened with `showModal()`, or in an open popover (`aria-modal="true"`, like
  "No connection") – none of them opens, as it would lie above that; only from
  an `opener` in that popover. Outside a dialog opened with `showModal()` the
  browser lets nothing be used: an element that is to open there goes into it.
- **Updates:** the address stays; the hub revalidates the script on every
  load (`Cache-Control: no-cache` with an `ETag`), so that every app shows
  the hub's current frame without a release of its own.

#### App switcher: `<roedy-app-switcher>`

A 40 × 40 px button that opens a menu – on the phone a sheet – that is the
same in every app and in the hub's own header. First come the hub's entries
([§ 5.4](#54-links-to-the-hub)), each by its short name, the same in every
language: Start (its logo on honey, to the home page, `hub.start`), Account
(its logo on orchid, to `hub.account`) and, for administrators, Admin (its
logo on lavender, to `hub.admin`). Then, where there are any, a line and the
apps the user can open – of an app with entries, its entries in its place –,
each with its icon and name. An app whose health check failed shows a pale
icon, with all its entries, and screen readers hear "Offline" after its
name. The entry that is open is marked: the current app's (see `current`)
or the hub's entry the page belongs to, whose tile is tilted as well.
Signed out, it offers `/login?next=<the current page>`; when the hub cannot
be reached, a retry; both with Start, the link to the home page.

- **Attributes,** all optional:

  | Attribute | Meaning |
  |---|---|
  | `current` | Slug of the current app; default the first segment of the page's path. Of an app with entries, the entry whose `url` is the longest prefix of the page's path by whole segments is marked (`/webmail/mail` for `/webmail/mail/42`, not for `/webmail/mailbox`), else its first. A hub's entry is marked by the page's path alone. |
  | `theme` | `light` or `dark` for the tokens the page does not set; default `prefers-color-scheme`. |
  | `lang` | Language of its texts (see above). |
  | `align` | `end` (default) or `start`: the edge of the button the menu lines up with. |

- **Script interface:** the property `open` (whether the menu is open), the
  methods `show(opener?)` (see above), `close()` and `refresh()` (fetch the apps
  again; the switcher does so by itself when the menu opens and its data is
  older than 30 s, and for [another language](#account-menu-roedy-account-menu)),
  and the event `toggle` (does not bubble) when the menu opens or closes.
- **Parts:** `button` and `menu`.
- **Behaviour:** the menu button pattern of WAI-ARIA: Enter, Space or ↓ open
  the menu on its first item (Start), ↑ on its last; in the menu the
  arrow keys move (↑/↓ by row, across the line too; ←/→ one by one), Home
  and End go to the ends, a letter to the
  next item starting with it, Escape closes it and puts focus back on the
  button, Tab or a click outside closes it; in a window too low for it the menu
  scrolls. The sheet is a modal dialog with the
  entries as links: it takes the focus, Tab goes round from link to link, and a
  link that is followed closes it.

#### Account menu: `<roedy-account-menu>`

The avatar of the signed-in user, 46 × 46 px (44 × 44 px narrower than
640 px), and behind it the menu that the hub's own header has: their photo or
initials, name and address with "Manage account" (to `hub.account`), for
administrators "Administration" (to `hub.admin`), the colour scheme (light,
dark), the language (German, English) and "Sign out". Signed out, it offers
`/login?next=<the current page>`; when the hub cannot be reached, a retry.

- **Attributes,** all optional: `theme`, `lang` and `align` as for the app
  switcher.
- **Script interface:** the property `open` (whether the menu is open) and the
  methods `show(opener?)` (see above), `close()`, `refresh()` (read the account
  and its settings again; the menu does so by itself when it opens and they are
  older than 30 s, and when a page of the hub or a menu in another tab changes
  them) and `signOut()` (sign out without asking the app; a promise of whether
  it worked). The events:

  | Event | When |
  |---|---|
  | `toggle` | The menu opened or closed; does not bubble. |
  | `change` | The hub has stored a colour scheme or language chosen in this menu; bubbles. `detail.prefs` holds all the shared settings as `prefs` in `GET /api/v1/session`. If the app has taken the menu out of the page by then, `document` gets the event as well. |
  | `signout` | The user chose "Sign out", before anything happens; bubbles and can be cancelled. |

- **Parts:** `button`, `menu` and `toast` (the message, see below).
- **Colour scheme and language** are shared settings
  ([§ 6.1](#61-shared-settings)): a choice counts for every app and device. The
  menu shows it at once and stores it; if the hub does not take it or is out of
  reach, the menu goes back to what applied, and a message says so. While the
  user leaves the scheme to the system, the one it shows is marked. The app
  applies a choice from `change`, as it applies `prefs` at its start;
  `connectHub()` of `@roedy/ui` does so by itself. Other parts of the frame and
  form fields send a `change` as well, without `detail.prefs`:

  ```js
  addEventListener('change', (event) => {
    if (event.detail?.prefs) applySettings(event.detail.prefs);
  });
  ```

  The apps in other tabs hear of it from the `storage` event of
  `roedy.hub.prefs` ([§ 3.6](#36-namespaces-in-the-browser)), the pages of the
  hub by themselves. What the hub writes is in the user's language, too: beside
  the menu the app switcher and the notification bell fetch the apps' names and
  the notifications again by themselves once another one is stored, here or in
  another tab, or the browser prefers another one and the setting follows it.
- **Signing out** goes as in [§ 5.3](#53-signing-out), once the hub has
  answered a choice still on its way, whether it takes it or not; then the menu
  leads to `/login`. If someone else has signed in since the menu showed the
  user, they stay signed in and the page loads anew, for them; `signOut()` is
  `true` then, too. If it fails, the menu stays as it is, and a message says
  so; if the app has taken the menu out of the page by then, only the `false`
  of `signOut()` does. The session may have ended all the same, if only the
  answer was lost; signing out once more is safe either way. An app with
  something unsaved holds it back, which closes the menu, and goes on when it is
  ready:

  ```js
  menu.addEventListener('signout', async (event) => {
    if (!hasDraft()) return;
    event.preventDefault();
    if (await mayDiscardDraft()) menu.signOut();
  });
  ```

- **The message** that something did not work shows for 4.6 s at the bottom of
  the window, as in the hub, above the menu and whether that is open or not. An
  app with a bar down there on the phone lifts it above that:
  `roedy-account-menu::part(toast) { bottom: 96px }`.
- **Behaviour:** a group named after the user behind a button with
  `aria-expanded` (not a menu in the ARIA sense, since it holds radio groups).
  Opened at the avatar, the focus stays there and Tab goes on into the menu; the
  sheet is a modal dialog, which takes the focus and keeps it. The arrow keys
  choose the colour scheme but only move between the languages, where Enter or
  Space chooses, since an app may load anew for another language. Escape closes
  the menu and puts the focus back on the avatar; Tab out of it at the avatar, a
  click outside or a link that is followed closes it.

#### Notice bar: `<roedy-notice-bar>`

A full-width bar for the top of the page with what the hub's administrators
tell everyone, from `GET /api/v1/notices` ([§ 6](#6-browser-api-of-the-hub)):
maintenance mode ([§ 3.8](#38-maintenance-mode)) and the banner (a title,
optionally a text, a link opened in a new tab and an end; its colour and
icon). Without notices it is empty and takes no room; the app's layout
needs no gap for it. Each notice is one row, centred; narrower than 640 px
its title, text and link stand one below the other. The expected end of
maintenance is in the device's time zone and in the user's time format, from
the copy of the shared settings ([§ 3.6](#36-namespaces-in-the-browser)); in
24 hours without one.

- **Attributes,** all optional: `theme` and `lang` as for the app switcher.
- **Script interface:** the method `refresh()` (fetch the notices again; the
  bar does so by itself every 2 minutes while the page is visible, and when
  the page becomes visible again or the browser comes back online); the
  events `change` (bubbles; `detail.maintenance` and `detail.banner` say
  whether it shows them – a closed or ended banner does not count) when a fetch – the first one included – brought
  other notices than before, and `dismiss` (bubbles, `detail.revision`)
  when someone closes the banner.
- **Parts:** `notice` (each row), `link`, `close`.
- **Closing:** a banner the administrators allow to be closed has a close
  button; it stays closed in this browser until the banner changes (the hub
  keeps the banner's revision in `localStorage["roedy.hub.banner.closed"]`,
  its own namespace; where storage is refused, for the rest of the page).
  Maintenance mode cannot be closed.
- **Accessibility:** a region landmark named "Notices" holds the rows; a
  notice that appears or changes while the page is open is announced
  politely, one that is there when the page loads is not.

#### Notification bell: `<roedy-notification-bell>`

A 40 × 40 px button with the number of the user's unread notifications
([§ 6.2](#62-notifications)) that opens a panel: the title with the number
of new ones, "Mark all as read", a link to Account › Notifications
(`/hub/account/notifications`), and the newest 30 notifications, grouped by
"Today" and "Earlier" – each with the sending app's icon and name (the
hub's own with the icon of their topic and the hub's entry they belong to:
"Account · Security", "Admin · Updates"), title, text and time, unread ones
marked; the number counts every unread one, also those further back. Opening a
notification marks it as read and follows its link; its × removes it. Below
the list, always in sight, the link "All notifications" leads to the hub's page
with all of them (`/hub/start/notifications`); in the sheet the list scrolls
between the title and the link. Signed out, it
offers `/login?next=<the current page>` and no link to the page; when the hub
cannot be reached, a retry.

- **Attributes,** all optional: `theme`, `lang` and `align` as for the app
  switcher.
- **Script interface:** the properties `open` (whether the panel is open)
  and `unread`, the methods `show(opener?)` (see above), `close()` and
  `refresh()` (fetch the notifications again), and the events `toggle` (does not
  bubble) when the panel opens or closes and `change` (bubbles, `detail.unread`)
  when the number of unread notifications changes.
- **Parts:** `button`, `badge` and `panel`.
- **Live:** the number follows every change without a reload – a new
  notification, one read or removed in another tab or on another device.
  The bells of all tabs of a browser share one stream
  (`GET /api/v1/notifications/stream`): one tab holds the Web Lock
  `roedy.hub.notifications` and passes the counts on over the
  `BroadcastChannel` of the same name ([§ 3.6](#36-namespaces-in-the-browser));
  the hub speaks HTTP/1.1, where a stream per tab would soon use up the
  browser's connections to the origin.
- **Behaviour:** a dialog (`role="dialog"`, labelled by its title; not a
  menu, since each row has two actions), modal only as the sheet. Opening it
  moves focus into it; ↑/↓ move between the notifications; Escape closes it
  and puts focus back on the button; Tab out of it at the button or a click
  outside closes it, as does a link that is followed. It stays open under
  a modal dialog that the page shows over it in the top layer: after one
  opened with `showModal()` the browser puts the focus back by itself; after
  one in an open popover (`aria-modal="true"`, like "No connection") the page
  puts it back, within 100 ms, on what had it, the bell's
  `shadowRoot.activeElement`. While the dialog has the focus the list stays
  as it is; what is new shows after it, even if the focus stays away. The
  button names the number of unread notifications ("Notifications, 3 unread");
  one that arrives while the page is open is announced politely.

## 6. Browser API of the hub

These endpoints are for the app's web front end on the same origin. They use
the hub's session cookie, which the browser sends by itself. The hub does not
allow CORS. Modifying requests need a non-empty `X-Requested-With` header
(otherwise 403 `csrf`). All requests name the account of the page
([§ 4.6](#46-the-account-of-a-page)); with another one signed in the answer is
409 `account_mismatch`. A page can embed only the apps' icons, `frame.js` and
the users' photos (`<img>`, `<script>`): everything else answers 403 `csrf`
there. Errors are JSON `{"error": "<code>"}`.

Only the endpoints listed here are part of the contract; other paths under
`/api/v1` belong to the hub's own web app and may change.

### `GET /api/v1/session`

`200` while signed in, otherwise `401 {"error": "unauthorized"}`. A session
whose sign-in is not complete yet answers `401 {"error":
"codes_unconfirmed"}`: the organization requires multi-factor
authentication, the sign-in has just set up the account's authenticator app
and shown its recovery codes, and the user has not confirmed yet that they
kept them. Until then the session opens nothing – every endpoint that needs
a signed-in user answers the same `401`, the app gets requests without
identity ([§ 4.1](#41-the-header)) – and the hub's own sign-in page finishes
or ends it (within 30 minutes). Signing out
([§ 5.3](#53-signing-out)), a new sign-in and the hub's confirmation of the
codes stay available; public endpoints answer as for a guest. Apps treat it like `unauthorized`: signed out, sign in at
the hub.

This endpoint alone takes no notice of `X-Roedy-Account`
([§ 4.6](#46-the-account-of-a-page)): here a page learns who is signed in.

```json
{
  "user": {
    "id": "01JDX2Q7…", "email": "alex@example.com",
    "name": "Alex Example", "role": "user", "locale": "de",
    "avatar": { "color": "sage", "photo": "/api/v1/users/01JDX2Q7…/avatar?v=1796200000" }
  },
  "prefs": {
    "theme": "system", "font_size": "medium", "density": "normal",
    "animations": true, "language": "de", "region": "DE", "time_zone": "Europe/Berlin",
    "time_zone_auto": true, "date_format": "de", "time_format": "24h",
    "week_start": "monday", "number_format": "1.234,56", "confirm_delete": true,
    "undo_delay": 5, "shortcuts": true, "developer": false
  },
  "session": { "id": "01JDX3…", "auth_time": 1795600000 },
  "hub": {
    "start": "/hub/start", "account": "/hub/account", "admin": null, "version": "0.6.0"
  }
}
```

`hub.start` is `"/hub/start"`, the address of the home page (`/` and `/hub`
lead there), `hub.account` is `"/hub/account"`, the address of Account (the
user's own settings), and `hub.admin` is `"/hub/admin"` for administrators,
else `null` ([§ 5.4](#54-links-to-the-hub)). `user.locale` is the language the
hub writes in (as in the identity): the chosen one, or the browser's while the
setting follows it. The hub takes that from the `Accept-Language` of sign-ins,
page loads and requests for the session or the settings, so of several browsers
the last to send one counts: as a page opened, or from an open one, say after a
lost connection or to store a setting. `prefs` are the user's shared settings
([§ 6.1](#61-shared-settings)). `user.avatar` is how the hub shows the user:
`photo` the address of the profile picture (a square PNG, JPEG or WebP image
for signed-in users of the hub, cached for good – a new picture gets a new
address) or `null`, then the initials on `color` – one of `apricot`, `sage`,
`lavender`, `sky`, `rose`, `honey`, or `null` while the user has picked none:
then apricot, in every app, so that a person looks the same everywhere.
`hub.version` is the hub's version (SemVer). The hub's name is always
"Roedy Hub" and not part of the response: an app that names the hub writes it
itself.

### `GET /api/v1/apps`

The apps the signed-in user has access to, in the order the administrator set,
names and descriptions in the user's language (`user.locale` of
`GET /api/v1/session`); `401 {"error": "unauthorized"}` when signed out:

```json
{
  "apps": [
    { "slug": "mail", "name": "Mail", "description": "Email for the team",
      "url": "/mail/", "icon": "/api/v1/apps/mail/icon.svg?v=3f2a…", "status": "online",
      "search": true,
      "source": { "url": "https://github.com/roedylabs/mail", "license": "AGPL-3.0" },
      "entries": [
        { "id": null, "name": "Mail", "description": "Email for the team",
          "url": "/mail/", "icon": "/api/v1/apps/mail/icon.svg?v=3f2a…", "search": true }
      ] },
    { "slug": "webmail", "name": "Webmail", "description": "Mail, calendar and contacts",
      "url": "/webmail/", "icon": "/api/v1/apps/webmail/icon.svg?v=91c0…", "status": "online",
      "search": false,
      "source": null,
      "entries": [
        { "id": "mail", "name": "Mail", "description": "Email for the team",
          "url": "/webmail/mail", "icon": "/api/v1/apps/webmail/entries/mail/icon.svg?v=5d1e…",
          "search": true },
        { "id": "calendar", "name": "Calendar", "description": "Appointments and events",
          "url": "/webmail/calendar", "icon": "/api/v1/apps/webmail/entries/calendar/icon.svg?v=a7b4…",
          "search": true }
      ] }
  ]
}
```

`status`: `online` (the last health check succeeded) or `offline` (it failed,
or there was none yet). `url` is `/<slug><home>` with `home` from the manifest.
`icon` is the address of the icon below, with its version. `search`: the app
answers the search across apps without an entry (`search` in its manifest,
[`GET /api/v1/search/<slug>`](#get-apiv1searchslug)). `source`: where the app's
source code is, and under which licence, as its manifest says
([§ 8](#8-manifest)), or `null`.

`entries` is what the home page, the app switcher and the search show in the
app's place, in the manifest's order, never empty: the app's entries
([§ 8](#8-manifest)), or for an app without entries one entry with `id`
`null` made of the app's own `name`, `description`, `url`, `icon` and
`search`. Each entry's `url` is `/<slug><home>` with the entry's `home`, its
`icon` the address of its icon with its version, its `search` whether it
answers the search across apps (with `entry=<id>`). The app's own name,
description and icon name the app as a whole: the hub shows them in its
administration, at the notification bell, under updates and next to the link to
the app's source code (Account › General), not on the home page or in the app
switcher of an app with entries.

Only paired apps that are switched on are listed. An app that waits for
pairing ([§ 9](#9-pairing)) is not, not even for hub administrators: it has
no name or icon yet, and they reach it through the hub's administration. A
switched-off app ([§ 3.7](#37-switched-off)) is not listed for anyone. A hub
administrator sees the apps they have access to, like everyone else.

### `GET /api/v1/search/<slug>`

One app's hits for the search across apps on the hub's home page
(`?q=`, 1–200 characters after trimming), or with `&entry=<id>` one entry's:
the hub asks the app as in [§ 7.2](#72-search-across-apps) and answers with
the first three hits and how many the app (or entry) has in all:

```json
{
  "results": [
    { "title": "Quarterly figures", "detail": "Sam Rivera · 10:42",
      "url": "/mail/message/42", "icon": "mail", "initials": null }
  ],
  "total": 7
}
```

`url` is the hit's `path` below the app's prefix. The home page asks every
entry of `GET /api/v1/apps` with `"search": true` in parallel – with
`entry=<id>` when its `id` is not `null` – and shows each entry's group as
soon as it arrives. `404 not_found` for an app the user cannot open, one that
is switched off or waits for pairing, without `entry` for an app whose
manifest names no `search` at the top, and with `entry` for an entry it does
not have or whose `search` it does not name; `422 invalid` for a
missing or too long `q` (`fields.q.code` `required` or `too_long`);
`503 app_unavailable` when the app is offline, does not answer within 3 s or
answers with anything else than `200` and a `results` list.

### `GET /api/v1/apps/<slug>/icon.svg`

The app's icon from its manifest – and at
`GET /api/v1/apps/<slug>/entries/<id>/icon.svg` the icon of one of its
entries – sanitized by the hub, with
`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`.
For use in `<img>`. Public, cacheable, the URL changes when the icon changes
(`?v=` with a hash).

`Content-Type: image/svg+xml`, an `ETag`, and with the current `v` (as
`GET /api/v1/apps` names it) `Cache-Control: public, max-age=31536000,
immutable`; without `v` or with an earlier one `no-cache`, so that the
browser revalidates. An app that waits for pairing, an unknown slug or an
entry the app does not have gets `404 {"error": "not_found"}`. The icon has a square `viewBox` and scales to
any size.

### `GET /api/v1/directory`

The instance's active users, for suggestions inside an app (recipients,
people to share with); `401 {"error": "unauthorized"}` when signed out:

```json
{ "users": [ { "id": "01JDX2Q7…", "name": "Alex Example", "email": "alex@example.com" } ] }
```

Sorted by name. Every signed-in user may read it: it shows what colleagues
in one organization see of each other anyway, and nothing more – no login
names, roles, status or settings. Locked users are left out; deleted users
and open invitations are no users. `?app=<slug>` lists only the users with
access to that app; the caller needs access to it too (otherwise `403
{"error": "no_access"}`), and an unknown, pending or switched-off app gets
`404 {"error": "not_found"}`. The app's backend reads its users with
`GET /internal/v1/users` ([§ 7](#7-internal-api)).

### `GET /api/v1/frame.js`

The hub's frame ([§ 5.5](#55-the-hubs-frame)), an ES module for
`<script type="module">`. Public, `Content-Type: text/javascript;
charset=utf-8`, `Cache-Control: no-cache` with an `ETag`,
`Cross-Origin-Resource-Policy: same-origin`.

### `GET /api/v1/notices`

What the notice bar shows ([§ 5.5](#55-the-hubs-frame)); public, also
without a session. Texts come in both languages; where the administrators
wrote only one, both carry it.

```json
{
  "maintenance": {
    "message": { "en": "Upgrading the mail server.", "de": "Der Mailserver wird aktualisiert." },
    "until": "2026-11-28T21:30:00Z",
    "manage": null
  },
  "banner": {
    "revision": 4,
    "title": { "en": "New: Calendar", "de": "Neu: Kalender" },
    "text": { "en": "Plan together.", "de": "Gemeinsam planen." },
    "link": "https://example.com/calendar",
    "link_label": null,
    "tone": "soft",
    "icon": "ti-calendar-event",
    "closable": true,
    "ends_at": null
  }
}
```

`maintenance` is `null` while maintenance mode is off; `message` is `null`
without a notice of the administrators, `until` without an expected end or
once it has passed, and `manage` is `"/hub/admin/maintenance"` for the hub's
administrators, else `null`. `banner` is `null` while the banner is off or
past its end; `text`, `link`, `link_label` and `ends_at` are `null` when not
given. `tone` is one of `accent`, `soft`, `dark`, `warning`; `icon` one of
`ti-speakerphone`, `ti-info-circle`, `ti-alert-triangle`,
`ti-calendar-event`, `ti-sparkles`, `ti-tool`, `ti-gift`, `ti-heart`
(Tabler icons). `revision` grows with every change of the banner.

### `POST /api/v1/auth/logout`

See [§ 5.3](#53-signing-out).

### 6.1 Shared settings

Users set how every Roedy app looks and behaves once, under Account in the
hub: appearance, language and region, and general behaviour; colour scheme and
language also in the frame's account menu. An app applies
them and offers no settings of its own for these; its own settings (Mail's
list design, say) stay in the app. Colour is not among them: every app has
one of its own, the same for everyone, and sets it itself – `--acc` and, for
what stands on it, `--accink`. Both belong on `:root`, where the design tokens
mix the accent's other tones: with a colour set on `body`, say, these would
stay in the default one. One of them, `--ring`, is the colour of the focus
ring, which `@roedy/ui/base.css` draws the same in every app. The hub's frame
follows the app's colour ([§ 5.5](#55-the-hubs-frame)), its focus ring too. The
hub neither knows nor needs it: a new app in a new colour changes nothing here.
`prefs` of `GET /api/v1/session`:

| Field | Values | Meaning |
|---|---|---|
| `theme` | `system`, `light`, `dark` | Colour scheme; `system` follows the operating system |
| `font_size` | `small`, `medium`, `large` | Size of the whole interface – text, icons and spacing alike: 92, 100 or 110 % |
| `density` | `compact`, `normal`, `comfortable` | Spacing of lists and rows |
| `animations` | boolean | Animations on; the system's "reduce motion" applies as well |
| `language` | `en`, `de`, `system` | Language as chosen; `system` follows the browser (`user.locale` is what the hub writes in) |
| `region` | `DE`, `AT`, `CH`, `FR`, `IT`, `NL`, `ES`, `GB`, `US` or `null` | Country or region, e.g. for holidays; `null`: not set |
| `time_zone` | IANA name | The chosen zone; while `time_zone_auto` the last one the hub's web app saw in the user's browser |
| `time_zone_auto` | boolean | Follow the device: the browser uses its own zone |
| `date_format` | `de` (25.10.2026), `dmy` (25/10/2026), `iso` (2026-10-25), `us` (10/25/2026) | Date in digits, for lists and tables. Running text such as mails and notices spells the month out whatever the format, the way its language writes it (October 25, 2026 in English, 25. Oktober 2026 in German), as the hub's do |
| `time_format` | `24h`, `12h` | Clock |
| `week_start` | `monday`, `sunday`, `saturday` | First day of the week |
| `number_format` | `1.234,56`, `1,234.56`, `1 234,56` (no-break space), `1’234.56` (U+2019) | Thousands and decimal separators |
| `confirm_delete` | boolean | Ask before deleting |
| `undo_delay` | `3`, `5`, `10` | Seconds an action can be undone |
| `shortcuts` | boolean | Keyboard shortcuts on |
| `developer` | boolean | Developer mode: the app's developer tools (log, debug bar, technical details) |

The formats are always resolved: the user's own choice, otherwise what is
usual in the region, without a region what fits the language. In the
browser, an app takes the time zone of the device while `time_zone_auto` is
`true`. New fields and values may appear (compatible additions,
[§ 14](#14-versioning-and-extensions)); an app keeps its default for what it
does not know. `@roedy/ui` applies all of this (`connectHub()`, see its
README).

`font_size` is the CSS `zoom` of the app's `<body>`: `0.92`, `1` or `1.1`. With
`@roedy/tokens` the page takes it from the attribute `data-font-size` on
`<html>`, which `connectHub()` sets; an app without them sets
`document.body.style.zoom` itself, first from the copy in `localStorage`, so
that the page does not jump once the session is there. A zoomed page has two
kinds of pixels. The window's: media queries, `innerWidth`, a pointer's
`clientX` and what `getBoundingClientRect()` gives. The page's own: every length
in a style, `offsetWidth` and `scrollTop`. An app that measures the one and sets
the other divides by `Element.currentCSSZoom`. Where a browser does not have it,
the zoom that the app has set takes its place: in WebKitGTK for all of these, in
Safari before 26.4 for all but the rectangles, which are in the page's own
pixels there. The `<body>` tells the two apart: its rectangle's width divided by
its `offsetWidth` is the zoom in WebKitGTK and 1 in that Safari. `100vh`,
`100vw` and `env(safe-area-inset-…)` grow with the page and are divided by the
zoom as well. `@roedy/tokens` has variables for these, `@roedy/ui` converts what
is measured (`zoomOf()`, `rectOf()`), see their READMEs.

A choice in the frame's account menu reaches the app on the same page
with the menu's event `change` ([§ 5.5](#55-the-hubs-frame)); that and a change
in the hub reach other tabs through `localStorage`
([§ 3.6](#36-namespaces-in-the-browser)) and other devices with the next
`GET /api/v1/session`. The app's backend gets
time zone, region and formats with the users ([§ 7](#7-internal-api)) and
`user.updated` ([§ 10.2](#102-event-types)).

### 6.2 Notifications

The signed-in user's notifications – from the apps ([§ 7.1](#71-notifications-for-a-user))
and from the hub itself – as the frame's bell ([§ 5.5](#55-the-hubs-frame))
shows them. Apps need not call these endpoints; they place the bell. All of
them answer `401 {"error": "unauthorized"}` when signed out.

**`GET /api/v1/notifications?before=<id>&limit=<n>`** – the newest first,
`limit` 1–200 (default 50), older than the notification `before` if given:

```json
{
  "notifications": [
    { "id": "01JDX9…", "app": { "slug": "calendar", "name": "Calendar",
        "icon": "/api/v1/apps/calendar/icon.svg?v=3f2a" },
      "topic": "invitations", "title": "Invitation: Team meeting",
      "body": "Alex Example invites you to Thursday, 10:00.",
      "link": "/calendar/events/01JDX8…", "created_at": "2026-11-28T09:14:03.120Z",
      "read": false }
  ],
  "unread": 3,
  "more": false,
  "account": "01JDX2Q7…",
  "session": "01JDX3…"
}
```

Texts are in the user's language (`user.locale`), else in English. `app`
is `null` for the hub's own notifications, whose `topic` is `security`
(sign-ins, password, passkeys, second factor, access tokens, email address)
or, for administrators, `apps` (an app is not responding or waits for its pairing),
`updates` (a new version of the hub or an app) and `users` (someone accepted
an invitation, or an invitation expired). `body` and `link`
may be `null`. Notifications of an app the user no longer has access to,
or that is switched off ([§ 3.7](#37-switched-off)), are hidden, not
deleted: they come back with the access. `unread` counts every shown
unread notification; `more` says whether older ones follow; `account` is the
user whose they are and `session` the session they were listed in (`user.id` and
`session.id` of `GET /api/v1/session`).

**`POST /api/v1/notifications/read`** – `{"ids": ["01JDX9…"]}` marks these
(at most 200; unknown ones and those of others are skipped), `{"all": true}`
all as read; answers `{"unread": n}`. Both at once or neither: `422 invalid`.
With `"session"` (optional), that of the list the user saw, only in that
session: once another one has taken its place – a sign-in in another tab,
say – nothing is marked, and the answer is `409 {"error": "session_mismatch"}`.

**`DELETE /api/v1/notifications/<id>`** – removes one; `204`, or
`404 {"error": "not_found"}` for one that is not the user's or not shown.

**`GET /api/v1/notifications/stream`** – Server-Sent Events
(`text/event-stream`): `event: unread` with `data: {"unread": n}` at once and
after every change of the user's notifications, in any browser; a comment
every 30 s keeps it open. It ends with the session (sign-out, revocation,
locking) and in maintenance mode, like the gateway's streams
([§ 3.5](#35-streaming-and-websocket)).

The hub keeps notifications 90 days. The bell holds at most the newest 200 of a
user: an older one leaves it as soon as a newer one comes and is deleted within
a day, or a little later while its email or push still waits.
Users choose per topic under Account › Notifications whether it reaches the
bell, comes by email and by push ([§ 7.1](#71-notifications-for-a-user));
the hub's `security` topic is always on at the bell and by email.

## 7. Internal API

The hub serves the internal API on its own listener (`ROEDY_INTERNAL_LISTEN`,
default `0.0.0.0:8081`), separate from the public one, under `/internal/v1`.
The public listener answers 404 for `/internal/…`. All bodies are JSON
(`Content-Type: application/json`) unless stated otherwise; errors are
`{"error": "<code>"}` with optional further fields.

**Authentication:** except for `pair` and `jwks`, every request carries the
app secret from pairing:

```http
Authorization: Bearer rhs_01JDX4…_k3J9…
```

An unknown or revoked secret gets `401 {"error": "invalid_app_credentials"}`.
The app should then report "connection to the hub lost, pair again" in its
logs and its admin area. A switched-off app ([§ 3.7](#37-switched-off)) keeps
using the internal API with its secret; only new notifications
([§ 7.1](#71-notifications-for-a-user)) are refused then (`503 app_disabled`).

| Method and path | Auth | Purpose |
|---|---|---|
| `POST /internal/v1/pair` | pairing code | Pair the app ([§ 9](#9-pairing)) |
| `GET /internal/v1/jwks` | – | Public signing keys ([§ 4.4](#44-keys-jwks)), `Cache-Control: max-age=300` |
| `PUT /internal/v1/manifest` | secret | Send the current manifest, on every start ([§ 8](#8-manifest)) |
| `GET /internal/v1/events?after=<seq>&limit=<n>` | secret | Read missed events ([§ 10.3](#103-catching-up)) |
| `GET /internal/v1/users?cursor=<c>&limit=<n>` | secret | Users with access to this app, with their time zone and formats |
| `GET /internal/v1/users/<sub>` | secret | One user: with access, without access or deleted |
| `POST /internal/v1/users/<sub>/notifications` | secret | A notification on the user's bell ([§ 7.1](#71-notifications-for-a-user)) |

### `PUT /internal/v1/manifest`

Body: the manifest ([§ 8](#8-manifest)). Response `200`:

```json
{ "app_id": "01JDX4…", "slug": "mail", "issuer": "https://app.example.com",
  "public_url": "https://app.example.com/mail" }
```

If `public_url` differs from the app's `ROEDY_PUBLIC_URL` (the administrator
changed the slug), the app logs an error and SHOULD refuse to start.
Errors: `400 invalid_manifest` with `fields` ([§ 8](#8-manifest)),
`400 unsupported_contract` with `supported`, `401 invalid_app_credentials`,
`503 busy` while too many icons wait for their check; the app SHOULD then try
again after a few seconds.

### `GET /internal/v1/users`

For work without a request from the user (background mails, directories,
reconciling after missed events). Ordered by `sub`, `limit` 1–500 (default
200):

```json
{
  "users": [
    { "sub": "01JDX2Q7…", "email": "alex@example.com",
      "name": "Alex Example", "role": "user", "app_role": "user",
      "locale": "de", "status": "active",
      "prefs": { "time_zone": "Europe/Berlin", "region": "DE", "date_format": "de",
                 "time_format": "24h", "week_start": "monday", "number_format": "1.234,56" } }
  ],
  "next_cursor": null
}
```

`status`: `active` or `locked`. `prefs` are what the app needs to write
texts and mails for the user without a request: the time zone (the last one
the user's browser reported while it follows the device), region and formats
as in [§ 6.1](#61-shared-settings), resolved. Write in `locale` and these.
For the next page the app passes
`next_cursor` as `cursor`; it is `null` on the last page. A `limit` outside
1–500 gets `400 bad_request`. Users without access to the app are not
listed. **Absence from this list never means that a user was deleted** – only
that they have no access (now); an app MUST NOT delete a user's data because
of it.

### `GET /internal/v1/users/<sub>`

The authoritative answer for one user:

| Response | Meaning | The app should |
|---|---|---|
| `200` with the user as in the list | The user has access | update its copy; if `status` is `locked`, act as for `user.locked` |
| `404 {"error": "no_access"}` | The user exists but has no access to this app | keep the data, treat the user like a locked one in this app |
| `410 {"error": "user_deleted", "deleted_at": "…"}` | The user was deleted; the hub keeps this record (only `sub` and the time) permanently | delete the user's data as for `user.deleted` |

An unknown `sub` (never issued by this hub) also gets `404 no_access`.

### 7.1 Notifications for a user

**`POST /internal/v1/users/<sub>/notifications`** sends a notification to the
user – on the bell ([§ 5.5](#55-the-hubs-frame)), by email and by web push,
as the user chose for the topic – for something the user should
notice while they are not looking at the app: an invitation, a share, a
reminder. Only on a topic of the app's manifest ([§ 8](#8-manifest)).

```json
{
  "topic": "invitations",
  "title": { "en": "Invitation: Team meeting", "de": "Einladung: Teamtreffen" },
  "body": { "en": "Alex Example invites you to Thursday, 10:00.",
            "de": "Alex Example lädt Sie zu Donnerstag, 10:00 ein." },
  "link": "/calendar/events/01JDX8…",
  "key": "invite-01JDX8…-01JDX2Q7…"
}
```

| Field | Rules |
|---|---|
| `topic` | Required, an `id` of the manifest's `notifications.topics`. |
| `title` | Required, plain text by language: `en` and `de` required, further languages optional; 1–120 characters each, no control characters. The hub shows the user's language, else English. |
| `body` | Optional, as `title` with up to 500 characters each; line breaks allowed. |
| `link` | Optional, a path below the app's prefix: `/<slug>` or `/<slug>/…` (not `/<slug>//…`), with a query if needed. No `.` or `..` segments (`%2e` counts as `.`), no `\`, fragment, whitespace or control characters, up to 2048 bytes. Opening the notification goes there. |
| `key` | Optional idempotency key, 1–128 printable ASCII characters. The same key for the same user gives the earlier notification again instead of a new one – also when the user has removed it, for at least 7 days. Use it when a retry could send the notification twice. |

Write the texts for the user like any other text for them, with their time
zone and formats (`prefs` of the users endpoint, above); the hub stores them
as given and does not format them.

**Response:** `201 {"id": "01JDX9…", "channels": ["app"]}` for a new
notification; `200` with the same fields for a `key` used before (with the
channels the user has now, possibly none). If no channel is left for the
user – the topic turned off on every channel under Account › Notifications,
or only `push` on without a subscribed browser – nothing is stored:
`200 {"id": null, "channels": []}` – not an error. `channels` names where the
notification goes: `app` (the bell), `email` and `push`.

**Delivery.** The hub stores a notification once, also when the user only
gets the topic by email or push (then it is not on the bell, and its `key`
still answers). With the bell turned off under Account › Notifications
`app` is left out of `channels`. `email` goes out as the user chose there:
each notification as its own email, or a digest every day or every Monday
at 07:00 in the user's time zone (each row linking to the notification's
`link`); `push` goes to every browser the user turned push on in (and is
left out of `channels` when there is none). Quiet hours (on weekends, if
the user chose so, the whole day) and a pause the user set hold both back
until they end; the hub's security notices are never held back. Title and body are those
of the bell, in the user's language; the email's button and a click on the
push open the `link` (without one, the hub's home page). When it is due, the
hub checks again: a notification the user removed from the bell, of a topic
they turned off for the channel or that left the manifest, or of an app they
lost access to or that is switched off, is not delivered. Delivery is best
effort: a mail or push that fails is retried a few times, then dropped.

**Size of a push.** A push message holds just under 4 KB: a body that is too
long for it is cut (with `…`). If the `link` leaves no room even then, a click
on the push opens the hub's home page instead. That takes over a thousand `"`
in the `link`, each of which counts twice in the message; written as `%22`,
every `link` up to 2048 bytes fits.

**Errors:** `400 invalid_notification` with `fields` per broken field (its
path, such as `title.de`, and `{"code": "<code>"}`; the codes `required`,
`invalid`, `too_long` and `unknown_topic`); `404 no_access` for users
without access to the app (also unknown ones); `403 user_locked` for locked
users; `503 app_disabled` while an administrator has switched the app off
([§ 3.7](#37-switched-off)); `429 rate_limited` with `Retry-After` beyond 60
notifications a minute per user or 1200 a minute in total.

### 7.2 Search across apps

The hub's home page searches every app that names `search` in its manifest
([§ 8](#8-manifest)), and of an app with entries every entry that names it.
For a user's search the hub asks the app at its internal address, with the
user's identity as on a forwarded request ([§ 4](#4-identity)):

```http
GET /<slug>/_roedy/v1/search?q=quarterly&limit=3
X-Roedy-Identity: eyJ…
Accept: application/json
```

`q` is the search as the user typed it (trimmed, 1–200 characters), `limit`
the most hits the hub shows (1–20). For an entry the hub adds `entry=<id>`
(`?q=quarterly&limit=3&entry=calendar`), once per entry that names `search`;
the app then answers with that entry's hits and their `total`, which the
home page shows as the entry's group. The app searches what this user may see,
in the order it finds best, and answers within **3 s** with `200`:

```json
{
  "results": [
    { "title": "Quarterly figures", "detail": "Sam Rivera · 10:42",
      "path": "/message/42", "icon": "mail" },
    { "title": "Sam Rivera", "detail": "sam@example.com",
      "path": "/contacts/7", "initials": "SR" }
  ],
  "total": 7
}
```

| Field | Rules |
|---|---|
| `results` | Up to `limit` hits; more are cut off. |
| `title` | 1–200 characters, in the user's language where it is the app's own text. |
| `detail` | Optional, up to 200 characters: sender, date, address …; empty is the same as missing. |
| `path` | Where the hit opens, relative to the app's prefix like the manifest's `home` – also for an entry, e.g. `/calendar/event/7`. One leading `/`, no `.` or `..` segments (`%2e` counts as `.`), no `\`, whitespace or control characters, up to 1024 bytes; query and fragment allowed. |
| `icon` | Optional symbol: `mail`, `event`, `contact`, `document`, `folder`, `task`, `note`, `chat`, `link` or `file`. |
| `initials` | Optional, 1–2 letters or digits shown in place of the symbol, e.g. for a person. |
| `total` | How many hits the app has in all for this search, at least the number of `results`; the hub shows the rest as "n more in the app". |

A hit that breaks a rule is left out; an unknown `icon` or invalid `initials`
are ignored. Any other status, no answer within 3 s, or a body that is not an
object with a `results` list makes the hub leave the app's group out and name
the app as not answering. Without a valid identity the app answers `401`.
Requests from outside never reach this path ([§ 3.1](#31-path-prefix)).

### 7.3 Licences of what an app ships

An app carries code, fonts and icons that others wrote, whose licences want
their texts passed on with it. The hub shows them to its administrators on the
app's page (Administration › Apps › the app) if the app names `licenses` in its
manifest ([§ 8](#8-manifest)). Once an administrator opens the list, the hub
asks the app for it at its internal address, also while the app is switched off
([§ 3.7](#37-switched-off)):

```http
GET /<slug>/_roedy/v1/licenses
Accept: application/json
```

The request carries **no identity**: the list is the same for everyone and
nothing in it is secret. The app answers within **10 s** with `200` and the
list as JSON, at most 4 MiB, usually a file that its build has written:

```json
{
  "version": 1,
  "packages": [
    { "name": "axum", "version": "0.8.9", "license": "MIT",
      "url": "https://github.com/tokio-rs/axum", "origin": "server", "texts": [0] },
    { "name": "musl", "version": "", "license": "MIT",
      "url": "https://musl.libc.org", "origin": "server", "texts": [1] },
    { "name": "svelte", "version": "5.61.1", "license": "MIT",
      "url": "https://svelte.dev", "origin": "web", "texts": [2] }
  ],
  "texts": ["Copyright (c) 2019–2025 axum Contributors …", "…", "…"]
}
```

| Field | Rules |
|---|---|
| `version` | Integer, the version of this format: `1`. |
| `packages` | What others wrote and the app ships, in the order the hub shows it: sort by name. |
| `packages[].name` | Name of the package, or of any other part, such as the C library of a statically linked binary. |
| `packages[].version` | Its version as a string; empty where the app does not know it. |
| `packages[].license` | Its licence as a string, as an SPDX expression where there is one: `MIT OR Apache-2.0`. |
| `packages[].url` | Optional: its project page. The hub links only `http` and `https` addresses. |
| `packages[].origin` | `web` for what reaches the browser, `server` for everything else in the app's image. |
| `packages[].texts` | Its licence texts, with the copyright lines, as positions in `texts` (from 0). |
| `texts` | Every licence text once, as plain text: many packages share one. |
| `incomplete` | Optional: `true` in a build that could not list the packages of the server, such as one on a developer's machine; the hub then says so. |

`name`, `version` and `origin` together name a package: one that occurs a
second time is left out, and so is one that breaks a rule, or a position without
a text. Unknown fields are ignored. If the app answers with another status, not
within 10 s or with more than 4 MiB, the hub says that the app is not answering;
if the body is no such list, that loading it failed.

In a build with Vite the plugin `licenses()` of `@roedy/ui/vite` writes this
file (see the README of `@roedy/ui`).

Requests from outside never reach this path ([§ 3.1](#31-path-prefix)). An app
that wants to show the list itself serves it at an address of its own as well.

## 8. Manifest

The app describes itself with a manifest. It sends it when pairing and on every
start (`PUT /internal/v1/manifest`), so that name, version and roles in the
hub stay current.

```json
{
  "contract": 1,
  "id": "roedy.mail",
  "version": "0.6.0",
  "name": { "en": "Mail", "de": "Mail" },
  "description": { "en": "Email for the team", "de": "E-Mail für das Team" },
  "icon": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\">…</svg>",
  "home": "/",
  "roles": [
    { "id": "user", "name": { "en": "User", "de": "Benutzer" },
      "description": { "en": "Reads and sends email", "de": "Liest und sendet E-Mails" },
      "default": true },
    { "id": "admin", "name": { "en": "Administrator", "de": "Administrator" },
      "description": { "en": "Also manages mail servers", "de": "Verwaltet auch die Mailserver" },
      "admin": true }
  ],
  "notifications": {
    "topics": [
      { "id": "invitations", "name": { "en": "Invitations", "de": "Einladungen" },
        "description": { "en": "When someone invites you", "de": "Wenn Sie jemand einlädt" },
        "channels": ["app", "email"] }
    ]
  },
  "updates": { "github": "roedylabs/mail" },
  "source": { "url": "https://github.com/roedylabs/mail", "license": "AGPL-3.0" },
  "licenses": {},
  "search": {}
}
```

An app that offers several entries ([§ 1](#1-terms)) lists them in
`entries`; the home page, the app switcher and the search show them in the
app's place. The rest of the manifest stays the app's: one set of roles and
topics, one version, and its own name, description and icon for the hub's
administration, the notification bell and updates:

```json
{
  "contract": 1,
  "id": "roedy.webmail",
  "version": "0.1.0",
  "name": { "en": "Webmail", "de": "Webmail" },
  "description": { "en": "Mail, calendar and contacts", "de": "E-Mail, Kalender und Kontakte" },
  "icon": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\">…</svg>",
  "entries": [
    { "id": "mail", "name": { "en": "Mail", "de": "Mail" },
      "description": { "en": "Email for the team", "de": "E-Mail für das Team" },
      "icon": "<svg …>…</svg>", "home": "/mail", "search": {} },
    { "id": "calendar", "name": { "en": "Calendar", "de": "Kalender" },
      "description": { "en": "Appointments and events", "de": "Termine und Ereignisse" },
      "icon": "<svg …>…</svg>", "home": "/calendar", "search": {} },
    { "id": "contacts", "name": { "en": "Contacts", "de": "Kontakte" },
      "description": { "en": "People and addresses", "de": "Personen und Adressen" },
      "icon": "<svg …>…</svg>", "home": "/contacts", "search": {} }
  ],
  "roles": [ … ]
}
```

| Field | Rules |
|---|---|
| `contract` | Integer, the contract version the app implements: `1`. The hub rejects versions it does not support (`400 unsupported_contract`). |
| `id` | Identifies the kind of app, `^[a-z][a-z0-9.-]{1,63}$`, e.g. `roedy.mail`. Several installations of the same app share it. |
| `version` | SemVer 2.0 of the app. |
| `name`, `description` | Objects by language; `en` and `de` required, further languages optional. `name` 1–40 characters, `description` up to 200. |
| `icon` | SVG document as a string, up to 64 KiB, square `viewBox`. The hub sanitizes it (no scripts, no event handlers, no external references, no `foreignObject`) and only ever shows it as an image. An SVG it cannot sanitize is rejected. |
| `home` | Start path relative to the prefix, default `/`. One leading `/` and none at the end, except for `/` itself: `/inbox`, not `/inbox/`; a query may follow (`/inbox?view=unread`). No `.` or `..` segments (`%2e` counts as `.`), no `\`, fragment, whitespace or control characters, up to 256 bytes. The tile links to `/<slug><home>`; with `entries`, each entry's tile to its own `home`, and the hub's administration still links to this one. |
| `roles` | 1–16 roles. `id` `^[a-z][a-z0-9_-]{0,31}$`, unique; `name` and `description` as above. Exactly one role has `"default": true`; at most one has `"admin": true` (the role that gives full control of the app). |
| `notifications` | Optional object: what the app notifies its users about ([§ 7.1](#71-notifications-for-a-user)). `topics`: up to 32 topics, each with `id` (as a role's, unique), `name` (as a role's), an optional `description` (up to 200 characters, `en` and `de`) and `channels`, the channels a user gets the topic on until they choose others: any of `app` (the bell), `email` and `push`, default `["app"]`; an empty list means off until the user turns it on; how `email` and `push` are delivered: [§ 7.1](#71-notifications-for-a-user). Users see the topics under Account › Notifications and choose per topic; a topic that leaves the manifest no longer gets notifications, the ones sent stay until they expire. |
| `updates` | Optional object: where the hub learns the app's newest version for Administration › Updates (docs/ops.md › Update check). Exactly one of: `github`, a public GitHub repository as `owner/name` (the owner 1–39 letters, digits and inner hyphens; the name 1–100 letters, digits, `.`, `_`, `-`) – the hub takes the highest SemVer tag (`v1.2.3` or `1.2.3`) that is neither a draft nor a pre-release among the newest releases GitHub lists – the newest 20, or up to 60 while those hold no stable release – and links that release's page; publish releases in version order so that the newest stable one is among them; or `url`, an `https` address up to 512 bytes with a host (a DNS name whose last label is not a number, an IPv4 address in dotted-decimal form or `[IPv6]`) and optionally a port 1–65535, without credentials or fragment, of a **release feed**: a JSON object `{"version": "1.2.0", "notes": "https://…"}` with the newest version as SemVer 2.0 (no `v`) and optionally an `https` link to its release notes; unknown fields are ignored. The hub fetches a feed only at public addresses, without following redirects, at most 64 KiB within 10 seconds, sending no cookies, credentials or anything about the instance; serve it as a static file. Without the field the hub shows only the installed `version`. |
| `source` | Optional object: where the app's source code is, and under which licence. The hub shows both to its administrators, on the app's page in Administration › Apps, and to everyone who uses the app, under Account › General. `url` is an `https` address by the rules of `updates.url`, which the hub links but never requests itself; `license` is the app's own licence, 1–100 characters without control characters, best an SPDX expression such as `AGPL-3.0`. Both are required. Unknown fields in it are ignored; `null` counts as absent. |
| `licenses` | Optional object: the app answers `GET /<slug>/_roedy/v1/licenses` with the licences of what it ships ([§ 7.3](#73-licences-of-what-an-app-ships)), which the hub shows to its administrators only, on the app's page; independent of `source`. With `entries` too it is the app's: one list for all of them. Unknown fields in it are ignored; `null` counts as absent. |
| `search` | Optional object: the app answers the search across apps of the hub's home page ([§ 7.2](#72-search-across-apps)). Unknown fields in it are ignored; `null` counts as absent. Not together with `entries`: there each entry names its own. |
| `entries` | Optional list of 1–8 entries ([§ 1](#1-terms)); `null` counts as absent. Each: `id` `^[a-z][a-z0-9-]{0,31}$`, unique, stable (the hub names it in addresses); `name` and `description` as the manifest's; `icon` by the rules of the manifest's `icon`; `home`, its start path relative to the app's prefix by the rules of the manifest's `home`, e.g. `/mail`, required and unique; optional `search` as the manifest's, for this entry's hits ([§ 7.2](#72-search-across-apps)). Without `entries` the app is shown as one entry made of its `name`, `description`, `icon`, `home` and `search`. |

Unknown fields are ignored; names starting with `x-` are reserved for
experiments.

**Errors.** A `contract` version the hub does not implement gets
`400 unsupported_contract` with `supported` (the versions it does), whatever
else the manifest holds. Any other manifest that breaks these rules gets
`400 invalid_manifest` with `fields`: per broken field its path (`id`,
`name.de`, `roles.1.id`, `icon`, …) and `{"code": "<code>"}`, for example
`{"error": "invalid_manifest", "fields": {"roles": {"code": "default_role"}}}`.
The codes: `required`, `invalid`, `too_long`, `too_many` (more than 16
roles), `duplicate` (a role `id` twice), `default_role` (not exactly one
default role), `admin_role` (more than one admin role); for `icon` also
`too_large` (over 64 KiB, or too complex to draw), `not_square` (no square
`viewBox`), `svg_text` (text elements: the hub draws icons without fonts)
and `unreadable` (not an SVG the hub can sanitize, or nothing left to draw
after sanitizing, such as only external images); `search` `invalid` when it is not an object;
`notifications` and `notifications.topics` `invalid` when they are not an
object or a list, `notifications.topics` `too_many` beyond 32,
`notifications.topics.<n>.id` `duplicate` for an `id` twice and
`notifications.topics.<n>.channels` `invalid` for an unknown channel or
`duplicate` for one twice; `updates` gets `invalid` when it is no object
(`null` counts as absent) or names neither or both, `updates.github` and
`updates.url` when they break their rules; `source` and `licenses` `invalid`
when they are no object, `source.url` and `source.license` `required`,
`invalid` or `too_long`; `search` `invalid` as well when
it stands beside `entries`; `entries` `invalid` when it is no list,
`required` when it is empty, `too_many` beyond 8, `entries.<n>` `invalid`
when an entry is no object, `entries.<n>.id` `duplicate` and
`entries.<n>.home` `duplicate` for an `id` or `home` twice, and per entry
the codes of the fields above (`entries.<n>.name.de` `required`,
`entries.<n>.home` `invalid` for `/mail/`, `entries.<n>.icon` `not_square`,
…). The hub stores the icons as it sanitized them. The body of
`PUT /internal/v1/manifest` and `POST /internal/v1/pair` may be up to 1 MiB,
enough for nine icons of 64 KiB.

**Changed roles:** when a manifest no longer contains a role, users who had it
fall back to the default role (with an entry in the hub's audit log and a
`access.changed` event).

## 9. Pairing

Pairing connects an app installation to the hub once and gives it its
credentials.

```
Administrator          Hub                                  App
     │ Admin › Apps › Add │                                   │
     │ (slug, internal    │                                   │
     │  address) ────────►│ app "waiting for pairing",        │
     │◄── pairing code ───│ code valid 15 min                 │
     │                                                        │
     │ gives the code to the app (environment or the app's setup)
     │ ──────────────────────────────────────────────────────►│
     │                    │◄── POST /internal/v1/pair ─────────│
     │                    │    code, public_url, manifest      │
     │                    │── app_id, app_secret, issuer, ────►│
     │                    │   JWKS                             │ stores them
     │                    │── GET /<slug>/readyz (health) ────►│
     │◄── "Connected" ────│                                    │
```

### Pairing code

- Shown once to the administrator, valid for **15 minutes** and for a single
  successful use. Generating a new code invalidates the previous one.
- Format: 16 characters of Crockford Base32 (80 random bits) in four groups of
  four with hyphens, for example `7K2M-Q9XA-4HT1-VB8N`. This is the only form:
  the hub shows, copies and returns the code like this and stores only the
  SHA-256 of it.
- People type it in other ways. The hub reads `code` leniently: hyphens (`-`)
  and white space (all of Unicode's, so no-break spaces and line breaks too)
  count for nothing, wherever they are or are missing; upper and lower case are
  the same; `I` and `L` are `1`, and `O` is `0`. Anything else, including `U`,
  another kind of dash or another length, is `401 invalid_code`.
- An app MAY therefore send the code the way it was entered. An app that checks
  or reformats it first MUST accept everything the hub accepts.

### `POST /internal/v1/pair`

```json
{
  "code": "7K2M-Q9XA-4HT1-VB8N",
  "public_url": "https://app.example.com/mail",
  "manifest": { "contract": 1, "id": "roedy.mail", … }
}
```

The hub checks, in this order: rate limit (10 attempts per 15 minutes per
source address, 30 in total), the code (unknown, used and expired codes give
the same error), the manifest, and that `public_url` equals
`<hub public URL>/<slug>`.

Every attempt counts towards the rate limit, successful or not; an attempt
refused by the limit per source address does not count towards the total.
Only a pairing that succeeds
uses up the code: after `invalid_manifest`, `unsupported_contract` or
`public_url_mismatch` the app can correct what is wrong and try again with
the same code while it is valid. `public_url` is compared exactly, without
a trailing slash.

Response `200`:

```json
{
  "app_id": "01JDX4…",
  "slug": "mail",
  "app_secret": "rhs_01JDX4…_k3J9…",
  "issuer": "https://app.example.com",
  "public_url": "https://app.example.com/mail",
  "jwks": { "keys": [ … ] },
  "contract": 1
}
```

The app MUST store `app_secret` like a password (encrypted at rest with its
instance key); the hub keeps only a hash and cannot show it again. It stores
`app_id`, `issuer`, its slug and the JWKS.

| Error | Meaning |
|---|---|
| `401 invalid_code` | Code unknown, used or expired |
| `409 public_url_mismatch` | `public_url` is wrong; the response names `expected` |
| `400 invalid_manifest` | Manifest breaks the rules; `fields` names them |
| `400 unsupported_contract` | Contract version not supported; `supported` lists the versions |
| `429 rate_limited` | Too many attempts; `retry_after` in seconds |
| `503 busy` | Too many icons wait for their check; try again with the same code after a few seconds |

### Before and after pairing

- **Health:** right after pairing and then about every 30 seconds the hub
  sends `GET /<slug>/readyz` to the app's internal address. A `2xx` answer
  within 10 seconds counts as online
  ([§ 6](#6-browser-api-of-the-hub) `status`), anything else as offline. Not
  while the app is switched off ([§ 3.7](#37-switched-off)); switching it on
  checks it at once.
- While an app waits for pairing, the hub forwards requests to it only for
  signed-in hub administrators (so that an administrator can complete the
  app's own setup through the hub, for example to enter the pairing code),
  without an identity header – the app does not know the hub's keys yet – and
  answers `503 app_not_ready` to everyone else (`503 app_disabled` to everyone
  while it is switched off).
- **Pairing again** (Admin › Apps › New pairing code) replaces `app_secret`
  once the app has used the new code; the old secret stops working at that
  moment. That is the way to recover an app that lost its data or its secret.
- **Removing an app** in the hub revokes its secret, deletes its access
  entries and stops forwarding. The app gets `401 invalid_app_credentials`
  from then on.

## 10. Events

The hub tells apps about changes to users and sessions, so that they can
clean up their own data.

### 10.1 Delivery

```http
POST /<slug>/_roedy/v1/events      (to the app's internal address)
Content-Type: application/jwt

eyJhbGciOiJFZERTQSIsInR5cCI6InJvZWR5LWV2ZW50K2p3dCIsImtpZCI6IjAxSkRYMy4uLiJ9.eyJ…
```

The body is one event as a JWT signed like the identity, with `typ` =
`roedy-event+jwt`:

| Claim | Meaning |
|---|---|
| `iss`, `aud` | As in [§ 4.2](#42-format) |
| `jti` | Event ID (ULID) |
| `seq` | Position in this app's event stream: an integer that grows by one per event for this app |
| `type` | Event type ([§ 10.2](#102-event-types)) |
| `data` | Object, depends on `type` |
| `iat`, `exp` | Signed at, expires; `exp − iat` ≤ 300. A retry is signed anew. |

The app verifies it as in [§ 4.3](#43-verification) with `typ` =
`roedy-event+jwt` and a lifetime of up to 300 s, processes it and answers
**`204`**. Any other answer, or none within 10 s, counts as a failure.

- **Order and retries:** the hub delivers an app's events one at a time in
  `seq` order; the next one only after the previous one was acknowledged.
  After a failure it retries after 10 s, 30 s, 1 min, 5 min, 15 min and then
  every hour, for up to 7 days. After that it waits until the app shows that
  it is back – it sends its manifest, catches up ([§ 10.3](#103-catching-up)),
  pairs again or answers its health check – and then tries the same event
  again at once.
- **Switched off:** while an administrator has switched the app off
  ([§ 3.7](#37-switched-off)), the hub writes its events as usual (`seq`
  goes on) but delivers none. Switching it on delivers them in order at
  once, starting with the first one not acknowledged, without waiting for a
  backoff that ran before. The app may read them earlier with a catch-up.
- **Gaps:** an event the hub could not deliver within the retention of 30
  days is deleted, and the stream continues after it. A `seq` more than one
  above the highest processed therefore means that the app missed events: it
  catches up ([§ 10.3](#103-catching-up)) before it processes the delivery,
  or answers `503` until it can.
- **Restore:** when an administrator restores a backup of the hub's data,
  each paired app's stream jumps past the highest `seq` given out, leaving
  one number empty, and continues with `hub.restored`. The gap makes the app
  catch up; the hub answers `410 events_expired`, and the app reconciles with
  the restored state ([§ 10.3](#103-catching-up)). Events the app processed
  before are never numbered again (also for an app removed since and back
  with the backup), so its position is never ahead of the hub's. After
  `hub.restored` follows a `session.revoked` (`reason` `revoked`) for every
  session the restore ended whose user still exists, and again every
  `session.revoked` the app had not acknowledged: reconciliation lists no
  sessions, and the rule for [requests racing with
  events](#102-event-types) then holds for those sessions as well.
- **At least once:** an event can arrive more than once. The app stores the
  highest `seq` it has processed and acknowledges anything at or below it
  without acting again.
- **Unknown types** are acknowledged with `204` and otherwise ignored.
- Requests from outside to `/<slug>/_roedy/…` never reach the app
  ([§ 3.1](#31-path-prefix)); the signature check still applies.

### 10.2 Event types

All user events go to every paired app, whether or not the user has access to
it: the app may hold data from earlier access.

| `type` | `data` | The app should |
|---|---|---|
| `user.updated` | `{"sub", "email", "name", "role", "locale", "prefs"}` – the new values, `prefs` as in [§ 7](#7-internal-api) | update its copy of the user |
| `user.locked` | `{"sub"}` | end everything that runs for the user without a request: open streams, push subscriptions, scheduled sending. Keep the data. |
| `user.unlocked` | `{"sub"}` | record the user as no longer locked, so that writes for them are allowed again (also when replaying: if the user was unlocked after a replayed `user.locked`, the replay contains that `user.unlocked` as well) |
| `user.deleted` | `{"sub"}` | delete the user's data (or anonymize it, as the app documents) |
| `session.revoked` | `{"sub", "sid", "reason"}`; `reason`: `logout`, `revoked`, `expired`, `password_changed`, `locked` | end server-side state bound to this session (push subscriptions, streams) |
| `access.changed` | `{"sub", "access": true\|false, "app_role": "<id>"\|null}` – for this app only | apply the new role; on `false` treat the user like a locked one in this app, on `true` lift that again |
| `hub.restored` | `{}` | nothing beyond the gap before it: the hub's data was reset to a backup ([§ 10.1](#101-delivery) › Restore), and the catch-up the gap causes reconciles |

- Events start with pairing: the first ones are `access.changed` for the
  access granted then ([§ 11](#11-access-and-roles)). A pending app gets none.
- A new user reaches the apps they get access to as `access.changed` with
  `access: true`; there is no separate event for a new user. Their details
  come with the identity or from `GET /internal/v1/users/<sub>`.
- An administrator can grant, change and remove a user's access at any
  time; each change gives `access.changed` to that app alone – removal with
  `"access": false, "app_role": null`.
- `user.updated` follows a change of any of its fields, `locale` included
  (the user's language, or while the setting follows the browser the language
  of the one that counts, see [`GET /api/v1/session`](#get-apiv1session)), and
  of `prefs` (time zone, region, formats).
  Settings the backend does not get (appearance, behaviour) give none.
- `session.revoked` with `reason` `expired` follows when the hub cleans up
  expired sessions, up to an hour after the expiry; `revoked` also covers the
  least recently used session of a user who signs in with 20 sessions open.
- After `user.deleted` nothing more follows for the `sub`: the end of the
  user's sessions and access is part of it.

**Requests racing with events.** A request can check its identity before a
`session.revoked`, `user.locked` or `user.deleted` event is processed and try
to write afterwards. So that it cannot recreate what the event ended, the rule
below applies to **state that these events end**: push subscriptions,
scheduled work such as delayed sending, and anything else that acts for the
user without a request. Ordinary data the user saves (a draft, a setting) is
not affected; a locked or deleted user's sessions end, so no request of
theirs arrives afterwards.

- The app keeps the `sid`s of ended sessions (at least as long as the hub
  keeps events, 30 days) and whether each user is locked or deleted.
- It creates such state only in a transaction that checks that the `sid` has
  not ended, the user is neither locked nor deleted, and the request's
  identity has not expired yet (`exp` with the leeway of § 4.3). Every such
  write therefore happens within about a minute of a check by the hub, long
  before an ended `sid` is forgotten or leaves the event retention.
- Processing an event records the change and removes the state in one
  transaction.
- The two kinds of transaction MUST be serialized against each other: the
  check and the write of a request must not interleave with the processing of
  an event for the same `sid` or user. Serializable isolation, a write
  transaction that holds the database's write lock from its first read (SQLite
  `BEGIN IMMEDIATE`), or a lock per `sid` and user taken by both sides is
  enough; a plain read-then-write in a weaker isolation level is not.
- **Long-lived connections:** a stream or WebSocket keeps the identity of its
  opening request, which expires after at most 60 s. To create such state
  later, the client sends an ordinary HTTP request, which the hub gives a
  fresh identity. If the app receives the wish over the connection after the
  identity has expired, it does not create the state silently or drop it: it
  answers with an explicit error, such as a message with
  `"error": "identity_expired"`, and the client repeats it as an HTTP
  request.

### 10.3 Catching up

The hub keeps events for 30 days. On every start, after `PUT manifest`, the
app SHOULD read what it missed:

```http
GET /internal/v1/events?after=<highest seq processed>&limit=100
Authorization: Bearer rhs_…
```

```json
{ "events": ["<event JWT>", "…"], "more": false }
```

Each entry is an event JWT as in a delivery, oldest first, **signed anew when
it is read**: `jti`, `seq`, `type` and `data` are those of the original event,
`iat` is the time of the request and `exp − iat` ≤ 300. The app verifies it
exactly like a delivery. `after` is 0 or more (default 0), `limit` 1–100
(default 100), anything else gets `400 bad_request`; `more` is `true` when
further events follow. An `after` at or past the newest event gives an empty
list. Reading counts as acknowledging every event up to `after`: deliveries
continue after it, and one that failed is tried again at once.

If `after` lies before the retention, the hub answers
`410 {"error": "events_expired", "resume_after": <n>}`: `resume_after + 1` is
the oldest event the hub still keeps. The app has missed the events before it,
which it cannot get back, and **reconciles**, in this order:

1. It stops processing events: until step 5 it answers every delivery with
   `503`, so that the hub retries later and no event overtakes the
   reconciliation (deliveries are strictly ordered, § 10.1).
2. It ends **all** state bound to hub sessions, for every user – push
   subscriptions, open streams, anything else keyed by `sid` – because it
   cannot know which `session.revoked` events it missed. Users set it up
   again on their next visit with a valid identity.
3. It asks `GET /internal/v1/users/<sub>` for every user it holds data for
   and acts on the answer as described there.
4. It stores `resume_after` as the highest `seq` processed.
5. It processes deliveries again; the hub sends every event it still keeps,
   from `resume_after + 1` on. Events that the lookups in step 3 already
   reflect are applied once more, which is harmless: they come in order and
   end with the current state, and deletion is final (below).

Requests from browsers need no pause during reconciliation: their identity is
at most 60 s old, so its session was still valid long after every event the
app missed. If that session has been revoked since, the `session.revoked`
event lies within the retention and step 5 delivers it; together with the
rule for [requests racing with events](#102-event-types), nothing the request
sets up survives it.

**Deletion is final.** Once an app has deleted a user's data – after
`user.deleted` or a `410 user_deleted` – it keeps the `sub` as deleted and
never recreates data for it, whatever it receives later: an identity header
or a lookup answer for that `sub` that arrives afterwards can only be stale,
because the hub never issues a deleted `sub` again.

## 11. Access and roles

- **Hub roles:** `admin` (manages the hub, its users and apps) and `user`.
- **Per app and user:** access yes/no and, with access, one `app_role` from
  the app's manifest.
- **Default per app:** "everyone" – every new user gets access with the
  default role – or "selected only" – new users get no access until an
  administrator grants it. The invitation form shows the defaults and lets the
  administrator change them per invitation. The setting affects new users
  only: changing it leaves every existing access as it is, in both
  directions. An invitation keeps the access chosen for it; for apps it does
  not name, the default at the time it is accepted applies. A role the
  manifest no longer has when the invitation is accepted becomes the default
  role.
- Access is given in paired apps only: an app that waits for pairing has no
  roles yet.
- **After pairing,** every hub administrator gets access with the manifest's
  `admin` role (or the default role, if there is none); with "everyone", all
  other users get the default role.
- A signed-in user without access gets **403** from the hub for every path
  under `/<slug>/` ([§ 12](#12-errors)), even for paths the app treats as
  public.
- Groups are not part of version 1.

## 12. Errors

Errors the hub generates for paths under `/<slug>/` instead of the app. For
page loads (`Sec-Fetch-Mode: navigate`, or `Accept` with `text/html` and no
`Sec-Fetch-Mode`) the hub shows an error page; otherwise it answers JSON
`{"error": "<code>"}` with `Cache-Control: no-store`.

| Status | `error` | When |
|---|---|---|
| 403 | `no_app_access` | Signed in, but no access to this app |
| 403 | `origin_mismatch` | WebSocket upgrade from another origin |
| 404 | `not_found` | No app with this slug; `/<slug>/_roedy/…` from outside |
| 409 | `account_mismatch` | `X-Roedy-Account` names another account than the one signed in ([§ 4.6](#46-the-account-of-a-page)), whether that one may use the app or not; always JSON |
| 431 | `headers_too_large` | Request headers beyond 64 KiB ([§ 3.4](#34-limits-and-timeouts)); always JSON |
| 502 | `app_unreachable` | The app does not accept the connection |
| 503 | `app_not_ready` | The app waits for pairing, and the user is not a hub administrator |
| 503 | `app_disabled` | An administrator switched the app off ([§ 3.7](#37-switched-off)), for every user |
| 503 | `maintenance` | Maintenance mode is on ([§ 3.8](#38-maintenance-mode)), for everyone but the hub's administrators; with `Retry-After` |
| 504 | `app_timeout` | No response headers within 300 s after the request body ([§ 3.4](#34-limits-and-timeouts)) |

Errors of the app itself (its 401, 403, 404, 5xx) reach the browser unchanged.

## 13. Obligations of an app (checklist)

An app in hub mode MUST:

- [ ] use `ROEDY_PUBLIC_URL` = `<hub public URL>/<slug>` and serve everything below `/<slug>/`;
- [ ] be reachable only by the hub (private network);
- [ ] set `ROEDY_TRUST_PROXY` to the hub's value plus one;
- [ ] verify `X-Roedy-Identity` on every request as in [§ 4.3](#43-verification) and treat a failure as "not signed in";
- [ ] identify users by `sub` and grant permissions by `app_role` alone;
- [ ] accept no sign-in of its own and hide identity features, linking to the hub instead;
- [ ] answer 401 to unauthenticated requests for non-public resources and send the browser to `/login?next=…`;
- [ ] name the account a page shows in the requests of its scripts, and load the page anew when the hub refuses one for that ([§ 4.6](#46-the-account-of-a-page));
- [ ] sign out via the frame's account menu or `POST /api/v1/auth/logout` ([§ 5.3](#53-signing-out)) and cope with cleared client storage;
- [ ] keep all client-side storage, service worker and manifest in its namespace, and leave the hub's service worker at `/` alone ([§ 3.6](#36-namespaces-in-the-browser));
- [ ] check `Origin` on WebSocket upgrades;
- [ ] show a link to the hub's home page `/hub/start`;
- [ ] serve `GET /<slug>/healthz` and `GET /<slug>/readyz` without sign-in (`200` when healthy or ready);
- [ ] pair with a code, store `app_secret` encrypted, and send its manifest on every start;
- [ ] accept events at `POST /<slug>/_roedy/v1/events`, idempotently, answering `204`.

It SHOULD:

- [ ] use the app switcher, the notification bell, the account menu and the notice bar of the hub's frame ([§ 5.5](#55-the-hubs-frame));
- [ ] tell users about what concerns them through the hub's notifications
  ([§ 7.1](#71-notifications-for-a-user)) on topics declared in its manifest,
  with a `key` where a retry could send one twice, rather than with a bell
  of its own;
- [ ] apply the shared settings ([§ 6.1](#61-shared-settings)), also when they
  change while it is open, and offer no settings of its own for them; write
  texts for a user in their time zone and formats (`prefs` of
  [§ 7](#7-internal-api));
- [ ] name `search` in its manifest (with `entries`, in each entry that has
  content of its own) and answer `GET /<slug>/_roedy/v1/search`
  ([§ 7.2](#72-search-across-apps)) if it has content users look for;
- [ ] name its `source` code in its manifest, and `licenses` with an answer to
  `GET /<slug>/_roedy/v1/licenses`
  ([§ 7.3](#73-licences-of-what-an-app-ships)), so that the licence texts of
  others go along with it;
- [ ] catch up on events at start;
- [ ] send keep-alives at least every 30 s on long-lived streams;
- [ ] log `X-Roedy-Request-Id`;
- [ ] send a CSP with `frame-ancestors 'self'` or stricter.

## 14. Versioning and extensions

- This is **version 1**. The manifest names it in `contract`, the internal API
  in its path (`/internal/v1`), the JWTs in `typ`.
- **Before the first release** the contract changes freely within version 1
  (see the status at the top); the following rules start with the first
  release.
- **Compatible additions** within version 1: new claims, new event types, new
  optional manifest fields, new internal endpoints, new fields in responses.
  Apps ignore what they do not know.
- **Incompatible changes** get version 2 (`/internal/v2`, `"contract": 2`);
  the hub then supports both versions for at least one minor release.
- **Planned platform services:** the hub is becoming the shared platform for
  all Roedy apps: what several apps need is built
  in the hub, and an app should not build its own. Part of this document are
  the shared settings and the directory ([§ 6.1](#61-shared-settings),
  [`GET /api/v1/directory`](#get-apiv1directory)), the app switcher, the
  account menu and the notice bar ([§ 5.5](#55-the-hubs-frame)), switching an
  app off ([§ 3.7](#37-switched-off)) and maintenance mode
  ([§ 3.8](#38-maintenance-mode)), notifications with topics from the
  manifest and the notification bell ([§ 6.2](#62-notifications),
  [§ 7.1](#71-notifications-for-a-user)). Planned as compatible additions:
  notifications by email (a digest, quiet hours) and web push as further
  channels of the same topics. Until each is in this document, nothing here
  depends on it.

## 15. Examples

The example app in this repository (`crates/example-app`) implements the whole
contract and is what the hub's end-to-end tests run against. With
`ROEDY_EXAMPLE_ENTRIES=on` it pairs as an app with two entries, Notes and
Calendar, each answering the search for its own hits.

**Test vectors** are in [`app-contract/vectors.json`](app-contract/vectors.json):
the JWKS (the public key of RFC 8037, appendix A.1, as in § 4.4), the
published test keys (never use them for anything else), and cases with a
token, the `typ` to verify it as, `now` and the result – the claims of a valid
token, or for an invalid one an `error` naming the first check that fails in
the order of [§ 4.3](#43-verification): `malformed`, `alg`, `typ`,
`unknown_kid`, `signature`, `claims` (not the expected shape, e.g. `aud` as an
array), `iss`, `aud`, `expired`, `iat`, `lifetime`. An app only has to reject
an invalid token; the code helps to find out why it did not. The hub's own
implementation (`crates/contract`) makes and checks the file.

Decoded identity:

```json
{
  "header": { "alg": "EdDSA", "typ": "roedy-id+jwt", "kid": "01JDX3M8Q4V6S2T0R9P7N5K3H1" },
  "claims": {
    "iss": "https://app.example.com",
    "aud": "mail",
    "sub": "01JDX2Q7B5W3Y1Z9X7V5T3R1P0",
    "email": "alex@example.com",
    "name": "Alex Example",
    "role": "user",
    "app_role": "user",
    "locale": "de",
    "sid": "01JDX3A1C3E5G7J9K1M3N5P7Q9",
    "auth_time": 1795600000,
    "iat": 1795600123,
    "exp": 1795600183
  }
}
```

Decoded event:

```json
{
  "header": { "alg": "EdDSA", "typ": "roedy-event+jwt", "kid": "01JDX3M8Q4V6S2T0R9P7N5K3H1" },
  "claims": {
    "iss": "https://app.example.com",
    "aud": "mail",
    "jti": "01JDX5R2T4V6X8Z0B2D4F6H8J0",
    "seq": 42,
    "type": "session.revoked",
    "data": { "sub": "01JDX2Q7B5W3Y1Z9X7V5T3R1P0", "sid": "01JDX3A1C3E5G7J9K1M3N5P7Q9", "reason": "logout" },
    "iat": 1795600200,
    "exp": 1795600500
  }
}
```
