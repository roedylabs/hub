// The made-up instance the README's pictures show: one administrator, a few people, three apps, and everything at one
// fixed moment, so that the pictures come out the same on every day. The answers have the shape the hub's API gives them
// (docs/app-contract.md, `crates/server`); `instance()` is the whole API as a map from `GET apps` to its answer.
import { appIcon } from './app.mjs';

/** Thursday, December 3, 2026, 09:41 in Berlin. */
export const NOW = Date.parse('2026-12-03T08:41:00Z');
export const ORIGIN = 'https://hub.example.com';
export const TIME_ZONE = 'Europe/Berlin';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms) => new Date(NOW - ms).toISOString();

const USER = {
  id: '01JALEX',
  email: 'alex@example.com',
  name: 'Alex Example',
  role: 'admin',
  locale: 'en',
  avatar: { photo: null, color: null },
};

const SESSION = {
  user: USER,
  prefs: {
    theme: 'system',
    font_size: 'medium',
    density: 'normal',
    animations: true,
    language: 'en',
    region: null,
    time_zone: TIME_ZONE,
    time_zone_auto: true,
    date_format: 'auto',
    time_format: '24h',
    week_start: 'monday',
    number_format: '1,234.56',
    confirm_delete: true,
    undo_delay: 5,
    shortcuts: true,
    developer: false,
  },
  session: { id: '01JSESSION', auth_time: (NOW - 5 * MINUTE) / 1000 },
  hub: { start: '/hub/start', account: '/hub/account', admin: '/hub/admin', version: '0.1.0' },
};

/** An app with three entries, as Roedy Webmail brings them: what each is called, in English and in German. */
const ENTRIES = {
  mail: {
    en: ['Mail', 'Email for you and your team'],
    de: ['Mail', 'E-Mails für Sie und Ihr Team'],
  },
  calendar: {
    en: ['Calendar', 'Events, invitations and reminders'],
    de: ['Kalender', 'Termine und Einladungen'],
  },
  contacts: {
    en: ['Contacts', 'People and their addresses'],
    de: ['Kontakte', 'Personen und ihre Adressen'],
  },
};
const SOURCE = { url: 'https://github.com/example/webmail', license: 'AGPL-3.0' };
/** How the hub names the app in its notifications: the app itself, not one of its entries. */
const WEBMAIL = { slug: 'webmail', name: 'Webmail', icon: '/api/v1/apps/webmail/icon.svg' };
const apps = (lang) => [
  {
    ...WEBMAIL,
    description: 'Email, calendar and contacts',
    url: '/webmail/mail',
    status: 'online',
    search: true,
    source: SOURCE,
    entries: Object.entries(ENTRIES).map(
      ([
        id,
        {
          [lang]: [name, description],
        },
      ]) => ({
        id,
        name,
        description,
        url: `/webmail/${id}`,
        icon: `/api/v1/apps/webmail/entries/${id}/icon.svg`,
        search: true,
      }),
    ),
  },
];

/** The bell's list, newest first. */
export const NOTIFICATIONS = [
  {
    id: 'n1',
    app: WEBMAIL,
    topic: 'new',
    title: 'New email from Jordan Hale',
    body: 'Quarterly figures',
    link: '/webmail/mail/1',
    created_at: ago(2 * MINUTE),
    read: false,
  },
  {
    id: 'n2',
    app: WEBMAIL,
    topic: 'invitations',
    title: 'Invitation: Design review',
    body: 'Tomorrow, 10:00–11:00',
    link: '/webmail/calendar/2',
    created_at: ago(38 * MINUTE),
    read: false,
  },
  {
    id: 'n3',
    app: null,
    topic: 'security',
    title: 'New sign-in to your account',
    body: 'Firefox on Linux',
    link: '/hub/account/security',
    created_at: ago(5 * HOUR),
    read: false,
  },
  {
    id: 'n4',
    app: null,
    topic: 'updates',
    title: 'Version 1.5.0 is available',
    body: 'Webmail',
    link: '/hub/admin/updates',
    created_at: ago(26 * HOUR),
    read: true,
  },
];

const body = (value) => ({ body: value });
const settings = (more) => body({ version: 1, settings: { lang: 'en', mode: null, time_zone: TIME_ZONE, ...more } });

/** Account › Security, with nothing in the cards that no picture shows. */
const SECURITY = {
  'GET auth/me': body({
    password_changed_at: ago(34 * DAY),
    mfa_enabled: true,
    mfa_required: true,
    recovery_unused: 10,
  }),
  'GET auth/totp/devices': body({
    devices: [{ id: 't1', name: 'Phone', created_at: ago(63 * DAY), last_used_at: ago(2 * DAY) }],
    recovery: { total: 10, unused: 10, created_at: ago(63 * DAY) },
  }),
  'GET auth/passkeys': body({
    passkeys: [
      { id: 'k1', name: 'Phone', provider: null, synced: true, created_at: ago(63 * DAY), last_used_at: ago(2 * DAY) },
      {
        id: 'k2',
        name: 'Laptop',
        provider: null,
        synced: false,
        created_at: ago(20 * DAY),
        last_used_at: ago(5 * MINUTE),
      },
    ],
  }),
  'GET auth/tokens': body({ tokens: [] }),
  'GET auth/sessions': body({ sessions: [] }),
  'GET auth/log': body({ days: 90, more: false, entries: [] }),
};

/** Account › Notifications: the hub's topics in the server's words, the apps' in theirs. */
const topic = (id, name, description, channels, locked = []) => ({
  id,
  name,
  description,
  channels,
  defaults: channels,
  locked,
});
const NOTIFYING = {
  'GET notifications/settings': body({
    sources: [
      {
        app: null,
        topics: [
          topic(
            'security',
            'Security',
            'Sign-ins, changes to your sign-in and email address, and copies of your data',
            ['app', 'email'],
            ['app', 'email'],
          ),
          topic('apps', 'Apps', 'When an app isn’t responding or is waiting for pairing', ['app', 'email']),
          topic('updates', 'Updates', 'When a new version of Roedy Hub is ready', ['app']),
          topic('users', 'Users', 'When someone accepts an invitation, or an invitation expires', ['app']),
        ],
      },
      {
        app: WEBMAIL,
        topics: [
          topic('new', 'New email', 'In your inbox, not in other folders', ['app', 'push']),
          topic('invitations', 'Invitations', 'New invitations and changes to events you’re invited to', [
            'app',
            'email',
            'push',
          ]),
          topic('reminders', 'Reminders', 'Before an event starts, as set on the event', ['app', 'push']),
        ],
      },
    ],
  }),
  'GET push/subscriptions': body({
    subscriptions: [
      {
        id: 'p1',
        endpoint: 'https://push.example/p1',
        device: 'Chrome on Android',
        created_at: ago(18 * DAY),
        expires_at: null,
        current: false,
      },
    ],
  }),
  'GET push/vapid-public-key': body({ key: 'AAAA' }),
};

/** Administration. */
const person = (id, name, role, mfa, seen) => ({
  id,
  status: 'active',
  name,
  email: `${name.split(' ')[0].toLowerCase()}@example.com`,
  role,
  mfa,
  apps: { webmail: 'user' },
  created_at: ago(200 * DAY),
  last_seen_at: ago(seen),
});
const APP_STATE = {
  id: 'app-webmail',
  slug: 'webmail',
  internal_url: 'http://webmail:8080',
  public_url: `${ORIGIN}/webmail`,
  state: 'paired',
  manifest_id: 'example.webmail',
  version: '1.4.0',
  name: { en: 'Webmail', de: 'Webmail' },
  description: { en: 'Email, calendar and contacts', de: 'E-Mail, Kalender und Kontakte' },
  home: '/mail',
  url: '/webmail/mail',
  icon: '/api/v1/apps/webmail/icon.svg',
  search: false,
  entries: [],
  source: SOURCE,
  licenses: true,
  roles: [],
  access_default: 'all',
  enabled: true,
  disabled_at: null,
  position: 0,
  health: 'online',
  health_at: ago(MINUTE / 2),
  online_at: ago(MINUTE / 2),
  contacted_at: ago(MINUTE / 2),
  paired_at: ago(60 * DAY),
  created_at: ago(60 * DAY),
  pairing: null,
  user_count: 6,
  events: { pending: 0, attempts: 0, failing_since: null, retry_at: null, last_error: null, given_up: false },
};
const unknown = (keys) => Object.fromEntries(keys.map((key) => [key, null]));
/** An app that was added and waits for its pairing code. */
const PENDING = {
  ...APP_STATE,
  ...unknown(['manifest_id', 'version', 'name', 'description', 'home', 'url', 'icon', 'search', 'entries', 'source']),
  ...unknown(['licenses', 'roles', 'health', 'health_at', 'online_at', 'contacted_at', 'paired_at']),
  id: 'app-archive',
  slug: 'archive',
  internal_url: 'http://archive:8080',
  public_url: `${ORIGIN}/archive`,
  state: 'pending',
  position: 1,
  created_at: ago(MINUTE),
  pairing: { expires_at: ago(-14 * MINUTE) },
  user_count: 0,
};
/** An app was just added and waits for its pairing code. */
export const ADDED = { 'GET admin/apps': body({ apps: [APP_STATE, PENDING] }) };
const release = (kind, slug, name, version, latest) => ({
  kind,
  slug,
  name: { en: name, de: name },
  icon: null,
  enabled: true,
  version,
  source: { github: `example/${slug ?? 'hub'}` },
  source_url: `https://github.com/example/${slug ?? 'hub'}/releases`,
  latest,
  available: latest !== version,
  notes_url: `https://github.com/example/${slug ?? 'hub'}/releases/tag/v${latest}`,
  checked_at: ago(2 * HOUR),
  reason: null,
});
const logged = (id, at, cat, icon, who, act, meta = '', warn = false) => ({
  id,
  at: ago(at),
  cat,
  icon,
  who,
  act,
  meta,
  warn,
});
const ADMIN = {
  'GET admin/system-mail': body({ status: 'ok' }),
  'GET admin/apps': body({ apps: [APP_STATE] }),
  'GET users': body({
    users: [
      { ...person(USER.id, USER.name, 'admin', true, 0), email: USER.email },
      person('u1', 'Casey Morgan', 'user', true, 3 * HOUR),
      person('u2', 'Jordan Hale', 'admin', true, 2 * MINUTE),
      person('u3', 'Robin Park', 'user', false, 20 * HOUR),
      person('u4', 'Sam Rivera', 'user', true, 29 * MINUTE),
      {
        id: 'i1',
        status: 'invited',
        name: 'Taylor Brooks',
        email: 'taylor@example.com',
        role: 'user',
        apps: { webmail: 'user' },
        created_at: ago(DAY),
        invited_by: { id: USER.id, name: USER.name },
        mail_sent_at: ago(DAY),
        expires_at: ago(-6 * DAY),
        expired: false,
        requested_at: null,
      },
    ],
  }),
  'GET admin/maintenance': body({ on: false, message: { en: '', de: '' }, until: null, since: null }),
  'GET admin/storage': body({
    database: 4_831_000,
    free: 117_200,
    compacted_at: ago(32 * DAY),
    backups: { size: 20_232_000, count: 4 },
  }),
  'GET admin/backups': body({
    backups: [],
    auto: true,
    every: 'daily',
    keep: 30,
    next_at: '2026-12-04T03:00:00Z',
  }),
  'GET admin/updates': body({
    enabled: true,
    interval_hours: 24,
    checked_at: ago(2 * HOUR),
    next_at: ago(-22 * HOUR),
    available: 1,
    items: [
      release('hub', null, 'Roedy Hub', '0.1.0', '0.1.0'),
      release('app', 'webmail', 'Webmail', '1.4.0', '1.5.0'),
    ],
  }),
  'GET admin/audit': body({
    entries: [
      logged(9, 5 * MINUTE, 'login', 'ti-login-2', 'Alex Example', ' signed in', 'Berlin, Germany'),
      logged(8, 29 * MINUTE, 'login', 'ti-login-2', 'Sam Rivera', ' signed in', 'Berlin, Germany'),
      logged(7, 2 * HOUR, 'settings', 'ti-speakerphone', 'Alex Example', ' turned the banner on'),
      logged(6, 26 * HOUR, 'users', 'ti-user-plus', 'Alex Example', ' invited taylor@example.com as a user'),
      logged(5, 27 * HOUR, 'apps', 'ti-plug-connected', 'System', ': App webmail paired, version 1.4.0'),
    ],
    counts: { all: 1284, login: 1100, users: 90, apps: 50, settings: 40, system: 4 },
    total: 1284,
    next: 5,
    place_sources: [],
  }),
  'GET admin/audit/retention': body({ days: 90 }),
};

const hit = (title, detail, url, icon, initials = null) => ({ title, detail, url, icon, initials });
/** What the apps find, by the word that is searched for. */
const HITS = {
  design: {
    mail: [
      hit('Design review tomorrow', 'Sam Rivera · 09:12', '/webmail/mail/2', 'mail'),
      hit('Re: New design for the website', 'Jordan Hale · December 1', '/webmail/mail/9', 'mail'),
    ],
    calendar: [hit('Design review', 'Tomorrow, 10:00–11:00', '/webmail/calendar/2', 'event')],
    contacts: [hit('Sam Rivera', 'Design · sam@example.com', '/webmail/contacts/4', null, 'SR')],
  },
  sam: {
    mail: [hit('Design review tomorrow', 'Sam Rivera · 09:12', '/webmail/mail/2', 'mail')],
    calendar: [hit('Call with Sam', 'Yesterday, 09:30–10:15', '/webmail/calendar/5', 'event')],
    contacts: [hit('Sam Rivera', 'Design · sam@example.com', '/webmail/contacts/4', null, 'SR')],
  },
};
/** The answer of an app's search: of each group its first hits, and how many there are. */
export const SEARCH = {
  'GET search/webmail': (request) => {
    const query = new URL(request.url()).searchParams;
    const results = HITS[query.get('q')]?.[query.get('entry')] ?? [];
    return body({ results, total: query.get('q') === 'design' && query.get('entry') === 'mail' ? 6 : results.length });
  },
};

/** Quiet at night. */
export const QUIET = { 'GET settings': settings({ quiet_hours: true }) };

/** The same person with the hub in German. */
export const IN_GERMAN = {
  'GET session': body({
    ...SESSION,
    user: { ...USER, locale: 'de' },
    prefs: { ...SESSION.prefs, language: 'de', number_format: '1.234,56' },
  }),
  'GET settings': settings({ lang: 'de' }),
  'GET apps': body({ apps: apps('de') }),
};

/** Nobody is signed in. */
export const SIGNED_OUT = { 'GET session': { status: 401, body: { error: 'unauthorized' } } };

/** Everything the hub answers; `overrides` replace single answers (`{ 'GET session': … }`). */
export function instance(overrides = {}) {
  return {
    'GET public/config': body({
      setup_required: false,
      system_mail_configured: true,
      source: { url: 'https://github.com/roedylabs/hub', license: 'AGPL-3.0' },
    }),
    'GET session': body(SESSION),
    'GET settings': settings(),
    'GET notices': body({ maintenance: null, banner: null }),
    'GET apps': body({ apps: apps('en') }),
    'GET notifications': body({
      notifications: NOTIFICATIONS,
      unread: NOTIFICATIONS.filter((n) => !n.read).length,
      more: false,
    }),
    'GET apps/webmail/icon.svg': { raw: appIcon('webmail'), type: 'image/svg+xml' },
    ...Object.fromEntries(
      Object.keys(ENTRIES).map((id) => [
        `GET apps/webmail/entries/${id}/icon.svg`,
        { raw: appIcon(id), type: 'image/svg+xml' },
      ]),
    ),
    ...SECURITY,
    ...NOTIFYING,
    ...ADMIN,
    ...overrides,
  };
}

export { body, USER };
