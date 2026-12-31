/**
 * Administration › Apps › an app, and the hub itself: what the two pages show, from their states (`AppPage` in
 * `#lib/admin-apps.svelte.ts`, `HubPage` in `#lib/hub-page.svelte.ts`).
 *
 * An app: the hero (icon, grey while it is switched off or offline; name, description and chips for the status, the
 * address, who has access and the version – for one that waits for pairing the code's validity), the status in its
 * colours, the version with what the update check found, where the hub shows and reaches it, its entries (without
 * any the app itself is its one entry), the default for new users, the roles, who has access: accounts and open
 * invitations by name, then everyone without; and where its source code is, and whether it has a list of licenses.
 *
 * The hub: its three entries, its address and version, and how many people are users and administrators.
 */
import type { IconName, SettingsChip, SettingsChipTone } from '@roedy/ui';
import type { AppPage, AppUser } from '#lib/admin-apps.svelte.ts';
import { namesOf } from '#lib/admin-security.svelte.ts';
import { itemState, type ItemKind, type UpdateItem, type UpdatesView } from '#lib/admin-updates.svelte.ts';
import {
  appName,
  appStatus,
  codeLeft,
  codeValidity,
  defaultRole,
  eventsProblem,
  isPaired,
  roleName,
  textIn,
  tiltOf,
  usersText,
  type AccessDefault,
  type AdminApp,
  type AppStatus,
  type SourceCode,
} from '#lib/apps.ts';
import type { LogoKey } from '#lib/brand.ts';
import { cardDate } from '#lib/datetime-input.ts';
import type { HubPage } from '#lib/hub-page.svelte.ts';
import { intlLocale } from '#lib/locale.ts';
import { m } from '#lib/paraglide/messages.js';
import { HOME_PATH } from '#lib/routes.ts';
import { SECTION_HOME } from '#lib/settings-nav.ts';
import { initialsOf, session } from '#lib/state/session.svelte.ts';
import { avatarFor, displayName } from '#lib/users.svelte.ts';

/** A chip of the hero. */
export interface Fact {
  label: string;
  icon: IconName;
}

export interface Colours {
  bg: string;
  fg: string;
}

/** A line of "Connection" or "Address and version": its value at the end. */
export interface FactRow {
  id: string;
  label: string;
  value: string;
  mono: boolean;
}

/** What runs, what the update check found, and where to go from there. */
export interface VersionValues {
  /** Whose version it is: "Releases of ‹name›". */
  name: string;
  version: string;
  chip: SettingsChip | null;
  /** Why nothing is known: the check is off or failed, or there is no source. */
  desc: string;
  /** The releases on another site, while nothing newer is known. */
  releases: string | null;
  newer: { version: string; notes: string | null } | null;
}

/** An entry of the app, or the app itself without any. */
export interface EntryValues {
  key: string;
  name: string;
  desc: string;
  path: string;
  icon: string | null;
  tilt: number;
  chips: SettingsChip[];
}

/** A person with access, or the open invitation that will give it. */
export interface PersonValues {
  id: string;
  name: string;
  sub: string;
  role: string;
  avatar: { photo: string | null; initials: string } & Colours;
  chips: SettingsChip[];
}

export interface AppValues {
  name: string;
  /** `/<slug>`: no address is shown with a slash at its end. */
  path: string;
  paired: boolean;
  /** Switched on. */
  on: boolean;
  eyebrow: string;
  text: string;
  icon: string | null;
  grey: boolean;
  facts: Fact[];
  /** Where "Open ‹name›" leads: only a paired app that is switched on can be opened. */
  open: string | null;
  status: { label: string; detail: string; icon: IconName; chip: SettingsChip; tile: Colours; head: Colours };
  /** Why its events wait; `''` while they arrive. */
  events: string;
  connection: FactRow[];
  /** What to do while it waits for pairing. */
  waiting: string;
  version: VersionValues;
  entries: EntryValues[];
  entriesNote: string;
  defaults: { value: AccessDefault; icon: IconName; label: string; desc: string; checked: boolean }[];
  roles: { id: string; icon: IconName; name: string; desc: string; chips: SettingsChip[] }[];
  /** `null` while it is unknown who has access. */
  people: { count: string; rows: PersonValues[]; without: { label: string; names: string } | null } | null;
  /** The card about its source code and the licenses of what it ships; `null` if it names neither. */
  source: { title: string; desc: string; code: SourceCode | null; licenses: boolean } | null;
}

export interface HubValues {
  facts: Fact[];
  entries: { app: LogoKey; name: string; desc: string; path: string; chips: SettingsChip[] }[];
  version: VersionValues;
  /** `null` while the users are unknown. */
  people: { users: string; admins: string; adminsDesc: string } | null;
}

const QUIET: Colours = { bg: 'var(--sunken)', fg: 'var(--mfg)' };
const ERR: Colours = { bg: 'var(--errsoft)', fg: 'var(--errfg)' };

/** A status in its colours: the chip, the tile of its row and the card's head. */
const STATUS: Record<AppStatus['kind'], { tone: SettingsChipTone; tile: Colours; head: Colours }> = {
  online: {
    tone: 'ok',
    tile: { bg: 'color-mix(in oklab, var(--sage) 18%, var(--surface))', fg: 'var(--okfg)' },
    head: { bg: 'var(--sage)', fg: 'var(--sage-ink)' },
  },
  pending: {
    tone: 'acc',
    tile: { bg: 'var(--accsoft)', fg: 'var(--deep)' },
    head: { bg: 'var(--acc)', fg: 'var(--accink)' },
  },
  offline: { tone: 'err', tile: ERR, head: ERR },
  disabled: { tone: 'quiet', tile: QUIET, head: QUIET },
  unknown: { tone: 'quiet', tile: QUIET, head: QUIET },
};

const VERSION: Record<ItemKind, { tone: SettingsChipTone; icon: IconName }> = {
  avail: { tone: 'acc', icon: 'ti-cloud-download' },
  ok: { tone: 'ok', icon: 'ti-circle-check' },
  off: { tone: 'quiet', icon: 'ti-eye-off' },
  pending: { tone: 'quiet', icon: 'ti-clock' },
  failed: { tone: 'err', icon: 'ti-alert-circle' },
  none: { tone: 'quiet', icon: 'ti-link-off' },
  no_release: { tone: 'quiet', icon: 'ti-tag-off' },
};

/** "December 6, 2026". */
const day = (iso: string | null) => (iso ? cardDate(iso, 'long') : '');

/**
 * The version that runs with what the last check found. While the check is off, what it knew before does not count,
 * nor while the app is switched off. `item` is missing while the versions are unknown.
 */
function versionOf(
  running: { name: string; version: string; enabled: boolean },
  view: UpdatesView | null,
  item: UpdateItem | undefined,
): VersionValues {
  const { name, version, enabled } = running;
  // A feed is no page to read: only a repository has one with its releases.
  const releases = item?.source && 'github' in item.source ? item.source_url : null;
  const known = { name, version, chip: null, desc: '', releases, newer: null };
  if (view && !view.enabled) return { ...known, desc: m.up_err_off() };
  if (!item) return known;
  // The app may have been switched since the versions were loaded: its own state counts.
  const state =
    !enabled && item.source
      ? { kind: 'off' as const, label: m.up_item_off(), desc: m.up_item_off_desc() }
      : itemState({ ...item, enabled });
  const newer = state.kind === 'avail' && item.latest ? { version: item.latest, notes: item.notes_url } : null;
  return {
    name,
    version,
    chip: { label: state.label, ...VERSION[state.kind] },
    desc: state.desc,
    releases: newer ? null : releases,
    newer,
  };
}

/**
 * The app's version; while the update check says nothing about it, a newer one the app itself came with, unless the
 * check was off when it was last heard of. What it says about another version does not count: an app updated between
 * the two answers would be offered an older one.
 */
function appVersion(app: AdminApp, name: string, { value: view, last }: AppPage['updates']): VersionValues {
  const version = app.version ?? '';
  const item = view?.items.find((i) => i.kind === 'app' && i.slug === app.slug && i.version === version);
  const values = versionOf({ name, version, enabled: app.enabled }, view, item);
  if (item || last?.enabled === false || !app.update || !app.enabled) return values;
  const { latest, notes_url: notes } = app.update;
  return {
    ...values,
    chip: { label: m.up_item_avail({ version: latest }), ...VERSION.avail },
    newer: { version: latest, notes },
  };
}

const searchChip = (): SettingsChip => ({ label: m.apps_entry_search(), tone: 'quiet', icon: 'ti-search' });

function entriesOf(app: AdminApp, name: string, path: string): EntryValues[] {
  const entries = app.entries ?? [];
  const own = { id: '', name: app.name, description: app.description, url: app.url ?? path, icon: app.icon };
  return (entries.length ? entries : [{ ...own, search: !!app.search }]).map((e, i) => ({
    key: e.id,
    name: textIn(e.name, e.id || name),
    desc: textIn(e.description),
    // At the app's start that is `/<slug>/`: the slash is for the link alone. A query stays as it is.
    path: e.url.replace(/^([^?]*)\/(?=\?|$)/, '$1'),
    icon: e.icon,
    tilt: tiltOf(i),
    chips: e.search ? [searchChip()] : [],
  }));
}

function personOf(app: AdminApp, u: AppUser): PersonValues {
  const me = u.id === session.user?.id;
  const name = displayName(u);
  const chips: SettingsChip[] = [];
  if (me) chips.push({ label: m.users_me(), tone: 'acc', icon: 'ti-user-check' });
  if (u.status === 'invited') {
    chips.push(
      u.expired
        ? { label: m.users_expired(), tone: 'err', icon: 'ti-clock-x' }
        : { label: m.users_status_invited(), tone: 'acc', icon: 'ti-mail-forward' },
    );
  }
  if (u.status === 'locked') chips.push({ label: m.users_status_locked(), tone: 'quiet', icon: 'ti-lock' });
  return {
    id: u.id,
    name,
    sub: u.name ? u.email : m.users_pending(),
    role: roleName(app, u.app_role ?? ''),
    avatar: { ...avatarFor(u, me), initials: initialsOf(name) },
    chips,
  };
}

function peopleOf(app: AdminApp, users: readonly AppUser[]): NonNullable<AppValues['people']> {
  const sorted = users.toSorted((a, b) => displayName(a).localeCompare(displayName(b), intlLocale()));
  const rows = sorted.filter((u) => u.app_role !== null);
  const without = sorted.filter((u) => u.app_role === null);
  return {
    count: m.apps_users_count({ n: rows.length, total: users.length }),
    rows: rows.map((u) => personOf(app, u)),
    without: without.length
      ? { label: m.apps_without({ n: without.length }), names: without.map(displayName).join(', ') }
      : null,
  };
}

function defaultsOf(app: AdminApp): AppValues['defaults'] {
  const role = defaultRole(app);
  return [
    {
      value: 'all',
      icon: 'ti-users',
      label: m.apps_default_all(),
      desc: m.apps_default_all_desc({ role: role ? textIn(role.name, role.id) : '' }),
      checked: app.access_default === 'all',
    },
    {
      value: 'selected',
      icon: 'ti-user-check',
      label: m.apps_default_selected(),
      desc: m.apps_default_selected_desc(),
      checked: app.access_default === 'selected',
    },
  ];
}

/** What an app says about its source code and the licenses: naming only one of them, the card is about that one. */
function sourceOf({ source: code, licenses }: AdminApp): AppValues['source'] {
  if (code && licenses) return { title: m.apps_sec_source(), desc: m.apps_sec_source_desc(), code, licenses };
  if (code) return { title: m.apps_source(), desc: m.apps_sec_code_desc(), code, licenses: false };
  if (licenses) return { title: m.apps_licenses(), desc: m.apps_sec_licenses_desc(), code, licenses };
  return null;
}

/** An app's page at `now`; `null` while there is no app to show. */
export function appValues(p: AppPage, now: number): AppValues | null {
  const { app } = p;
  if (!app) return null;
  const name = appName(app);
  const path = `/${app.slug}`;
  const paired = isPaired(app);
  const status = appStatus(app, now);
  const look = STATUS[status.kind];
  const users = p.people.value;
  // While it is unknown who has access, the accounts the app came with.
  const count = users?.filter((u) => u.app_role !== null).length ?? app.user_count;
  const left = codeLeft(app, now);
  return {
    name,
    path,
    paired,
    on: app.enabled,
    eyebrow: paired ? m.apps_app() : m.apps_app_new(),
    text: paired ? textIn(app.description) : m.apps_pending_lead(),
    icon: app.icon,
    grey: !app.enabled || status.kind === 'offline',
    facts: [
      { label: status.label, icon: status.icon },
      { label: path, icon: 'ti-link' },
      ...(paired
        ? [
            { label: usersText(count), icon: 'ti-users' as const },
            { label: m.apps_version({ version: app.version ?? '' }), icon: 'ti-tag' as const },
          ]
        : [{ label: codeValidity(app, now), icon: 'ti-hourglass' as const }]),
    ],
    open: paired && app.enabled ? (app.url ?? `${path}/`) : null,
    status: {
      label: status.label,
      detail: status.detail,
      icon: status.icon,
      chip: { label: status.label, tone: look.tone, icon: status.icon },
      tile: look.tile,
      head: look.head,
    },
    events: paired ? eventsProblem(app, now) : '',
    connection: [
      { id: 'af-addr', label: m.apps_fact_address(), value: path, mono: false },
      { id: 'af-int', label: m.apps_fact_internal(), value: app.internal_url, mono: true },
      ...(paired
        ? [
            { id: 'af-id', label: m.apps_fact_id(), value: app.manifest_id ?? '', mono: true },
            { id: 'af-paired', label: m.apps_fact_paired(), value: day(app.paired_at), mono: false },
          ]
        : [{ id: 'af-added', label: m.apps_fact_added(), value: day(app.created_at), mono: false }]),
    ],
    waiting: left === null ? m.apps_code_expired() : m.apps_pairing_waiting_text({ left }),
    version: appVersion(app, name, p.updates),
    entries: entriesOf(app, name, path),
    entriesNote: app.entries?.length ? m.apps_entries_note() : m.apps_entries_self({ name }),
    defaults: defaultsOf(app),
    roles: (app.roles ?? []).map((r) => ({
      id: r.id,
      icon: r.admin ? 'ti-crown' : 'ti-user',
      name: textIn(r.name, r.id),
      desc: textIn(r.description),
      chips: [
        ...(r.default ? [{ label: m.apps_role_default(), tone: 'acc' as const, icon: 'ti-check' as const }] : []),
        ...(r.admin ? [{ label: m.apps_role_admin(), tone: 'quiet' as const, icon: 'ti-shield-check' as const }] : []),
      ],
    })),
    people: users && peopleOf(app, users),
    source: sourceOf(app),
  };
}

/** The hub's entries in the order of the apps menu: their short names, the products' names and what they hold. */
export function hubEntries(): HubValues['entries'] {
  return [
    {
      app: 'start',
      name: m.switcher_hub(),
      desc: `${m.apps_hub_start_name()} · ${m.search_hub_desc()}`,
      path: HOME_PATH,
      chips: [],
    },
    {
      app: 'account',
      name: m.switcher_account(),
      desc: `${m.apps_hub_account_name()} · ${m.search_account_desc()}`,
      path: SECTION_HOME.account,
      chips: [],
    },
    {
      app: 'admin',
      name: m.switcher_admin(),
      desc: `${m.apps_hub_admin_name()} · ${m.search_admin_desc()}`,
      path: SECTION_HOME.admin,
      chips: [{ label: m.apps_hub_admin(), tone: 'quiet', icon: 'ti-crown' }],
    },
  ];
}

/** The hub's own page. */
export function hubValues(p: HubPage): HubValues {
  const users = p.people.value;
  const view = p.updates.value;
  const item = view?.items.find((i) => i.kind === 'hub');
  const version = item?.version ?? session.version;
  const admins = users
    ?.filter((u) => u.role === 'admin')
    .sort((a, b) => displayName(a).localeCompare(displayName(b), intlLocale()));
  return {
    facts: [
      { label: m.apps_hub_builtin(), icon: 'ti-lock' },
      { label: '/hub', icon: 'ti-link' },
      ...(users ? [{ label: usersText(users.length), icon: 'ti-users' as const }] : []),
      { label: m.apps_version({ version }), icon: 'ti-tag' },
    ],
    entries: hubEntries(),
    version: versionOf({ name: session.appName, version, enabled: true }, view, item),
    people:
      users && admins
        ? {
            users: usersText(users.length - admins.length),
            admins: usersText(admins.length),
            adminsDesc: m.apps_hub_admin_desc({ names: namesOf(admins) }),
          }
        : null,
  };
}
