/**
 * Apps for tests: of the administration (`GET admin/apps`) a paired app with
 * two roles, a pending one, a paired one that is offline, one with entries
 * and who has access to an app; of the user (`GET apps`) an app as itself or
 * with entries. Not a test file.
 */
import type { AppUser } from '#lib/admin-apps.svelte.ts';
import type { AdminApp, AdminEntry, HomeApp, HomeEntry } from '#lib/apps.ts';
import { TEST_USER } from '#lib/test/signed-in.ts';

const NO_EVENTS = {
  pending: 0,
  attempts: 0,
  failing_since: null,
  retry_at: null,
  last_error: null,
  given_up: false,
} as const;

/**
 * A paired app ("Mail", `/mail/`, roles "User" (default) and "Administrator") that names its source code and licenses;
 * `over` replaces fields.
 */
export function pairedApp(over: Partial<AdminApp> = {}): AdminApp {
  const slug = over.slug ?? 'mail';
  return {
    id: `app-${slug}`,
    slug,
    internal_url: `http://${slug}.internal:8080`,
    public_url: `https://hub.example.com/${slug}`,
    state: 'paired',
    manifest_id: `roedy.${slug}`,
    version: '1.2.0',
    name: { en: 'Mail', de: 'Mail' },
    description: { en: 'Email for the team', de: 'E-Mail für das Team' },
    home: '/',
    url: `/${slug}/`,
    icon: `/api/v1/apps/${slug}/icon.svg?v=0123456789abcdef`,
    search: false,
    entries: [],
    source: { url: `https://github.com/example/${slug}`, license: 'AGPL-3.0' },
    licenses: true,
    roles: [
      {
        id: 'user',
        name: { en: 'User', de: 'Benutzer' },
        description: { en: 'Reads and sends email', de: 'Liest und sendet E-Mails' },
        default: true,
      },
      {
        id: 'admin',
        name: { en: 'Administrator', de: 'Administrator' },
        description: { en: 'Also manages mail servers', de: 'Verwaltet auch die Mailserver' },
        admin: true,
      },
    ],
    access_default: 'all',
    enabled: true,
    disabled_at: null,
    position: 0,
    health: 'online',
    health_at: '2026-10-26T11:59:00Z',
    online_at: '2026-10-26T11:59:00Z',
    contacted_at: '2026-10-26T11:58:00Z',
    paired_at: '2026-10-01T10:00:00Z',
    created_at: '2026-10-01T09:50:00Z',
    pairing: null,
    user_count: 3,
    events: { ...NO_EVENTS },
    ...over,
  };
}

/** An app waiting for pairing (`wiki`), its code valid until `expires`. */
export function pendingApp(expires = '2026-10-26T12:10:00Z', over: Partial<AdminApp> = {}): AdminApp {
  return pairedApp({
    slug: 'wiki',
    internal_url: 'http://wiki.internal:3000',
    public_url: 'https://hub.example.com/wiki',
    state: 'pending',
    manifest_id: null,
    version: null,
    name: null,
    description: null,
    home: null,
    url: null,
    icon: null,
    search: null,
    entries: null,
    source: null,
    licenses: null,
    roles: null,
    access_default: 'all',
    position: 1,
    health: null,
    health_at: null,
    online_at: null,
    contacted_at: null,
    paired_at: null,
    pairing: { expires_at: expires },
    user_count: 0,
    ...over,
  });
}

/** A paired app ("Notes", `/notes/`) that failed its last health check, events failing. */
export function offlineApp(over: Partial<AdminApp> = {}): AdminApp {
  return pairedApp({
    slug: 'notes',
    name: { en: 'Notes', de: 'Notizen' },
    description: { en: 'Shared notes', de: 'Gemeinsame Notizen' },
    access_default: 'selected',
    position: 2,
    health: 'offline',
    online_at: '2026-10-26T09:00:00Z',
    user_count: 1,
    events: { ...NO_EVENTS, pending: 4, attempts: 3, failing_since: '2026-10-26T10:00:00Z' },
    ...over,
  });
}

/** A paired app ("Mail", `/mail/`) that an administrator switched off, with events waiting. */
export function disabledApp(over: Partial<AdminApp> = {}): AdminApp {
  return pairedApp({
    enabled: false,
    disabled_at: '2026-10-26T11:00:00Z',
    events: { ...NO_EVENTS, pending: 2, attempts: 1, failing_since: '2026-10-26T10:30:00Z' },
    ...over,
  });
}

/** An entry of an app's manifest (`/<slug>/<id>`) in the administration. */
export function adminEntry(slug: string, id: string, name: string, over: Partial<AdminEntry> = {}): AdminEntry {
  return {
    id,
    name: { en: name, de: name },
    description: { en: `${name} for the team`, de: `${name} für das Team` },
    home: `/${id}`,
    url: `/${slug}/${id}`,
    icon: `/api/v1/apps/${slug}/entries/${id}/icon.svg?v=0123456789abcdef`,
    search: true,
    ...over,
  };
}

/** A paired app ("Webmail", `/webmail/`) with the entries Mail, Calendar (searchable) and Contacts. */
export function entriesApp(over: Partial<AdminApp> = {}): AdminApp {
  return pairedApp({
    slug: 'webmail',
    name: { en: 'Webmail', de: 'Webmail' },
    description: { en: 'Mail, calendar and contacts', de: 'Mail, Kalender und Kontakte' },
    manifest_id: 'roedy.webmail',
    entries: [
      adminEntry('webmail', 'mail', 'Mail'),
      adminEntry('webmail', 'calendar', 'Calendar', { name: { en: 'Calendar', de: 'Kalender' } }),
      adminEntry('webmail', 'contacts', 'Contacts', { name: { en: 'Contacts', de: 'Kontakte' }, search: false }),
    ],
    position: 3,
    ...over,
  });
}

/**
 * Who has access to an app (`GET admin/apps/:slug/users`): the signed-in administrator, a suspended account, and one
 * without access; an open invitation without a name, and one with a name that has expired. Four of five have access.
 */
export const APP_USERS: { users: AppUser[]; invites: AppUser[] } = {
  users: [
    { ...TEST_USER, status: 'active', role: 'admin', avatar: { color: null }, app_role: 'admin' },
    {
      id: 'u2',
      status: 'locked',
      name: 'Sam Rivera',
      email: 'sam@example.com',
      role: 'user',
      avatar: { color: 'sage' },
      app_role: 'user',
    },
    {
      id: 'u3',
      status: 'active',
      name: 'Robin Park',
      email: 'robin@example.com',
      role: 'user',
      avatar: { color: null },
      app_role: null,
    },
  ],
  invites: [
    {
      id: 'i1',
      status: 'invited',
      name: null,
      email: 'kim@example.com',
      role: 'user',
      expired: false,
      app_role: 'user',
    },
    {
      id: 'i2',
      status: 'invited',
      name: 'Casey Lane',
      email: 'casey@example.com',
      role: 'user',
      expired: true,
      app_role: 'user',
    },
  ],
};

/**
 * An app of `GET apps` shown as itself (one entry with `id` `null` made of the app): "Mail" at `/mail/` unless
 * `over` says otherwise; its entry follows the app's name, description, address, icon and `search`.
 */
export function homeApp(over: Partial<Omit<HomeApp, 'entries'>> = {}): HomeApp {
  const app = {
    slug: 'mail',
    name: 'Mail',
    description: 'Email for the team',
    url: '/mail/',
    icon: '/api/v1/apps/mail/icon.svg?v=0123456789abcdef',
    status: 'online' as const,
    search: false,
    source: { url: 'https://github.com/example/mail', license: 'AGPL-3.0' },
    ...over,
  };
  const { name, description, url, icon, search } = app;
  return { ...app, entries: [{ id: null, name, description, url, icon, search }] };
}

/** An entry of `GET apps` (`/<slug>/<id>`). */
export function homeEntry(slug: string, id: string, name: string, over: Partial<HomeEntry> = {}): HomeEntry {
  return {
    id,
    name,
    description: `${name} for the team`,
    url: `/${slug}/${id}`,
    icon: `/api/v1/apps/${slug}/entries/${id}/icon.svg?v=0123456789abcdef`,
    search: true,
    ...over,
  };
}

/** An app of `GET apps` with entries ("Webmail": Mail, Calendar, Contacts; the last one not searchable). */
export function homeEntriesApp(over: Partial<HomeApp> = {}): HomeApp {
  return {
    slug: 'webmail',
    name: 'Webmail',
    description: 'Mail, calendar and contacts',
    url: '/webmail/',
    icon: '/api/v1/apps/webmail/icon.svg?v=0123456789abcdef',
    status: 'online',
    search: false,
    source: { url: 'https://git.example.com/webmail', license: 'MIT' },
    entries: [
      homeEntry('webmail', 'mail', 'Mail'),
      homeEntry('webmail', 'calendar', 'Calendar'),
      homeEntry('webmail', 'contacts', 'Contacts', { search: false }),
    ],
    ...over,
  };
}

/** A pairing code as `POST admin/apps` returns it. */
export const PAIRING = {
  code: '7K2M-Q9XA-4HT1-VB8N',
  expires_at: '2026-10-26T12:15:00Z',
} as const;
