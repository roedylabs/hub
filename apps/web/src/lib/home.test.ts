import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { network } from '@roedy/ui';
import type { AdminApp, HomeApp } from '#lib/apps.ts';
import { HomePage, homeValues, TILES_WAIT_MS } from '#lib/home.svelte.ts';
import { ASIDE_WAIT_MS } from '#lib/load.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';

const MAIL: HomeApp = homeApp();
const NOTES: HomeApp = homeApp({ slug: 'notes', name: 'Notes', description: 'Shared notes', url: '/notes/' });

const admin = (slug: string, state: 'pending' | 'paired', name?: string) =>
  ({ slug, state, name: name ? { en: name, de: name } : null }) as unknown as AdminApp;

const ctx = {
  accountHref: '/hub/account/profile',
  adminHref: '/hub/admin/users',
  appsHref: '/hub/admin/apps',
  openApps: vi.fn(),
};

afterEach(() => {
  resetSignedIn();
  myApps.reset();
  ctx.openApps.mockClear();
});

async function started(routes: Parameters<typeof mockApi>[0]) {
  const api = mockApi(routes);
  const p = new HomePage();
  void p.load();
  await vi.waitFor(() => expect(p.status).not.toBe('loading'));
  const v = () => homeValues(p, ctx);
  /** The tiles after the hub's entries. */
  const apps = () => v().tiles.filter((t) => !('app' in t.icon));
  return { p, v, apps, ...api };
}

describe('home page', () => {
  it('shows Account, then the user’s apps as tiles with their offline state', async () => {
    signIn('user');
    const { v, calls } = await started({ 'GET apps': [{ body: { apps: [MAIL, { ...NOTES, status: 'offline' }] } }] });
    expect(v().greeting).toBe('Hello, Alex');
    expect(v().lead).toBe('Your apps at Roedy Hub');
    expect(v().tiles.map((t) => [t.name, t.url, t.offline])).toEqual([
      ['Account', '/hub/account/profile', false],
      ['Mail', '/mail/', false],
      ['Notes', '/notes/', true],
    ]);
    expect(v()).toMatchObject({ empty: false, pendingHint: null, emptyAction: null });
    // A user never asks the administration.
    expect(calls.map((c) => c.path)).toEqual(['apps']);
  });

  it('shows Account and Admin to administrators before anything loaded, and whatever becomes of it', async () => {
    signIn('admin');
    const reply = Promise.withResolvers<{ status: number; body: unknown }>();
    mockApi({
      'GET apps': [() => reply.promise, { body: { apps: [MAIL] } }],
      'GET admin/apps': [{ body: { apps: [] } }, { body: { apps: [] } }],
    });
    const p = new HomePage();
    const tiles = () => homeValues(p, ctx).tiles.map((t) => [t.key, t.name, t.desc, t.url, t.icon]);
    const entries = [
      ['hub:account', 'Account', 'Profile, security, and settings', '/hub/account/profile', { app: 'account' }],
      ['hub:admin', 'Admin', 'Users, apps, and system', '/hub/admin/users', { app: 'admin' }],
    ];
    expect(tiles()).toEqual(entries);
    void p.load();
    expect(p.status).toBe('loading');
    expect(tiles()).toEqual(entries);
    reply.resolve({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(p.status).toBe('failed'));
    expect(tiles()).toEqual(entries);
    await p.retry();
    expect(tiles()).toEqual([...entries, ['mail', 'Mail', 'Email for the team', '/mail/', { src: MAIL.icon }]]);
  });

  it('greets an account without a name without one, and speaks German', () => {
    const me = signIn('admin');
    const v = homeValues(new HomePage(), ctx);
    expect(v.greeting).toBe('Hello, Alex');
    session.user = { ...me, name: '' };
    expect(homeValues(new HomePage(), ctx).greeting).toBe('Hello');
    prefs.set({ lang: 'de' });
    const german = homeValues(new HomePage(), ctx);
    const de = { locale: 'de' } as const;
    expect([german.greeting, german.lead]).toEqual([m.home_hello_anon({}, de), m.home_lead({ app: 'Roedy Hub' }, de)]);
    // The entries' names stay, what they are is translated.
    expect(german.tiles.map((t) => [t.name, t.desc])).toEqual([
      ['Account', m.search_account_desc({}, de)],
      ['Admin', m.search_admin_desc({}, de)],
    ]);
  });

  it('shows an app with entries as one tile per entry in its place, all offline with their app', async () => {
    signIn('user');
    const webmail = homeEntriesApp({ status: 'offline' });
    const { apps } = await started({ 'GET apps': [{ body: { apps: [MAIL, webmail, NOTES] } }] });
    expect(apps().map((t) => [t.key, t.name, t.desc, t.url, t.icon, t.offline])).toEqual([
      ['mail', 'Mail', 'Email for the team', '/mail/', { src: MAIL.icon }, false],
      ...webmail.entries.map((e) => [`webmail/${e.id}`, e.name, e.description, e.url, { src: e.icon }, true]),
      ['notes', 'Notes', 'Shared notes', '/notes/', { src: NOTES.icon }, false],
    ]);
    expect(apps().every((t) => t.name !== 'Webmail')).toBe(true);
  });

  it('tells a user without apps to ask for access', async () => {
    signIn('user');
    const { v } = await started({ 'GET apps': [{ body: { apps: [] } }] });
    expect(v()).toMatchObject({
      empty: true,
      emptyTitle: 'No apps yet',
      emptyText: 'You don’t have access to any app yet. Ask your administrator for access.',
      emptyAction: null,
    });
  });

  it('leads an administrator without any paired app to adding one', async () => {
    signIn('admin');
    const { v } = await started({
      'GET apps': [{ body: { apps: [] } }],
      'GET admin/apps': [{ body: { apps: [] } }],
    });
    expect(v()).toMatchObject({
      empty: true,
      emptyTitle: 'Add your first app',
      emptyText: 'No app is connected to the hub yet. Add one in the administration and pair it.',
      pendingHint: null,
    });
    v().emptyAction?.onClick();
    expect(ctx.openApps).toHaveBeenCalled();
  });

  it('does not count an app that waits for pairing: the hint names it, the card still asks for a first app', async () => {
    signIn('admin');
    const { v } = await started({
      'GET apps': [{ body: { apps: [] } }],
      'GET admin/apps': [{ body: { apps: [admin('wiki', 'pending')] } }],
    });
    expect(v()).toMatchObject({ empty: true, emptyTitle: 'Add your first app' });
    expect(v().pendingHint?.text).toBe('wiki is waiting for pairing.');
  });

  it('tells an administrator without access to the apps there are', async () => {
    signIn('admin');
    const { v } = await started({
      'GET apps': [{ body: { apps: [] } }],
      'GET admin/apps': [{ body: { apps: [admin('mail', 'paired', 'Mail'), admin('wiki', 'pending')] } }],
    });
    expect(v().emptyTitle).toBe('No apps yet');
    expect(v().emptyText).toBe('You don’t have access to any app yet. Give yourself access in the administration.');
    expect(v().emptyAction?.label).toBe('Manage apps');
  });

  it('shows an administrator without apps the empty state once it is known why there are none', async () => {
    signIn('admin');
    const reply = Promise.withResolvers<{ body: unknown }>();
    mockApi({ 'GET apps': [{ body: { apps: [] } }], 'GET admin/apps': [() => reply.promise] });
    const p = new HomePage();
    void p.load();
    await new Promise((r) => setTimeout(r, 0));
    expect(p.status).toBe('loading');
    expect(homeValues(p, ctx).empty).toBe(false);
    reply.resolve({ body: { apps: [] } });
    await vi.waitFor(() => expect(p.status).toBe('ready'));
    expect(homeValues(p, ctx)).toMatchObject({ empty: true, emptyTitle: 'Add your first app' });
  });

  it('waits only so long for the reason: the empty state comes without it, a late answer adds it', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    signIn('admin');
    const reply = Promise.withResolvers<{ body: unknown }>();
    mockApi({ 'GET apps': [{ body: { apps: [] } }], 'GET admin/apps': [() => reply.promise] });
    const p = new HomePage();
    void p.load();
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS - 1);
    expect(p.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(1);
    expect(p.status).toBe('ready');
    expect(homeValues(p, ctx)).toMatchObject({ empty: true, emptyTitle: 'No apps yet', pendingHint: null });
    // The hub did answer: waiting too long for the reason is no lost connection.
    expect(network.offline).toBe(false);
    reply.resolve({ body: { apps: [admin('wiki', 'pending')] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(homeValues(p, ctx)).toMatchObject({ empty: true, emptyTitle: 'Add your first app' });
    expect(homeValues(p, ctx).pendingHint?.text).toBe('wiki is waiting for pairing.');
  });

  it('counts that wait from the apps on: a slow connection loses neither the reason nor the hint', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    signIn('admin');
    const slow = () => Promise.withResolvers<{ body: unknown }>();
    const [mine, all, mineAgain, allAgain] = [slow(), slow(), slow(), slow()];
    mockApi({
      'GET apps': [() => mine.promise, () => mineAgain.promise],
      'GET admin/apps': [() => all.promise, () => allAgain.promise],
    });
    const p = new HomePage();
    void p.load();
    // The apps first, the administration just in time after them.
    await vi.advanceTimersByTimeAsync(2 * ASIDE_WAIT_MS);
    mine.resolve({ body: { apps: [] } });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS - 1);
    expect(p.status).toBe('loading');
    all.resolve({ body: { apps: [admin('wiki', 'pending')] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(p.status).toBe('ready');
    expect(homeValues(p, ctx)).toMatchObject({ empty: true, emptyTitle: 'Add your first app' });
    // The administration first, the apps after it.
    p.refresh();
    await vi.advanceTimersByTimeAsync(2 * ASIDE_WAIT_MS);
    allAgain.resolve({ body: { apps: [admin('mail', 'paired', 'Mail'), admin('chat', 'pending')] } });
    await vi.advanceTimersByTimeAsync(0);
    mineAgain.resolve({ body: { apps: [MAIL] } });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    expect(p.apps).toEqual([MAIL]);
    expect(homeValues(p, ctx).pendingHint?.text).toBe('chat is waiting for pairing.');
  });

  it('asks for both at once and shows the tiles with the hint above them: they wait a moment for it', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    signIn('admin');
    const reply = Promise.withResolvers<{ body: unknown }>();
    const { calls } = mockApi({ 'GET apps': [{ body: { apps: [MAIL] } }], 'GET admin/apps': [() => reply.promise] });
    const p = new HomePage();
    void p.load();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.map((c) => c.path).sort()).toEqual(['admin/apps', 'apps']);
    await vi.advanceTimersByTimeAsync(TILES_WAIT_MS - 1);
    expect(p.status).toBe('loading');
    reply.resolve({ body: { apps: [admin('wiki', 'pending')] } });
    await vi.advanceTimersByTimeAsync(0);
    expect([p.status, p.apps]).toEqual(['ready', [MAIL]]);
    expect(homeValues(p, ctx).pendingHint?.text).toBe('wiki is waiting for pairing.');
  });

  it('keeps the tiles waiting no longer than that, a late answer adds the hint', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    signIn('admin');
    const reply = Promise.withResolvers<{ body: unknown }>();
    mockApi({ 'GET apps': [{ body: { apps: [MAIL] } }], 'GET admin/apps': [() => reply.promise] });
    const p = new HomePage();
    void p.load();
    await vi.advanceTimersByTimeAsync(TILES_WAIT_MS);
    expect([p.status, p.apps]).toEqual(['ready', [MAIL]]);
    expect(homeValues(p, ctx).pendingHint).toBeNull();
    // However late: what the page no longer waits for still counts.
    await vi.advanceTimersByTimeAsync(2 * ASIDE_WAIT_MS);
    reply.resolve({ body: { apps: [admin('wiki', 'pending')] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(homeValues(p, ctx).pendingHint?.text).toBe('wiki is waiting for pairing.');
  });

  it('shows an administrator the empty state without a reason when the administration cannot be asked', async () => {
    signIn('admin');
    const { p, v } = await started({
      'GET apps': [{ body: { apps: [] } }],
      'GET admin/apps': [{ status: 500, body: { error: 'internal' } }],
    });
    expect(p.paired).toBeNull();
    expect(v()).toMatchObject({ empty: true, emptyTitle: 'No apps yet', pendingHint: null });
  });

  it('points an administrator to apps waiting for pairing', async () => {
    signIn('admin');
    const paired = admin('mail', 'paired', 'Mail');
    const { p, v } = await started({
      'GET apps': [{ body: { apps: [MAIL] } }, { body: { apps: [MAIL] } }],
      'GET admin/apps': [
        { body: { apps: [paired, admin('wiki', 'pending')] } },
        { body: { apps: [paired, admin('wiki', 'pending'), admin('chat', 'pending')] } },
      ],
    });
    expect([p.pending, p.paired]).toEqual([['wiki'], 1]);
    expect(v().pendingHint).toMatchObject({
      text: 'wiki is waiting for pairing.',
      label: 'Open',
      href: '/hub/admin/apps',
    });
    v().pendingHint?.onClick();
    expect(ctx.openApps).toHaveBeenCalled();
    await p.load();
    expect(v().pendingHint?.text).toBe('2 apps are waiting for pairing.');
  });

  it('keeps the tiles when the administration cannot be asked', async () => {
    signIn('admin');
    const { p, v, apps } = await started({
      'GET apps': [{ body: { apps: [MAIL] } }],
      'GET admin/apps': [{ status: 500, body: { error: 'internal' } }],
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(p.paired).toBeNull();
    expect(v()).toMatchObject({ pendingHint: null, empty: false });
    expect(apps()).toHaveLength(1);
  });

  it('drops what an earlier answer of the administration said when the tiles are new and it does not answer', async () => {
    signIn('admin');
    const { p, v, apps } = await started({
      'GET apps': [{ body: { apps: [] } }, { body: { apps: [NOTES] } }],
      'GET admin/apps': [{ body: { apps: [admin('notes', 'pending')] } }, { status: 500, body: { error: 'internal' } }],
    });
    expect(v().pendingHint?.text).toBe('notes is waiting for pairing.');
    p.refresh();
    await vi.waitFor(() => expect(apps().map((t) => t.name)).toEqual(['Notes']));
    // Paired meanwhile: the old hint would contradict the tile.
    await vi.waitFor(() => expect(v().pendingHint).toBeNull());
    expect(p.paired).toBeNull();
  });

  it('drops it too when the administration takes too long, until the answer comes', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    signIn('admin');
    const reply = Promise.withResolvers<{ body: unknown }>();
    const { p, v, apps } = await started({
      'GET apps': [{ body: { apps: [] } }, { body: { apps: [NOTES] } }],
      'GET admin/apps': [{ body: { apps: [admin('notes', 'pending')] } }, () => reply.promise],
    });
    p.refresh();
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS - 1);
    expect(apps().map((t) => t.name)).toEqual(['Notes']);
    expect(v().pendingHint?.text).toBe('notes is waiting for pairing.');
    await vi.advanceTimersByTimeAsync(1);
    expect(v().pendingHint).toBeNull();
    reply.resolve({ body: { apps: [admin('notes', 'paired', 'Notes'), admin('wiki', 'pending')] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(v().pendingHint?.text).toBe('wiki is waiting for pairing.');
  });

  it('stays as it was when nothing loads again later', async () => {
    signIn('admin');
    const broken = { status: 500, body: { error: 'internal' } };
    const { p, v, apps, calls } = await started({
      'GET apps': [{ body: { apps: [MAIL] } }, broken],
      'GET admin/apps': [{ body: { apps: [admin('mail', 'paired', 'Mail'), admin('wiki', 'pending')] } }, broken],
    });
    await vi.waitFor(() => expect(v().pendingHint).not.toBeNull());
    p.refresh();
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    await new Promise((r) => setTimeout(r, 0));
    expect(apps().map((t) => t.name)).toEqual(['Mail']);
    expect(v().pendingHint?.text).toBe('wiki is waiting for pairing.');
    expect(p.paired).toBe(1);
  });

  it('shows a failed first load with "Try again", a later failure keeps the tiles', async () => {
    signIn('user');
    const { p } = await started({
      'GET apps': [
        { status: 500, body: { error: 'internal' } },
        { body: { apps: [MAIL] } },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    expect(p.status).toBe('failed');
    expect(p.failure).toBe('That didn’t work. Please try again.');
    await p.retry();
    expect(p.status).toBe('ready');
    p.refresh();
    await new Promise((r) => setTimeout(r, 0));
    expect(p.status).toBe('ready');
    expect(p.apps).toEqual([MAIL]);
  });

  it('says when to try again after too many requests', async () => {
    signIn('user');
    const { p } = await started({ 'GET apps': [{ status: 429, body: { error: 'rate_limited', retry_after: 60 } }] });
    expect(p.status).toBe('failed');
    expect(p.failure).toBe('Too many requests. Try again in 1 minute.');
  });

  it('asks the administration again with "Try again"', async () => {
    signIn('admin');
    const broken = { status: 500, body: { error: 'internal' } };
    const { p, v } = await started({
      'GET apps': [broken, { body: { apps: [] } }],
      'GET admin/apps': [broken, { body: { apps: [admin('wiki', 'pending')] } }],
    });
    await p.retry();
    expect(v()).toMatchObject({ empty: true, emptyTitle: 'Add your first app' });
    expect(v().pendingHint?.text).toBe('wiki is waiting for pairing.');
  });

  it('keeps the card while "Try again" runs', async () => {
    signIn('user');
    let release: (v: { status: number; body: unknown }) => void = () => {};
    const { p } = await started({
      'GET apps': [
        { status: 500, body: { error: 'internal' } },
        () => new Promise((r) => (release = r)),
        { status: 503, body: { error: 'unavailable' } },
      ],
    });
    const running = p.retry();
    expect(p.retrying).toBe(true);
    expect(p.status).toBe('failed');
    // A second press does nothing while the first runs.
    void p.retry();
    release({ status: 500, body: { error: 'internal' } });
    await running;
    expect(p.retrying).toBe(false);
    expect(p.status).toBe('failed');
  });

  it('calls "offline" without an answer instead of failing, and hands the apps to the header', async () => {
    signIn('user');
    mockApi({ 'GET apps': [() => Promise.reject(new TypeError('offline')), { body: { apps: [MAIL] } }] });
    const offline = vi.fn();
    const p = new HomePage({ offline });
    void p.load();
    await vi.waitFor(() => expect(offline).toHaveBeenCalled());
    expect(p.status).toBe('loading');
    await p.load();
    expect(p.status).toBe('ready');
    expect(myApps.apps).toEqual([MAIL]);
  });

  it('fails like any other load when only this request gets no answer and the hub is there', async () => {
    signIn('user');
    const lost = () => Promise.reject(new TypeError('Failed to fetch'));
    const { calls } = mockApi({
      'GET apps': [lost, lost, { body: { apps: [MAIL] } }, lost, lost],
      [ASKED]: [{ body: {} }, { body: {} }],
    });
    const offline = vi.fn();
    const p = new HomePage({ offline });
    await p.load();
    expect([p.status, p.failure]).toEqual(['failed', 'That didn’t work. Please try again.']);
    await p.retry();
    expect(p.status).toBe('ready');
    // Later on the tiles stay.
    await p.load();
    expect([p.status, p.apps]).toEqual(['ready', [MAIL]]);
    expect(offline).not.toHaveBeenCalled();
    expect(calls).toHaveLength(5);
  });

  it('shows the pairing hint only with the tiles or the empty state', async () => {
    signIn('admin');
    const { p, v } = await started({
      'GET apps': [{ status: 500, body: { error: 'internal' } }],
      'GET admin/apps': [{ body: { apps: [admin('wiki', 'pending')] } }],
    });
    await vi.waitFor(() => expect(p.pending).toEqual(['wiki']));
    expect(v().pendingHint).toBeNull();
  });

  it('writes only the latest load and nothing after leaving', async () => {
    signIn('user');
    let release: (v: { body: unknown }) => void = () => {};
    mockApi({
      'GET apps': [() => new Promise((r) => (release = r)), { body: { apps: [NOTES] } }],
    });
    const p = new HomePage();
    void p.load();
    const first = release;
    await p.load();
    first({ body: { apps: [MAIL] } });
    await new Promise((r) => setTimeout(r, 0));
    expect(p.apps).toEqual([NOTES]);
    p.dispose();
    p.refresh();
    expect(p.apps).toEqual([NOTES]);
  });
});
