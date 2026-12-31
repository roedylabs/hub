import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import de from '../../messages/de.json';
import { slugError } from '#lib/admin-apps.svelte.ts';
import type { HomeApp } from '#lib/apps.ts';
import { m } from '#lib/paraglide/messages.js';
import { getLocale, overwriteGetLocale } from '#lib/paraglide/runtime.js';
import {
  DEBOUNCE_MS,
  EVERYWHERE,
  HubSearch,
  MAX_QUERY_CHARS,
  fitQuery,
  forgetRecent,
  limitQuery,
  marked,
  openRow,
  readRecent,
  RECENT_KEY,
  searchKey,
  searchValues,
  type HubLinks,
} from '#lib/search.svelte.ts';
import { panelGroups } from '#lib/settings-nav.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';

const app = (slug: string, name: string, search: boolean, status: 'online' | 'offline' = 'online'): HomeApp =>
  homeApp({
    slug,
    name,
    description: `${name} for the team`,
    url: `/${slug}/`,
    icon: `/api/v1/apps/${slug}/icon.svg`,
    status,
    search,
  });
const MAIL = app('mail', 'Mail', true);
const CAL = app('cal', 'Calendar', true);
const WIKI = app('wiki', 'Wiki', false);
const APPS = [MAIL, CAL, WIKI];

const hit = (title: string, extra: Record<string, unknown> = {}) => ({
  title,
  detail: null,
  url: `/mail/${title}`,
  icon: 'mail',
  initials: null,
  ...extra,
});

/** The hub's addresses on its home page, for a user and for an administrator. */
const USER: HubLinks = {
  current: 'home',
  homeHref: '/hub/start',
  accountHref: '/hub/account/profile',
  adminHref: null,
  pageHref: (route) => route,
};
const ADMIN: HubLinks = { ...USER, adminHref: '/hub/admin/users' };

let user: string | null = 'u1';
let isAdmin = false;
const make = (apps: () => HomeApp[] = () => APPS) =>
  new HubSearch(
    apps,
    () => user,
    () => isAdmin,
  );
const values = (s: HubSearch, hub = USER, apps = APPS) => searchValues(s, { apps, hub, lang: 'en' });
/** The apps' groups: without the hub's pages, whose words are not these tests' matter. */
const appGroups = (s: HubSearch, apps = APPS) =>
  values(s, USER, apps).groups.filter((g) => !['hub', 'account'].includes(g.key));

beforeEach(() => {
  vi.useFakeTimers();
  user = 'u1';
  isAdmin = false;
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function settle() {
  await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
  await vi.runAllTimersAsync();
}

describe('search across apps', () => {
  it('shows the recent searches without text, or the hint', () => {
    const s = make();
    expect(values(s)).toMatchObject({ idle: true, recent: [], groups: [], none: false });
    s.remember('Invoice');
    s.remember('Sam');
    s.remember(' invoice ');
    expect(s.recent).toEqual(['invoice', 'Sam']);
    expect(values(s).recent.map((r) => r.text)).toEqual(['invoice', 'Sam']);
    // Kept per account in this browser, at most five.
    for (const q of ['a', 'b', 'c', 'd']) s.remember(q);
    expect(readRecent('u1')).toEqual(['d', 'c', 'b', 'a', 'invoice']);
    expect(readRecent('u2')).toEqual([]);
    s.forget('c');
    expect(readRecent('u1')).toEqual(['d', 'b', 'a', 'invoice']);
    forgetRecent();
    expect(localStorage.getItem(RECENT_KEY)).toBeNull();
  });

  it('finds apps and the hub’s pages at once and asks every searching app in parallel', async () => {
    const { calls } = mockApi({
      'GET search/mail?q=cal': [{ body: { results: [hit('Calendar sync'), hit('Calls')], total: 5 } }],
      'GET search/cal?q=cal': [{ body: { results: [], total: 0 } }],
    });
    const s = make();
    s.setQuery('cal');
    expect(s.open).toBe(true);
    let v = values(s);
    // The apps by name, marked; the app groups wait for their answers.
    expect(appGroups(s).map((g) => g.title)).toEqual(['Apps']);
    expect(v.groups[0]?.rows[0]).toMatchObject({ kind: 'app', pre: '', hit: 'Cal', post: 'endar', href: '/cal/' });
    expect(v.none).toBe(false);
    await settle();
    expect(calls.map((c) => c.path)).toEqual(['search/mail?q=cal', 'search/cal?q=cal']);
    v = values(s);
    expect(appGroups(s).map((g) => [g.title, g.more])).toEqual([
      ['Apps', null],
      ['Mail', '3 more in the app'],
    ]);
    const mail = v.groups.find((g) => g.key === 'mail')!;
    expect(mail.rows.map((r) => [r.kind, r.hit, r.href, r.icon])).toEqual([
      ['hit', 'Cal', '/mail/Calendar sync', 'ti-mail'],
      ['hit', 'Cal', '/mail/Calls', 'ti-mail'],
    ]);
    expect(v.rows.map((r) => r.n)).toEqual(v.rows.map((_, i) => i));
  });

  it('asks each searching entry of an app with entries, one group, scope and late name per entry', async () => {
    const webmail = homeEntriesApp();
    const apps = [MAIL, webmail];
    const { calls } = mockApi({
      'GET search/mail?q=sam': [{ body: { results: [hit('Sam')], total: 1 } }],
      'GET search/webmail?q=sam&entry=mail': [{ body: { results: [hit('Sam 1'), hit('Sam 2')], total: 9 } }],
      'GET search/webmail?q=sam&entry=calendar': [{ status: 503, body: { error: 'app_unavailable' } }],
    });
    const s = make(() => apps);
    const view = () => values(s, USER, apps);
    s.setQuery('sam');
    await settle();
    // Contacts does not search: not asked, no scope.
    expect(calls.map((c) => c.path)).toEqual([
      'search/mail?q=sam',
      'search/webmail?q=sam&entry=mail',
      'search/webmail?q=sam&entry=calendar',
    ]);
    const v = view();
    expect(appGroups(s, apps).map((g) => [g.key, g.title, g.more])).toEqual([
      ['mail', 'Mail', null],
      ['webmail/mail', 'Mail', '7 more in the app'],
    ]);
    expect(v.late).toBe('Calendar didn’t answer in time.');
    expect(v.scopes.slice(3).map((x) => [x.key, x.label, x.icon])).toEqual([
      ['mail', 'Mail', '/api/v1/apps/mail/icon.svg'],
      ['webmail/mail', 'Mail', '/api/v1/apps/webmail/entries/mail/icon.svg?v=0123456789abcdef'],
      ['webmail/calendar', 'Calendar', '/api/v1/apps/webmail/entries/calendar/icon.svg?v=0123456789abcdef'],
    ]);
    // The apps by name are the entries, each to its own address.
    s.setQuery('con');
    expect(view().groups[0]?.rows.map((r) => [r.kind, r.href, r.appIcon])).toEqual([
      ['app', '/webmail/contacts', '/api/v1/apps/webmail/entries/contacts/icon.svg?v=0123456789abcdef'],
    ]);
    // One entry in its scope.
    const scoped = mockApi({ 'GET search/webmail?q=sam&entry=calendar': [{ body: { results: [], total: 0 } }] });
    s.setScope('webmail/calendar');
    s.setQuery('sam');
    await settle();
    expect(scoped.calls.map((c) => c.path)).toEqual(['search/webmail?q=sam&entry=calendar']);
    expect(view().scopeLabel).toBe('Search in: Calendar');
  });

  it('finds the hub’s entries by name before the apps, Admin for administrators only', () => {
    const s = make();
    s.setQuery('a');
    const apps = (hub: HubLinks) => values(s, hub).groups.find((g) => g.key === 'apps')!;
    expect(apps(USER).title).toBe('Apps');
    expect(apps(USER).rows.map((r) => [r.kind, r.pre + r.hit + r.post, r.meta, r.href, r.logo])).toEqual([
      ['entry', 'Start', 'Start page with the apps', '/hub/start', 'start'],
      ['entry', 'Account', 'Profile, security, and settings', '/hub/account/profile', 'account'],
      ['app', 'Mail', 'Mail for the team', '/mail/', null],
    ]);
    // Three hits and "n more", not "in the app".
    expect(apps(USER).more).toBe('1 more');
    expect(apps(ADMIN).rows.map((r) => [r.pre + r.hit + r.post, r.meta, r.href, r.logo])).toEqual([
      ['Start', 'Start page with the apps', '/hub/start', 'start'],
      ['Account', 'Profile, security, and settings', '/hub/account/profile', 'account'],
      ['Admin', 'Users, apps, and system', '/hub/admin/users', 'admin'],
    ]);
    expect(apps(ADMIN).more).toBe('2 more');
    s.setQuery('n');
    expect(apps(ADMIN).rows.map((r) => r.pre + r.hit + r.post)).toEqual(['Account', 'Admin', 'Calendar']);
    expect(apps(ADMIN).more).toBeNull();
    // Not by what they are: "system" stands under Admin.
    s.setQuery('system');
    expect(values(s, ADMIN).groups.map((g) => g.key)).not.toContain('apps');
  });

  it('knows the entry that is open', () => {
    const s = make();
    s.setQuery('start');
    const entries = (hub: HubLinks) => values(s, hub).rows.filter((r) => r.kind === 'entry');
    expect(entries(USER).map((r) => [r.meta, r.href, r.here])).toEqual([
      ['Start page with the apps', '/hub/start', true],
    ]);
    // On an account page, and where none of the entries is open.
    expect(entries({ ...USER, current: 'account' }).map((r) => r.here)).toEqual([false]);
    expect(entries({ ...USER, current: null }).map((r) => r.here)).toEqual([false]);
    s.setQuery('account');
    expect(values(s, { ...USER, current: 'account' }).rows[0]).toMatchObject({ kind: 'entry', here: true });
  });

  it('finds the hub’s pages by name and by what is on them, in the groups Account and Admin', () => {
    const s = make();
    const found = (q: string, hub: HubLinks) => {
      s.setQuery(q);
      return values(s, hub).groups.map((g) => [g.title, ...g.rows.map((r) => `${r.pre}[${r.hit}]${r.post}`)]);
    };
    expect(found('security', USER)).toEqual([['Account', '[Security]', 'Log[]']]);
    expect(found('security', ADMIN)).toEqual([
      ['Account', '[Security]', 'Log[]'],
      ['Admin', '[Security]'],
    ]);
    expect(found('password', ADMIN)).toEqual([['Account', 'Security[]']]);
    expect(values(s, ADMIN).rows[0]).toMatchObject({
      kind: 'page',
      meta: 'Password, multi-factor, sessions',
      href: '/hub/account/security',
      icon: 'ti-lock',
      logo: null,
      here: false,
    });
    expect(found('invitations', USER)).toEqual([]);
    expect(found('invitations', ADMIN)).toEqual([['Admin', 'Users[]']]);
  });

  it('finds the hub’s page Notifications in a group of its own, also by what its settings are about', () => {
    const s = make();
    const groups = (q: string, hub = ADMIN) => {
      s.setQuery(q);
      return values(s, hub).groups.map((g) => [g.key, g.title, ...g.rows.map((r) => r.href)]);
    };
    const start = ['hub', 'Start', '/hub/start/notifications'];
    const settings = ['account', 'Account', '/hub/account/notifications'];
    expect(groups('notif')).toEqual([start, settings]);
    expect(groups('notif', USER)).toEqual([start, settings]);
    expect(values(s).rows[0]).toMatchObject({
      kind: 'page',
      pre: '',
      hit: 'Notif',
      post: 'ications',
      meta: 'What the hub and your apps have told you.',
      icon: 'ti-bell',
      logo: null,
      here: false,
    });
    // By its own words, and by those of its settings, which its row does not show.
    expect(groups('told you')).toEqual([start]);
    expect(groups('channels')).toEqual([start, settings]);
    // Between the entries and Account's pages; in the scope Start without those.
    expect(groups('a').map(([key]) => key)).toEqual(['apps', 'hub', 'account', 'admin']);
    s.setScope('hub');
    expect(groups('notif')).toEqual([start]);
    s.setScope('account');
    expect(groups('notif')).toEqual([settings]);
    const locale = getLocale;
    overwriteGetLocale(() => 'de');
    s.setScope(EVERYWHERE);
    expect(groups(de.nav_notifications.slice(0, 6).toLowerCase())).toEqual([start, settings]);
    expect(groups(de.search_page_notifications.split(' ')[0]!.toLowerCase())).toEqual([start, settings]);
    expect(values(s).rows[0]!.meta).toBe(de.inbox_lead);
    overwriteGetLocale(locale);
  });

  it('finds General and Apps by the source code and the licenses as well, which their rows do not show', () => {
    const s = make();
    const found = (q: string, hub = ADMIN) => {
      s.setQuery(q);
      return values(s, hub).groups.map((g) => [g.title, ...g.rows.map((r) => [r.pre + r.hit + r.post, r.meta])]);
    };
    const locale = getLocale;
    for (const lang of ['en', 'de'] as const) {
      overwriteGetLocale(() => lang);
      const general = [m.switcher_account(), [m.nav_general(), m.search_page_general()]];
      const apps = [m.switcher_admin(), [m.nav_apps(), m.search_page_apps()]];
      for (const q of [m.apps_licenses(), m.apps_source(), 'open source', 'Open-Source', 'agpl']) {
        expect(found(q), q).toEqual([general, apps]);
        expect(found(q, USER), q).toEqual([general]);
      }
    }
    overwriteGetLocale(locale);
    expect(found('licence')).toEqual(found('license'));
  });

  it('finds Account and Admin by their longer names too, after what is found by name', () => {
    const board = app('board', 'Settings board', false);
    const s = make();
    const names = (q: string, hub = ADMIN, apps = APPS) => {
      s.setQuery(q);
      return (values(s, hub, apps).groups.find((g) => g.key === 'apps')?.rows ?? []).map((r) => r.pre + r.hit + r.post);
    };
    expect(names('settings', USER)).toEqual(['Account']);
    expect(names('sett', USER, [board])).toEqual(['Settings board', 'Account']);
    expect(names('administration')).toEqual(['Admin']);
    expect(names('administration', USER)).toEqual([]);
    // From the start of the word only: its middle would show the entries for every short text.
    expect(names('stration')).toEqual([]);
    const locale = getLocale;
    overwriteGetLocale(() => 'de');
    const contacts = [app('con', 'Kontakte', false)];
    expect(names('kont', USER, contacts)).toEqual(['Kontakte', 'Account']);
    expect(names('konto', USER, contacts)).toEqual(['Account']);
    expect(names('einstellungen', USER)).toEqual(['Account']);
    overwriteGetLocale(locale);
  });

  it('looks in one entry of the hub without asking an app, and shows all its hits', async () => {
    const { calls } = mockApi({
      'GET search/mail?q=s': [{ body: { results: [], total: 0 } }],
      'GET search/cal?q=s': [{ body: { results: [], total: 0 } }],
    });
    isAdmin = true;
    const s = make();
    s.setQuery('s');
    const admin = () => values(s, ADMIN).groups.find((g) => g.key === 'admin')!;
    expect(admin().rows).toHaveLength(3);
    const rest = Number.parseInt(admin().more ?? '', 10);
    expect(admin().more).toBe(`${rest} more`);
    s.setScope('admin');
    await settle();
    expect(calls).toEqual([]);
    const v = values(s, ADMIN);
    expect(v.groups.map((g) => [g.key, g.more])).toEqual([['admin', null]]);
    expect(v.rows).toHaveLength(3 + rest);
    expect(v).toMatchObject({ scoped: true, scopeLabel: 'Search in: Admin', none: false });
    s.setScope('account');
    expect(values(s, ADMIN).groups.map((g) => g.key)).toEqual(['account']);
    // Start: the entries and the apps, by name, and its page.
    s.setScope('hub');
    s.setQuery('a');
    expect(values(s, ADMIN).groups.map((g) => [g.key, g.rows.length, g.more])).toEqual([
      ['apps', 5, null],
      ['hub', 1, null],
    ]);
    // Nothing found: at once, without waiting for an app.
    s.setQuery('zz');
    expect(values(s, ADMIN)).toMatchObject({ none: true, noneText: 'Check the spelling or search everywhere.' });
    await settle();
    expect(calls).toEqual([]);
  });

  it('offers the hub’s entries as scopes before the apps that search', () => {
    const s = make();
    const scopes = (hub: HubLinks) => values(s, hub).scopes.map((x) => [x.label, x.logo, x.icon]);
    expect(scopes(ADMIN)).toEqual([
      ['Everywhere', null, null],
      ['Start', 'start', null],
      ['Account', 'account', null],
      ['Admin', 'admin', null],
      ['Mail', null, '/api/v1/apps/mail/icon.svg'],
      ['Calendar', null, '/api/v1/apps/cal/icon.svg'],
    ]);
    expect(scopes(USER).map(([label]) => label)).toEqual(['Everywhere', 'Start', 'Account', 'Mail', 'Calendar']);
  });

  it('says in the empty field where it looks: everywhere, in an entry of the hub or in an app', () => {
    const s = make();
    const placeholders = () =>
      values(s, ADMIN).scopes.map(({ key }) => {
        s.setScope(key);
        return values(s, ADMIN).placeholder;
      });
    expect(placeholders()).toEqual([
      'Search everywhere …',
      'Search Start …',
      'Search Account …',
      'Search Admin …',
      'Search Mail …',
      'Search Calendar …',
    ]);
    const german = { locale: 'de' } as const;
    const locale = getLocale;
    overwriteGetLocale(() => 'de');
    try {
      expect(placeholders()).toEqual([
        m.search_placeholder({}, german),
        m.search_placeholder_in({ scope: 'Start' }, german),
        m.search_placeholder_in({ scope: 'Account' }, german),
        m.search_placeholder_in({ scope: 'Admin' }, german),
        m.search_placeholder_in({ scope: 'Mail' }, german),
        m.search_placeholder_in({ scope: 'Calendar' }, german),
      ]);
    } finally {
      overwriteGetLocale(locale);
    }
  });

  it('keeps its own scopes and groups apart from the apps: no app can have one of these names', () => {
    const s = make(() => []);
    s.setQuery('a');
    const v = values(s, ADMIN, []);
    const keys = [...v.scopes.map((x) => x.key), ...v.groups.map((g) => g.key)];
    expect(keys).toEqual([EVERYWHERE, 'hub', 'account', 'admin', 'apps', 'hub', 'account', 'admin']);
    expect(keys.filter((key) => slugError(key) === null)).toEqual([]);
    // The server reserves them; `slugError` has a copy of its list.
    const contract = readFileSync(join(import.meta.dirname, '../../../../crates/contract/src/pairing.rs'), 'utf8');
    const reserved = /RESERVED_SLUGS[^=]*= \[([^\]]*)\]/.exec(contract)?.[1];
    for (const key of ['hub', 'account', 'admin', 'apps']) expect(reserved).toContain(`"${key}"`);
  });

  it('says for every page what is on it', () => {
    for (const lang of ['en', 'de'] as const) {
      const locale = getLocale;
      overwriteGetLocale(() => lang);
      for (const section of ['account', 'admin'] as const) {
        const s = make();
        s.setScope(section);
        for (const { label, route } of panelGroups(section).flatMap((g) => g.pages)) {
          s.setQuery(label);
          const row = values(s, ADMIN).rows.find((r) => r.href === route);
          // A few words, no sentence as in the sidebar.
          expect(row?.meta, `${lang} ${route}`).toMatch(/^[^.]+$/);
        }
      }
      overwriteGetLocale(locale);
    }
  });

  it('searches one app in its scope, without the hub’s groups', async () => {
    const { calls } = mockApi({ 'GET search/cal?q=mail': [{ body: { results: [], total: 0 } }] });
    const s = make();
    s.setScope('cal');
    s.setQuery('mail');
    await settle();
    expect(calls.map((c) => c.path)).toEqual(['search/cal?q=mail']);
    const v = values(s);
    expect(v).toMatchObject({ scoped: true, scopeLabel: 'Search in: Calendar', none: true });
    expect(v.noneTitle).toBe('No results for “mail”');
    expect(v.noneText).toBe('Check the spelling or search everywhere.');
    // Only the apps that search are scopes.
    expect(v.scopes.map((x) => [x.key, x.on])).toEqual([
      [EVERYWHERE, false],
      ['hub', false],
      ['account', false],
      ['mail', false],
      ['cal', true],
    ]);
  });

  it('names the apps that do not answer and leaves those the user cannot open', async () => {
    mockApi({
      'GET search/mail?q=zz': [{ status: 503, body: { error: 'app_unavailable' } }],
      'GET search/cal?q=zz': [() => Promise.reject(new TypeError('offline'))],
    });
    const s = make();
    s.setQuery('zz');
    await settle();
    expect(values(s)).toMatchObject({ late: 'Mail and Calendar didn’t answer in time.', none: true });
    mockApi({
      'GET search/mail?q=zy': [{ status: 503, body: { error: 'app_unavailable' } }],
      'GET search/cal?q=zy': [{ status: 404, body: { error: 'not_found' } }],
    });
    s.setQuery('zy');
    await settle();
    expect(values(s).late).toBe('Mail didn’t answer in time.');
  });

  it('asks only after the last keystroke and drops older answers', async () => {
    const { calls } = mockApi({
      'GET search/mail?q=ab': [{ body: { results: [hit('ab')], total: 1 } }],
      'GET search/cal?q=ab': [{ body: { results: [], total: 0 } }],
    });
    const s = make();
    s.setQuery('a');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS / 2);
    s.setQuery('ab');
    await settle();
    expect(calls.map((c) => c.path)).toEqual(['search/mail?q=ab', 'search/cal?q=ab']);
    expect(appGroups(s).map((g) => g.title)).toEqual(['Mail']);
    s.clear();
    expect(values(s)).toMatchObject({ idle: true, groups: [] });
  });

  it('keeps at most 200 characters of the text and asks the apps with exactly that', async () => {
    const kept = '😀'.repeat(MAX_QUERY_CHARS);
    expect(limitQuery(`  ${kept}tail`)).toBe(`  ${kept}`);
    expect(limitQuery(' short ')).toBe(' short ');
    const cut = encodeURIComponent(kept);
    const { calls } = mockApi({
      [`GET search/mail?q=${cut}`]: [{ body: { results: [], total: 0 } }],
      [`GET search/cal?q=${cut}`]: [{ body: { results: [], total: 0 } }],
    });
    const s = make();
    s.setQuery(`${kept}tail`);
    // Counted in characters like the server, not in UTF-16 units.
    expect(s.q).toBe(kept);
    await settle();
    expect(calls.map((c) => c.path)).toEqual([`search/mail?q=${cut}`, `search/cal?q=${cut}`]);
    expect(values(s).late).toBeNull();
  });

  it('keeps typing and pasting at the limit to the room left, wherever the caret is', () => {
    const full = 'a'.repeat(MAX_QUERY_CHARS);
    // Typed at the start or in the middle of a full field: nothing changes.
    expect(fitQuery(full, `x${full}`)).toEqual({ q: full, caret: 0 });
    expect(fitQuery(full, `${'a'.repeat(50)}x${'a'.repeat(150)}`)).toEqual({ q: full, caret: 50 });
    // A paste into room for three keeps three characters, the text after the caret stays.
    const almost = 'b'.repeat(MAX_QUERY_CHARS - 3);
    expect(fitQuery(almost, `bb😀😀😀😀😀${almost.slice(2)}`)).toEqual({
      q: `bb😀😀😀${almost.slice(2)}`,
      caret: 'bb😀😀😀'.length,
    });
    // Replacing a selection uses the room it frees; deleting and text within the limit pass.
    expect(fitQuery(full, `${'a'.repeat(190)}xyz`).q).toBe(`${'a'.repeat(190)}xyz`);
    expect(fitQuery(full, full.slice(1))).toEqual({ q: full.slice(1), caret: null });
    // With the caret the edit is placed where letters repeat.
    expect(fitQuery(full, `a${full}`, 1)).toEqual({ q: full, caret: 0 });
    // Leading spaces of a paste take no room.
    const most = 'b'.repeat(MAX_QUERY_CHARS - 2);
    expect(fitQuery(most, `  WXYZ${most}`, 6)).toEqual({ q: `  WX${most}`, caret: 4 });
    // A long paste into an empty field is cut.
    expect(fitQuery('', 'c'.repeat(MAX_QUERY_CHARS + 5))).toEqual({
      q: 'c'.repeat(MAX_QUERY_CHARS),
      caret: MAX_QUERY_CHARS,
    });
  });

  it('follows the user’s apps when they change', async () => {
    let apps: HomeApp[] = [];
    const s = make(() => apps);
    const { calls } = mockApi({
      'GET search/mail?q=inv': [{ body: { results: [hit('Invoice')], total: 1 } }],
      'GET search/cal?q=inv': [{ body: { results: [], total: 0 } }],
    });
    // Typed before the list arrived: asked once it is there, and not again for the same list.
    s.setQuery('inv');
    await settle();
    expect(calls).toEqual([]);
    apps = APPS;
    s.accessChanged();
    await settle();
    expect(calls.map((c) => c.path)).toEqual(['search/mail?q=inv', 'search/cal?q=inv']);
    s.accessChanged();
    await settle();
    expect(calls).toHaveLength(2);
    expect(s.results.mail).toMatchObject({ state: 'done', total: 1 });
    // A scope whose app is gone falls back to everywhere; one that stays is kept.
    s.setScope('cal');
    apps = [MAIL, CAL];
    s.accessChanged();
    expect(s.scope).toBe('cal');
    mockApi({ 'GET search/mail?q=inv': [{ body: { results: [], total: 0 } }] });
    apps = [MAIL];
    s.accessChanged();
    expect(s.scope).toBe(EVERYWHERE);
    await settle();
    expect(Object.keys(s.results)).toEqual(['mail']);
  });

  it('leaves the scope Admin with the administrator role, not Start and Account', async () => {
    const { calls } = mockApi({
      'GET search/mail?q=inv': [{ body: { results: [hit('Invoice')], total: 1 } }],
      'GET search/cal?q=inv': [{ body: { results: [], total: 0 } }],
    });
    isAdmin = true;
    const s = make();
    s.setScope('admin');
    s.setQuery('inv');
    s.move(1, 1);
    s.accessChanged();
    expect(s.scope).toBe('admin');
    isAdmin = false;
    s.accessChanged();
    expect(s).toMatchObject({ scope: EVERYWHERE, idx: -1 });
    // Everywhere now: the text asks the apps it did not ask in Admin.
    await settle();
    expect(calls.map((c) => c.path)).toEqual(['search/mail?q=inv', 'search/cal?q=inv']);
    for (const scope of ['hub', 'account']) {
      s.setScope(scope);
      s.accessChanged();
      expect(s.scope).toBe(scope);
    }
  });

  it('starts empty and everywhere again on another page', async () => {
    const { calls } = mockApi({});
    const s = make();
    s.setScope('mail');
    s.setQuery('inv');
    s.screen = true;
    s.move(1, 2);
    s.reset();
    expect(s).toMatchObject({ q: '', scope: EVERYWHERE, open: false, screen: false, idx: -1, results: {} });
    // What was typed last is not asked any more.
    await settle();
    expect(calls).toEqual([]);
  });

  it('opens a hit: the hub’s own in place, an app’s by the browser, the open entry not at all', () => {
    const s = make();
    const on = { focus: vi.fn(), close: vi.fn(), go: vi.fn() };
    const click = (q: string, hub: HubLinks, init: MouseEventInit = {}) => {
      s.setQuery(q);
      const event = new MouseEvent('click', { cancelable: true, ...init });
      openRow(values(s, hub).rows[0]!, event, s, on);
      return event.defaultPrevented;
    };
    // A page, an entry: the search is empty again.
    expect(click('password', USER)).toBe(true);
    expect(on.go).toHaveBeenLastCalledWith('/hub/account/security');
    expect(s).toMatchObject({ q: '', open: false });
    expect(click('account', USER)).toBe(true);
    expect(on.go).toHaveBeenLastCalledWith('/hub/account/profile');
    // With a modifier key, and to an app, the browser follows the link.
    expect(click('password', USER, { ctrlKey: true })).toBe(false);
    expect(click('wiki', USER)).toBe(false);
    expect(on.go).toHaveBeenCalledTimes(2);
    expect(on.close).not.toHaveBeenCalled();
    // The open entry only closes the search.
    expect(click('start', USER)).toBe(true);
    expect(on.close).toHaveBeenCalledOnce();
    expect(on.go).toHaveBeenCalledTimes(2);
    expect(s.q).toBe('start');
    // Every one of them is a recent search now; one of those goes into the field.
    expect(s.recent).toEqual(['start', 'wiki', 'password', 'account']);
    s.clear();
    expect(click('', USER)).toBe(true);
    expect(s.q).toBe('start');
    expect(on.focus).toHaveBeenCalledOnce();
  });

  it('moves the mark round over the rows and leaves with Escape', () => {
    const s = make();
    s.remember('one');
    s.remember('two');
    const key = (k: string) => {
      const event = new KeyboardEvent('keydown', { key: k, cancelable: true });
      searchKey(event, s, values(s), 'x', false);
      return event;
    };
    key('ArrowDown');
    expect(s.idx).toBe(0);
    expect(values(s).active).toBe(0);
    key('ArrowUp');
    expect(s.idx).toBe(1);
    key('ArrowDown');
    expect(s.idx).toBe(0);
    // Delete removes the marked recent search.
    key('Delete');
    expect(s.recent).toEqual(['one']);
    s.setQuery('two');
    key('Escape');
    expect(s.q).toBe('');
    expect(s.open).toBe(true);
    key('Escape');
    expect(s.open).toBe(false);
    s.screen = true;
    searchKey(new KeyboardEvent('keydown', { key: 'Escape' }), s, values(s), 'x', true);
    expect(s.screen).toBe(false);
  });

  it('splits a title around the first match', () => {
    expect(marked('Quarterly figures', 'FIG')).toEqual({ pre: 'Quarterly ', hit: 'fig', post: 'ures' });
    expect(marked('Quarterly', 'x')).toEqual({ pre: 'Quarterly', hit: '', post: '' });
  });

  it('shows initials in place of a symbol and a file for an unknown one', async () => {
    mockApi({
      'GET search/mail?q=sam': [
        { body: { results: [hit('Sam', { initials: 'SR', icon: null }), hit('Sam 2', { icon: 'rocket' })], total: 2 } },
      ],
      'GET search/cal?q=sam': [{ body: { results: [], total: 0 } }],
    });
    const s = make();
    s.setQuery('sam');
    await settle();
    const rows = values(s).groups[0]!.rows;
    expect(rows.map((r) => [r.initials, r.icon])).toEqual([
      ['SR', null],
      [null, 'ti-file'],
    ]);
  });
});
