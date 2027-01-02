# Operating Roedy Hub

> Installation with Docker Compose, configuration, built-in TLS, data directory, backups and restore, updates and the
> update check, pairing an app, maintenance mode and the banner, the gateway, events, health and the resource budgets. Installation, backup and update steps are
> taken over from Roedy Mail's `docs/ops.md` and adapted.

Roedy Hub is a single binary with an embedded web app and an SQLite database. It needs no reverse proxy: it
terminates TLS itself and gets its certificate from an ACME CA such as Let's Encrypt on its own ([TLS](#tls)). It
listens on three ports: the **public** HTTPS port, a plain **HTTP** port that only answers ACME challenges and
redirects to HTTPS, and the **internal** one, which only the apps reach over the private network
([app contract › Internal API](app-contract.md#7-internal-api)). It is shipped as the Docker image
`ghcr.io/roedylabs/hub` for `linux/amd64` and `linux/arm64`.

```
Browser ──HTTPS──► roedy-hub :8443 (public, published as 443) ──► /data (SQLite, key, certificate)
        ──HTTP───► roedy-hub :8080 (ACME HTTP-01 and redirect, published as 80)
                          │ /<slug>/… ──► the app's container
        apps (network roedy-apps) ──HTTP──► roedy-hub :8081 (internal, never published)
```

Only the hub and the Roedy apps run as containers; there is no proxy or other infrastructure image. A proxy of your
own still works with `ROEDY_TLS=off` ([Behind your own proxy](#behind-your-own-proxy)).

## Requirements

- **Host:** Linux with Docker and Compose v2, `linux/amd64` or `linux/arm64`. The hub needs about 15 MB of memory when
  idle (budget: 40 MB); the image is about 12 MB (budget: 25 MB), see [Budgets](#budgets).
- **Own host name**, such as `app.example.com`, whose DNS (`A`, and `AAAA` if the host has IPv6) points at the host,
  and port 443 open to the internet – port 80 as well for the redirect from `http://` and as a fallback for the
  certificate ([TLS](#tls)). Nothing else may use these ports on the host. The hub needs the root `/` of its origin;
  the apps live under `/<slug>/` of the same origin, a sub-path for the hub does not work.
- **Outgoing connections:** HTTPS to the Stalwart server of the system mails (Administration › Email: its address, the
  email address of the hub's own account there and an app password of it) and whatever the apps need. For the [update check](#update-check) (on by default, off with
  `ROEDY_UPDATE_CHECK=off`): HTTPS to `api.github.com` and to the release feeds the apps name. With
  `ROEDY_GEOIP=country` or `city` ([Places from GeoIP](#places-from-geoip), off by default): HTTPS to
  `download.db-ip.com`.
- **Time:** an accurate clock (NTP); authenticator app codes, sessions and the identities for the apps depend on it.

## Installation

### With Docker Compose

The basis is [`deploy/compose.yml`](../deploy/compose.yml): the hub, the volume for its data and the private network
`roedy-apps`, which it shares with the apps. The apps are not in it: each brings a Compose file of its own and joins
that network ([Pairing an app](#pairing-an-app)). Only the hub publishes ports: `443` (HTTPS, its port `8443`) and
`80` (HTTP, its port `8080`), TCP only. It runs with `ROEDY_TLS=acme` and gets its certificate from Let's Encrypt by
itself ([TLS](#tls)).

In `roedy-apps` the hub reaches each app at its container's name and port, and the apps reach the hub's internal
listener at `http://roedy-hub:8081`. This listener binds to the hub's fixed address in the network
(`ROEDY_INTERNAL_LISTEN`, default `172.30.240.254:8081`) and is never published; the apps publish nothing either, so
only the hub reaches them. The hub runs as an unprivileged user with a read-only file system, no capabilities and
`no-new-privileges`: it listens on the unprivileged ports 8443 and 8080 in its container, Docker publishes them as 443
and 80.

1. Put `compose.yml` into a directory, such as `/opt/roedy`, and create a `.env` file next to it from the template
   [`deploy/.env.example`](../deploy/.env.example):

   ```sh
   for f in compose.yml .env.example; do
     curl -fsSLO "https://raw.githubusercontent.com/roedylabs/hub/main/deploy/$f"
   done
   cp .env.example .env && chmod 600 .env
   ```

   It lists every variable of `compose.yml`. Replace `app.example.com` with your own host name; the minimum is:

   ```sh
   ROEDY_PUBLIC_URL=https://app.example.com
   ROEDY_ACME_AGREE_TOS=true
   ROEDY_IMAGE_TAG=0.1
   ```

   `ROEDY_PUBLIC_URL` is required: the hub gets the certificate for its host and uses it for links in mails and as
   the issuer of the identities. `ROEDY_ACME_AGREE_TOS=true` accepts the terms of service of the CA (Let's Encrypt's
   Subscriber Agreement); without it the hub does not start. For a first try, set Let's Encrypt's staging directory
   as `ROEDY_ACME_DIRECTORY` (see `.env.example` and [TLS](#tls)). A fixed version in the tag (`0.1` follows the
   patches of 0.1.x, `0.1.0` is exactly that version) makes updates predictable; `latest` is the default.
   Pre-releases such as `0.2.0-rc.1` are only available under their own name.

   **Recommended with the domain at [deSEC](https://desec.io):** validate by DNS-01, so the CA never has to reach
   the host. Create a [scoped token](#dns-01-with-desec) and store it next to `compose.yml` for the hub's user only:

   ```sh
   sudo sh -c 'umask 077 && cat > desec_token'   # paste the token, then Ctrl-D
   sudo chown 65532:65532 desec_token            # ROEDY_UID:ROEDY_GID if you changed them
   ```

   Then name this file in `.env`, which turns DNS-01 on:

   ```sh
   ROEDY_DESEC_TOKEN_SECRET=./desec_token
   ```

   With it, `compose.yml` sets `ROEDY_ACME_CHALLENGE=dns-01`, `ROEDY_ACME_DNS_PROVIDER=desec` and
   `ROEDY_DESEC_TOKEN_FILE=/run/secrets/desec_token`, the file mounted as the Docker secret `desec_token`. It may also
   lie elsewhere on the host, but belongs in no repository and no backup of `.env`.

2. Make sure the DNS name points at the host and ports 443 and 80 reach it from the internet (firewall, cloud
   security group) – with DNS-01 the CA does not need them, only your users need 443, and 80 just redirects –,
   then start and check the health (the image is public, no `docker login` needed):

   ```sh
   docker compose up -d
   docker compose logs -f roedy-hub                 # … TLS certificate issued
   docker compose ps                                # roedy-hub: healthy
   curl -fsS https://app.example.com/readyz         # {"status":"ok"}
   docker compose logs roedy-hub | grep Setup-Token
   ```

   The certificate usually arrives within a minute; until then the container is `starting` (up to 3 minutes) and
   HTTPS only answers the CA. If it fails, the log says why ([TLS](#tls) › First start).

3. Open `https://app.example.com/setup` and enter the setup token to create the first administrator. Then pair the
   apps ([Pairing an app](#pairing-an-app)).

The commands here run in the directory of `compose.yml`; from another directory use `-f <path>/compose.yml`. The
project is called `roedy`, so the hub's volume is `roedy_roedy-hub-data`; the network is called `roedy-apps` whatever
the project's name, because the Compose files of the apps refer to it.

**Subnet:** the network `roedy-apps` has the fixed subnet `172.30.240.0/24` for the hub's fixed address in it,
`172.30.240.254`. If it collides with a network of the host or another Docker network (`Pool overlaps with other one on
this address space`), set `ROEDY_APPS_SUBNET` and `ROEDY_HUB_APPS_IP` in `.env` together, e.g. `10.250.40.0/24` and
`10.250.40.254`. Keep the hub's address at the end of the subnet: Docker gives every app the first free address, so an
app could otherwise take the hub's while the hub is down, for example when the host boots, and the hub would not start
(`Address already in use`). To change the subnet later, run `docker compose down` in the directory of each app and then
of the hub, so that the next start creates the network anew; the volumes stay.

**Bind mount instead of a volume:** a host directory must belong to the container's user (default 65532:65532),
otherwise the hub does not start (`Permission denied`):

```sh
sudo install -d -o 65532 -g 65532 -m 700 /srv/roedy-hub
```

and in `compose.yml` `- /srv/roedy-hub:/data` instead of `- roedy-hub-data:/data`. The data directory must be on a
local file system, not on NFS or SMB: SQLite in WAL mode needs shared memory and reliable locks.

**Container user:** the hub runs as user and group 65532 (the image's `USER`). For other IDs set `ROEDY_UID` and
`ROEDY_GID` in `.env`; never 0 (root). A new instance then needs a bind mount created with these IDs (a new named
volume takes owner 65532 from the image); for an existing volume change the owner once while the hub is stopped:

```sh
docker compose stop roedy-hub
docker run --rm -v roedy_roedy-hub-data:/data alpine:3.25 chown -R 1500:1500 /data
docker compose up -d
```

**Verifying the image:** every release carries an SBOM and provenance as attestations and is signed keylessly with
[cosign](https://github.com/sigstore/cosign) by the release workflow:

```sh
cosign verify ghcr.io/roedylabs/hub:0.1.0 \
  --certificate-identity https://github.com/roedylabs/hub/.github/workflows/release.yml@refs/tags/v0.1.0 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

**Licences:** the hub is free software under the [AGPL-3.0](../LICENSE). It carries the licence texts of everything in it
that others wrote; read them under Administration › Apps › Roedy Hub, or fetch them without signing in from
`https://<your host>/_hub/licenses.json`. The archives of a release have the hub's licence and that list next to the
binary. An app that names its source code and its licences has both on its own page there; the hub asks the app for the
list, so its container has to run (the app may be switched off). Everyone who uses the hub finds the source code of the
hub and of their apps under Account › General. If you run a changed hub, set `ROEDY_SOURCE_URL` to the address of your
source code: section 13 of the AGPL-3.0 has you offer it to everyone who uses your version over the network, and without
the variable the link leads to the original.

**Building it yourself:** `just dist` (needs [Zig](https://ziglang.org), `cargo-zigbuild`, `cargo-auditable`,
`cargo-about` for the licence texts of the Rust crates, and the Rust targets `x86_64-unknown-linux-musl` and
`aarch64-unknown-linux-musl`; `just dist x86_64-unknown-linux-musl` for one), then `just image` or
`docker buildx build --platform linux/amd64,linux/arm64 .`. The Dockerfile only packages the binaries from `dist/`.
`just smoke` runs the image's smoke test, `just smoke-compose` the one of the Compose setup (with `just dist-example`
and `just image-example` for the example app).

### Behind your own proxy

If a reverse proxy of your own (or a load balancer) must terminate TLS, set `ROEDY_TLS=off`: the hub then serves plain
HTTP on its port `8080` (`ROEDY_LISTEN`) and has no HTTP-only port. In `compose.yml`, replace the two `ports` with
one that only the proxy reaches, e.g. `"127.0.0.1:8080:8080"`, and set `ROEDY_TRUST_PROXY`. The proxy must:

- **append `X-Forwarded-For`**, and the hub's port must be reachable only through it. `ROEDY_TRUST_PROXY=true` (one
  proxy) makes the hub take the client IP for rate limits, sessions and the audit log from the entry the proxy
  appended, and send HSTS. With another proxy in front (such as a CDN), use `2` and let the rear proxy trust the
  front one. Each app uses the hub's value plus one as its own `ROEDY_TRUST_PROXY`.
- **pass request and response headers through unchanged**, in particular `Cookie`, `Origin`, `Sec-Fetch-*`, the
  hub's Content Security Policy and the apps' headers.
- **stream** request and response bodies, Server-Sent Events and WebSockets (`Upgrade`) without buffering, without
  a body size limit (uploads to the apps) and with a read timeout of at least 300 seconds (the hub's own limit for an
  app's response, [Gateway](#gateway)); it must not compress `text/event-stream`.
- forward **every path** of the origin to the hub, never the internal port `8081`.

## Pairing an app

An app runs from a Compose file of its own in a directory of its own, such as `/opt/roedy-example`, and is started,
stopped and updated there, apart from the hub. It joins the hub's network and connects to the hub once, with a pairing
code ([app contract › Pairing](app-contract.md#9-pairing)). Every app brings its Compose file and documents its
settings; this is what one looks like, here for the contract's example app with the slug `example`:

```yaml
name: roedy-example

services:
  roedy-example:
    image: roedy-hub-example:dev
    container_name: roedy-example
    restart: unless-stopped
    user: "65532:65532"
    environment:
      ROEDY_PUBLIC_URL: https://app.example.com/example # the hub's, plus the slug
      ROEDY_HUB_INTERNAL_URL: http://roedy-hub:8081
      ROEDY_TRUST_PROXY: 1 # the hub's value plus one
      ROEDY_PAIRING_CODE: ${ROEDY_PAIRING_CODE:-}
    networks:
      - roedy-apps
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true

networks:
  roedy-apps:
    external: true
```

- **Network:** `roedy-apps` belongs to the hub's Compose file, so start the hub before the first app. Containers find
  each other there by name: no two apps may use the same one.
- **No `ports`:** an app is reached through the hub only and never published.
- **Restrictions:** the same as the hub's – an unprivileged user, a read-only file system, no capabilities and
  `no-new-privileges`.
- **Data:** an app that stores something has a volume for it, with the credentials it got when pairing. The example app
  keeps them in memory only, so it needs a new code at every start; its image is not published (`just dist-example` and
  `just image-example` build it).

To pair it:

1. In the hub: **Administration › Apps › Add app** with the app's slug (`example`) and its internal address, which is
   the name of its container and the port it listens on (`http://roedy-example:8080`). The hub shows a pairing code
   (such as `7K2M-Q9XA-4HT1-VB8N`), valid for 15 minutes.
2. In the app's directory: put `ROEDY_PAIRING_CODE=<code>` into `.env` and run `docker compose up -d`. The app pairs
   with the hub's internal listener and sends its manifest.
3. Administration › Apps shows the app as connected once its health check answers. Remove the code from `.env`
   afterwards; it is used up.

"New pairing code" pairs an app again, for example after its data was lost.

## Switching apps on and off

Two switches, for different things:

| | Administration › Apps › "Switched on" | `docker compose stop` in the app's directory |
|---|---|---|
| What it changes | What users see and reach | Whether the app's container runs |
| The app's address | `503` with the page "App switched off" (`app_disabled`), for everyone, administrators included | `502` (`app_unreachable`) while the hub still knows the app |
| Home page and app switchers | Not listed | Still listed, as offline |
| Open streams and WebSockets | Closed at once | Broken off with the container |
| Events | Kept and delivered in order once it is on again (within the retention of 30 days) | Retried with backoff, given up after 7 days until the app is back |
| Health check | Paused | Fails: "Offline" |
| Data, pairing, access | Stay | Stay |
| Who does it | An administrator in the web interface, logged in the audit log | The operator on the host |

To take an app out of service, switch it off in the administration first, then stop its container with
`docker compose stop` in its directory. It stays stopped, also after the host restarts (with `restart: unless-stopped`
as above), and its volume and data stay. To bring it back, run `docker compose up -d` there, wait until the container is
running (`docker compose ps`), switch the app on in Administration › Apps and wait until it shows online there: the hub
checks its health from then on, not while it is off. The hub has no Docker socket and never starts or stops containers
itself.

While an app is switched off, its internal API keeps working, so that its container can start, send its manifest and
catch up on events; only new notifications are refused (`503 app_disabled`), so a switched-off app does not reach the
users on the bell. Events that wait longer than 30 days are deleted: the app then catches up with `410` and reconciles
when it is switched on again ([app contract › Catching up](app-contract.md#103-catching-up)). Removing an app (Administration › Apps › Remove app)
is different: it ends the pairing and everyone's access and deletes its events.

## Maintenance mode and banner

**Maintenance mode** (Administration › Maintenance) keeps everyone but the hub's administrators out of the hub and
every app, for work such as moving the server, a restore or an app's update that users should not see half-done:

- Turning it on takes effect at once: everyone else gets the maintenance page in the hub and under every app's
  address (`503 maintenance` with `Retry-After`; an app that is switched off keeps answering `503 app_disabled`, for
  administrators too), their open streams and WebSockets close, and only administrators
  can sign in. Nobody is signed out; once it is off, people go on where they were.
- Administrators keep using everything and see "Maintenance mode is on" at the top of every page. An optional notice
  in English and German and an expected end appear on the maintenance page and in the notice bar; the end also sets
  `Retry-After`. The mode never ends by itself – turn it off when the work is done.
- The apps' backends keep running: their internal API, the delivery of events to them and health checks go on as
  usual; apps get no event about maintenance mode itself.
- Every switch and every change of the notice while it is on is in the audit log (`maintenance.on`, `.off`,
  `.update`).

To keep only one app's users out, [switch the app off](#switching-apps-on-and-off) instead (that blocks
administrators as well).

**Backups** on the same page: see [Backup and restore](#backup-and-restore). **Storage** shows the size of the
database, its free space and the backups' share. The hub deletes delivered events,
ended sessions and old audit entries every day; SQLite keeps their space for later. "Compact" (`VACUUM`) gives it
back to the file system. It rewrites the whole database: it needs free space of up to twice the database's size
(a temporary copy plus the `-wal` file that replaces the original), and the hub's requests wait for it (seconds for a
typical database). It is recorded as `storage.compact`.

**Banner** (Administration › Banner): a notice for everyone at the top of the hub and of every app – say a new app,
planned maintenance or a change in support hours. A title and an optional text in English and German (a missing
language shows the other), an optional `https://` link, a colour and an icon, whether people may close it (closed,
it stays away in that browser until the banner changes), and an optional end, after which it disappears by itself.
Changes are recorded as `banner.enable`, `.disable` and `.update`.

Both appear in the apps through the notice bar of the hub's frame
([app contract › The hub's frame](app-contract.md#55-the-hubs-frame)); an app that does not place
`<roedy-notice-bar>` on its pages shows neither, but maintenance mode still keeps its users out.

## Notifications by email and push

Users choose per topic under Account › Notifications whether a notification of the hub or an app reaches the bell,
comes by email or by web push, how emails arrive (each on its own, or a digest daily or every Monday at 07:00 in their
time zone), their quiet hours (on weekends optionally all day), a pause and whether the bell shows at all; "Send test
email" there checks that mails reach them. Nothing to configure:

- **Email** goes through the system mail (Administration › Email). Without one, due emails are dropped (logged at the
  `debug` level). A failed send is tried again after 30 minutes, at most three times.
- **Web push** needs the hub at an `https` address (browsers allow it only there and on `localhost`) and outgoing HTTPS
  to the browsers' push services (for example `fcm.googleapis.com`, `updates.push.services.mozilla.com`,
  `web.push.apple.com`): the hub sends each message, encrypted for the browser (RFC 8291), signed with its VAPID key
  (RFC 8292), which it creates on first use and keeps encrypted with the [instance key](#instance-key) in the database;
  the push services see the server's IP address, when it sends and how much, not the content. The addresses come from
  the browsers: the hub only connects to public addresses, never through a proxy,
  and logs only the push service's host, never a browser's address. A browser's subscription ends with its session
  (signing out, revoked, expired) and when its push service no longer knows it; the browser registers again on the
  next sign-in of the same account. Push goes out right away (quiet hours hold it back, except security notices); a
  failure is tried again after 5 minutes, at most three times.
- The hub's service worker for push is `/service-worker.js` at the root of the origin. It has no `fetch` handler, so it
  never intercepts a request; an app's own worker under its prefix still controls the app's pages. On the pages of an
  app without a worker of its own the hub's worker may be the controller, so apps look up their own registration by
  scope ([app contract › Namespaces in the browser](app-contract.md#36-namespaces-in-the-browser)).

## Configuration

All settings come from environment variables. Values are read as text without surrounding whitespace, so a key or
path made only of digits works as well. Empty values count as unset (except for `ROEDY_INTERNAL_LISTEN`, see below),
unknown `ROEDY_*` variables are ignored, invalid values prevent the start with a line `error: …` that names the
variable (such as `error: Invalid configuration – ROEDY_LISTEN: …`). The names and meanings are the same as in
Roedy Mail.

| Variable | Default | Meaning |
|---|---|---|
| `ROEDY_PUBLIC_URL` | – | **Required.** Public address of the hub, e.g. `https://app.example.com`: scheme, host and optionally a port, without path, credentials, query or fragment. The hub owns the root of its origin; the apps live under `/<slug>/`. Without it, `serve` exits with `error: ROEDY_PUBLIC_URL is not set – …` before it creates anything. |
| `ROEDY_LISTEN` | `0.0.0.0:8080`, with TLS on `0.0.0.0:8443` | Address and port of the public server: web app, `/api/v1`, `/healthz`, `/readyz` and the apps under `/<slug>/` ([Gateway](#gateway)). HTTPS when `ROEDY_TLS` is on, plain HTTP otherwise. |
| `ROEDY_INTERNAL_LISTEN` | `0.0.0.0:8081` | Address and port of the internal HTTP server for the apps (`/internal/v1/…`). **Never publish this port** and never forward it through the reverse proxy. Set to empty to turn it off; then no app can pair. It must not overlap with `ROEDY_LISTEN`. Apps pair, send their manifest and read users and keys here (docs/app-contract.md › Internal API); every other path answers `404`. |
| `ROEDY_DATA_DIR` | `data` relative to the working directory | Directory with the database `roedy.sqlite3` and the key `secret.key`; created with `0700`, files `0600`. Must be on a local file system (SQLite in WAL mode). |
| `ROEDY_LOG` | `info` | Log filter in the format of [`EnvFilter`](https://docs.rs/tracing-subscriber/latest/tracing_subscriber/filter/struct.EnvFilter.html), e.g. `warn` or `info,roedy_hub_server=debug`. `info,tower_http=debug` logs every request (method and path, tokens in paths replaced by `***`, never the query). The setup token always appears. |
| `ROEDY_LOG_FORMAT` | `json` | `json` (one line per event) or `text`. Logs go to stderr. |
| `ROEDY_WEB_DIR` | – | Directory with the web app build (e.g. `apps/web/build`). Takes precedence over the embedded web app; for development. |
| `ROEDY_TRUST_PROXY` | `false` | Reverse proxies in front of the server: `true` for one, otherwise their number (at most 10). The client IP is then the entry in `X-Forwarded-For` appended by the front-most proxy, and the server sends HSTS. Only set it when the public port is reachable exclusively via the proxy and every proxy appends to `X-Forwarded-For` instead of passing it through. **Leave it off when the hub is exposed directly** (built-in TLS): otherwise any client could choose its IP address with `X-Forwarded-For`. The apps receive the trusted entries plus the hub's own peer; set their `ROEDY_TRUST_PROXY` to this value plus one. |
| `ROEDY_SECRET_KEY` | – | Instance key for secrets in the database: 32 bytes as 64 hex characters (`openssl rand -hex 32`) or Base64 (`openssl rand -base64 32`). If it is missing as well as `ROEDY_SECRET_KEY_FILE`, the first start creates `<ROEDY_DATA_DIR>/secret.key` (`0600`) and uses it afterwards. Without the key the encrypted values can no longer be read; keep a copy outside the data directory. The keys that sign the identities for the apps are encrypted with it as well: with another instance key the hub replaces them at the next start, and paired apps fetch the new one on their own. |
| `ROEDY_SECRET_KEY_FILE` | – | File with this key, e.g. a Docker secret (`/run/secrets/roedy_secret_key`). Not together with `ROEDY_SECRET_KEY`. |
| `ROEDY_TLS` | `off` | Built-in TLS ([TLS](#tls)): `off` (plain HTTP on `ROEDY_LISTEN`), `acme` (certificates from an ACME CA) or `files` (a certificate from files). With `acme` or `files`, `ROEDY_PUBLIC_URL` must start with `https://`; the certificate is for its host. |
| `ROEDY_HTTP_LISTEN` | `0.0.0.0:8080` | With TLS on: address and port of the plain HTTP server, which only answers ACME HTTP-01 challenges and redirects everything else (`308`) to the same path under `ROEDY_PUBLIC_URL` – no web app, no API. Unused with `ROEDY_TLS=off`. Must not overlap with `ROEDY_LISTEN` or `ROEDY_INTERNAL_LISTEN`. With `ROEDY_ACME_CHALLENGE=dns-01` it only redirects; publishing it is optional. |
| `ROEDY_ACME_DIRECTORY` | `https://acme-v02.api.letsencrypt.org/directory` | `acme`: the CA's directory. Let's Encrypt's staging directory (`https://acme-staging-v02.api.letsencrypt.org/directory`) is for trying a setup out; its certificates are not trusted by browsers. `http://` only for a test CA on loopback. Changing it gets a new certificate from the new CA at the next start. |
| `ROEDY_ACME_EMAIL` | – | `acme`: contact address for the account at the CA (optional; Let's Encrypt sends no expiry mails anymore). |
| `ROEDY_ACME_AGREE_TOS` | `false` | `acme`: **required** `true` – you accept the CA's terms of service (Let's Encrypt: the Subscriber Agreement linked from its directory). Without it, `serve` refuses to start and says so. |
| `ROEDY_ACME_CHALLENGE` | `tls-alpn-01` | `acme`: how the CA validates the domain. `tls-alpn-01`: the CA connects to the hub – TLS-ALPN-01 on the HTTPS port, HTTP-01 on `ROEDY_HTTP_LISTEN` after a failed validation. `dns-01`: the hub puts a TXT record at `_acme-challenge.<host>` with its DNS provider and the CA looks it up; no port has to be reachable from the CA ([DNS-01 with deSEC](#dns-01-with-desec)). |
| `ROEDY_ACME_DNS_PROVIDER` | – | `dns-01`: **required**, the DNS provider that hosts the domain. Only `desec` ([deSEC](https://desec.io)) so far. |
| `ROEDY_DESEC_TOKEN_FILE` | – | `desec`: file with deSEC's API token, e.g. a Docker secret (`/run/secrets/desec_token`); read at the start. Use a [scoped token](#dns-01-with-desec). The token never appears in the log, in error messages or in the audit log. |
| `ROEDY_DESEC_TOKEN` | – | `desec`: the token itself, instead of `ROEDY_DESEC_TOKEN_FILE` (not both). Prefer the file: environment variables are visible to everyone who may inspect the container. |
| `ROEDY_TLS_CERT_FILE` | – | `files`: the certificate chain in PEM, leaf first. Reloaded within 10 seconds when its content changes, without a restart; a replacement that cannot be used yet (not valid before a later time) or at all is logged and the previous certificate stays until it can. |
| `ROEDY_TLS_KEY_FILE` | – | `files`: its private key in PEM (PKCS#8, SEC1 or PKCS#1; ECDSA, Ed25519 or RSA). |
| `ROEDY_UPDATE_CHECK` | `on` | The [update check](#update-check): `off` (also `false`, `no`, `0`) sends no request for it at all; the installed versions still show on each app's page. |
| `ROEDY_UPDATE_CHECK_INTERVAL` | `1d` | Time between two checks of a source, in hours or days: `12h`, `7d`; from `1h` to `30d`. |
| `ROEDY_GEOIP` | `off` | [Places from GeoIP](#places-from-geoip): `country` or `city` downloads DB-IP's free database into `/data/geoip` and keeps it current; `off` looks nothing up. |
| `ROEDY_GEOIP_DB` | – | An own GeoIP database in MaxMind DB format instead (GeoLite2 or GeoIP2 City or Country, DB-IP), e.g. `/data/GeoLite2-City.mmdb`; reloaded when the file changes. Not together with `ROEDY_GEOIP=country` or `city`. |
| `ROEDY_SOURCE_URL` | `https://github.com/roedylabs/hub` | Where the source code of this hub is, for everyone who uses it (Account › General): an `https` address up to 512 bytes, without credentials or fragment. Set it if you run a changed hub ("Licences" under [With Docker Compose](#with-docker-compose)). |

**Initial setup:** as long as no administrator exists, every start writes a setup token to the log
(`Setup-Token: XXXX-XXXX-XXXX`). `roedy-hub setup-token` shows it again.

**Commands:** `roedy-hub serve` starts the server, `roedy-hub healthcheck` checks it ([Health](#health)),
`roedy-hub migrate` applies pending database migrations (`serve` does that as well) and `roedy-hub setup-token` shows
the setup token. All of them read the same variables. On `SIGTERM` or `SIGINT` the server stops accepting connections
on all ports, closes the open streams and WebSockets to the apps and gives open requests 8 seconds to finish. When
somebody uploads a photo or an app sends its icons, the server starts `roedy-hub check-image` for a moment: it checks
every image in a process of its own, with limits for time and memory, one at a time.

**Lost administrator access:** `roedy-hub reset-admin` restores an administrator's access – for example when the only
administrator lost both password and authenticator app. It sets a new random password and prints it, removes the
authenticator apps, recovery codes and passkeys, signs out every device, revokes the access tokens, discards open links
from mails and unlocks the account; the audit log records it. With several administrators, choose one with
`--user <email address>`. `--link` prints a link to set a new password (valid for an hour, needs `ROEDY_PUBLIC_URL`)
instead of a password, so the operator never learns it; the old password stops working right away. Run it next to the
server with the same `ROEDY_DATA_DIR`, for example in its container.

**Multi-factor authentication:** administrators must use an authenticator app unless Administration › Security says
otherwise (nobody, administrators, everyone). An account the rule covers that has no app sets one up at its next
sign-in, before it gets a session – also an administrator after `reset-admin` – and cannot remove its last app; an
invitation the rule covers sets one up when it is accepted. A passkey does not replace the app. A change applies at
once, signs nobody out and is recorded in the audit log.

**Access tokens:** under Account › Security everyone can create personal access tokens for scripts and programs that
use the hub's API (at most 20 valid ones per account, each with a name of its own). Creating one asks for the current
password and, with an authenticator app, a code; the token (`rh_pat_` and 43 letters and digits) is shown once, the
database keeps only its SHA-256. A request with `Authorization: Bearer rh_pat_…` acts as the account – the session
cookie does not count then, and neither `X-Requested-With` nor `X-Roedy-Account` is needed – but reaches only the hub's
own API: its own account read-only, its settings, avatar and notifications, the home page's data and, for
administrators, the administration.
Signing in and out, the steps of invitations and "Forgot password", the password, authenticator apps, recovery codes,
passkeys, signed-in devices, the tokens themselves, changing name or address, deleting the account, `GET session` and
push answer `403 token_not_allowed`, as does any path outside this list. The apps behind the gateway never see a token.
A token expires 90 days after it was created (`401`; it stays listed as expired for 30 days); revoking it, locking or
removing the account, a password reset ("Forgot password", a password link, `reset-admin`) end it at once – changing
the password in a session does not. Creating and revoking are in the audit log and the account's own log. Creating one
also sends the account a security notice, at the bell and, with a system mail, by email: it names the token and where
it was created, and never contains the token. The list shows when a token was last used (to the minute).

**Cleanup:** the server deletes expired sessions, links from mails and access tokens that expired more than 30 days
ago every hour, audit log entries older than the retention chosen under Administration › Audit log (30, 90 or 365
days, default 90), events for the apps older than 30 days ([Events](#events)) and notifications older than 90 days or
beyond the newest 200 per user (these not before their email or push went out) once a day.

## TLS

Roedy Hub terminates TLS itself (TLS 1.3 and 1.2, AEAD cipher suites with forward secrecy only, ALPN `http/1.1`) and,
with `ROEDY_TLS=acme`, gets and renews its certificate on its own with its built-in ACME client (RFC 8555). It answers
only TLS connections for the host of `ROEDY_PUBLIC_URL` (SNI); other names get no certificate. Responses carry
`Strict-Transport-Security: max-age=31536000`, without `includeSubDomains` and `preload` – the hub cannot know whether
every subdomain speaks HTTPS, so this policy is not eligible for the browsers' preload list. HTTP/2 is not offered:
the gateway's WebSockets use HTTP/1.1's `Upgrade`.

**Ports and firewall.** In the container the hub runs as an unprivileged user and listens on `8443` (HTTPS) and `8080`
(HTTP); publish them as `443` and `80`, as `deploy/compose.yml` does (`ports: ["443:8443", "80:8080"]`, TCP; the hub
speaks no HTTP/3). Open both in the firewall. Port 80 is optional: the hub validates with TLS-ALPN-01 on port 443
first and falls back to HTTP-01 on port 80 only if that fails; without port 80 there is no redirect from `http://`
either (remove `"80:8080"` from `compose.yml` then). With `ROEDY_ACME_CHALLENGE=dns-01` the CA does not connect at
all, and port 80 only serves the redirect. Never publish the internal port `8081`.

**DNS.** Before the first start, the host of `ROEDY_PUBLIC_URL` must resolve (`A`, and `AAAA` if the server has IPv6)
to the server, and ports 443 (and 80) must reach the hub from the internet: the CA connects to them to validate
(not with DNS-01). A CAA record, if you have one, must allow the CA (`letsencrypt.org`).

**Terms of service.** `ROEDY_TLS=acme` needs `ROEDY_ACME_AGREE_TOS=true`: by setting it you accept the CA's terms of
service. The hub logs their address when it registers the account.

**First start.** The hub starts at once and gets the certificate in the background, usually within a minute.
Until then the HTTPS port answers only the CA's validation, and `roedy-hub healthcheck` fails (give the container's
health check a `start_period` of a few minutes). If it fails, the hub logs why (`TLS certificate not obtained`) and
tries again after 1 minute, 5 minutes, 15 minutes, 1 hour and then every 3 hours – or later, if the CA asks for it
(rate limits). The time of the next attempt is stored, so restarting does not try earlier.

**Renewal.** A daily check renews the certificate 30 days before it expires (after two thirds of the lifetime for
shorter certificates) or earlier when the CA's renewal information (ARI) suggests it, and swaps it in without dropping
open connections; a failed renewal is retried on the same schedule as above, long before the certificate expires.
Issuance, renewal and the first failure of a series appear in Administration › Audit log (area System).

**Storage.** The account key, the certificate's private key and the chain are kept in the database, the keys encrypted
with the instance key. With another instance key they cannot be decrypted: the hub then creates a new account and gets
a new certificate. Back the database up with the rest; there are no certificate files to keep.

**Trying it out.** Use Let's Encrypt's staging directory (`ROEDY_ACME_DIRECTORY`, see above) for a first test: it has
far higher rate limits, and its certificates are not trusted by browsers. Remove it (and restart) once everything
works; the hub then gets a certificate from production.

**Certificate from files.** With `ROEDY_TLS=files` the hub serves the certificate in `ROEDY_TLS_CERT_FILE` and
`ROEDY_TLS_KEY_FILE`, e.g. from your own CA or another ACME client, and reloads it when the files change. In
`compose.yml`, mount their directory read-only, e.g. `- /etc/roedy-tls:/run/roedy-tls:ro` under `volumes`, and set the
paths in `.env`; the files must be readable by the container's user (65532 or `ROEDY_UID`). It must
contain the host of `ROEDY_PUBLIC_URL` (a wildcard covers one label; an IP address as host needs it as an IP address
name) and be valid now; the start fails otherwise. The HTTP port only redirects then.

**Behind your own proxy.** Set `ROEDY_TLS=off`, let the proxy terminate TLS and forward to `ROEDY_LISTEN`, and set
`ROEDY_TRUST_PROXY` ([Behind your own proxy](#behind-your-own-proxy)).

### DNS-01 with deSEC

With `ROEDY_ACME_CHALLENGE=dns-01` the CA validates the domain through a TXT record instead of connecting to the hub:
the hub needs no open port for the CA – useful behind a firewall, before the DNS name points to the server, or
without port 80. The domain must be hosted at [deSEC](https://desec.io) (the only DNS provider so far):

```
ROEDY_TLS=acme
ROEDY_ACME_AGREE_TOS=true
ROEDY_ACME_CHALLENGE=dns-01
ROEDY_ACME_DNS_PROVIDER=desec
ROEDY_DESEC_TOKEN_FILE=/run/secrets/desec_token
```

For each certificate the hub asks deSEC which of the account's domains owns `_acme-challenge.<host>`, adds the
challenge value to that TXT record set (the domain's minimum TTL for a new set, otherwise the set's own), asks deSEC's
name servers (the domain's `NS` records, directly on port 53 over UDP and TCP) until every one of them serves it
authoritatively – at most 5 minutes – and only then tells the CA to look. Afterwards, also after a failure, it tries
to remove its value again; other values in the record set stay. If deSEC refuses the removal, the log says
`DNS-01: TXT record not removed` and the value stays – harmless for later certificates, but remove it at deSEC. deSEC
has no conditional updates, so the hub assumes that it is the only writer of this record set: do not let another ACME
client (or a second hub) write the same `_acme-challenge.<host>` at the same time. deSEC's throttling (`429`) is waited
out in place when it asks for at most a minute, up to three times per request (so a few minutes at most). A longer wait
(its hourly and daily limits) ends the certificate attempt, which then waits as the backoff above says; during the
removal it is logged like any refused removal, and the value stays. The hub therefore needs outgoing HTTPS to
`desec.io` and outgoing DNS (port 53) to deSEC's name servers.

**A scoped token.** Give the hub a token that may write only this one record set, not the whole account. deSEC's
token policies do this: create a token, give it a default policy without write permission, and a policy that allows
writing the TXT records of `_acme-challenge.<host>` – the subname is the part before the domain, e.g.
`_acme-challenge.hub` for `hub.example.com` in the domain `example.com` (`_acme-challenge` if the hub's host is the
domain itself). With a token that may manage tokens (`$ADMIN_TOKEN`, e.g. from the deSEC web interface):

```sh
# The new token: its "id" and, only now, its secret ("token") – keep the secret aside for the moment
curl -sS --fail-with-body https://desec.io/api/v1/auth/tokens/ -H "Authorization: Token $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"name": "roedy-hub acme"}'
TOKEN_ID=…   # the "id" from the answer
# Default policy first (read only), then the one record set it may write; stops at the first failure
policy() {
  curl -sS --fail-with-body "https://desec.io/api/v1/auth/tokens/$TOKEN_ID/policies/rrsets/" \
    -H "Authorization: Token $ADMIN_TOKEN" -H 'Content-Type: application/json' -d "$1"
}
policy '{"domain": null, "subname": null, "type": null}' &&
  policy '{"domain": "example.com", "subname": "_acme-challenge.hub", "type": "TXT", "perm_write": true}' &&
  echo 'Both policies set'
```

**Use the secret only after `Both policies set`.** A token without policies may change every record of the account. If
a policy request fails (e.g. `429`), delete the token
(`curl -sS --fail-with-body -X DELETE https://desec.io/api/v1/auth/tokens/$TOKEN_ID/ -H "Authorization: Token $ADMIN_TOKEN"`)
and start again; `GET …/auth/tokens/$TOKEN_ID/policies/rrsets/` shows what a token has.

Such a token can still read the account's domains and records (the hub needs that to find the domain and its name
servers), but change nothing else. You may also limit it to the server's addresses (`allowed_subnets` when creating
it). Store its secret in a file readable only by the hub's user (`0400`, owner `65532` in the image) and pass it as a
Docker secret – [`deploy/compose.yml`](../deploy/compose.yml) does that and sets the other variables once
`ROEDY_DESEC_TOKEN_SECRET` in `.env` names the file ([Installation](#with-docker-compose), step 1). Never put the token
itself into `.env` or a repository.

The hub reads the file at the start; after replacing the token, restart it. If deSEC refuses the token, the log says
`deSEC answered 401 (the token is not valid)` or `403 (the token may not do this)` – check the policy's domain and
subname.

## Data directory

Everything the hub stores permanently lives in `/data` (`ROEDY_DATA_DIR`), owner 65532 (or `ROEDY_UID`/`ROEDY_GID`),
directory `0700`, files `0600`:

| Path | Content |
|---|---|
| `roedy.sqlite3` | Database: users, sessions, access tokens (as SHA-256), settings, paired apps (secrets as SHA-256), access per app, events for the apps, audit log, the signing keys of the identities (encrypted), with built-in TLS the ACME account and the certificate (keys encrypted) |
| `roedy.sqlite3-wal`, `roedy.sqlite3-shm` | Part of the database while it is open (WAL mode). Never delete or copy them individually while the hub is running. |
| `secret.key` | [Instance key](#instance-key), only without `ROEDY_SECRET_KEY` and `ROEDY_SECRET_KEY_FILE` |
| `backups/` | The hub's [backups](#backup-and-restore) (`roedy-hub-<time>-<auto\|manual>-<id>.tar.gz`), directory `0700`, files `0600` |
| `exports/` | The [copies of account data](#copies-of-account-data) people asked for (`<id>.zip`, at most one per account, kept 7 days), directory `0700`, files `0600` |
| `geoip/` | With `ROEDY_GEOIP=country` or `city`: DB-IP's database of the month (`dbip-<edition>-lite-<YYYY-MM>.mmdb`, [Places from GeoIP](#places-from-geoip)); may be deleted, the hub downloads it again |

SQLite's temporary files go to `/tmp` (a `tmpfs` in `compose.yml`). A copy of the files while the hub is running is
not a usable backup ([Backup and restore](#backup-and-restore)).

### Instance key

The key encrypts the secrets in the database (authenticator apps, open invitations, the sender account for system mails,
the signing keys of the identities, the keys of the built-in TLS, the VAPID key and the browsers' subscriptions of web
push). It does **not** belong next to the backups: whoever
has a backup should not be able to read the secrets in it. Store it separately right after the setup, for example in a
password manager:

```sh
docker cp roedy-hub:/data/secret.key ./secret.key   # 64 hex characters
```

Delete the file afterwards once the key is in its place. The content also works as `ROEDY_SECRET_KEY`. With a
different key the hub starts, but authenticator apps, open invitations, the sender account and web push no longer
work, and it replaces the signing keys (the apps fetch the new ones on their own) and, with `ROEDY_TLS=acme`, gets a
new ACME account and certificate. There is no command to change the key.

### Copies of account data

Under Account › Profile › Download your data everyone can ask for a copy of their own account's data: a ZIP file with
the profile (and its picture), the settings and chosen notification channels, the authenticator apps, recovery codes
(how many, not the codes), passkeys, access tokens and signed-in devices as their pages list them, the own log and the
notifications, as JSON. Passwords, hashes, secrets, codes, links from mails, invitations, other people's data and the
apps' data stay out; each app offers its own.

- The job `data_export` builds the copy right after the request (and looks for work every 10 minutes): it collects
  the data in one database transaction, packs it in memory and writes it to `exports/` under a work name, renamed when
  complete. The file is named after a random ID (128 bits) that no request carries: the download finds the copy by
  the signed-in account, so nobody reaches another account's copy. Access tokens can neither request nor download
  one (`403 token_not_allowed`): only a session can.
- When it is ready, the hub says so under the topic Security, which cannot be turned off: at the bell and, with a
  [system mail](#notifications-by-email-and-push), by email right away.
- A copy is kept for 7 days, then the job deletes it. There is at most one per account: a new request replaces the
  ready copy, cancelling or deleting removes it at once, and a locked or removed account loses it (unlocking does not
  bring it back). Each account may ask for 5 new copies an hour (`429 rate_limited`).
- Requesting, cancelling, downloading and deleting are in the audit log (`auth.export_request`, `.export_cancel`,
  `.export_download`, `.export_delete`) and in the account's own log; the expiry is not.

[Backups](#backup-and-restore) do not include the copies: they are short-lived, and their owners can ask again. At the
start of each run the job matches the database and the directory: a ready copy whose file is missing is forgotten (its
owner sees no copy and can ask again), and a file without its copy is deleted, as is a work file a crash left behind.

## Backup and restore

The hub backs up its own database under Administration › Maintenance › Backups: users and their settings and factors,
invitations, apps and access, banner, notifications and the audit log – everything in
`roedy.sqlite3`. Never the instance key: a backup only restores with the same key, and whoever holds
a backup cannot read the secrets in it ([Instance key](#instance-key)). Nor the GeoIP database: with
`ROEDY_GEOIP=country` or `city` the hub downloads it again, but an own file (`ROEDY_GEOIP_DB`) you back up or
provide again yourself before the restored hub starts – without it the start stops
([Places from GeoIP](#places-from-geoip)). Nor the [copies of account data](#copies-of-account-data) in
`exports/`. Each app backs up its own data (see its documentation); the mail, events and contacts are Stalwart's to
back up.

- **Automatic:** daily (or weekly) from the first start after the setup, one minute after the start and then at the
  same interval after the last backup; automatic backups older than 7, 30 (default) or 90 days are deleted after the
  next successful one, so a failing backup never deletes the last good one. A failed backup is in the audit log
  (`backups.failed`, the cause in the server log) and is tried again at the next scheduled time.
- **Back up now** writes a manual backup, which stays until someone deletes it.
- Each backup is a `.tar.gz` in `/data/backups` with the database (a consistent snapshot through SQLite's backup API,
  taken while the hub runs; requests wait only for the snapshot) and `manifest.json` (version, schema, time and an
  HMAC with the instance key over the manifest and the database). The page lists them with time and size,
  downloads them (the file is as sensitive as the server: password hashes and personal data, keep it protected) and
  deletes them; **Storage** on the same page shows their share. Every action is in the audit log
  (`backups.create`, `.auto`, `.failed`, `.download`, `.delete`, `.restore`, `.schedule`).
- The backups live in the data volume. **Copy them off the host** regularly – the download, or the directory itself
  – since a backup on the same disk does not survive the disk.

**Restore in the app** (Administration › Maintenance, only in [maintenance mode](#maintenance-mode-and-banner) and
after typing the confirmation word): the hub keeps running. It unpacks the backup, checks its HMAC (only backups of
this installation with this key are accepted: `backup_other_key` for another key, `backup_unverified` for a
changed file, `backup_invalid` for a damaged one, `backup_newer` for one from a newer version), checks the
database's integrity, applies pending migrations to the copy and then replaces the live database in one step; until
then nothing changes. Afterwards:

- The hub's data is the backup's: users, settings, apps, access and the rest. Everyone is signed out except the
  administrator who restored, if their account is active in the backup; links from mails (password reset, email
  change) and new addresses not yet confirmed end, invitations, pairing codes and access tokens stay only if they
  still exist (a token as it is now, so one revoked since the backup stays revoked, and one created since is gone).
- Kept from the running installation: the audit log (with the restore as its newest entry), maintenance mode and the
  backup schedule, the signing keys and the TLS account and certificate and the pairing of apps that exist in both
  (the running app has the newer secret), and the copies of account data (and requests for them) of the accounts
  active in the backup; the others' copies go with their files. A user deleted since the backup stays deleted, and a
  user created since then counts as deleted for the apps (`410 user_deleted`); an app paired since the backup has to
  pair again.
- Each paired app's event stream jumps past the highest number given out (also to an app removed since) and
  continues with `hub.restored`, followed by `session.revoked` for every session the restore ended whose user still
  exists, and for the session ends the app had not acknowledged yet (users deleted by the restore get no further
  event; the apps learn of them as deleted). The app sees the
  gap, catches up, gets `410 events_expired` and reconciles with the restored state
  ([app contract › Delivery](app-contract.md#101-delivery)), so it never acts on events it already processed.

Check the restored data, then turn maintenance mode off.

**Restore with the hub stopped** – for a new host, or when the hub does not start: a downloaded backup is also an
archive [`deploy/restore.sh`](../deploy/restore.sh) restores (it ignores `manifest.json` and keeps `/data/backups`).
This path checks only the database's integrity, not the HMAC, and resets nothing: sessions, access tokens and links
from mails of that time are valid again, and the apps keep their event position (see below). The copies of account
data the database names have no files then (a volume archive may bring old ones): the hub's job forgets the copies
without a file and deletes the files without a copy. Prefer the restore in the app whenever the hub runs.

Without the hub's backups, back up the data volume with the hub stopped for a few seconds; the hub's address does not
answer meanwhile. Without `secret.key`, which you keep separately, and without the backups directory and the copies of
account data:

```sh
docker compose stop roedy-hub
docker run --rm -v roedy_roedy-hub-data:/data:ro -v "$PWD":/backup alpine:3.25 \
  tar -czf "/backup/roedy-hub-$(date -u +%Y%m%dT%H%M%SZ).tar.gz" -C /data --exclude=./secret.key --exclude=./backups \
  --exclude=./exports .
docker compose start roedy-hub
```

**Restore with the script** (same key; the volume's content except `secret.key` and `backups/` is replaced by the
archive's – a volume archive or a downloaded backup) with [`deploy/restore.sh`](../deploy/restore.sh), in the
directory of `compose.yml`:

```sh
curl -fsSLO https://raw.githubusercontent.com/roedylabs/hub/main/deploy/restore.sh && chmod +x restore.sh
ROEDY_UID=65532 ROEDY_GID=65532 ./restore.sh roedy-hub-20261127T030000Z.tar.gz   # IDs as in .env
```

With the default named volume nothing else is needed. With a [bind mount](#with-docker-compose) such as
`/srv/roedy-hub:/data`, name its host directory, for the restore as well as for `--recover`:

```sh
ROEDY_HUB_VOLUME=/srv/roedy-hub ./restore.sh roedy-hub-20261127T030000Z.tar.gz
ROEDY_HUB_VOLUME=/srv/roedy-hub ./restore.sh --recover
```

Only one restore or recovery runs at a time: the script holds the lock directory `.roedy-restore.lock` next to
`compose.yml` until the hub has started again.

It stops the hub and works in a helper container (`alpine`, which installs `sqlite`, so it needs internet access): it
unpacks the archive there and checks the database with SQLite's `integrity_check`, copies it into the volume next to
the current data and then swaps them by renaming; the current data is moved to `.before-restore` and only deleted once
the new data is in place. Any failure – a missing or damaged archive, a full disk, a failed rename – puts the previous
data back and leaves the hub stopped; it only starts again after a successful restore. `secret.key` and the backups
directory are never touched. The volume needs free space for a second copy of the database.

**Interrupted restore** (the helper was killed, the host went down): the previous data is in `.before-restore` in the
volume, and a new restore refuses to start. `./restore.sh --recover` puts it back (and removes a half-copied archive),
sets the owner (`ROEDY_UID`/`ROEDY_GID`) and then starts the hub; run the restore again afterwards. If the host went
down during the restore, its lock `.roedy-restore.lock` is left next to `compose.yml` as well, and the script refuses to
start. Make sure no restore is running (no `restore.sh` in `ps -ef`, no helper container in `docker ps`), then remove
the lock with `rmdir .roedy-restore.lock` and run `--recover`. Never remove it while a restore runs.

On a new host start with the same key (`ROEDY_SECRET_KEY` in `.env`, or `secret.key` restored into the volume). If
the archive is older than the program version, the start applies the missing migrations. Everything since the backup
is lost: sessions, access tokens and links from mails of that time are valid again, and apps paired since then must be
paired again. Unlike the restore in the app, the script cannot see the live state: the apps have processed events the
restored hub will number anew; an app acknowledges a number it has already processed without acting on it
([app contract › Delivery](app-contract.md#101-delivery)), so it misses the changes behind them until the hub's
numbering has passed its position. Prefer the restore in the app whenever the hub runs; after this script, nothing
makes the apps reconcile.

## Updates

The hub does not install updates by itself; what changes is described in the release notes and `CHANGELOG.md`.
Versions follow 0.x: a new minor version (0.1 → 0.2) may contain migrations and operational changes, a patch version
(0.1.0 → 0.1.1) fixes bugs. An update:

1. [Back up](#backup-and-restore): "Back up now" under Administration › Maintenance (and download it), or the data
   volume.
2. Read the release notes, raise `ROEDY_IMAGE_TAG` in `.env` if needed.
3. Pull the new image and recreate the container:

   ```sh
   docker compose pull
   docker compose up -d
   docker compose logs roedy-hub | grep -E 'migration|Roedy Hub started'
   ```

An app is updated on its own: back up its data as its documentation describes, read its release notes, raise its image's
version if needed, then `docker compose pull` and `docker compose up -d` in its directory.

The hub applies pending migrations by itself on start (`roedy-hub migrate` does the same without starting) and gives
open requests 8 seconds when stopping; the apps keep running and catch up on missed events. From the first release on,
contract version 1 stays backwards compatible, so apps keep working across hub updates
([app contract › Versioning](app-contract.md#14-versioning-and-extensions)).

**Back to an older version:** an older version does not start once the database schema is newer than itself. Then set
the older tag and restore the backup from before the update; whatever happened since the update is lost.

### Update check

The hub looks for new versions of itself and of the paired apps. Administration › Updates (administrators only) shows
when it checked last and checks next, which of them have an update, whose source did not answer, and with an update how
to install it: the steps of [Updates](#updates) for what has one – the hub, apps or both –, with the commands to copy.
The installed and the newest version, the link to the release notes and why a check failed are on the page of each app
and of the hub itself (Administration › Apps).

A number next to "Updates" in the administration's navigation and a chip "Update x.y.z" in Administration › Apps point
to an update, and each new version reaches the administrators' bell once (topic "Updates", which they can also have by
email or push under Account › Notifications); nobody else sees anything. An update found earlier counts neither on these
pages nor in the number while its app or the check is switched off.

**What it contacts:**

- **The hub's releases:** `GET https://api.github.com/repos/roedylabs/hub/releases` – the highest version that is
  neither a draft nor a pre-release among the newest 20 releases (up to 60, one page of 20 per request, while those
  hold no stable release).
- **An app's releases**, if its manifest names a source ([app contract › Manifest](app-contract.md#8-manifest),
  `updates`): the releases of a public GitHub repository at `api.github.com` in the same way, or a release feed at an
  `https` address the app chose. Several installations of an app with the same source share one request. Apps that
  are switched off or not paired yet are not checked.
- **Feeds** are reached only at public addresses (not `localhost`, private, link-local or similar networks, checked
  again on every connection), without following redirects, reading at most 64 KiB, within 10 seconds; anything else
  counts as a failed check (`blocked`, `invalid`).

**What the requests carry:** nothing about the instance – no host name, no number of users or apps, no token, no
cookies; the user agent is `Roedy-Hub` without a version. GitHub and a feed's host see the server's IP address, as
with any request. Requests to GitHub go through `HTTPS_PROXY` if it is set; feeds never go through a proxy (the address check
needs the hub's own name resolution).

**How often:** every `ROEDY_UPDATE_CHECK_INTERVAL` (a day by default) per source; the first check a few minutes after
the start. The time of the last check is stored, so restarts cause no extra requests, and a newly paired app is
checked within minutes. "Check now" on the page asks every source at once (at most 10 times in 10 minutes per
administrator). With a day's interval that is one request for the hub plus one per app source a day – far below
GitHub's limit for anonymous requests (60 an hour per IP address).

**Turning it off:** `ROEDY_UPDATE_CHECK=off` in `.env`, then `docker compose up -d`. The hub then sends no request for
it, "Check now" is not offered, and the page says how to turn the check back on instead; the installed versions still
show on each app's page.

**Audit log:** each new version that the hub or an app is behind on is recorded once (`updates.available`, by the
system), "Check now" as `updates.check`. A failed check is logged (`update check failed`, as a warning when someone has
to act: no such source, an unexpected answer, a feed at a non-public address), and the next one follows after the
interval.

## Places from GeoIP

With GeoIP on, the hub names the place of a client IP address – "Hamburg, Germany", in German "Hamburg, Deutschland" –
where it showed the shortened IP address (`203.0.x.x`) so far:

- **Account › Security › Devices:** the place of each signed-in device, as it was at the sign-in.
- **Administration › Audit log:** the place of sign-ins and failed sign-ins, as it was then; the search finds it, the
  CSV export has it under "Details".
- **Security notices** at the bell and by email ("New sign-in", authenticator app or passkey added or removed, access
  token created, recovery codes, the email change): "Firefox on Linux in Hamburg, Germany", in the email the row
  "Location" instead of "IP address".

The place is stored in both languages with the session and the audit entry (column `place` in `roedy.sqlite3`),
together with whom to credit for it, so it stays what it was even after the database changes; a newer database,
another source or switching GeoIP off does not touch earlier entries, and each page credits the databases its places
came from. Places are looked up in the hub's memory – no request leaves the server for them. Loopback, private (also
CGNAT and unique local IPv6), link-local and multicast addresses have no place and keep the shortened IP address, as
does every address the database does not know. Behind a proxy of your own the place depends on the right client IP
(`ROEDY_TRUST_PROXY`, [Behind your own proxy](#behind-your-own-proxy)). The apps receive no places.

**DB-IP Lite** (`ROEDY_GEOIP=country` or `city` in `.env`, then `docker compose up -d`): the hub downloads DB-IP's free
"IP to Country Lite" or "IP to City Lite" database – no account and no key – into `/data/geoip`, about a minute after
the start and then each month's new edition, checked every six hours from the first of the month until it is out:
`GET https://download.db-ip.com/free/dbip-<edition>-lite-<YYYY-MM>.mmdb.gz` with the user agent `Roedy-Hub`, nothing
about the instance or its users; through `HTTPS_PROXY` if set. A download is unpacked and checked in full (search
tree and data) before it replaces the previous edition; a failed one is logged (`job failed`) and leaves the previous edition in use. Until the first
download there are no places.

| Edition | Download | Memory | Places |
|---|---|---|---|
| `country` | about 4 MB | about 9 MB | the country: "Germany" |
| `city` | about 60 MB | about 130 MB | city and country: "Hamburg, Germany" |

The database is held in memory as a whole, on top of the hub's own budget ([Budgets](#budgets)); for a small host
`country` is the better choice. DB-IP's Lite databases are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/):
the hub credits them below the devices and the audit log ("IP geolocation by DB-IP" with a link to
[db-ip.com](https://db-ip.com)). Their accuracy is that of a free database: the city is often only the nearest
larger one, and mobile networks may show another region.

**An own database** (`ROEDY_GEOIP_DB`): a file in MaxMind DB format that you keep current yourself, for example
MaxMind's GeoLite2-City (free with a MaxMind account and licence key) or a commercial GeoIP2 database. Put it into the
data volume, or mount the directory that holds it read-only, e.g. `- /srv/geoip:/geoip:ro` under `volumes:` of the
`roedy-hub` service, and name it in `.env`: `ROEDY_GEOIP_DB=/data/GeoLite2-City.mmdb` or
`ROEDY_GEOIP_DB=/geoip/GeoLite2-City.mmdb`. Mount the directory, not the file itself: a file mount stays bound to the
file it started with, so a replacement on the host would never reach the hub. The hub checks the database in full at
the start (a missing or damaged file or a database without places, such as an ASN one, stops the start with a message)
and every six hours reloads it when the file has changed, so a tool such as MaxMind's `geoipupdate`, run on the host
by cron, can replace it while the hub runs; replace the file in one step (write a new one, then rename it). A damaged
replacement is logged and the previous database stays in use. The file is not part of the hub's backups.
GeoLite2 is credited as "MaxMind GeoLite2" below the devices and the audit log as MaxMind's licence asks; for other
databases their licence is yours to follow.

**Off** (`ROEDY_GEOIP=off` or neither variable set, the default): nothing is looked up or downloaded; a downloaded
database stays in `/data/geoip` until you delete it.

## Gateway

Every path whose first segment is an app's slug goes to that app's internal address, path and query unchanged
([app contract › Routing](app-contract.md#3-routing)); the hub's own paths and every reserved name stay with the hub.
The hub speaks HTTP/1.1 to the apps (TLS for an `https` internal address, verified against the system's roots), keeps
idle connections for a minute and passes bodies through as they arrive, in both directions, without a size or total
time limit. It answers itself with JSON `{"error": "<code>"}` – for page loads with the web app showing the error –
when:

| Status | `error` | When |
|---|---|---|
| `404` | `not_found` | No app with this slug, or `/<slug>/_roedy/…` from outside |
| `403` | `no_app_access` | Signed in, but without access to the app |
| `403` | `origin_mismatch` | A WebSocket upgrade from another origin |
| `431` | `headers_too_large` | More than 64 KiB of request headers; always JSON, also for page loads |
| `502` | `app_unreachable` | No connection to the app within 5 seconds (name lookup, TCP and TLS), or the app breaks it off before its response |
| `503` | `app_not_ready` | The app waits for pairing and the user is no hub administrator |
| `503` | `app_disabled` | An administrator switched the app off ([Switching apps on and off](#switching-apps-on-and-off)), for everyone |
| `504` | `app_timeout` | No response headers from the app within 300 seconds after the hub took the request body's last part to send it (an upload has no time limit; an app that stops reading its last bytes counts as not answering) |

Every `502` and `504` is logged as a warning with the slug and the request's `X-Roedy-Request-Id`, which the app
receives as well. A session is checked at most every 10 seconds per cookie; signing out, revoking a device, locking or
removing a user and changing the password take effect at once and close the session's open streams and WebSockets.
Granting, changing or removing a user's access to an app (Administration › Users or › Apps) applies to their next
request; removing it also closes their open streams and WebSockets to that app. Another language of the user reaches
the apps with the next request, too.
Sessions that end otherwise (expired, signed out by `roedy-hub reset-admin`) lose them within 5 seconds, as long as
the database answers within a second; a busier database delays it until a check gets through.

## Events

Changes to users, sessions and access reach the apps as signed events
([app contract › Events](app-contract.md#10-events)), written in the same database transaction as the change and sent
right after it to `POST <internal address>/<slug>/_roedy/v1/events`, one at a time in order per app. An app that does
not answer `204` within 10 seconds gets the same event again after 10 s, 30 s, 1 min, 5 min, 15 min and then every
hour; the first failure of a series is logged as a warning (`event delivery failed, retrying`, with the slug, `seq`
and the reason: `status <code>`, `timeout` or `not reachable`), the repetitions only at `debug`. After 7 days the hub
gives up (`event delivery given up until the app is back`) and tries again as soon as the app sends its manifest, reads
missed events, pairs again or answers its health check. Events written by `roedy-hub reset-admin` go out within a
minute. Events are kept for 30 days for apps that catch up; removing an app deletes its events. An app that is
switched off gets none: its events wait and go out in order, at once, when it is switched on again.

## Health

| Endpoint | Response |
|---|---|
| `GET /healthz` | `200 {"status":"ok"}` as long as the process responds |
| `GET /readyz` | `200 {"status":"ok"}` if the database is readable within 2 seconds, otherwise `503 {"status":"unavailable"}` and a warning in the log |

Both are on the public port only, need no sign-in and reveal nothing but the health (`Cache-Control: no-store`). For
external monitoring, `/readyz` via the public address is the right choice:

```sh
curl -fsS https://app.example.com/readyz
```

`roedy-hub healthcheck` queries `/healthz` without curl (the image has none) and exits with `0` if it answers `200`
within 3 seconds. It reads `ROEDY_LISTEN` and connects to its port over loopback (`127.0.0.1`, for `[::]` first
`::1`), or to the address itself if `ROEDY_LISTEN` names one. With `ROEDY_TLS` on it speaks TLS with the host of
`ROEDY_PUBLIC_URL` as server name and does not check the certificate (it reaches its own process); before the first
certificate exists it fails. Use it as the container's health check:

```yaml
healthcheck:
  test: ["CMD", "roedy-hub", "healthcheck"]
  interval: 30s
  timeout: 5s
  start_period: 3m
  retries: 3
```

## Budgets

The hub stays lightweight; CI checks both budgets on every pull request (`ci.yml`, job "Image") and the release
before it publishes (`release.yml`):

| Budget | Limit | Measured by |
|---|---|---|
| Image size (`linux/amd64`, uncompressed) | ≤ 25 MB | `docker image inspect`; CI fails above it |
| Idle memory of the process | ≤ 40 MB | `VmRSS` after start and a few requests ([`scripts/image-smoke.sh`](../scripts/image-smoke.sh)); CI fails above it |

MB means 10⁶ bytes. The step summary of each run shows the measured values. A GeoIP database comes on top of the
idle memory ([Places from GeoIP](#places-from-geoip), off by default). The image is a static musl binary with
the embedded web app on `scratch`, plus the CA certificates and the licence; mimalloc gives freed memory back at once
(`MIMALLOC_PURGE_DELAY=0` in the image).
