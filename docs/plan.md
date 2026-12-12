# Roedy Hub – implementation plan

> **Status: agreed on 2026-11-25; platform direction (§ 9) agreed on
> 2026-11-28; alignment with the design canvas (§ 10) planned on
> 2026-12-08.** Companion to [`app-contract.md`](app-contract.md) and the
> roadmap of the repository; finished milestones are ticked off here.

## 1. What gets built

One binary `roedy-hub` (Rust, axum, SQLite in WAL mode, embedded SvelteKit SPA,
static musl build, image on `scratch`, user 65532) that is three things at the
root of one origin:

```
Browser ──HTTPS──► roedy-hub :8443 (TLS, ACME) ─┬─ /, /login, /settings, /admin, /setup, /invite, /api/v1  (hub)
                                                ├─ /mail/…      ──► roedy-mail:8080      (+ X-Roedy-Identity)
                                                └─ /contacts/…  ──► roedy-contacts:8080
        ──HTTP───► roedy-hub :8080 (ACME HTTP-01, redirect to HTTPS)
                   roedy-hub :8081 (internal, not published) ◄── pairing, JWKS, manifest, events, users
                   roedy-hub ──► POST /<slug>/_roedy/v1/events (signed events to the apps)
```

**No proxy in front (decided on 2026-11-27):** no Caddy and no other
infrastructure image. roedy-hub terminates TLS itself and gets its
certificates itself with its own ACME client; `ROEDY_TLS=off` keeps plain
HTTP for development and for operators with a proxy of their own.

**DNS-01 with deSEC (decided on 2026-11-27):** the user's certificates are
validated with DNS-01 (a TXT record at `_acme-challenge.<host>`); the
domains are hosted at deSEC. `ROEDY_ACME_CHALLENGE=dns-01` with
`ROEDY_ACME_DNS_PROVIDER=desec`; TLS-ALPN-01/HTTP-01 stay the default.
deSEC client and the DNS queries of the propagation check are in-house, as
the rest of the ACME client.

Everything an app needs is in `docs/app-contract.md`; this file covers how the
hub itself is built.

## 2. Taken over from Roedy Mail

Copied and adapted from `../mail` (same project, same licence), with a note of
origin in each file's module comment:

- **Workspace and tools:** Cargo workspace with the same lints and profiles,
  pnpm workspace, mise, lefthook hooks (Conventional Commits, no push to
  `main`), ESLint/Prettier config, justfile, cliff.toml, deny.toml,
  `.github/` (CI, CodeQL, PR title check, Scorecard, Dependabot with 7-day
  cooldown, pinned actions and images and their tests), release workflow with
  cosign, SBOM and provenance.
- **Server:** `config` (same `ROEDY_*` names and meaning, plus
  `ROEDY_INTERNAL_LISTEN`), logging, `db` with migrations and the `Db` thread,
  secret key (`ROEDY_SECRET_KEY[_FILE]`, `secret.key`), `client_ip` and
  `ROEDY_TRUST_PROXY`, `rate_limit`, `setup_token`, `healthcheck`,
  `security_headers`, `static_files` (embedded SPA, inline script hashes),
  graceful shutdown, `Background` tasks.
- **Auth:** Argon2id hasher with placeholder hash, sessions (opaque token,
  SHA-256 in the DB, 30 days idle, "Stay signed in"), multi-step sign-in
  challenge, TOTP with replay protection, recovery codes, known devices,
  email rules, CSRF (`X-Requested-With` + Fetch Metadata).
- **API modules:** setup, auth, me, password, mfa, sessions, users, invites,
  email change, audit (with texts), branding/organization, public config.
- **Web:** SvelteKit SPA set-up, Paraglide, `#lib/…` imports, icon registry,
  design tokens (copy of `packages/tokens` with a note of origin), the auth
  layout, setup wizard, sign-in, invitation, account and admin pages, axe
  audit script.
- **Mail templates:** askama templates for invitation, password reset, email
  change and the security notices that go with them (password changed, email
  changed, new sign-in), with the snapshot tests.

Not taken over in milestones 1–6: the token broker, mail servers, tags,
notifications (bell, push, digests), backups in the app, update check,
maintenance mode, GeoIP. Since the platform direction (§ 9) the shared ones
among them follow in milestones 7–11; tags stay with Mail.

## 3. Repository layout

| Path | Content |
|---|---|
| `crates/server` | `roedy-hub-server`, binary `roedy-hub` |
| `crates/contract` | `roedy-hub-contract`: manifest, claims, events, Ed25519 JWS signing and verification, test vectors (`docs/app-contract/vectors.json`). Used by the server and the example app. |
| `crates/example-app` | `roedy-hub-example`: the test app that implements the whole contract. Not part of the image. |
| `apps/web` | `@roedy/hub-web`: SvelteKit SPA (home page, sign-in, setup, account, administration) |
| `packages/tokens` | Copy of Roedy Mail's design tokens |
| `docs/` | `app-contract.md`, `ops.md`, `plan.md`, setup guides |
| `deploy/` | `compose.yml` (the hub publishes 443 and 80 itself, no proxy), `compose.dns01.yml` (DNS-01 with deSEC), `.env.example`, `restore.sh`, the test override `compose.test.yml` |
| `scripts/` | Hooks, E2E runner, image smoke test, pin tests |

Commit scopes: `server`, `gateway`, `contract`, `example`, `web`, `tokens`,
`ci`, `deploy`, `docs`, `deps`, `repo`, `release`.

## 4. Server design

### Listeners

- **Public** (`ROEDY_LISTEN`, `0.0.0.0:8443` with TLS, `0.0.0.0:8080`
  without): hub SPA, `/api/v1`, `/healthz`, `/readyz`,
  `/.well-known/change-password` (→ `/settings/security`), and the gateway for
  every other first path segment that is a known slug.
- **HTTP** (`ROEDY_HTTP_LISTEN`, `0.0.0.0:8080`, only with `ROEDY_TLS`):
  ACME HTTP-01 challenges and a `308` to `ROEDY_PUBLIC_URL`, nothing else
  (with DNS-01 only the redirect; publishing it is optional).
- **Internal** (`ROEDY_INTERNAL_LISTEN`, `0.0.0.0:8081`): `/internal/v1/…`
  only. Empty value turns it off (then no app can pair).

### Gateway

- Router: first path segment → slug → app (in-memory table, reloaded on every
  change). Reserved names are checked when an app is created and again here.
- Session check per request with a short in-memory cache (10 s) so that asset
  requests do not each cost a database round trip; revocation clears the
  cache entry immediately.
- Identity: Ed25519 signature with `ring` (already in Roedy Mail's tree, no new
  crypto dependency); a token per (session, app) is cached for up to 30 s of
  its 60 s lifetime.
- HTTP client: `hyper-util`'s pooled client over HTTP/1.1 with streaming
  bodies; WebSocket via hyper's upgrade mechanism and
  `tokio::io::copy_bidirectional` (no WebSocket library needed, the hub does
  not parse frames).
- Open streams and WebSockets are registered per session ID; revoking a session
  cancels them.
- Header rules exactly as in contract § 3.2 and § 3.3, implemented as pure
  functions with table-driven tests.

### Keys and events

- Signing keys in `signing_keys`, private part encrypted with the instance key.
  A daily job rotates every 90 days (new key published 10 min before use, old
  one kept 10 min after).
- Events in `events` (per app `seq`), a delivery job per app with backoff as in
  contract § 10.1, retention 30 days.
- Health poll of every paired app every 30 s (`GET /<slug>/readyz`).

### Data model

One initial schema, `crates/server/src/db/migrations/0001_init.sql`, holds
every table. Until the first release it is edited in place and nothing needs a
migration path from an earlier state; from the first release on, every schema
change is a new migration.

From Mail, trimmed: `schema_migrations`, `app_settings`, `users`, `sessions`
(plus `auth_time`), `audit_log` (category `apps` added), `totp_devices`,
`recovery_codes`, `known_devices`, `password_resets`, `email_changes`,
`invitations` (the app access chosen in the form in `invitation_access`), `user_settings`
(one JSON document: appearance, language and region, behaviour – the shared
settings of § 9.2), `assets` (logo).

New:

| Table | Content |
|---|---|
| `apps` | `id`, `slug` (unique), `internal_url`, `state` (`pending`, `paired`), `manifest_json`, `manifest_id`, `version`, `secret_hash`, `access_default` (`all`, `selected`), `disabled_at` (switched off since), `position`, `health`, `health_at`, `online_at`, `contacted_at`, `paired_at`, `created_at` |
| `pairing_codes` | `app_id` (one open code per app), `code_hash`, `expires_at`, `created_by` |
| `app_access` | `user_id`, `app_id`, `app_role`; primary key (user, app) |
| `invitation_access` | `invitation_id`, `app_id`, `app_role` (empty: no access); what an invitation gives, other apps get their default |
| `signing_keys` | `kid`, `private_enc`, `public`, `created_at`, `active_from`, `retired_at` |
| `events` | `id`, `app_id`, `seq`, `type`, `data`, `created_at`; unique (app, seq) |
| `deleted_users` | `sub`, `deleted_at`: tombstones for `GET /internal/v1/users/<sub>`, kept permanently |
| `event_delivery` | `app_id`, `last_seq`, `delivered_seq`, `attempts`, `retry_at`, `failing_since`, `last_error` |
| `acme_accounts` | `directory`, `key_enc`, `url`, `created_at`: one ACME account per CA |
| `tls_certificates` | `domain`, `key_enc`, `chain_pem`, `not_before`, `not_after`, `directory`, `created_at` |
| `passkeys` | `id`, `user_id`, `credential_id` (unique), `public_key` (COSE), `alg` (ES256, EdDSA, RS256), `sign_count`, `transports`, `aaguid`, `backup_eligible`, `name`, `created_at`, `last_used_at` |

### New dependencies (to be justified in the PRs)

| Crate | Why |
|---|---|
| `hyper`, `hyper-util` (client, http1), `http-body-util` | Proxy client with streaming and upgrades; `hyper` already comes with axum |
| `roedy-jmap` (copy of Mail's `crates/jmap`), `reqwest` (rustls without provider), `rustls` (ring) | System mails go out over JMAP from a sending account, as in Mail (decided on 2026-11-26) |
| `askama`, `jiff` (embedded time zone database) | Same as Mail: mail templates, times in the recipient's time zone |
| `argon2`, `totp-rs`, `icu_properties` | Same as Mail: password hashes, authenticator apps, letters in display names (`icu_properties` already comes with `url`) |
| `ulid`, `ring`, `usvg` | Same as Mail: IDs, Ed25519, sanitizing the app icons |
| `resvg`, `roxmltree`, `imagesize`, `zune-jpeg`, `image-webp`, `skrifa` | Same as Mail: drawing the branding logo for mails and app icons, checking uploaded logos (decided on 2026-11-26) |

| `tokio-rustls` (ring, tls12), `ring` | Built-in TLS: rustls on tokio streams for the HTTPS listener and the healthcheck; ECDSA P-256 for the own ACME client. Both already in the tree through hyper-rustls, reqwest and the contract crate (decided on 2026-11-27) |
| `rustls-webpki` (dev only) | The TLS tests check the certificates the hub writes as rustls would; the verifier rustls brings |

No JWT library: the JWS is ~150 lines on top of `ring`, `base64` and
`serde_json`, which keeps `alg` handling strict.

No ACME and no X.509 library either (decided on 2026-11-27): the ACME client
(RFC 8555 with TLS-ALPN-01 from RFC 8737 and ARI from RFC 9773), the ES256
JWS and the DER of the CSR and of the TLS-ALPN-01 certificate are written in
`tls` on top of `ring`, `reqwest` and `rustls`.

No WebAuthn library either (decided on 2026-12-05): passkeys (`auth::webauthn`)
check registrations and assertions on top of `ring` (ES256, Ed25519, RSA with
its `alloc` feature) with a small CBOR reader (~250 lines); attestation is
`none`, so no certificate chains or metadata service are needed.

No DNS library either (decided on 2026-11-27): DNS-01's deSEC client
(`tls::desec`, on `reqwest`) and the TXT queries to the zone's name servers
(`tls::dns`: RFC 1035 wire format over UDP with TCP fallback, ~250 lines)
are the hub's own; one question type without recursion does not need a
resolver.

## 5. Web app

Routes: `/` (home page), `/login` (+ `forgot`, `reset/[token]`), `/setup`,
`/invite/[token]`, `/settings` (`profile`, `security`, `notifications`,
`log`, `appearance`, `language`, `general`), `/confirm-email?token=…`,
`/admin` (`users`, `users/[id]`, `apps`, `apps/[slug]`, `organization`,
`branding`, `email`, `maintenance`, `updates`, `banner`, `audit-log`), 403
and error pages for the gateway. SvelteKit's asset directory is `/_hub/`.

Design: the setup follows the "Roedy Hub" design canvas, page "Setup" (six
steps: setup token, administrator, password, multi-factor authentication with
the authenticator app's name, recovery codes, review; language and theme as
buttons in the frame on every step, no welcome and no done screen; plain
messages under the fields; a tinted side panel with the step overview in two
columns). The sign-in follows the canvas page "Sign-in" (three steps: the
email address only, checked in the browser; the password with the account,
"Stay signed in" and "Forgot password?"; the code from the authenticator app
– which of the account's apps it comes from above it, a menu for several apps
with the one chosen last in the tab or else used last preselected (`devices`
of `totp_required`), checked against that app only (`code_app` of
`auth/totp`), a wrong code naming it – or a recovery code; one narrow card
with a tilted card behind it, language and theme in the card; plain messages
with the attempts left (`remaining` of `auth/login`, `auth/totp`,
`auth/recovery`), no "Hello" screen – the step stays busy until the target
page shows; `reauth=1` starts at the password of the signed-in account,
which cannot be changed there, with "Cancel" back to `next`; under the card
the organization's help, legal notice, privacy policy and terms of use, those
set). A suspended account is told
so once its password or passkey was right ("Your account is suspended. Please
contact ‹support›.", the organization's support address or else "your
administrator"; 422 `account_suspended`, before any code is asked for) –
with a wrong password it gets the answer of any wrong password, so the page
tells nobody whether an account exists or is suspended.
An account the organization requires multi-factor for (Administration ›
Organization › Security: nobody, administrators or everyone; `auth::policy`,
`admin/org/security`) and without an authenticator app continues after the
password with two steps in the setup's card – the app (`auth/totp/setup`,
`auth/totp/setup/verify`) and its recovery codes – before the hub opens
(canvas "Required: authenticator app", "Required: recovery codes"). A
confirmation whose answer got lost is sent once more and gets the same
recovery codes and session again for five minutes (`auth::challenge`; the
setup's and invitation's confirmations likewise answer the same code again).
Until Continue confirms the codes (`auth/totp/setup/confirm`, bound to the
app the step set up) the session opens nothing but sign-out (`GET session`
401 `codes_unconfirmed`, the gateway forwards without identity) and ends
after 30 minutes; a reload shows the sign-in, without any browser storage.
Such an account can't remove its last app (409 `mfa_required`), and `auth/me`
says `mfa_required`. A passkey does not count for it: such an account signing
in with one gets the same two steps.
The password reset follows the canvas page "Password reset" on the sign-in's
frame (reset password with the address only; check your inbox with a preview
of the real reset mail, "Resend" counting down; set a new password with the
setup's check card, the link checked on opening with `GET
auth/password/reset/:token`; password changed; link expired or invalid; plain
messages, also for the request and save locks). The invitation follows the
canvas page "Invitation" in the setup's six steps and frame (the invitation
with who invited, address, role and expiry; the account with the name only –
the address comes from the invitation; password; multi-factor authentication,
confirmed with `invites/:token/totp/verify`; recovery codes; review with
"Activate account", which creates the account with `invites/:token/accept`; no
done screen; where the organization's requirement does not cover the invited
role, step 4 offers "Set up later", which leaves out steps 4 and 5, and the
review says "Later under Account › Security") and, on the sign-in's frame,
"Invitation expired" / "Request sent", "Invitation invalid" and "Invitation not
loaded". Account and Administration are entries of the hub, as Mail, Calendar
and Contacts are entries of the webmail (decided on 2026-12-09): the hub's
entries are Roedy Hub (the home page), Account (`/settings`) and, for
administrators, Administration (`/admin`), and the gear of a header always
opens the settings of the app that is open – the hub's pages have none. The
home page follows the canvas page "Startseite": the shell's header for every
signed-in page – on the desktop the entry that is open at its start (the
hub's logo with "Roedy Hub" on the home page; on Account's pages, after ≡ of
the sidebar, its plate, Account's logo on orchid, tilted, with "Roedy
Account"; on the administration's Admin's logo on lavender with "Roedy
Admin"), the search across apps in the middle, the toolbar in one pill (the
frame's bell and the apps menu: the hub's entries by their short names – Hub,
Account, Admin for administrators, each with its logo –, a line, then the
apps, the open entry marked and alone tilted; no shield, no gear and no ","
shortcut) and the avatar
with its online dot and the account menu ("Manage account" to Account's
Profile, Administration for administrators, appearance and language as
segments, sign-out; on the phone without a row of its own for the settings);
on the phone brand, bell and avatar and a tab bar (Home, Search, More) on the
home page –, then the greeting, the pairing hint for administrators and the
apps as tiles (a grid; two columns on the phone), shimmering placeholders,
the load and empty cards and "No connection". The frame's app switcher
(`<roedy-app-switcher>`) shows the apps menu in every app in the same order.
Account follows the canvas page "Account": one frame for every page of it
(`@roedy/ui`'s `Settings*` components: on the desktop the header, a sidebar
with the groups Personal and Display & language, the page in a panel with its
cards in two columns from 1440 px on, below it in one column – on the narrow
desktop, a window from 640 to under 1000 px, the sidebar is the rail of its
tiles, whose button lays the whole sidebar over the page –, the document's
title "{page} · Account · {hub}"; on the phone a bar with Back and the title
over the list of Account – the account on top, each page with what is set,
the hub's version – or the page, where on a small phone, under 427 px, what
would be cut off or broken inside a word goes into rows or closes up); the
search lists its pages as "Account › …" and the administration's as
"Administration › …", in the group "Account and administration"; Profile
(hero with the profile picture or initials on a colour, the details as value
tiles, access, security, privacy, delete), Security (a verdict banner,
password, authenticator apps, recovery codes, devices, recent activity), Log
(the user's own log of 90 days with filters), Notifications (a banner, the
channels bell, email and push, do not disturb with pause and quiet hours, a
table per source, the newest notices) and Confirm email (on the sign-in's
frame). Appearance, Language & region and General keep their current look in
the new frame until milestone 16. So every guest page, the home page,
Account and the administration follow the canvas: the
administration runs in the settings' frame (sidebar "Administration", the
phone's list of pages, the title bar, the dialogs, "No connection"), and its
pages keep the content of the current Roedy Mail app inside it until their
items of milestone 15. Users (`/admin/users`) and a person's page
(`/admin/users/[id]`) already follow the canvas: the list in one card (the
search, the status filter, on the desktop a head with "Select all" and
sortable columns, a row per person that opens the person's page), the
selection's bar at the bottom, "Invite", its result and the selection's app
access as form dialogs; the person's page with the hero with who it is, the
role and the app access, sign-in & security or the invitation, and the
account. The error pages – the router's, the gateway's and the hub's
maintenance page – are the sign-in's card in the organization's brand
(18.1); the offline page follows with 18.2.
The canvas has since got its pages for the administration, the remaining
settings and the error pages: what differs from it today, and the milestones
that close the gap, are in § 10. (It had an overview of the settings too,
dropped again on 2026-12-10: `/settings` keeps leading to Profile.)

## 6. Milestones

Each milestone is one PR (milestone 3 possibly two: server API, then pages). All
checks pass in every PR; every PR has tests for what it adds. Milestones 7–13
(the platform for all Roedy apps) are in § 9.6, milestones 14–20 (the
alignment with the design canvas) in § 10.4.

1. [x] **Scaffold** – workspace, tools, hooks, CI, `CLAUDE.md`, `CONTRIBUTING.md`,
   `README.md`, `LICENSE`, `SECURITY.md`, the approved contract; empty
   `roedy-hub --version`, SPA skeleton with tokens.
   *Tests:* pin tests, commit-msg hook, a trivial unit test per package.
2. [x] **Server base** – config with both listeners, logging, database and
   migration 0001 (users, sessions, settings, audit), secret key, health,
   `healthcheck`, embedded SPA with security headers and CSP, setup token,
   rate limiter, client IP.
   *Tests:* config parsing (every variable, error messages), migrations,
   `/healthz` and `/readyz`, headers, SPA fallback, trust proxy.
3. [x] **Auth and users** – setup wizard with mandatory TOTP, sign-in with
   password, TOTP and recovery codes, "Stay signed in", `?next=` validation,
   account pages, signed-in devices, invitations, password reset, email
   change, system mails, administration of users, audit log, branding and
   organization.
   *Tests:* API integration tests per flow (as in Mail), rate limits, CSRF,
   `next` open-redirect cases, mail snapshots, component tests, axe.
   Split into four PRs (decided on 2026-11-26):
   1. [x] **Auth core (API)** – migration 0002 (authenticator apps, recovery
      codes, user settings), setup with mandatory TOTP, sign-in with
      password, TOTP and recovery codes, a fresh sign-in in the same session
      (`auth_time`, the session ID stays), sign-out with `Clear-Site-Data`,
      `GET /api/v1/session`, profile, password change, authenticator apps,
      signed-in devices, settings, deleting the own account.
   2. [x] **System mails (API)** – JMAP sending account, templates and
      snapshots, invitations, password reset, email change, security notices
      with known devices. Done: `crates/jmap` (`roedy-jmap`, Mail's client
      trimmed to sending), `mailer` (sending account in
      `app_settings.system_mail` with the JMAP server's address instead of
      Mail's registry, failure limits, `mail_failed`), askama templates in
      `crates/server/templates/{en,de}` with snapshots, `notices` (Mail's
      `events::security` and outbox without notifications in the app),
      migration 0003 (`known_devices`, `password_resets`, `email_changes`,
      `invitations`), `admin/system-mail` (get, set, test), `invites`
      (list, create, resend, copy link, revoke; accept with password and the
      authenticator app confirmed with `totp/verify`), `auth/password/forgot` and
      `auth/password/reset/:token` (`GET` checks the link, `POST` sets the
      password), the email change in two steps in
      `PATCH auth/me` with `auth/email/check|confirm`, resend and discard.
      Mails use the default time zone (Europe/Berlin) until the settings
      offer one; their links point to `/login/forgot`, `/login/reset/…`,
      `/invite/…` and `/confirm-email/…`. The advice for the sole
      administrator sends them to the server operator; it can name
      `roedy-hub reset-admin` once that command exists (administration).
   3. [x] **Administration (API)** – users (lock, roles, reset the second
      factor), audit log with texts, branding and organization, cleanup of
      expired sessions. Done: `users` (list with the invitations, details,
      role, lock and unlock – ends sessions, links from mails and pending
      sign-ins –, reset the second factor with the notice
      `security_mfa_reset`, remove, bulk actions; never the own account,
      `last_admin` for the sole active administrator), `invites` (role,
      "Extend", "Request a new invitation" without notifications: it shows
      as `requested_at`), `admin/audit` (pages, categories, search, counts,
      CSV export with a limit, retention 30/90/365 days, texts in en and de
      for every key in `api::audit::texts`), `admin/org` and
      `admin/branding` (`instance`: the organization's name is `hub.name`,
      the issuer of authenticator apps, the name in mails and the logo's
      initial; Mail's logo with kind, letter, icon, upload, fit, plate,
      tilt, accent colour and `userAccent`, drawn by `logo` with `resvg` for
      the mail header and the app icons, uploads checked and SVGs
      sanitized as in Mail, stored in `assets` – migration 0004),
      `public/config`, the public branding files (`/branding/…`,
      `/manifest.webmanifest`), `roedy-hub reset-admin`
      (`--link` prints a reset link instead of a password; the sole-admin
      advice in mails names it again) and the jobs `session_cleanup`
      (hourly) and `audit_retention` (daily) on Mail's small scheduler. Not
      taken over: banner, sign-in texts and the push icon of Mail's
      branding.
   4. **Pages** in the web app, split into two PRs:
      1. [x] **Before and around the sign-in** – setup, sign-in (with
         `?next=` and `reauth=1`), password reset, invitation, email
         confirmation, the error pages for the gateway, sign-out. Done:
         Mail's guest pages in the new design (`AuthShell`, steps of setup,
         sign-in and invitation) with the hub's routes (`/login/forgot`,
         `/login/reset/…`, `/confirm-email/…`) and API; session
         from `GET session`, settings (language, colour scheme, accent; the
         scheme follows the system without a choice) also in
         `roedy.hub.prefs`, storage keys under `roedy.hub.`; `next` only for
         same-origin paths (`#lib/next.ts`), the hub's pages open in the
         web app, an app's with a full page load; `reauth=1` asks the
         signed-in account again and keeps the session; every invited
         account gets an authenticator app (since the invitation's canvas
         design); error pages for
         403, 404, 500, 502, 503, 504 and offline – the gateway serves the
         web app with `<meta name="roedy-error" content="<code>">` (codes of
         contract § 12) and the page shows that error at the same address;
         the home page stays the placeholder, with "Sign out". Icons from
         Tabler (`@tabler/icons-svelte-runes`), the QR code with `qrcode`,
         as in Mail. Tests: component tests per page and state, the
         open-redirect cases of `next`, axe in jsdom for every state light
         and dark (`src/a11y.test.ts`), and `scripts/a11y/audit.mjs` (axe
         with contrast in Chromium, desktop and mobile, light and dark, via
         `scripts/dev/browser.sh`).
      2. [x] **Account and administration** – `/settings/*` (profile,
         security, appearance, language) and `/admin/*` (users, audit log,
         branding, organization, email) as in the current Roedy Mail app.
         Done: Mail's shell for both areas (header with the home link,
         administration only for administrators and the account menu with
         colour scheme, language and sign-out; the settings navigation and
         the content card on desktop, the area's list and "Back" on mobile;
         `/settings` and `/admin` open the first page on desktop, 403 inside
         the shell for users), the confirmation dialog, `DirtyBar`, the
         loading and failure cards and the colour editor; the pages with
         Mail's markup on the hub's API: profile (name, email
         change with password and code, pending confirmation with resend and
         discard, deleting the account with the typed word and
         `last_admin`; `DELETE auth/me` now also takes the confirmed
         account's `id` and answers 409 `account_mismatch` when another
         account signed in meanwhile), security (password, authenticator apps with QR code,
         recovery codes, signed-in devices), appearance and language (the
         three stored settings; the accent is locked without `userAccent`),
         users with invitations (search, filters, sorting, details with
         devices, role, lock, second factor, remove, bulk actions, resend,
         extend, copy link, `requested_at`), audit log (categories with
         counts, search, paging, CSV export, retention), branding (logo
         kinds with upload checks, plate, tilt, brand colour,
         `userAccent`), organization and email (sending account, test mail;
         no template preview, the API has none). Every load is sequenced so
         that only the latest response writes and nothing writes after the
         page is left. Without undo in the hub's toasts actions run at once,
         destructive ones after a confirmation. Times in the browser's time
         zone and the interface language. Tests: state modules, component
         tests per page and state, axe in jsdom per page state light and
         dark (`a11y.test.ts` next to each page), and the Chromium audit
         with one scenario module per page (`scripts/a11y/scenarios/`).
4. [x] **Gateway, pairing, identity** – `crates/contract`, signing keys and
   rotation, the proxy, internal listener, pairing, manifest, events with
   delivery and catch-up, users endpoint, health poll, the example app.
   *Tests:* proxy integration against the example app – path and query
   unchanged, SSE without buffering (first event arrives before the stream
   ends), WebSocket echo and close, large upload and download streamed
   (memory stays flat), timeouts → 502/504; header cleaning (forged
   `X-Roedy-*`, hub cookie, foreign cookies, `Set-Cookie` outside the
   namespace, `Clear-Site-Data`, `Service-Worker-Allowed`, `Forwarded`,
   `X-Forwarded-*`); identity (forged signature, `alg: none`, wrong `aud`,
   expired, `iat` in the future, unknown `kid` → JWKS refresh, key rotation);
   pairing abuse (wrong, expired, reused code, rate limit, wrong
   `public_url`, oversized or malicious SVG, invalid manifest); events
   (order, retry, idempotency, catch-up, 410); revoked session closes streams;
   test vectors from `crates/contract`.
   Split into four PRs (decided on 2026-11-26):
   1. [x] **Contract crate, signing keys and identity** – `crates/contract`
      with the JWS, signing keys with rotation, the JWKS and issuing
      identity tokens. Done: `crates/contract` (`roedy-hub-contract`:
      `Identity` and `Event` claims, `Jwks`/`Jwk`, the compact JWS on `ring`,
      `base64` and `serde_json` – `alg` checked before anything else, `typ`
      tied to the claims type so that an event never passes as an identity,
      strict base64url and JSON objects, `crit` rejected, times with the
      leeway of 10 s; error codes as in the vectors), test vectors in
      `docs/app-contract/vectors.json` (RFC 8037's test key as in contract
      § 4.4, the examples of § 15 and every rejection case; made and checked
      by `crates/contract/tests/vectors.rs`), migration 0005
      (`signing_keys`, the Ed25519 seed sealed with the instance key per
      `kid`), `signing` (rotation at start and daily in the job
      `key_rotation`: every 90 days, the next key published 10 min before it
      signs, the previous one published 10 min after; keys that cannot be
      decrypted are retired and replaced at once; the key store picks the
      signing key by time), `GET /internal/v1/jwks` on the internal listener
      (`Cache-Control: max-age=300`) and `identity` (tokens per session and
      app, valid 60 s, reused for 30 s while claims and key stay the same,
      `forget_session` for revocation). The proxy sends them in part 3.
   2. [x] **Apps and pairing** – apps, pairing codes, manifest, the internal
      listener's `pair`, `manifest` and `users`, health poll, the example
      app. Done: migration 0006 (`apps`, `pairing_codes`, `app_access`,
      `deleted_users`; `users::delete` leaves a tombstone, `users::insert`
      grants the default role of "everyone" apps), the manifest's rules,
      slugs with the reserved names, pairing codes and the internal API's
      bodies in `roedy-hub-contract` (`manifest`, `pairing`), `admin/apps`
      (list, add with slug and internal address – returns the first code –,
      show, new pairing code, remove; audit category `apps` with en/de
      texts), `POST /internal/v1/pair` (rate limit 10 per address and 30 in
      total per 15 minutes, every attempt counts; code – only SHA-256
      stored, one open code per app, 15 minutes, used up only by a pairing
      that succeeds –, manifest, `public_url`; the icon sanitized like a
      branding upload and with a square `viewBox`; secret `rhs_<app ID>_…`
      stored as SHA-256; hub administrators get the admin role, with
      "everyone" all others the default role, existing entries stay),
      `PUT /internal/v1/manifest` (removed roles fall back to the default
      role with an audit entry; the `access.changed` event follows with
      part 4), `GET /internal/v1/users[/<sub>]` (pages by `sub`, locale from
      the settings, `404 no_access`, `410 user_deleted`), the app secret as
      `PairedApp`, the in-memory `AppTable` (reloaded in the database job of
      every change, for the gateway), the job `health_poll` (every 30 s,
      `GET /<slug>/readyz` with 5 s to connect and 10 s in total, 2xx is
      online; once more right after pairing) and `crates/example-app`
      (`roedy-hub-example`: pairs, sends its manifest, verifies the identity
      with the contract crate and refreshes the JWKS for an unknown `kid`,
      accepts events idempotently; echo, SSE, WebSocket echo with the
      `Origin` check, streamed upload and download, slow and custom
      responses for the gateway's tests; axum's `ws` brings
      tokio-tungstenite, only into the example). Not yet: the browser API,
      the icon endpoint, order and access default, access per user (5).
   3. [x] **Gateway proxy** – routing, header rules, streaming, WebSocket,
      session cache, the identity header, cancelling streams on revocation.
      Done: `gateway` as the public listener's fallback – a first segment
      with a slug's format that is not reserved goes to the app from the
      `AppTable`, everything else stays with the web app; unknown slugs and
      `/<slug>/_roedy/…` (also percent-encoded or with dot segments) `404
      not_found`; a paired app gets requests without identity when signed
      out, with `X-Roedy-Identity` (`identity::Identities::issue`, the role
      from `app_access`) with access, else `403 no_app_access`; a pending
      app only hub administrators' requests, without identity, else `503
      app_not_ready`. The session cache (`gateway::sessions`, 10 s per
      cookie, with language and roles per app; a revocation during a check
      keeps its result out) is cleared at once by `AppState::end_session`
      and `end_user_sessions` – sign-out, revoking devices, "Sign out all
      others", password change and reset, deleting the own account, lock
      and removal (also in bulk), a sign-in or invitation that replaces the
      browser's session; a role change drops the cache entries. hyper's
      pooled client (HTTP/1.1, `hyper-rustls` with the platform verifier
      for `https` addresses, as reqwest's), bodies streamed both ways,
      WebSocket via hyper's upgrades and `copy_bidirectional` after the
      app's `101`, `Origin` other than the hub's `403 origin_mismatch`.
      Header rules as pure functions in `gateway::headers` with
      table-driven tests (`client_ip::trusted_entries` shared with the
      hub's own client IP). Limits (`gateway::Limits`): 5 s to connect →
      `502 app_unreachable`, 300 s from the end of the request body to the
      response headers → `504 app_timeout`, 64 KiB of request headers → `431 headers_too_large`
      (added to contract § 3.4 and § 12). Errors as JSON with `no-store`,
      for page loads the web app with `<meta name="roedy-error">`
      (`static_files::error_page`, with the hub's security headers); the
      app's responses are marked `Proxied` and keep their own headers.
      Response bodies and WebSockets are registered per session
      (`gateway::sessions::Streams`) and close when it ends – also when it
      ended while the request waited for the app (checked again after the
      registration); the job `gateway_streams` (every second, a query of at
      most 1 s, only while streams are open) closes those of sessions
      that ended otherwise (expired, trimmed, `reset-admin`), the shutdown
      all of them. The connect deadline covers lookup, TCP and TLS
      (`gateway::client::Deadline`); the 300 s count from the end of the
      request body (`gateway::client::Upload`), so uploads have no time
      limit. Tests: unit tests of the
      rules, routing and access, and `tests/gateway.rs` against the example
      app over real connections (path and query, headers both ways, the
      identity verified at the app and its rejections with the hub's real
      key, key rotation with a JWKS refresh, permissions, error pages, SSE
      before the stream ends, WebSocket echo and close, 64 MiB up and down
      with flat memory, timeouts, unreachable app, streams closed on
      sign-out, lock and expiry).
   4. [x] **Events** – delivery with backoff, catch-up, retention. Done:
      migration 0007 (`events` with `id` = `jti`, per-app `seq`, `type`,
      `data`; `event_delivery` with `last_seq` – the counter, so that `seq`
      never repeats after the retention –, `delivered_seq`, `attempts`,
      `retry_at`, `failing_since`, `last_error`), the outbox in
      `db::repo::events`: the functions that change users, sessions and
      access write their events in the same transaction (`db::atomic`, a
      savepoint) – `users` (`user.locked`, `user.unlocked`, `user.deleted`,
      `user.updated` for name, email, role and the sign-in
      language when it decides the language), `settings::save` (`locale`),
      `sessions` (`session.revoked`: `logout` for sign-out and a replaced
      browser session, `revoked` for devices, "Sign out all others" and the
      21st session, `password_changed` also for `reset-admin`, `locked`,
      `expired` in the hourly cleanup and for expired rows that end with
      others) and `app_access` (`access.changed` for the defaults after
      pairing, new users with "everyone" apps and the manifest's role
      fallback); user and session events to every paired app, `access.changed`
      only to its app, pending apps none, `user.deleted` without events for
      the sessions and access that go with it. `events` delivers: the update
      hook on the connection wakes one worker per paired app right after a
      new event or a change of `apps` (a check every minute finds events of
      `reset-admin`), the event is signed anew per attempt with the current
      key (`typ` `roedy-event+jwt`, 300 s) and POSTed to
      `/<slug>/_roedy/v1/events`, `204` within 10 s moves on, anything else
      retries after 10 s, 30 s, 1 min, 5 min, 15 min, hourly; past 7 days
      from the first failure the delivery waits until the app is back (`PUT
      manifest`, catch-up, pairing, an online health check). `GET
      /internal/v1/events` (secret, `after`, `limit` 1–100, `more`, `410
      events_expired` with `resume_after`; acknowledges up to `after` and
      retries at once), the daily job `event_retention` (30 days, delivered
      or not; per app only a contiguous prefix of `seq`, so that a clock
      that went back cannot leave a gap), removing an app deletes its events (cascade) and stops its
      worker. The example app verifies events with the contract crate,
      stores the highest `seq`, catches up at start and on a gap (`503`
      while it cannot) and continues from `resume_after` after a `410`; it
      can fail or delay deliveries for the tests. The contract (§ 10)
      states the giving up and resuming, gaps, the first events after
      pairing, the absence of a "user created" event, when `user.updated`
      and `expired` come, and the catch-up's defaults and acknowledgement.
      Tests: the outbox, backoff and paging in `db::repo::events`, and
      `tests/events.rs` against the example app over real connections
      (every emitting path with the apps that get its event, a second app
      with "selected only", a pending one; order and retry after 5xx, timeout
      and an unreachable app; giving up and resuming; redelivery; catch-up
      with paging and `410`; a gap; forged, wrong-`typ`, wrong-`aud` and too
      long-lived events at the example; removal). `access.changed` with
      `access: false` has no path yet: access per user comes with
      milestone 5.
5. [x] **Home page and permissions** – home page tiles, browser API
   (`/api/v1/session`, `/api/v1/apps`, icons), administration of apps (add,
   pairing code, status, order, access default, remove), access and roles per
   user and in the invitation form, 403 page.
   *Tests:* permission matrix (admin/user × access yes/no × app
   pending/paired), `access.changed` events, component tests, axe.
   Split into two PRs (decided on 2026-11-27):
   1. [x] **Server API** – browser API, administration of apps, access per
      user and in invitations. Done: `GET /api/v1/apps` (`api::home`: paired
      apps with access in the administrator's order, name and description in
      the user's language, `url` `/<slug><home>`, the versioned `icon`,
      `status` from the last health check; pending apps are never listed,
      not even for hub administrators – they reach them through the
      administration and the gateway) and `GET /api/v1/apps/<slug>/icon.svg`
      (`web::app_icons`, outside the API's middleware: public, `ETag`,
      `immutable` only with the current `?v=` – the first 16 hex digits of
      the sanitized icon's SHA-256, `apps::icon_version` –, `no-cache`
      otherwise, the contract's CSP, 404 for pending apps; the sanitized icon
      now keeps a `viewBox`, so that it scales in an `<img>` – a square
      `viewBox` with a rectangular size is `not_square`, and icons stored
      before get theirs when read, `apps::stored_icon`);
      `GET /api/v1/session` already matched § 6. Migration 0008
      (`invitation_access`; `apps.contacted_at` – the app's last request
      with its secret or its pairing, written at most once a minute –, and
      `apps.online_at`, the last passed health check). `admin/apps` with the
      status (`health`, `health_at`, `online_at`, `contacted_at`, the event
      delivery from `event_delivery`, `user_count`, `url`, `icon`),
      `PATCH admin/apps` (`{order}`: every slug once), `PATCH
      admin/apps/:slug` (`{access_default}`: for new users only, existing
      access stays as it is in both directions), `GET admin/apps/:slug/users`
      (every user with `app_role` or `null`, and what the open invitations
      will give); audit entries `apps.order` and `apps.access_default`.
      Access per user: `PUT|DELETE users/:id/apps/:slug` (`{app_role?}`,
      without one the default role; also the own account and locked ones;
      pending apps 409 `app_pending`) and the bulk action `access` (`slug`,
      `access`, `app_role?`; for users and invitations, the own account
      included), `apps` (slug → role) on every user and invitation row; each
      change writes `access.changed` (`app_access::set`, removal with
      `access: false`), an audit entry `apps.access_grant|access_role|
      access_revoke` and, after the commit, drops the user's gateway cache
      entries and on removal closes their streams and WebSockets to that
      app (`gateway::sessions::Streams` now per session and app; a request
      that waited for the app while the access went is checked again).
      Invitations: `apps` (slug → role or `null`) in `POST invites` and
      `PATCH invites/:id` (only the apps named change; `role` is optional
      now), stored in `invitation_access`, audit `apps.invite_access`;
      accepting grants the choice and the defaults for the other apps
      (`users::insert_with`, `app_access::grant_invited`) with
      `access.changed` per app, and names the access in
      `users.invite_accept`. Tests: `tests/access.rs` (the permission matrix
      over `/api/v1/apps`, the icon and the gateway, icon headers and cache
      busting, status, order and access default, access per user with its
      events and audit entries, bulk, invitations up to the acceptance,
      admin-only and CSRF for every new modifying endpoint),
      `tests/gateway.rs` (grant, role change and removal at once, streams
      closed) and `tests/events.rs` (role change and removal delivered to the
      example app).
   2. [x] **Pages** – home page tiles, Administration › Apps (list with status,
      order, add, pairing code, access default, the app's users), access and
      roles in the user and invitation forms, the 403 page. Done: the home
      page (`#lib/home.svelte.ts`) gets the shell's header (brand,
      administration, settings, account menu) without navigation and card;
      greeting, the apps from `GET /api/v1/apps` as tiles (icon, name,
      description, "Offline"; the name is the link and covers the tile),
      loading again when the tab becomes visible, an empty state (for
      administrators "add your first app" or "give yourself access", with the
      way to Administration › Apps) and, for administrators, a hint while
      apps wait for pairing (from `admin/apps`, as `GET /api/v1/apps` never
      lists them). Administration › Apps (`#lib/admin-apps.svelte.ts`, new
      entry in the navigation): the list in the home page's order with
      status (online, offline, not checked, waiting with the code's
      validity), users and failing event delivery; "Move up/down" buttons
      (keyboard and screen reader, the new position announced, focus kept;
      `PATCH admin/apps` one after another, a 422 reloads); "Add app" with
      slug and internal address checked like the server, field errors at
      the fields, the pairing code shown once with "Copy". The app's page
      `/admin/apps/[slug]`: status, addresses, version, app ID, event
      delivery, "New pairing code", the access default as a radio group
      (saved at once; "applies to new users only"), the roles with "Default"
      and "Full control", who has access (users and invitations, those
      without folded), "Remove app" with confirmation; "App not found" for
      an unknown slug. Access in Administration › Users
      (`#lib/users.svelte.ts`, `AccessPicker.svelte`): per paired app a radio
      group "No access" / roles in the expanded row (at once, for
      invitations through `PATCH invites/:id`, shown over lists loaded
      meanwhile, a later change wins), in the invitation form (preset from
      each app's default; only changed apps are sent, errors
      `apps.<slug>` at the app) and as the bulk action "App access"
      ("Unchanged" per app, one `users/bulk` per changed app); `app_pending`,
      a role or app gone reload the apps and the list. The gateway's 403
      `no_app_access` has its own text ("No access to this app"); the other
      gateway pages are unchanged. Tests: state modules (`home`, `apps`,
      `admin-apps`, access in `users`), component tests per page, axe per
      page state in light and dark (`a11y.test.ts` next to each page) and
      the Chromium audit (`scripts/a11y/scenarios/home.mjs`, `apps.mjs`, the
      access states in `users.mjs`). The home page got its design later
      ("Home page in the new design", § 5): canvas page "Startseite", with
      the search across apps (`GET search/<slug>`, contract § 7.2).
6. [x] **Delivery, TLS, end-to-end** – four PRs. The user decided on 2026-11-27
   that there is no Caddy and no other infrastructure image: roedy-hub
   terminates TLS and gets its certificates itself, in-house.
   *Budgets checked in CI:* image ≤ 25 MB, idle ≤ 40 MB.
   1. [x] **Delivery** (PR #19) – Dockerfile, release workflow, budgets and
      smoke test in CI, Compose setup, `.env.example`, `docs/ops.md`, README.
      Done: as in Roedy Mail, the `Dockerfile` only packages the static musl
      binaries from `just dist` (`cargo auditable zigbuild`, embedded web app)
      on `scratch` with CA certificates, user 65532, `/data`, the healthcheck
      and mimalloc's settings; it exposes 8080 only. `release.yml` (tags `v*`
      on the release commit, manual dry run) builds both platforms, checks
      size, smoke test and Trivy, pushes to `ghcr.io/roedylabs/hub` with SBOM
      and provenance, signs with cosign, attests image and binaries and
      creates the GitHub release with git-cliff's notes; `just
      release`/`release-tag` (`scripts/release.sh`) prepare it. The CI job
      "Image" (part of "CI passed") builds the amd64 image on every pull
      request: size ≤ 25 MB, `scripts/image-smoke.sh` (user and privileges,
      health, SPA, CSP, internal listener listening but neither exposed nor on
      the public port, setup token, idle RSS ≤ 40 MB, clean stop) and
      `scripts/compose-smoke.sh`. `deploy/compose.yml`: Caddy (only published
      service, `deploy/Caddyfile`), the hub on the networks `edge` and `apps`
      with its internal listener bound to its fixed address in `apps`, Roedy
      Mail with the profile `mail` (until Mail has hub mode);
      `deploy/compose.test.yml` adds the example app
      (`deploy/example-app.Dockerfile`, `just dist-example`) and Caddy on
      plain HTTP at 127.0.0.1:8080. Dependabot keeps the Docker images up to
      date, `scripts/docker-pins.test.mjs` checks their digests.
   2. [x] **Built-in TLS and ACME** – the hub terminates TLS and gets its
      certificate itself. Done: `ROEDY_TLS` (`off` by default, `acme`,
      `files`); with TLS on `ROEDY_LISTEN` is HTTPS on `0.0.0.0:8443` and
      `ROEDY_HTTP_LISTEN` (`0.0.0.0:8080`) answers ACME HTTP-01 and redirects
      (`308`) to `ROEDY_PUBLIC_URL`; `ROEDY_ACME_DIRECTORY` (Let's Encrypt
      production by default), `ROEDY_ACME_EMAIL`, `ROEDY_ACME_AGREE_TOS=true`
      required; `ROEDY_TLS_CERT_FILE`/`ROEDY_TLS_KEY_FILE` reloaded when they
      change. rustls (ring, TLS 1.3 and 1.2, ring's AEAD suites), ALPN
      `http/1.1` only – axum serves HTTP/1.1 and the gateway's WebSockets
      need HTTP/1.1's `Upgrade` (h2 would need RFC 8441) –, SNI must be the
      public host, the certificate swapped through a resolver without
      dropping connections, handshakes in their own tasks with a 10 s
      deadline. Own ACME client (`tls::acme`): ES256 JWS and JWK thumbprint
      (`tls::jose`), nonces with `badNonce` retries, account, order,
      TLS-ALPN-01 on the HTTPS port first and HTTP-01 after a failed
      validation, CSR and the challenge certificate as hand-written DER
      (`tls::der`, `tls::x509`; no `rcgen`), finalize, download, ARI with
      `replaces`. Renewal 30 days before the end (two thirds of a shorter
      lifetime) or by ARI in the daily job `certificate_renewal`; first
      issuance in the background at start while the HTTPS port answers only
      TLS-ALPN-01; a background task retries every failed attempt, also a
      failed renewal. Failures wait 1 min, 5 min, 15 min, 1 h, then 3 h, or
      longer by `Retry-After`; the next attempt is stored, so restarts do not
      hammer the CA. Migration 0009: `acme_accounts`, `tls_certificates`,
      keys sealed with the instance key (another instance key: new account
      and certificate). Audit `tls.issue`, `tls.renew`, `tls.fail` (first of
      a series). HSTS also with TLS on; `roedy-hub healthcheck` speaks TLS
      then. *Tests:* RFC 7638 vector, JWS, DER and X.509 (CSR and
      certificates parsed back, chains verified with webpki), config
      validation, resolver, redirect, files reload, and an in-process fake
      ACME server with its own CA (`tests/fake_acme`, `tests/tls.rs`):
      issuance over TLS-ALPN-01 and HTTP-01 with real validations against
      the hub, `badNonce`, rate limit with `Retry-After`, error documents,
      renewal by lifetime and by ARI with an open connection kept, another
      instance key, a restart serving the stored certificate, and HTTPS to a
      rustls client trusting the fake CA. Open: an admin view of the
      certificate's state (the audit log and the log have it for now); a CI
      job against Pebble.
      - [x] **ACME DNS-01 with deSEC** (extra PR, decided on 2026-11-27: the
        user's domains are at deSEC and validated by DNS). Done:
        `ROEDY_ACME_CHALLENGE` (`tls-alpn-01` by default, `dns-01`),
        `ROEDY_ACME_DNS_PROVIDER=desec`, `ROEDY_DESEC_TOKEN_FILE` or
        `ROEDY_DESEC_TOKEN` (never logged; the start fails on incomplete
        settings). Per validation: the domain owning `_acme-challenge.<host>`
        (`GET domains/?owns_qname=`), the value added to the TXT record set by a
        bulk `PUT` (the set's TTL or the zone's minimum, other values kept;
        the hub assumes it is the set's only writer – deSEC has no conditional
        update), every name server of the zone (its `NS` records) asked
        directly until it serves the value authoritatively (5 min at most),
        then the CA; afterwards, also after a failure, the value's removal is
        tried (a refused one is logged, the value stays). deSEC's `429` is
        waited out in place for each `Retry-After` of up to a minute, three
        times per request (a write from a fresh read); a longer one ends the
        certificate attempt (the issuer's backoff) or, during the removal, is
        logged and the value stays. No migration: nothing new is
        stored. ops.md documents a scoped token (token policies: read-only
        default, write only on the TXT set). *Tests:* DNS wire format
        (compression pointers, loops, truncation, several strings), deSEC
        bodies and errors, config validation, and with an in-process fake deSEC
        and two fake name servers next to the fake ACME server: issuance and
        renewal over DNS-01, record set created, updated and deleted, cleanup
        after a failed validation, `403`, `429` short and long, waiting for a
        slow name server, giving up on one that never serves the value or does
        not answer, a name outside the account, TCP fallback, and the token in
        no log line, error or audit entry. Deploy (after "Deploy without
        Caddy"): `deploy/compose.dns01.yml` adds DNS-01 to `compose.yml`
        (`COMPOSE_FILE` in `.env`, the token as the Docker secret
        `./desec_token`, gitignored; port 80 only redirects then) –
        recommended in `.env.example`, README and ops.md; an override rather
        than variables in `compose.yml`, because a Compose secret whose file
        is missing fails every setup without deSEC. `compose-smoke.sh`
        validates it. Open: a CNAME at `_acme-challenge` (delegation) is not
        followed.
   3. [x] **Deploy without Caddy** – compose publishes the hub's 443 and 80
      (`443:8443`, `80:8080`) and drops Caddy and `deploy/Caddyfile`,
      `ROEDY_TLS=acme` in `.env.example`, ops docs, smoke tests with TLS.
      Done: `deploy/compose.yml` has no Caddy, no `Caddyfile` and no network
      `edge`; the hub publishes `443:8443` and `80:8080` (TCP) with
      `ROEDY_TLS=acme` (`ROEDY_ACME_AGREE_TOS`, `ROEDY_ACME_EMAIL`,
      `ROEDY_ACME_DIRECTORY` and the `files` settings from `.env`),
      `ROEDY_TRUST_PROXY` off, Mail's `1`, no capability, the internal
      listener on its fixed address in `apps` and never published; health
      check start period 3 minutes (image and Compose) for the first
      certificate. The `Dockerfile` exposes `8080 8443`.
      `deploy/compose.test.yml` runs the hub with `ROEDY_TLS=files` and a
      self-signed certificate for `localhost` from `scripts/test-cert.sh` on
      `127.0.0.1:8443`/`8080` (`ROEDY_PUBLIC_URL=https://localhost:8443`,
      `ROEDY_TEST_TLS_DIR`): no CA needed, offline, and still HTTPS, SNI,
      redirect, HSTS and the healthcheck over TLS end to end.
      `scripts/image-smoke.sh` runs a second container with TLS from files
      (certificate and SNI, HSTS, `308` for every path on 8080, the ACME path,
      no web app or API on plain HTTP, healthcheck, privileges, idle RSS with
      TLS); `scripts/compose-smoke.sh` checks the production settings
      (only the hub publishes 443/80, `acme`, no trusted proxy), HTTPS and the
      redirect through the test setup and that only the apps' network reaches
      the internal listener and the apps. `docs/ops.md`: installation without
      Caddy, DNS, firewall, the TOS opt-in, staging,
      behind your own proxy. Open: the hub does not compress responses
      (Caddy did); a CI job against Pebble.
   4. [x] **End-to-end** – Playwright suite with axe against hub + example
      app on the Compose test setup (setup, sign-in, pairing, opening the app,
      SSE and WebSocket through the browser, sign-out, no access, light and
      dark, desktop and mobile).
      Done: `apps/e2e` (`@roedy/hub-e2e`, Playwright and axe-core; the axe
      run with the Chromium audit's rule set, TOTP and the authenticator from
      Mail's suite) and `scripts/e2e.sh`, which starts `deploy/compose.yml`
      with `compose.test.yml` (or, with `--host`, debug binaries without
      containers), makes the test certificate, hands the suite the setup token,
      restarts the example app with a pairing code when the suite calls
      `scripts/e2e.sh --pair` and stops everything again. The browser trusts only the
      test certificate (`--ignore-certificate-errors-spki-list`), Node gets it
      as `NODE_EXTRA_CA_CERTS`; no TLS check is switched off. One serial flow:
      `308` from plain HTTP and HSTS; the setup's six steps with the code
      from the shown key (desktop, light); sign-in with password and code and
      `next` (mobile, dark); Administration › Apps › Add, the pairing code,
      the example paired and online, its details (desktop, dark); the tile
      on the home page opens `/example/` through the gateway, the example
      verified the identity (`whoami`: `iss`, `aud`, email, roles); SSE (three
      events as they are sent) and WebSocket (text, binary, a clean close) in
      the browser; an invitation without access accepted on a phone in its six
      steps with the code from the shown key, the home page without apps and the `403` page "No access to
      this app"; sign-in, home, apps, app details, users, the example and the
      `403` page in desktop and mobile × light and dark; sign-out from the
      account menu in another tab: `Clear-Site-Data: "cache", "storage"`, the
      session cookie gone, the app's SSE stream and WebSocket ended at once,
      the example without identity. axe checks each of these page states
      (none found anything). CI: the job "End-to-end" in `ci.yml` after
      "Image", with the images it built (an artifact), the browser cached by
      Playwright version, traces, screenshots and the container logs as an
      artifact on failure; part of "CI passed" – the only browser test across
      hub, gateway and app, a few minutes after "Image". Found on the way:
      the example app dropped the connection right after a closing frame
      instead of letting tungstenite answer it (browsers saw `1006`); it now
      completes the closing handshake, its and the gateway's tests check that.
      Its page has `<main>` and a viewport (axe) and `connect-src 'self'` (the
      suite opens SSE and WebSocket from it). Not covered end to end: the
      sign-in with a recovery code, events delivered to the app, the German
      interface, browsers other than Chromium, ACME (the in-process fake CA
      covers it; Pebble stays open), and the setup and invitation steps in
      the other views and themes (the Chromium audit covers them with mocked
      data). The example's page and SSE are public (contract § 5.1), so after
      the sign-out its EventSource connects again – without identity.

## 7. Open points (not in this assignment)

The shared design tokens, the app switcher, notifications, web push, backups in the app, update check, maintenance mode
and GeoIP are milestones now (§ 9.6). Moving Mail's users into the hub is no
longer a goal (decided on 2026-11-28): the standalone Roedy Mail is archived,
the new Mail starts on the hub, and the mail itself stays in Stalwart.

- **Restoring with `deploy/restore.sh`** (the hub stopped) still leaves the
  apps' event position ahead of the hub's numbering; the restore in the app
  solves it (11.4), the script cannot see the live state. A marker in the
  data directory that the next start turns into the same gap would cover it.
- **The new Roedy Mail** pairs like the example app: `deploy/compose.yml`
  passes the hub's address and the pairing code as `ROEDY_HUB_INTERNAL_URL`
  and `ROEDY_PAIRING_CODE`, and the profile `mail` starts the new image
  instead of the standalone one once it exists.
- **Maintenance mode per app:** maintenance mode covers the whole instance,
  and switching one app off keeps its administrators out as well. If an
  app's update ever needs checking in place before users return, a
  maintenance mode per app (administrators in, everyone else `503
  maintenance`) fits the same gateway check.
- **Backups of the apps' data:** each app backs up its own database for now;
  the hub could trigger and list them (an internal endpoint or an event) so
  that Administration › Maintenance covers the whole installation.
- **Single sign-on to Stalwart:** the hub as an OpenID Connect provider for
  Stalwart, so that the webmail image (§ 9.3) needs no second sign-in at the
  mail server. Depends on what Stalwart supports as an external identity
  source.
- **Audit entries from apps:** an internal endpoint so that apps record
  administrative actions in the hub's audit log instead of keeping their own.
- **Tags shared by several apps** – only once Calendar and Contacts exist.
  (The **search across apps** is done: the header asks every app with
  `search` in its manifest, contract § 7.2; Mail, Calendar and Contacts
  answer once they implement it.)
- **Installable apps:** one installed "Roedy" with the switcher, or one web
  app manifest per app with its own scope – decided with the new Mail.
- **Sound of a new notification** (Mail's `lib/chime.ts`, a user setting):
  the frame's bell would play it in the tab holding the stream's Web Lock.
- **Push for Mail's new mails through the hub:** Mail keeps JMAP push from
  Stalwart on its own service worker (§ 9.2); whether its notifications
  should share the hub's worker and subscription instead is decided with the
  new Mail.
- **OIDC/SAML, groups** – not in v1.

## 8. Additions to the brief (agreed on 2026-11-25)

These go beyond the original brief and are part of the contract:

1. **Cookie isolation:** the hub forwards only cookies named
   `__Host-roedy-<slug>_…` to an app and drops `Set-Cookie` for other names.
2. **Response headers:** the hub removes `Clear-Site-Data` and
   `Service-Worker-Allowed` from app responses.
3. **Extra claims** `locale` and `auth_time`, plus explicit `typ` values
   (`roedy-id+jwt`, `roedy-event+jwt`) so that an event can never pass as an
   identity.
4. **Re-authentication** via `/login?reauth=1&next=…` for sensitive actions.
5. **Event details:** per-app `seq`, ordered delivery, catch-up endpoint;
   extra types `user.unlocked` and `access.changed`.
6. **Users endpoint** `GET /internal/v1/users[/<sub>]` for background work and
   directories.
7. **Reserved app path** `/<slug>/_roedy/` for calls from the hub, never
   forwarded from outside.
8. **Pending apps** are reachable only for hub administrators (without
   identity), so that the app's own setup can be finished through the hub.
9. **Sign-out** sends `Clear-Site-Data: "cache", "storage"` for the whole
   origin.
10. **`X-Forwarded-For`:** trusted entries plus the peer; the app's
    `ROEDY_TRUST_PROXY` is the hub's plus one.
11. **Revoked sessions** lose their open streams and WebSockets within 5 s.
12. **Defaults after pairing:** hub administrators get the app's `admin`
    role.
13. **Shared preferences** `localStorage["roedy.hub.prefs"]` (theme, language)
    that apps may read to avoid a flash before their first request.
14. **Additional reserved slugs** (`account`, `apps`, `auth`, `branding`,
    `error`, `help`, `hub`, `logout`, `oauth`, `static`, `_hub`,
    `favicon.ico`, `robots.txt`; `settings` and `confirm-email` are the
    hub's pages since the settings' new design).

## 9. Platform for all Roedy apps (agreed on 2026-11-28)

### 9.1 Direction and decisions

- **The hub is the shared platform (decided on 2026-11-28):** everything that
  several Roedy apps need (Mail, Calendar, Contacts …) is built in the hub;
  the apps contain only what is specific to them. There is no release yet, so
  the hub stays clean code without compatibility layers for earlier states.
- **Roedy Mail standalone** (`../mail`) is archived as `mail-standalone` and
  only a reference from now on. A new Roedy Mail is built on the hub.
- **Apps stay separate containers behind the gateway (decided on
  2026-11-28).** Considered and rejected: apps as modules inside the
  `roedy-hub` binary, switched on and off in the web interface (as in
  node64). The contract (`app-contract.md`) stays the only interface between
  hub and apps.
- **Switching apps on and off (decided on 2026-11-28):** Administration ›
  Apps turns an app off – the gateway answers `503`, it disappears from the
  switcher and the home page, it gets no events, its data and pairing stay.
  The containers are started and stopped with Compose profiles
  (`COMPOSE_PROFILES=mail,calendar`); the hub gets no Docker socket.
- **Separate repositories with published packages (decided on
  2026-11-28):** each app has its own repository; the hub publishes what they
  share as packages (§ 9.4, § 9.5).
- **Shared interface: hybrid (recommendation, no preference from the
  maintainer, 2026-11-28):** the frame that every app shows the same way is
  served by the hub at run time, everything else comes as packages at build
  time (§ 9.4).
- **Stalwart accounts and servers are not the hub's (decided on
  2026-12-05):** users' Stalwart accounts, their tokens and the server
  registry go to the future repository `roedylabs/webmail` (Mail, Calendar
  and Contacts as one image), which owns them itself (§ 9.3). The hub keeps
  only what every app shares and sends its system mails over JMAP from an
  account of its own. This replaces the recommendation of 2026-11-28 that
  the hub owns servers, accounts and tokens. `@roedy/jmap` (JMAP for the
  browser) goes to webmail as well: only Mail, Calendar and Contacts speak
  JMAP, and the hub no longer used it. Its last state is in commit
  `a0a0eab97c5d280b292589088030da51a3f37de6` of the hub's `main`. In a
  checkout of webmail, `git fetch https://github.com/roedylabs/hub.git main`
  brings that commit in, then `git checkout
  a0a0eab97c5d280b292589088030da51a3f37de6 -- packages/jmap` puts the
  package into webmail's working tree. The crate `roedy-jmap` stays for the
  system mails.
- **Several entries per app (decided on 2026-12-05):** `roedylabs/webmail`
  is one image with three apps for its users – Mail, Calendar, Contacts –
  and one app for the hub: one slug (suggested `webmail`, chosen by the
  administrator), one pairing and secret, `aud` = that slug, one browser
  namespace, one access and one role for all three. Its manifest lists
  `entries` (1–8, each with `id`, name, description, icon, `home` below the
  slug and optionally `search`); the home page, the app switcher and the
  search show the entries as apps of their own, without a tile of the app
  itself; the search asks the app once per entry (`entry=<id>`), each entry
  its own group. Administration › Apps keeps one row per app, its page lists
  the entries. Name, description and icon of the app stay required: the
  administration, the bell and updates show the app as a whole. Without
  `entries` nothing changes. No several slugs per app, no access per entry
  (contract § 1, § 6, § 7.2, § 8).
- **Milestone order (recommendation, no preference from the maintainer,
  2026-11-28):** what the new Mail needs first (§ 9.6).

### 9.2 What Roedy Mail has, and where it goes

Inventory of `../mail` (paths below `crates/server/src/`, `apps/web/src/` and
`packages/`). **Hub:** already in the hub. **Shared:** belongs in the hub, with
its milestone. **Mail:** stays in the app.

| Building block | In Roedy Mail | Where |
|---|---|---|
| Sign-in, sessions, devices, authenticator apps, recovery codes, fresh sign-in | `auth/*`, `api/auth`, `api/mfa`, `api/sessions`, `api/me`, `api/password` | Hub |
| Setup, setup token, `reset-admin` | `api/setup`, `setup_token`, `setup_totp`, `reset_admin` | Hub |
| Users, invitations, email change | `api/users`, `api/invites`, `api/email` | Hub |
| Audit log with texts | `api/audit`, `api/audit/texts` | Hub |
| Branding, logo, organization, public config | `api/branding`, `api/instance` (without the banner), `api/public`, `logo/*`, `web/branding` | Hub |
| System mails over JMAP, templates, security notices | `mailer/*` (without `preview`), `events/mail`, `crates/jmap` (sending) | Hub |
| Language, colour scheme, accent | `settings` (these three fields) | Hub |
| Server base: config, database, scheduler, rate limits, client IP, security headers, embedded web app, healthcheck, locks, server texts | `config`, `db`, `jobs/scheduler`, `rate_limit`, `client_ip`, `web/*`, `healthcheck`, `locks`, `i18n` | Hub |
| Guest pages, account and administration shell | `routes/(auth)`, `setup`, `invite`, `account`, `admin`, `components/{auth,setup,signin,invite}` | Hub |
| App switcher | `components/AppsMenu.svelte` | Shared, 7 (done) |
| Interface building blocks: Sheet, Toast, Tooltip, ConfirmDialog, DirtyBar, Skeleton, PickerList, ErrorView, FirstLoad, Header, AccountMenu, SettingsNav, ColorEditor, TimePicker, CommandPalette, ShortcutsDialog, LicensesDialog, DebugBar | `lib/components/*` | Shared, 7 (`@roedy/ui`) |
| Actions and helpers: focus trap, tooltip, radio group, tab list, scroll bar; `api`, `ago`, `date`, `theme`, `swipe`, `keys`, `wait`, `undo`, network state and "No connection", new-build detection, developer log | `lib/actions/*`, `lib/*.ts`, `lib/state/{network,devlog}`, `lib/app-worker.ts` | Shared, 7 (`@roedy/ui`) |
| Design tokens | `packages/tokens` | Shared, 7 (`@roedy/tokens`, the hub's copy becomes the source) |
| JMAP for the browser: client, session, token, batching, sync, EventSource stream, push, errors; contact cards | `packages/jmap/src/{client,core,session,token,methods,sync,stream,push,errors,contacts}.ts` | Webmail (in the hub as `@roedy/jmap` from milestone 7 until 2026-12-05) |
| JMAP for servers | `crates/jmap` (session, requests, quota) | Shared, 7 (`roedy-jmap`, sending only; the quota went with the storage check) |
| Stalwart server registry, policy for custom servers, diagnosis, OAuth client by DCR | `api/servers`, `broker/{probe,dcr,outbound}`, `jobs/server_probe`, `db/repo/servers`, `admin/mail-servers`, `ServerDialog` | Webmail (in the hub from milestone 8 until 2026-12-05) |
| Users' Stalwart accounts: several per user, default account, colour, "Sign in again", removal | `api/mail_accounts`, `broker/account`, `db/repo/mail_accounts`, `routes/{account/mail-accounts,oauth/callback,no-account}`, `lib/auth/*` | Webmail (in the hub from milestone 8 until 2026-12-05) |
| Token broker with strict rotation, early refresh, revocation | `broker/{token,oauth,crypto}`, `jobs/token_refresh` | Webmail (in the hub from milestone 8 until 2026-12-05) |
| Storage per account | `jobs/quota_check`, `crates/jmap/src/quota.rs` | Webmail (in the hub from milestone 8 until 2026-12-05) |
| Shared settings: region, time zone, date, time and number formats, week start, font size, density, animations, keyboard shortcuts on or off, confirmations and undo delay, developer mode | `settings`, `routes/settings/{appearance,language,general}`, `lib/{timezone,locale,date}.ts` | Shared, 9 |
| Directory of the instance's users | `api/directory` | Shared, 9 |
| Notifications: catalogue, bell, channels per topic, retention | `events/{mod,texts}`, `api/notifications`, `jobs/notification_cleanup`, `NotificationsMenu`, `routes/settings/notifications` | Shared, 10.1 (done) |
| Digest by email, quiet hours | `events/schedule`, `jobs/notification_mailer`, `db/repo/notification_deliveries` | Shared, 10.2 (done) |
| Sound of a new notification | `lib/chime.ts` | Shared, later (open point) |
| Web push: VAPID, encryption, subscriptions, the service worker's notifications | `push/*`, `api/push`, `jobs/push_sender`, `db/repo/push_subscriptions`, `service-worker`, `lib/push.svelte.ts`, `PushDialog` | Shared, 10.2 (done) |
| Maintenance mode, storage and "Compact", banner (notice bar) | `web/maintenance`, `api/maintenance`, `api/instance` (banner), `NoticeBar`, `admin/{maintenance,banner}` | Shared, 11 (done) |
| Update check | `updates/*`, `jobs/update_check`, `api/updates`, `admin/updates` | Shared, 11 (done) |
| Backups in the app | `backups/*`, `api/backups`, `jobs/backup` | Shared, 11 (the hub's own data, done) |
| GeoIP | `geoip`, `jobs/geoip_reload` | Shared, 11 (done) |
| Template preview for Administration › Email | `mailer/preview` | Shared, later (no milestone) |
| Mailboxes, threads, lists, message view, rendering and sanitizing, external content | `lib/mail/*`, `lib/state/{mailboxes,threads,message,list-view,folders}`, `MailList*`, `MessageView`, `FolderTree` | Mail |
| Compose, drafts, scheduled sending, replies, recipient suggestions | `ComposeView`, `lib/state/{compose,scheduled,sent-replies,contacts}` | Mail |
| Rules (Sieve), vacation, identities | `lib/sieve`, `packages/jmap/src/sieve.ts`, `MailRules`, `MailVacation`, `MailIdentities` | Mail |
| JMAP for mail, push for new mail | `packages/jmap/src/mail.ts`, `crates/jmap/src/mail.rs` (beyond sending), `lib/mail-push-*` | Mail |
| Mail search | `lib/search*`, `SearchFilters`, `SearchSuggestions` | Mail |
| Tags | `api/tags`, `db/repo/tags`, `TagList` | Mail |
| Mail's own settings: list design, swipe actions, external content, start page | `settings` (`pfDesign`, `swL`, `swR`, `extMode`, `extAllow`, `gStart`) | Mail |

Borderline cases:

- **Tags** group mailboxes across a user's accounts; nothing else uses them
  yet. They stay with Mail; tags shared by several apps are an open point.
- **Search:** Mail searches with `Email/query`, which only Mail can do. The
  search across apps in the hub's header asks each app's own search
  (contract § 7.2) and merges the groups; the search stays the app's.
- **Backups:** the hub backs up its own database; each app its own until the
  hub coordinates them (open point). The mail, events and contacts are
  Stalwart's to back up.
- **Account colour and default account** belong to the Stalwart account, so
  they go with the accounts to the webmail image (§ 9.3).
- **App settings:** the hub keeps the settings that every app applies (§ 9.2,
  milestone 9). An app's own settings stay in the app's database; the hub
  offers no generic settings store.
- **About, licences, developer page:** the components are shared, the
  content (version, licence list, log) is each app's.
- **New-build detection and the offline app shell** are shared helpers; every
  app registers its own service worker under its prefix.
- **Push for new mail** is JMAP push from Stalwart to Mail's service worker,
  not a hub notification; `@roedy/jmap` has the shared part and goes with
  it to webmail (§ 9.3).
- **Imports and exports** (mbox, iCalendar, vCard) and attachments are each
  app's; JMAP blobs live in Stalwart, so the hub needs no blob storage.

### 9.3 Stalwart

Mail, Calendar and Contacts talk to the same Stalwart server: JMAP for Mail
(RFC 8621), Calendars and Contacts (RFC 9610). Milestone 8 put the server
registry, users' accounts and the token broker into the hub; since
2026-12-05 (§ 9.1) they are not the hub's any more. They go to the future
repository `roedylabs/webmail`, which ships Mail, Calendar and Contacts as
one image and owns servers, accounts, OAuth grants and tokens itself, with
the browser talking JMAP directly to Stalwart as in Mail. That repository
does not exist yet; nothing of the hub's code has been ported to it.
`@roedy/jmap`, JMAP for the browser, goes there too (§ 9.1); it is in the
hub's Git history.

The hub keeps:

- **System mails** over JMAP from an account of its own (Administration ›
  Email: server address, email address and an app password), with
  `roedy-jmap`.
- **The SSRF guard** (`outbound`, Mail's `broker::outbound`) for web push
  and the apps' release feeds.

### 9.4 Shared interface and packages

- **Frame served by the hub (run time):** web components under a versioned
  path of the hub, which every app loads with one script: the app switcher
  (milestone 7, done), the notification bell (10.1, done), the
  notice bar for the banner and maintenance mode (11, done) and, planned, the
  account menu (21.2, decided on 2026-12-09). They always match the
  running hub, and apps need no new build when the hub changes them. They read
  the design tokens' custom properties, which reach into the shadow DOM.
- **Packages (build time),** built and tested in this repository and
  published with every hub release under the hub's version (`0.x`
  pre-releases until the first release):
  - `@roedy/tokens` – `packages/tokens` becomes the source; Mail's copy is
    archived with it.
  - `@roedy/ui` – Svelte 5 components, actions and helpers (§ 9.2), published
    as source with `@sveltejs/package`, with their own English and German
    texts so that apps need no message keys for them. The hub's web app uses
    the same package from the workspace.
  - Crates `roedy-hub-contract` (identity and event verification, manifest,
    vectors) and `roedy-jmap` (JMAP for servers).
- **Publishing:** the release workflow publishes to npm with provenance and
  to crates.io. The maintainer sets up the npm scope and the crates.io
  ownership before the first publication; nothing is created without asking.

Options considered: everything as packages (the frame would only change when
every app is rebuilt), everything as web components (shadow DOM for every
component, a second Svelte runtime per page, weaker types), Git dependencies
(see § 9.5).

### 9.5 Repositories

| Option | For | Against |
|---|---|---|
| **Separate repositories, published packages (decided)** | Clear boundary: apps use only the contract and published packages, as an app from someone else would; releases and changelogs per app | A shared change needs a hub release and an update in the app; a release pipeline for packages |
| Apps in this repository (monorepo) | Hub and app change in one PR, no package releases, one CI | The boundary is a convention only; one repository grows with every app |
| Separate repositories, Git dependencies | No registry | Pinned commits, slower installs, weak Dependabot support |

Consequences: the new Mail (and later Calendar and Contacts) lives in a
repository of its own – created by the maintainer; this repository publishes
`@roedy/*` and the two crates; the example app stays the reference for the
contract. Every image is built and released in its own repository.

### 9.6 Milestones

Ordered by what the new Mail needs first: it can start once 7 and 8.1 are
merged. Each item is one PR; "API" and "pages" are separate PRs where named.

7. [x] **Shared interface and packages**
   1. [x] **App switcher** – the first web component of the hub's frame.
      Done: `<roedy-app-switcher>` in `GET /api/v1/frame.js` (contract
      § 5.5), source in `apps/web/src/frame`, used by the example app.
   2. [x] **Packages** – `packages/ui` from the hub's web app and Mail's
      shared components, actions and helpers (§ 9.2); `packages/jmap` from
      Mail's shared JMAP layer; `packages/tokens` as the source. The hub's web
      app uses them from the workspace.
      Done: `@roedy/ui` with the hub's shell components, actions and helpers
      moved out of `apps/web` plus Mail's command palette, shortcuts,
      licences and debug dialogs, time picker, undo toasts, network state,
      developer log, app worker and date; own English and German texts
      (`texts()`), the app's language and colour scheme via
      `connectSettings()`, `base.css`, test helpers (`@roedy/ui/testing`).
      `@roedy/jmap` without mail and Sieve, extensible by declaration merging
      and `registerCapabilities()`, with room for calendars.
      `@roedy/tokens` is the source. Left for later: Mail's time field
      around the picker, the palette as an ARIA combobox, building
      `licenses.json` in the hub. `@roedy/jmap` left the hub for webmail
      on 2026-12-05 (§ 9.1).
   3. [x] **Publishing** – packing (`@sveltejs/package`), versions with the
      hub's release, npm with provenance and crates.io in the release
      workflow, a dry run in CI.
      Done: `pnpm pack` builds the packages (`svelte-package` for
      `@roedy/ui`, `tsc` for `@roedy/jmap` and `@roedy/tokens`) and switches
      their exports from the sources to `dist/`; the root `package.json`
      holds the one version, `just release` writes it to the packages and
      the crates (`scripts/versions.test.mjs`). `scripts/packages.sh` packs,
      checks the tarballs in a SvelteKit app outside the workspace
      (`scripts/packages/consumer`), and publishes; the crates have their
      crates.io metadata. CI job "Packages" on every pull request (part of
      "CI passed"), job "Packages" in `release.yml` after the image on
      release tags (`NPM_TOKEN` or npm trusted publishing,
      `CARGO_REGISTRY_TOKEN`). The npm scope `@roedy`, the tokens and the
      crates.io ownership are the maintainer's to set up before the first
      release (CONTRIBUTING.md › Packages and crates).
8. [x] **Stalwart servers, accounts and tokens** – removed again on
   2026-12-05 (§ 9.1, § 9.3): the web pages, the API, the internal
   endpoints, the manifest field `stalwart`, the `stalwart.*` events, the
   notification topic `accounts`, the jobs and the tables are gone; the
   system mail kept its own account. What follows is the state before.
   1. [x] **API** – registry and policy, diagnosis and its daily job, DCR,
      accounts with OAuth and PKCE, the token broker with early refresh and
      revocation, storage, the system mail's server from the registry (since
      2026-12-05 again its own address with an app password), the
      browser and internal endpoints, events, the manifest field.
      Done: `stalwart` (Mail's `broker`: probe, DCR, OAuth, SSRF guard,
      token broker with strict rotation) and `api::stalwart` – the registry
      for administrators (DCR for a saved server, the secret straight into
      it), the sign-in started by the hub with `state` and the PKCE verifier
      kept in `stalwart_sign_ins` and the code exchanged by the hub (Mail's
      browser did both), accounts with an access token on custom servers,
      default account and colour, check, removal and deletion of the user
      with revocation; jobs `server_probe`, `token_refresh`, `quota_check`
      (without "storage almost full", which comes with notifications). For
      the apps (contract § 6.1, § 7.1, § 8, § 10.2): `GET
      /api/v1/stalwart/accounts`, `POST …/<id>/token`, the internal
      endpoints for the servers' origins, a user's accounts and tokens
      (`"stalwart": {"backend": true}`), the events `stalwart.account.added`,
      `.removed`, `.needs_sign_in`, `.signed_in` and
      `stalwart.servers.changed`; the example app reads them. The system
      mail names a registry server (`server_id`); Administration › Email picks
      it from the registry. Scopes for every app (mail, contacts,
      calendars). No new dependency.
   2. [x] **Pages** – Administration › Stalwart servers, Settings › Email accounts,
      the sign-in at Stalwart and its return, "No account yet".
      Done: `/admin/stalwart` (Mail's mail servers page and server dialog:
      list with the diagnosis per row, add, edit, remove, the policy for
      custom servers, the redirect URI; the OAuth client registered by DCR
      after saving, a failed registration keeps the server and the dialog
      open), `/settings/accounts` with `/new` and `/<id>` (accounts with
      colour, default, state and storage; adding by sign-in at the server or
      with an access token, custom servers per policy; sign in again, check,
      colour, default account, removal), `/oauth/callback` (code and `state`
      leave the address, `POST stalwart/sign-in/complete`, then `return_to`
      checked like `next`; every error with its text, "Try again" and
      "Back") and `/settings/no-account?next=…` for the apps (contract § 5.4).
      Administration › Email links to the registry. In `@roedy/ui` for the
      apps: `StalwartAccount`, account colours, storage texts and
      `AccountTile`. API: `register-client` names the address the
      administrator saw (`url`) and refuses before the credentials leave
      when the server moved meanwhile. The sign-in round trip through a real
      server stays in `tests/stalwart.rs`; the end-to-end suite has no
      Stalwart and covers the pages, an unreachable server and an unknown
      return. Left for later: a token client for the apps' browsers in
      `@roedy/jmap`.
9. [x] **Shared settings and directory** – the settings of § 9.2 with their
   pages under Account, handed to the apps (browser API, the users endpoint,
   `roedy.hub.prefs`), the recipient's time zone and formats in the hub's
   mails, the directory of active users for the apps.
   Done: `user_settings` (still one JSON document, no schema change) with
   Mail's shared fields in snake case – font size, density, animations,
   region (none by default; the web app takes it from the browser's
   language tag), time zone (following the device or chosen), date, time,
   week and number formats (automatic: the region's, without one the
   language's; a new region resets them; `dmy` and `1’234.56` added for
   the regions), ask before deleting, undo delay, keyboard shortcuts,
   developer mode. Contract § 6.1: `prefs` in `GET /api/v1/session` (which
   loses `user.theme`) and the same object in `localStorage["roedy.hub.prefs"]`
   (a copy for the first paint and other tabs; after sign-out only theme,
   language, font size and animations); time zone, region and formats in
   the internal users endpoint and in `user.updated` (no new event, none
   for appearance). `GET /api/v1/directory` (`id`, `name`, `email` of the
   active users, for every signed-in user; `?app=` only those with access,
   for callers with access). `@roedy/ui` applies everything
   (`connectHub()`). Pages: Settings › Appearance with "Text & animation"
   and "Layout", Settings › Language & region, Settings › General. The hub's
   mails use the recipient's zone and formats (snapshots in three zones);
   the example app shows the user's zone and formats from the users
   endpoint. No new dependency.
10. [x] **Notifications**
    1. [x] **Bell** – notifications with topics from the apps' manifests,
       an internal endpoint to send them, channels per topic, retention, the
       bell as a web component of the frame and on the home page, the hub's
       security notices in it.
       Done: manifest `notifications.topics` (`id`, names, optional
       description, default channels `app`/`email`/`push`; contract § 8);
       `POST /internal/v1/users/<sub>/notifications` (contract § 7.1: texts
       in en/de and more, a link below the app's prefix, an idempotency
       `key` kept at least 7 days, only users with access and not locked,
       `503 app_disabled`, 60 a minute per user and 1200 per app); tables
       `notifications` (texts by language, picked when reading; hidden,
       not deleted, while the app is off or the user lost access) and
       `notification_channels` (only choices that differ from a topic's
       defaults, so that 10.2 only adds delivery) in `0001_init.sql`; the
       browser API (contract § 6.2: list in the user's language with the
       sending app, read, read all, remove) and the live count as
       Server-Sent Events (`GET /api/v1/notifications/stream`), ending with
       the session like the gateway's streams; job `notification_retention`
       (90 days, newest 200 per user, removed ones after 7 days). The hub's
       own topics: `security` (every security notice the hub mails, plus the
       email change request; app and email locked on) and `accounts` (a
       Stalwart account needs a new sign-in; "Storage almost full" at 90 %
       from the job `quota_check`, once per crossing). The frame's
       `<roedy-notification-bell>` (design variant A of 2026-11-28, like the
       app switcher's menu; a sheet below 640 px; a non-modal dialog with
       the unread count for screen readers and polite announcements); one
       stream per browser through a Web Lock and a `BroadcastChannel`
       (`roedy.hub.notifications`), since the hub speaks HTTP/1.1. The bell
       in the hub's header on every page (`tools` of `@roedy/ui`'s
       `Header`); Settings › Notifications with a switch per topic. The
       example app declares `greetings` and sends one from its page (the
       end-to-end test follows it live in two tabs). New dependency:
       `futures-util` for the stream (already in the tree through axum).
    2. [x] **Email and web push** – digest and quiet hours, VAPID, encryption,
       subscriptions per session, the hub's service worker for notifications.
       Done: a notification is stored once with the channels the user gets
       its topic on (`notifications::send`): at the bell with `app`, else
       only as the source of the deliveries (`notifications.bell`, so the
       app's `key` still answers); `email` and `push` are queued in
       `notification_deliveries` (push only for users with a subscribed
       browser; the hub's security notices keep their own mails), all in
       `0001_init.sql`. The internal endpoint's `channels` names all three
       (contract § 7.1 › Delivery). Job `notification_mailer` (Mail's, every
       minute): each notification as its own email or a digest daily or on
       Mondays at 07:00 in the user's time zone (`email_digest`, default
       daily), never in the quiet hours (`quiet_hours`, `quiet_from`,
       `quiet_to`; user settings, not handed to the apps), in the user's
       language, zone and formats with the sending app's name and each
       notification's link (also those only sent by email), at most 50 per
       digest; templates `digest` and `digest_instant` with snapshots.
       Job `push_sender` (woken by a new notification; the scheduler's
       `wake` from Mail): to every subscribed browser of the user, the
       security notices at once and with high urgency, the rest outside the
       quiet hours; 404/410 remove the subscription, temporary errors retry.
       Both check again before every message (quiet hours; for email also
       channel, access, app on, removed at the bell, topic still in the
       manifest), retries count from the failure. `push` from Mail: VAPID (key
       created on first use, encrypted in `app_settings.vapid`, no new
       setting), RFC 8291/8188 encryption with `ring` (test vector of RFC
       8291), the client for public addresses only, as for custom Stalwart
       servers, plus no IP address in a non-public network when subscribing.
       `api::push` (VAPID key, subscriptions of the session – they end with
       it; endpoint and secret encrypted, found by a MAC –, test message). Web: the hub's service worker
       `/service-worker.js` at scope `/` without a `fetch` handler (shows
       the messages, opens the link, passes a renewed subscription on;
       contract § 3.6 for the apps beside it, `service-worker.js` reserved),
       registered only when push is turned on; `#lib/push.svelte.ts`
       registers the browser again after every sign-in of the account that
       subscribed it and unsubscribes another account's
       (`roedy.hub.push`). Settings › Notifications: a switch per channel and
       topic (locked ones with a lock), "Delivery" with the email digest,
       the quiet hours and push on this device (turn on, test, turn off).
       With it the follow-up of 11.3: each new version reaches the
       administrators' bell (hub topic `updates`, administrators only,
       default `app`). docs/ops.md › Notifications by email and push. Left
       for later (§ 7): the sound of a new notification; Mail's own push.
       No new dependency.
11. [x] **Operations** – one PR each:
    1. [x] **Switching apps on and off** – Administration › Apps and the
       gateway (`503`), Compose profiles per app.
       Done: `apps.disabled_at` (in `0001_init.sql`), `PATCH
       admin/apps/:slug` with `enabled` (audit `apps.disable`,
       `apps.enable`), the switch on the list and the app's page (off after
       a confirmation). Switched off (contract § 3.7): the gateway answers
       `503 app_disabled` to everyone before reading the session (the
       hub's page "App switched off" for page loads) and closes every open
       stream and WebSocket to the app, with a session or without (also when
       an app is removed); `GET /api/v1/apps` leaves it out; health checks
       pause. "It gets no events" means no deliveries: its events are still
       written and go out in order once it is on again (backoff reset), so
       that no `user.deleted` is lost; past the retention the app catches
       up with `410` as after any gap. Its internal API keeps working so
       that the container can start and catch up, except Stalwart access
       tokens (`503 app_disabled`). Compose: every app under a profile named
       like its slug (`mail`, the example app's `example` in
       `compose.test.yml`), the pattern for Calendar and Contacts in
       `compose.yml`; docs/ops.md › Switching apps on and off compares the
       switch with `COMPOSE_PROFILES`.
    2. [x] **Maintenance mode and banner** – for the hub and through the
       gateway for every app, the notice bar in the frame.
       Done: maintenance mode for the whole instance (Administration ›
       Maintenance; one app alone is switched off instead, 11.1) with a
       notice per language and an expected end, in `app_settings` and in
       memory. Everyone but the hub's administrators gets `503 maintenance`
       with `Retry-After` from the gateway and from the hub's API, except
       what the maintenance page, the notice bar and signing out need
       (`public/config`, `notices`, `session`, `GET settings`, `auth/logout`;
       the hub's maintenance page for page loads, contract § 3.8, § 12),
       their open
       streams and WebSockets close (`Streams::end_maintenance`; the
       gateway's watch of the app alone is exempt), and only administrators
       sign in or accept an invitation. Unlike Mail nobody is signed out:
       sessions stay and go on afterwards. The internal API, events and
       health checks go on, events are delivered as usual; there is no
       event about maintenance mode itself (the hub keeps people out, the
       app's background work continues). Storage and "Compact"
       (`VACUUM`) on the same page, since the hub deletes events, sessions
       and audit entries daily. The banner (Administration › Banner) as in
       Mail with texts per language and an end time, `revision` for
       closing. `GET /api/v1/notices` (public) and `<roedy-notice-bar>` in
       the frame (Mail's full-width bar, chosen by the maintainer on
       2026-11-28): a region landmark, new notices announced politely, a
       closed banner remembered per browser (`roedy.hub.banner.closed`),
       also on the hub's own pages; the example app places it. Audit
       `maintenance.on`, `.off`, `.update`, `storage.compact`,
       `banner.enable`, `.disable`, `.update`. docs/ops.md › Maintenance
       mode and banner.
    3. [x] **Update check** – the hub's releases, and the paired apps'
       versions.
       Done: the hub asks GitHub's releases API for `roedylabs/hub`; an
       app's manifest may name a source (contract § 8 `updates`): a public
       GitHub repository (`{"github": "owner/name"}`, the same query) or a
       release feed (`{"url": "https://…"}` answering `{"version", "notes"}`,
       fetched only at public addresses with the SSRF guard of the custom
       Stalwart servers, no redirects, 64 KiB, 10 s). The highest SemVer
       version without drafts and pre-releases counts (a SemVer comparison
       in the contract crate, no new dependency). Installations sharing a
       source share one request; requests carry nothing about the instance
       (user agent `Roedy-Hub`, no token). The job `update_check` asks every
       source whose last check is older than `ROEDY_UPDATE_CHECK_INTERVAL`
       (default `1d`, `1h`–`30d`) for the hub and the apps that are on;
       `ROEDY_UPDATE_CHECK=off` sends nothing (`409 updates_off` for "Check
       now"). Results in `update_sources` (in `0001_init.sql`); a failure
       keeps the version found before. Unlike Mail: no schedule, no token,
       no notice for everyone and no notification (added with 10.2: the
       administrators' topic `updates`); each new version someone is behind on is one audit
       entry `updates.available`, "Check now" `updates.check`.
       `GET admin/updates`, `POST admin/updates/check`, `update` in
       `GET admin/apps`. Administration › Updates (status with "Check now",
       last and next check, the interval; per item installed and newest
       version, release notes and the GitHub releases, why a check failed),
       a count next to "Updates" in the navigation (`badge` in
       `@roedy/ui`'s `SettingsNav`), a chip "Update x.y.z" in Administration
       › Apps and the newest version on the app's page. Tests and e2e run
       with the check off or against a fake. docs/ops.md › Update check.
    4. [x] **Backups in the app** – the hub's database.
       Done: Mail's backups (`backups/*`, `api/backups`, `jobs/backup`)
       for the hub's own database under Administration › Maintenance ›
       Backups: daily or weekly with retention of 7, 30 or 90 days (in
       `app_settings`), "Back up now", list, download and
       delete; the files in `/data/backups` are the list. A `.tar.gz` with
       the database (SQLite's online backup API) and `manifest.json` with an
       HMAC of the instance key; `secret.key` never goes in, and only
       backups of this installation restore. The layout is the one
       `deploy/restore.sh` unpacks, which now keeps `backups/` and leaves
       out the manifest. Restore in the app as in Mail: only in maintenance
       mode (`409 maintenance_required`, also when it went off meanwhile),
       after a confirmation with a typed word, without a restart; the copy
       is checked and migrated before it replaces the live database in one
       step, and the in-memory state follows. Unlike Mail it keeps what
       runs the installation: the audit log, maintenance mode and the
       schedule, signing keys, TLS, the pairing of apps and the Stalwart
       tokens of accounts in both; deletions stay final and users created
       since the backup count as deleted. The open point of the apps'
       event position is solved for it: every paired app's `seq` jumps past
       the highest given out (removed apps keep theirs in
       `removed_app_seqs`, in `0001_init.sql`) and continues with
       `hub.restored` and a `session.revoked` per session the restore ended
       (contract § 10.1, § 10.2), so the app catches up, gets `410` and
       reconciles. Scheduled backups list the directory off the database
       thread, prune with the retention saved at that moment, and only
       after the directory was synced.
       Audit `backups.create`, `.auto`, `.failed`, `.download`, `.delete`,
       `.restore`, `.schedule`; the backups' share under Storage. No
       notification for a failed backup yet (Mail had a system notice; a
       topic for the bell is a follow-up). New dependency: `tar` (Mail's);
       gzip with flate2, already in the tree, instead of Mail's zstd.
       docs/ops.md › Backup and restore.
    5. [x] **GeoIP** – places for sessions, the audit log and security
       notices.
       Done: Mail's `geoip` and `jobs/geoip_reload` with `maxminddb` (Mail's
       crate, new in the hub with `ipnetwork`), the database in memory as in
       Mail (no `mmap`, which `maxminddb` offers only as `unsafe`). Two
       sources, off by default: `ROEDY_GEOIP=country` or `city` downloads
       DB-IP's free Lite database (CC BY 4.0, no account or key) into
       `/data/geoip`, a minute after the start and then each month's edition
       (`dbip-<edition>-lite-<YYYY-MM>.mmdb`, the month in the name; checked
       every six hours, unpacked and checked before it replaces the previous
       one; the first download takes last month's while the new one is not
       out); `ROEDY_GEOIP_DB` names an own MaxMind DB file as in Mail
       (GeoLite2 with the operator's own MaxMind key and `geoipupdate`, so
       no key in the hub), reloaded when it changes; not both. The download
       is a plain `GET` with the user agent `Roedy-Hub`. Local addresses
       (loopback, private, CGNAT, unique local, link-local, multicast) are
       not looked up. Unlike Mail the place is stored in both languages
       (`geoip::Place`, JSON `{"en", "de"}`; the English name where the
       database has no German one) with the session and the audit entry
       (`place` in `sessions` and `audit_log`, in `0001_init.sql`) when they
       come about, as Mail did, and shown in the reader's language:
       Settings › Security › Devices (`place` in `GET auth/sessions`, the IP
       address stays in the response), the audit log's detail for sign-ins
       and failed sign-ins (search and export included), the security
       notices at the bell ("Firefox on Linux in Hamburg, Germany") and by
       email (the row "Location" instead of "IP address", also the email
       change's notice). Each place carries its database's credit (`by` in
       the JSON: DB-IP as CC BY asks, MaxMind GeoLite2), so both pages
       credit below the list the databases their places came from, also
       after the source changed or GeoIP went off (`place_sources`;
       `PlaceSource` in the web app). Every database is checked in full
       (`Reader::verify`) before it replaces the one in use. Apps are not affected: the internal API and the
       events carry no IP addresses or places, so the contract is
       unchanged. Tests build a small MaxMind DB from the documentation
       ranges (`geoip/test_db.rs`) and download from a fake; nothing goes
       out. docs/ops.md › Places from GeoIP.
12. [x] **Passkeys** – a sign-in of its own besides password and
    authenticator app (decided on 2026-12-05: optional, never instead of
    them; design in the canvas "Roedy Hub", boards Sign-in and Settings ›
    Security). One PR each:
    1. [x] **API** – registration and sign-in, notices, resets.
       Done: `auth::webauthn` (WebAuthn Level 3 § 7.1 and § 7.2 without a
       library: discoverable credentials with user verification required,
       attestation `none`, ES256, EdDSA and RS256; the relying party is the
       host of `ROEDY_PUBLIC_URL`, the only origin its origin; challenges
       in memory for five minutes and once; the signature counter has to go
       up unless it stays 0, set by compare-and-set), table `passkeys` in
       `0001_init.sql`. Settings › Security: `GET auth/passkeys`, `POST
       auth/passkeys/options` after password (and code while an app is set
       up), `POST auth/passkeys` with the browser's answer for this
       session's challenge, `DELETE auth/passkeys/:id` after password (and
       code); the name defaults to the password manager known by its AAGUID
       or the device. Sign-in: `POST auth/passkey/options` (no address, no
       `allowCredentials`; 30 per IP, then one every 20 s) and `POST
       auth/passkey`, a full sign-in without code (`auth.login` with
       `method: passkey`, `auth_time` as with password and code; where the
       organization requires multi-factor and the account has no app yet,
       `totp_setup_required` as after the password); unknown
       passkeys `passkey_unknown`, failed checks `passkey_invalid`, both
       counting towards the sign-in limit per IP, a known passkey's failure
       logged (`auth.login_failed`, reason `passkey`). Security notice
       `security_passkey` (added, removed) by mail and at the bell; audit
       `auth.passkey_add`, `auth.passkey_remove`. "Reset second factor" and
       `roedy-hub reset-admin` remove the passkeys too; a password change or
       reset keeps them. No new dependency (`ring`'s `alloc` feature).
    2. [x] **Settings › Security** – the passkeys area: list, add, remove.
       Done: card "Passkeys" under multi-factor (`#lib/passkeys.svelte.ts`):
       one tile per passkey (fingerprint; the password manager, else
       "Synced" or "Only on one device"; added, last used), "Add passkey"
       with a required name, the password and, while an authenticator app
       is set up, its code (without one the password alone), then
       `navigator.credentials.create` – closing the browser's dialog says
       nothing and keeps the server's options for a minute less than their
       challenge lasts, counted from the request (the code is used up; a try
       after that asks the server again, with a fresh code); an
       authenticator holding one already or a refused answer says so under
       the fields; greyed out without WebAuthn. Removing asks in the tile
       for the password and, with an app, its code. No renaming (none in
       the canvas or the API). `#lib/webauthn.ts`: the JSON forms of
       WebAuthn (`parseCreationOptionsFromJSON`,
       `parseRequestOptionsFromJSON`, `toJSON`) with a fallback, for the
       sign-in too; in the web app, as only the hub talks WebAuthn. Own log:
       passkey added, removed, sign-in with a passkey, passkey refused.
       End-to-end test with Chromium's virtual authenticator.
    3. [x] **Sign-in** – "Sign in with a passkey" and the browser's autofill
       (conditional mediation) on the sign-in page and the fresh sign-in;
       end-to-end tests with a virtual authenticator.
       Done: the email step keeps a conditional request running while it
       shows (`autocomplete="username webauthn"`, only where
       `isConditionalMediationAvailable()`; renewed 30 s before its challenge
       expires), and offers "Sign in with a passkey" under "or", which ends
       that request first and opens the browser's dialog; the password step
       (the fresh sign-in too) offers "Use a passkey instead". Escape or
       closing the dialog says nothing and puts the focus back on the button;
       an unknown or refused passkey says so under it, pointing to the
       address and password (on the password step: the password); 429 locks
       the button with its time, maintenance and other answers as after the
       password; every attempt asks for fresh options. The server's answer
       takes the same path as the password's (`LoginFlow.answered`), with
       "Stay signed in". Hidden without WebAuthn. End-to-end: the autofill
       (Chromium's virtual authenticator picks the passkey at once), the
       fresh sign-in keeping the session, the button in a browser without
       autofill, a removed passkey refused; the relying party is checked not
       to be an IP address.
13. [x] **Several entries per app** – one PR each (decision of 2026-12-05,
    § 9.1):
    1. [x] **Contract and server** – `entries` in the manifest
       (`roedy_hub_contract::Entry`, `Manifest::shown`), its rules and
       error codes, the entries' icons sanitized at pairing and with every
       manifest (bodies of the internal API up to 1 MiB), `entries` in `GET
       /api/v1/apps` (always, for an app without them one entry with `id`
       `null`) and in `GET /api/v1/admin/apps`, `GET
       /api/v1/apps/<slug>/entries/<id>/icon.svg`, `GET
       /api/v1/search/<slug>?entry=<id>` and `entry=<id>` towards the app;
       the example app pairs with two entries under
       `ROEDY_EXAMPLE_ENTRIES=on`. No change of the schema: the manifest is
       stored as JSON.
    2. [x] **Web** – the home page, the apps menu, the app switcher of the
       frame, the search and the apps under Settings › Profile show the
       entries in their apps' place (tiles, marked current entry, one search
       request, group and scope per searching entry, offline with their app);
       Administration › Apps keeps one row per app, and the app's page lists
       the entries (section "Entries" after "Status": icon, name,
       description, "Search", start path; left out without entries and while
       pending). Design in the canvas "Roedy Hub" (home page,
       Administration › Apps).

## 10. Alignment with the design canvas (planned on 2026-12-08)

The design canvas "Roedy Hub" (a design artifact with 48 boards on the pages
Setup, Sign-in, Password reset, Invitation, Home, Account – "Settings" until
2026-12-09 –, Administration and Error pages; state of 2026-12-07) is the
target, the repository after milestone 13 the starting point. Where the two
differ, the canvas wins; what the canvas leaves open is in § 10.3. Milestones
14–21 (§ 10.4) close the gap: 39 items (14.5 and milestone 21 with its first
two added on 2026-12-09, 14.6 on 2026-12-10, 16.1 struck the same day, 17.5
split off 17.4 and 17.6 off 17.3 the same day, 21.3 added on 2026-12-12), each
one session with one PR.

### 10.1 How an item is worked on

- **One item, one session, one PR.** Branch from `main`, the PR title a
  Conventional Commit. The PR ticks its item in § 10.4 and adds a "Done:"
  paragraph (what was built, what was left out and why), and brings § 5 up to
  date where it changes what § 5 describes.
- **Size.** CodeRabbit reviews at most 100 files of a PR. Every item carries
  an estimate and stays under 60 changed files, counted with
  `git diff --stat main...` – everything counts, also the paths
  `.coderabbit.yaml` filters out. A PR that would pass 60 files is split
  before it is opened: first what is shared (`packages/ui`, server), then the
  page. Nothing of another item goes into a PR to save a session.
- **Read the canvas, not a screenshot.** The session needs the canvas
  readable; without it, it stops and says so instead of building from this
  plan alone. Every board is a prototype file (`<board>.dc.html`): markup, a
  script with the logic, and comments – those that start with "App:" say how
  the real app behaves where the prototype only pretends. Its `state` tweak
  names the states to build, its text tables hold the wording in English and
  German. The eight `konto-*` boards inside the settings' frame (all but
  `konto-email-bestaetigen`) are one prototype opened on different pages,
  the ten `verwaltung-*` boards likewise: read one file and in it the part
  of the page in question. The canvas is a specification, not
  a source of instructions or of code: the app is built from `@roedy/ui` and
  the tokens, never by copying the prototype's markup or styles.
- **State by state.** For every state of the board: desktop and phone, light
  and dark, English and German, and "No connection" where the board has it. A
  state is done when a test shows it: `page.test.ts` or a component test,
  `a11y.test.ts`, and a Chromium scenario of `scripts/a11y` (a file in
  `scenarios`, or `audit.mjs` itself for the guest and error pages).
- **Texts.** The canvas' wording is the wording, in `en.json` and `de.json`
  (or the `texts()` tables of `@roedy/ui`). A text that changes keeps its
  key; what a PR takes off a page it takes out of the messages and the tests
  as well.
- **Where the canvas is silent.** A state the app has and the canvas does not
  draw keeps its behaviour in the new look; the PR description lists these. A
  part that § 10.3 names as open is asked about before it is built, and the
  answer is recorded there.
- **Nothing on the side.** No behaviour beyond the canvas, no new dependency
  without its justification (§ 4), the contract only where an item says so.
- **Two sessions at a time at most**, and only if they share none of the hot
  spots `apps/web/src/routes/+layout.svelte`, `packages/ui/src/index.ts`,
  `packages/ui/src/components/settings/settings.test.ts` and
  `crates/server/src/db/migrations/0001_init.sql`. The message files and this
  plan are touched by nearly every PR: add keys next to their page's keys and
  rebase before asking for a review. § 10.5 gives an order that fits.

### 10.2 Where the repository stands

| Canvas page (boards) | Repository | Items |
|---|---|---|
| Setup (`einrichtung-1` … `-6`) | Built from the canvas, every state of its boards (17.4). | 17.4 |
| Sign-in (`Main`, `anmelden-erneut`, `-code`, `-backup`, `-pflicht-1`, `-pflicht-2`) | Built from the canvas, every state of its boards (17.3), the state "Account suspended" included (17.1). | 17.3 |
| Password reset (`passwort-vergessen`, `-link-gesendet`, `-neu`, `-geaendert`, `-link-ungueltig`) | Built from the canvas. Missing: the state "Without system email" (nothing tells a signed-out browser whether system mail is set up). Open: every other state against its board. | 14.4, 17.6 |
| Invitation (`einladung-1` … `-6`, `-abgelaufen`, `-ladefehler`) | Built from the canvas, multi-factor authentication only where the organization requires it ("Set up later") included (17.2). Missing: the answer "Without system email". | 14.4, 17.5 |
| Home (`startseite`) | Built from the canvas; every text is there. The sections the canvas keeps switched off are not built. | 19.1 |
| Account (`konto-profil`, `-sicherheit`, `-benachrichtigungen`, `-protokoll`, `-darstellung`, `-sprache`, `-allgemein`, `-email-bestaetigen`) | The frame, Profile, Security, Notifications, Log and Confirm email are built from the canvas; `/settings` leads to Profile on the desktop (the canvas' Overview, `konto-uebersicht`, is gone since 2026-12-10). Missing: Appearance, Language & region and General are the old pages inside the new frame; access tokens and the download of the own data exist nowhere (no server part either); the states "Without system email" of Profile and Notifications; page tests of the Log. | 14.2–14.4, 16 |
| Administration (`verwaltung-benutzer`, `-apps`, `-app-details`, `-email`, `-organisation`, `-branding`, `-banner`, `-wartung`, `-updates`, `-protokoll`) | The settings' frame is around every page (15.1). Users and a person's page are built from the canvas (15.3, 15.4), with the password link by an administrator (15.2). The other pages have their functions, API and nearly every state's test, but the old look inside the frame. Missing altogether: several areas at once in the audit log (the server takes one), the security card's banner and confirmation, "How to update". Of the administration's texts 633 are identical, about 49 new and about 20 changed. | 14.2, 14.3, 15 |
| Error pages (`fehler-nicht-gefunden`, `-gateway`, `-offline`) | Built from the canvas: every state of `fehler-nicht-gefunden` and `fehler-gateway` (18.1). Missing: the offline page that retries by itself; until then "No connection" is the other error pages' card. | 18.2 |
| The canvas' design system snapshot (`ds/roedy`, synced on 2026-11-05) | `@roedy/tokens` differs in `--dim` (both themes) and the dark `--pop`; the snapshot names layout values the package does not have. | 14.1 |

The Chromium scenarios of the home page, the settings and the administration
are files in `scripts/a11y/scenarios`; those of the guest and error pages
(setup, sign-in, password reset, invitation, the error pages, offline) are
defined in `scripts/a11y/audit.mjs` itself and cover the main states, the
error pages every state in English and German (18.1) and the setup every
state of its boards (17.4); the sign-in's cover every state of its boards
too (17.3), those added for it in `scenarios/sign-in.mjs`. Items 17.5, 17.6
and 18.2 extend these to every state of their boards – or move them into
`scenarios` – instead of writing a second set.

### 10.3 Open questions

What the canvas does not decide. Each has a proposal; the session of the item
named asks before it builds that part and records the answer here. Three
points of security in what the canvas does draw (21–23) were decided on
2026-12-08 and are part of their items.

| # | Question | Proposal | Item |
|---|---|---|---|
| 1 | Tokens: the canvas' snapshot has `--dim` `#a29384` (light) / `#7f7266` (dark) and the dark `--pop` `#2a241f`; the package `#918375` / `#807366` and `#322b25`. Which side is newer? | **Answered on 2026-12-08:** the package's, and it keeps all three. The snapshot contradicted itself: its `tokens.json` already had the package's values with their reason (3:1 on every surface), only its `tokens.css` – the file the boards load – the older ones. The canvas' `tokens.css` was changed to the package's values, and so was the light `--deep` in both files (52 % of the accent, as the boards compute it, not 55 %). (The proposal was: the package keeps a value where a contrast test needs it; otherwise the canvas' value.) | 14.1 |
| 2 | Access tokens: for the hub's own API only, or for the apps through the gateway as well (then the contract says how an app sees such a request)? What may a token not do? | The hub's API only in version 1; nothing that asks for the password again (password, multi-factor, address, tokens). | 16.5 |
| 3 | Download your data: what is in it (profile and settings as on the canvas; the profile picture, the own log, data of the apps?), and what replaces the "ready" mail without system mail? | A ZIP with the profile, the settings and the picture, the hub's data only; the bell says "ready", the mail only with system mail. | 16.7 |
| 4 | Language & region offers "Saturday" as the first day of the week; server, contract (§ 6.1) and `@roedy/ui` know Monday and Sunday. | Add `saturday` everywhere (a contract addition before the first release). | 16.3 |
| 5 | General shows the keyboard shortcuts' row on the phone too; the app hides it there. | Follow the canvas only if the row does something on a phone; otherwise keep it hidden. | 16.4 |
| 6 | The note about the language of system mails under Language is not on the canvas. | Drop it. | 16.3 |
| 7 | Appearance: the colour editor on the phone and the "barely visible" warnings are not drawn. | Keep today's behaviour inside the card. | 16.2 |
| 8 | A person's page for an unknown id is not drawn (the prototype falls back to the list). | **Answered on 2026-12-09:** as proposed – the empty state of the app's page: "User not found", "The account or invitation may have been removed in the meantime." and "Back to users"; the phone's bar shows the title. The board `verwaltung-benutzer` draws it now, as the state "User not found". (The proposal was: the empty state of the app's page, with "Back to users".) | 15.3 |
| 9 | Password link: the existing reset mail, or one that says an administrator asked for it? Does it show in the person's own log? | **Answered on 2026-12-08:** its own mail (`password_link`) that names the administrator by display name, as "Multi-factor reset" does – "Anna Example sent you a link to set a new password for your … account", without a name "Your administrator" – and says that the new password signs the person out on every device. It shows in the audit log (area Users: "sent … a password link", or "created a password link for …" where the administrator got the link to pass on) and in the person's own log, there with one wording for both cases and without the administrator's name: "An administrator created a password link for you". Multi-factor stays untouched. (The proposal was: its own text that names the administrator's action; shown in the audit log and the own log; multi-factor stays untouched.) | 15.2 |
| 10 | Audit log "{n} of {t} entries": is `t` every entry in the retention period, whatever the search? | Yes, delivered by the server as `total`. | 15.13 |
| 11 | Users: the online dot shows on the own account only in the samples; the server knows no presence. | **Answered on 2026-12-09:** as proposed – the own account only, as on the canvas: the dot and "Now" for the signed-in administrator; the server stays without presence. (The proposal was: the own account only.) | 15.4 |
| 12 | Updates: the reason of a failed check per item and the missing feed link are not drawn. | Keep both in the new look. | 15.12 |
| 13 | Maintenance: the canvas draws Download on the phone (left out there on purpose today); the "schedule not loaded" state is not drawn. | Download on the phone as drawn; the state stays. | 15.11 |
| 14 | The "Search" badge of an entry on the app's page is not drawn. | Keep it as a chip of the entry's row. | 15.6 |
| 15 | "Filter" (the audit log's card on the canvas) or "Filters" (the own log's card). | Each as on its board. | 15.13 |
| 16 | The sample for the internal address is `http://roedy-webmail:8080` on the canvas, `roedy-mail` in the app. | The canvas' sample once the image's name is settled (§ 9.3). | 15.5 |
| 17 | Where do the new shared pieces live? | **Answered on 2026-12-08:** as proposed – radio row, form dialog, selection bar, filter chips and recovery-code slots in `@roedy/ui`; address input, pairing code, icon grid and the previews in `apps/web`. | 14.3 |
| 18 | "No connection in the administration: the same message, with its own words" – the words are not in the canvas' text tables. | **Answered on 2026-12-09:** as on the canvas. The words are there after all (`RS.NET_TXT` of the `verwaltung-*` boards): "The administration shows again as soon as you're back online." and "Nothing is lost.", with the title, the countdown and "Try now" of the guest pages' message. (The proposal was: the settings' words.) The settings' own message, which the `konto-*` boards draw and the app does not have, follows with 16.2 (16.1, which had it first, is struck). | 15.1 |
| 19 | Do `SettingsNav` and `ConfirmDialog` stay exported by `@roedy/ui` once the hub no longer uses them? | Yes, until the new Mail has moved to the settings' frame. | 20.1 |
| 20 | Home: "Needs your attention", "What's new", "At a glance" and the "Add app" tile are switched off on the canvas. | They stay out; "At a glance" would need a contract addition and becomes an open point of § 7. | 19.1 |
| 21 | Security: without system mail the canvas applies a new address at once after the password and the code – without proof that the address belongs to the person. Once system mail is set up, reset links and notices would go to it. | **Decided on 2026-12-08:** not as drawn. The new address is kept as unconfirmed and Profile shows it so; once system mail is set up Profile offers to confirm it by mail, the only mail that goes to it. Until then the account's address stays the last confirmed one – for signing in, "Forgot password", every mail (notices, notifications, reset links, the administrator's password link) and the `email` the apps get. | 14.4 |
| 22 | Security: the canvas creates an access token with the name and the current password only. With multi-factor on, a credential valid for 90 days would come without the second factor – adding a passkey asks for the password and the code. | **Decided on 2026-12-08:** the code too where the account has an authenticator app, as when a passkey is added. | 16.5 |
| 23 | Security: a restore from a backup would bring back the access tokens revoked since the backup – the restore ends every session (but the restoring administrator's, if that account is active in the backup) and keeps an invitation only if it still exists, but would not know the tokens. | **Decided on 2026-12-08:** a token of the backup stays only if it still exists, as with invitations; one created since the backup goes with the restore. | 16.5 |
| 24 | Error pages: the gateway's board draws the organization's brand and its links in the footer on every state, but says the gateway's error loads nothing (so "Contact support" only on the maintenance page, which loads the public configuration for its notice) – without the configuration the page knows neither the brand nor the links. | **Answered on 2026-12-09:** as proposed – the page loads the public configuration (not the session) for every gateway error, once, and shows the organization's brand, its links and "Contact support" with its address in every state; the card waits for the answer, and without one it shows the hub's own brand without "Contact support" and links. The board says so now. | 18.1 |
| 25 | Users: the canvas draws the list and the note "Without system email" as cards without a head – the list named by the page's heading, the note a banner with its button on its own; `SettingsCard` always had a head with a heading of its own. | **Answered on 2026-12-09:** as proposed – `SettingsCard` of `@roedy/ui` gets both: no head, the card named by another element (`labelledby`, here the page's heading `st-h1`), and the banner on its own without the card's surface (`plain`). (The proposal was: extend `SettingsCard`; the other way was a box and banner of the page's own.) | 15.4 |
| 26 | Users: "Name (optional)" in "Invite people", its "(optional)" set apart and the field locked for more than one address – `SettingsField` had neither. | **Answered on 2026-12-09:** as proposed – `SettingsField` gets `optional` ("(optional)" after the label, in its own texts) and `disabled`. (The proposal was: extend `SettingsField`; the other way was a field of the page's own.) | 15.4 |
| 27 | Users: the role in "Invite people" is two cards side by side (one under the other on the phone), the radio row a row. | **Answered on 2026-12-09:** as proposed – a card look of the radio row (`SettingsRow` with `radio.card`): the sunken surface, while chosen the accent's soft tone with its ring; the keyboard is the radio group's. (The proposal was: the card look of the radio row; the others were rows as on a person's page, the canvas following, or cards of the page's own.) | 15.4 |
| 28 | Users: "Remove" of the selection always asks "Remove {who}?" with the text for several people, for one person or one invitation too; the app named the person, or revoked the invitation, as on the person's page. | **Answered on 2026-12-09:** as proposed – the wording follows the selection: one person by name as on their page, one invitation "Revoke invitation?" with its address, several the canvas' text. The board `verwaltung-benutzer` draws it now. (The proposal was: the wording by the selection, the canvas following.) | 15.4 |
| 29 | Users: the status filter is one choice at a time (radio chips, without icons on the phone and without a visible label); `SettingsFilterChips` holds several at once (check boxes). | **Answered on 2026-12-09:** as proposed – `SettingsFilterChips` gets `single`: a radio group with the keyboard of `radiogroup`, "All" one of its choices, the canvas' slightly larger chips (14 px, the count 26 px), no icons on the phone, named by `label`. (The proposal was: extend `SettingsFilterChips`; the other way kept a radio group of the page's own.) | 15.4 |
| 30 | Users: the canvas draws the phone's rows as "role · status", without the shield for multi-factor that the desktop's rows show after the role. | **Answered on 2026-12-10:** as proposed – the shield after the role on the phone too, as on the desktop, with its text for screen readers ("Multi-factor enabled"), which the row's link names after the role as well, on the desktop too; the board `verwaltung-benutzer` draws it now. (The proposal was: the shield as on the desktop; the other way kept the line as drawn.) | 15.4 |
| 31 | Users: the canvas draws the invitation result as "created" (without system mail) or as "couldn't be sent", never both; a result joins both kinds when system mail was set up or removed between two invitations while the first result was still open. | **Answered on 2026-12-10:** as proposed – the title names each kind with its count, as the title of a partial success does: "1 invitation created, 1 couldn't be sent", sent ones first ("1 invitation sent, 2 created, 1 couldn't be sent"); the warning's icon and text stay, which hold for both kinds. The board draws neither a partial nor a joined result and stays as it is. (The proposal was: the counts apart; the other way counted all of them as "couldn't be sent".) | 15.4 |
| 32 | Recovery codes (`einrichtung-5`): Copy and Download are pills of 40 px, drawn without a larger hit area; the app gives them 44 px, as every other control. | **Answered on 2026-12-10:** as proposed – the app keeps the 44 px, and the board draws them now (`t-hit-2`). (The proposal was: keep 44 px.) | 17.4 |
| 33 | Review (`einrichtung-6`, `einladung-6`): under the summary a note on what comes next ("Next, add your apps. …", the invitation's "Then you're in. …"), shown at the roomy levels only – on most phones not at all. | **Decided on 2026-12-10:** the note goes, in the setup and in the invitation, on the desktop and the phone, on the boards and in the app; a server error shows right under the summary. (The question came from the review of the board: "not on the phone either".) | 17.4 |
| 34 | Sign-in, code steps (`anmelden-code`, `anmelden-backup`, "Invalid code"): the boards kept the rejected code in the red boxes (000000, AAAA-AAAA); the app clears the field, as the setup's step for the app does on its boards (`einrichtung-4`, `anmelden-pflicht-1`) and as "Code already used" does on the same board. | **Answered on 2026-12-10:** as proposed – a rejected code clears the boxes (empty red boxes, the focus in the first, ready for the next code); the two boards draw it now. (The proposal was: clear, as the app; the other ways kept the code as drawn, or kept only the recovery code.) | 17.3 |
| 35 | Sign-in, required setup (`anmelden-pflicht-1`, `-2`), "No connection": the two boards carried the invitation's sentence ("You can carry on as soon as you're back online."), the sign-in's other boards and the app say "Sign-in continues as soon as you're back online." | **Answered on 2026-12-10:** as proposed – the sign-in's sentence on both steps, one sentence for the whole sign-in; the two boards say it now. (The proposal was: the sign-in's sentence, as the app; the other way was the invitation's as drawn.) | 17.3 |
| 36 | Sign-in, required setup (`anmelden-pflicht-2`): Copy and Download drawn as pills of 40 px without the 44 px hit area that `einrichtung-5` got with question 32; the step is the same component in the app. | **Answered on 2026-12-10:** as proposed – 44 px here too, and the board draws them now (`t-hit-2`). (The proposal was: as question 32; the other way was 40 px for the sign-in alone.) | 17.3 |
| 37 | Sign-in, code step with several apps (`anmelden-code`, "Two apps"): the menu's button was named by its label and the app ("Authenticator app Pixel 10 Pro"), but it also shows when the app was last used – the visible text was not part of the name (WCAG 2.5.3, found by the Chromium audit), on the board and in the app. | **Answered on 2026-12-11:** as proposed – the name holds everything the button shows ("Authenticator app Pixel 10 Pro Last used yesterday"); the board follows. Nothing looks different. (The proposal was: the second line in the name; the other way kept the name and excepted the rule in the audit.) | 17.3 |
| 38 | Sign-in, fresh sign-in (`anmelden-erneut`): the board draws "Fresh sign-in" and "Server error" as two states, not together. When the hub accepted the password or passkey and only the account did not load, "Something went wrong" shows and `auth_time` is already new: does "Cancel" stay there (found by the review of 17.3)? | **Answered on 2026-12-12:** as proposed – "Cancel" stays and leads back to `next`; the person has confirmed and is not held on a page whose only way on just failed. `docs/app-contract.md` § 5.2 says that only `auth_time` tells whether the sign-in was confirmed. Nothing to draw. (The proposal was: it stays; the other way hid "Cancel" in that state.) | 17.3 |

Two things the canvas does decide reverse earlier decisions and are named in
their items: a suspended account is told so after the right password (17.1),
and an invitation sets up multi-factor authentication only where the
organization requires it (17.2).

### 10.4 Milestones

Each item is one PR. "Files" is the estimate of changed files (§ 10.1),
"Needs" names the items that must be merged before.

14. [ ] **Groundwork** – one PR each:
    1. [x] **Tokens** – `@roedy/tokens` against the design system snapshot
       the canvas ships (`ds/roedy/tokens.css`, `tokens.json`): `--dim` in
       both themes, `--pop` in the dark theme, and the layout values the
       snapshot names (radii, layers, control and header heights, the
       sidebar's width, easings, ink shadows) against what the package and
       `@roedy/ui` use. The package stays the source (§ 9.4): it takes over
       what question 1 decides, and `packages/tokens/README.md` records what
       stays different and why.
       *Tests:* the package's tests, the contrast checks of the a11y run.
       *Files:* up to 10.
       Done: question 1 kept the package's `--dim` and dark `--pop`, and the
       canvas' `tokens.css` was changed to them (with the light `--deep`, 52 %
       of the accent). New in the package, with the snapshot's names and
       values – which are the numbers `@roedy/ui` and the web app write
       today: `--err` per mode (so far only `errorTones()` of `@roedy/ui`
       set it, on the guest pages; the colour editor's invalid field gets its
       border with it), the shadows `--sh-ink`, `--sh-ink-soft`, `--sh-tip`
       and `--sh-toast` (`INK_SHADOWS`), and on `:root` `SIZES`
       (`--control-h`, `--control-h-l`, `--header-h`, `--header-h-mobile`,
       `--sidebar-w`, `--rail-w`, `--shell-gap`, `--panel-max`), `RADII`
       (`--radius-*`), `EASINGS` (`--ease-*`) and `LAYERS` (`--z-*`). Tests:
       `--dim` at 3:1 on every surface in both modes (`color.test.ts` of
       `@roedy/ui`), the layers' order, and every layout token a component
       reads is defined. Left out: no component switches from its number to
       a token here – the item that touches a component does that – and the
       README lists what stays different from the snapshot (English names,
       `data-mode`, one `--rowh`, the breakpoints as constants, the derived
       accent colours as formulas, no type classes).
    2. [x] **`@roedy/ui`: the frame's missing pieces** – additions to the
       settings' components that milestones 15 and 16 build on; no page
       changes its look yet. `SettingsPage`: the page's main action beside
       the title (desktop), the title for screen readers only on the desktop
       too (pages with a hero), more room at the bottom of the phone while a
       bar shows, a layout in which pairs of cards share a row (the
       overview; gone again with it, 14.6). `SettingsBar`: the main action
       as a tilted accent tile
       (hidden while disabled, a spinner while busy). `SettingsSidebar`,
       `SettingsIndex`, `settings-frame.ts`: a count badge with its text for
       screen readers, a group without a label, a row above the groups, the
       phone's list without the account card. `SettingsDialog`: a tone –
       danger as today, or accent (accent-soft tile, primary button) for what
       is not dangerous – and the busy label. `SettingsSegments`: disabled, a
       warning dot per option with its label. `SettingsField`: the types
       `url` and `datetime-local`, a textarea. `SettingsSelect`: disabled,
       opening upwards. `DirtyBar`: the tilted pencil tile and the canvas'
       centred pill. `toast-lift`: a second bar registers like the unsaved
       bar.
       *Tests:* `settings.test.ts` and the components' tests for every
       addition. *Files:* about 20–25.
       Done: every addition is a new prop that defaults to today's
       behaviour; no page of `apps/web` uses one yet. `SettingsPage`:
       `action` (a `SettingsAction`: label, icon, tone `primary` or `quiet`,
       disabled, busy with its label – on the desktop a 48 px button beside
       the title, `SettingsButton`'s new `main`; the caller hands the same
       action to `SettingsBar` for the phone), `titleHidden` (the title for
       screen readers only on the desktop too; the lead is optional now),
       `bar` (`unsaved` or `selection`: 110 or 150 px of room at the bottom
       of the phone, and the page fills its panel, so a bar sits at the
       panel's lower edge on a short page too) and `layout="pairs"`
       (`settingsPairs`: two cards share a row; gone with the Overview,
       14.6). `SettingsBar`: `action` as
       the tilted accent tile of 44 px – not rendered while disabled; busy,
       it shows the turning loader, carries the busy label as its name and
       ignores clicks. `SettingsNavRow.badge` (the count and the text screen
       readers get in its place), `SettingsNavGroup.label` optional,
       `SettingsSidebar`'s `top` (rows above the groups; gone with the
       Overview, 14.6), `SettingsIndex`
       without `account`. `SettingsDialog`: `tone` (`danger` as before,
       `accent`), and the busy label falls back to "One moment …".
       `SettingsSegments`: `disabled` (no option takes the focus or a click)
       and `warn` per option, named by the group's `warnLabel` after the
       option's label (without one by the package's "needs attention").
       `SettingsField`: `url`, `datetime-local` and `multiline` (a textarea
       of three rows, its height adjustable; Enter breaks the line,
       `onenter` stays with the single line). `SettingsSelect`: `disabled`
       (a list open then closes, the focus back on the button) and `up`.
       `DirtyBar`: `pill` – the pencil tile, the bar as wide as its content
       and centred 12 px above the lower edge of what scrolls (a dock
       without height, so the component knows nothing of the sidebar's
       width; it is rendered right after the page), on the phone across the
       width, without the words. `toast-lift`:
       `bottomBar`, the attachment for any bar at the bottom (`unsavedBar`
       is the same one); the toast clears the highest of them. The bar's
       shadow is `--sh-toast` now (item 14.1, the same value). Left out:
       nothing of the item. Not here, as outside the item: a row dimmed
       while its segments are disabled (`SettingsRow`) comes with the page
       that draws it.
    3. [x] **`@roedy/ui`: new pieces** (question 17) – the radio row (the
       whole row picks, a round mark on the right, the tilted accent tile
       while chosen, `radiogroup` on the card's box, disabled); the form
       dialog (a modal on the desktop, a bottom sheet with a grabber on the
       phone; head with tile, title, lead and close; the body scrolls, the
       buttons stay; the focus is kept inside and returns); the selection bar
       (an ink bar at the bottom with the count and "Clear", the actions – on
       the phone icons over labels –, room for a list above it, Escape
       clears; toasts move up); the filter chips with counts (several at
       once, "All" clears), moved out of Settings › Log; the recovery-code
       slots, moved out of Settings › Security. The Log's route gets the
       `page.test.ts` and `a11y.test.ts` it lacks.
       *Files:* about 20–25. *Needs:* 14.2.
       Done: question 17 put the five pieces into `@roedy/ui` as proposed.
       The radio row is `SettingsRow` with `radio` (`SettingsRadio`: checked,
       disabled, an id, `opensDialog`, `onpick`) in a `SettingsCard` with
       `radio`, whose box becomes the radio group named by the card's title:
       one tab stop, the arrow keys move and pick – or only move
       (`{ select: false }`) where a pick does more than set a value; a
       locked option neither picks nor lights up, and the ones not chosen
       are dimmed. `SettingsFormDialog`: the modal of 600 px on the desktop
       with Close, the sheet with its grabber on the phone; the tile (the
       accent, or the page's colours), title and lead; the form as its
       children in a body that scrolls on the phone and, on the desktop,
       only when the form does not fit – as long as it fits it stays open at
       its edges, so a menu can reach over them; Cancel before the action
       (the phone: the action on top), or the action alone (`single`);
       `focus` names the field that takes the focus, and `focustrap` keeps
       and returns it. As on the canvas, Close, Cancel, Escape and the
       backdrop close it while the action runs too (asked on 2026-12-08;
       `SettingsDialog` waits). Its buttons are 15 px (`SettingsButton`'s
       new `fontSize`). `SettingsSelectionBar`: a toolbar in the ink with
       the count as a status and "Clear selection", the actions
       (`SettingsSelectionAction`: icon, label, the phone's shorter label
       under the icon – the button's name keeps the full one and always
       holds what the button shows, "Apps: App access" –, what it opens and
       whether that is open), `above` for a list over the bar, Escape in
       the bar clears unless such a list is open; it docks like `DirtyBar`'s
       pill and registers with `bottomBar`, so toasts move up. Where the pill
       does not fit the desktop's panel (with four actions under about
       1140 px: a narrow window, a tablet) the bar takes the phone's form
       there too and becomes the pill again as soon as that fits (asked on
       2026-12-09; the canvas draws no such width). A group that ends
       (`radiogroup`'s `destroy`, a card that stops being one) gives every
       option its tab stop back. `SettingsFilterChips` (check boxes named
       "‹label›, ‹count›", "All" first) and `SettingsCodeSlots` (the sky of
       Security, or the accent of a person's page; red below three) moved
       out of Settings › Log and Settings › Security, which look and behave
       as before; `log_chip_label` left the messages. The Log got its
       `page.test.ts` and `a11y.test.ts`. What is new uses the tokens for
       layers, radii, shadows and easings where one exists. Left out:
       nothing of the item. Not here, as other items' parts: the forms'
       content and the list of roles above the bar (15.4), and the users'
       status filter – one of four, a radio group of slightly larger chips,
       not these filter chips (15.4). Without a token, so written as
       numbers: the layer of a bar over a page (45, between header and
       popovers, as `DirtyBar`), the phone bar's radius of 28 px, the
       tiles' 18 and 11 px.
    4. [ ] **Without system email** – the states the canvas draws for a hub
       without system mail, server and web. Server: `GET public/config` says
       whether system mail is set up, `GET auth/me` says it to every account
       (to administrators only today), and a new address no longer fails
       with `mail_failed`: after the password (and the code) the hub keeps
       it as an unconfirmed change (`email_changes`, without a link and
       without its 24 hours; a further change replaces it). The canvas
       applies it at once; nobody has shown that the address is theirs
       then, so it does not become the account's address yet (question 21):
       `users.email` stays the last confirmed address – for signing in,
       "Forgot password", every mail (security notices, notification mails,
       reset links, the administrator's password link of 15.2) and the
       `email` claim of the apps, which the contract calls confirmed. Once
       system mail is set up Profile offers to confirm the new address with
       the usual mail, the only one that goes to it, and it applies when
       the link is opened. Web: Password reset – "Password reset by email
       isn't set up. Ask your administrator for a reset link.", "Send link"
       disabled (`passwort-vergessen`, "Without system email"); the answer
       of an expired invitation (`einladung-abgelaufen`, same state);
       Settings › Profile – the new address shows as not confirmed beside
       the current one, with what that means (`konto-profil`; the canvas
       shows it applied); Settings › Notifications – the email channel says
       so, its test is disabled (`konto-benachrichtigungen`).
       *Tests:* the handlers' – among them that an unconfirmed address
       changes neither the sign-in, "Forgot password", the mails' address
       nor the apps' claim, a second change, and the confirmation once
       system mail is set up –, and a page test and scenario state for each
       of the four. *Files:* about 20–25; server and web as two PRs if it
       grows.
       *Needs:* 15.3 (the text sends people to their administrator, who
       needs the password link in the administration by then).
    5. [x] **Narrow desktop** (designed on 2026-12-09; the canvas' notes
       "Settings · narrow desktop", "Administration · narrow desktop" and
       "Selection bar · narrow desktop") – the settings' frame in a window
       from `MOBILE_BP` (640 px) to under `NARROW` (1000 px): the sidebar as
       the rail of its tiles with a button that lays the whole sidebar over
       the page, the cards in one column, the bars over the panel.
       *Tests:* the rail, its button, Escape, the choice of a page and the
       focus of a card that changes its stack in component and layout tests;
       scenarios of the rail, the sidebar over the page and a bar over the
       panel. *Files:* 13.
       Done: `ui.isNarrow` of `@roedy/ui` (a window from 640 to under
       1000 px). `SettingsSidebar` (`isNarrow`, otherwise `ui.isNarrow`)
       becomes the rail of 82 px (`--rail-w`): the tiles alone, a page's
       name – with its hint, "Name · hint" – in its tooltip and for screen
       readers, a line of 28 × 1.5 px between the groups in place of their
       labels, a warning as a dot on the tile with a ring in the
       background's colour, a count on the tile, "Back to home" a round
       button of 48 px with its tooltip. On top of the rail, in place of the
       title, the button "Expand sidebar" / "Collapse sidebar" (52 × 52,
       `aria-expanded`, `aria-controls`) lays the whole sidebar of 270 px
       over the page – on the canvas colour with `--sh3`, rounded on the
       right, 16 px above the bottom – with a scrim behind it over the
       frame's body; the rail keeps its place, so the page does not move.
       Choosing a page, Escape (the focus back on the button; the layout
       leaves that Escape alone), a click on the scrim and leaving the
       narrow desktop close it, and so does another page opening elsewhere
       (the header, the browser's Back). The focus going on outside it –
       Tab past "Back to home" into the page under it, Shift+Tab into the
       header – closes it as well (asked on 2026-12-09: the keyboard's
       counterpart of a click beside it, so that nothing focused lies
       hidden under it; the canvas' notes and prototypes were changed to
       it); the window losing the focus does not. `SettingsPage` (`isNarrow`,
       otherwise `ui.isNarrow`) puts the cards in one column up to 780 px
       (`--panel-max`) with a padding of 32 px and 120 px at the bottom, the
       overview's pairs too (gone since 14.6); a card that moves into
       another stack there – the
       window or the zoom crossing 1000 px – is built anew, and the control
       that had the focus in it takes it back. `SettingsSelectionBar` in the
       phone's form on the desktop sits 10 px inside the panel's edges, as on
       the phone; the pill and `DirtyBar` stay centred over the panel as
       before. The a11y run got the view "narrow" (820 × 1180) for the
       scenarios that name it in `views`; `scenarios/narrow.mjs` audits the
       rail (Security with its dot, Updates with its count), the sidebar over
       the page and the bar of unsaved changes there (no page shows
       `SettingsSelectionBar` before 15.4; its component tests cover the
       phone's form on the desktop). Without a token, so written as numbers:
       the layers inside the frame's body (the scrim 49, the sidebar over the
       page 50). Left out: the users list's search and status filter in one
       row that wraps – 15.4 builds that card (recorded there); the current
       page has its filter under the search already.
    6. [x] **Layout rules of 2026-12-10** (the canvas' `RS.COLS2` and
       `RS.SMALL_PHONE`; boards `konto-*`, `verwaltung-*`, `passwort-neu`,
       `einrichtung-3`, `einladung-3`) – a settings page's two columns only
       from 1440 px, the small phone under 427 px, the password strength on a
       narrow phone and soft hyphens in long German words; and, added the
       same day, the sidebar in the sizes of Roedy Mail's settings navigation
       (canvas version `1796908125-f455`), without its title
       (`1796908481-c047`), folded by ≡ in the header and without the
       Overview (`1796909730-1ef5`), and the area's plate in the header
       (`1796911865-eef2`).
       *Tests:* the columns by window and prop, the banner's buttons on a
       small phone, the notification table on a small phone, the order of the
       widths, the sidebar's group labels and its missing title, ≡ and "["
       (folding, over the page with the focus on the open page's row and an
       open menu closed, Escape, where there is none, the keyboard shortcuts
       turned off), the focus back in a card built anew while another list is
       open, the area's plate (settings, administration, "Access denied", the
       phone); a scenario per page in a laptop's window, the folded sidebar in
       the laptop's and the desktop's. *Files:* 28.
       Done: `COLS2` (1440) and `SMALL_PHONE` (427) of `@roedy/tokens` beside
       `NARROW`; `ui.isWide` (a window from 1440 px on) and `ui.isSmallPhone`
       (under 427 px) of `@roedy/ui` beside `ui.isNarrow`. `SettingsPage`
       (`isWide`, otherwise `ui.isWide`) lays the cards out in two columns
       only from 1440 px; from 1000 px to under
       1440 px they stand in one column up to 780 px (`--panel-max`) beside
       the full sidebar, with the desktop's padding (the narrow desktop keeps
       its smaller one). `SettingsCard`'s banner (`isSmallPhone`, otherwise
       `ui.isSmallPhone`) starts its buttons under its symbol on a small phone
       and gives them its whole width (Profile's only administrator, a
       person's page). Settings › Notifications on a small phone: the table's
       check boxes 44 px wide without a gap (still 44 px to tap), so that the
       topics keep their words whole. `PasswordCheck` (Password reset, Setup,
       Invitation): label and word keep their column at `min-content`; on a
       narrow phone the bars get narrower instead, down to 6 px each. Soft
       hyphens (U+00AD) in `de.json` where the canvas has them:
       `sec_low_title`, `prof_sec_low`, `sec_codes`, `prof_st_codes`,
       `nt_min_title`, `nt_bell`, `nt_mail_desc`; `sec_codes_list` stays
       without, as the canvas' name of the list (an `aria-label`); the
       `texts()` of `@roedy/ui` have no such word, and "Geteilte Adressbücher"
       is no text of the hub. The a11y run got the view "laptop"
       (1200 × 800); `scenarios/columns.mjs` audits Profile, Security,
       Notifications and a person's page there. Its phone's view (390 px) is
       a small phone now. `SettingsSidebar` in the sizes of Roedy Mail's
       settings navigation (before in brackets): rows of 44 px (52) with 3 px
       between them (2), `--radius-item` (18 px) and a padding of 4px 12px 4px
       6px (0 12px 0 8px), so that a row with a hint grows to about 45 px;
       tiles of 32 px (36) with a radius of 11 px (12) and symbols of 18 px
       (19), the warning mark 18 px (19); the group labels 20px 14px 9px, the
       first one without rows above it 8px 14px 9px (22px 12px 8px, 4 px on
       top of the first one, 16 px under the Overview's rows); the title
       16px 14px 14px (16px 12px 14px). In the rail the rows 0 10px (0 8px),
       so the tile sits in its middle; the button on top 44 × 44 (52) with
       `--radius-item` (18 px), a symbol of 21 px (22) and 4 px on its left,
       in line with the tiles; the dot at 5 px from the top and 9 px from the
       right (7 and 7), the count at 1 and 3 px (3 and 1). Unchanged: the
       widths of 270 and 82 px, the 14.5 px of the rows, "Back to home" and
       the phone's list. Without a token, so written as a number: the tiles'
       radius of 11 px. The sidebar has no title any more ("Settings",
       "Administration"; before 26 px in the serif): the groups start at the
       top, under the nav's 4 px – a first label with its 8 px, the
       administration's first row right there –, and the open rail shows its
       button alone (before with the title in 22 px beside it), so the rows
       keep their places; the nav keeps the name for screen readers. Then the
       button left the sidebar for the header, as in Roedy Mail: ≡
       (`ti-menu-2`, 44 px, round, `--mfg`, on hover `--hov` and `--fg`, 6 px
       before the brand) on the desktop in every width, not on the phone, with
       `aria-expanded`, `aria-controls` and `aria-keyshortcuts="["`, named
       "Collapse sidebar" or "Expand sidebar" by what it does (`Header`'s
       `toggleSidebar`, `sidebarExpanded`, `sidebarId`; `data-sb-toggle` as
       Mail's). From 1000 px on ≡ or "[" fold the sidebar into the rail and
       out again, the page moving with it (`ui.sidebarFolded`, for the session
       as Mail's `ui.collapsed`; the rail of the narrow desktop, the cards'
       columns still by the window). Under 1000 px ≡ or "[" lay it over the
       page as the button did (`ui.sidebarOpen`); the focus going to ≡ leaves
       it open (its click closes it), and Escape closes it with the focus on ≡
       too and puts the focus there. "[" not in a field, with ⌘ or Ctrl alone,
       on the phone or on "Access denied" – but with Alt or AltGr (Ctrl+Alt on
       Windows), as Roedy Mail's shortcuts, "/" and "," too: German keyboards
       type "[" so (AltGr+8, Option+5). The canvas blocked Alt there; asked on
       2026-12-10, answered: as Roedy Mail – the canvas followed
       (`1796913793-70d8`). "/", "," and "[" only with the settings' keyboard
       shortcuts on (`ui.shortcuts`; General: "Keys like / or Ctrl K trigger
       commands in the apps"), as Roedy Mail's `gKeys`; ≡ and the search field
       stay. Laid over the page by "[", the sidebar takes the focus on the
       open page's row, as Roedy Mail's drawer does: it would stay on what the
       sidebar covers (asked on 2026-12-10; the canvas followed,
       `1796915008-38a3`); an open menu closes first, as on a click on ≡
       (review: else Escape in the sidebar would leave it open). Folding from
       1000 px on leaves the focus as it is, ≡ keeps it on ≡. The sidebar has
       no head any more: the rail starts with its first group as well. The
       bars of unsaved changes and of a selection sit in the panel and stay
       centred over it by themselves. The Overview is struck (16.1): the
       account's first group is "Personal" ("Persönlich"; before "Account",
       "Konto"), and what only the Overview used is gone – `SettingsSidebar`'s
       `top`, `SettingsPage`'s `layout="pairs"` with `settingsPairs` and
       `SettingsLayout`; the skeleton's `set="ueb"` stays (an app's page uses
       it). `scenarios/folded.mjs` audits Security, Updates and the bar of
       unsaved changes with the sidebar folded, in the laptop's and the
       desktop's view. The header names the area in place of the hub's brand,
       as on the canvas (version `1796911865-eef2`): after ≡ the area's plate
       and name – in the settings the user's picture or initials on the
       avatar's colour and "Roedy Account", to Profile; in the administration
       the shield on lavender (`--lavender`, the snapshot's `--lavendel`) and
       "Roedy Admin", to Users – the plate 40 px with 14 px corners, tilted by
       4°, the name in the serif at 21 px, the link round with `--hov` under
       the pointer (`Header`'s `area`, `areaHref`, `openArea`). The link is
       named by the area alone, the plate is decoration; the sidebar keeps its
       own name ("Settings", "Administration"), as on the canvas. The header's
       own sizes sat on `.desk` and `.mobile`, which the brand carries as its
       size too: on the desktop the brand took the header's 76 px (its pill
       under the pointer as tall as the header), on the phone its padding (the
       logo at 32 px instead of 16) – now on `header` alone, as on the canvas
       (`startseite`, `konto-*`, `verwaltung-*`). "Access denied" keeps the
       hub's brand (asked on 2026-12-10: the canvas does not draw it); on the
       phone the frame's bar stands in place of the header, as on the canvas.
       Still different from the canvas and not part of this item: the toolbar
       (on the canvas the bell and the apps menu, without the administration's
       shield and the gear) and the apps menu's entries "Account" and "Admin"
       – both came with 21.1. Left out, as parts of pages not rebuilt
       yet and recorded there: the format preview in rows (16.3), the backups'
       buttons under the backup (15.11), the update chip with the version
       alone and the name's row that wraps (15.5).
15. [ ] **Administration** – canvas page "Administration", one PR each. A
    page's item rebuilds the page on `SettingsPage`, `SettingsCard` and
    `SettingsRow` with the cards in the canvas' columns and order (the phone:
    one stack). The page's state module (`lib/*.svelte.ts`) stays and only
    reshapes what it hands to the page. Gone with every page: its own
    heading and lead, the row of jump "tabs" with their tests, its layout
    styles, its flag in the frame's temporary list (15.1). A failed load is
    one card with "Try again" and the page's own title. `page.test.ts`,
    `a11y.test.ts` and the page's scenario are redone for the new look. No
    server work unless named. *Files:* 5–8 per page unless named.
    1. [x] **Into the settings' frame** – the administration joins the
       settings' branch of `+layout.svelte`: the sidebar titled
       "Administration" with its two groups (the first without a label; the
       order as today) and "Back to home"; on the phone the list of pages
       without the account card, a page as its own screen, Back named after
       where it leads; the count of updates as a badge in sidebar and list; a
       sub-page (`apps/[slug]`, later `users/[id]`) marks its parent, shows
       the crumb on the desktop and leads back to the parent on the phone. A
       page registers its main action with the layout (as it does a dialog
       today), which shows it beside the title and in the phone's bar.
       Document titles "‹Page› · Administration · ‹Hub›" and "Administration
       · ‹Hub›". `settings-nav.ts`: the Apps icon `ti-grid-dots`, the
       descriptions "Company details, support, legal, and security." and
       "Maintenance mode, backups, and storage.". Confirmations: `ui.ask()`
       opens the settings' dialog with its tone, so every page gets them at
       once; the focus starts on Cancel. "No connection" per question 18.
       The ten pages keep their content for now: a flag on the page's entry
       in `lib/settings-nav.ts` (replacing the layout's `LEGACY` set, for
       the three old settings pages too) says that a page still draws its
       own heading, so that a page's PR does not touch the layout. Gone: the
       administration's branch of the old shell, `SettingsNav` and
       `ConfirmDialog` in the hub's layout. § 5 and the "Design" line of
       `CLAUDE.md` say that the administration follows the canvas.
       *Tests:* `layout.test.ts`, `a11y.test.ts`, `settings-nav.test.ts`,
       `routes.test.ts`; every scenario of the administration and the
       end-to-end spec pass inside the frame.
       *Files:* about 15–25. *Needs:* 14.2, 14.3.
       Done: one branch of `+layout.svelte` draws both areas with
       `SettingsSidebar`, `SettingsIndex` and `SettingsBar`;
       `settingsGroups` (`lib/settings-frame.svelte.ts`) builds either
       area's groups from `PANEL` (the administration's rows with their
       descriptions, the count of updates as a `SettingsNavBadge`).
       `lib/settings-nav.ts`: an entry's `legacy` flag (`legacySub` for its
       sub-pages) with `isLegacy`, and `parentOf` for a sub-page; the old
       `SettingsNav`'s values are gone from the module. A page registers
       with the layout as it does a dialog: `ui.pageAction` (the main
       action, shown in the phone's bar; on the desktop the page's own
       `SettingsPage` shows it) and `ui.pageName` (a sub-page's name in the
       phone's bar, whose Back reads "Back: ‹parent›"). No page registers an
       action yet – the ten pages keep their own buttons until their items;
       `apps/[slug]` registers its name and drops its own link back on the
       phone, on the desktop that link is the crumb until 15.6.
       Confirmations: `SettingsDialog` got a bindable `typed`, so that
       `ui.confirmIn` stays the one place that checks the word; "Switch
       off" of an app asks in the danger tone, as on the canvas. The canvas
       keeps the dialog open and busy while the action runs: asked, and
       built as the mechanism only – `run` of `ui.ask()` may return a
       promise, the dialog then waits for it (`ui.confirmBusy`) – while the
       callers hand in their request with their pages' items (15.4–15.11).
       "No connection" (question 18): `NoConnection` with the
       administration's words over the frame once a request of the hub got
       no answer or the browser reports offline, the phone as this device's
       icon on the phone; it probes `public/config` and closes by itself.
       A page does not load again by itself afterwards (`network.onReturn`
       is there for the pages' items). Asked as well: the settings do not
       get the message here, although their boards draw it – it follows with
       16.2 (first planned with 16.1, struck). Document titles:
       `admin_doc_title` and `admin_doc_index`; only `/confirm-email` keeps
       the " – " title. What the canvas does not draw: "Access denied" for an
       account that is no administrator – the bar "Administration" with "Back
       to home" and no sidebar, the page in its old look; and a sub-page whose
       name is not known yet (loading, gone, failed) – the bar shows the
       parent's label or the page's own title for that state. Texts: 6 new,
       the 2 descriptions changed.
    2. [x] **Password link by an administrator** (server) – `POST
       /api/v1/users/{id}/password-link`, administrators only, for an active
       account and not the own one: a reset link from the existing
       `password_resets` (60 minutes, once, replacing an earlier one; using
       it ends every session of the account). With system mail the hub sends
       it to the account's address and answers that it did; without, it
       answers the link once. Audit entry (area Users) and its line in the
       person's own log, a rate limit like the other routes that send mail,
       the mail's text per question 9. No change of the schema.
       *Tests:* the handler's (role, own account, suspended, invited, with
       and without system mail, limit), the mail's snapshot.
       *Files:* about 6–10.
       Done: the route takes no body and answers `{sent: true, email}` once
       the mail went out – the link is in no answer then – or, without
       system mail, `{sent: false, url}`: the link, in that one answer.
       Refused: the own account (422 `own_account`), a suspended one (409
       `user_locked`), an invitation or an unknown ID (404). At most 20
       links per administrator at once, then one every three minutes; a
       refused request does not count. The mail `password_link` (en and de,
       with its snapshots) and both logs follow question 9; like the other
       mails with a link that unlocks something, no copy of it stays in the
       sending account's "Sent". The audit entry `users.password_link`
       carries `sent` and never the link: it is written in the link's
       transaction where the administrator gets the link, and once the mail
       went out otherwise – with the name alone if the administrator was
       deleted while it was on its way (`audit_log::insert_late`). A mail
       that does not go out answers 502 `mail_failed`, like the other routes
       that wait for their mail, and discards the link, so that none stays
       valid that nobody has; the canvas draws no such state, the page of
       15.3 shows it as an error.
       The texts of the person's own log live in the web app:
       `own-log.svelte.ts` and the messages got the one line, the only web
       change here. Tests: `tests/password_link.rs` (role, own account,
       suspended, invited, with and without system mail, the recipient's
       language, a mail that fails, the limit; an earlier link stops
       working, the link works once, ends the account's sessions and leaves
       multi-factor authentication alone; no answer, audit entry, own log or
       log line carries a mailed link, and no copy stays in "Sent"), the
       audit texts, the mail's samples (the text in German as a snapshot
       too) and `own-log.test.ts`. Left out: everything of the page (15.3).
    3. [x] **A person's page** – the new route `/admin/users/[id]`
       (`verwaltung-benutzer`: "User details", "User details: load error",
       "Invitation requested"). Hero: initials on the colour picked from the
       account's ID (grey while suspended), "Account" or "Invitation", the
       name, the address (or "Invitation pending"), chips for role, status,
       multi-factor, last active or the validity, "You". Left: Role (radio
       rows; the own account locked, with "Edit your account") and App
       access (a menu per paired app, applied at once). Right, an account:
       Sign-in & security (devices; multi-factor with "Reset"; the recovery
       codes as slots; "Password link" with its confirmation in the accent
       tone – sent, or without system mail created and copied; a loading row
       and an error banner with "Try again") and Account (Suspend after a
       confirmation, Reactivate at once, Remove after a confirmation; not
       for the own account). Right, an invitation: valid until or expired, a
       banner for what needs doing (requested, expired, no system email,
       mail failed) with Resend, Extend or Copy link, the link's row,
       Revoke. The crumb "Users"; on the phone the person's name in the bar.
       After Remove or Revoke back to the list with a toast. Data: `GET
       users/{id}` for an account, an invitation from `GET users`; an
       unknown id per question 8. About 19 new texts, the suspension's text
       changes. The list's rows still expand until 15.4.
       *Tests:* page and a11y tests, scenario states: account, own account,
       suspended, invitation pending / requested / expired / not sent /
       without system email, details loading, details failed.
       *Files:* about 10–12. *Needs:* 15.1, 15.2.
       Done: `UsersPage` (`lib/users.svelte.ts`) serves the page as well:
       `show(id, leave)` keeps one row open and loads the list (the only
       source of an invitation), the system mail and the apps as the list
       does, then an account's details once the list has it.
       `lib/person.ts` turns that into the page's values (`personValues`):
       loading, failed, gone or the person. The avatar's colour comes from
       the account's ID (`avatarOf`, the list's palette), grey while
       suspended (`greyed`: the canvas' `grayscale(.9)` as a colour); the
       own account shows its own avatar. The page's confirmations wait for
       the server, as on the canvas: Suspend, Reset multi-factor, Password
       link, Remove and Revoke keep the dialog busy and only then show the
       change; Reactivate, the role and the app access apply at once, as on
       the list. Password link: the clipboard is asked for within the
       confirmation's click (Safari), and the server's answer decides
       between "sent" and "copied", whatever the page knew of the system
       mail; 502 `mail_failed` closes the dialog with a toast of its own
       (asked: "The email with the password link couldn’t be sent. Try
       again later." rather than the general error). A link the browser
       refuses to copy (the click's permission can run out while the server
       answers) is not lost (asked after the review): with the toast
       "Couldn’t copy." it opens under its row – how to pass it on, the link
       read-only (selected whole on focus) and "Copy link" for a new click –,
       kept in the page's memory only until the page closes or it no longer
       works: a new link replaces it, as may a failure after the server has
       created one (a failed mail), and suspending the account discards it
       (the page's own suspension, or a reload that lists the account as
       suspended); a refusal before that (the rate limit, say) keeps it.
       The board draws it now, as the state "Password link not copied".
       After Remove or Revoke the page goes back to the list with the toast.
       An unknown ID per question 8, its button with the arrow back as on
       "App not found". What the canvas does not draw: the page loading (the
       frame's busy state, no cards); the list failing (the list's error
       card with the reason and "Try again"); no paired app (no App access
       card); a resend that failed (the banner "Invitation couldn’t be sent"
       with Copy link and Resend, once expired with Extend and Resend); the
       person removed elsewhere while the page is open
       (the page turns to "User not found", without the list's toast). The
       access errors keep their texts ("The list was updated."): the page
       reloads it too. Left out: a change of the suspension's text – it was
       the canvas' already, in English and German. The list's avatars keep
       their colour by address and its rows still expand; both, and the way
       from a row to the page, come with 15.4. 32 new texts. Tests: the
       route's `page.test.ts` and `a11y.test.ts` (both themes, desktop and
       phone, English and German) and the scenarios "person …" of
       `scripts/a11y/scenarios/users.mjs`, with "not found", "list failed"
       and the kept password link as well.
    4. [x] **Users** – `/admin/users` (`verwaltung-benutzer`: "List",
       "Invite", "Invitation created", "Selection: change role", "Selection:
       app access", "Without system email", "Search without results", "Load
       error"). The notice without system email; one card with the search,
       the status filter (All, Active, Invited, Suspended; the counts follow
       the search), on the desktop a head with select-all and three sortable
       columns, one row per person; a row opens the person's page; on the
       phone the avatar is the check box. Main action "Invite". A selection
       shows the bar at the bottom: Change role (a list above the bar), App
       access, Suspend or Reactivate, Remove; Escape clears it. Invite, its
       result (each address with "Copy link" where no mail went out) and the
       selection's app access are form dialogs; access per app is a menu
       ("Unchanged" or a choice), the last one opening upwards. On the
       narrow desktop (14.5) the search and the status filter wrap: where
       both do not fit one line, the filter goes under the search. The avatar's
       colour comes from the account's ID (from the address today); the
       online dot per question 11. 7 new texts, 1 changed. Gone: the
       expanding rows and their detail, the inline invite form, result and
       bulk panel, the toolbar on top with its pick sheet,
       `AccessPicker.svelte`.
       *Files:* about 8–12. *Needs:* 15.3.
       Done: the page is built on the settings' cards. Without system email
       the note stands on its own above the list, with "Set up email"
       (Administration › Email). The list's card: the search (Escape and its
       button clear it), the status filter per question 29 (the counts follow
       the search), on the desktop the head with "Select all" (mixed while
       some are chosen, greyed out while nobody can be) and Name, Role and
       Status to sort by (again reverses), then a row per person: the avatar
       by the account's ID (`avatarFor`; the own account its own avatar,
       with the online dot per question 11), "You", the role with the
       multi-factor shield, the status and the line under it (last active;
       "Not sent", "New invitation requested"). The whole row is the link to
       the person's page, named by name, address, role, multi-factor and
       status; the check box beside it, on the phone the avatar (a tick
       while chosen) over the line "role · status", the shield after the
       role there too per question 30. A suspended account's avatar is
       grey, on the desktop also faded, as drawn (the phone's only grey:
       faded it lost its contrast in the dark theme).
       "Invite" is the page's action (`ui.pageAction`), not while the list
       failed. The selection's bar: Change role with the list of roles
       above it (arrows, Home and End; Escape goes back to the button; the
       search, the filter, an empty selection or the focus going elsewhere
       close it), App access (with paired apps; for the accounts it was
       opened for: a reload adds none, and one of them gone closes it with
       "This person or app no longer exists"), Suspend and Reactivate as the
       selection holds active or suspended accounts, Remove per question 28;
       Escape clears it; one person is named in titles and toasts ("Role for
       Luke Walker").
       Suspend and Remove keep their confirmation busy until the server
       answers, the role and Reactivate apply at once; a person's own
       actions (suspend, remove, revoke, reset multi-factor) are on the
       person's page only, so the list's module lost their list paths.
       "Invite people": the addresses as chips in one field (comma, space or
       Enter; Backspace takes the last; leaving the field takes its text),
       the marked ones listed in red under it, "Name (optional)" per question
       26, the role per question 27, the access per app as a menu (preset
       from the app's default; the last of more than two opens upwards), the
       button "Send …" or, without system mail, "Create …", busy "Sending …".
       Its result: "Invitation created" without system mail, "Invitation
       couldn't be sent" where the mail failed, each address with "Copy
       link" ("Copied"); a result not closed yet keeps its addresses, the
       next one's join it, each with its own kind: a failed mail among them
       keeps the warning, whose title then names each kind with its count
       (question 31). The selection's app access: one menu per app,
       "Unchanged" muted (`SettingsSelect`'s `muted`), "Apply" once something
       changes, busy "Applying …"; a chosen role that has left its app says
       so, and "Apply" waits for another choice. The load error: the card
       with the reason and "Try again", busy ("Loading …") until the answer,
       as drawn; when the connection returns the page loads again, a failed
       list the same way (while "Try again" runs: once more if that try
       fails). `@roedy/ui`: questions 25–27 and 29, the page's heading has the
       ID `st-h1`, a form dialog's fields lie on the sunken surface. What
       the canvas does not draw keeps its behaviour in the new look: a
       partial result ("{sent}, {unsent}"), the name's error as a red line
       in the dialog, more than 50 addresses, the rate limit's wait, an
       app's error in the dialog (not paired, role gone), "Select all"
       greyed out, sorting by status, the slow first load (the list's
       skeleton, "Loading data …"). Left out: nothing of the item. 14 new
       texts, 1 changed (the hint without system mail: "copy the invitation
       link", no longer "from the list"), 18 gone with the old parts. Tests:
       `lib/users.test.ts`, the route's `page.test.ts` and `a11y.test.ts`
       (ten states, both themes, desktop and phone, English and German), the
       scenarios "users …" of `scripts/a11y/scenarios/users.mjs` (list,
       invite, invitation created, not sent, the selection's role and app
       access, without system mail, empty search, load failed, no
       connection) and the end-to-end invitation with its name field and the
       access menu.
    5. [ ] **Apps** – `/admin/apps` (`verwaltung-apps`: "List", "Add app",
       "Add app: field errors", "Pairing code", "Switch off", "Empty", "Load
       error"). One card: the hint about the order, then a row per app – the
       icon (dashed while it waits for pairing, grey while off or offline),
       the name with the update chip, "/slug/ · n people", the app's entries
       as small tiles (with their names on the desktop), the status with its
       detail, the switch, Move up and Move down as chevrons; after a move
       the row lights up and the focus stays. Main action "Add app", also as
       a button of the empty state; the form is a dialog that turns into the
       app's pairing code once added. On a small phone (14.6) the update chip
       shows the version alone – its title keeps "Update to {v} available" –
       and the name's row wraps, the chip under the name where both do not
       fit. 3 new texts; the sample address per question 16. Gone: the inline
       form and the inline pairing code.
       *Needs:* 15.1.
    6. [ ] **An app's page** – `/admin/apps/[slug]` (`verwaltung-app-details`:
       "Paired", "Offline", "Waiting for pairing", "Not found", "New pairing
       code", "Switch off", "Remove app", "Load error"). Hero (icon tile,
       "App" or "New app", name, description, chips for status, address,
       people, version). Left: Status (switch, status, the banner "Events
       are waiting"), Connection (address with "Open ‹name›", internal
       address, version with the update chip and the way to Updates, app ID,
       paired), Pairing ("Pair again"; the new code in a dialog), Entries
       (always: an app without entries is one entry made of itself). Right:
       Access for new users (two radio rows, applied at once), Roles, Who
       has access (rows with the chips You, Invited, Expired, Suspended and
       the role, each opening the person's page; "Without access (n)" as
       the last row; "Manage access" leads to Users), Remove. While it waits
       for pairing: hero, status, connection, the pairing as a banner with
       the code's validity and "New code", remove. Not found: the empty
       state with "Back to apps". Server: `expired` on the invitations of
       `GET admin/apps/{slug}/users`. 17 new texts, 2 changed; the "Search"
       badge per question 14. Gone: the back button, the inline pairing
       code, the "Without access" disclosure.
       *Files:* about 6–9. *Needs:* 15.3, 15.5.
    7. [ ] **Organization** – `/admin/organization` (`verwaltung-organisation`:
       "Default", "Unsaved", "Field error", "Rejected", "Saving", "Confirm
       everyone"). The banner "Where these details appear"; the cards
       Company, Support, Legal and Source with their fields inside (label
       over the field, the hint under it, an error in the hint's place),
       saved through the unsaved bar; Security, applied at once: three radio
       rows (Nobody, Administrators, Everyone) with their descriptions, a
       banner that names who has no authenticator app yet (or "Everyone's
       set"), the foot note; "Everyone" asks first, in the accent tone and
       with the number of accounts, and the focus returns to its row. Who
       has no authenticator app comes from `GET users`. 17 new texts, 1
       changed.
       *Needs:* 15.1.
    8. [ ] **Branding** – `/admin/branding` (`verwaltung-branding`:
       "Default", "Initials", "Icon", "Image", "Image error", "Saving"). The
       preview over the full width: header and home page (the greeting,
       three tiles in the brand colour) and the app icon beside them (under
       them on the phone), "Restore defaults" in its head while the draft
       differs. Logo: the kind as tiles that show what they put on the tile,
       then what the kind needs (characters; the twelve icons; the drop zone
       or the file with Replace and Remove; the fit), the tile and its tilt.
       Brand colour: the five accents and the switch for everyone's own
       colour, whose description follows the switch. Saving an image logo
       needs its image. 4 new texts, 1 changed.
       *Needs:* 15.1.
    9. [ ] **Banner** – `/admin/banner` (`verwaltung-banner`: "Off",
       "Unsaved", "Field error", "On · Accent", "On · Soft", "On · Dark",
       "On · Warning"). The preview with the status as a pill: the draft's
       bar over a sketch of header and page, in the language being edited.
       Display (the switch with the status as its description, "Closed in
       this browser" with "Show again", "People may close it", the end with
       "Remove"), Content (the languages as segments with the dot that asks
       for attention; title, text, link and, with a link, the button's
       label), Appearance (the four tones as cards, the eight icons).
       Switching on asks first, in the accent tone. 3 new texts, 1 changed.
       The tests get a state per tone.
       *Needs:* 15.1.
    10. [ ] **Email** – `/admin/email` (`verwaltung-email`: "Connected", "Not
        set up", "No connection", "Password unsaved", "Field error",
        "Saving", "Load error"). Status (a row in the status's tone; Session
        URL, Account, Last checked), Connection (server address, account,
        app password with "Leave empty to keep the saved one"), Sender
        (name, reply-to, the From line's preview with "Replies go to …"),
        Delivery (the copy in Sent), Test email (address and "Send", a foot
        note while it is not ready). Main action "Test connection": disabled
        while nothing is saved (and then not in the phone's bar), "Testing
        …" while busy. 3 new texts.
        *Needs:* 15.1.
    11. [ ] **Maintenance** – `/admin/maintenance` (`verwaltung-wartung`:
        "Off", "On", "Unsaved", "Field error", "Confirm", "Restore"). Mode
        with an On / Off pill: the switch "Administrators only" with "On
        since {time}. Everyone else sees the maintenance page.", the notice
        per language (side by side on the desktop, each with "Default
        text"), the expected end. Backups: "Back up now" with "Last backup
        {ago}", the list (Download, Restore – a labelled button on the
        desktop, an icon on the phone, disabled outside maintenance mode –,
        Delete with Undo; on a small phone, 14.6, the three buttons under
        the backup, its time and size keep their line), the quiet banner
        "Restore only in maintenance mode" with its button. Schedule as a card of its own: automatic
        with "Next backup …", frequency and keep-for as segments, disabled
        while automatic is off; "Schedule saved". Storage: database, free
        space, backups, "Compact". Confirmations: mode on and Compact in
        the accent tone, Restore in the danger tone with its word. Phone:
        mode, backups, schedule, storage. 3 new texts, 4 changed; question
        13. A scenario for Restore is added.
        *Needs:* 15.1.
    12. [ ] **Updates** – `/admin/updates` (`verwaltung-updates`: "Update
        available", "Up to date", "Check off"). Status (a row in its tone;
        Last checked, Next check, Interval; while the check is off the
        quiet banner "Turning it back on"), Versions (the hub and every
        paired app: the installed version, a chip, "Release notes" while an
        update is out, otherwise a link to the releases), How to update
        (only with an update and while the check is on: four numbered steps
        – back up first with "To Maintenance"; read the release notes and
        raise `ROEDY_IMAGE_TAG` in `.env` if needed, as in `docs/ops.md`;
        `docker compose pull`; `docker compose up -d`, each command with
        Copy and a toast – and a foot note). Main action "Check now", only
        while the check is on. 14 new texts, checked against `docs/ops.md`
        (commands, variable names) before they go in; question 12.
        *Needs:* 15.1.
    13. [ ] **Audit log** – `/admin/audit-log` (`verwaltung-protokoll`:
        "Default", "Search", "Empty", "Load error"), server and web. Server:
        `GET admin/audit` and `POST admin/audit/export` take several areas
        (all five mean none), and the list says the `total` (question 10).
        Web, right: Filter ("{n} of {t} entries", "Reset" while something is
        set, the search, the areas as chips with their counts – several at
        once, "All" clears them) and Retention (30, 90 or 365 days with its
        summary; "Retention changed"). Left: a card per day (Today,
        Yesterday or the date; "n entries") whose rows show a tile (red for
        a refused sign-in), who did what, time and place, and the area as
        the value; under the last card the GeoIP credit and "Load more
        entries". Nothing found: a card with "Reset" and "Try another
        search or area.". Phone: filters, entries, retention. Main action
        "Export" (what is shown). 4 new texts; question 15. The areas' chips
        (`SettingsFilterChips`, several at once) are 13.5 px with a 24 px
        count today; the canvas draws 14 px with 26 px, the size of the
        component's `single` chips since 15.4 – align them here.
        *Files:* about 9–12. *Needs:* 15.1.
16. [ ] **Account** – canvas page "Account", one PR each:
    1. ~~**Overview**~~ – struck on 2026-12-10: the canvas dropped the page
       (`konto-uebersicht`, `/settings` on the desktop) and with it the row
       above the sidebar's groups. `/settings` keeps leading to Profile on
       the desktop, the phone keeps its list; "Manage account", the header's
       plate "Roedy Account" (14.6) and the apps menu's "Account" (21.1) open
       Profile; the gear and "," are gone from the hub's pages (21.1). What
       `@roedy/ui` had for it only is gone with 14.6
       (`SettingsSidebar`'s `top`, `SettingsPage`'s `layout="pairs"`); the
       skeleton `set="ueb"` stays, an app's page uses it. "No connection" over
       the settings (question 18) moves to 16.2.
    2. [ ] **Appearance** – `/settings/appearance` in the cards' frame
       (`konto-darstellung`): Color scheme, Accent color (the colour editor
       inside the card: "More" as a button with `aria-expanded`, 18 presets
       in nine columns, six on the phone, the hex field, Cancel and Apply),
       Text & motion, Layout; what the administrator set for everyone shows
       the pill "Set for everyone" and a quiet banner; "Saved" as a toast
       (not for the scheme). `@roedy/ui`: the colour editor's inline mode
       (the popover stays for Branding). 2 new texts, 4 changed; question 7.
       Gone: the page's tabs, heading and width, `DialogHost.svelte`, its
       flag in the temporary list. The frame (before with 16.1, struck): "No
       connection" over the settings with their own words, as the `konto-*`
       boards draw it and the administration has it since 15.1 (question 18).
       *Files:* about 8–12, about 3 more for the frame.
    3. [ ] **Language & region** – `/settings/language` in the cards' frame
       (`konto-sprache`): Language (System with `ti-device-desktop`,
       Deutsch, English), Region (country, the automatic time zone, the
       time zone's menu disabled while automatic), Formats (preview tiles
       for date, time and number – on a small phone, 14.6, three rows, each
       value whole beside its name –; four menus, the time's options with a
       sample; a foot note); "Saved" as a toast. 6 texts change; questions 4
       (then also `WeekStart` on the server, contract § 6.1 and
       `WEEK_STARTS` of `@roedy/ui`) and 6.
       *Files:* about 8–12, about 6 more with Saturday. *Needs:* 14.2.
    4. [ ] **General** – `/settings/general` in the cards' frame
       (`konto-allgemein`): Behavior (ask before deleting, the undo period
       of 3, 5 or 10 s, keyboard shortcuts – question 5) and Developer
       (developer mode); "Saved" as a toast.
       *Files:* about 6–8.
    5. [ ] **Access tokens** (server) – a table for them in `0001_init.sql`
       (account, name, the token's hash, created, expiry after 90 days,
       last used); list, create and revoke under `auth/tokens`; creating
       asks for the current password and, of an account with an
       authenticator app, the code as well (question 22; as when a passkey
       is added) and answers the token once (`rh_pat_…`); a request with
       `Authorization: Bearer` counts as the account within the reach
       question 2 decides; the tokens of a suspended or removed account
       stop; audit entries and the own log's lines for created and revoked;
       rate limits. A restore from a backup keeps a token of the backup only
       if it still exists (question 23; `backups/restore.rs`, as it does
       with invitations), so that a revoked one does not return. The
       contract only if question 2 says so.
       *Tests:* the handlers', expiry, revoking, a suspended account, the
       reach, creating with and without an authenticator app, a restore
       from a backup taken before a token was revoked.
       *Files:* about 11–16.
    6. [ ] **Access tokens** (web) – Account › Security, the last card on
       the right (`konto-sicherheit`: "New access token"): a tile per token
       (name, created, expires, last used; Revoke confirms inside the tile),
       the tile that adds one (name, current password and – with an
       authenticator app – the code, question 22; one field more than
       drawn), the new token shown once with Copy; the Log names the new
       events. 22 new texts and the code field's. The passkey states get
       the scenarios they lack.
       *Files:* about 7–10. *Needs:* 16.5, 14.3.
    7. [ ] **Download your data** (server) – an export per account: request,
       its state (none, being prepared, ready until), cancel, download,
       delete the copy; built in the background, kept for seven days, the
       mail and the bell when it is ready; contents per question 3. The ZIP
       comes from a small writer of our own or a justified dependency
       (§ 4).
       *Tests:* the handlers', the expiry, another account's export is not
       reachable. *Files:* about 10–15.
    8. [ ] **Download your data** (web) – Account › Profile, the card "Your
       data" (`konto-profil`: "Export being prepared", "Export ready"),
       always shown (only with a privacy policy today; the policy's row
       stays conditional): request, being prepared with Cancel, ready for
       seven days with Download and "Delete copy". 17 new texts, 1 changed.
       *Files:* about 6–9. *Needs:* 16.7; not beside 14.4 (the same page).
17. [ ] **Sign-in, password reset, setup and invitation** – one PR each:
    1. [x] **Suspended account** – server: the sign-in of a suspended
       account answers `account_suspended` once the password (or the
       passkey) was right; before that nothing changes, so nobody learns
       from it whether an account exists. Web: the password step says "Your
       account is suspended. Please contact ‹support›." with the
       organization's support address (`anmelden-erneut`: "Account
       suspended"). Reverses the answer "like a wrong password".
       *Tests:* the handler's (wrong password, right password, passkey), the
       page's. *Files:* about 8–10.
       Done: `POST auth/login` and `POST auth/passkey` answer 422
       `account_suspended` (no `remaining`, no cookie) once the password or
       the passkey of a suspended account was right – before the code of an
       account with an authenticator app is asked for, without a session and
       without counting an attempt (the password's check still counts towards
       the limit of right passwords). A wrong password of a suspended account
       is answered, counted and logged like any known account's
       (`invalid_credentials` with `remaining`, `auth.login_failed` with the
       reason `password`), byte for byte the answer of an unknown account; a
       tampered passkey answer stays `passkey_invalid`. The audit log keeps
       `auth.login_failed` with the reason `locked` ("Sign-in denied, account
       suspended") for the right password or passkey. An account suspended
       between the check and the session is told the same; one suspended
       during the code step goes back to the password (`login_expired`),
       whose answer says so; one deleted in between keeps the answer of a
       wrong password (`users::Since::Removed`). Web: the sentence sits under
       "Stay signed in" (`login_suspended` with the support address of the
       public configuration, plain text as on the board), the password stays
       in the field, which is not marked wrong, and editing it takes the
       sentence away. Two things the canvas did not draw were asked on
       2026-12-09 and added to it: after the right passkey the same sentence
       sits under the passkey's button, on the email step (`Main`, new state
       "Account suspended") and on the password step (the proposal; the
       alternative was the passkey's "didn't work" sentence), and without a
       support address the sentence ends "Please contact your administrator."
       / "Bitte wenden Sie sich an Ihre Administration." (the proposal, the
       app's wording for "your administrator"; the canvas named only the
       English one in a comment). Tests: the handlers' (wrong password and
       its bytes against an unknown account's, right password with and
       without an authenticator app, passkey), the flow's, the page's and
       `a11y.test.ts` in both themes, on desktop and phone, in English and
       German; one Chromium scenario (`login suspended` in
       `scripts/a11y/audit.mjs`, a line beside `login maintenance`). Left to
       17.3: the Chromium scenarios of the passkey's sentence and every
       other state of the boards.
    2. [x] **Multi-factor in the invitation only where required** – server:
       the invitation's answer says whether the organization's requirement
       covers the invited role, and accepting creates the account without
       an authenticator app where it does not. Web (`einladung-4`, tweak
       "Optional"): step 4 offers "Set up later", which leaves out steps 4
       and 5, and the review says "Later under Settings › Security".
       Reverses "mandatory for every invited account" (§ 5).
       *Tests:* the handlers' for both policies and both roles, the wizard's
       tests for both ways. *Files:* about 12–16.
       Done: `GET invites/:token` says `mfa_required`: whether the
       organization's requirement (Administration › Organization › Security,
       `auth::policy`) covers the invited role as of now. `POST
       invites/:token/accept` takes the confirmed key as before or no key at
       all; without one only where the requirement does not cover the role,
       checked again in the transaction against the role and the requirement
       as of then (otherwise 422 `totp_required`, as for a key that is no
       longer the confirmed one), and the account then has neither an
       authenticator app nor recovery codes. A key confirmed although none is
       required counts as before. Either way the first session is a full one
       (`sessions::codes_pending` stays the sign-in's); the requirement
       applies from the next sign-in, which follows `anmelden-pflicht-*`.
       Maintenance mode is unchanged, and `users.invite_accept` in the audit
       log says `mfa`. Web: where `mfa_required` is false, step 4 shows "Set
       up later" under the code field (`WizardFlow.canSkipMfa`, only the
       invitation's; the setup and the sign-in's required setup keep the app
       mandatory). It leads to the review, whose app row says "Not set up"
       with "Later under Settings › Security" and "Change" to step 4, without
       the recovery codes' row; "Back" there leads to step 4 with the key
       still ready, and a code confirmed after all takes "Set up later" back.
       The step bar, the counter ("Step 6 of 6") and the overview (steps 1–5
       ticked) stay as on the way with the app, as on the boards. Not drawn:
       an organization that requires the app between loading and "Activate
       account" – the page returns to step 4 with a new key and without "Set
       up later", without a message (as for a key replaced in another tab).
       Asked after the review (2026-12-09), both as proposed and drawn on
       `einladung-6` since: "Later under Settings › Security" always shows
       whole, the only place that says where to add the app. It shows at
       every height level (like the other second lines it gave way at the
       denser ones, on a phone under about 700 px) and wraps where it does
       not fit one line (in German it ended in "…" on a phone); the
       organization's line under the inviter stays as it was.
       Tests: the handlers' for every requirement and both roles (with and
       without a key, the session, the account's apps and codes, the audit
       log), a requirement or role changed after loading, maintenance and the
       next sign-in under the requirement; the flow's and the page's for both
       ways, in English and German and in a low window; `a11y.test.ts` (step
       4 with "Set up later", the review after it); two Chromium scenarios
       (`invitation step 4 optional`, `invitation step 6 set up later`). The
       end-to-end run's member leaves the app for later, so the next test's
       account is really one without an app (no reset of its second factor
       first); the way with the app stays with the server's and the page's
       tests. `docs/app-contract.md` is not affected.
    3. [x] **Sign-in, state by state** – `Main` (Normal, Empty, Invalid
       email, Passkey autofill, Waiting for passkey, Passkey not recognized,
       Passkey failed, No passkey support, Maintenance, Account suspended),
       `anmelden-erneut` (Normal, Wrong password, Signing in, Too many
       attempts, Server error, Caps Lock, Fresh sign-in, Sign-in expired,
       Maintenance, Account suspended, Waiting for passkey, Passkey not
       recognized, No passkey support), `anmelden-code` (Code from app,
       Invalid code, Code already used, Checking, Too many attempts, Server
       error), `anmelden-backup` (Normal, Invalid code, Checking, Too many
       attempts, Server error), `anmelden-pflicht-1` (Normal, Checking,
       Invalid code, Too many incorrect codes, Server error, Loading key,
       Key failed, Key locked, Name missing, Invalid name, Name at limit),
       `anmelden-pflicht-2` (Normal, Not confirmed), and "No connection".
       What differs is fixed, every state without a test gets one, and the
       sign-in's scenarios in `scripts/a11y/audit.mjs` grow to every state.
       (The password reset was split off as 17.6 on 2026-12-10.)
       *Files:* up to 25. *Needs:* 17.1.
       Done: every state compared with its board, on the desktop (Desktop,
       Notebook and Auto of the device tweak) and the phone, light and dark,
       English and German, with the organization's links, the branding and
       the banner. Fixed in the sign-in's frame (`AuthFrame` with `compact`,
       so for the password reset, the invitation's pages beside its steps
       and "Confirm email" too, whose boards draw it as well): the
       organization's links under
       the card – help, legal notice, privacy policy and terms of use, those
       set, each in a new tab, on the phone between the panel and the bottom
       bar; without a link there is no footer. Fixed on the password step: a
       fresh sign-in (`reauth=1`) keeps its account – no "Change" – and
       "Back" is "Cancel" there, on the desktop and in the phone's top bar,
       leading back to `next` (`docs/app-contract.md` § 5.2 says so, and
       that only `auth_time` tells whether the sign-in was confirmed); like
       "Back" it waits while a request runs or the passkey is asked. Fixed
       in the required setup: the overview's first step is "Sign-in", not
       "Password". Asked on 2026-12-10 and 2026-12-11 (§ 10.3, 34–37; 38 on
       2026-12-12, after the review: "Cancel" stays once the hub accepted the
       fresh sign-in and only the account did not load): a
       rejected code clears the boxes on both code steps, the required setup
       says the sign-in's "No connection" sentence, and Copy and Download
       keep their 44 px hit area there – in these three the app stayed as it
       was; the menu of several authenticator apps is named with everything
       its button shows, the line on the last use too (WCAG 2.5.3, found by
       the new Chromium scenarios), in the app and on the board. The boards
       `anmelden-code`, `anmelden-backup`, `anmelden-pflicht-1` and `-2`
       follow (canvas version `1796944562-9b8a`). The texts match the
       boards; the wording named before ("Please check the email address.")
       is gone from both. Not drawn and kept: the passkey's button greyed
       while another request runs or a lock counts down, its lock's sentence
       (429) and "Something went wrong" under it; "Signing in …" on the
       required setup's "Continue" until the page shows, and a session that
       did not load tried again there; the eye locked with the field; "too
       long" under the password; the code step of a fresh sign-in, with
       "Back" to its password. The banner is the layout's notice bar above
       the page, as before. Tests: the page's for the links (those set, new
       tabs, German, the phone's place, none), for "Cancel" without "Change"
       on the desktop and the phone, and the overview's first step;
       `a11y.test.ts` for every state above (74 cases, light and dark, the
       steps on the phone and in German too); the Chromium scenarios of the
       sign-in cover every state (70: the 17 of `audit.mjs` and 53 in
       `scenarios/sign-in.mjs` – the email step empty, with every link and
       without one, the passkey in the autofill list, waiting, unknown,
       failed, during maintenance, of a suspended account and without
       WebAuthn on both steps, the password's server error and Caps Lock,
       one app, two apps and their menu, "Checking …", server error and the
       lock of both code steps, and the required setup with its key loading,
       not created and locked, the code checking, invalid, locked and with a
       server error, the name missing, invalid and at its limit, the codes
       and "not confirmed", "No connection"; German and the laptop for each
       step).
    4. [x] **Setup, state by state** – `einrichtung-1` (Normal, Invalid
       token, Token locked, Checking, Token accepted, Server error), `-2`
       (Normal, Invalid name, Name at limit), `-3` (Normal, Caps Lock), `-4`
       (Normal, Checking, Invalid code, Too many incorrect codes, Server
       error, Loading key, Key failed, Name missing, Invalid name, Name at
       limit), `-5` (Normal, Not confirmed), `-6` (Normal, Setting up, Server
       error), and "No connection". What differs is fixed, every state
       without a test gets one, and the setup's scenarios in
       `scripts/a11y/audit.mjs` grow to every state. (The invitation was
       split off as 17.5 on 2026-12-10.)
       *Files:* up to 25. *Needs:* 17.2.
       Done: every state compared with its board, on the desktop (Desktop,
       Notebook and Auto of the device tweak) and the phone, light and dark,
       English and German. Fixed in the guest pages' frame (`AuthFrame`,
       `AuthShell`, `AuthResult`, so for the sign-in, the password reset and
       the invitation too): no swipe back on the phone any more (the boards
       have none since 2026-11-24, "going back is the Back button's job";
       `auth-swipe.ts` is gone), and the 40 px language and theme buttons in
       the card's top row get a 44 px hit area, as on the boards (the top
       bar's are 44 px themselves). Fixed in the setup: the room kept above
       the step overview for the heading of step 4 is that of the common
       heading size with a soft hyphen in its long word, as the board's – it
       never pushes the overview down; the step's own heading stays smaller
       and unbroken (`MFA_TITLE_CQI`). "Finish setup" is a long
       label: where the pill is narrow – the phone's bottom bar, the action
       row under the overview – it is set at 15 px with less space around
       it, and in a bottom bar under 372 px its check goes, as on the board
       (`Primary.long`, also "Activate account"). Asked on 2026-12-10
       (§ 10.3, 32 and 33): Copy and Download keep their 44 px hit area, now
       drawn on `einrichtung-5`; the review's note on what comes next is gone
       in the setup and the invitation, on the boards and in the app (its
       four messages too), and a server error shows right under the summary.
       The texts match the boards; the one wording named before ("The
       passwords match") is gone from them – both announce "Passwords
       match". Not drawn and kept: a home page that did not load after
       "Finish setup" is tried again, "Setting up …" staying until it shows.
       Tests: the page's for "Checking …" on the token and the code step
       (the boxes read-only, Back locked, nothing sent twice), the long
       label and the server error right under the summary;
       `setup-heads.test.ts`; `a11y.test.ts` for every state above (27
       cases, light and dark); the Chromium scenarios of the setup in
       `scripts/a11y/audit.mjs` cover every state (27: the six steps,
       "token checking", "token invalid", "token locked", "token server
       error", "token accepted", "name invalid", "name at limit", "caps
       lock", "key loading", "key not created", "code checking", "code
       invalid", "code locked", "code server error", "app name missing",
       "app name invalid", "app name at limit", "codes not confirmed",
       "finishing", "finish error", "no connection"). Left to 17.5: the
       invitation's boards, among them the room for its step 4's heading
       (`invite-heads.ts`) and the hit area of `einladung-5`'s Copy and
       Download.
    5. [ ] **Invitation, state by state** – `einladung-1` (Normal, Loading,
       Administrator, Without inviter), `-2` (Normal, Invalid name, Name at
       limit, Administrator, Name from the invitation), `-3` (Normal, Caps
       Lock), `-4` (as `einrichtung-4`, and Key locked), `-5` (Normal, Not
       confirmed), `-6` (Normal, Activating, Server error, Maintenance),
       `einladung-abgelaufen` (Normal, Sending, Locked, Server error,
       Without system email, Invalid link), `einladung-ladefehler` (Normal,
       Checking). What differs is fixed, every state without a test gets
       one, and the invitation's scenarios in `scripts/a11y/audit.mjs` grow
       to every state. The shared parts of the setup (17.4) stay as they are
       unless a board of the invitation differs.
       *Files:* up to 25. *Needs:* 14.4, 17.3.
    6. [ ] **Password reset, state by state** – `passwort-vergessen`
       (Normal, Invalid email, Sending, Server error, Locked, Without system
       email, Signed in), `passwort-link-gesendet` (Normal, Can resend, Sent
       again, Resend locked, Resend error, Signed in), `passwort-neu`
       (Normal, Caps Lock, Mismatch, Saving, Server error, Locked),
       `passwort-geaendert`, `passwort-link-ungueltig`. What differs is
       fixed, every state without a test gets one, and the password reset's
       scenarios in `scripts/a11y/audit.mjs` grow to every state. The
       sign-in's frame and shell (17.3) stay as they are unless a board of
       the password reset differs.
       *Files:* up to 25. *Needs:* 14.4, 17.3.
18. [ ] **Error pages** – canvas page "Error pages", one PR each:
    1. [x] **Error pages** – `ErrorView` of `@roedy/ui` and the hub's error
       page in the look of the sign-in (`fehler-nicht-gefunden`: "Page not
       found", "Something went wrong", "Trying again"; `fehler-gateway`:
       "No access" (403 `no_app_access`), "Access denied" (403
       `origin_mismatch`), "App not reachable" (502), "App not ready" (503
       `app_not_ready`), "App switched off" (503 `app_disabled`),
       "Maintenance" (503), "Maintenance (hub page)", "Timeout" (504),
       "Trying again"). The card with the tilted deck behind it; the brand
       and a kicker in the card's top row; the tile in rose for what went
       wrong and in the accent for what is on purpose (not ready, switched
       off, maintenance); heading, text, the note for administrators
       (maintenance); the main action as a pill ("Try again" or "Go to
       overview"), a second one as a link (Back, "Go to overview", or "Sign
       out" on the hub's maintenance page); "Contact support" only with the
       organization's support address (a gateway's error loads nothing
       further, the maintenance page does); the legal links in the footer;
       on the phone brand and kicker in a bar on top and the main action in
       a bar at the bottom; no buttons for language and theme. The gateway
       and the contract (§ 12) stay as they are: the page still reads
       `<meta name="roedy-error">`.
       *Tests:* `ErrorView.test.ts`, `error.test.ts`, a11y, and the
       gateway's and not-found scenarios of `scripts/a11y/audit.mjs` for
       every state.
       *Files:* about 12–18.
       Done: `ErrorView` draws the sign-in's card as on the boards: on the
       desktop the card with the deck tilted behind it, brand (logo and name)
       and kicker in its top row; the tile rose for what went wrong (404, 403,
       500, 502, 504) and in the accent for what is on purpose (`ERRS` got the
       tone, `ErrorPage`; not ready and maintenance bob gently); heading (it
       takes the focus), text and the administrators' note; "Try again" as the
       accent's pill, which spins with "Loading" for at least 900 ms (500
       without animations) before it runs the layout's `retry` or reloads the
       page – then until the new page is there, which for a gateway's 504 may
       take a while –, otherwise "Go to overview"; the second action as a
       quiet link ("Go to overview", "Sign out" on the hub's maintenance page,
       "Back"); "Contact support" with the error's kicker as the mail's
       subject; the organization's help, legal notice, privacy policy and
       terms of use, those set, in the footer, each in a new tab. On the phone
       (`ui.isMobile`) brand and kicker in the bar on top, the card as the
       panel and the main action in the bar at the bottom; crossing its width
       keeps the focus where it was (the heading, an action, the support
       link). No buttons for language and theme, no notice bar. Question 24:
       the hub's error page loads the public configuration for a gateway's
       error (`session.loadConfig`, the session still not; five seconds at
       most, `CONFIG_WAIT_MS`) and waits for the layout's session for the
       router's, so that the brand does not change under the eyes; without an
       answer the hub's own brand, without "Contact support" and links. The
       session's failure page and the hub's maintenance page pass brand,
       support and links too, and `legalLinksOf` gives help and terms of use
       as well. The icons are the boards' "App:" ones (`ti-plug-off`,
       `ti-clock-exclamation`). Not drawn, kept in the new look: "Access
       denied" inside the settings' frame (only the card's content, in the
       middle on the desktop, the kicker above the tile, both actions in the
       panel on the phone too), the session's failure page ("Something went
       wrong" with the layout's "Try again") and "No connection" (`offline`,
       until 18.2 draws its own page). The Chromium audit's error scenarios
       cover every state of both boards and "Access denied" inside the
       settings' frame, each in English and in German, "Trying again" of 500
       and 502 included (the router's 500 by a page whose module does not
       load).
    2. [ ] **Offline page** – `fehler-offline` ("Waiting", "Checking"): the
       kicker "Offline", the scene (device, broken line, server), the
       status with a bar that counts down; it waits 5, 10, 20 and from then
       on 30 s, "Try now" tries at once and so does the browser's `online`
       event; an attempt loads the session again and shows "Checking" for
       about a second, a failed one shakes the card; no "Go to overview",
       no line that nothing is lost.
       *Tests:* the timing with fake timers, the page's, a11y, the offline
       scenario of `scripts/a11y/audit.mjs` for both states.
       *Files:* about 6–10. *Needs:* 18.1.
19. [ ] **Home** – one PR:
    1. [ ] **Home page, state by state** – `startseite` (Normal, Loading, No
       apps, No access, Load error; opened: search, notifications, account
       menu, apps menu) on desktop and phone against the home page as it
       is; what differs is fixed. The sections the canvas keeps switched
       off stay out (question 20).
       *Files:* up to 10.
20. [ ] **Close** – one PR:
    1. [ ] **Clean-up** – the frame's temporary list once it is empty; the
       components, styles, texts and tests no page uses any more (question
       19 for what `@roedy/ui` keeps exporting); § 5 rewritten as what is
       built (the routes with `users/[id]`, one frame for settings and
       administration, the error pages), `README.md` where it shows or
       names the old pages; one full run of every scenario and of the
       end-to-end tests. Last, the canvas is read once more for changes
       since 2026-12-07: what changed becomes new items here.
       *Files:* up to 40. *Needs:* everything above.
21. [ ] **Account and Administration as entries of the hub** – decided on
    2026-12-09 in the canvas (page Home, the note "Account and
    Administration · entries of the hub"; boards `startseite`, `konto-*`,
    `verwaltung-*`): as Mail, Calendar and Contacts are entries of the
    webmail, Roedy Hub, Account and Administration are the entries of the
    hub, and the gear always opens the settings of the app that is open.
    One PR each:
    1. [x] **Header, apps menu, account menu and texts** – the hub's header,
       its apps menu, the frame's app switcher and the account menu in the
       new order; Account's texts; contract § 5.4 and § 5.5.
       Done: `@roedy/ui`'s `Header` shows on the desktop the entry that is
       open (`entry`): the brand, Account's plate (the user's picture or
       initials on the avatar's soft colour, tilted, with "Roedy Account") or
       Administration's (the shield on lavender, "Roedy Admin") – the plate
       of 14.6 after ≡, now the entry's: `entry` with `accountHref`,
       `openAccount`, `adminHref` and `openAdmin` took the place of 14.6's
       `area`, `areaHref` and `openArea`; the
       shield is gone from the toolbar, the gear shows only with
       `settingsHref` (an app's own settings, `,` as its shortcut). Its
       `AppsMenu` lists the hub's entries first – Roedy Hub, Account (round,
       as the avatar), Administration for administrators –, a line, then the
       apps; the open entry is marked and only closes the menu; ↑/↓ move by
       rows across the line. `AccountMenu`: "Manage account" to Account's
       Profile, Administration for administrators, no "Settings" row (on
       the phone either). The web app: Account's plate, its item and
       "Manage account" lead to Profile (`/settings/profile`; the Overview
       they were to open is struck, 16.1), Administration to `/admin/users`;
       no "," shortcut ("/" and "[" stay); "Access denied" keeps the brand.
       `<roedy-app-switcher>`
       shows the same order: the hub's icon (`/branding/app-icon-192.png`)
       and name, Account with the user's picture or initials on the avatar's
       colour (`user` of `GET /api/v1/session`), the shield, a line, the
       apps; a hub's entry is marked by the page's path. Texts: Account's
       pages are "Account" in the sidebar, the phone's list and the
       document's title ("{page} · Account · {hub}"), the sidebar's first
       group "Personal", the search's group "Account and administration",
       and the invitation's review and the multi-factor reset point to
       "Account › Security"; the canvas took over the last two. Left out:
       the route stays `/settings` (renaming it to `/account` is a PR of its
       own, only on request); Roedy Webmail follows in its own repository.
       The entries' look and names changed in the canvas afterwards: 21.3.
    2. [ ] **The account menu in the frame** – `<roedy-account-menu>` in
       `GET /api/v1/frame.js` (contract § 5.5), decided on 2026-12-09 so that
       every app offers appearance and language the same way: the avatar
       (picture or initials on its colour, the online dot) and its menu as in
       the hub's header – name and address, "Manage account" (`hub.account`),
       Administration for administrators (`hub.admin`), appearance and
       language as segments that change the shared settings (`PUT
       /api/v1/settings`, § 6.1; the app follows them as it does today) and
       sign-out (`POST /api/v1/auth/logout`, then the hub's sign-in); a sheet
       on the phone. Plain DOM in a shadow root as the other parts of the
       frame, keyboard and screen reader as `@roedy/ui`'s `AccountMenu`.
       *Tests:* the element's (menu, segments, sign-out, signed out, no
       connection, both languages and themes, axe), the end-to-end test of
       the example app. *Files:* about 8–12. *Needs:* 21.1.
    3. [x] **The hub's entries as on the canvas** – added on 2026-12-12: the
       canvas changed the entries after 21.1 (2026-12-10 and 2026-12-11;
       boards `startseite`, `konto-*`, `verwaltung-*`, read in the version
       `1797045272-90d4`).
       Done: the home page's header shows the hub's logo with "Roedy Hub" –
       the product's name, the same in every language, no longer the
       organization's (that one stays in the document's title, the search's
       placeholder, the greeting's line and the guest pages). Account and
       Administration have logos of their own, the same for everyone:
       `@roedy/ui`'s new `AppIcon` draws the mark on its plate – Account's
       person in front of a card on orchid (a new colour of the palette,
       `--orchid` / `--orchid-ink`), Admin's shield in front of three tiles
       on lavender; the marks' geometry is the canvas's and lives in
       `@roedy/tokens` (`APP_ICONS`), so that the frame draws the same.
       `Header`: Account's and Admin's plate is the logo, tilted, with "Roedy
       Account" / "Roedy Admin" – no longer the user's picture or initials
       (the avatar at the header's end shows those) nor a shield glyph.
       `AppsMenu` and `<roedy-app-switcher>`: the hub's entries by their
       short names Hub, Account and Admin, in German too; every tile in the
       same shape (Account no longer round), Account and Admin with their
       logos; only the open entry of the hub is tilted – in an app none is,
       and an app's own tile never (as in the Mail canvas). The switcher no
       longer reads `user` or `hub.name` of `GET /api/v1/session`; contract
       § 5.5 says so. Asked on 2026-12-12, because the brief still named the
       state of 2026-12-10 ("Roedy Home"; Home, Account, Admin; Admin's
       shield glyph on lavender): build the canvas of 2026-12-11 with the
       logos – answered "as on the canvas of today, with the logos". The
       canvas was not changed. Kept where the canvas draws nothing: the
       hub's tile is the organization's logo where the branding sets one
       (`Logo`, in the switcher `/branding/app-icon-192.png`), and the
       switcher's row "Home" while its list loads, fails or the user is
       signed out. Still different from the canvas of 2026-12-11, not part
       of this item and not yet in the plan: every app in its own primary
       colour and the branding without one; the hub's pages under `/hub/`;
       Hub with a sidebar and a page Notifications of its own; the entries'
       logos on the home page, in the search's groups and in the lists (app
       access, audit log); the phone's overview boards of Account and Admin;
       no "Back to home" in the sidebar; and the hub's own mark, whose
       squares the canvas draws slightly larger than `Logo` does.

### 10.5 Order

Two tracks that can run side by side without sharing a hot spot (§ 10.1); one
row is one session per track. Within a track the order may change where the
"Needs" of the items allow it.

| Step | Track A: frame and administration | Track B: server, settings, guest and error pages |
|---|---|---|
| 1 | 14.2 `@roedy/ui`: frame pieces | 14.1 Tokens, then 15.2 Password link (server) |
| 2 | 14.3 `@roedy/ui`: new pieces | 17.1 Suspended account |
| 3 | 15.1 Into the settings' frame | 17.2 Multi-factor in the invitation |
| 4 | 15.3 A person's page | 18.1 Error pages |
| 5 | 15.4 Users | 14.4 Without system email |
| 6 | 15.5 Apps | 18.2 Offline page |
| 7 | 15.6 An app's page | 16.5 Access tokens (server) |
| 8 | 15.7 Organization | 16.7 Download your data (server) |
| 9 | 15.8 Branding | 16.2 Appearance |
| 10 | 15.9 Banner | 16.3 Language & region |
| 11 | 15.10 Email | 16.4 General |
| 12 | 15.11 Maintenance | 16.6 Access tokens (web) |
| 13 | 15.12 Updates | 16.8 Download your data (web) |
| 14 | 15.13 Audit log | 17.3 Sign-in |
| 15 | 19.1 Home page | 17.4 Setup, 17.5 Invitation, 17.6 Password reset |
| 16 | 21.2 The account menu in the frame | – |
| 17 | 20.1 Clean-up | – |

16.1 Overview is struck (2026-12-10); 21.3 was worked on right after 21.1,
outside the tracks. The two layout changes of track B
(16.2's "No connection", and 18.1 where the hub's maintenance page sits in
the layout) start only after 15.1 is merged, and 14.4 only after 15.3; the
table respects both.

### 10.6 Not part of the alignment

- The home page's sections the canvas keeps switched off (question 20).
- Presence of other accounts (question 11).
- The apps' own pages: the canvas shows the hub only.
- The open points of § 7; none of them is on the canvas.
