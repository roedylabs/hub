import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { hubSearch } from '#lib/state/search.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { network, ui } from '@roedy/ui';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { page } from '#lib/test/page.svelte.ts';
import { sessionOf } from '#lib/test/session.ts';
import { setNarrow, setPhone } from '#lib/test/signed-in.ts';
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

/** `public/config` as the server sends it: with the organization's name and branding, which the pages leave aside. */
const CONFIG = {
  name: 'Example Org',
  branding: { kind: 'initial', letter: 'E', color: 'rose', tilt: false },
  org: { email: null, privacy: null },
  setup_required: false,
} as PublicConfig;
const SESSION = sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example' });

const content = createRawSnippet(() => ({ render: () => '<p>Page content</p>' }));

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
  ui.reset();
  // What a test's requests showed about the connection does not carry over to the next.
  network.epoch++;
  network.reached = new Map();
  page.url = new URL('http://localhost/');
  page.status = 200;
  page.error = null;
  document.head.querySelector('meta[name="roedy-error"]')?.remove();
});

/** The layout at `path` with the public configuration and, if given, a session. */
function renderAt(
  path: string,
  signedIn: boolean | 'admin',
  config: Partial<PublicConfig> = {},
  extra: Parameters<typeof mockApi>[0] = {},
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
  return { view: render(Layout, { children: content }), ...api };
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
  it('sends everything to the setup while no administrator exists', async () => {
    const { view, calls } = renderAt('/login', false, { setup_required: true });
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/setup', { replace: true }));
    expect(view.queryByText('Page content')).toBeNull();
    // Without an administrator nobody can be signed in.
    expect(calls.map((c) => c.path)).toEqual(['public/config']);
  });

  it('treats a session whose recovery codes are unconfirmed as signed out, without browser storage', async () => {
    const { calls } = renderAt(
      '/',
      false,
      {},
      { 'GET session': [{ status: 401, body: { error: 'codes_unconfirmed' } }] },
    );
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true }));
    expect(session.authed).toBe(false);
    // The server ends that session itself; signing out here would end another tab's required setup.
    expect(calls.some((c) => c.path === 'auth/logout')).toBe(false);
  });

  it('sends guests from the home page to the sign-in, without `next` for `/`', async () => {
    renderAt('/', false);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true }));
  });

  it('sends guests from the account pages to the sign-in with the whole address as `next`', async () => {
    renderAt('/settings/security?tab=2#apps', false);
    await vi.waitFor(() =>
      expect(nav.goto).toHaveBeenCalledWith('/login?next=%2Fsettings%2Fsecurity%3Ftab%3D2%23apps', { replace: true }),
    );
  });

  it.each(['/login', '/login/forgot', '/invite/tok', '/confirm-email?token=tok'])(
    'shows the guest page %s without sign-in',
    async (path) => {
      const { view } = renderAt(path, false);
      expect(await view.findByText('Page content')).toBeInTheDocument();
      expect(nav.goto).not.toHaveBeenCalled();
    },
  );

  it('leads the signed-in sign-in on to the hub page in `next`', async () => {
    renderAt('/login?next=%2Fsettings', true);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/settings', { replace: true }));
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
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/', { replace: true }));
  });

  it('loads the settings of a signed-in account and applies theme and language', async () => {
    const { view, calls } = renderAt('/', true);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await vi.waitFor(() => expect(document.documentElement.dataset.mode).toBe('dark'));
    // The stored accent of the account (`sage`) is not read: the home page is the hub's apricot.
    expect(document.documentElement.dataset.accent).toBe('apricot');
    expect(document.documentElement.lang).toBe('en');
    // The notice bar and the bell ask for themselves.
    expect(calls.map((c) => c.path).filter((path) => path !== 'notices' && !path.startsWith('notifications'))).toEqual([
      'public/config',
      'session',
      'settings',
    ]);
    expect(document.title).toBe('Roedy Hub');
    // The apps read the shared settings before their first request.
    const shared = JSON.parse(localStorage.getItem('roedy.hub.prefs') ?? '{}') as Record<string, unknown>;
    expect(shared).toMatchObject({ theme: 'dark', language: 'en', font_size: 'medium', date_format: 'iso' });
    // No accent among them: every app has its own colour.
    expect(Object.keys(shared)).not.toContain('accent');
    // Font size, density and animations on `<html>`.
    expect(document.documentElement.dataset).toMatchObject({ fontSize: 'medium', density: 'normal' });
  });

  it.each([
    ['/login', false],
    ['/', true],
    ['/settings/profile', true],
  ] as const)('puts the notice bar on top of %s', async (path, signedIn) => {
    const { view } = renderAt(path, signedIn);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(view.container.querySelector('roedy-notice-bar')).not.toBeNull();
  });

  it('shows a signed-in account without administrator rights only the maintenance page', async () => {
    const maintenance = {
      message: { en: 'Moving to a new server.', de: 'Umzug auf einen neuen Server.' },
      until: null,
      manage: null,
    };
    const org = { ...CONFIG.org, email: 'support@example.com', privacy: 'https://example.com/privacy' };
    const { view, calls } = renderAt(
      '/settings/profile',
      true,
      { maintenance, org },
      { 'GET notices': [{ body: { maintenance, banner: NOTICE_BANNER } }] },
    );
    expect(await view.findByRole('heading', { name: 'Down for maintenance' })).toBeInTheDocument();
    expect(view.getByText('Moving to a new server.')).toBeInTheDocument();
    // The hub's brand beside the kicker, never the organization's, and "Contact support" with its address – no links
    // under the card; "Sign out" beside "Try again".
    const card = view.getByRole('main');
    expect(within(card).getByText('Roedy Hub')).toHaveClass('name');
    expect(card.querySelector('.brand .logo .app-icon')).toHaveAttribute('data-app', 'hub');
    expect(view.queryByText('Example Org')).toBeNull();
    expect(within(card).getByText('Maintenance')).toHaveClass('kicker');
    expect(within(card).getByRole('link', { name: 'Contact support' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^mailto:support@example\.com\?/),
    );
    expect(view.queryByRole('contentinfo')).toBeNull();
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Go to overview' })).toBeNull();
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
    const { view, calls } = renderAt('/', true);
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
      '/',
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
    // … but not once the settings show their own bar, which has shown nothing of the kind.
    page.url = new URL('http://localhost/settings/profile');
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
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', accent: null } } }],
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
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', accent: null } } }],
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
    page.url = new URL('http://localhost/');
    expect(await view.findByRole('heading', { name: 'Down for maintenance' })).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(configs()).toBe(2);
    vi.useRealTimers();
  });

  it('lets administrators work in maintenance mode, and guests reach the sign-in', async () => {
    const maintenance = { message: null, until: null, manage: '/admin/maintenance' };
    const admin = renderAt('/settings/profile', 'admin', { maintenance });
    expect(await admin.view.findByText('Page content')).toBeInTheDocument();
    admin.view.unmount();
    const guest = renderAt('/login', false, { maintenance });
    expect(await guest.view.findByText('Page content')).toBeInTheDocument();
  });

  it('shows the offline page when the hub does not answer, and opens the page once it does, trying by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    page.url = new URL('http://localhost/');
    const offline = () => Promise.reject(new TypeError('Failed to fetch'));
    mockApi({
      'GET public/config': [offline, offline, { body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'dark', accent: null } } }],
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
    page.url = new URL('http://localhost/');
    const offline = () => Promise.reject(new TypeError('Failed to fetch'));
    const { calls } = mockApi({
      'GET public/config': [offline, offline, { body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: null, accent: null } } }],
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
    page.url = new URL('http://localhost/');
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
    page.url = new URL('http://localhost/');
    const { calls } = mockApi({
      'GET public/config': [{ status: 500, body: { error: 'internal' } }, { body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'dark', accent: null } } }],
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
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', accent: null } } }],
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
) {
  setPhone(phone);
  page.url = new URL(`http://localhost${path}`);
  const api = mockApi({
    'GET public/config': [{ body: CONFIG }],
    'GET session': [{ body: sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example', role }) }],
    'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', accent: null } } }],
    'PUT settings': [{ body: { version: 2, settings: { lang: 'en', mode: 'dark', accent: null } } }],
    ...more,
  });
  vi.stubGlobal('location', { ...window.location, origin: 'http://localhost', replace: nav.replace });
  const view = render(Layout, { children: heading });
  await vi.waitFor(() => expect(view.container.querySelector('main')).not.toBeNull());
  return { view, ...api };
}

describe('shell of settings and administration (desktop)', () => {
  it('shows header, the area’s sidebar and the page in one main', async () => {
    const { view } = await shellAt('/admin/users');
    const header = view.getByRole('banner');
    const side = view.getByRole('navigation', { name: 'Administration' });
    expect(within(side).getByRole('link', { name: 'Users' })).toHaveAttribute('aria-current', 'page');
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(within(view.getByRole('main')).getByRole('heading', { level: 1, name: 'Page heading' })).toBeInTheDocument();
    // The entry that is open: Administration's plate in place of the brand, and neither shield nor gear in the
    // toolbar – administrators reach it through the menus, and the hub has no settings of its own.
    expect(within(header).getByRole('link', { name: 'Roedy Admin' })).toHaveAttribute('href', '/admin/users');
    expect(within(header).queryByRole('button', { name: 'Roedy Hub' })).toBeNull();
    expect(within(header).queryByRole('link', { name: 'Administration' })).toBeNull();
    expect(within(header).queryByRole('link', { name: 'Settings' })).toBeNull();
    await vi.waitFor(() => expect(document.title).toBe('Users · Administration · Roedy Hub'));
  });

  it('shows the administration in the settings’ frame: the canvas’s groups, "Back to home"', async () => {
    const { view } = await shellAt('/admin/email');
    const side = view.getByRole('navigation', { name: 'Administration' });
    expect(
      within(side)
        .getAllByRole('link')
        .map((a) => a.textContent.trim()),
    ).toEqual(['Users', 'Apps', 'Security', 'Email', 'Maintenance', 'Updates', 'Banner', 'Audit log', 'Back to home']);
    // "Directory" with Users and Apps, close under the top, then "System" with the rest.
    const labels = [...side.querySelectorAll('.glabel')];
    expect(labels.map((label) => label.textContent.trim())).toEqual(['Directory', 'System']);
    expect(labels[0]).toHaveClass('tight');
    expect(labels[0]!.nextElementSibling?.textContent).toMatch(/^\s*Users.*Apps/s);
    await fireEvent.click(within(side).getByRole('link', { name: 'Audit log' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/admin/audit-log');
    await fireEvent.click(within(side).getByRole('link', { name: 'Back to home' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/');
    // A page that still draws its own heading keeps its column inside the frame.
    expect(view.getByRole('main').querySelector('.content.panel h1')).toHaveTextContent('Page heading');
  });

  it('names the administration’s groups in German as the canvas does', async () => {
    const { view } = await shellAt('/admin/users', 'admin', false, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'de', mode: 'light', accent: null } } }],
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
    const { view } = await shellAt('/admin/users', 'admin', false, {
      'GET admin/updates': [{ body: { available: 2 } }],
    });
    const side = view.getByRole('navigation', { name: 'Administration' });
    const updates = await within(side).findByRole('link', { name: 'Updates 2 updates available' });
    expect(updates.querySelector('.badge')).toHaveTextContent('2');
    expect(within(side).getByRole('link', { name: 'Users' }).querySelector('.badge')).toBeNull();
  });

  it('marks the page a sub-page belongs to and names it in the title', async () => {
    const { view } = await shellAt('/admin/apps/mail');
    const side = view.getByRole('navigation', { name: 'Administration' });
    expect(within(side).getByRole('link', { name: 'Apps' })).toHaveAttribute('aria-current', 'page');
    expect(side.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    await vi.waitFor(() => expect(document.title).toBe('Apps · Administration · Roedy Hub'));
  });

  it('opens the pages, the areas and the home page', async () => {
    const { view } = await shellAt('/settings/security');
    const side = view.getByRole('navigation', { name: 'Account' });
    expect(within(side).getByRole('link', { name: 'Security' })).toHaveAttribute('aria-current', 'page');
    await fireEvent.click(within(side).getByRole('link', { name: 'Appearance' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/appearance');
    // The open page again replaces its entry.
    await fireEvent.click(within(side).getByRole('link', { name: 'Security' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/security', { replace: true });
    // Account's plate in place of the hub's brand leads to Profile (there is no overview), the account menu's row to
    // the administration.
    const header = view.getByRole('banner');
    expect(within(header).queryByRole('button', { name: 'Roedy Hub' })).toBeNull();
    const plate = within(header).getByRole('link', { name: 'Roedy Account' });
    expect(plate.querySelector('.app-icon')).toHaveAttribute('data-app', 'account');
    expect(plate).toHaveAttribute('href', '/settings/profile');
    await fireEvent.click(plate);
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/profile');
    await fireEvent.click(within(header).getByRole('button', { name: 'Alex Example' }));
    await fireEvent.click(view.getByRole('link', { name: 'Administration' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/admin/users');
    await fireEvent.click(within(side).getByRole('link', { name: 'Back to home' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/');
    await vi.waitFor(() => expect(document.title).toBe('Security · Account · Roedy Hub'));
  });

  it('names the administration in the header, and keeps the hub’s brand on "Access denied"', async () => {
    const admin = await shellAt('/admin/email');
    const plate = within(admin.view.getByRole('banner')).getByRole('link', { name: 'Roedy Admin' });
    expect(plate).toHaveAttribute('href', '/admin/users');
    await fireEvent.click(plate);
    expect(nav.goto).toHaveBeenLastCalledWith('/admin/users');
    // The sidebar keeps its own name: no second "Roedy Admin" for screen readers.
    expect(admin.view.getByRole('navigation', { name: 'Administration' })).toBeInTheDocument();
    expect(admin.view.getAllByText('Roedy Admin')).toHaveLength(1);
    admin.view.unmount();
    const denied = await shellAt('/admin/users', 'user');
    expect(await denied.view.findByRole('heading', { level: 1, name: 'Access denied' })).toBeInTheDocument();
    const banner = denied.view.getByRole('banner');
    expect(within(banner).queryByRole('link', { name: /^Roedy / })).toBeNull();
    await fireEvent.click(within(banner).getByRole('button', { name: 'Roedy Hub' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/');
    // None of the hub's entries is open: the apps menu marks none, and its Hub leads home too.
    nav.goto.mockClear();
    await fireEvent.click(within(banner).getByRole('button', { name: 'Apps' }));
    const hub = await denied.view.findByRole('menuitem', { name: 'Hub' });
    expect(denied.view.getByRole('menu').querySelector('[aria-current]')).toBeNull();
    await fireEvent.click(hub);
    expect(nav.goto).toHaveBeenLastCalledWith('/');
    expect(denied.view.queryByRole('menu')).toBeNull();
  });

  it('shows on the sidebar what needs a look', async () => {
    const { view } = await shellAt('/settings/profile', 'user', false, {
      'GET auth/me': Array.from({ length: 3 }, () => ({
        body: { mfa_enabled: false, mfa_required: true, recovery_unused: null },
      })),
    });
    const side = view.getByRole('navigation', { name: 'Account' });
    expect(await within(side).findByRole('link', { name: 'Security Second step required' })).toHaveAttribute(
      'href',
      '/settings/security',
    );
  });

  it('drops the sidebar’s pause hint when the pause ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    const until = new Date(Date.now() + 60_000).toISOString();
    const { view } = await shellAt('/settings/profile', 'user', false, {
      'GET settings': [
        { body: { version: 1, settings: { lang: 'en', mode: 'light', accent: null, pause_until: until } } },
      ],
    });
    const side = view.getByRole('navigation', { name: 'Account' });
    expect(await within(side).findByRole('link', { name: /^Notifications Paused until / })).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await within(side).findByRole('link', { name: 'Notifications' })).toBeInTheDocument();
  });

  it.each([
    ['/settings', '/settings/profile'],
    ['/admin', '/admin/users'],
  ])('leads %s on to its first page', async (from, to) => {
    await shellAt(from);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith(to, { replace: true }));
  });

  it('shows "Access denied" without the navigation to a user on an administration page', async () => {
    const { view } = await shellAt('/admin/users', 'user');
    expect(await view.findByRole('heading', { level: 1, name: 'Access denied' })).toBeInTheDocument();
    expect(view.queryByText('Page heading')).toBeNull();
    expect(view.queryByRole('navigation')).toBeNull();
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(view.queryByRole('link', { name: 'Administration' })).toBeNull();
    expect(view.getByRole('main')).toHaveClass('st-panel', 'wide');
    // Only the card's content in the panel: the kicker above the tile and both actions, no brand or links of its own.
    const panel = view.getByRole('main');
    expect(within(panel).getByText('Error 403')).toHaveClass('kicker');
    expect(within(panel).getByRole('button', { name: 'Go to overview' })).toHaveClass('pill');
    expect(within(panel).getByRole('button', { name: 'Back' })).toHaveClass('link');
    expect(panel.querySelector('.deck, .brand')).toBeNull();
    await vi.waitFor(() => expect(document.title).toBe('Access denied – Roedy Hub'));
    // The header keeps the brand, which leads home.
    await fireEvent.click(within(view.getByRole('banner')).getByRole('button', { name: 'Roedy Hub' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/');
    // No way on to the first page either.
    nav.goto.mockClear();
    page.url = new URL('http://localhost/admin');
    await vi.waitFor(() => expect(view.getByRole('heading', { name: 'Access denied' })).toBeInTheDocument());
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it('keeps the guest page "Confirm email" without the shell', async () => {
    page.url = new URL('http://localhost/confirm-email?token=tok');
    mockApi({
      'GET public/config': [{ body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', accent: null } } }],
    });
    const view = render(Layout, { children: content });
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(view.queryByRole('banner')).toBeNull();
    expect(view.queryByRole('main')).toBeNull();
  });

  it('puts the header above the home page, without navigation, with one main', async () => {
    page.url = new URL('http://localhost/');
    mockApi({
      'GET public/config': [{ body: CONFIG }],
      'GET session': [{ body: SESSION }],
      'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', accent: null } } }],
    });
    const view = render(Layout, { children: content });
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(view.getByRole('banner')).toBeInTheDocument();
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(view.getByRole('main')).toHaveTextContent('Page content');
    expect(view.queryByRole('navigation')).toBeNull();
    // A user: the brand – the hub's logo and "Roedy Hub", never the organization's name –, no gear (the hub has no
    // settings of its own), no administration.
    expect(within(view.getByRole('banner')).getByRole('button', { name: 'Roedy Hub' })).toBeInTheDocument();
    expect(within(view.getByRole('banner')).queryByText('Example Org')).toBeNull();
    expect(view.queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(view.queryByRole('link', { name: 'Administration' })).toBeNull();
    // The account menu with "Sign out" opens from the avatar.
    await fireEvent.click(view.getByRole('button', { name: 'Alex Example' }));
    expect(view.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('opens the account menu below the avatar; Escape and a click outside close it', async () => {
    const { view } = await shellAt('/settings/profile');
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
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/profile', { replace: true });
    expect(view.queryByRole('group', { name: 'Alex Example' })).toBeNull();
  });

  it('asks above the page in the settings’ dialog; the focus starts on Cancel, Escape cancels, the action runs', async () => {
    const { view } = await shellAt('/admin/users');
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
    const { view } = await shellAt('/admin/banner');
    ui.ask({ title: 'Turn the banner on?', text: 'Everyone sees it.', icon: 'ti-speakerphone', run: () => {} });
    const dialog = await view.findByRole('alertdialog', { name: 'Turn the banner on?' });
    const ok = within(dialog).getByRole('button', { name: 'Confirm' });
    expect(ok).toHaveClass('primary');
    expect(ok).not.toHaveClass('danger');
    expect(view.container.querySelector('.layer.accent')).not.toBeNull();
    await vi.waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  });

  it('asks for the word first: the focus starts in its field, the action waits for it', async () => {
    const { view } = await shellAt('/admin/maintenance');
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
    const { view } = await shellAt('/admin/maintenance');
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
    const { view, calls } = await shellAt('/admin/users', 'admin', false, {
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

  it('shows "No connection" when a request of the administration gets no answer, and not in the settings', async () => {
    const { view } = await shellAt('/admin/users', 'admin', false, {
      'GET admin/updates': [() => Promise.reject(new TypeError('Failed to fetch'))],
    });
    expect(await view.findByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    // Leaving the administration closes it: the settings have no such message.
    page.url = new URL('http://localhost/settings/profile');
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    window.dispatchEvent(new Event('offline'));
    await Promise.resolve();
    expect(view.queryByRole('alertdialog')).toBeNull();
  });

  it('keeps "No connection" open when the administration is entered without a connection', async () => {
    const { view } = await shellAt('/settings/profile');
    await view.findByRole('navigation', { name: 'Account' });
    // Without a connection already (as after a request without an answer): the settings show nothing.
    network.online = false;
    network.reached = new Map();
    onTestFinished(() => {
      network.online = true;
    });
    await Promise.resolve();
    expect(view.queryByRole('alertdialog')).toBeNull();
    page.url = new URL('http://localhost/admin/users');
    expect(await view.findByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.getByRole('alertdialog', { name: 'No connection' })).toBeInTheDocument();
  });

  it('puts "No connection" in front of an open confirmation, which waits under it with its focus', async () => {
    const { view } = await shellAt('/admin/users', 'admin', false, {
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

  it('keeps the focus on "No connection" when the connection drops right after a confirmation opened', async () => {
    const { view } = await shellAt('/admin/users', 'admin', false, {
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
    const { view } = await shellAt('/admin/users', 'admin', false, {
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
    const { view } = await shellAt('/admin/users', 'admin', true);
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(message.querySelector('.end.here .tabler-icon-device-mobile')).not.toBeNull();
  });

  it('says "No connection" in German with the administration’s words', async () => {
    const { view } = await shellAt('/admin/users', 'admin', false, {
      'GET settings': [{ body: { version: 1, settings: { lang: 'de', mode: 'light', accent: null } } }],
    });
    await view.findByRole('navigation', { name: 'Administration' });
    await vi.waitFor(() => expect(document.documentElement.lang).toBe('de'));
    window.dispatchEvent(new Event('offline'));
    const message = await view.findByRole('alertdialog', { name: 'Keine Verbindung' });
    expect(message).toHaveTextContent('Die Administration erscheint wieder, sobald die Verbindung steht.');
    expect(message).toHaveTextContent('Es geht nichts verloren.');
  });

  it('shows a page’s dialog above the shell and closes it with Escape', async () => {
    const { view } = await shellAt('/settings/appearance');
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
  it('shows the list of settings on its start: the account, the settings with what is set, "Back to home"', async () => {
    const { view } = await shellAt('/settings', 'admin', true);
    expect(view.getByRole('heading', { level: 1, name: 'Account' })).toBeInTheDocument();
    expect(view.queryByText('Page heading')).toBeNull();
    expect(view.getAllByRole('main')).toHaveLength(1);
    // No redirect to the first page on mobile.
    expect(nav.goto).not.toHaveBeenCalledWith('/settings/profile', { replace: true });
    await fireEvent.click(view.getByRole('link', { name: /^Security/ }));
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/security');
    await fireEvent.click(within(view.getByRole('main')).getByRole('link', { name: /^Alex Example/ }));
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/profile');
    await vi.waitFor(() => expect(document.title).toBe('Account · Roedy Hub'));
    expect(view.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });

  it('shows the list of the administration on its start: no account card, each page with what it is for', async () => {
    const { view } = await shellAt('/admin', 'admin', true, { 'GET admin/updates': [{ body: { available: 1 } }] });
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
    expect(nav.goto).not.toHaveBeenCalledWith('/admin/users', { replace: true });
    await fireEvent.click(within(main).getByRole('link', { name: /^Maintenance/ }));
    expect(nav.goto).toHaveBeenLastCalledWith('/admin/maintenance');
    expect(view.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
    await vi.waitFor(() => expect(document.title).toBe('Administration · Roedy Hub'));
  });

  it('shows a page as its own screen, with Back named after the list it leads to', async () => {
    const { view } = await shellAt('/admin/audit-log', 'admin', true);
    expect(within(view.getByRole('main')).getByText('Page heading')).toBeInTheDocument();
    expect(view.getByRole('banner')).toHaveTextContent('Audit log');
    expect(view.queryByRole('navigation')).toBeNull();
    // A page with its own heading: its card on the phone.
    expect(view.getByRole('main')).toHaveClass('m-panel');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Administration' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/admin');
  });

  it('leads back from a sub-page to the page it belongs to, and shows its name once the page gives it', async () => {
    const { view } = await shellAt('/admin/apps/mail', 'admin', true);
    // Until the page knows its name the bar says where it belongs.
    expect(view.getByRole('banner')).toHaveTextContent('Apps');
    ui.pageName = () => 'Mail';
    await vi.waitFor(() => expect(view.getByRole('banner')).toHaveTextContent('Mail'));
    ui.pageName = () => '';
    await vi.waitFor(() => expect(view.getByRole('banner')).toHaveTextContent('Apps'));
    await fireEvent.click(view.getByRole('button', { name: 'Back: Apps' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/admin/apps');
    // A page itself keeps its label whatever is registered.
    ui.pageName = () => 'Mail';
    page.url = new URL('http://localhost/admin/updates');
    await vi.waitFor(() => expect(view.getByRole('banner')).toHaveTextContent('Updates'));
  });

  it('shows the main action a page registers in the bar: hidden while disabled, busy with its own label', async () => {
    const { view } = await shellAt('/admin/users', 'admin', true);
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
    page.url = new URL('http://localhost/admin');
    await vi.waitFor(() => expect(view.getByRole('banner').querySelector('.act')).toBeNull());
  });

  it('keeps the settings’ words for Back and the list', async () => {
    const { view } = await shellAt('/settings/log', 'admin', true);
    expect(view.getByRole('banner')).toHaveTextContent('Log');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/settings');
  });

  it('shows "Access denied" with "Back to home" to a user', async () => {
    const { view } = await shellAt('/admin', 'user', true);
    expect(await view.findByRole('heading', { level: 1, name: 'Access denied' })).toBeInTheDocument();
    expect(view.getAllByRole('main')).toHaveLength(1);
    // The frame has the bars: the main action stays in the panel.
    expect(within(view.getByRole('main')).getByRole('button', { name: 'Go to overview' })).toHaveClass('pill');
    expect(view.getByRole('banner')).toHaveTextContent('Administration');
    // Neither the list of pages nor a way to one.
    expect(view.queryByRole('link', { name: /^Users/ })).toBeNull();
    const back = view.getByRole('link', { name: 'Back to home' });
    expect(back).toHaveAttribute('href', '/');
    await fireEvent.click(back);
    expect(nav.goto).toHaveBeenLastCalledWith('/');
  });

  it('asks in a sheet from the bottom on the phone, the action above Cancel', async () => {
    const { view } = await shellAt('/admin/users', 'admin', true);
    ui.ask({ title: 'Suspend Jordan?', text: 'Jordan is signed out.', ok: 'Suspend', danger: true, run: () => {} });
    const dialog = await view.findByRole('alertdialog', { name: 'Suspend Jordan?' });
    expect(view.container.querySelector('.layer.mob')).not.toBeNull();
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((b) => b.textContent.trim()),
    ).toEqual(['Suspend', 'Cancel']);
  });

  it('shows the account menu and a page’s select list as sheets', async () => {
    const { view } = await shellAt('/admin/users', 'admin', true);
    ui.menu = 'account';
    const sheet = await view.findByRole('dialog', { name: 'Alex Example' });
    expect(within(sheet).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();
    const choose = vi.fn();
    ui.pick = () => ({
      title: 'Role',
      opts: [{ label: 'Administrator', sub: '', hasSub: false, on: false, fw: 600, onClick: choose }],
    });
    ui.menu = 'pick';
    const pick = await view.findByRole('dialog', { name: 'Role' });
    await fireEvent.click(within(pick).getByRole('option', { name: 'Administrator' }));
    expect(choose).toHaveBeenCalled();
    // Another page closes the sheet.
    page.url = new URL('http://localhost/admin/banner');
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
    const { view } = await shellAt('/admin/email');
    const pageHeading = view.getByRole('heading', { level: 1, name: 'Page heading' });
    setPhone(true);
    await vi.waitFor(() => expect(view.queryByRole('navigation')).toBeNull());
    expect(view.getByRole('button', { name: 'Back: Administration' })).toBeInTheDocument();
    expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBe(pageHeading);
    setPhone(false);
    await vi.waitFor(() => expect(view.getByRole('navigation', { name: 'Administration' })).toBeInTheDocument());
    expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBe(pageHeading);
  });

  // A setting in the new design and one that keeps its column.
  it.each(['/settings/profile', '/settings/appearance'])(
    'keeps %s mounted when the window crosses between desktop and mobile',
    async (path) => {
      const { view } = await shellAt(path);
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
    },
  );
});

describe('shell of settings and administration (narrow desktop)', () => {
  it('shrinks the sidebar to the rail beside the panel; ≡ lays it over the page until a page is chosen', async () => {
    const { view } = await shellAt('/settings/security');
    setNarrow(true);
    const side = view.getByRole('navigation', { name: 'Account' });
    // ≡ in the header, before the brand: it controls the sidebar.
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
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/appearance');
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
    const { view } = await shellAt('/settings/profile');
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
    const { view } = await shellAt('/settings/profile');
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

  it('shows the administration as the rail with the count on the tile of "Updates"', async () => {
    const { view } = await shellAt('/admin/users', 'admin', false, {
      'GET admin/updates': [{ body: { available: 2 } }],
    });
    setNarrow(true);
    const side = view.getByRole('navigation', { name: 'Administration' });
    await vi.waitFor(() => expect(side).toHaveClass('rail'));
    const updates = await within(side).findByRole('link', { name: 'Updates 2 updates available' });
    expect(updates.querySelector('.badge')).toHaveTextContent('2');
    expect(within(side).getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });
});

describe('shell of settings and administration (≡ from 1000 px on)', () => {
  it('folds the sidebar into the rail and out again with ≡, the page moving with it', async () => {
    const { view } = await shellAt('/settings/security');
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
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/appearance');
    expect(side).toHaveClass('rail');

    await fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName('Collapse sidebar');
    expect(side).not.toHaveClass('rail');
    expect(side.closest('.slot')).not.toHaveClass('folded');
  });

  it('folds it with "[" – not while typing in a field, not with ⌘ or Ctrl alone; with AltGr or Option', async () => {
    const { view } = await shellAt('/admin/users', 'admin');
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
    const { view } = await shellAt('/admin/users', 'admin');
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

  it('has no ≡ where there is no sidebar: the home page, "Access denied", the phone', async () => {
    const home = await homeAt(false);
    expect(home.view.getByRole('banner')).toBeInTheDocument();
    expect(home.view.queryByRole('button', { name: /sidebar/ })).toBeNull();
    home.view.unmount();
    const denied = await shellAt('/admin/users', 'user');
    expect(await denied.view.findByRole('heading', { level: 1, name: 'Access denied' })).toBeInTheDocument();
    expect(denied.view.queryByRole('button', { name: /sidebar/ })).toBeNull();
    // "[" does nothing there either.
    await fireEvent.keyDown(document.body, { key: '[' });
    expect(ui.sidebarFolded).toBe(false);
    denied.view.unmount();
    const phone = await shellAt('/settings/profile', 'admin', true);
    expect(phone.view.queryByRole('button', { name: /sidebar/ })).toBeNull();
    await fireEvent.keyDown(document.body, { key: '[' });
    expect(ui.sidebarFolded).toBe(false);
  });
});

describe('"Back" of the shell', () => {
  it('goes back in the history only to the entry before (without the Navigation API)', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const { view } = await shellAt('/settings/profile', 'admin', true);
    arrived('/settings');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(back).toHaveBeenCalledOnce();
    // `/` → `/settings/profile` → `/settings`, then browser Back: `/settings` now lies ahead, not before.
    nav.goto.mockClear();
    arrived('/settings', 'popstate', -1);
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(back).toHaveBeenCalledOnce();
    expect(nav.goto).toHaveBeenLastCalledWith('/settings');
  });

  it('does not take a replaced entry for the one before (without the Navigation API)', async () => {
    const browser = { length: 4, back: vi.fn() };
    vi.stubGlobal('history', browser);
    const { view } = await shellAt('/settings/profile', 'admin', true);
    // `/` → `/settings` (a new entry) → `/settings/profile` in its place (the desktop's redirect).
    arrived('/');
    arrived('/settings', 'goto');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(browser.back).not.toHaveBeenCalled();
    expect(nav.goto).toHaveBeenLastCalledWith('/settings');
    // Two entries back, then on to a new one: the two ahead are dropped, the history shrinks, the entry is new.
    arrived('/', 'popstate', -2);
    browser.length = 3;
    arrived('/settings');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(browser.back).toHaveBeenCalledOnce();
  });

  it('checks the entry before with the Navigation API', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const entries = (...paths: string[]) => paths.map((p) => ({ url: `http://localhost${p}` }));
    const navigation = {
      canGoBack: true,
      currentEntry: { index: 1 },
      entries: () => entries('/', '/settings/profile', '/settings'),
    };
    vi.stubGlobal('navigation', navigation);
    const { view } = await shellAt('/settings/profile', 'admin', true);
    arrived('/settings', 'popstate', -1);
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(back).not.toHaveBeenCalled();
    expect(nav.goto).toHaveBeenLastCalledWith('/settings');
    navigation.currentEntry = { index: 2 };
    navigation.entries = () => entries('/', '/settings', '/settings/profile');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Account' }));
    expect(back).toHaveBeenCalledOnce();
  });
});

const APPS = [homeApp({ icon: '/api/v1/apps/mail/icon.svg', search: true })];

/** The home page of the layout (`/`), signed in, with `routes` for further answers. */
async function homeAt(phone: boolean, routes: Parameters<typeof mockApi>[0] = {}) {
  setPhone(phone);
  page.url = new URL('http://localhost/');
  const api = mockApi({
    'GET public/config': [{ body: CONFIG }],
    'GET session': [{ body: SESSION }],
    'GET settings': [{ body: { version: 1, settings: { lang: 'en', mode: 'light', accent: null } } }],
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
    expect(field).toHaveAttribute('placeholder', 'Search Roedy Hub');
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

  it('opens the apps menu with the hub’s entries first, a line, then the user’s apps', async () => {
    const { view } = await homeAt(false);
    await fireEvent.click(view.getByRole('button', { name: 'Apps' }));
    await vi.waitFor(() => expect(view.getAllByRole('menuitem')).toHaveLength(3));
    const items = view.getAllByRole('menuitem');
    // A user: Hub (the open entry) and Account by their short names, no Admin.
    expect(items.map((i) => i.querySelector('.name')?.textContent?.trim())).toEqual(['Hub', 'Account', 'Mail']);
    expect(items[0]).toHaveAttribute('aria-current', 'page');
    // Account's logo in the shape of every tile, not the user's initials.
    expect(items[1]!.querySelector('.tile .app-icon')).toHaveAttribute('data-app', 'account');
    expect(items[1]!.querySelector('.tile')).not.toHaveTextContent('AE');
    expect(items[1]).toHaveAttribute('href', '/settings/profile');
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
      'Hub',
      'Account',
      'Mail',
      'Mail',
      'Calendar',
      'Contacts',
    ]);
    expect(items[4]).toHaveAttribute('href', '/webmail/calendar/');
    await fireEvent.keyDown(items[0]!, { key: 'Escape' });
    expect(view.queryByRole('menu')).toBeNull();
    expect(view.getByRole('button', { name: 'Apps' })).toHaveFocus();
  });

  it('leaves "," to the apps: it opens the settings of the app that is open, the hub has none', async () => {
    await homeAt(false);
    nav.goto.mockClear();
    await fireEvent.keyDown(document.body, { key: ',' });
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it('shows the tab bar on the phone: Search opens the search screen, More the account sheet', async () => {
    const { view } = await homeAt(true);
    const tabs = view.getByRole('navigation', { name: 'Navigation' });
    expect(within(tabs).getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    await fireEvent.click(within(tabs).getByRole('button', { name: 'Search' }));
    const field = await view.findByRole('combobox', { name: 'Search' });
    expect(field).toHaveAttribute('placeholder', 'Search everything');
    // Header, tab bar and page give way: the screen is the one main, with its heading.
    expect(view.queryByRole('banner')).toBeNull();
    expect(view.queryByRole('navigation', { name: 'Navigation' })).toBeNull();
    expect(view.queryByText('Page content')).toBeNull();
    expect(within(view.getByRole('main')).getByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Back' }));
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await fireEvent.click(
      within(view.getByRole('navigation', { name: 'Navigation' })).getByRole('button', { name: 'More' }),
    );
    const sheet = await view.findByRole('dialog', { name: 'Alex Example' });
    // A user: "Manage account" to Profile, no own "Settings" row and no administration.
    expect(within(sheet).getByRole('link', { name: 'Manage account' })).toHaveAttribute('href', '/settings/profile');
    expect(within(sheet).queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(within(sheet).queryByRole('link', { name: 'Administration' })).toBeNull();
  });
});

describe('accent of the area', () => {
  afterEach(() => {
    delete document.documentElement.dataset.accent;
  });

  it.each([
    ['/', true, 'apricot'],
    ['/login', false, 'apricot'],
    ['/login/reset', false, 'apricot'],
    ['/invite/abc', false, 'apricot'],
    ['/confirm-email', false, 'apricot'],
    ['/settings/profile', true, 'orchid'],
    ['/settings/appearance', true, 'orchid'],
    ['/admin/users', 'admin', 'lavender'],
  ] as const)('gives %s its fixed colour, whatever the account stored', async (path, signedIn, accent) => {
    const { view } = renderAt(path, signedIn);
    // Set with the layout itself, before anything is loaded or painted.
    expect(document.documentElement.dataset.accent).toBe(accent);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await prefs.settled();
    // The account's stored accent (`sage`) changes nothing.
    expect(document.documentElement.dataset.accent).toBe(accent);
    expect(document.documentElement.style.getPropertyValue('--acc')).toBe('');
  });

  it('is apricot on the setup', async () => {
    renderAt('/setup', false, { setup_required: true });
    expect(document.documentElement.dataset.accent).toBe('apricot');
    await vi.waitFor(() => expect(session.status).toBe('ready'));
    expect(document.documentElement.dataset.accent).toBe('apricot');
  });

  it('takes no accent from the copy of the settings in the browser, before the first paint or later', async () => {
    // What an earlier version stored: a named accent or a custom colour.
    for (const stored of ['rose', '#3a7bd5']) {
      localStorage.setItem('roedy.hub.prefs', JSON.stringify({ theme: 'dark', accent: stored }));
      prefs.reset();
      const { view } = renderAt('/login', false);
      expect(document.documentElement.dataset.accent).toBe('apricot');
      expect(await view.findByText('Page content')).toBeInTheDocument();
      expect(document.documentElement.dataset).toMatchObject({ mode: 'dark', accent: 'apricot' });
      expect(document.documentElement.style.getPropertyValue('--acc')).toBe('');
      expect(Object.hasOwn(prefs.values, 'accent')).toBe(false);
      view.unmount();
    }
  });

  it('ignores the branding the server sends: no colour, plate or tilt of its own', async () => {
    // `CONFIG` carries a branding in rose without the tilt, as the server may still send it.
    const { view } = renderAt('/settings/profile', true);
    expect(await view.findByText('Page content')).toBeInTheDocument();
    await vi.waitFor(() => expect(session.status).toBe('ready'));
    expect(document.documentElement.dataset.accent).toBe('orchid');
    for (const name of ['--logo-bg', '--logo-ink', '--logo-tilt']) {
      expect(document.documentElement.style.getPropertyValue(name)).toBe('');
    }
  });

  it('follows the address from area to area', async () => {
    const { view } = renderAt('/', 'admin');
    expect(await view.findByText('Page content')).toBeInTheDocument();
    expect(document.documentElement.dataset.accent).toBe('apricot');
    page.url = new URL('http://localhost/settings/profile');
    await vi.waitFor(() => expect(document.documentElement.dataset.accent).toBe('orchid'));
    page.url = new URL('http://localhost/admin/users');
    await vi.waitFor(() => expect(document.documentElement.dataset.accent).toBe('lavender'));
    page.url = new URL('http://localhost/');
    await vi.waitFor(() => expect(document.documentElement.dataset.accent).toBe('apricot'));
  });

  it('shows the pages in place of an area’s page in the hub’s apricot: "Access denied", an error, maintenance', async () => {
    const denied = renderAt('/admin/users', true);
    expect(await denied.view.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    await vi.waitFor(() => expect(document.documentElement.dataset.accent).toBe('apricot'));
    denied.view.unmount();

    page.status = 404;
    page.error = { message: 'Not Found' };
    const missing = renderAt('/settings/nowhere', true);
    await vi.waitFor(() => expect(session.status).toBe('ready'));
    expect(document.documentElement.dataset.accent).toBe('apricot');
    missing.view.unmount();
    page.status = 200;
    page.error = null;

    const down = renderAt('/settings/profile', true, {}, { 'GET public/config': [{ status: 503, body: {} }] });
    await vi.waitFor(() => expect(session.status).toBe('error'));
    await vi.waitFor(() => expect(document.documentElement.dataset.accent).toBe('apricot'));
    down.view.unmount();
  });
});
