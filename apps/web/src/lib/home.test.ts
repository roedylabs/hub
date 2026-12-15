import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminApp, HomeApp } from '#lib/apps.ts';
import { HomePage, homeValues } from '#lib/home.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';

const MAIL: HomeApp = homeApp();
const NOTES: HomeApp = homeApp({ slug: 'notes', name: 'Notes', description: 'Shared notes', url: '/notes/' });

const admin = (slug: string, state: 'pending' | 'paired', name?: string) =>
  ({ slug, state, name: name ? { en: name, de: name } : null }) as unknown as AdminApp;

const ctx = { appsHref: '/hub/admin/apps', openApps: vi.fn() };

afterEach(() => {
  resetSignedIn();
  myApps.reset();
  ctx.openApps.mockClear();
});

async function started(routes: Parameters<typeof mockApi>[0]) {
  const api = mockApi(routes);
  const p = new HomePage();
  p.start();
  await vi.waitFor(() => expect(p.status).not.toBe('loading'));
  return { p, v: () => homeValues(p, ctx), ...api };
}

describe('home page', () => {
  it('shows the user’s apps as tiles with their offline state', async () => {
    signIn('user');
    const { v, calls } = await started({ 'GET apps': [{ body: { apps: [MAIL, { ...NOTES, status: 'offline' }] } }] });
    expect(v().greeting).toBe('Hello, Alex');
    expect(v().lead).toBe('Your apps at Roedy Hub');
    expect(v().tiles.map((t) => [t.name, t.url, t.offline])).toEqual([
      ['Mail', '/mail/', false],
      ['Notes', '/notes/', true],
    ]);
    expect(v()).toMatchObject({ empty: false, pendingHint: null, emptyAction: null });
    // A user never asks the administration.
    expect(calls.map((c) => c.path)).toEqual(['apps']);
  });

  it('shows an app with entries as one tile per entry in its place, all offline with their app', async () => {
    signIn('user');
    const webmail = homeEntriesApp({ status: 'offline' });
    const { v } = await started({ 'GET apps': [{ body: { apps: [MAIL, webmail, NOTES] } }] });
    expect(v().tiles.map((t) => [t.key, t.name, t.desc, t.url, t.icon, t.offline])).toEqual([
      ['mail', 'Mail', 'Email for the team', '/mail/', MAIL.icon, false],
      ...webmail.entries.map((e) => [`webmail/${e.id}`, e.name, e.description, e.url, e.icon, true]),
      ['notes', 'Notes', 'Shared notes', '/notes/', NOTES.icon, false],
    ]);
    expect(v().tiles.every((t) => t.name !== 'Webmail')).toBe(true);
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

  it('leads an administrator without any app to adding one', async () => {
    signIn('admin');
    const { p, v } = await started({
      'GET apps': [{ body: { apps: [] } }],
      'GET admin/apps': [{ body: { apps: [] } }],
    });
    await vi.waitFor(() => expect(p.total).toBe(0));
    expect(v()).toMatchObject({ empty: true, emptyTitle: 'Add your first app', pendingHint: null });
    v().emptyAction?.onClick();
    expect(ctx.openApps).toHaveBeenCalled();
  });

  it('tells an administrator without access to the apps there are', async () => {
    signIn('admin');
    const { p, v } = await started({
      'GET apps': [{ body: { apps: [] } }],
      'GET admin/apps': [{ body: { apps: [admin('mail', 'paired', 'Mail')] } }],
    });
    await vi.waitFor(() => expect(p.total).toBe(1));
    expect(v().emptyText).toBe('You don’t have access to any app yet. Give yourself access in the administration.');
    expect(v().emptyAction?.label).toBe('Manage apps');
  });

  it('points an administrator to apps waiting for pairing', async () => {
    signIn('admin');
    const { p, v } = await started({
      'GET apps': [{ body: { apps: [MAIL] } }],
      'GET admin/apps': [{ body: { apps: [admin('mail', 'paired', 'Mail'), admin('wiki', 'pending')] } }],
    });
    await vi.waitFor(() => expect(p.pending).toEqual(['wiki']));
    expect(v().pendingHint).toMatchObject({
      text: 'wiki is waiting for pairing.',
      label: 'Open',
      href: '/hub/admin/apps',
    });
    v().pendingHint?.onClick();
    expect(ctx.openApps).toHaveBeenCalled();
    p.pending = ['wiki', 'chat'];
    expect(v().pendingHint?.text).toBe('2 apps are waiting for pairing.');
  });

  it('keeps the tiles when the administration cannot be asked', async () => {
    signIn('admin');
    const { p, v } = await started({
      'GET apps': [{ body: { apps: [MAIL] } }],
      'GET admin/apps': [{ status: 500, body: { error: 'internal' } }],
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(p.total).toBeNull();
    expect(v()).toMatchObject({ pendingHint: null, empty: false });
    expect(v().tiles).toHaveLength(1);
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
    p.start();
    await vi.waitFor(() => expect(offline).toHaveBeenCalled());
    expect(p.status).toBe('loading');
    await p.load();
    expect(p.status).toBe('ready');
    expect(myApps.apps).toEqual([MAIL]);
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
    p.start();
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
