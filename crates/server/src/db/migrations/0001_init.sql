-- Migration 0001: the initial schema. Until the first release it is edited in
-- place; after it, every change is a new migration.
--
-- The tables for settings, accounts, sign-in factors, invitations and the
-- audit log are taken over from Roedy Mail
-- (`crates/server/src/db/migrations/0001_init.sql`) and trimmed to what the
-- hub needs.
--
-- Timestamps are UTC text (ISO 8601 with milliseconds), so they compare as
-- text. IDs visible to the outside are ULIDs. Secrets are stored only
-- encrypted with the instance key (`crypto`, with a purpose and the row as
-- associated data) or as SHA-256 hashes.

-- ---------------------------------------------------------------------------
-- Instance
-- ---------------------------------------------------------------------------

-- One row per applied migration (`db::migrations`).
CREATE TABLE schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT    NOT NULL,
    applied_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- Instance settings as JSON per key (setup token, organization, branding, …).
CREATE TABLE app_settings (
    key        TEXT PRIMARY KEY,
    json       TEXT NOT NULL CHECK (json_valid(json)),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- The uploaded branding logo (Administration › Branding). The branding itself
-- lives in `app_settings.branding` and names the logo by its ID, a hash of the
-- content.
CREATE TABLE assets (
    id         TEXT PRIMARY KEY,
    mime       TEXT NOT NULL
               CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/svg+xml')),
    data       BLOB NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- ---------------------------------------------------------------------------
-- Accounts and sign-in
-- ---------------------------------------------------------------------------

-- Hub accounts. The ID is the `sub` the apps receive.
CREATE TABLE users (
    id                  TEXT PRIMARY KEY,
    -- Unique ignoring case (NOCASE folds ASCII only).
    email               TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (email <> ''),
    display_name        TEXT NOT NULL,
    role                TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked')),
    -- Argon2id PHC string.
    password_hash       TEXT NOT NULL,
    password_changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_seen_at        TEXT,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- Language of the last sign-in (`de` for German, `en` for every other
    -- language): for mails and texts when the user's language setting is
    -- `system`; empty until the first sign-in.
    sign_in_lang        TEXT CHECK (sign_in_lang IN ('de', 'en'))
) STRICT;

-- The avatar per user (Settings › Profile): a colour from the palette for
-- the initials (none: apricot, the hub's colour) and a photo, cut to a
-- square and made small in the browser. `updated_at` versions the photo's
-- address.
CREATE TABLE avatars (
    user_id    TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    color      TEXT CHECK (color IN ('apricot', 'sage', 'lavender', 'sky', 'rose', 'honey')),
    mime       TEXT CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
    data       BLOB,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK ((mime IS NULL) = (data IS NULL))
) STRICT;

-- Language and appearance per user (`settings`).
CREATE TABLE user_settings (
    user_id    TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    json       TEXT    NOT NULL CHECK (json_valid(json)),
    -- Increases with every save; `PUT settings` names the version the change
    -- is based on and fails when it is no longer current.
    version    INTEGER NOT NULL CHECK (version > 0),
    updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- Signed-in browsers.
CREATE TABLE sessions (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- SHA-256 of the cookie token; the token itself is never stored.
    token_hash   BLOB NOT NULL UNIQUE CHECK (length(token_hash) = 32),
    user_agent   TEXT,
    ip           TEXT,
    -- Place from GeoIP at sign-in (`geoip::Place`, `{"en": …, "de": …}`),
    -- otherwise empty.
    place        TEXT CHECK (place IS NULL OR json_valid(place)),
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- Moves with activity (30 days after last_seen_at).
    expires_at   TEXT NOT NULL,
    -- "Stay signed in": 1 = cookie with a lifetime, 0 = cookie until the
    -- browser closes. On the server the session expires in both cases after
    -- 30 days without activity.
    persistent   INTEGER NOT NULL DEFAULT 1 CHECK (persistent IN (0, 1)),
    -- Last full sign-in (password and second factor) in this session: at
    -- sign-in and on re-authentication (`/login?reauth=1`). The apps receive
    -- it as the `auth_time` claim (docs/app-contract.md › Identity).
    auth_time    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- The sign-in's required setup showed the recovery codes of this
    -- authenticator app (`totp_devices.id`, no foreign key: the session stays
    -- restricted even if the app goes) and the user has not confirmed them
    -- yet: the session opens nothing but `GET session` (401
    -- `codes_unconfirmed`), sign-out and the confirmation, and it expires
    -- without being extended (`sessions::CODES_WINDOW`). NULL: a full session.
    codes_pending TEXT
) STRICT;

CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expires ON sessions (expires_at);

-- Authenticator apps. At most one unconfirmed one per user (a started setup).
CREATE TABLE totp_devices (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Name of the app ("Authenticator app 2"), set on confirmation.
    name         TEXT CHECK (name IS NULL OR (name <> '' AND length(name) <= 64)),
    -- Secret, encrypted (row = ID).
    secret_enc   BLOB NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    confirmed_at TEXT,
    last_used_at TEXT,
    -- Last accepted time step: a code is valid only once (RFC 6238, 5.2);
    -- checked and set in one UPDATE.
    last_step    INTEGER,
    CHECK (confirmed_at IS NULL OR name IS NOT NULL)
) STRICT;

CREATE INDEX totp_devices_user ON totp_devices (user_id);

-- Passkeys (`auth::webauthn`): discoverable WebAuthn credentials that sign
-- in on their own. Only the public key is stored.
CREATE TABLE passkeys (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- The authenticator's ID of the credential (§ 5.8.3: at most 1023 bytes).
    credential_id   BLOB NOT NULL UNIQUE
                    CHECK (length(credential_id) BETWEEN 1 AND 1023),
    -- Public key as COSE_Key, as the authenticator sent it.
    public_key      BLOB NOT NULL,
    -- COSE algorithm: ES256, EdDSA or RS256.
    alg             INTEGER NOT NULL CHECK (alg IN (-7, -8, -257)),
    -- Signature counter: has to go up with every sign-in unless it stays 0;
    -- checked and set in one UPDATE.
    sign_count      INTEGER NOT NULL DEFAULT 0 CHECK (sign_count BETWEEN 0 AND 4294967295),
    -- Transports the browser named (JSON array), as hints for its dialog.
    transports      TEXT NOT NULL DEFAULT '[]',
    -- The authenticator's model (16 bytes, zero when the browser hides it).
    aaguid          BLOB NOT NULL CHECK (length(aaguid) = 16),
    -- Synced, e.g. in a password manager.
    backup_eligible INTEGER NOT NULL CHECK (backup_eligible IN (0, 1)),
    name            TEXT NOT NULL CHECK (name <> '' AND length(name) <= 64),
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_used_at    TEXT
) STRICT;

CREATE INDEX passkeys_user ON passkeys (user_id);

-- Personal access tokens: a script sends `Authorization: Bearer rh_pat_…`
-- and acts as the account within the tokens' reach (`auth::access_token`).
-- Only the SHA-256 of the token is stored. An expired token is refused but
-- stays listed for a while (`access_tokens::KEEP_EXPIRED`).
CREATE TABLE access_tokens (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Unique among the account's valid tokens (checked when creating one).
    name         TEXT NOT NULL CHECK (name <> '' AND length(name) <= 64),
    token_hash   BLOB NOT NULL UNIQUE CHECK (length(token_hash) = 32),
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- Fixed at creation (90 days); use does not extend it.
    expires_at   TEXT NOT NULL,
    -- Written at most once a minute, like `sessions.last_seen_at`.
    last_used_at TEXT
) STRICT;

CREATE INDEX access_tokens_user ON access_tokens (user_id);

-- Recovery codes: ten per user, each valid once. Only a hash is stored
-- (`auth::recovery`).
CREATE TABLE recovery_codes (
    id         INTEGER PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    code_hash  BLOB NOT NULL CHECK (length(code_hash) = 32),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    used_at    TEXT,
    UNIQUE (user_id, code_hash)
) STRICT;

-- Devices a user has signed in from (`auth::device::Device::hash`): a
-- sign-in from another one sends "New sign-in".
CREATE TABLE known_devices (
    user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    device_hash   BLOB NOT NULL CHECK (length(device_hash) = 32),
    first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (user_id, device_hash)
) STRICT, WITHOUT ROWID;

-- Links from "Forgot password": 60 minutes, once. Only the SHA-256 of the
-- token is stored.
CREATE TABLE password_resets (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash BLOB NOT NULL UNIQUE CHECK (length(token_hash) = 32),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at TEXT NOT NULL,
    used_at    TEXT
) STRICT;

CREATE INDEX password_resets_user ON password_resets (user_id);

-- Changes of the own email address until they are confirmed: with a link
-- (24 hours) or, without system mail, kept without one until it is sent.
CREATE TABLE email_changes (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash    BLOB UNIQUE CHECK (token_hash IS NULL OR length(token_hash) = 32),
    new_email     TEXT NOT NULL COLLATE NOCASE CHECK (new_email <> ''),
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at    TEXT,
    -- Open since: both mails sent, or kept without a link; until then the
    -- link is only reserved.
    pending_since TEXT,
    confirmed_at  TEXT,
    -- Without a link: no expiry, open at once, never confirmed.
    CHECK ((token_hash IS NULL) = (expires_at IS NULL)),
    CHECK (token_hash IS NOT NULL OR (pending_since IS NOT NULL AND confirmed_at IS NULL))
) STRICT;

CREATE INDEX email_changes_user ON email_changes (user_id);

-- The copy of an account's data ("Download your data" under Account ›
-- Profile), at most one per account: requested, built in the background
-- (`data_export`), kept for seven days; a new request replaces it. The file
-- is `<id>.zip` in `<ROEDY_DATA_DIR>/exports`; the ID is random and never
-- comes from a request.
CREATE TABLE data_exports (
    user_id      TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    -- 32 hex characters (128 random bits).
    id           TEXT NOT NULL UNIQUE CHECK (length(id) = 32),
    requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- Set when the file is ready; until then the copy is being prepared.
    ready_at     TEXT,
    -- Seven days after `ready_at`; from then on the copy is gone.
    expires_at   TEXT,
    -- Name of the download (`roedy-hub-<name>.zip`) and its size in bytes.
    file_name    TEXT,
    size         INTEGER,
    CHECK ((ready_at IS NULL) = (expires_at IS NULL)
           AND (ready_at IS NULL) = (file_name IS NULL)
           AND (ready_at IS NULL) = (size IS NULL))
) STRICT;

-- Deleted users, kept permanently so that apps learn about a deletion they
-- missed (`410 user_deleted`). Only the ID and the time.
CREATE TABLE deleted_users (
    sub        TEXT PRIMARY KEY,
    deleted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- ---------------------------------------------------------------------------
-- Apps (docs/app-contract.md › Pairing, Access and roles, Internal API)
-- ---------------------------------------------------------------------------

-- Apps behind the gateway. An app is `pending` from "Add" until it pairs
-- for the first time, then `paired`; pairing again keeps it `paired`.
CREATE TABLE apps (
    id             TEXT PRIMARY KEY,
    -- Path prefix, `^[a-z][a-z0-9-]{0,30}[a-z0-9]$`, not reserved (checked
    -- by the server).
    slug           TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 2 AND 32),
    -- Scheme, host and port at which the hub reaches the app, no path.
    internal_url   TEXT NOT NULL,
    state          TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'paired')),
    -- The last manifest, with the icon as the hub sanitized it.
    manifest_json  TEXT CHECK (manifest_json IS NULL OR json_valid(manifest_json)),
    -- `id` and `version` of that manifest.
    manifest_id    TEXT,
    version        TEXT,
    -- SHA-256 of the app secret; the secret itself is never stored.
    secret_hash    BLOB UNIQUE CHECK (secret_hash IS NULL OR length(secret_hash) = 32),
    -- New users get access with the default role (`all`) or none (`selected`).
    access_default TEXT NOT NULL DEFAULT 'all' CHECK (access_default IN ('all', 'selected')),
    -- Order on the home page.
    position       INTEGER NOT NULL,
    -- Switched off by an administrator since then (empty: switched on). The
    -- gateway answers `503 app_disabled`, the app is not listed, its events
    -- wait in the outbox and its health is not checked; data, access and
    -- pairing stay.
    disabled_at    TEXT,
    -- Result of the last health check (`GET /<slug>/readyz`), empty before it.
    health         TEXT CHECK (health IN ('online', 'offline')),
    health_at      TEXT,
    -- The last health check the app passed; empty before.
    online_at      TEXT,
    -- The last request of the app to the internal API with its secret (or its
    -- pairing), at most once a minute; empty before.
    contacted_at   TEXT,
    paired_at      TEXT,
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- A paired app has a manifest, a secret and the time of pairing; a
    -- pending one none of them.
    CHECK ((state = 'paired' AND manifest_json IS NOT NULL AND secret_hash IS NOT NULL
            AND paired_at IS NOT NULL)
           OR (state = 'pending' AND manifest_json IS NULL AND secret_hash IS NULL
               AND paired_at IS NULL)),
    -- `manifest_id` and `version` come with the manifest.
    CHECK ((manifest_json IS NULL) = (manifest_id IS NULL)
           AND (manifest_json IS NULL) = (version IS NULL))
) STRICT;

-- The open pairing code of an app: at most one, a new one replaces it.
CREATE TABLE pairing_codes (
    app_id     TEXT PRIMARY KEY REFERENCES apps (id) ON DELETE CASCADE,
    -- SHA-256 of the canonical code (`rhp_` and 32 uppercase characters).
    code_hash  BLOB NOT NULL UNIQUE CHECK (length(code_hash) = 32),
    expires_at TEXT NOT NULL,
    created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- Access to an app with a role from its manifest; no row, no access.
CREATE TABLE app_access (
    user_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    app_id   TEXT NOT NULL REFERENCES apps (id) ON DELETE CASCADE,
    app_role TEXT NOT NULL,
    PRIMARY KEY (user_id, app_id)
) STRICT, WITHOUT ROWID;

-- `GET /internal/v1/users` pages through one app's users by `sub`.
CREATE INDEX app_access_app ON app_access (app_id, user_id);

-- ---------------------------------------------------------------------------
-- Invitations
-- ---------------------------------------------------------------------------

CREATE TABLE invitations (
    id              TEXT PRIMARY KEY,
    -- Unique ignoring case like `users.email`; the address counts as taken
    -- while the invitation exists.
    email           TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (email <> ''),
    -- Name from the form ("Last name, First name").
    name            TEXT CHECK (name IS NULL OR name <> ''),
    role            TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    -- SHA-256 of the token for lookups, plus the token encrypted (row = ID)
    -- so that "Copy link" can show it.
    token_hash      BLOB NOT NULL UNIQUE CHECK (length(token_hash) = 32),
    token_enc       BLOB NOT NULL,
    -- Who invited or last resent; the invitation page names them.
    invited_by      TEXT REFERENCES users (id) ON DELETE SET NULL,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- Seven days from creation or from the last successful send.
    expires_at      TEXT NOT NULL,
    -- Last successful send; empty = "Not sent".
    mail_sent_at    TEXT,
    -- The "Multi-factor" step's key: the authenticator app's secret and ten
    -- recovery codes, sealed together (purpose `invitations.totp`, row = ID);
    -- a new key replaces both and the confirmation.
    totp_enc        BLOB,
    -- Time step of the code that confirmed the key and the app's name given
    -- with it; NULL until confirmed. Accepting needs a confirmed key and turns
    -- it into the account's first app and its recovery codes.
    totp_step       INTEGER CHECK (totp_step IS NULL OR totp_step >= 0),
    totp_name       TEXT CHECK (totp_name IS NULL OR totp_name <> ''),
    -- Last "Request new invitation" (at most once per 24 hours).
    requested_at    TEXT,
    -- When the administrators heard that it expired (`users` notices);
    -- extending or resending it clears this.
    expiry_noticed_at TEXT
) STRICT;

-- Access chosen in the invitation form, per app: a role from the app's
-- manifest, or NULL for "no access". An app without a row gets its default
-- when the invitation is accepted ("everyone": the default role; "selected
-- only": none). Accepting, revoking or removing the app deletes the rows.
CREATE TABLE invitation_access (
    invitation_id TEXT NOT NULL REFERENCES invitations (id) ON DELETE CASCADE,
    app_id        TEXT NOT NULL REFERENCES apps (id) ON DELETE CASCADE,
    app_role      TEXT CHECK (app_role IS NULL OR app_role <> ''),
    PRIMARY KEY (invitation_id, app_id)
) STRICT, WITHOUT ROWID;

-- Removing an app finds its rows.
CREATE INDEX invitation_access_app ON invitation_access (app_id);

-- ---------------------------------------------------------------------------
-- Signing keys and events (docs/app-contract.md › Identity › Keys, Events)
-- ---------------------------------------------------------------------------

-- The hub's Ed25519 signing keys for the identity header and the events.
-- `signing` rotates them: a new key is published 10 minutes before it signs
-- (`active_from`), the previous one stops signing then (`retired_at`) and
-- stays published for 10 more minutes before its row is deleted.
CREATE TABLE signing_keys (
    -- Key ID (ULID), `kid` in the JWS header and the JWKS.
    kid         TEXT PRIMARY KEY,
    -- The 32-byte Ed25519 seed, encrypted (purpose `signing_keys.private`,
    -- row = kid).
    private_enc BLOB NOT NULL,
    -- The public key, as published in the JWKS.
    public      BLOB NOT NULL CHECK (length(public) = 32),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- From when the key signs; published from `created_at`.
    active_from TEXT NOT NULL,
    -- From when it no longer signs (the next key's `active_from`).
    retired_at  TEXT
) STRICT;

-- One event for one app. An event is written in the same transaction as the
-- change it reports (outbox) and delivered by the server's delivery job,
-- strictly in `seq` order per app. Events are kept for 30 days for catching
-- up (`GET /internal/v1/events`), whether delivered or not. `seq` grows by
-- one per event of the app; the counter is `event_delivery.last_seq`, so that
-- it never repeats after old events are deleted.
CREATE TABLE events (
    -- Event ID (ULID), `jti` of the signed event.
    id         TEXT PRIMARY KEY,
    app_id     TEXT NOT NULL REFERENCES apps (id) ON DELETE CASCADE,
    seq        INTEGER NOT NULL CHECK (seq > 0),
    -- E.g. `user.locked` (contract § 10.2).
    type       TEXT NOT NULL,
    -- The event's `data`, a JSON object.
    data       TEXT NOT NULL CHECK (json_valid(data) AND json_type(data) = 'object'),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (app_id, seq)
) STRICT;

-- The retention deletes by age.
CREATE INDEX events_created ON events (created_at);

-- Per app: the last `seq` given out and how far delivery got. A row exists
-- from the app's first event on.
CREATE TABLE event_delivery (
    app_id        TEXT PRIMARY KEY REFERENCES apps (id) ON DELETE CASCADE,
    -- The highest `seq` given out (0: none yet).
    last_seq      INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    -- The highest `seq` the app acknowledged with `204`, or read with a
    -- catch-up after it.
    delivered_seq INTEGER NOT NULL DEFAULT 0 CHECK (delivered_seq BETWEEN 0 AND last_seq),
    -- Failed attempts at the next event since the last success; 0 when
    -- nothing failed.
    attempts      INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    -- When the next attempt is due after a failure. Empty with failures:
    -- the hub gave up after 7 days and waits until the app is back.
    retry_at      TEXT,
    -- The first failure of this series.
    failing_since TEXT,
    -- What went wrong last, for the administration and the log.
    last_error    TEXT,
    CHECK ((attempts = 0) = (failing_since IS NULL)),
    CHECK (attempts > 0 OR retry_at IS NULL)
) STRICT, WITHOUT ROWID;

-- The highest `seq` given out to an app that was removed, kept permanently:
-- a restore of a backup that still has the app continues its stream above
-- it (`backups::restore`), where the app's own position may be.
CREATE TABLE removed_app_seqs (
    app_id   TEXT PRIMARY KEY,
    last_seq INTEGER NOT NULL CHECK (last_seq > 0)
) STRICT, WITHOUT ROWID;

-- Before the removal deletes `event_delivery` with the app; never lower
-- than a number kept before.
CREATE TRIGGER apps_delete_keep_seq BEFORE DELETE ON apps
BEGIN
    INSERT INTO removed_app_seqs (app_id, last_seq)
    SELECT app_id, last_seq FROM event_delivery WHERE app_id = OLD.id AND last_seq > 0
    ON CONFLICT (app_id) DO UPDATE SET last_seq = max(last_seq, excluded.last_seq);
END;

-- ---------------------------------------------------------------------------
-- TLS (`tls::issuer`, docs/ops.md › TLS)
-- ---------------------------------------------------------------------------
--
-- Private keys are encrypted like `signing_keys`; with another instance key
-- they can no longer be opened, and the hub creates a new account and gets a
-- new certificate.

-- One ACME account per CA (directory URL).
CREATE TABLE acme_accounts (
    directory  TEXT PRIMARY KEY,
    -- The account's P-256 key as PKCS#8, encrypted (purpose
    -- `acme_accounts.key`, row = directory).
    key_enc    BLOB NOT NULL,
    -- The account URL (`kid` in the JWS header).
    url        TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- The current certificate per DNS name.
CREATE TABLE tls_certificates (
    domain     TEXT PRIMARY KEY,
    -- The certificate's P-256 key as PKCS#8, encrypted (purpose
    -- `tls_certificates.key`, row = domain).
    key_enc    BLOB NOT NULL,
    -- The chain as the CA sent it (PEM), leaf first.
    chain_pem  TEXT NOT NULL,
    not_before TEXT NOT NULL,
    not_after  TEXT NOT NULL,
    -- The CA that issued it; another `ROEDY_ACME_DIRECTORY` gets a new one.
    directory  TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------

-- Notifications (`notifications`), from an app over the internal API or from
-- the hub itself (no app). Texts are stored by language and picked when
-- reading. One the user gets only by email or push is stored too (`bell` 0),
-- for its key and as the source of the deliveries.
CREATE TABLE notifications (
    -- ULID; the order of the bell is the `rowid`'s (insertion).
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- The sending app; empty for the hub's own topics.
    app_id     TEXT REFERENCES apps (id) ON DELETE CASCADE,
    -- A topic of the app's manifest, or of the hub (`security`, `apps`, …).
    topic      TEXT NOT NULL CHECK (length(topic) BETWEEN 1 AND 32),
    -- `{"en": …, "de": …}`, plain text.
    title      TEXT NOT NULL CHECK (json_valid(title)),
    body       TEXT CHECK (body IS NULL OR json_valid(body)),
    -- A path on the hub's origin (an app's below its prefix).
    link       TEXT,
    -- The sender's idempotency key: once per sender and user.
    key        TEXT CHECK (key IS NULL OR length(key) BETWEEN 1 AND 128),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    read_at    TEXT,
    -- Removed by the user: no longer shown, kept a while for its `key`.
    deleted_at TEXT,
    -- 1: shown at the bell; 0: only delivered by email or push.
    bell       INTEGER NOT NULL DEFAULT 1 CHECK (bell IN (0, 1))
) STRICT;

CREATE INDEX notifications_user ON notifications (user_id);
CREATE UNIQUE INDEX notifications_key ON notifications (user_id, coalesce(app_id, ''), key)
    WHERE key IS NOT NULL;

-- A user's channels for a topic, where they differ from the topic's
-- defaults (no row: the defaults).
CREATE TABLE notification_channels (
    user_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- The app's ID, or '' for the hub's own topics.
    source   TEXT NOT NULL,
    topic    TEXT NOT NULL CHECK (length(topic) BETWEEN 1 AND 32),
    -- JSON array of channel names (`app`, `email`, `push`).
    channels TEXT NOT NULL CHECK (json_valid(channels) AND json_type(channels) = 'array'),
    PRIMARY KEY (user_id, source, topic)
) STRICT, WITHOUT ROWID;

-- An app's channels go with the app.
CREATE TRIGGER apps_delete_notification_channels AFTER DELETE ON apps
BEGIN
    DELETE FROM notification_channels WHERE source = OLD.id;
END;

-- Notifications still to deliver by email or web push (`notifications`): the
-- job `notification_mailer` sends the email ones as the user's digest and
-- quiet hours allow, `push_sender` the push ones (security at once, the rest
-- outside quiet hours). Deleted once delivered or given up.
CREATE TABLE notification_deliveries (
    id              TEXT PRIMARY KEY,
    notification_id TEXT NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
    user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    channel         TEXT NOT NULL CHECK (channel IN ('email', 'push')),
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- Failed attempts so far; the next one not before `retry_at`.
    attempts        INTEGER NOT NULL DEFAULT 0,
    retry_at        TEXT,
    UNIQUE (notification_id, channel)
) STRICT;

CREATE INDEX notification_deliveries_user ON notification_deliveries (channel, user_id);

-- Browsers that get web push (`push`): a subscription belongs to the session
-- in which the browser subscribed and ends with it. The same endpoint moves to
-- the session that subscribed it last.
CREATE TABLE push_subscriptions (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    -- The push service's address for the browser (`https`), a secret of the
    -- device (RFC 8030 › 8): encrypted (purpose `push_subscriptions.endpoint`,
    -- row = id), found again by its MAC with the instance key; never logged.
    endpoint_mac BLOB NOT NULL UNIQUE CHECK (length(endpoint_mac) = 32),
    endpoint_enc BLOB NOT NULL,
    -- The browser's P-256 public key (uncompressed) and its authentication
    -- secret, encrypted (purpose `push_subscriptions.auth`, row = id).
    p256dh     BLOB NOT NULL CHECK (length(p256dh) = 65),
    auth_enc   BLOB NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- `expirationTime` of the subscription, if the browser names one.
    expires_at TEXT
) STRICT;

CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);
CREATE INDEX push_subscriptions_session ON push_subscriptions (session_id);

-- ---------------------------------------------------------------------------
-- Update check (`updates`, docs/ops.md › Update check)
-- ---------------------------------------------------------------------------

-- What the last check of a source of releases found: the hub's own
-- repository and the sources in the apps' manifests (several installations
-- of an app share one). Sources nobody names any more are deleted.
CREATE TABLE update_sources (
    -- `github:<owner>/<name>` (lowercase) or `url:<address>`.
    source           TEXT PRIMARY KEY,
    -- The newest version found; NULL before a successful check or without
    -- any release. A failed check keeps it.
    latest           TEXT,
    -- Its release notes (`https`).
    notes_url        TEXT,
    -- The last check, failed ones included.
    checked_at       TEXT,
    -- Why the last check failed; NULL after a successful one.
    reason           TEXT CHECK (reason IN ('not_found', 'rate_limited', 'unreachable', 'invalid', 'blocked')),
    -- The newest version the audit log reported (`updates.available`), so
    -- that each version is reported once.
    notified_version TEXT
) STRICT;

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------

-- Admin and security actions.
CREATE TABLE audit_log (
    id         INTEGER PRIMARY KEY,
    at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    category   TEXT NOT NULL CHECK (category IN ('login', 'users', 'apps', 'settings', 'system')),
    -- Action as a key, e.g. `auth.login`; texts are built when reading.
    action     TEXT NOT NULL,
    -- Who acted; the name stays readable once the user is deleted.
    actor_id   TEXT REFERENCES users (id) ON DELETE SET NULL,
    actor_name TEXT,
    -- Affected object, e.g. the ID of a user or the slug of an app.
    target     TEXT,
    ip         TEXT,
    -- Place of `ip` from GeoIP when it happened (sign-ins, `geoip::Place`).
    place      TEXT CHECK (place IS NULL OR json_valid(place)),
    -- Browser of the request (the actor's session, or the sign-in's own),
    -- for the device in the user's own log (`api::log`).
    user_agent TEXT,
    details    TEXT CHECK (details IS NULL OR json_valid(details))
) STRICT;

CREATE INDEX audit_log_at ON audit_log (at);
-- The user's own log: what they did, and what happened to their account.
CREATE INDEX audit_log_actor ON audit_log (actor_id, at);
CREATE INDEX audit_log_target ON audit_log (target, at);
