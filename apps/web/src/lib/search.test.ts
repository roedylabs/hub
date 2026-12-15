import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeApp } from '#lib/apps.ts';
import {
  DEBOUNCE_MS,
  HubSearch,
  MAX_QUERY_CHARS,
  fitQuery,
  forgetRecent,
  limitQuery,
  marked,
  readRecent,
  RECENT_KEY,
  searchKey,
  searchValues,
} from '#lib/search.svelte.ts';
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

let user: string | null = 'u1';
const make = () =>
  new HubSearch(
    () => APPS,
    () => user,
  );
const values = (s: HubSearch, isAdmin = false) => searchValues(s, { apps: APPS, isAdmin, lang: 'en' });
/** The groups but the hub's pages, whose texts change with the settings. */
const appGroups = (s: HubSearch) => values(s).groups.filter((g) => g.key !== 'pages');

beforeEach(() => {
  vi.useFakeTimers();
  user = 'u1';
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
    const s = new HubSearch(
      () => apps,
      () => user,
    );
    const view = () => searchValues(s, { apps, isAdmin: false, lang: 'en' });
    s.setQuery('sam');
    await settle();
    // Contacts does not search: not asked, no scope.
    expect(calls.map((c) => c.path)).toEqual([
      'search/mail?q=sam',
      'search/webmail?q=sam&entry=mail',
      'search/webmail?q=sam&entry=calendar',
    ]);
    const v = view();
    expect(v.groups.filter((g) => g.key !== 'pages').map((g) => [g.key, g.title, g.more])).toEqual([
      ['mail', 'Mail', null],
      ['webmail/mail', 'Mail', '7 more in the app'],
    ]);
    expect(v.late).toBe('Calendar didn’t answer in time.');
    expect(v.scopes.map((x) => [x.key, x.label, x.icon])).toEqual([
      ['all', 'Everywhere', null],
      ['mail', 'Mail', '/api/v1/apps/mail/icon.svg'],
      ['webmail/mail', 'Mail', '/api/v1/apps/webmail/entries/mail/icon.svg?v=0123456789abcdef'],
      ['webmail/calendar', 'Calendar', '/api/v1/apps/webmail/entries/calendar/icon.svg?v=0123456789abcdef'],
    ]);
    // The apps by name are the entries, each to its own address.
    s.setQuery('con');
    expect(view().groups[0]?.rows.map((r) => [r.kind, r.href, r.appIcon])).toEqual([
      ['app', '/webmail/contacts/', '/api/v1/apps/webmail/entries/contacts/icon.svg?v=0123456789abcdef'],
    ]);
    // One entry in its scope.
    const scoped = mockApi({ 'GET search/webmail?q=sam&entry=calendar': [{ body: { results: [], total: 0 } }] });
    s.setScope('webmail/calendar');
    s.setQuery('sam');
    await settle();
    expect(scoped.calls.map((c) => c.path)).toEqual(['search/webmail?q=sam&entry=calendar']);
    expect(view().scopeLabel).toBe('Search in: Calendar');
  });

  it('lists the hub’s pages, the administration only for administrators', () => {
    const s = make();
    s.setQuery('users');
    expect(values(s).groups).toEqual([]);
    const admin = values(s, true);
    expect(admin.groups.map((g) => g.title)).toEqual(['Account and administration']);
    expect(admin.groups[0]?.rows[0]).toMatchObject({ kind: 'page', route: '/hub/admin/users', icon: 'ti-users' });
    expect(admin.groups[0]?.rows[0]?.pre + (admin.groups[0]?.rows[0]?.hit ?? '')).toBe('Administration › Users');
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
      ['all', false],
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
    const s = new HubSearch(
      () => apps,
      () => user,
    );
    const { calls } = mockApi({
      'GET search/mail?q=inv': [{ body: { results: [hit('Invoice')], total: 1 } }],
      'GET search/cal?q=inv': [{ body: { results: [], total: 0 } }],
    });
    // Typed before the list arrived: asked once it is there, and not again for the same list.
    s.setQuery('inv');
    await settle();
    expect(calls).toEqual([]);
    apps = APPS;
    s.appsChanged();
    await settle();
    expect(calls.map((c) => c.path)).toEqual(['search/mail?q=inv', 'search/cal?q=inv']);
    s.appsChanged();
    await settle();
    expect(calls).toHaveLength(2);
    expect(s.results.mail).toMatchObject({ state: 'done', total: 1 });
    // A scope whose app is gone falls back to everywhere; one that stays is kept.
    s.setScope('cal');
    apps = [MAIL, CAL];
    s.appsChanged();
    expect(s.scope).toBe('cal');
    mockApi({ 'GET search/mail?q=inv': [{ body: { results: [], total: 0 } }] });
    apps = [MAIL];
    s.appsChanged();
    expect(s.scope).toBe('all');
    await settle();
    expect(Object.keys(s.results)).toEqual(['mail']);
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
