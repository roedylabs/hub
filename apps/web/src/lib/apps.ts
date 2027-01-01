/**
 * Apps as the API returns them: the home page's tiles (`GET apps`,
 * docs/app-contract.md › Browser API) and the administration's apps
 * (`GET admin/apps`, `api::apps` of the server) with their roles, and the
 * texts that derive from them – name and description in the interface's
 * language, the access choices per app ("No access" or a role) and the
 * app's status.
 */
import { ago, type IconName } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';

/** An app the user can open (`GET apps`). */
export interface HomeApp {
  slug: string;
  name: string;
  description: string;
  /** `/<slug><home>`. */
  url: string;
  /** Versioned address of the icon, for an `<img>`. */
  icon: string;
  status: 'online' | 'offline';
  /** The app answers the search across apps without an entry (`GET search/<slug>`). */
  search: boolean;
  /** Where its source code is (Account › General); `null` if the app does not say. */
  source: SourceCode | null;
  /**
   * What the home page, the apps menu and the search show in the app's place, in the manifest's order, never
   * empty: the manifest's entries, or one entry with `id` `null` made of the app itself.
   */
  entries: HomeEntry[];
}

/** An entry of an app (`entries` of `GET apps`). */
export interface HomeEntry {
  /** `null`: the app itself (its manifest names no entries). */
  id: string | null;
  name: string;
  description: string;
  /** `/<slug><home>` with the entry's `home`. */
  url: string;
  /** Versioned address of the entry's icon. */
  icon: string;
  /** The entry answers the search across apps (`GET search/<slug>`, with `entry=<id>` unless `id` is `null`). */
  search: boolean;
}

/** An entry as the home page, the apps menu and the search show it: an app of its own, with its app's status. */
export interface ShownEntry extends HomeEntry {
  /** Unique among the entries: the app's slug, with `/<id>` for an entry of the manifest. */
  key: string;
  slug: string;
  status: HomeApp['status'];
}

/** The entries of `apps` in their order, each with its app's slug and status (an offline app: all its entries). */
export function shownEntries(apps: readonly HomeApp[]): ShownEntry[] {
  return apps.flatMap((app) =>
    app.entries.map((entry) => ({
      ...entry,
      key: entry.id === null ? app.slug : `${app.slug}/${entry.id}`,
      slug: app.slug,
      status: app.status,
    })),
  );
}

/** Texts of a manifest by language (`en` and `de` always). */
export type Texts = Readonly<Record<string, string>>;

/** Role of an app's manifest. */
export interface AppRoleDef {
  id: string;
  name: Texts;
  description: Texts;
  default?: boolean;
  admin?: boolean;
}

export type AccessDefault = 'all' | 'selected';

/** Event delivery of an app (`events` of `admin/apps`). */
export interface AppEvents {
  pending: number;
  attempts: number;
  failing_since: string | null;
  retry_at: string | null;
  last_error: string | null;
  given_up: boolean;
}

/** Entry of an app's manifest in the administration (`entries` of `admin/apps`). */
export interface AdminEntry {
  id: string;
  name: Texts;
  description: Texts;
  /** Start path relative to the app's prefix. */
  home: string;
  /** `/<slug><home>`. */
  url: string;
  /** Versioned address of the entry's icon. */
  icon: string;
  search: boolean;
}

/** Where the source code of an app, or of the hub, is and under which license. */
export interface SourceCode {
  url: string;
  /** Best as an SPDX expression, such as "AGPL-3.0". */
  license: string;
}

/** App of the administration (`GET admin/apps`); manifest fields are `null` while it waits for pairing. */
export interface AdminApp {
  id: string;
  slug: string;
  internal_url: string;
  public_url: string;
  state: 'pending' | 'paired';
  manifest_id: string | null;
  version: string | null;
  name: Texts | null;
  description: Texts | null;
  home: string | null;
  url: string | null;
  icon: string | null;
  /** The app itself answers the search across apps; with entries, they say so each. */
  search: boolean | null;
  /** The manifest's entries: empty without them (the app is shown as itself). */
  entries: AdminEntry[] | null;
  /** `null` as well when the manifest does not say. */
  source: SourceCode | null;
  /** The app lists the licenses of what it ships (`GET admin/apps/:slug/licenses`). */
  licenses: boolean | null;
  roles: AppRoleDef[] | null;
  access_default: AccessDefault;
  /** `false` while an administrator has switched the app off (`disabled_at` since when). */
  enabled: boolean;
  disabled_at: string | null;
  position: number;
  health: 'online' | 'offline' | null;
  health_at: string | null;
  online_at: string | null;
  contacted_at: string | null;
  paired_at: string | null;
  created_at: string;
  /** Open pairing code (its expiry); the code itself only comes with the response that made it. */
  pairing: { expires_at: string } | null;
  user_count: number;
  events: AppEvents;
  /** A newer version from the update check, with its release notes; absent or `null` when none is known. */
  update?: { latest: string; notes_url: string | null } | null;
}

/** A new pairing code (`POST admin/apps`, `POST admin/apps/:slug/pairing-code`): shown once. */
export interface Pairing {
  /** Four groups of four with hyphens, as shown and copied. */
  code: string;
  expires_at: string;
}

/** Text in the interface's language, otherwise English. */
export function textIn(texts: Texts | null | undefined, fallback = ''): string {
  if (!texts) return fallback;
  return texts[getLocale()] ?? texts.en ?? fallback;
}

/** Shown name of an administration app: from the manifest, while pending its slug. */
export function appName(app: Pick<AdminApp, 'name' | 'slug'>): string {
  return textIn(app.name, app.slug);
}

/** Names of the app's entries in the manifest's order; none for an app shown as itself. */
export function entryNames(app: Pick<AdminApp, 'entries'>): string[] {
  return (app.entries ?? []).map((e) => textIn(e.name, e.id));
}

/** "A, B, and C" in the interface's language. */
export function listText(names: readonly string[]): string {
  return new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(names);
}

/** The app's name with its entries, to begin a sentence about both ("Webmail, with Mail, Calendar, and Contacts, …"). */
export function nameWithEntries(app: Pick<AdminApp, 'name' | 'slug' | 'entries'>): string {
  const names = entryNames(app);
  return names.length ? m.apps_with_entries({ name: appName(app), list: listText(names) }) : appName(app);
}

export const isPaired = (app: Pick<AdminApp, 'state'>) => app.state === 'paired';

/** "1 user", "3 users". */
export const usersText = (n: number) => (n === 1 ? m.apps_users_one() : m.apps_users_many({ n }));

const TILT = [-6, 5, -3, 6];
/** The tilt in degrees of an app's tile at position `i`, as on the home page. */
export const tiltOf = (i: number) => TILT[i % TILT.length] ?? 0;

/** The manifest's default role (exactly one), otherwise the first. */
export function defaultRole(app: Pick<AdminApp, 'roles'>): AppRoleDef | null {
  const roles = app.roles ?? [];
  return roles.find((r) => r.default) ?? roles[0] ?? null;
}

/** Name of a role of the app; an unknown id stays as it is. */
export function roleName(app: Pick<AdminApp, 'roles'>, id: string): string {
  const role = app.roles?.find((r) => r.id === id);
  return role ? textIn(role.name, id) : id;
}

/** What a user or an invitation gets in an app: no access (`null`) or a role. */
export type AccessChoice = string | null;

/** Option of an access choice ("No access", the roles). */
export interface AccessOption {
  /** `null`: no access. */
  value: AccessChoice;
  label: string;
  /** The role's description, or for "No access" none. */
  desc: string;
  /** The manifest's default role. */
  isDefault: boolean;
  on: boolean;
}

/** "No access" and the app's roles in the manifest's order, `current` checked. */
export function accessOptions(app: Pick<AdminApp, 'roles'>, current: AccessChoice): AccessOption[] {
  const none: AccessOption = { value: null, label: m.access_none(), desc: '', isDefault: false, on: current === null };
  return [
    none,
    ...(app.roles ?? []).map((r) => ({
      value: r.id,
      label: textIn(r.name, r.id),
      desc: textIn(r.description),
      isDefault: !!r.default,
      on: current === r.id,
    })),
  ];
}

/** What a new user gets in the app by its default: the default role with "everyone", otherwise none. */
export function defaultAccess(app: Pick<AdminApp, 'roles' | 'access_default'>): AccessChoice {
  return app.access_default === 'all' ? (defaultRole(app)?.id ?? null) : null;
}

/** Status of an administration app for the list and its page. */
export interface AppStatus {
  /**
   * `disabled` (switched off by an administrator, before anything else), `pending`, `online`, `offline` (failed
   * check) or `unknown` (paired, not checked yet).
   */
  kind: 'disabled' | 'pending' | 'online' | 'offline' | 'unknown';
  label: string;
  /** What it means: hidden for everyone, the pairing code's validity, the last contact, since when it is offline. */
  detail: string;
  icon: IconName;
}

/** Status of an app at `now`. */
export function appStatus(app: AdminApp, now = Date.now()): AppStatus {
  if (!app.enabled) {
    return { kind: 'disabled', label: m.apps_status_disabled(), detail: m.apps_hidden(), icon: 'ti-eye-off' };
  }
  if (app.state === 'pending') {
    return { kind: 'pending', label: m.apps_status_pending(), detail: codeValidity(app, now), icon: 'ti-plug' };
  }
  if (app.health === 'online') {
    return { kind: 'online', label: m.apps_status_online(), detail: contactOf(app, now), icon: 'ti-plug-connected' };
  }
  if (app.health === 'offline') {
    const since = app.online_at ? Date.parse(app.online_at) : NaN;
    return {
      kind: 'offline',
      label: m.apps_status_offline(),
      detail: Number.isFinite(since) ? m.apps_offline_since({ ago: ago(since, now) }) : m.apps_never_online(),
      icon: 'ti-plug-connected-x',
    };
  }
  return { kind: 'unknown', label: m.apps_status_unknown(), detail: contactOf(app, now), icon: 'ti-clock' };
}

function contactOf(app: AdminApp, now: number): string {
  const at = app.contacted_at ? Date.parse(app.contacted_at) : NaN;
  return Number.isFinite(at) ? m.apps_contacted({ ago: ago(at, now) }) : '';
}

/** How many minutes a new pairing code is valid (docs/app-contract.md › Pairing code). */
const CODE_MINUTES = 15;

/**
 * How long the app's open pairing code is still valid ("14 min", at least one, never more than a new one is, even if the
 * server's clock is ahead); `null` once it has expired.
 */
export function codeLeft(app: Pick<AdminApp, 'pairing'>, now = Date.now()): string | null {
  const exp = app.pairing ? Date.parse(app.pairing.expires_at) : NaN;
  if (!Number.isFinite(exp) || exp <= now) return null;
  return m.apps_minutes({ n: Math.min(CODE_MINUTES, Math.ceil((exp - now) / 60_000)) });
}

/** The same as a sentence of its own: "Pairing code valid for 14 min" or "Pairing code expired". */
export function codeValidity(app: Pick<AdminApp, 'pairing'>, now = Date.now()): string {
  const left = codeLeft(app, now);
  return left === null ? m.apps_code_expired() : m.apps_code_valid({ left });
}

/** Problem of the event delivery, otherwise `''` – also while the app is switched off: its events wait on purpose. */
export function eventsProblem(app: AdminApp, now = Date.now()): string {
  if (!app.enabled) return '';
  const e = app.events;
  if (e.given_up) return m.apps_events_given_up();
  if (e.failing_since) {
    const since = Date.parse(e.failing_since);
    return m.apps_events_failing({ ago: Number.isFinite(since) ? ago(since, now) : '', n: e.pending });
  }
  return '';
}
