import { cleanup, fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet, mount, tick, unmount, type Snippet } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { inbox } from '#lib/state/inbox.svelte.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { forgetAccount, loadSession } from '#lib/state/account.ts';
import { hubSearch } from '#lib/state/search.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { api, applyAccent, network, originOf, ui } from '@roedy/ui';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { page } from '#lib/test/page.svelte.ts';
import { sessionOf } from '#lib/test/session.ts';
import { setNarrow, setPhone } from '#lib/test/signed-in.ts';
import { subscribe } from '../frame/live.ts';
import ErrorPage from './+error.svelte';
import Layout from './+layout.svelte';

const nav = vi.hoisted(() => ({
  goto: vi.fn(() => Promise.resolve()),
  replace: vi.fn(),
  after: [] as ((navigation: unknown) => void)[],
}));
vi.mock('$app/navigation', () => ({
  goto: nav.goto,
  afterNavigate: (callback: (navigation: unknown) => void) => nav.after.push(callback),
}));
vi.mock('$app/state', () => ({ page }));

/** `public/config` as the server sends it. */
const CONFIG: PublicConfig = { setup_required: false };
const SESSION = sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example' });

const content = createRawSnippet(() => ({ render: () => '<p>Page content</p>' }));

/** The colours of the hub's areas on `<html>`: Start's alone brings shares for two of the tones derived from it. */
const HUB = { '--acc': '#f5a06e', '--accink': '#3a1b06' };
const START = { '--acc': '#f2c46b', '--accink': '#3d2a00', '--deep-light': '48%', '--toastacc-dark': '43%' };
const ACCOUNT = { '--acc': '#da98d9', '--accink': '#3d103e' };
const ADMIN = { '--acc': '#b0a2f2', '--accink': '#21134d' };
/** The custom properties in the `style` of `<html>`. */
const accentOn = () => {
  const { style } = document.documentElement;
  const names = [...style].filter((name) => name.startsWith('--'));
  return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
};

afterEach(() => {
  setPhone(false);
  vi.unstubAllGlobals();
  nav.goto.mockClear();
  nav.replace.mockClear();
  nav.after.length = 0;
  vi.restoreAllMocks();
  session.config = null;
  session.user = null;
  session.current = null;
  session.status = 'idle';
  session.failure = null;
  localStorage.clear();
  prefs.reset();
  inbox.reset();
  ui.reset();
  // What a test's requests showed about the connection does not carry over to the next.
  network.forget();
  page.url = new URL('http://localhost/');
  page.status = 200;
  page.error = null;
  document.head.querySelector('meta[name="roedy-error"]')?.remove();
});

/** The layout at `path` with the public configuration and, if given, a session, around `children`. */
function renderAt(
  path: string,
  signedIn: boolean | 'admin',
  config: Partial<PublicConfig> = {},
  extra: Parameters<typeof mockApi>[0] = {},
  children: Snippet = content,
) {
  page.url = new URL(`http://localhost${path}`);
  const signed =
    signedIn === 'admin'
      ? sessionOf({ id: '01A', email: 'ada@example.com', name: 'Ada Example', role: 'admin' })
      : SESSION;
  const api = mockApi({
    'GET public/config': [{ body: { ...CONFIG, ...config } }],
    'GET session': [signedIn ? { body: signed } : { status: 401, body: { error: 'unauthorized' } }],
    'GET notices': [{ body: { maintenance: null, banner: null } }],
    'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'dark', accent: 'sage' } } }],
    ...extra,
  });
  vi.stubGlobal('location', { ...window.location, origin: 'http://localhost', replace: nav.replace });
  return { view: render(Layout, { children }), ...api };
}

/** A banner of Administration › Banner as `GET notices` sends it. */
const NOTICE_BANNER = {
  revision: 1,
  title: { en: 'New: Calendar', de: 'New: Calendar' },
  text: null,
  link: null,
  link_label: null,
  tone: 'soft',
  icon: 'ti-calendar-event',
  closable: false,
  ends_at: null,
};

/** The notices a notice bar shows, by their rows. */
const noticesIn = (bar: Element) =>
  [...(bar.shadowRoot?.querySelectorAll<HTMLElement>('[part="notice"]') ?? [])].map((row) => row.dataset.notice);

/** The layout over the router's error page (404 at `/nowhere`), with these answers. */
function routerErrorAt(routes: Parameters<typeof mockApi>[0]) {
  page.url = new URL('http://localhost/nowhere');
  page.status = 404;
  page.error = { message: 'Not Found' };
  const api = mockApi(routes);
  vi.stubGlobal('location', { ...window.location, origin: 'http://localhost', replace: nav.replace });
  const error = createRawSnippet(() => ({ render: () => '<p>Router error</p>' }));
  return { view: render(Layout, { children: error }), ...api };
}

describe('root layout', () => {
  it.each(['/hub/start', '/login'])('sends %s to the setup while no administrator exists', async (path) => {
    const { view, calls } = renderAt(path, false, { setup_required: true });
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/setup', { replace: true }));
    expect(view.queryByText('Page content')).toBeNull();
    // Without an administrator nobody can be signed in.
    expect(calls.map((c) => c.path)).toEqual(['public/config']);
  });

  it('treats a session whose recovery codes are unconfirmed as signed out, without browser storage', async () => {
    const { calls } = renderAt(
      '/hub/start',
      false,
      {},
      { 'GET session': [{ status: 401, body: { error: 'codes_unconfirmed' } }] },
    );
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true }));
    expect(session.authed).toBe(false);
    // The server ends that session itself; signing out here would end another tab's required setup.
    expect(calls.some((c) => c.path === 'auth/logout')).toBe(false);
  });

  it('sends guests from the home page to the sign-in, without `next`', async () => {
    renderAt('/hub/start', false);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true }));
  });

  it.each([
    ['/hub/start/notifications', '/login?next=%2Fhub%2Fstart%2Fnotifications'],
    ['/hub/account/security?tab=2#apps', '/login?next=%2Fhub%2Faccount%2Fsecurity%3Ftab%3D2%23apps'],
    ['/hub/admin/apps/mail?tab=2#log', '/login?next=%2Fhub%2Fadmin%2Fapps%2Fmail%3Ftab%3D2%23log'],
  ])('sends guests from %s to the sign-in with the whole address as `next`', async (path, to) => {
    renderAt(path, false);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith(to, { replace: true }));
  });

  it.each(['/login', '/login/forgot', '/invite/tok', '/confirm-email?token=tok'])(
    'shows the guest page %s without sign-in',
    async (path) => {
      const { view } = renderAt(path, false);
      expect(await view.findByText('Page content')).toBeInTheDocument();
      expect(nav.goto).not.toHaveBeenCalled();
    },
  );

  // `/` and `/hub` lead on to the home page (`routes/+page.ts`, `routes/hub/+page.ts`).
  it.each(['/', '/hub', '/hub/start', '/hub/start/notifications', '/hub/account', '/hub/admin/users'])(
    'leads the signed-in sign-in on to the hub page %s in `next`',
    async (path) => {
      renderAt(`/login?next=${encodeURIComponent(path)}`, 'admin');
      await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith(path, { replace: true }));
      expect(nav.replace).not.toHaveBeenCalled();
    },
  );

  it('leads the signed-in sign-in home without `next`', async () => {
    renderAt('/login', true);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/start', { replace: true }));
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('leads the signed-in sign-in on to an app with a full page load', async () => {
    renderAt('/login?next=%2Fmail%2Fmailbox%2Finbox', true);
    await vi.waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/mail/mailbox/inbox'));
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it.each([
    'https://evil.example/',
    '//evil.example/',
    '/\\evil.example',
    '\\\\evil.example',
    'javascript:alert(1)',
    '/%0A/evil.example',
    '/a/..//evil.example',
  ])('never follows `next=%s` to another site', async (next) => {
    renderAt(`/login?next=${encodeURIComponent(next)}`, true);
    await vi.waitFor(() => expect(nav.goto.mock.calls.length + nav.replace.mock.calls.length).toBe(1));
    const [to] = (nav.goto.mock.calls[0] ?? nav.replace.mock.calls[0]) as unknown as [string];
    expect(to.startsWith('/') && !to.startsWith('//') && !to.includes('\\')).toBe(true);
    expect(new URL(to, 'http://localhost').origin).toBe('http://localhost');
  });

  it('keeps the sign-in for a fresh sign-in (`reauth=1`) of a signed-in account', async () => {
    const { view } = renderAt('/login?reauth=1&next=%2Fmail%2F', true);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(nav.goto).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('sends the signed-in account from the setup home', async () => {
    renderAt('/setup', true);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/start', { replace: true }));
  });

  it('loads the settings of a signed-in account and applies theme and language', async () => {
    const { view, calls } = renderAt('/hub/start', true);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await vi.waitFor(() => expect(document.documentElement.dataset.mode).toBe('dark'));
    // The stored accent of the account (`sage`) is not read: the home page is Start's honey.
    expect(accentOn()).toEqual(START);
    expect(document.documentElement.lang).toBe('en');
    // The notice bar and the bell ask for themselves.
    expect(calls.map((c) => c.path).filter((path) => path !== 'notices' && !path.startsWith('notifications'))).toEqual([
      'public/config',
      'session',
      'settings',
    ]);
    expect(document.title).toBe('Dashboard · Start · Roedy Hub');
    // The apps read the shared settings before their first request.
    const shared = JSON.parse(localStorage.getItem('roedy.hub.prefs') ?? '{}') as Record<string, unknown>;
    expect(shared).toMatchObject({ theme: 'dark', language: 'en', font_size: 'medium', date_format: 'iso' });
    // No accent among them: every app has its own colour.
    expect(Object.keys(shared)).not.toContain('accent');
    // Font size, density and animations on `<html>`.
    expect(document.documentElement.dataset).toMatchObject({ fontSize: 'medium', density: 'normal' });
  });

  it('shows the first page with the font size the session names, not the stored one until the settings are there', async () => {
    localStorage.setItem('roedy.hub.prefs', JSON.stringify({ font_size: 'small' }));
    prefs.reset();
    const size = () => document.documentElement.dataset.fontSize;
    let shown: string | undefined;
    const first = createRawSnippet(() => ({
      render: () => '<p>Page content</p>',
      setup: () => void (shown = size()),
    }));
    let answer = () => {};
    // The settings have the last word: changed on another device meanwhile.
    const settings = new Promise<{ body: unknown }>((resolve) => {
      answer = () => resolve({ body: { version: 2, settings: { lang: 'en', font_size: 'medium' } } });
    });
    const { view } = renderAt(
      '/hub/start',
      true,
      {},
      {
        'GET session': [{ body: { ...SESSION, prefs: { ...SESSION.prefs, font_size: 'large' } } }],
        'GET settings': [() => settings],
      },
      first,
    );
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect([shown, size(), prefs.remote]).toEqual(['large', 'large', false]);
    answer();
    await vi.waitFor(() => expect(prefs.remote).toBe(true));
    await vi.waitFor(() => expect(size()).toBe('medium'));
  });

  it.each([
    ['/login', false],
    ['/hub/start', true],
    ['/hub/account/profile', true],
  ] as const)('puts the notice bar on top of %s', async (path, signedIn) => {
    const { view } = renderAt(path, signedIn);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(view.container.querySelector('roedy-notice-bar')).not.toBeNull();
  });

  it('keeps the notice bar in the language of the page, also once that changes', async () => {
    const { view } = renderAt(
      '/hub/start',
      true,
      {},
      { 'GET notices': [{ body: { maintenance: null, banner: NOTICE_BANNER } }] },
    );
    expect(await view.findByText('Page content')).toBeInTheDocument();
    const bar = view.container.querySelector('roedy-notice-bar')!;
    await vi.waitFor(() => expect(noticesIn(bar)).toEqual(['banner']));
    const region = () => bar.shadowRoot!.querySelector('section')!;
    expect(region()).toHaveAttribute('lang', 'en');
    prefs.values.lang = 'de';
    await vi.waitFor(() => expect(region()).toHaveAttribute('lang', 'de'));
    expect(document.documentElement.lang).toBe('de');
  });

  it.each(['/hub/start', '/hub/account/log'])(
    'opens %s anew for someone else who has signed in, once the hub refuses what it asks for the one before',
    async (path) => {
      /** What the page asks for when it opens, once each time. */
      const LIST = 'GET auth/log';
      const opened = createRawSnippet(() => ({
        render: () => '<p>Page content</p>',
        setup: () => void api('GET', 'auth/log').catch(() => {}),
      }));
      const next = sessionOf({ id: '01K', email: 'jordan@example.com', name: 'Jordan Example' });
      const { view, calls } = renderAt(
        path,
        true,
        {},
        {
          'GET session': [{ body: SESSION }, { body: next }, { body: next }],
          'GET settings': Array.from({ length: 2 }, () => ({ body: { version: 1, settings: { lang: 'en' } } })),
          [LIST]: [{ body: {} }, { status: 409, body: { error: 'account_mismatch' } }, { body: {} }],
        },
        opened,
      );
      const asked = () => calls.filter((c) => `${c.method} ${c.path}` === LIST).map((c) => c.account);
      const page = await view.findByText('Page content');
      expect(asked()).toEqual([SESSION.user.id]);
      await expect(api('GET', 'auth/log')).rejects.toThrow();
      await vi.waitFor(() => expect(session.user?.id).toBe(next.user.id));
      await vi.waitFor(() => expect(asked()).toEqual([SESSION.user.id, SESSION.user.id, next.user.id]));
      expect(page).not.toBeInTheDocument();
      expect(view.getByText('Page content')).toBeInTheDocument();
      expect(nav.goto).not.toHaveBeenCalled();

      // The same account, read again, keeps its page as it is.
      const theirs = view.getByText('Page content');
      session.user = { ...session.user!, name: 'Jordan Rivera' };
      await tick();
      expect(theirs).toBeInTheDocument();
      expect(asked()).toHaveLength(3);
    },
  );

  it.each([
    ['/hub/start', '<h1>Page heading</h1>'],
    ['/hub/account/log', '<h1 id="st-h1" tabindex="-1">Page heading</h1>'],
  ])(
    'gives the focus of a control that goes with %s to the heading then, and leaves it on others',
    async (path, h1) => {
      const opened = createRawSnippet(() => ({ render: () => `<div>${h1}<button type="button">In it</button></div>` }));
      const next = sessionOf({ id: '01K', email: 'jordan@example.com', name: 'Jordan Example' });
      // Each account is read twice: to find out, and with its settings.
      const { view } = renderAt(
        path,
        true,
        {},
        {
          'GET session': [SESSION, next, next, SESSION, SESSION].map((body) => ({ body })),
          'GET settings': Array.from({ length: 3 }, () => ({ body: { version: 1, settings: { lang: 'en' } } })),
        },
        opened,
      );
      const inside = await view.findByRole('button', { name: 'In it' });
      inside.focus();
      await session.refreshUser();
      await vi.waitFor(() => expect(inside).not.toBeInTheDocument());
      await vi.waitFor(() => expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toHaveFocus());

      const outside = view.getByRole('button', { name: 'Jordan Example' });
      outside.focus();
      await session.refreshUser();
      await vi.waitFor(() => expect(outside).toHaveAccessibleName(SESSION.user.name));
      await tick();
      expect(outside).toHaveFocus();
    },
  );

  it('shows a signed-in account without administrator rights only the maintenance page', async () => {
    const maintenance = {
      message: { en: 'Moving to a new server.', de: 'Umzug auf einen neuen Server.' },
      until: null,
      manage: null,
    };
    const { view, calls } = renderAt(
      '/hub/account/profile',
      true,
      { maintenance },
      { 'GET notices': [{ body: { maintenance, banner: NOTICE_BANNER } }] },
    );
    expect(await view.findByRole('heading', { name: 'Down for maintenance' })).toBeInTheDocument();
    expect(view.getByText('Moving to a new server.')).toBeInTheDocument();
    // The hub's brand beside the kicker, no links under the card; "Sign out" beside "Try again".
    const card = view.getByRole('main');
    expect(within(card).getByText('Roedy Hub')).toHaveClass('name');
    expect(card.querySelector('.brand .logo .app-icon')).toHaveAttribute('data-app', 'hub');
    expect(within(card).getByText('Maintenance')).toHaveClass('kicker');
    expect(within(card).queryAllByRole('link')).toEqual([]);
    expect(view.queryByRole('contentinfo')).toBeNull();
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(view.queryByRole('link', { name: 'Go to overview' })).toBeNull();
    expect(view.queryByText('Page content')).toBeNull();
    // The notice bar above the card, as on every page, with the banner: maintenance mode is the card's.
    const bar = view.container.querySelector('roedy-notice-bar')!;
    expect(bar.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar).toHaveAttribute('omit', 'maintenance');
    await vi.waitFor(() => expect(noticesIn(bar)).toEqual(['banner']));
    // So what the bar shows says nothing about maintenance mode: the configuration is not loaded again.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.filter((c) => c.path === 'public/config')).toHaveLength(1);
  });

  it('loads the configuration again when the bar shows maintenance mode and it does not, until that works', async () => {
    const { view, calls } = renderAt('/hub/start', true);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    const configs = () => calls.filter((c) => c.path === 'public/config').length;
    const before = configs();
    const bar = view.container.querySelector('roedy-notice-bar')!;
    const change = (maintenance: boolean) =>
      bar.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { maintenance, banner: false } }));
    // The same as the configuration: nothing to load.
    change(false);
    // A `change` of anything else is not the bar's.
    view.container.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { maintenance: true } }));
    expect(configs()).toBe(before);

    // Maintenance mode began: the configuration again, and again after a failure.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const maintenance = { message: null, until: null, manage: null };
    mockApi({
      // Failed, then an answer from before the mode switched again, then the one that agrees.
      'GET public/config': [
        { status: 503, body: { error: 'busy' } },
        { body: { ...CONFIG, maintenance: null } },
        { body: { ...CONFIG, maintenance } },
      ],
      'GET notices': [{ body: { maintenance, banner: null } }],
    }).calls.forEach(() => {});
    change(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.queryByText('Page content')).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(view.queryByText('Page content')).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await view.findByRole('heading', { name: 'Down for maintenance' })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('compares only what the bar there now showed', async () => {
    // An administrator, who keeps working in maintenance mode.
    const { view, calls } = renderAt(
      '/hub/start',
      'admin',
      {},
      {
        'GET public/config': [{ body: CONFIG }, { status: 503, body: { error: 'busy' } }, { body: CONFIG }],
        'GET notices': [{ body: { maintenance: null, banner: null } }, { body: { maintenance: null, banner: null } }],
      },
    );
    expect(await view.findByText('Page content')).toBeInTheDocument();
    const configs = () => calls.filter((c) => c.path === 'public/config').length;
    const home = view.container.querySelector('roedy-notice-bar')!;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // The home page's bar shows maintenance mode and loading the configuration fails: again in 30 s …
    home.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { maintenance: true, banner: false } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(configs()).toBe(2);
    // … but not once a page outside the frame shows its own bar, which has shown nothing of the kind.
    page.url = new URL('http://localhost/confirm-email?token=tok');
    await vi.advanceTimersByTimeAsync(0);
    expect(home.isConnected).toBe(false);
    expect(view.container.querySelector('roedy-notice-bar')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(configs()).toBe(2);
    vi.useRealTimers();
  });

  it('compares what the bar showed before the session came once it is there', async () => {
    const maintenance = { message: null, until: null, manage: null };
    // The router's error page shows at once: its bar shows maintenance mode while the session is still on its way.
    const reply = Promise.withResolvers<{ body: unknown }>();
    const { view, calls } = routerErrorAt({
      // From before maintenance mode began, then from after.
      'GET public/config': [{ body: CONFIG }, { body: { ...CONFIG, maintenance } }],
      'GET session': [() => reply.promise],
      'GET notices': [{ body: { maintenance, banner: null } }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light' } } }],
    });
    const configs = () => calls.filter((c) => c.path === 'public/config').length;
    const bar = view.container.querySelector('roedy-notice-bar')!;
    await vi.waitFor(() => expect(noticesIn(bar)).toEqual(['maintenance']));
    expect(configs()).toBe(1);
    reply.resolve({ body: SESSION });
    await vi.waitFor(() => expect(session.maintenance).not.toBeNull());
    expect(configs()).toBe(2);
  });

  it('ends a retry when the maintenance page opens, whose bar says nothing about maintenance mode', async () => {
    const maintenance = { message: null, until: null, manage: null };
    const { view, calls } = routerErrorAt({
      'GET public/config': [1, 2, 3].map(() => ({ body: { ...CONFIG, maintenance } })),
      'GET session': [{ body: SESSION }],
      'GET notices': [1, 2].map(() => ({ body: { maintenance, banner: null } })),
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light' } } }],
    });
    const configs = () => calls.filter((c) => c.path === 'public/config').length;
    const bar = view.container.querySelector('roedy-notice-bar')!;
    await vi.waitFor(() => expect(noticesIn(bar)).toEqual(['maintenance']));
    await vi.waitFor(() => expect(session.status).toBe('ready'));
    expect(configs()).toBe(1);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // An answer of the bar from before maintenance mode began: the configuration again, and again in 30 s …
    bar.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { maintenance: false, banner: false } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(configs()).toBe(2);
    // … unless the maintenance page opens meanwhile, here on the way to the home page.
    page.error = null;
    page.status = 200;
    page.url = new URL('http://localhost/hub/start');
    expect(await view.findByRole('heading', { name: 'Down for maintenance' })).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(configs()).toBe(2);
    vi.useRealTimers();
  });

  it.each([
    { who: 'a user', path: '/settings', signedIn: true },
    { who: 'a user', path: '/settings/profile', signedIn: true },
    { who: 'a user', path: '/admin', signedIn: true },
    { who: 'a user', path: '/admin/users', signedIn: true },
    { who: 'an administrator', path: '/admin', signedIn: 'admin' },
    { who: 'an administrator', path: '/admin/users', signedIn: 'admin' },
  ] as const)('shows $who "Page not found" at $path', async ({ path, signedIn }) => {
    page.status = 404;
    page.error = { message: 'Not Found' };
    const error = createRawSnippet(() => ({
      render: () => '<div></div>',
      setup: (target) => {
        const shown = mount(ErrorPage, { target });
        return () => void unmount(shown);
      },
    }));
    const { view } = renderAt(path, signedIn, {}, {}, error);
    expect(await view.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    await vi.waitFor(() => expect(session.authed).toBe(true));
    await vi.waitFor(() => expect(document.title).toBe('Page not found – Roedy Hub'));
    // Outside the areas: without their frame, in the hub's apricot, and nothing leads on to an area's address.
    expect(view.queryByRole('navigation')).toBeNull();
    expect(accentOn()).toEqual(HUB);
    expect(nav.goto).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('lets administrators work in maintenance mode, and guests reach the sign-in', async () => {
    const maintenance = { message: null, until: null, manage: '/hub/admin/maintenance' };
    const admin = renderAt('/hub/account/profile', 'admin', { maintenance });
    expect(await admin.view.findByText('Page content')).toBeInTheDocument();
    admin.view.unmount();
    const guest = renderAt('/login', false, { maintenance });
    expect(await guest.view.findByText('Page content')).toBeInTheDocument();
  });

  it('shows the offline page when the hub does not answer, and opens the page once it does, trying by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    page.url = new URL('http://localhost/hub/start');
    const offline = () => Promise.reject(new TypeError('Failed to fetch'));
    mockApi({
      'GET public/config': [offline, offline, { body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'dark' } } }],
    });
    const view = render(Layout, { children: content });
    expect(await view.findByRole('heading', { level: 1, name: 'No connection' })).toBeInTheDocument();
    // "Try now" with the countdown, the hub's brand, and the notice bar above the card.
    expect(view.getByRole('button', { name: 'Try now' })).toHaveFocus();
    expect(view.getByText('Trying again in 5 seconds')).toBeInTheDocument();
    expect(within(view.getByRole('main')).getByText('Roedy Hub')).toHaveClass('name');
    expect(view.queryByText('Page content')).toBeNull();
    expect(view.container.querySelector('roedy-notice-bar')).not.toBeNull();
    // The attempt after 5 s gets no answer either, the one 10 s later loads the session and the settings.
    await vi.advanceTimersByTimeAsync(5000 + 1200);
    expect(view.getByText('Trying again in 10 seconds')).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await vi.waitFor(() => expect(prefs.values.mode).toBe('dark'));
    vi.useRealTimers();
  });

  it('tries at once on "Try now" and when the browser is back online', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    page.url = new URL('http://localhost/hub/start');
    const offline = () => Promise.reject(new TypeError('Failed to fetch'));
    const { calls } = mockApi({
      'GET public/config': [offline, offline, { body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: null } } }],
    });
    const view = render(Layout, { children: content });
    await fireEvent.click(await view.findByRole('button', { name: 'Try now' }));
    expect(calls.filter((c) => c.path === 'public/config')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1200);
    // No answer: the screen reader hears when the next attempt comes.
    expect(view.getByRole('status')).toHaveTextContent('Trying again in 10 seconds');
    window.dispatchEvent(new Event('online'));
    expect(await view.findByText('Page content')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('shows "Something went wrong" when the hub answers an attempt with an error', async () => {
    page.url = new URL('http://localhost/hub/start');
    mockApi({
      'GET public/config': [
        () => Promise.reject(new TypeError('Failed to fetch')),
        { status: 500, body: { error: 'internal' } },
      ],
    });
    const view = render(Layout, { children: content });
    await fireEvent.click(await view.findByRole('button', { name: 'Try now' }));
    expect(await view.findByRole('heading', { level: 1, name: 'Something went wrong' })).toHaveFocus();
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.queryByText(/Trying again in/)).toBeNull();
  });

  it('loads the account’s settings after a successful "Try again" too', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    page.url = new URL('http://localhost/hub/start');
    const { calls } = mockApi({
      'GET public/config': [{ status: 500, body: { error: 'internal' } }, { body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'dark' } } }],
    });
    const view = render(Layout, { children: content });
    await fireEvent.click(await view.findByRole('button', { name: 'Try again' }));
    await vi.advanceTimersByTimeAsync(900);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await vi.waitFor(() => expect(calls.map((c) => c.path)).toContain('settings'));
    await vi.waitFor(() => expect(prefs.values.mode).toBe('dark'));
    vi.useRealTimers();
  });

  it('shows the error the gateway put into the page under the notice bar, loading nothing else', async () => {
    const meta = document.createElement('meta');
    meta.name = 'roedy-error';
    meta.content = 'no_app_access';
    document.head.append(meta);
    page.url = new URL('http://localhost/mail/');
    page.status = 404;
    page.error = { message: 'Not Found' };
    const maintenance = { message: null, until: null, manage: null };
    const { calls } = mockApi({ 'GET notices': [{ body: { maintenance, banner: null } }] });
    const error = createRawSnippet(() => ({ render: () => '<p>Router error</p>' }));
    const view = render(Layout, { children: error });
    expect(view.getByText('Router error')).toBeInTheDocument();
    const bar = view.container.querySelector('roedy-notice-bar')!;
    expect(bar.compareDocumentPosition(view.getByText('Router error')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Above any other error than maintenance the bar shows maintenance mode too.
    expect(bar).not.toHaveAttribute('omit');
    await vi.waitFor(() => expect(noticesIn(bar)).toEqual(['maintenance']));
    // The bar asks for its notices; the layout loads nothing – not even when the bar shows maintenance mode, which
    // the session it does not have cannot differ from.
    await vi.waitFor(() => expect(calls.map((c) => c.path)).toEqual(['notices']));
    bar.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { maintenance: true, banner: false } }));
    await Promise.resolve();
    expect(calls.map((c) => c.path)).toEqual(['notices']);
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it('leaves maintenance mode out of the notice bar above the gateway’s maintenance page', async () => {
    const meta = document.createElement('meta');
    meta.name = 'roedy-error';
    meta.content = 'maintenance';
    document.head.append(meta);
    page.url = new URL('http://localhost/mail/');
    page.status = 404;
    page.error = { message: 'Not Found' };
    const maintenance = { message: { en: 'New disks.', de: 'New disks.' }, until: null, manage: null };
    mockApi({ 'GET notices': [{ body: { maintenance, banner: NOTICE_BANNER } }] });
    const error = createRawSnippet(() => ({ render: () => '<p>Maintenance card</p>' }));
    const view = render(Layout, { children: error });
    const bar = view.container.querySelector('roedy-notice-bar')!;
    expect(
      bar.compareDocumentPosition(view.getByText('Maintenance card')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(bar).toHaveAttribute('omit', 'maintenance');
    await vi.waitFor(() => expect(noticesIn(bar)).toEqual(['banner']));
  });

  it('puts the notice bar above the router’s error page', async () => {
    const { view } = routerErrorAt({
      'GET public/config': [{ body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET notices': [{ body: { maintenance: null, banner: null } }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light' } } }],
    });
    await vi.waitFor(() => expect(session.status).toBe('ready'));
    const bar = view.container.querySelector('roedy-notice-bar');
    expect(bar).not.toBeNull();
    expect(
      bar!.compareDocumentPosition(view.getByText('Router error')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

const heading = createRawSnippet(() => ({ render: () => '<h1>Page heading</h1>' }));

/** The layout signed in as `role` at `path` (an account or administration page), once the page shows. */
async function shellAt(
  path: string,
  role: 'admin' | 'user' = 'admin',
  phone = false,
  more: Parameters<typeof mockApi>[0] = {},
  children: Snippet = heading,
) {
  setPhone(phone);
  page.url = new URL(`http://localhost${path}`);
  const api = mockApi({
    'GET public/config': [{ body: CONFIG }],
    'GET session': [{ body: sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example', role }) }],
    'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light' } } }],
    'PUT settings': [{ body: { version: 2, settings: { lang: 'en', mode: 'dark' } } }],
    ...more,
  });
  vi.stubGlobal('location', { ...window.location, origin: 'http://localhost', replace: nav.replace });
  const view = render(Layout, { children });
  await vi.waitFor(() => expect(view.container.querySelector('main')).not.toBeNull());
  return { view, ...api };
}

/** Every answer to the layout's own requests is in: from here on only the test's requests speak for the connection. */
async function started() {
  await vi.waitFor(() => expect(prefs.remote).toBe(true));
  await prefs.settled();
}

describe('shell of settings and administration (desktop)', () => {
  it('shows header, the area’s sidebar and the page in one main', async () => {
    const { view } = await shellAt('/hub/admin/users');
    const header = view.getByRole('banner');
    const side = view.getByRole('navigation', { name: 'Administration' });
    expect(within(side).getByRole('link', { name: 'Users' })).toHaveAttribute('aria-current', 'page');
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(within(view.getByRole('main')).getByRole('heading', { level: 1, name: 'Page heading' })).toBeInTheDocument();
    // The entry that is open: Administration's plate, and neither shield nor gear in the
    // toolbar – administrators reach it through the menus, and the hub has no settings of its own.
    expect(within(header).getByRole('link', { name: 'Roedy Admin' })).toHaveAttribute('href', '/hub/admin/users');
    expect(within(header).queryByRole('button', { name: 'Roedy Hub' })).toBeNull();
    expect(within(header).queryByRole('link', { name: 'Administration' })).toBeNull();
    expect(within(header).queryByRole('link', { name: 'Settings' })).toBeNull();
    await vi.waitFor(() => expect(document.title).toBe('Users · Administration · Roedy Hub'));
  });

  it('shows the administration in the settings’ frame, in the groups "Directory" and "System"', async () => {
    const { view } = await shellAt('/hub/admin/audit-log');
    const side = view.getByRole('navigation', { name: 'Administration' });
    expect(
      within(side)
        .getAllByRole('link')
        .map((a) => a.textContent.trim()),
    ).toEqual(['Users', 'Apps', 'Security', 'Email', 'Maintenance', 'Updates', 'Banner', 'Audit log']);
    // "Directory" with Users and Apps, close under the top, then "System" with the rest.
    const labels = [...side.querySelectorAll('.glabel')];
    expect(labels.map((label) => label.textContent.trim())).toEqual(['Directory', 'System']);
    expect(labels[0]).toHaveClass('tight');
    expect(labels[0]!.nextElementSibling?.textContent).toMatch(/^\s*Users.*Apps/s);
    await fireEvent.click(within(side).getByRole('link', { name: 'Updates' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/admin/updates');
  });

  it('names the administration’s groups in German as the canvas does', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'de', mode: 'light' } } }],
    });
    await vi.waitFor(() => expect(document.documentElement.lang).toBe('de'));
    const side = view.getByRole('navigation', { name: 'Administration' });
    await vi.waitFor(() =>
      expect(Array.from(side.querySelectorAll('.glabel'), (label) => label.textContent.trim())).toEqual([
        'Verzeichnis',
        'System',
      ]),
    );
  });

  it('counts the updates available as a badge next to "Updates"', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET admin/updates': [{ body: { available: 2 } }],
    });
    const side = view.getByRole('navigation', { name: 'Administration' });
    const updates = await within(side).findByRole('link', { name: 'Updates 2 updates available' });
    expect(updates.querySelector('.badge')).toHaveTextContent('2');
    expect(within(side).getByRole('link', { name: 'Users' }).querySelector('.badge')).toBeNull();
  });

  it('marks the page a sub-page belongs to and names it in the title', async () => {
    const { view } = await shellAt('/hub/admin/apps/mail');
    const side = view.getByRole('navigation', { name: 'Administration' });
    expect(within(side).getByRole('link', { name: 'Apps' })).toHaveAttribute('aria-current', 'page');
    expect(side.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    await vi.waitFor(() => expect(document.title).toBe('Apps · Administration · Roedy Hub'));
  });

  it('opens the pages, the areas and the home page', async () => {
    const { view } = await shellAt('/hub/account/security');
    const side = view.getByRole('navigation', { name: 'Account' });
    expect(within(side).getByRole('link', { name: 'Security' })).toHaveAttribute('aria-current', 'page');
    await fireEvent.click(within(side).getByRole('link', { name: 'Appearance' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account/appearance');
    // The open page again replaces its entry.
    await fireEvent.click(within(side).getByRole('link', { name: 'Security' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account/security', { replace: true });
    // Account's plate in place of the hub's brand leads to Profile (there is no overview), the account menu's row to
    // the administration.
    const header = view.getByRole('banner');
    expect(within(header).queryByRole('button', { name: 'Roedy Hub' })).toBeNull();
    const plate = within(header).getByRole('link', { name: 'Roedy Account' });
    expect(plate.querySelector('.app-icon')).toHaveAttribute('data-app', 'account');
    expect(plate).toHaveAttribute('href', '/hub/account/profile');
    await fireEvent.click(plate);
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account/profile');
    await fireEvent.click(within(header).getByRole('button', { name: 'Alex Example' }));
    await fireEvent.click(view.getByRole('link', { name: 'Administration' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/admin/users');
    // The way home is Start in the apps menu, not a link in the sidebar.
    expect(side.querySelector('a[href="/hub/start"]')).toBeNull();
    await fireEvent.click(within(header).getByRole('button', { name: 'Apps' }));
    await fireEvent.click(await view.findByRole('menuitem', { name: 'Start' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start');
    await vi.waitFor(() => expect(document.title).toBe('Security · Account · Roedy Hub'));
  });

  it('names the administration in the header, and keeps the hub’s brand on "Access denied"', async () => {
    const admin = await shellAt('/hub/admin/email');
    const plate = within(admin.view.getByRole('banner')).getByRole('link', { name: 'Roedy Admin' });
    expect(plate).toHaveAttribute('href', '/hub/admin/users');
    await fireEvent.click(plate);
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/admin/users');
    // The sidebar keeps its own name: no second "Roedy Admin" for screen readers.
    expect(admin.view.getByRole('navigation', { name: 'Administration' })).toBeInTheDocument();
    expect(admin.view.getAllByText('Roedy Admin')).toHaveLength(1);
    admin.view.unmount();
    const denied = await shellAt('/hub/admin/users', 'user');
    expect(await denied.view.findByRole('heading', { level: 1, name: 'Access denied' })).toBeInTheDocument();
    const banner = denied.view.getByRole('banner');
    expect(within(banner).queryByRole('link', { name: /^Roedy / })).toBeNull();
    const brand = within(banner).getByRole('button', { name: 'Roedy Hub' });
    expect(brand.querySelector('.app-icon')).toHaveAttribute('data-app', 'hub');
    await fireEvent.click(brand);
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start');
    // None of the hub's entries is open: the apps menu marks none, and its Start leads home too.
    nav.goto.mockClear();
    await fireEvent.click(within(banner).getByRole('button', { name: 'Apps' }));
    const start = await denied.view.findByRole('menuitem', { name: 'Start' });
    expect(denied.view.getByRole('menu').querySelector('[aria-current]')).toBeNull();
    await fireEvent.click(start);
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start');
    expect(denied.view.queryByRole('menu')).toBeNull();
  });

  it.each([
    ['/hub/start', 'Roedy Start', 'start'],
    ['/hub/account/profile', 'Roedy Account', 'account'],
    ['/hub/admin/users', 'Roedy Admin', 'admin'],
  ])('names the brand on %s and the hub’s entries the same in German, each with its logo', async (path, name, logo) => {
    onTestFinished(() => myApps.reset());
    const { view } = await shellAt(path, 'admin', false, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'de', mode: 'light' } } }],
      'GET apps': [{ body: { apps: [] } }],
    });
    await vi.waitFor(() => expect(document.documentElement.lang).toBe('de'));
    const banner = within(view.getByRole('banner'));
    const logoOf = (el: Element | null) => el?.querySelector('.app-icon')?.getAttribute('data-app');
    expect(logoOf(banner.getByText(name).closest('.brand'))).toBe(logo);
    await fireEvent.click(banner.getByRole('button', { name: 'Apps' }));
    const items = await view.findAllByRole('menuitem');
    expect(items.map((item) => [item.querySelector('.name')?.textContent, logoOf(item)])).toEqual([
      ['Start', 'start'],
      ['Account', 'account'],
      ['Admin', 'admin'],
    ]);
    expect(items.filter((item) => item.hasAttribute('aria-current')).map(logoOf)).toEqual([logo]);
  });

  it('shows on the sidebar what needs a look', async () => {
    const { view } = await shellAt('/hub/account/profile', 'user', false, {
      'GET auth/me': Array.from({ length: 3 }, () => ({
        body: { mfa_enabled: false, mfa_required: true, recovery_unused: null },
      })),
    });
    const side = view.getByRole('navigation', { name: 'Account' });
    expect(await within(side).findByRole('link', { name: 'Security Second step required' })).toHaveAttribute(
      'href',
      '/hub/account/security',
    );
  });

  it('keeps what the sidebar says while the same account is read again, and asks anew for another one', async () => {
    const account = (id: string, name: string) => ({ body: sessionOf({ id, email: 'alex@example.com', name }) });
    const codes = (left: number) => ({ body: { mfa_enabled: true, mfa_required: false, recovery_unused: left } });
    const settings = { body: { version: 1, settings: { lang: 'en', mode: 'light' } } };
    let answer = () => {};
    const { view, calls } = await shellAt('/hub/account/profile', 'user', false, {
      'GET session': [account('01J', 'Alex Example'), account('01J', 'Alex Rivera'), account('01K', 'Jordan Example')],
      'GET settings': [settings, settings],
      'GET auth/me': [codes(2), () => new Promise((resolve) => (answer = () => resolve(codes(1))))],
    });
    const side = () => within(view.getByRole('navigation', { name: 'Account' }));
    const asked = () => calls.filter((c) => c.path === 'auth/me').length;
    const hint = await side().findByRole('link', { name: 'Security Only 2 recovery codes left' });
    // In every other tab when one has saved something, and here after a change on Profile.
    await session.refreshUser();
    session.setAvatar({ photo: null, color: 'sky' });
    await tick();
    expect([session.userName, session.avatar.color]).toEqual(['Alex Rivera', 'sky']);
    expect(side().getByRole('link', { name: 'Security Only 2 recovery codes left' })).toBe(hint);
    expect(asked()).toBe(1);
    // Another tab signed in a different account: nothing of the previous one stays.
    await session.refreshUser();
    await vi.waitFor(() => expect(asked()).toBe(2));
    expect(side().getByRole('link', { name: 'Security' })).toBeInTheDocument();
    answer();
    expect(await side().findByRole('link', { name: 'Security Only 1 recovery code left' })).toBeInTheDocument();
  });

  it('asks again once the connection is back what the sidebar could not learn, else not', async () => {
    const mfa = { body: { mfa_enabled: false, mfa_required: true, recovery_unused: null } };
    const lost = () => Promise.reject(new TypeError('Failed to fetch'));
    const { view, calls } = await shellAt('/hub/account/profile', 'user', false, {
      'GET auth/me': [{ status: 503, body: { error: 'unavailable' } }, mfa, mfa],
      'GET apps': [lost, { body: { apps: [] } }, lost, { body: { apps: [] } }],
    });
    const side = within(view.getByRole('navigation', { name: 'Account' }));
    const asked = () => calls.filter((c) => c.path === 'auth/me').length;
    const outage = async () => {
      await expect(api('GET', 'apps')).rejects.toThrow();
      await api('GET', 'apps');
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    await started();
    expect(side.getByRole('link', { name: 'Security' })).toBeInTheDocument();
    expect(asked()).toBe(1);
    await outage();
    expect(await side.findByRole('link', { name: 'Security Second step required' })).toBeInTheDocument();
    await outage();
    expect(asked()).toBe(2);
  });

  it('learns it also from a request that was on its way when the connection came back, and fails only now', async () => {
    let fail = () => {};
    const lost = () => new Promise<never>((_, reject) => (fail = () => reject(new TypeError('Failed to fetch'))));
    const { view, calls } = await shellAt('/hub/account/profile', 'user', false, {
      'GET auth/me': [
        lost,
        () => Promise.reject(new TypeError('Failed to fetch')),
        { body: { mfa_enabled: false, mfa_required: true, recovery_unused: null } },
      ],
      [ASKED]: Array.from({ length: 5 }, () => ({ body: {} })),
    });
    const side = within(view.getByRole('navigation', { name: 'Account' }));
    await started();
    for (const answered of [false, true]) network.record(originOf('/'), answered);
    fail();
    expect(await side.findByRole('link', { name: 'Security Second step required' })).toBeInTheDocument();
    expect(calls.filter((c) => c.path === 'auth/me')).toHaveLength(3);
  });

  it('drops the sidebar’s pause hint when the pause ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    const until = new Date(Date.now() + 60_000).toISOString();
    const { view } = await shellAt('/hub/account/profile', 'user', false, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', pause_until: until } } }],
    });
    const side = view.getByRole('navigation', { name: 'Account' });
    expect(await within(side).findByRole('link', { name: /^Notifications Paused until / })).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await within(side).findByRole('link', { name: 'Notifications' })).toBeInTheDocument();
  });

  it.each([
    ['/hub/account', '/hub/account/profile'],
    ['/hub/admin', '/hub/admin/users'],
  ])('leads %s on to its first page', async (from, to) => {
    await shellAt(from);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith(to, { replace: true }));
  });

  it('shows "Access denied" without the navigation to a user on an administration page', async () => {
    const { view } = await shellAt('/hub/admin/users', 'user');
    expect(await view.findByRole('heading', { level: 1, name: 'Access denied' })).toBeInTheDocument();
    expect(view.queryByText('Page heading')).toBeNull();
    expect(view.queryByRole('navigation')).toBeNull();
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(view.queryByRole('link', { name: 'Administration' })).toBeNull();
    expect(view.getByRole('main')).toHaveClass('st-panel', 'wide');
    // Only the card's content in the panel: the kicker above the tile and both actions, no brand or links of its own.
    const panel = view.getByRole('main');
    expect(within(panel).getByText('Error 403')).toHaveClass('kicker');
    expect(within(panel).getByRole('link', { name: 'Go to overview' })).toHaveClass('pill');
    expect(within(panel).getByRole('button', { name: 'Back' })).toHaveClass('link');
    expect(panel.querySelector('.deck, .brand')).toBeNull();
    await vi.waitFor(() => expect(document.title).toBe('Access denied – Roedy Hub'));
    // The header keeps the brand, which leads home.
    await fireEvent.click(within(view.getByRole('banner')).getByRole('button', { name: 'Roedy Hub' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start');
    // No way on to the first page either.
    nav.goto.mockClear();
    page.url = new URL('http://localhost/hub/admin');
    await vi.waitFor(() => expect(view.getByRole('heading', { name: 'Access denied' })).toBeInTheDocument());
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it('keeps the guest page "Confirm email" without the shell', async () => {
    page.url = new URL('http://localhost/confirm-email?token=tok');
    mockApi({
      'GET public/config': [{ body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light' } } }],
    });
    const view = render(Layout, { children: content });
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(view.queryByRole('banner')).toBeNull();
    expect(view.queryByRole('main')).toBeNull();
  });

  it('puts the header and the hub’s sidebar around the home page, with one main', async () => {
    page.url = new URL('http://localhost/hub/start');
    mockApi({
      'GET public/config': [{ body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light' } } }],
    });
    const view = render(Layout, { children: content });
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(view.getByRole('banner')).toBeInTheDocument();
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(view.getByRole('main')).toHaveTextContent('Page content');
    expect(view.getByRole('navigation', { name: 'Roedy Start' })).toBeInTheDocument();
    // A user: Start's logo and "Roedy Start", no gear (the hub has no settings of its own), no administration.
    const plate = within(view.getByRole('banner')).getByRole('button', { name: 'Roedy Start' });
    expect(plate.querySelector('.app-icon')).toHaveAttribute('data-app', 'start');
    expect(view.queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(view.queryByRole('link', { name: 'Administration' })).toBeNull();
    // The account menu with "Sign out" opens from the avatar.
    await fireEvent.click(view.getByRole('button', { name: 'Alex Example' }));
    expect(view.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('calls an account without a name by its address, on the avatar and its menu', async () => {
    const { view } = await shellAt('/hub/account/profile', 'user', false, {
      'GET session': [{ body: sessionOf({ id: '01J', email: 'alex@example.com', name: '' }) }],
    });
    await fireEvent.click(view.getByRole('button', { name: 'alex@example.com' }));
    expect(view.getByRole('group', { name: 'alex@example.com' })).toBeInTheDocument();
  });

  it('opens the account menu below the avatar; Escape and a click outside close it', async () => {
    const { view } = await shellAt('/hub/account/profile');
    const avatar = view.getByRole('button', { name: 'Alex Example' });
    await fireEvent.click(avatar);
    const menu = view.getByRole('group', { name: 'Alex Example' });
    expect(avatar).toHaveAttribute('aria-expanded', 'true');
    expect(menu).toHaveTextContent('alex@example.com');
    const manage = within(menu).getByRole('link', { name: 'Manage account' });
    manage.focus();
    await fireEvent.keyDown(manage, { key: 'Escape' });
    expect(view.queryByRole('group', { name: 'Alex Example' })).toBeNull();
    expect(avatar).toHaveFocus();
    // A click inside keeps it open, one outside closes it.
    await fireEvent.click(avatar);
    await fireEvent.mouseDown(view.getByRole('group', { name: 'Alex Example' }));
    expect(view.getByRole('group', { name: 'Alex Example' })).toBeInTheDocument();
    await fireEvent.mouseDown(view.getByRole('main'));
    expect(view.queryByRole('group', { name: 'Alex Example' })).toBeNull();
    // "Manage account" leads to Profile, the colour scheme applies at once.
    await vi.waitFor(() => expect(prefs.remote).toBe(true));
    await fireEvent.click(avatar);
    await fireEvent.click(view.getByRole('radio', { name: 'Dark' }));
    expect(prefs.values.mode).toBe('dark');
    await prefs.settled();
    expect(prefs.values.mode).toBe('dark');
    await fireEvent.click(view.getByRole('link', { name: 'Manage account' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account/profile', { replace: true });
    expect(view.queryByRole('group', { name: 'Alex Example' })).toBeNull();
  });

  it('closes the account menu once the focus goes on from it into the page', async () => {
    const { view } = await shellAt('/hub/account/profile');
    const avatar = view.getByRole('button', { name: 'Alex Example' });
    await fireEvent.click(avatar);
    view.getByRole('button', { name: 'Sign out' }).focus();
    const next = within(view.getByRole('navigation', { name: 'Account' })).getByRole('link', { name: 'Profile' });
    next.focus();
    await vi.waitFor(() => expect(view.queryByRole('group', { name: 'Alex Example' })).toBeNull());
    expect(avatar).toHaveAttribute('aria-expanded', 'false');
    expect(next).toHaveFocus();
  });

  it('asks above the page in the settings’ dialog; the focus starts on Cancel, Escape cancels, the action runs', async () => {
    const { view } = await shellAt('/hub/admin/users');
    const run = vi.fn();
    ui.ask({ title: 'Remove Jordan?', text: 'Jordan can no longer sign in.', ok: 'Remove', danger: true, run });
    const dialog = await view.findByRole('alertdialog', { name: 'Remove Jordan?' });
    expect(dialog).toHaveAccessibleDescription('Jordan can no longer sign in.');
    // What cannot be undone asks in the danger tone.
    expect(within(dialog).getByRole('button', { name: 'Remove' })).toHaveClass('danger');
    await vi.waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(run).not.toHaveBeenCalled();
    ui.ask({ title: 'Remove Jordan?', text: '', ok: 'Remove', danger: true, run });
    await fireEvent.click(await view.findByRole('button', { name: 'Remove' }));
    expect(run).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
  });

  it('asks in the accent for what is not dangerous, and "Confirm" without a label of its own', async () => {
    const { view } = await shellAt('/hub/admin/banner');
    ui.ask({ title: 'Turn the banner on?', text: 'Everyone sees it.', icon: 'ti-speakerphone', run: () => {} });
    const dialog = await view.findByRole('alertdialog', { name: 'Turn the banner on?' });
    const ok = within(dialog).getByRole('button', { name: 'Confirm' });
    expect(ok).toHaveClass('primary');
    expect(ok).not.toHaveClass('danger');
    expect(view.container.querySelector('.layer.accent')).not.toBeNull();
    await vi.waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  });

  it('asks for the word first: the focus starts in its field, the action waits for it', async () => {
    const { view } = await shellAt('/hub/admin/maintenance');
    const run = vi.fn();
    ui.ask({ title: 'Restore this backup?', text: '', ok: 'Restore', danger: true, word: 'RESTORE', run });
    const dialog = await view.findByRole('alertdialog', { name: 'Restore this backup?' });
    const field = within(dialog).getByLabelText('Type RESTORE to continue.');
    await vi.waitFor(() => expect(field).toHaveFocus());
    const ok = within(dialog).getByRole('button', { name: 'Restore' });
    expect(ok).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(ok);
    await fireEvent.keyDown(field, { key: 'Enter' });
    expect(run).not.toHaveBeenCalled();
    await fireEvent.input(field, { target: { value: 'restore' } });
    await vi.waitFor(() => expect(ok).not.toHaveAttribute('aria-disabled'));
    await fireEvent.keyDown(field, { key: 'Enter' });
    expect(run).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    // The next question starts with an empty field.
    ui.ask({ title: 'Restore this backup?', text: '', ok: 'Restore', danger: true, word: 'RESTORE', run });
    expect(await view.findByLabelText('Type RESTORE to continue.')).toHaveValue('');
  });

  it('keeps the confirmation open with "One moment …" while an action that returns a promise runs', async () => {
    const { view } = await shellAt('/hub/admin/maintenance');
    let done = (): void => {};
    const run = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
    ui.ask({ title: 'Compact the database?', text: '', ok: 'Compact', run });
    await fireEvent.click(await view.findByRole('button', { name: 'Compact' }));
    const busy = await view.findByRole('button', { name: 'One moment …' });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    // Neither a second click, Cancel nor Escape while it runs.
    await fireEvent.click(busy);
    await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(view.getByRole('alertdialog')).toBeInTheDocument();
    expect(run).toHaveBeenCalledOnce();
    done();
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
  });

  it('covers the administration with "No connection" when the browser goes offline, until the hub answers', async () => {
    const { view, calls } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET public/config': [{ body: CONFIG }, { body: CONFIG }],
    });
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(message).toHaveTextContent('The administration shows again as soon as you’re back online.');
    expect(message).toHaveTextContent('Nothing is lost.');
    expect(message.querySelector('.end.here .tabler-icon-device-desktop')).not.toBeNull();
    // The page behind stays as it is.
    expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBeInTheDocument();
    const before = calls.filter((c) => c.path === 'public/config').length;
    await fireEvent.click(within(message).getByRole('button', { name: 'Try now' }));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(calls.filter((c) => c.path === 'public/config')).toHaveLength(before + 1);
  });

  it('shows "No connection" when a request of the administration gets no answer, in Account’s words there', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET admin/users': [() => Promise.reject(new TypeError('Failed to fetch'))],
    });
    await view.findByRole('navigation', { name: 'Administration' });
    await started();
    await expect(api('GET', 'admin/users')).rejects.toThrow();
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(message).toHaveTextContent('The administration shows again as soon as you’re back online.');
    // On to Account it stays, in Account's words.
    page.url = new URL('http://localhost/hub/account/profile');
    await vi.waitFor(() =>
      expect(view.getByRole('alertdialog', { name: 'No connection' })).toHaveTextContent(
        'Your settings show again as soon as you’re back online.',
      ),
    );
    // The hub's own pages show their own: leaving both areas closes the frame's.
    page.url = new URL('http://localhost/hub/start');
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    window.dispatchEvent(new Event('offline'));
    await Promise.resolve();
    expect(view.queryByRole('alertdialog')).toBeNull();
  });

  it('keeps "No connection" open when the administration is entered without a connection', async () => {
    const { view } = await shellAt('/hub/start');
    await view.findByRole('navigation', { name: 'Roedy Start' });
    // Without a connection already (as after a request without an answer): the frame shows nothing on the hub's pages.
    network.online = false;
    network.reached = new Map();
    onTestFinished(() => {
      network.online = true;
    });
    await Promise.resolve();
    expect(view.queryByRole('alertdialog')).toBeNull();
    page.url = new URL('http://localhost/hub/admin/users');
    expect(await view.findByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.getByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
  });

  it('covers Account with "No connection" in its own words when the browser goes offline, until the hub answers', async () => {
    const { view, calls } = await shellAt('/hub/account/appearance', 'user', false, {
      'GET public/config': [{ body: CONFIG }, { body: CONFIG }],
    });
    await view.findByRole('navigation', { name: 'Account' });
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(message).toHaveTextContent('Check your internet connection.');
    expect(message).toHaveTextContent('Your settings show again as soon as you’re back online.');
    expect(message).toHaveTextContent('Nothing is lost.');
    expect(message).not.toHaveTextContent('administration');
    expect(message.querySelector('.end.here .tabler-icon-device-desktop')).not.toBeNull();
    // The page behind stays as it is.
    expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBeInTheDocument();
    const before = calls.filter((c) => c.path === 'public/config').length;
    await fireEvent.click(within(message).getByRole('button', { name: 'Try now' }));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(calls.filter((c) => c.path === 'public/config')).toHaveLength(before + 1);
  });

  it('closes "No connection" as soon as the hub answers any request, not only the message’s own attempt', async () => {
    let answer = (): void => {};
    const { view, calls } = await shellAt('/hub/account/security', 'user', false, {
      'GET auth/passkeys': [() => Promise.reject(new TypeError('Failed to fetch'))],
      'GET auth/tokens': [
        () =>
          new Promise<{ status: number; body: unknown }>((resolve) => {
            answer = () => resolve({ status: 500, body: { error: 'internal' } });
          }),
      ],
    });
    await view.findByRole('navigation', { name: 'Account' });
    await started();
    // Several requests at once, as Security sends them: one gets no answer …
    const other = api('GET', 'auth/tokens').catch(() => {});
    await expect(api('GET', 'auth/passkeys')).rejects.toThrow();
    expect(await view.findByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    const before = calls.filter((c) => c.path === 'public/config').length;
    // … and the next one does; an error of the server is an answer too.
    answer();
    await other;
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(calls.filter((c) => c.path === 'public/config')).toHaveLength(before);
  });

  it('tries at once when the browser is back online, also while an attempt still hangs', async () => {
    const { view } = await shellAt('/hub/account/security', 'user', false, {
      // The attempt begun without the connection hangs, the next one is answered.
      'GET public/config': [{ body: CONFIG }, () => new Promise<{ body: unknown }>(() => {}), { body: CONFIG }],
    });
    await view.findByRole('navigation', { name: 'Account' });
    await started();
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    await fireEvent.click(within(message).getByRole('button', { name: 'Try now' }));
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
  });

  it('keeps "No connection" open when an offline phase ends without an answer of the hub, and asks for one', async () => {
    let answer = (): void => {};
    const { view } = await shellAt('/hub/account/security', 'user', false, {
      'GET public/config': [
        { body: CONFIG },
        () => new Promise<{ body: unknown }>((resolve) => (answer = () => resolve({ body: CONFIG }))),
      ],
    });
    await view.findByRole('navigation', { name: 'Account' });
    await started();
    onTestFinished(() => network.simulate(false));
    network.simulate(true);
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    network.simulate(false);
    await within(message).findByRole('button', { name: 'Checking the connection …' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.getByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    answer();
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
  });

  it.each([
    ['only the browser had reported the outage', false],
    ['a request without an answer had shown it', true],
  ])('has the page load again once after "No connection" when %s', async (_, request) => {
    const { view } = await shellAt('/hub/admin/audit-log', 'admin', false, {
      'GET public/config': [{ body: CONFIG }, { body: CONFIG }],
      'GET admin/audit': [() => Promise.reject(new TypeError('Failed to fetch'))],
    });
    await started();
    // As the pages listen that load their lists again then.
    const loadAgain = vi.fn();
    onTestFinished(network.onReturn(loadAgain));
    if (request) await expect(api('GET', 'admin/audit')).rejects.toThrow();
    else window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(loadAgain).not.toHaveBeenCalled();
    await fireEvent.click(within(message).getByRole('button', { name: 'Try now' }));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(loadAgain).toHaveBeenCalledOnce();
  });

  it('takes what the bell’s stream brings for an answer of the hub, which closes "No connection"', async () => {
    const streams: EventTarget[] = [];
    vi.stubGlobal(
      'EventSource',
      class extends EventTarget {
        constructor() {
          super();
          streams.push(this);
        }
        close() {}
      },
    );
    const { view, calls } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET admin/users': [() => Promise.reject(new TypeError('Failed to fetch'))],
    });
    await view.findByRole('navigation', { name: 'Administration' });
    await started();
    // The one stream of the bell: nobody opens another to listen.
    expect(streams).toHaveLength(1);
    await expect(api('GET', 'admin/users')).rejects.toThrow();
    await view.findByRole('alertdialog', { name: 'No connection' });
    const before = calls.filter((c) => c.path === 'public/config').length;
    // A page that came later and loads for the count has it before the connection is back, and need not load for both.
    const heard: string[] = [];
    onTestFinished(subscribe(() => heard.push('count')));
    onTestFinished(network.onReturn(() => heard.push('back')));
    streams[0]!.dispatchEvent(new MessageEvent('unread', { data: '{"unread":0}' }));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(heard).toEqual(['count', 'back']);
    expect(network.offline).toBe(false);
    expect(calls.filter((c) => c.path === 'public/config')).toHaveLength(before);
  });

  it('keeps "No connection" open over Account’s pages and closes it when the page is left for the hub', async () => {
    const { view } = await shellAt('/hub/account/profile', 'user', false, {
      'GET public/config': [{ body: CONFIG }, { body: CONFIG }],
    });
    await view.findByRole('navigation', { name: 'Account' });
    window.dispatchEvent(new Event('offline'));
    expect(await view.findByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    for (const path of ['security', 'notifications', 'log', 'appearance', 'language', 'general']) {
      page.url = new URL(`http://localhost/hub/account/${path}`);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(view.getByRole('alertdialog', { name: 'No connection' })).toHaveTextContent(
        'Your settings show again as soon as you’re back online.',
      );
    }
    page.url = new URL('http://localhost/hub/start/notifications');
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
  });

  it('shows "No connection" over Account’s list on the phone, with the phone as this device', async () => {
    const { view } = await shellAt('/hub/account', 'user', true);
    await view.findByRole('heading', { level: 1, name: 'Account' });
    window.dispatchEvent(new Event('offline'));
    const message = await vi.waitFor(() =>
      within(view.baseElement).getByRole('alertdialog', { name: 'No connection' }),
    );
    expect(message).toHaveTextContent('Your settings show again as soon as you’re back online.');
    expect(message.querySelector('.end.here .tabler-icon-device-mobile')).not.toBeNull();
  });

  it('says "No connection" in German with Account’s words', async () => {
    const { view } = await shellAt('/hub/account/appearance', 'user', false, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'de', mode: 'light' } } }],
    });
    await view.findByRole('navigation', { name: 'Konto' });
    await vi.waitFor(() => expect(document.documentElement.lang).toBe('de'));
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'Keine Verbindung' });
    expect(message).toHaveTextContent('Ihre Einstellungen erscheinen wieder, sobald die Verbindung steht.');
    expect(message).toHaveTextContent('Es geht nichts verloren.');
    expect(within(message).getByRole('button', { name: 'Jetzt versuchen' })).toBeInTheDocument();
  });

  it('says a setting was not saved in words short enough for the phone’s one line', async () => {
    const { view } = await shellAt('/hub/account/appearance', 'user', true, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'de', mode: 'light' } } }],
      'PUT settings': [{ status: 500, body: { error: 'internal' } }],
    });
    await vi.waitFor(() => expect(prefs.remote).toBe(true));
    prefs.set({ font_size: 'large' });
    await prefs.settled();
    const toast = await within(view.baseElement).findByRole('alert');
    expect(toast).toHaveTextContent('Änderung nicht gespeichert');
    expect(prefs.values.font_size).toBe('medium');
  });

  it('leaves the account menu open under "No connection", which gives the focus back to it', async () => {
    const { view } = await shellAt('/hub/account/profile', 'user', false, {
      'GET public/config': [{ body: CONFIG }, { body: CONFIG }],
    });
    await fireEvent.click(view.getByRole('button', { name: 'Alex Example' }));
    const manage = view.getByRole('link', { name: 'Manage account' });
    manage.focus();
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    const retry = within(message).getByRole('button', { name: 'Try now' });
    await vi.waitFor(() => expect(retry).toHaveFocus());
    // With the mouse: first on the ground around the message, then on its button.
    for (const target of [message.parentElement!, retry]) {
      await fireEvent.mouseDown(target);
      await fireEvent.mouseUp(target);
      expect(manage).toBeInTheDocument();
      await fireEvent.click(target);
    }
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(manage).toBeInTheDocument();
    expect(manage).toHaveFocus();
  });

  it('puts "No connection" in front of an open confirmation, which waits under it with its focus', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET public/config': [{ body: CONFIG }, { body: CONFIG }],
    });
    const run = vi.fn();
    ui.ask({ title: 'Suspend Jordan?', text: '', ok: 'Suspend', danger: true, run });
    const dialog = await view.findByRole('alertdialog', { name: 'Suspend Jordan?' });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await vi.waitFor(() => expect(cancel).toHaveFocus());
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    const retry = within(message).getByRole('button', { name: 'Try now' });
    await vi.waitFor(() => expect(retry).toHaveFocus());
    // Escape and Tab stay with the message; the confirmation stays open under it.
    await fireEvent.keyDown(retry, { key: 'Escape' });
    await fireEvent.keyDown(retry, { key: 'Tab' });
    expect(retry).toHaveFocus();
    expect(ui.confirm?.title).toBe('Suspend Jordan?');
    await fireEvent.click(retry);
    await vi.waitFor(() => expect(view.queryByRole('alertdialog', { name: 'No connection' })).toBeNull());
    await vi.waitFor(() => expect(cancel).toHaveFocus());
    expect(run).not.toHaveBeenCalled();
  });

  it('does not let an Enter meant for "Try now" answer the confirmation under "No connection"', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET public/config': [{ body: CONFIG }, { body: CONFIG }, { body: CONFIG }, { body: CONFIG }],
    });
    const run = vi.fn();
    /** The connection drops while `before` has the focus, and is back after "Try now". */
    const drops = async (before: HTMLElement) => {
      before.focus();
      window.dispatchEvent(new Event('offline'));
      const retry = await view.findByRole('button', { name: 'Try now' });
      await vi.waitFor(() => expect(retry).toHaveFocus());
      await fireEvent.click(retry);
      await vi.waitFor(() => expect(view.queryByRole('alertdialog', { name: 'No connection' })).toBeNull());
      await vi.waitFor(() => expect(document.body).not.toHaveFocus());
      // Pressed once more, or held.
      await fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    };

    // The action had the focus: now Cancel has it.
    ui.ask({ title: 'Suspend Jordan?', text: '', ok: 'Suspend', danger: true, run });
    const suspend = await view.findByRole('alertdialog', { name: 'Suspend Jordan?' });
    await drops(within(suspend).getByRole('button', { name: 'Suspend' }));
    expect(within(suspend).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    ui.confirmCancel();

    // The field with the word typed, where Enter confirms: now the dialog itself.
    ui.ask({ title: 'Restore backup?', text: '', ok: 'Restore', word: 'RESTORE', danger: true, run });
    const restore = await view.findByRole('alertdialog', { name: 'Restore backup?' });
    const field = within(restore).getByRole('textbox');
    await fireEvent.input(field, { target: { value: 'REST' } });
    await drops(field);
    expect(field).toHaveFocus();
    await fireEvent.input(field, { target: { value: 'RESTORE' } });
    await drops(field);
    expect(restore).toHaveFocus();
    expect(run).not.toHaveBeenCalled();
    ui.confirmCancel();
  });

  it('keeps the focus on "No connection" when the connection drops right after a confirmation opened', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET public/config': [{ body: CONFIG }, { body: CONFIG }],
    });
    await view.findByRole('navigation', { name: 'Administration' });
    const opener = view.getByRole('heading', { level: 1, name: 'Page heading' });
    opener.tabIndex = -1;
    opener.focus();
    ui.ask({ title: 'Suspend Jordan?', text: '', ok: 'Suspend', danger: true, run: () => {} });
    const dialog = await view.findByRole('alertdialog', { name: 'Suspend Jordan?' });
    // At once, before the dialog's own focus (60 ms) comes.
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    const retry = within(message).getByRole('button', { name: 'Try now' });
    await vi.waitFor(() => expect(retry).toHaveFocus());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(retry).toHaveFocus();
    // Back: the focus goes into the confirmation, which still waits, onto its Cancel.
    await fireEvent.click(retry);
    await vi.waitFor(() => expect(view.queryByRole('alertdialog', { name: 'No connection' })).toBeNull());
    await vi.waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    expect(ui.confirm?.title).toBe('Suspend Jordan?');
  });

  it('puts the focus into the confirmation after "No connection" also when the focus had been on the page’s body', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET public/config': [{ body: CONFIG }, { body: CONFIG }],
    });
    await view.findByRole('navigation', { name: 'Administration' });
    (document.activeElement as HTMLElement | null)?.blur();
    ui.ask({ title: 'Suspend Jordan?', text: '', ok: 'Suspend', danger: true, run: () => {} });
    const dialog = await view.findByRole('alertdialog', { name: 'Suspend Jordan?' });
    expect(document.activeElement).toBe(document.body);
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    // Past the dialog's own delayed focus, which leaves the focus on the message.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await fireEvent.click(within(message).getByRole('button', { name: 'Try now' }));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog', { name: 'No connection' })).toBeNull());
    await vi.waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  });

  it('draws the phone as this device in "No connection" on the phone', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', true);
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(message.querySelector('.end.here .tabler-icon-device-mobile')).not.toBeNull();
  });

  it('says "No connection" in German with the administration’s words', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'de', mode: 'light' } } }],
    });
    await view.findByRole('navigation', { name: 'Administration' });
    await vi.waitFor(() => expect(document.documentElement.lang).toBe('de'));
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'Keine Verbindung' });
    expect(message).toHaveTextContent('Die Administration erscheint wieder, sobald die Verbindung steht.');
    expect(message).toHaveTextContent('Es geht nichts verloren.');
  });

  it('shows a page’s dialog above the shell and closes it with Escape', async () => {
    const { view } = await shellAt('/hub/account/appearance');
    const close = vi.fn();
    const dialog = createRawSnippet((mobile: () => boolean) => ({
      render: () => `<div role="dialog" aria-label="More colors">${mobile() ? 'sheet' : 'popover'}</div>`,
    }));
    ui.pageDialog = () => ({ title: 'More colors', close, content: dialog, bare: true });
    expect(await view.findByRole('dialog', { name: 'More colors' })).toHaveTextContent('popover');
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
  });
});

describe('shell of settings and administration (mobile)', () => {
  it('shows the list of settings on its start: the account, the settings with what is set, the way home', async () => {
    const { view } = await shellAt('/hub/account', 'admin', true);
    expect(view.getByRole('heading', { level: 1, name: 'Account' })).toBeInTheDocument();
    expect(view.queryByText('Page heading')).toBeNull();
    expect(view.getAllByRole('main')).toHaveLength(1);
    // No redirect to the first page on mobile.
    expect(nav.goto).not.toHaveBeenCalledWith('/hub/account/profile', { replace: true });
    await fireEvent.click(view.getByRole('link', { name: /^Security/ }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account/security');
    await fireEvent.click(within(view.getByRole('main')).getByRole('link', { name: /^Alex Example/ }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account/profile');
    await vi.waitFor(() => expect(document.title).toBe('Account · Roedy Hub'));
    expect(view.getByRole('link', { name: 'Back to Start' })).toHaveAttribute('href', '/hub/start');
  });

  /** The phone's list of the account with what `GET auth/me` says (or does instead) and these settings. */
  async function accountList(me: Record<string, unknown> | (() => Promise<never>) | null, settings = {}) {
    const ME = { mfa_enabled: true, mfa_required: false, recovery_unused: 9, system_mail_configured: true };
    const answer = typeof me === 'function' ? me : me ? { body: { ...ME, ...me } } : { status: 500, body: {} };
    const { view } = await shellAt('/hub/account', 'user', true, {
      'GET auth/me': Array.from({ length: 3 }, () => answer),
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', ...settings } } }],
    });
    return within(view.getByRole('main'));
  }

  it.each([
    ['all is well', {}, {}, 'Multi-factor on', 'Bell on'],
    ['multi-factor is off', { mfa_enabled: false, recovery_unused: null }, {}, 'Multi-factor off', 'Bell on'],
    [
      'a second step is required',
      { mfa_enabled: false, mfa_required: true, recovery_unused: null },
      {},
      '! Second step required',
      'Bell on',
    ],
    ['two recovery codes are left', { recovery_unused: 2 }, {}, '! Only 2 recovery codes left', 'Bell on'],
    ['one recovery code is left', { recovery_unused: 1 }, {}, '! Only 1 recovery code left', 'Bell on'],
    ['no recovery code is left', { recovery_unused: 0 }, {}, '! No recovery codes left', 'Bell on'],
    ['the bell is off', {}, { bell: false }, 'Multi-factor on', 'Bell off'],
    ['quiet hours are on', {}, { quiet_hours: true }, 'Multi-factor on', 'Bell on · Quiet hours on'],
    [
      'the notifications are paused',
      {},
      { pause_until: '2099-01-05T11:00:00Z', time_format: '24h' },
      'Multi-factor on',
      'Paused until 12:00',
    ],
  ])('says on the list of settings when %s', async (_, me, settings, security, notifications) => {
    const list = await accountList(me, settings);
    // "!" stands for the mark: only a warning has it.
    const warn = security.startsWith('! ');
    const row = await list.findByRole('link', { name: `Security ${security.replace('! ', '')}` });
    expect(!!row.querySelector('.mark')).toBe(warn);
    const bell = await list.findByRole('link', { name: `Notifications ${notifications}` });
    expect(bell.querySelector('.mark')).toBeNull();
  });

  it('keeps the line of Security free until the account’s answer is there, and leaves it out without one', async () => {
    const waiting = await accountList(() => new Promise<never>(() => {}));
    const security = waiting.getByRole('link', { name: 'Security' });
    expect(security.querySelector('.sub')).toHaveAttribute('aria-hidden', 'true');
    cleanup();
    const failed = await accountList(null);
    await vi.waitFor(() => {
      expect(failed.getByRole('link', { name: 'Security' }).querySelector('.sub')).toBeNull();
    });
    // The other rows have what they say from the settings.
    expect(failed.getByRole('link', { name: 'Language & region English · Berlin' })).toBeInTheDocument();
  });

  it('shows the account’s photo on its card', async () => {
    const user = sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example', role: 'user' });
    const photo = '/api/v1/users/01J/avatar?v=1';
    const { view } = await shellAt('/hub/account', 'user', true, {
      'GET session': [{ body: { ...user, user: { ...user.user, avatar: { photo, color: null } } } }],
    });
    const card = within(view.getByRole('main')).getByRole('link', { name: 'Alex Example alex@example.com' });
    expect(card.querySelector('img')).toHaveAttribute('src', photo);
  });

  it('has no count next to "Updates" on the list of the administration without updates', async () => {
    const { view, calls } = await shellAt('/hub/admin', 'admin', true, {
      'GET admin/updates': [{ body: { available: 0 } }],
    });
    await vi.waitFor(() => expect(calls.some((c) => c.path === 'admin/updates')).toBe(true));
    const updates = await within(view.getByRole('main')).findByRole('link', {
      name: 'Updates Versions of the hub and its apps.',
    });
    expect(updates.querySelector('.badge')).toBeNull();
  });

  it('shows the list of the administration on its start: no account card, each page with what it is for', async () => {
    const { view } = await shellAt('/hub/admin', 'admin', true, { 'GET admin/updates': [{ body: { available: 1 } }] });
    expect(view.getByRole('heading', { level: 1, name: 'Administration' })).toBeInTheDocument();
    expect(view.getByRole('banner')).toHaveTextContent('Administration');
    const main = view.getByRole('main');
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(main.querySelector('.acct')).toBeNull();
    expect(within(main).queryByRole('link', { name: /Alex Example/ })).toBeNull();
    expect(within(main).getAllByRole('link')).toHaveLength(8);
    // The canvas's groups: "Directory" with Users and Apps, then "System".
    expect(Array.from(main.querySelectorAll('.glabel'), (label) => label.textContent.trim())).toEqual([
      'Directory',
      'System',
    ]);
    expect(within(main).getByRole('link', { name: /^Users/ })).toHaveTextContent('Create, edit, and suspend accounts.');
    expect(within(main).getByRole('link', { name: /^Security/ })).toHaveTextContent(
      'Sign-in rules that apply to every account.',
    );
    expect(await within(main).findByRole('link', { name: /^Updates.*1 update available$/ })).toBeInTheDocument();
    // No row is the current one, and no redirect to the first page on the phone.
    expect(main.querySelector('[aria-current]')).toBeNull();
    expect(nav.goto).not.toHaveBeenCalledWith('/hub/admin/users', { replace: true });
    await fireEvent.click(within(main).getByRole('link', { name: /^Maintenance/ }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/admin/maintenance');
    expect(view.getByRole('link', { name: 'Back to Start' })).toHaveAttribute('href', '/hub/start');
    await vi.waitFor(() => expect(document.title).toBe('Administration · Roedy Hub'));
  });

  it('shows a page’s dialog in a sheet, as high as it may get where the page says so', async () => {
    const { view } = await shellAt('/hub/admin/apps/hub', 'admin', true);
    const close = vi.fn();
    const dialog = createRawSnippet((mobile: () => boolean) => ({ render: () => `<p>${mobile() ? 'sheet' : ''}</p>` }));
    ui.pageDialog = () => ({ title: 'All licenses', close, content: dialog, tall: true });
    const sheet = await view.findByRole('dialog', { name: 'All licenses' });
    expect(sheet).toHaveTextContent('sheet');
    expect(sheet).toHaveClass('tall');
    ui.pageDialog = () => ({ title: 'Add app', close, content: dialog });
    expect(await view.findByRole('dialog', { name: 'Add app' })).not.toHaveClass('tall');
  });

  it('shows a page as its own screen, with Back named after the list it leads to', async () => {
    const { view } = await shellAt('/hub/admin/audit-log', 'admin', true);
    expect(within(view.getByRole('main')).getByText('Page heading')).toBeInTheDocument();
    expect(view.getByRole('banner')).toHaveTextContent('Audit log');
    expect(view.queryByRole('navigation')).toBeNull();
    expect(view.getByRole('main')).not.toHaveClass('m-panel');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Administration' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/admin');
  });

  it('leads back from a sub-page to the page it belongs to, and shows its name once the page gives it', async () => {
    const { view } = await shellAt('/hub/admin/apps/mail', 'admin', true);
    // Until the page knows its name the bar says where it belongs.
    expect(view.getByRole('banner')).toHaveTextContent('Apps');
    ui.pageName = () => 'Mail';
    await vi.waitFor(() => expect(view.getByRole('banner')).toHaveTextContent('Mail'));
    ui.pageName = () => '';
    await vi.waitFor(() => expect(view.getByRole('banner')).toHaveTextContent('Apps'));
    await fireEvent.click(view.getByRole('button', { name: 'Back: Apps' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/admin/apps');
    // A page itself keeps its label whatever is registered.
    ui.pageName = () => 'Mail';
    page.url = new URL('http://localhost/hub/admin/updates');
    await vi.waitFor(() => expect(view.getByRole('banner')).toHaveTextContent('Updates'));
  });

  it('shows the main action a page registers in the bar: hidden while disabled, busy with its own label', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', true);
    const bar = view.getByRole('banner');
    expect(bar.querySelector('.act')).toBeNull();
    const onclick = vi.fn();
    const action = { label: 'Invite', icon: 'ti-user-plus' as const, id: 'ad-invite', busyLabel: 'Sending …', onclick };
    ui.pageAction = () => action;
    const button = await view.findByRole('button', { name: 'Invite' });
    expect(button).toHaveAttribute('id', 'ad-invite');
    await fireEvent.click(button);
    expect(onclick).toHaveBeenCalledOnce();
    ui.pageAction = () => ({ ...action, busy: true });
    await fireEvent.click(await view.findByRole('button', { name: 'Sending …' }));
    expect(onclick).toHaveBeenCalledOnce();
    ui.pageAction = () => ({ ...action, disabled: true });
    await vi.waitFor(() => expect(bar.querySelector('.act')).toBeNull());
    // The list of pages has no action.
    ui.pageAction = () => action;
    await view.findByRole('button', { name: 'Invite' });
    page.url = new URL('http://localhost/hub/admin');
    await vi.waitFor(() => expect(view.getByRole('banner').querySelector('.act')).toBeNull());
  });

  it('keeps the settings’ words for Back and the list', async () => {
    const { view } = await shellAt('/hub/account/log', 'admin', true);
    expect(view.getByRole('banner')).toHaveTextContent('Log');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account');
  });

  it('shows "Access denied" with the way home to a user', async () => {
    const { view } = await shellAt('/hub/admin', 'user', true);
    expect(await view.findByRole('heading', { level: 1, name: 'Access denied' })).toBeInTheDocument();
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(view.getByRole('main')).toHaveClass('m-panel');
    // The frame has the bars: the main action stays in the panel.
    expect(within(view.getByRole('main')).getByRole('link', { name: 'Go to overview' })).toHaveClass('pill');
    expect(view.getByRole('banner')).toHaveTextContent('Administration');
    // Neither the list of pages nor a way to one.
    expect(view.queryByRole('link', { name: /^Users/ })).toBeNull();
    const back = view.getByRole('link', { name: 'Back to Start' });
    expect(back).toHaveAttribute('href', '/hub/start');
    await fireEvent.click(back);
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start');
  });

  it('asks in a sheet from the bottom on the phone, the action above Cancel', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', true);
    ui.ask({ title: 'Suspend Jordan?', text: 'Jordan is signed out.', ok: 'Suspend', danger: true, run: () => {} });
    const dialog = await view.findByRole('alertdialog', { name: 'Suspend Jordan?' });
    expect(view.container.querySelector('.layer.mob')).not.toBeNull();
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((b) => b.textContent.trim()),
    ).toEqual(['Suspend', 'Cancel']);
  });

  it('shows the account menu as a sheet, which Escape and another page close', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', true);
    ui.menu = 'account';
    const sheet = await view.findByRole('dialog', { name: 'Alex Example' });
    expect(within(sheet).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();
    ui.menu = 'account';
    await view.findByRole('dialog', { name: 'Alex Example' });
    page.url = new URL('http://localhost/hub/admin/banner');
    await vi.waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
  });
});

/** A navigation as SvelteKit reports it to `afterNavigate`: from `from` to the current address. */
function arrived(from: string, type = 'link', delta?: number) {
  for (const callback of nav.after)
    callback({ from: { url: new URL(`http://localhost${from}`) }, to: null, type, delta });
}

describe('shell across the breakpoint', () => {
  it('keeps an administration page mounted when the window crosses between desktop and mobile', async () => {
    const { view } = await shellAt('/hub/admin/email');
    const pageHeading = view.getByRole('heading', { level: 1, name: 'Page heading' });
    setPhone(true);
    await vi.waitFor(() => expect(view.queryByRole('navigation')).toBeNull());
    expect(view.getByRole('button', { name: 'Back: Administration' })).toBeInTheDocument();
    expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBe(pageHeading);
    setPhone(false);
    await vi.waitFor(() => expect(view.getByRole('navigation', { name: 'Administration' })).toBeInTheDocument());
    expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBe(pageHeading);
  });

  it('keeps a page of the account mounted when the window crosses between desktop and mobile', async () => {
    const { view } = await shellAt('/hub/account/general');
    const pageHeading = view.getByRole('heading', { level: 1, name: 'Page heading' });
    expect(view.getByRole('navigation', { name: 'Account' })).toBeInTheDocument();
    setPhone(true);
    // Mobile: "Back" to the area's list instead of header and navigation.
    await vi.waitFor(() => expect(view.queryByRole('navigation')).toBeNull());
    expect(view.getByRole('button', { name: 'Back: Account' })).toBeInTheDocument();
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBe(pageHeading);
    setPhone(false);
    await vi.waitFor(() => expect(view.getByRole('navigation', { name: 'Account' })).toBeInTheDocument());
    expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBe(pageHeading);
  });
});

describe('the account’s settings did not load', () => {
  type Routes = Parameters<typeof mockApi>[0];
  const FAILS = { status: 500, body: { error: 'internal' } };
  const LOST = () => Promise.reject(new TypeError('Failed to fetch'));
  const LOADS = { body: { version: 1, settings: { lang: 'en', mode: 'dark' } } };
  const TITLE = 'Couldn’t load your settings';

  /** A page of the settings: its heading as `SettingsPage` has it, and a control. */
  const settingsPage = createRawSnippet(() => ({
    render: () => '<div><h1 id="st-h1" tabindex="-1">Page heading</h1><button type="button">A setting</button></div>',
  }));

  /** The frame at `path` with these answers to `GET settings`, one after the other. */
  async function at(
    path: string,
    answers: Routes[string],
    opts: { phone?: boolean; more?: Routes; children?: Snippet } = {},
  ) {
    const role = path.startsWith('/hub/admin') ? 'admin' : 'user';
    const more = { 'GET settings': answers, ...opts.more };
    const { view, calls } = await shellAt(path, role, opts.phone, more, opts.children ?? settingsPage);
    const sent = (path: string, method = 'GET') => calls.filter((c) => c.path === path && c.method === method);
    return { view, main: within(view.getByRole('main')), sent, loads: () => sent('settings').length };
  }
  type View = Awaited<ReturnType<typeof at>>['view'];

  /** An answer that comes when the test says so. */
  const later = () => {
    const { promise, resolve } = Promise.withResolvers<{ status?: number; body: unknown }>();
    return { reply: () => promise, answer: resolve };
  };
  /** The device is in this time zone from now on. */
  const moveTo = (timeZone: string) =>
    vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
  const tryAgain = { name: 'Try again' };
  const pageHeading = { level: 1, name: 'Page heading' };

  it.each([
    ['notifications', 'Notifications', () => m.nav_notifications_desc()],
    ['appearance', 'Appearance', () => m.nav_appearance_desc()],
    ['language', 'Language & region', () => m.nav_language_desc()],
    ['general', 'General', () => m.nav_general_desc()],
  ])('shows no defaults on %s: the page’s heading, and says so with "Try again"', async (id, name, lead) => {
    const { main } = await at(`/hub/account/${id}`, [FAILS]);
    const card = await main.findByRole('region', { name: TITLE });
    expect(within(card).getByRole('alert')).toHaveTextContent(`${TITLE} That didn’t work. Please try again. Try again`);
    expect(main.getByRole('heading', { level: 1, name })).toHaveAttribute('id', 'st-h1');
    expect(main.getByText(lead())).toBeInTheDocument();
    expect(main.queryByRole('button', { name: 'A setting' })).toBeNull();
    // Nothing around it is busy, so that screen readers say it.
    expect(card.closest('[aria-busy="true"]')).toBeNull();
  });

  it.each(['/hub/account/profile', '/hub/account/security', '/hub/account/log', '/hub/admin/users', '/hub/start'])(
    'leaves %s as it is',
    async (path) => {
      const { main } = await at(path, [FAILS]);
      await vi.waitFor(() => expect(prefs.loaded).toBe(true));
      expect(main.getByRole('heading', pageHeading)).toBeInTheDocument();
      expect(main.queryByText(TITLE)).toBeNull();
    },
  );

  it('shows the page while they load, and the message once they fail, with the focus on its heading', async () => {
    const first = later();
    const { view, main } = await at('/hub/account/notifications', [first.reply]);
    main.getByRole('button', { name: 'A setting' }).focus();
    // Usable meanwhile, as everywhere: the change waits for the account's settings.
    prefs.set({ bell: false });
    const row = within(view.getByRole('navigation', { name: 'Account' })).getByRole('link', { name: /^Notifications/ });
    await vi.waitFor(() => expect(row).toHaveTextContent('Bell off'));
    expect(main.queryByText(TITLE)).toBeNull();
    first.answer(FAILS);
    expect(await main.findByRole('alert')).toHaveTextContent(TITLE);
    await vi.waitFor(() => expect(main.getByRole('heading', { level: 1, name: 'Notifications' })).toHaveFocus());
    // It came to nothing, and the sidebar no longer says so beside the message.
    expect(row).not.toHaveTextContent('Bell off');
  });

  it('tries again: the button stays, says so and keeps the focus until the page is there', async () => {
    const [second, third] = [later(), later()];
    const { main, loads } = await at('/hub/account/general', [FAILS, second.reply, third.reply]);
    const button = await main.findByRole('button', tryAgain);
    const alert = main.getByRole('alert');
    button.focus();
    await fireEvent.click(button);
    expect(button).toHaveTextContent('Loading …');
    expect(button).toHaveAttribute('aria-busy', 'true');
    // Once is enough.
    await fireEvent.click(button);
    expect(loads()).toBe(2);
    second.answer(FAILS);
    await vi.waitFor(() => expect(button).toHaveTextContent('Try again'));
    expect(main.getByRole('alert')).toBe(alert);
    expect(button).toHaveFocus();
    await fireEvent.click(button);
    third.answer(LOADS);
    await vi.waitFor(() => expect(main.getByRole('heading', pageHeading)).toHaveFocus());
    expect(main.queryByRole('alert')).toBeNull();
    expect(prefs.values.mode).toBe('dark');
  });

  it('gives the focus to the heading too when it was in a sheet of the page, which hangs on the body', async () => {
    const first = later();
    // As "Open the bell" does it on the phone: the sheet goes with its page.
    const sheet = document.createElement('div');
    const children = createRawSnippet(() => ({
      render: () => '<div><h1 id="st-h1" tabindex="-1">Page heading</h1></div>',
      setup: () => {
        sheet.innerHTML = '<button type="button">In the sheet</button>';
        document.body.append(sheet);
        return () => sheet.remove();
      },
    }));
    const { main } = await at('/hub/account/notifications', [first.reply], { phone: true, children });
    sheet.querySelector('button')!.focus();
    first.answer(FAILS);
    await main.findByRole('alert');
    expect(sheet.isConnected).toBe(false);
    await vi.waitFor(() => expect(main.getByRole('heading', { level: 1, name: 'Notifications' })).toHaveFocus());
  });

  it('leaves a focus alone that is outside the page', async () => {
    const second = later();
    const { view, main } = await at('/hub/account/general', [FAILS, second.reply]);
    await fireEvent.click(await main.findByRole('button', tryAgain));
    const link = within(view.getByRole('navigation', { name: 'Account' })).getByRole('link', { name: 'Profile' });
    link.focus();
    second.answer(LOADS);
    await main.findByRole('heading', pageHeading);
    expect(link).toHaveFocus();
  });

  it('takes no focus where there was none', async () => {
    const [first, second] = [later(), later()];
    const { main } = await at('/hub/account/general', [first.reply, second.reply]);
    first.answer(FAILS);
    await main.findByRole('alert');
    expect(document.body).toHaveFocus();
    const again = prefs.load();
    second.answer(LOADS);
    await again;
    await main.findByRole('heading', pageHeading);
    expect(document.body).toHaveFocus();
  });

  it('says it anew on the next page, without taking the focus', async () => {
    const { main } = await at('/hub/account/general', [FAILS]);
    const alert = await main.findByRole('alert');
    main.getByRole('button', tryAgain).focus();
    page.url = new URL('http://localhost/hub/account/language');
    expect(await main.findByRole('heading', { level: 1, name: 'Language & region' })).not.toHaveFocus();
    expect(main.getByRole('alert')).not.toBe(alert);
    // Profile does without them.
    page.url = new URL('http://localhost/hub/account/profile');
    expect(await main.findByRole('heading', pageHeading)).not.toHaveFocus();
  });

  it('leads to the sign-in, and from there back to the page, when the session has ended', async () => {
    const gone = { status: 401, body: { error: 'unauthorized' } };
    const { main } = await at('/hub/account/general', [FAILS, gone], {
      more: { 'GET session': [{ body: SESSION }, gone] },
    });
    await fireEvent.click(await main.findByRole('button', tryAgain));
    await vi.waitFor(() =>
      expect(nav.goto).toHaveBeenCalledWith('/login?next=%2Fhub%2Faccount%2Fgeneral', { replace: true }),
    );
    expect(session.authed).toBe(false);
  });

  it('comes back by itself once the hub answers again, the focus from "Try again" to the heading', async () => {
    const { view, main, loads } = await at('/hub/account/appearance', [FAILS, LOST, LOADS], {
      more: { 'GET public/config': [{ body: CONFIG }, { body: CONFIG }] },
    });
    const button = await main.findByRole('button', tryAgain);
    button.focus();
    await fireEvent.click(button);
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    const now = within(message).getByRole('button', { name: 'Try now' });
    await vi.waitFor(() => expect(now).toHaveFocus());
    expect(main.getByRole('alert')).toHaveTextContent(TITLE);
    await vi.waitFor(() => expect(button).toHaveTextContent('Try again'));
    await fireEvent.click(now);
    await vi.waitFor(() => expect(main.getByRole('heading', pageHeading)).toHaveFocus());
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(loads()).toBe(3);
  });

  it('gives the focus to the heading too when the connection is lost while they load', async () => {
    let lose = (): void => {};
    const first = () => new Promise<never>((_, reject) => (lose = () => reject(new TypeError('Failed to fetch'))));
    const { view, main } = await at('/hub/account/general', [first, LOADS], {
      more: { 'GET public/config': [{ body: CONFIG }, { body: CONFIG }] },
    });
    main.getByRole('button', { name: 'A setting' }).focus();
    lose();
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    const now = within(message).getByRole('button', { name: 'Try now' });
    await vi.waitFor(() => expect(now).toHaveFocus());
    // The message has nothing to give the focus back to: the control is gone.
    expect(await main.findByRole('alert')).toHaveTextContent(TITLE);
    expect(now).toHaveFocus();
    await fireEvent.click(now);
    await vi.waitFor(() => expect(main.getByRole('heading', pageHeading)).toHaveFocus());
  });

  it('loads them on every page once the hub answers again', async () => {
    const { loads } = await at('/hub/start', [LOST, LOADS], {
      more: { 'GET public/config': [{ body: CONFIG }, { body: CONFIG }] },
    });
    await vi.waitFor(() => expect(prefs.loaded).toBe(true));
    expect([prefs.remote, loads()]).toEqual([false, 1]);
    await api('GET', 'public/config');
    await started();
    expect(loads()).toBe(2);
  });

  /** The browser alone says "offline" and "online" again: no request without an answer, `network` hears nothing. */
  async function browserOffline(view: View) {
    window.dispatchEvent(new Event('offline'));
    await view.findByRole('alertdialog', { name: 'No connection' });
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
  }

  it.each<[string, Routes[string], string, number]>([
    ['are missing', [FAILS, LOADS], 'Europe/Berlin', 0],
    ['are there, but the device has another time zone by now', [LOADS, LOADS], 'Asia/Tokyo', 1],
  ])('loads them after an offline phase that only the browser reports when they %s', async (_, answers, zone, puts) => {
    const { view, main, sent, loads } = await at('/hub/account/general', answers, {
      more: { 'GET public/config': [{ body: CONFIG }, { body: CONFIG }] },
    });
    await vi.waitFor(() => expect(prefs.loaded).toBe(true));
    moveTo(zone);
    await browserOffline(view);
    await vi.waitFor(() => expect([loads(), prefs.loading, prefs.remote]).toEqual([2, false, true]));
    await prefs.settled();
    expect(sent('settings', 'PUT')).toHaveLength(puts);
    expect(await main.findByRole('heading', pageHeading)).toBeInTheDocument();
  });

  it('does not load them twice when their own answer is the one that brings the connection back', async () => {
    const second = later();
    const { view, main, loads } = await at('/hub/account/general', [FAILS, second.reply], {
      more: { 'GET auth/passkeys': [LOST] },
    });
    await fireEvent.click(await main.findByRole('button', tryAgain));
    await expect(api('GET', 'auth/passkeys')).rejects.toThrow();
    await view.findByRole('alertdialog', { name: 'No connection' });
    second.answer(LOADS);
    expect(await main.findByRole('heading', pageHeading)).toBeInTheDocument();
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(loads()).toBe(2);
  });

  /** The connection is lost – a request without an answer, and the hub is silent too – and back with the next answer. */
  async function lostAndBack() {
    await expect(api('GET', 'auth/passkeys')).rejects.toThrow();
    await api('GET', 'public/config');
  }

  it('reads them and the account once more after a lost connection, and reports a time zone the device has by now', async () => {
    const loaded = { body: { version: 1, settings: { lang: 'en', mode: 'dark', time_zone: 'Europe/Berlin' } } };
    const { sent, loads } = await at('/hub/start', [loaded, loaded, loaded], {
      more: {
        'GET public/config': Array.from({ length: 3 }, () => ({ body: CONFIG })),
        'GET auth/passkeys': [LOST, LOST],
      },
    });
    await started();
    const asked = () => [loads(), sent('session').length];
    const before = asked();
    /** `times` more of each than at the start: what the tab and the frame want of the settings comes with one answer. */
    const more = (times: number) => before.map((count) => count + times);
    await lostAndBack();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect([asked(), sent('settings', 'PUT')]).toEqual([more(1), []]);
    moveTo('Asia/Tokyo');
    await lostAndBack();
    await vi.waitFor(() => expect(sent('settings', 'PUT')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked()).toEqual(more(2));
    expect(sent('settings', 'PUT')[0]!.body).toEqual({ version: 1, settings: { time_zone: 'Asia/Tokyo' } });
  });

  it('loads them at once with each return of the connection, also with one right after the other', async () => {
    const { main, loads } = await at('/hub/account/general', [FAILS, LOST, LOADS], {
      more: {
        'GET public/config': Array.from({ length: 3 }, () => ({ body: CONFIG })),
        'GET auth/passkeys': [LOST, LOST],
      },
    });
    await main.findByRole('button', tryAgain);
    await lostAndBack();
    expect(loads()).toBe(2);
    await vi.waitFor(() => expect(network.offline).toBe(true));
    await api('GET', 'public/config');
    expect(loads()).toBe(3);
    expect(await main.findByRole('heading', pageHeading)).toBeInTheDocument();
  });

  /** From here on time passes only as the test says. */
  function stopClock() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    onTestFinished(() => {
      // A frame that jsdom still owes: left on this clock, no other would ever come.
      vi.runAllTimers();
      vi.useRealTimers();
    });
  }
  const every = (answer: Routes[string][number]) => Array.from({ length: 200 }, () => answer);

  /** A page as the administration's: its list loads again with the connection, and only the newest request counts. */
  function listPage() {
    const list = { asked: 0, shown: 0 };
    const load = async () => {
      const own = ++list.asked;
      await api('GET', 'users');
      if (own === list.asked) list.shown = own;
    };
    const children = createRawSnippet(() => ({
      render: () => '<h1 id="st-h1" tabindex="-1">Page heading</h1>',
      setup: () => {
        void load();
        return network.onReturn(() => void load());
      },
    }));
    // It takes longer than a request that the browser itself stops.
    const answer = () => new Promise<{ body: unknown }>((ok) => setTimeout(() => ok({ body: { users: [] } }), 20));
    return { list, children, more: { 'GET users': every(answer) } };
  }

  it('neither covers a page nor has it load again when only the settings get no answer', async () => {
    stopClock();
    const { list, children, more } = listPage();
    const { view, loads } = await at('/hub/admin/users', every(LOST), {
      children,
      more: { ...more, [ASKED]: every({ body: CONFIG }) },
    });
    await vi.advanceTimersByTimeAsync(20_000);
    // The hub is there: they went out once more, and that was it.
    expect({ list, loads: loads() }).toEqual({ list: { asked: 1, shown: 1 }, loads: 2 });
    expect(view.queryByRole('alertdialog')).toBeNull();
  });

  it('has a page load again once when the connection returns and only the settings get no answer then', async () => {
    stopClock();
    const { list, children, more } = listPage();
    const { loads } = await at('/hub/admin/users', [LOADS, ...every(LOST)], {
      children,
      more: {
        ...more,
        'GET public/config': [{ body: CONFIG }, { body: CONFIG }],
        'GET auth/passkeys': [LOST],
        // Silent at first, there again afterwards.
        [ASKED]: [LOST, ...every({ body: CONFIG })],
      },
    });
    await started();
    await vi.advanceTimersByTimeAsync(100);
    expect({ list, loads: loads() }).toEqual({ list: { asked: 1, shown: 1 }, loads: 1 });
    moveTo('Asia/Tokyo');
    await lostAndBack();
    await vi.advanceTimersByTimeAsync(20_000);
    expect({ list, loads: loads() }).toEqual({ list: { asked: 2, shown: 2 }, loads: 3 });
  });

  it('repeats a report of the time zone without an answer once with the connection, and with the tab', async () => {
    stopClock();
    const { sent, loads } = await at('/hub/account/general', every(LOADS), {
      more: {
        'PUT settings': every(LOST),
        'GET public/config': every({ body: CONFIG }),
        'GET auth/passkeys': every(LOST),
        // Silent when the connection is lost, there when only the report gets no answer.
        [ASKED]: [LOST, { body: CONFIG }, LOST, { body: CONFIG }, LOST, { body: CONFIG }],
      },
    });
    await started();
    moveTo('Asia/Tokyo');
    const reported = async (again: () => unknown) => {
      await again();
      await vi.advanceTimersByTimeAsync(20_000);
      return [loads(), sent('settings', 'PUT').length];
    };
    expect(await reported(lostAndBack)).toEqual([2, 1]);
    expect(await reported(lostAndBack)).toEqual([3, 2]);
    // From here on only read.
    expect(await reported(lostAndBack)).toEqual([4, 2]);
    expect(await reported(() => document.dispatchEvent(new Event('visibilitychange')))).toEqual([5, 3]);
  });

  it('comes to rest when the report of the time zone itself takes the hub away for a moment', async () => {
    stopClock();
    const { view, sent } = await at('/hub/account/general', every(LOADS), {
      // Silent after every report, there again a moment later.
      more: { 'PUT settings': every(LOST), 'GET public/config': every({ body: CONFIG }), [ASKED]: every(LOST) },
    });
    await started();
    moveTo('Asia/Tokyo');
    document.dispatchEvent(new Event('visibilitychange'));
    const covered = [];
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(1000);
      covered.push(!!view.queryByRole('alertdialog', { name: 'No connection' }));
      // The message's next attempt is answered.
      await api('GET', 'public/config');
    }
    expect(covered).toEqual([true, true, false, false]);
    expect(sent('settings', 'PUT')).toHaveLength(2);
  });

  it.each<[string, Routes[string], () => void, number]>([
    ['once more when the connection was lost', [LOST], forgetAccount, 3],
    ['not once more when the hub answered with an error', [FAILS], forgetAccount, 2],
    ['not twice when the frame, which knows the account, does it', [LOST], () => prefs.reset(), 3],
  ])('loads them after a sign-in: %s', async (_, answers, forget, expected) => {
    const next = later();
    const { loads } = await at('/hub/account/general', [LOADS, ...answers, next.reply], {
      more: { 'GET session': [{ body: SESSION }, { body: SESSION }] },
    });
    await started();
    forget();
    // The first answer after theirs is the account's: the connection is back before the frame knows it.
    expect(await loadSession()).toBe('in');
    expect(loads()).toBe(expected);
    next.answer(LOADS);
    await vi.waitFor(() => expect(prefs.loading).toBe(false));
    expect(prefs.remote).toBe(expected === 3);
  });

  it('does not load them a third time after a sign-in when only they get no answer', async () => {
    const { loads } = await at('/hub/account/general', [LOADS, ...every(LOST)], {
      more: { 'GET session': [{ body: SESSION }, { body: SESSION }], [ASKED]: every({ body: CONFIG }) },
    });
    await started();
    forgetAccount();
    expect(await loadSession()).toBe('in');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(loads()).toBe(3);
  });

  it('leads to the sign-in again when the session has ended by the time they load once more after it', async () => {
    const gone = { status: 401, body: { error: 'unauthorized' } };
    const { loads } = await at('/hub/account/general', [LOADS, LOST, gone], {
      more: { 'GET session': [{ body: SESSION }, { body: SESSION }, gone] },
    });
    await started();
    forgetAccount();
    expect(await loadSession()).toBe('in');
    nav.goto.mockClear();
    await vi.waitFor(() => expect(loads()).toBe(3));
    await vi.waitFor(() =>
      expect(nav.goto).toHaveBeenCalledWith('/login?next=%2Fhub%2Faccount%2Fgeneral', { replace: true }),
    );
    expect(session.authed).toBe(false);
  });

  it('loads the next account’s although a request of the previous one hangs, whose late 401 changes nothing', async () => {
    const NEXT = sessionOf({ id: '01K', email: 'jordan@example.com', name: 'Jordan Example' });
    const old = later();
    const { main, loads } = await at('/hub/account/general', [old.reply, FAILS, LOADS], {
      more: { 'GET session': [{ body: SESSION }, ...Array.from({ length: 3 }, () => ({ body: NEXT }))] },
    });
    // Another tab signed in a different account.
    await session.refreshUser();
    const button = await main.findByRole('button', tryAgain);
    old.answer({ status: 401, body: { error: 'unauthorized' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect([session.user?.id, main.getByRole('button', tryAgain)]).toEqual(['01K', button]);
    await fireEvent.click(button);
    expect(await main.findByRole('heading', pageHeading)).toBeInTheDocument();
    expect(loads()).toBe(3);
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it.each([
    ['at the start', false],
    ['once more after its sign-in', true],
  ])('leaves the next sign-in alone when what the account before asked for %s gets a 401', async (_, signedIn) => {
    const [old, user] = [later(), later()];
    const { sent } = await at('/hub/account/general', [...(signedIn ? [LOADS, LOST] : []), old.reply, FAILS], {
      more: { 'GET session': [{ body: SESSION }, ...(signedIn ? [{ body: SESSION }] : []), user.reply] },
    });
    if (signedIn) {
      await started();
      forgetAccount();
      expect(await loadSession()).toBe('in');
    }
    const asked = sent('session').length;
    forgetAccount();
    const signingIn = loadSession();
    // Its settings did not load, the account is on its way.
    await vi.waitFor(() => expect(sent('session')).toHaveLength(asked + 1));
    old.answer({ status: 401, body: { error: 'unauthorized' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    user.answer({ body: SESSION });
    expect(await signingIn).toBe('in');
    expect(sent('session')).toHaveLength(asked + 1);
  });

  it('says nothing of them on the phone’s list until they are there, and the rest as ever', async () => {
    const me = { mfa_enabled: true, mfa_required: false, recovery_unused: 9, system_mail_configured: true };
    const second = later();
    const { main } = await at('/hub/account', [FAILS, second.reply], {
      phone: true,
      more: { 'GET auth/me': Array.from({ length: 3 }, () => ({ body: me })) },
    });
    const names = () => main.getAllByRole('link').map((a) => a.textContent.trim().replace(/\s+/g, ' '));
    const without = ['Notifications', 'Log Last 90 days', 'Appearance', 'Language & region', 'General'];
    await vi.waitFor(() => expect(names().slice(-6)).toEqual(['Security Multi-factor on', ...without]));
    const again = prefs.load();
    await Promise.resolve();
    expect(names().slice(-6)).toEqual(['Security Multi-factor on', ...without]);
    second.answer(LOADS);
    await again;
    await vi.waitFor(() =>
      expect(names().slice(-5)).toEqual([
        'Notifications Bell on',
        'Log Last 90 days',
        'Appearance Dark',
        'Language & region English · Berlin',
        'General Undo for 5 s',
      ]),
    );
  });

  it('stays the same across the breakpoint, in German too', async () => {
    const de = { locale: 'de' } as const;
    prefs.set({ lang: 'de' });
    const { view, main } = await at('/hub/account/appearance', [FAILS]);
    const alert = await main.findByRole('alert');
    expect(alert).toHaveTextContent(
      `${m.settings_load_failed({}, de)} ${m.prof_load_failed_text({}, de)} ${m.prof_retry({}, de)}`,
    );
    expect(main.getByRole('heading', { level: 1, name: m.nav_appearance({}, de) })).toBeInTheDocument();
    setPhone(true);
    await vi.waitFor(() => expect(view.queryByRole('navigation')).toBeNull());
    expect(main.getByRole('alert')).toBe(alert);
    setPhone(false);
    await vi.waitFor(() => expect(view.getByRole('navigation')).toBeInTheDocument());
    expect(main.getByRole('alert')).toBe(alert);
  });
});

describe('shell of settings and administration (narrow desktop)', () => {
  it('shrinks the sidebar to the rail beside the panel; ≡ lays it over the page until a page is chosen', async () => {
    const { view } = await shellAt('/hub/account/security');
    setNarrow(true);
    const side = view.getByRole('navigation', { name: 'Account' });
    // ≡ in the header, before the entry's plate: it controls the sidebar.
    const toggle = await view.findByRole('button', { name: 'Expand sidebar' });
    expect(view.getByRole('banner').contains(toggle)).toBe(true);
    expect(toggle).toHaveAttribute('aria-controls', side.id);
    expect(toggle).toHaveAttribute('aria-keyshortcuts', '[');
    expect(within(side).queryByRole('button')).toBeNull();
    expect(side).toHaveClass('rail');
    expect(within(side).getByRole('link', { name: 'Security' })).toHaveAttribute('aria-current', 'page');
    // The page stays in its panel, in the one main.
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(within(view.getByRole('main')).getByRole('heading', { level: 1, name: 'Page heading' })).toBeInTheDocument();

    await fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAccessibleName('Collapse sidebar');
    // The scrim lies over the frame's body, under the header.
    const scrim = view.container.querySelector('.body > .scrim');
    expect(scrim).not.toBeNull();
    expect(view.getByRole('banner').contains(scrim)).toBe(false);
    await fireEvent.click(within(side).getByRole('link', { name: 'Appearance' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account/appearance');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Escape in it closes it, the focus back on ≡.
    await fireEvent.click(toggle);
    const profile = within(side).getByRole('link', { name: 'Profile' });
    profile.focus();
    await fireEvent.keyDown(profile, { key: 'Escape' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
    // Escape with the focus on ≡ closes it too.
    await fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
    expect(side).toHaveClass('rail');

    // Wider than the narrow desktop: the whole sidebar in its place again.
    await fireEvent.click(toggle);
    setNarrow(false);
    await vi.waitFor(() => expect(side).not.toHaveClass('rail'));
    expect(side).not.toHaveClass('open');
    expect(toggle).toHaveAccessibleName('Collapse sidebar');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(view.container.querySelector('.scrim')).toBeNull();
  });

  it('lays the sidebar over the page with "[" too, the focus going to the open page’s row', async () => {
    const { view } = await shellAt('/hub/account/profile');
    setNarrow(true);
    const side = view.getByRole('navigation', { name: 'Account' });
    await vi.waitFor(() => expect(side).toHaveClass('rail'));
    // The focus on a control the sidebar is about to cover: the sidebar takes it, as Roedy Mail's drawer.
    const under = document.body.appendChild(document.createElement('button'));
    onTestFinished(() => under.remove());
    under.focus();
    await fireEvent.keyDown(under, { key: '[' });
    expect(side).toHaveClass('open');
    const profile = within(side).getByRole('link', { name: 'Profile' });
    expect(profile).toHaveAttribute('aria-current', 'page');
    await vi.waitFor(() => expect(profile).toHaveFocus());
    // "[" again: the rail, the focus staying on the row's tile.
    await fireEvent.keyDown(profile, { key: '[' });
    expect(side).toHaveClass('rail');
    expect(profile).toHaveFocus();
  });

  it('closes an open menu when "[" lays the sidebar over the page, so Escape leaves nothing open', async () => {
    const { view } = await shellAt('/hub/account/profile');
    setNarrow(true);
    const side = view.getByRole('navigation', { name: 'Account' });
    await vi.waitFor(() => expect(side).toHaveClass('rail'));
    const avatar = view.getByRole('button', { name: 'Alex Example' });
    await fireEvent.click(avatar);
    const manage = within(view.getByRole('group', { name: 'Alex Example' })).getByRole('link', {
      name: 'Manage account',
    });
    manage.focus();
    // The focus leaves the menu for the sidebar: the menu goes, as on a click on ≡.
    await fireEvent.keyDown(manage, { key: '[' });
    expect(side).toHaveClass('open');
    expect(view.queryByRole('group', { name: 'Alex Example' })).toBeNull();
    expect(avatar).toHaveAttribute('aria-expanded', 'false');
    const profile = within(side).getByRole('link', { name: 'Profile' });
    await vi.waitFor(() => expect(profile).toHaveFocus());
    // Escape in the sidebar closes it, the focus on ≡ – and no menu stays behind.
    await fireEvent.keyDown(profile, { key: 'Escape' });
    expect(side).toHaveClass('rail');
    expect(view.getByRole('button', { name: 'Expand sidebar' })).toHaveFocus();
    expect(view.queryByRole('group', { name: 'Alex Example' })).toBeNull();
  });

  it.each([
    ['leaves the search the room of the brand’s name in a window under 760 px', 759, 'medium', true],
    ['shows the brand’s name from 760 px on', 760, 'medium', false],
    ['shows it there with a large font too', 760, 'large', false],
  ])('%s', async (_, width, font_size, plateOnly) => {
    const { view } = await shellAt('/hub/account/profile', 'user', false, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', font_size } } }],
    });
    setNarrow(true);
    await vi.waitFor(() => expect(document.documentElement.dataset.fontSize).toBe(font_size));
    const brand = within(view.getByRole('banner')).getByRole('link', { name: 'Roedy Account' });
    const name = within(brand).getByText('Roedy Account');
    expect(name).not.toHaveClass('sr-only');
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    await fireEvent(window, new Event('resize'));
    expect(name.classList.contains('sr-only')).toBe(plateOnly);
    // Out of sight it is the link's name all the same, and its tooltip.
    expect(brand).toHaveAccessibleName('Roedy Account');
    vi.useFakeTimers();
    onTestFinished(() => {
      ui.tip = null;
      vi.useRealTimers();
    });
    await fireEvent.pointerEnter(brand, { pointerType: 'mouse' });
    vi.runOnlyPendingTimers();
    expect(ui.tip?.text).toBe(plateOnly ? 'Roedy Account' : undefined);
  });

  it('shows the administration as the rail with the count on the tile of "Updates"', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin', false, {
      'GET admin/updates': [{ body: { available: 2 } }],
    });
    setNarrow(true);
    const side = view.getByRole('navigation', { name: 'Administration' });
    await vi.waitFor(() => expect(side).toHaveClass('rail'));
    const updates = await within(side).findByRole('link', { name: 'Updates 2 updates available' });
    expect(updates.querySelector('.badge')).toHaveTextContent('2');
    expect(side.querySelector('a[href="/hub/start"]')).toBeNull();
  });
});

describe('shell of settings and administration (≡ from 1000 px on)', () => {
  it('folds the sidebar into the rail and out again with ≡, the page moving with it', async () => {
    const { view } = await shellAt('/hub/account/security');
    const side = view.getByRole('navigation', { name: 'Account' });
    const toggle = view.getByRole('button', { name: 'Collapse sidebar' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(side).not.toHaveClass('rail');

    await fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName('Expand sidebar');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(side).toHaveClass('rail');
    expect(side.closest('.slot')).toHaveClass('folded');
    // Nothing lies over the page: no scrim, the page in its panel beside the rail.
    expect(view.container.querySelector('.scrim')).toBeNull();
    expect(within(view.getByRole('main')).getByRole('heading', { level: 1, name: 'Page heading' })).toBeInTheDocument();
    // Another page keeps it folded (for the session).
    await fireEvent.click(within(side).getByRole('link', { name: 'Appearance' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account/appearance');
    expect(side).toHaveClass('rail');

    await fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName('Collapse sidebar');
    expect(side).not.toHaveClass('rail');
    expect(side.closest('.slot')).not.toHaveClass('folded');
  });

  it('folds it with "[" – not while typing in a field, not with ⌘ or Ctrl alone; with AltGr or Option', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin');
    const side = view.getByRole('navigation', { name: 'Administration' });
    const field = document.body.appendChild(document.createElement('input'));
    onTestFinished(() => field.remove());
    await fireEvent.keyDown(field, { key: '[' });
    await fireEvent.keyDown(document.body, { key: '[', ctrlKey: true });
    await fireEvent.keyDown(document.body, { key: '[', metaKey: true });
    expect(side).not.toHaveClass('rail');
    const event = new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    await vi.waitFor(() => expect(side).toHaveClass('rail'));
    expect(event.defaultPrevented).toBe(true);
    const toggle = view.getByRole('button', { name: 'Expand sidebar' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Folding leaves the focus where it is: only the sidebar laid over the page (the narrow desktop) takes it.
    toggle.focus();
    await fireEvent.keyDown(toggle, { key: '[' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(side).not.toHaveClass('rail');
    expect(toggle).toHaveFocus();
    // German keyboards type "[" with AltGr+8 (Windows: Ctrl+Alt) or Option+5 (macOS: Alt), as in Roedy Mail.
    await fireEvent.keyDown(document.body, { key: '[', ctrlKey: true, altKey: true });
    expect(side).toHaveClass('rail');
    await fireEvent.keyDown(document.body, { key: '[', altKey: true });
    expect(side).not.toHaveClass('rail');
  });

  it('leaves "[" and "/" alone with the keyboard shortcuts turned off ("," is none) – ≡ still folds the sidebar', async () => {
    const { view } = await shellAt('/hub/admin/users', 'admin');
    prefs.values.shortcuts = false;
    const side = view.getByRole('navigation', { name: 'Administration' });
    nav.goto.mockClear();
    for (const key of ['[', ',', '/']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(side).not.toHaveClass('rail');
    expect(nav.goto).not.toHaveBeenCalled();
    expect(view.getByRole('combobox', { name: 'Search' })).not.toHaveFocus();
    await fireEvent.click(view.getByRole('button', { name: 'Collapse sidebar' }));
    expect(side).toHaveClass('rail');
  });

  it('has no ≡ where there is no sidebar: "Access denied", the phone', async () => {
    const denied = await shellAt('/hub/admin/users', 'user');
    expect(await denied.view.findByRole('heading', { level: 1, name: 'Access denied' })).toBeInTheDocument();
    expect(denied.view.queryByRole('button', { name: /sidebar/ })).toBeNull();
    // "[" does nothing there either.
    await fireEvent.keyDown(document.body, { key: '[' });
    expect(ui.sidebarFolded).toBe(false);
    denied.view.unmount();
    const phone = await shellAt('/hub/account/profile', 'admin', true);
    expect(phone.view.queryByRole('button', { name: /sidebar/ })).toBeNull();
    await fireEvent.keyDown(document.body, { key: '[' });
    expect(ui.sidebarFolded).toBe(false);
  });
});

describe('"Back" of the shell', () => {
  it('goes home through the history when the home page is the entry before', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const { view } = await shellAt('/hub/account', 'admin', true);
    arrived('/hub/start');
    await fireEvent.click(view.getByRole('link', { name: 'Back to Start' }));
    expect(back).toHaveBeenCalledOnce();
    expect(nav.goto).not.toHaveBeenCalled();
    // Another entry before: home as a new one.
    arrived('/hub/account/profile');
    await fireEvent.click(view.getByRole('link', { name: 'Back to Start' }));
    expect(back).toHaveBeenCalledOnce();
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start');
  });

  it('goes back in the history only to the entry before (without the Navigation API)', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const { view } = await shellAt('/hub/account/profile', 'admin', true);
    arrived('/hub/account');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(back).toHaveBeenCalledOnce();
    // `/hub/start` → `/hub/account/profile` → `/hub/account`, then browser Back: `/hub/account` now lies ahead, not before.
    nav.goto.mockClear();
    arrived('/hub/account', 'popstate', -1);
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(back).toHaveBeenCalledOnce();
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account');
  });

  it('does not take a replaced entry for the one before (without the Navigation API)', async () => {
    const browser = { length: 4, back: vi.fn() };
    vi.stubGlobal('history', browser);
    const { view } = await shellAt('/hub/account/profile', 'admin', true);
    // `/hub/start` → `/hub/account` (a new entry) → `/hub/account/profile` in its place (the desktop's redirect).
    arrived('/hub/start');
    arrived('/hub/account', 'goto');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(browser.back).not.toHaveBeenCalled();
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account');
    // Two entries back, then on to a new one: the two ahead are dropped, the history shrinks, the entry is new.
    arrived('/hub/start', 'popstate', -2);
    browser.length = 3;
    arrived('/hub/account');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(browser.back).toHaveBeenCalledOnce();
  });

  it('checks the entry before with the Navigation API', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const entries = (...paths: string[]) => paths.map((p) => ({ url: `http://localhost${p}` }));
    const navigation = {
      canGoBack: true,
      currentEntry: { index: 1 },
      entries: () => entries('/hub/start', '/hub/account/profile', '/hub/account'),
    };
    vi.stubGlobal('navigation', navigation);
    const { view } = await shellAt('/hub/account/profile', 'admin', true);
    arrived('/hub/account', 'popstate', -1);
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(back).not.toHaveBeenCalled();
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account');
    navigation.currentEntry = { index: 2 };
    navigation.entries = () => entries('/hub/start', '/hub/account', '/hub/account/profile');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(back).toHaveBeenCalledOnce();
  });
});

const APPS = [homeApp({ icon: '/api/v1/apps/mail/icon.svg', search: true })];

/** The home page of the layout (`/hub/start`), signed in, with `routes` for further answers. */
async function homeAt(phone: boolean, routes: Parameters<typeof mockApi>[0] = {}) {
  setPhone(phone);
  page.url = new URL('http://localhost/hub/start');
  const api = mockApi({
    'GET public/config': [{ body: CONFIG }],
    'GET session': [{ body: SESSION }],
    'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light' } } }],
    'GET apps': [{ body: { apps: APPS } }, { body: { apps: APPS } }],
    ...routes,
  });
  const view = render(Layout, { children: content });
  await view.findByText('Page content');
  return { view, ...api };
}

describe('header of the home page', () => {
  afterEach(() => {
    hubSearch.closeScreen();
    hubSearch.close();
    myApps.reset();
  });

  it('opens the search under its field, "/" focuses it, Escape closes it', async () => {
    const { view } = await homeAt(false, {
      'GET search/mail?q=quar': [{ body: { results: [], total: 0 } }],
    });
    const field = view.getByRole('combobox', { name: 'Search' });
    expect(field).toHaveAttribute('placeholder', 'Search everywhere …');
    expect(field).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.keyDown(document.body, { key: '/' });
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-expanded', 'true');
    expect(view.getByText('Search for apps, mail, events, people and settings.')).toBeInTheDocument();
    // The apps with a search are scopes.
    expect(await view.findByRole('radio', { name: 'Mail' })).toBeInTheDocument();
    await fireEvent.input(field, { target: { value: 'quar' } });
    expect(await view.findByText('No results for “quar”', {}, { timeout: 2000 })).toBeInTheDocument();
    await fireEvent.keyDown(field, { key: 'Escape' });
    expect(field).toHaveValue('');
    await fireEvent.keyDown(field, { key: 'Escape' });
    expect(field).toHaveAttribute('aria-expanded', 'false');
  });

  it('takes at most 200 characters in the search field', async () => {
    const { view } = await homeAt(false);
    const field = view.getByRole('combobox', { name: 'Search' });
    const kept = 'é'.repeat(200);
    await fireEvent.input(field, { target: { value: `${kept}more` } });
    expect(field).toHaveValue(kept);
    // Typing on at the limit changes nothing.
    await fireEvent.input(field, { target: { value: `${kept}x` } });
    expect(field).toHaveValue(kept);
    (field as HTMLInputElement).value = `é${kept}`;
    (field as HTMLInputElement).setSelectionRange(1, 1);
    await fireEvent.input(field);
    expect(field).toHaveValue(kept);
    expect((field as HTMLInputElement).selectionStart).toBe(0);
    await fireEvent.keyDown(field, { key: 'Escape' });
  });

  it('searches in one entry of the hub, with its logo, or in one app, with its icon', async () => {
    const { view } = await homeAt(false);
    const field = view.getByRole('combobox', { name: 'Search' });
    await fireEvent.focus(field);
    await view.findByRole('radio', { name: 'Mail' });
    const chips = view.getAllByRole('radio');
    // A user: no Admin.
    expect(chips.map((chip) => chip.textContent.trim())).toEqual(['Everywhere', 'Start', 'Account', 'Mail']);
    expect(chips.map((chip) => chip.querySelector('.app-icon')?.getAttribute('data-app') ?? null)).toEqual([
      null,
      'start',
      'account',
      null,
    ]);
    expect(chips.map((chip) => chip.querySelector('img')?.getAttribute('src') ?? null)).toEqual([
      null,
      null,
      null,
      '/api/v1/apps/mail/icon.svg',
    ]);
    expect(view.getByRole('button', { name: 'Search in: Everywhere' })).toBeInTheDocument();
    await fireEvent.click(chips[2]!);
    expect(view.getByRole('radio', { name: 'Account' })).toBeChecked();
    expect(view.getByRole('button', { name: 'Search in: Account' })).toBeInTheDocument();
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-expanded', 'true');
    // Only Account's pages, not its entry.
    await fireEvent.input(field, { target: { value: 'account' } });
    expect(view.queryByRole('group', { name: 'Apps' })).toBeNull();
    await fireEvent.input(field, { target: { value: 'password' } });
    expect(view.getAllByRole('option').map((hit) => hit.getAttribute('href'))).toEqual(['/hub/account/security']);
  });

  it('opens a page found by what is on it, then the search is empty and everywhere again', async () => {
    const { view } = await homeAt(false);
    const field = view.getByRole('combobox', { name: 'Search' });
    await fireEvent.focus(field);
    await fireEvent.click(view.getByRole('radio', { name: 'Account' }));
    await fireEvent.input(field, { target: { value: 'password' } });
    const hit = within(view.getByRole('group', { name: 'Account' })).getByRole('option');
    expect(hit).toHaveTextContent('Security');
    expect(hit).toHaveTextContent('Password, multi-factor, sessions');
    expect(hit).toHaveAttribute('href', '/hub/account/security');
    await fireEvent.keyDown(field, { key: 'Enter' });
    expect(nav.goto).toHaveBeenCalledExactlyOnceWith('/hub/account/security');
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(view.getByRole('button', { name: 'Search in: Everywhere' })).toBeInTheDocument();
  });

  it('only closes the search for the entry that is open', async () => {
    const { view } = await homeAt(false);
    const field = view.getByRole('combobox', { name: 'Search' });
    await fireEvent.focus(field);
    await fireEvent.input(field, { target: { value: 'start' } });
    const hit = view.getByRole('option', { name: /^Start/ });
    expect(hit).toHaveAttribute('aria-current', 'page');
    expect(hit.querySelector('.app-icon')).toHaveAttribute('data-app', 'start');
    await fireEvent.click(hit);
    expect(nav.goto).not.toHaveBeenCalled();
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(field).toHaveValue('start');
    expect(field).toHaveFocus();
  });

  it('starts every other page with an empty search', async () => {
    const { view } = await homeAt(false);
    const field = view.getByRole('combobox', { name: 'Search' });
    await fireEvent.focus(field);
    await fireEvent.click(view.getByRole('radio', { name: 'Start' }));
    expect(field).toHaveAttribute('placeholder', 'Search Start …');
    await fireEvent.input(field, { target: { value: 'mail' } });
    expect(view.getByRole('option', { name: /^Mail/ })).toBeInTheDocument();
    page.url = new URL('http://localhost/hub/account/profile');
    await vi.waitFor(() => expect(view.getByRole('combobox', { name: 'Search' })).toHaveValue(''));
    expect(view.getByRole('combobox', { name: 'Search' })).toHaveAttribute('aria-expanded', 'false');
    expect(view.getByRole('button', { name: 'Search in: Everywhere' })).toBeInTheDocument();
  });

  it('keeps the search open while the focus is in it: Tab leads to the scopes, Escape back to the field', async () => {
    const { view } = await homeAt(false);
    const field = view.getByRole('combobox', { name: 'Search' });
    field.focus();
    const open = () => field.getAttribute('aria-expanded');
    expect(await view.findByRole('radio', { name: 'Mail' })).toBeInTheDocument();
    await fireEvent.keyDown(field, { key: 'Tab' });
    expect(open()).toBe('true');
    // One tab stop, the chosen scope; the arrow keys move on and choose nothing yet. The hits are none.
    const tabStops = () =>
      [...view.container.querySelectorAll('.pop :is(a, button)')].filter((el) => el.getAttribute('tabindex') !== '-1');
    expect(tabStops()).toEqual([view.getByRole('radio', { name: 'Everywhere' })]);
    view.getByRole('radio', { name: 'Everywhere' }).focus();
    await fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(view.getByRole('radio', { name: 'Start' })).toHaveFocus();
    expect(view.getByRole('radio', { name: 'Everywhere' })).toBeChecked();
    expect(open()).toBe('true');
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(field).toHaveFocus();
    expect(open()).toBe('false');
    await fireEvent.input(field, { target: { value: 'security' } });
    expect(open()).toBe('true');
    expect(tabStops()).toEqual([view.getByRole('radio', { name: 'Everywhere' })]);
    // On to the next tool of the header: closed.
    view.getByRole('button', { name: 'Apps' }).focus();
    await vi.waitFor(() => expect(open()).toBe('false'));
    expect(view.getByRole('button', { name: 'Apps' })).toHaveFocus();
    expect(field).toHaveValue('security');
  });

  it('opens the apps menu with the hub’s entries first, a line, then the user’s apps', async () => {
    const { view } = await homeAt(false);
    await fireEvent.click(view.getByRole('button', { name: 'Apps' }));
    await vi.waitFor(() => expect(view.getAllByRole('menuitem')).toHaveLength(3));
    const items = view.getAllByRole('menuitem');
    // A user: Start (the open entry) and Account by their short names, no Admin.
    expect(items.map((i) => i.querySelector('.name')?.textContent?.trim())).toEqual(['Start', 'Account', 'Mail']);
    expect(items[0]).toHaveAttribute('aria-current', 'page');
    expect(items[0]!.querySelector('.tile .app-icon')).toHaveAttribute('data-app', 'start');
    // Account's logo in the shape of every tile, not the user's initials.
    expect(items[1]!.querySelector('.tile .app-icon')).toHaveAttribute('data-app', 'account');
    expect(items[1]!.querySelector('.tile')).not.toHaveTextContent('AE');
    expect(items[1]).toHaveAttribute('href', '/hub/account/profile');
    expect(view.getByRole('menu').querySelectorAll('[role="separator"]')).toHaveLength(1);
    await fireEvent.keyDown(items[0]!, { key: 'Escape' });
    expect(view.queryByRole('menu')).toBeNull();
    expect(view.getByRole('button', { name: 'Apps' })).toHaveFocus();
  });

  it('shows the entries of an app in the apps menu in its place', async () => {
    const apps = [...APPS, homeEntriesApp()];
    const { view } = await homeAt(false, { 'GET apps': [{ body: { apps } }, { body: { apps } }] });
    await fireEvent.click(view.getByRole('button', { name: 'Apps' }));
    await vi.waitFor(() => expect(view.getAllByRole('menuitem')).toHaveLength(6));
    const items = view.getAllByRole('menuitem');
    expect(items.map((i) => i.querySelector('.name')?.textContent?.trim())).toEqual([
      'Start',
      'Account',
      'Mail',
      'Mail',
      'Calendar',
      'Contacts',
    ]);
    expect(items[4]).toHaveAttribute('href', '/webmail/calendar');
    await fireEvent.keyDown(items[0]!, { key: 'Escape' });
    expect(view.queryByRole('menu')).toBeNull();
    expect(view.getByRole('button', { name: 'Apps' })).toHaveFocus();
  });

  it.each([
    ['its plate', false],
    ['its plate', true],
    ['its row in the sidebar', false],
    ['its tab', true],
  ] as const)('scrolls back to the top with %s instead of opening the page again (phone: %s)', async (which, phone) => {
    const { view } = await homeAt(phone);
    const scrollTo = vi.fn();
    Object.assign(view.getByRole('main'), { scrollTo });
    const control =
      which === 'its plate'
        ? within(view.getByRole('banner')).getByRole('button', { name: 'Roedy Start' })
        : which === 'its tab'
          ? within(view.getByRole('navigation', { name: 'Navigation' })).getByRole('button', { name: 'Dashboard' })
          : within(view.getByRole('navigation', { name: 'Roedy Start' })).getByRole('link', { name: 'Dashboard' });
    await fireEvent.click(control);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'smooth' });
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it('leaves "," to the apps: it opens the settings of the app that is open, the hub has none', async () => {
    await homeAt(false);
    nav.goto.mockClear();
    await fireEvent.keyDown(document.body, { key: ',' });
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it('shows the tab bar on the phone: Search opens the search screen; the avatar opens the account sheet', async () => {
    const { view } = await homeAt(true);
    const tabs = view.getByRole('navigation', { name: 'Navigation' });
    const names = within(tabs).getAllByRole('button');
    expect(names.map((tab) => tab.textContent.trim())).toEqual(['Dashboard', 'Notifications', 'Search', 'Apps']);
    expect(within(tabs).getByRole('button', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    await fireEvent.click(within(tabs).getByRole('button', { name: 'Search' }));
    const field = await view.findByRole('combobox', { name: 'Search' });
    expect(field).toHaveAttribute('placeholder', 'Search everywhere …');
    // Header, tab bar and page give way: the screen is the one main, with its heading.
    expect(view.queryByRole('banner')).toBeNull();
    expect(view.queryByRole('navigation', { name: 'Navigation' })).toBeNull();
    expect(view.queryByText('Page content')).toBeNull();
    expect(within(view.getByRole('main')).getByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await fireEvent.click(within(view.getByRole('banner')).getByRole('button', { name: 'Alex Example' }));
    const sheet = await view.findByRole('dialog', { name: 'Alex Example' });
    // A user: "Manage account" to Account's list of pages, no own "Settings" row and no administration.
    const account = within(sheet).getByRole('link', { name: 'Manage account' });
    expect(account).toHaveAttribute('href', '/hub/account');
    expect(within(sheet).queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(within(sheet).queryByRole('link', { name: 'Administration' })).toBeNull();
    await fireEvent.click(account);
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account');
  });

  it('searches on the phone with the same scopes and hits; Account and Admin open their lists of pages', async () => {
    const admin = { body: sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example', role: 'admin' }) };
    const { view } = await homeAt(true, { 'GET session': [admin] });
    const search = async (text: string) => {
      hubSearch.screen = true;
      const field = await view.findByRole('combobox', { name: 'Search' });
      await fireEvent.input(field, { target: { value: text } });
      return field;
    };
    const field = await search('ad');
    const scopes = view.getAllByRole('radio').map((chip) => chip.textContent.trim());
    expect(scopes.slice(0, 4)).toEqual(['Everywhere', 'Start', 'Account', 'Admin']);
    const hit = view.getByRole('option', { name: /^Admin/ });
    expect(hit).toHaveAttribute('href', '/hub/admin');
    expect(hit).toHaveTextContent('Users, apps, and system');
    await fireEvent.keyDown(field, { key: 'Enter' });
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/admin');
    // The screen gives way to the page.
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await search('account');
    expect(view.getByRole('option', { name: /^Account/ })).toHaveAttribute('href', '/hub/account');
    // Escape leaves the screen from a scope too.
    view.getByRole('radio', { name: 'Everywhere' }).focus();
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(view.queryByRole('combobox', { name: 'Search' })).toBeNull();
  });

  it('keeps the focus in the phone’s search when the account is read again, as after a change in another tab', async () => {
    const { view } = await homeAt(true, { 'GET session': [{ body: SESSION }, { body: SESSION }] });
    hubSearch.screen = true;
    const field = await view.findByRole('combobox', { name: 'Search' });
    await vi.waitFor(() => expect(field).toHaveFocus());
    const scope = view.getByRole('radio', { name: 'Start' });
    scope.focus();
    await session.refreshUser();
    await tick();
    expect(scope).toHaveFocus();
  });

  it('opens the areas on their lists of pages on the phone, on their first pages on the desktop', async () => {
    const admin = { body: sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example', role: 'admin' }) };
    const { view } = await homeAt(true, { 'GET session': [admin] });
    const rows = async () => {
      await fireEvent.click(within(view.getByRole('banner')).getByRole('button', { name: 'Alex Example' }));
      const links = ['Manage account', 'Administration'].map((name) => view.getByRole('link', { name }));
      const to = links.map((link) => link.getAttribute('href'));
      await fireEvent.click(links[1]!);
      expect(nav.goto).toHaveBeenLastCalledWith(to[1]);
      return to;
    };
    expect(await rows()).toEqual(['/hub/account', '/hub/admin']);
    setPhone(false);
    await vi.waitFor(() => expect(view.queryByRole('navigation', { name: 'Navigation' })).toBeNull());
    expect(await rows()).toEqual(['/hub/account/profile', '/hub/admin/users']);
    await fireEvent.click(view.getByRole('button', { name: 'Apps' }));
    const entries = ['Account', 'Admin'].map((name) => view.getByRole('menuitem', { name }).getAttribute('href'));
    expect(entries).toEqual(['/hub/account/profile', '/hub/admin/users']);
    await fireEvent.keyDown(view.getByRole('menuitem', { name: 'Admin' }), { key: 'Escape' });
  });
});

/** The newest notifications as the hub sends them: `unread` of them unread. */
const notificationsBody = (unread: number) => ({
  notifications: Array.from({ length: 3 }, (_, i) => ({
    id: `N${i}`,
    app: null,
    topic: 'security',
    title: `Notification ${i}`,
    body: null,
    link: null,
    created_at: new Date().toISOString(),
    read: i >= unread,
  })),
  unread,
  more: false,
});

describe('frame of the hub’s own pages', () => {
  const unread = (n: number) => ({ 'GET notifications?limit=30': [{ body: notificationsBody(n) }] });
  afterEach(() => {
    hubSearch.closeScreen();
    myApps.reset();
  });

  it('lists the dashboard and Notifications in the sidebar, with the number of unread ones', async () => {
    const { view } = await homeAt(false, unread(2));
    const side = view.getByRole('navigation', { name: 'Roedy Start' });
    const bell = await within(side).findByRole('link', { name: 'Notifications 2 unread' });
    expect(bell.querySelector('.badge')).toHaveTextContent(/^2$/);
    expect(bell).toHaveAttribute('href', '/hub/start/notifications');
    const dashboard = within(side).getByRole('link', { name: 'Dashboard' });
    expect(dashboard).toHaveAttribute('href', '/hub/start');
    expect(dashboard).toHaveAttribute('aria-current', 'page');
    expect(within(side).getAllByRole('link')).toHaveLength(2);
    // One group without a label, and the page on the panel beside it.
    expect(side.querySelector('.glabel')).toBeNull();
    expect(view.getByRole('main')).toHaveClass('st-panel');
    expect(view.queryByRole('navigation', { name: 'Navigation' })).toBeNull();

    await fireEvent.click(bell);
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start/notifications');
    page.url = new URL('http://localhost/hub/start/notifications');
    await vi.waitFor(() => expect(document.title).toBe('Notifications · Start · Roedy Hub'));
    expect(bell).toHaveAttribute('aria-current', 'page');
    expect(dashboard).not.toHaveAttribute('aria-current');
    // The plate stays Start's, and leads home from here.
    await fireEvent.click(within(view.getByRole('banner')).getByRole('button', { name: 'Roedy Start' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start');
  });

  it('counts nothing without unread ones', async () => {
    const { view, calls } = await homeAt(false, unread(0));
    await vi.waitFor(() => expect(calls.some((c) => c.path === 'notifications?limit=30')).toBe(true));
    const side = view.getByRole('navigation', { name: 'Roedy Start' });
    await vi.waitFor(() => expect(inbox.view.kind).toBe('ready'));
    expect(within(side).getByRole('link', { name: 'Notifications' }).querySelector('.badge')).toBeNull();
    // The bell in the header and the sidebar share the one list.
    expect(calls.filter((c) => c.path.startsWith('notifications'))).toHaveLength(1);
  });

  it('folds the sidebar by ≡ and "[", and names the count in the rail’s tooltip', async () => {
    const { view } = await homeAt(false, unread(1));
    const side = view.getByRole('navigation', { name: 'Roedy Start' });
    const toggle = view.getByRole('button', { name: 'Collapse sidebar' });
    expect(toggle).toHaveAttribute('aria-controls', side.id);
    await fireEvent.click(toggle);
    expect(side).toHaveClass('rail');
    await fireEvent.keyDown(document.body, { key: '[' });
    expect(side).not.toHaveClass('rail');
    await fireEvent.keyDown(document.body, { key: '[' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    const bell = within(side).getByRole('link', { name: 'Notifications 1 unread' });
    await fireEvent.pointerEnter(bell, { pointerType: 'mouse' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(ui.tip?.text).toBe('Notifications · 1 unread');
  });

  it('is the rail on the narrow desktop, which ≡ lays over the page', async () => {
    const { view } = await homeAt(false, unread(1));
    setNarrow(true);
    const side = view.getByRole('navigation', { name: 'Roedy Start' });
    await vi.waitFor(() => expect(side).toHaveClass('rail'));
    await fireEvent.click(view.getByRole('button', { name: 'Expand sidebar' }));
    expect(side).toHaveClass('open');
  });

  it('puts the phone’s page on a panel over the tabs, Notifications with the number of unread ones', async () => {
    const { view } = await homeAt(true, unread(3));
    expect(view.getByRole('main')).toHaveClass('hub-panel');
    expect(view.queryByRole('navigation', { name: 'Roedy Start' })).toBeNull();
    const tabs = view.getByRole('navigation', { name: 'Navigation' });
    const bell = await within(tabs).findByRole('button', { name: 'Notifications 3 unread' });
    await fireEvent.click(bell);
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/start/notifications');
    page.url = new URL('http://localhost/hub/start/notifications');
    await vi.waitFor(() => expect(bell).toHaveAttribute('aria-current', 'page'));
    expect(within(tabs).getByRole('button', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
    // "/" opens the search here as on the dashboard; the number comes back with the tabs.
    await fireEvent.keyDown(document.body, { key: '/' });
    expect(await view.findByRole('combobox', { name: 'Search' })).toBeInTheDocument();
    expect(view.getByRole('main')).not.toHaveClass('hub-panel');
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(await view.findByRole('button', { name: 'Notifications 3 unread' })).toBeInTheDocument();
  });

  it('leaves "/" alone on the phone too with the keyboard shortcuts turned off', async () => {
    const { view } = await homeAt(true, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', shortcuts: false } } }],
    });
    await started();
    // Not taken from the page (`true`: nothing prevented the key), and the search screen stays closed.
    expect(await fireEvent.keyDown(document.body, { key: '/' })).toBe(true);
    expect(view.queryByRole('combobox', { name: 'Search' })).toBeNull();
    expect(view.getByRole('main')).toHaveClass('hub-panel');
  });

  it('leads to Notifications from the phone’s bell, which opens no sheet there', async () => {
    const { view, calls } = await homeAt(true, unread(3));
    const header = view.getByRole('banner');
    const bell = await within(header).findByRole('link', { name: 'Notifications, 3 unread' });
    expect(bell.querySelector('.badge')).toHaveTextContent(/^3$/);
    expect(bell).toHaveAttribute('href', '/hub/start/notifications');
    expect(bell).not.toHaveAttribute('aria-current');
    expect(bell).not.toHaveAttribute('aria-haspopup');
    expect(view.container.querySelector('roedy-notification-bell')).toBeNull();
    // The number is the tab's: asked for once.
    expect(calls.filter((c) => c.path.startsWith('notifications'))).toHaveLength(1);

    // A new tab is the browser's.
    const tab = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    addEventListener('click', (event) => event.preventDefault(), { once: true });
    bell.dispatchEvent(tab);
    expect(nav.goto).not.toHaveBeenCalled();
    await fireEvent.click(bell);
    expect(nav.goto).toHaveBeenCalledExactlyOnceWith('/hub/start/notifications');
    page.url = new URL('http://localhost/hub/start/notifications');
    await vi.waitFor(() => expect(bell).toHaveAttribute('aria-current', 'page'));
    // The page that is open goes back to its top, as from its tab.
    const scrollTo = vi.fn();
    Object.assign(view.getByRole('main'), { scrollTo });
    await fireEvent.click(bell);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'smooth' });
    expect(nav.goto).toHaveBeenCalledOnce();
    expect(view.queryByRole('dialog')).toBeNull();

    // The desktop's header has the bell with its panel.
    setPhone(false);
    await vi.waitFor(() => expect(view.container.querySelector('header roedy-notification-bell')).not.toBeNull());
    expect(within(view.getByRole('banner')).queryByRole('link', { name: /^Notifications/ })).toBeNull();
  });

  it('counts on the phone’s bell up to 99 and says politely what arrives, also when it reads the same again', async () => {
    const list = notificationsBody(0);
    // Later than every one of the list, whose times can differ by a millisecond: what is older does not count as new.
    const created_at = new Date(Date.now() + 1000).toISOString();
    const sent = (id: string) => ({ ...list.notifications[0]!, id, title: 'New email', created_at, read: false });
    const body = (ids: string, count: number) => ({
      body: { notifications: [...[...ids].map(sent), ...list.notifications], unread: count, more: false },
    });
    const { view } = await homeAt(true, {
      'GET notifications?limit=30': [body('', 0), body('A', 1), body('BA', 2), body('DCBA', 99), body('FEDCBA', 100)],
    });
    const header = view.getByRole('banner');
    const status = within(header).getByRole('status');
    await vi.waitFor(() => expect(inbox.view.kind).toBe('ready'));
    const bell = within(header).getByRole('link', { name: 'Notifications' });
    expect(bell.querySelector('.badge')).toBeNull();
    expect(status.textContent).toBe('');
    // A screen reader says what changes in the region: the same words only if they are put there anew.
    const said: string[] = [];
    const observer = new MutationObserver(() => said.push(status.textContent));
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    onTestFinished(() => observer.disconnect());
    for (const [count, badge, text] of [
      [1, '1', 'New notification: New email'],
      [2, '2', 'New notification: New email'],
      [99, '99', '2 new notifications'],
      [100, '99+', '2 new notifications'],
    ] as const) {
      said.length = 0;
      await inbox.refresh();
      await vi.waitFor(() => expect(said).toEqual([text]));
      expect(bell).toHaveAccessibleName(`Notifications, ${count} unread`);
      expect(bell.querySelector('.badge')!.textContent).toBe(badge);
    }
  });

  it.each(['admin', 'user'] as const)('opens the app switcher as a sheet with the tab Apps (%s)', async (role) => {
    const { view, calls } = await homeAt(true, {
      'GET session': [{ body: sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example', role }) }],
      'GET apps': [{ body: { apps: [...APPS, homeEntriesApp()] } }],
    });
    const tabs = view.getByRole('navigation', { name: 'Navigation' });
    const apps = within(tabs).getByRole('button', { name: 'Apps' });
    await fireEvent.click(apps);
    const sheet = await view.findByRole('dialog', { name: 'Apps' });
    // It loads the apps, as the desktop's menu; meanwhile Apps is the one current tab.
    await within(sheet).findByRole('link', { name: 'Calendar' });
    expect(calls.filter((c) => c.path === 'apps')).toHaveLength(1);
    expect(tabs.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(apps).toHaveAttribute('aria-current', 'page');
    const links = within(sheet).getAllByRole('link');
    expect(links.map((link) => [link.querySelector('.name')?.textContent, link.getAttribute('href')])).toEqual([
      ['Start', '/hub/start'],
      ['Account', '/hub/account'],
      ...(role === 'admin' ? [['Admin', '/hub/admin']] : []),
      ['Mail', '/mail/'],
      ['Mail', '/webmail/mail'],
      ['Calendar', '/webmail/calendar'],
      ['Contacts', '/webmail/contacts'],
    ]);
    expect(links[0]).toHaveAttribute('aria-current', 'page');
    // The open entry only closes it.
    await fireEvent.click(links[0]!);
    await vi.waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
    expect(nav.goto).not.toHaveBeenCalled();
    expect(within(tabs).getByRole('button', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    // Another one opens its page and closes it.
    await fireEvent.click(apps);
    await fireEvent.click(
      within(await view.findByRole('dialog', { name: 'Apps' })).getByRole('link', { name: 'Account' }),
    );
    expect(nav.goto).toHaveBeenLastCalledWith('/hub/account');
    await vi.waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
  });

  it('forgets the notifications of the account that signs out', async () => {
    await homeAt(false, unread(2));
    await vi.waitFor(() => expect(inbox.unread).toBe(2));
    inbox.filter = 'unread';
    forgetAccount();
    expect(inbox.unread).toBe(0);
    expect(inbox.view.kind).toBe('loading');
    expect(inbox.filter).toBe('all');
  });
});

describe('accent of the area', () => {
  afterEach(() => {
    applyAccent(document.documentElement, null);
  });

  it.each([
    ['/hub/start', true, START],
    ['/hub/start/notifications', true, START],
    ['/login', false, HUB],
    ['/login/reset', false, HUB],
    ['/invite/abc', false, HUB],
    ['/confirm-email', false, HUB],
    ['/hub/account/profile', true, ACCOUNT],
    ['/hub/account/appearance', true, ACCOUNT],
    ['/hub/admin/users', 'admin', ADMIN],
  ] as const)('gives %s its fixed colour, whatever the account stored', async (path, signedIn, accent) => {
    const { view } = renderAt(path, signedIn);
    // Set with the layout itself, before anything is loaded or painted.
    expect(accentOn()).toEqual(accent);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await prefs.settled();
    // The account's stored accent (`sage`) changes nothing.
    expect(accentOn()).toEqual(accent);
  });

  it('is apricot on the setup', async () => {
    renderAt('/setup', false, { setup_required: true });
    expect(accentOn()).toEqual(HUB);
    await vi.waitFor(() => expect(session.status).toBe('ready'));
    expect(accentOn()).toEqual(HUB);
  });

  it('takes no accent from the copy of the settings in the browser, before the first paint or later', async () => {
    // What an earlier version stored: a named accent or a custom colour.
    for (const stored of ['rose', '#3a7bd5']) {
      localStorage.setItem('roedy.hub.prefs', JSON.stringify({ theme: 'dark', accent: stored }));
      prefs.reset();
      const { view } = renderAt('/login', false);
      expect(accentOn()).toEqual(HUB);
      expect(await view.findByText('Page content')).toBeInTheDocument();
      expect(document.documentElement.dataset.mode).toBe('dark');
      expect(accentOn()).toEqual(HUB);
      expect(Object.hasOwn(prefs.values, 'accent')).toBe(false);
      view.unmount();
    }
  });

  it('follows the address from area to area, and leaves nothing of the colour before: Start’s shares', async () => {
    const { view } = renderAt('/hub/start', 'admin');
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(accentOn()).toEqual(START);
    page.url = new URL('http://localhost/hub/account/profile');
    await vi.waitFor(() => expect(accentOn()).toEqual(ACCOUNT));
    page.url = new URL('http://localhost/hub/admin/users');
    await vi.waitFor(() => expect(accentOn()).toEqual(ADMIN));
    page.url = new URL('http://localhost/hub/start');
    await vi.waitFor(() => expect(accentOn()).toEqual(START));
  });

  it('shows the pages in place of an area’s page in the hub’s apricot: "Access denied", an error, maintenance', async () => {
    const denied = renderAt('/hub/admin/users', true);
    expect(await denied.view.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    await vi.waitFor(() => expect(accentOn()).toEqual(HUB));
    denied.view.unmount();

    page.status = 404;
    page.error = { message: 'Not Found' };
    const missing = renderAt('/hub/account/nowhere', true);
    await vi.waitFor(() => expect(session.status).toBe('ready'));
    expect(accentOn()).toEqual(HUB);
    missing.view.unmount();
    page.status = 200;
    page.error = null;

    const down = renderAt('/hub/account/profile', true, {}, { 'GET public/config': [{ status: 503, body: {} }] });
    await vi.waitFor(() => expect(session.status).toBe('error'));
    await vi.waitFor(() => expect(accentOn()).toEqual(HUB));
    down.view.unmount();
  });
});
