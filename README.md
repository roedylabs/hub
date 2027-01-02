<div align="center">

<img src="apps/web/static/_hub/favicon.svg" alt="Logo of Roedy Hub" width="88" height="88">

# Roedy Hub

**Your self-hosted apps, as one suite.**

Roedy Hub gives every Roedy app the same address, sign-in, search and bell.

[Quick start](#quick-start) · [What it does](#what-it-does) · [Documentation](#documentation) · [Build an app](#build-an-app)

<!-- With a fixed dark theme GitHub ignores the width in dark sources and takes the first: keep the wide film first. -->
<p>
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/overview.webp">
  <source media="(min-width: 641px) and (prefers-color-scheme: dark)" srcset="docs/images/tour-desktop-dark.webp">
  <source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="docs/images/tour-phone-dark.webp">
  <source media="(max-width: 640px)" srcset="docs/images/tour-phone-light.webp">
  <img src="docs/images/tour-desktop-light.webp" width="960" alt="A tour of Roedy Hub: signing in with a passkey, the home page with the apps Mail, Calendar and Contacts, a new email arriving at the notification bell, the app switcher leading to the calendar, and a search for “design” that finds emails, an event and a person.">
</picture>
</p>

</div>

> [!NOTE]
> **The apps in these pictures are on their way.** [Roedy Webmail](https://github.com/roedylabs/webmail) will bring
> Mail, Calendar and Contacts; the hub itself is what you see here. It is still young (0.x), so read the
> [release notes](https://github.com/roedylabs/hub/releases) before you update.

## What it does

### One sign-in

Sign in once, with a passkey or with a password and a code from your authenticator app, and every app knows you. No app
ever sees your password: the hub sends a signed identity along with each request, good for a minute at most.
Invitations, password resets, a list of your signed-in devices and access tokens for the hub's API come with it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/one-sign-in-dark.webp">
  <img src="docs/images/one-sign-in-light.webp" alt="The sign-in page with the choice of email address or passkey, next to it the account's security page: “Well protected”, with an authenticator app, ten recovery codes and two passkeys.">
</picture>

### One frame

The bell, the app switcher and the account menu are the hub's. They sit in the same place in every app and take on its
colour. Theme, language, text size and time zone are set once and apply everywhere. An app includes one script for all
of this, and gets what is new without a release of its own.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/one-frame-dark.webp">
  <img src="docs/images/one-frame-light.webp" alt="Three app windows, one behind the other: Contacts in blue, Calendar in green and Mail in teal, all with the same header. In front, the app switcher is open and shows Start, Account, Admin, Mail, Calendar and Contacts.">
</picture>

### One bell

What your apps have to tell you arrives at one bell, live in every open tab. For each topic you choose the bell, email
or push, which also reaches you with the browser tab closed. Emails come one by one, every morning or every Monday.
Quiet hours and a pause keep nights and holidays free; security notices still get through.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/one-bell-dark.webp">
  <img src="docs/images/one-bell-light.webp" alt="The open notification bell with a new email, an invitation and a new sign-in, next to it the settings: for each topic a choice of bell, email and push, and quiet hours from 22:00 to 07:00.">
</picture>

### One search

Type a word and the hub asks your apps. Emails, events and people stand side by side, next to the hub's own pages and
settings. Each app answers only with what you may see.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/one-search-dark.webp">
  <img src="docs/images/one-search-light.webp" alt="A search for “design” on a computer and for “sam” on a phone, each with hits from Mail, Calendar and Contacts.">
</picture>

### One place to run it

Invite people and decide who may open which app. Pair a new app with a code, switch one off, or close everything for
maintenance. The hub backs itself up every day and restores a backup in the browser, tells you when an update is out,
shows a banner in every app and keeps an audit log of who changed what.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/administration-dark.webp">
  <img src="docs/images/administration-light.webp" alt="Cards of the administration: the list of users with role and status, the apps with one waiting for pairing, the schedule of the automatic backups, an available update and the audit log.">
</picture>

### On every screen

Light or dark, in English or German, on a phone as on a computer. The pages are made for the keyboard and for screen
readers, and checked with axe against WCAG 2.2 AA.

<img src="docs/images/everywhere.webp" alt="Three phones: the home page in light colours, the inbox in dark colours and the home page in German.">

### Small and complete

| ~14&nbsp;MB | ~15&nbsp;MB | 1&nbsp;container |
| :---: | :---: | :---: |
| image | of memory when idle | with its database and its own HTTPS |

The hub gets its certificate from Let's Encrypt and renews it by itself. There is no reverse proxy to set up, no
database server and no cache. Prefer your own certificate or proxy? [Both work](docs/ops.md#tls). The image is signed
and made for x86-64 and ARM64.

## Quick start

You need a host with Docker, a DNS name that points at it, and ports 443 and 80 open.

```sh
mkdir roedy && cd roedy
for f in compose.yml .env.example; do
  curl -fsSLO "https://raw.githubusercontent.com/roedylabs/hub/main/deploy/$f"
done
cp .env.example .env && chmod 600 .env
```

Set these three in `.env`. The second accepts the terms of service of Let's Encrypt, the third stays with 0.1 and its
fixes:

```sh
ROEDY_PUBLIC_URL=https://app.example.com
ROEDY_ACME_AGREE_TOS=true
ROEDY_IMAGE_TAG=0.1
```

Start the hub and read the setup token from its log:

```sh
docker compose up -d
docker compose logs roedy-hub | grep Setup-Token
```

Open `https://app.example.com/setup`, create the first administrator with the token, and
[pair your apps](docs/ops.md#pairing-an-app).

[Installation](docs/ops.md#installation) explains every step, and how to get the certificate
[by DNS](docs/ops.md#dns-01-with-desec) when the host is not reachable from the internet.

## Build an app

An app runs in a container of its own, under a path of the hub's address. It needs no sign-in, no passwords and no
sessions: the hub forwards the requests, streams and WebSockets too, and says with each of them who is asking.

```text
Browser ──HTTPS──► Roedy Hub ─┬─ /hub/…, /login, /api/v1/…   its own pages
                              └─ /webmail/… ──► the app's container, with a signed identity
```

The [app contract](docs/app-contract.md) describes everything an app needs, without a look at the hub's code. Svelte
components ([`packages/ui`](packages/ui)), design tokens ([`packages/tokens`](packages/tokens)) and an
[example app](crates/example-app) help you start. All apps share one origin, so install only those you trust as much as
the hub itself ([trust model](docs/app-contract.md#2-trust-model)).

## Documentation

- [Operations](docs/ops.md): installation, TLS, configuration, backups, updates, pairing
- [App contract](docs/app-contract.md): how an app connects to the hub
- [Contributing](CONTRIBUTING.md): development setup, checks, conventions
- [Security policy](SECURITY.md): how to report a vulnerability

Server in Rust (axum, SQLite), web app in Svelte 5. Contributions are welcome.

## License

Roedy Hub is free software under the [GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`).
