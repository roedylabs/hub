import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { hubSearch } from '#lib/state/search.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { BRAND0, ui } from '@roedy/ui';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { page } from '#lib/test/page.svelte.ts';
import { sessionOf } from '#lib/test/session.ts';
import { setPhone } from '#lib/test/signed-in.ts';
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

const CONFIG: PublicConfig = {
  name: 'Example Org',
  branding: BRAND0,
  org: { name: null, website: null, help: null, email: null, imprint: null, privacy: null, terms: null, source: null },
  setup_required: false,
};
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

describe('root layout', () => {
  it('sends everything to the setup while no administrator exists', async () => {
    const { view, calls } = renderAt('/login', false, { setup_required: true });
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/setup', { replace: true }));
    expect(view.queryByText('Page content')).toBeNull();
    // Without an administrator nobody can be signed in.
    expect(calls.map((c) => c.path)).toEqual(['public/config']);
  });

  it('ends a required setup left with its recovery codes unconfirmed before the session loads', async () => {
    localStorage.setItem('roedy.hub.mfa.pending', 'shown');
    const { calls } = renderAt('/', false, {}, { 'POST auth/logout': [{ status: 204 }] });
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true }));
    expect(calls.map((c) => `${c.method} ${c.path}`).slice(0, 3)).toEqual([
      'POST auth/logout',
      'GET public/config',
      'GET session',
    ]);
    expect(localStorage.getItem('roedy.hub.mfa.pending')).toBeNull();
  });

  it('does not open the hub with that session when the sign-out fails', async () => {
    localStorage.setItem('roedy.hub.mfa.pending', 'shown');
    const { calls } = renderAt('/', true, {}, { 'POST auth/logout': [{ status: 500, body: { error: 'internal' } }] });
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true }));
    expect(session.authed).toBe(false);
    expect(calls.some((c) => c.path === 'session')).toBe(false);
    // The mark stays for the next start.
    expect(localStorage.getItem('roedy.hub.mfa.pending')).toBe('shown');
  });

  it('leaves another tab’s running check alone and does not open the hub with its session', async () => {
    localStorage.setItem('roedy.hub.mfa.pending', `checking:${Date.now()}`);
    const { calls } = renderAt('/', true);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true }));
    expect(session.authed).toBe(false);
    // No sign-out: the session that check may create belongs to the other tab.
    expect(calls.some((c) => c.path === 'auth/logout')).toBe(false);
    expect(localStorage.getItem('roedy.hub.mfa.pending')).toMatch(/^checking:/);
  });

  it('does not open the hub when another tab shows its recovery codes while this one loads', async () => {
    const { calls } = renderAt(
      '/',
      true,
      {},
      {
        // Another tab confirms its app while this one waits for the configuration: its codes are now shown there.
        'GET public/config': [
          () => {
            localStorage.setItem('roedy.hub.mfa.pending', 'shown');
            return { body: CONFIG };
          },
        ],
      },
    );
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true }));
    expect(session.authed).toBe(false);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET public/config']);
  });

  it('does not take over the session either when the codes appear while it answers', async () => {
    renderAt(
      '/',
      true,
      {},
      {
        'GET session': [
          () => {
            localStorage.setItem('roedy.hub.mfa.pending', 'shown');
            return { body: SESSION };
          },
        ],
      },
    );
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true }));
    expect(session.authed).toBe(false);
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
    expect(document.documentElement.dataset.accent).toBe('sage');
    expect(document.documentElement.lang).toBe('en');
    // The notice bar and the bell ask for themselves.
    expect(calls.map((c) => c.path).filter((path) => path !== 'notices' && !path.startsWith('notifications'))).toEqual([
      'public/config',
      'session',
      'settings',
    ]);
    expect(document.title).toBe('Example Org');
    // The apps read the shared settings before their first request.
    expect(JSON.parse(localStorage.getItem('roedy.hub.prefs') ?? '{}')).toMatchObject({
      theme: 'dark',
      accent: 'sage',
      language: 'en',
      font_size: 'medium',
      date_format: 'iso',
    });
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
    const { view } = renderAt('/settings/profile', true, { maintenance });
    expect(await view.findByRole('heading', { name: 'Down for maintenance' })).toBeInTheDocument();
    expect(view.getByText('Moving to a new server.')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(view.queryByText('Page content')).toBeNull();
    // Not twice: the page says it, the bar is not there.
    expect(view.container.querySelector('roedy-notice-bar')).toBeNull();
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

  it('lets administrators work in maintenance mode, and guests reach the sign-in', async () => {
    const maintenance = { message: null, until: null, manage: '/admin/maintenance' };
    const admin = renderAt('/settings/profile', 'admin', { maintenance });
    expect(await admin.view.findByText('Page content')).toBeInTheDocument();
    admin.view.unmount();
    const guest = renderAt('/login', false, { maintenance });
    expect(await guest.view.findByText('Page content')).toBeInTheDocument();
  });

  it('shows "No connection" with "Try again" when the hub does not answer', async () => {
    page.url = new URL('http://localhost/');
    mockApi({});
    const view = render(Layout, { children: content });
    expect(await view.findByRole('heading', { level: 1, name: 'No connection' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.queryByText('Page content')).toBeNull();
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

  it('shows the error the gateway put into the page without loading anything', () => {
    const meta = document.createElement('meta');
    meta.name = 'roedy-error';
    meta.content = 'no_app_access';
    document.head.append(meta);
    page.url = new URL('http://localhost/mail/');
    page.status = 404;
    page.error = { message: 'Not Found' };
    const { calls } = mockApi({});
    const error = createRawSnippet(() => ({ render: () => '<p>Router error</p>' }));
    const view = render(Layout, { children: error });
    expect(view.getByText('Router error')).toBeInTheDocument();
    expect(calls).toEqual([]);
    expect(nav.goto).not.toHaveBeenCalled();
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
  it('shows header, the area’s navigation and the page in one main', async () => {
    const { view } = await shellAt('/admin/users');
    expect(view.getByRole('banner')).toBeInTheDocument();
    const nav = view.getByRole('navigation', { name: 'Administration' });
    expect(within(nav).getByRole('button', { name: 'Users' })).toHaveAttribute('aria-current', 'page');
    expect(view.getAllByRole('main')).toHaveLength(1);
    expect(within(view.getByRole('main')).getByRole('heading', { level: 1, name: 'Page heading' })).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Administration' })).toHaveAttribute('aria-current', 'page');
    expect(view.getByRole('link', { name: 'Settings' })).not.toHaveAttribute('aria-current');
    await vi.waitFor(() => expect(document.title).toBe('Users – Example Org'));
  });

  it('opens the pages, the areas and the home page', async () => {
    const { view } = await shellAt('/settings/security');
    const side = view.getByRole('navigation', { name: 'Settings' });
    expect(within(side).getByRole('link', { name: 'Security' })).toHaveAttribute('aria-current', 'page');
    await fireEvent.click(within(side).getByRole('link', { name: 'Appearance' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/appearance');
    // The open page again replaces its entry.
    await fireEvent.click(within(side).getByRole('link', { name: 'Security' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/security', { replace: true });
    await fireEvent.click(view.getByRole('link', { name: 'Administration' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/admin/users');
    await fireEvent.click(within(side).getByRole('link', { name: 'Back to home' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/');
    await fireEvent.click(view.getByRole('button', { name: 'Example Org' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/');
    await vi.waitFor(() => expect(document.title).toBe('Security · Settings · Example Org'));
  });

  it('shows on the sidebar what needs a look', async () => {
    const { view } = await shellAt('/settings/profile', 'user', false, {
      'GET auth/me': Array.from({ length: 3 }, () => ({
        body: { mfa_enabled: false, mfa_required: true, recovery_unused: null },
      })),
    });
    const side = view.getByRole('navigation', { name: 'Settings' });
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
    const side = view.getByRole('navigation', { name: 'Settings' });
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
    await vi.waitFor(() => expect(document.title).toBe('Access denied – Example Org'));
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
    // A user: settings, no administration.
    expect(view.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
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
    // "Manage account" leads to the profile, the colour scheme applies at once.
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

  it('asks above the page; Escape cancels, "Confirm" runs', async () => {
    const { view } = await shellAt('/admin/users');
    const run = vi.fn();
    ui.ask({ title: 'Remove Jordan?', text: 'Jordan can no longer sign in.', ok: 'Remove', danger: true, run });
    const dialog = await view.findByRole('alertdialog', { name: 'Remove Jordan?' });
    expect(dialog).toHaveAccessibleDescription('Jordan can no longer sign in.');
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(run).not.toHaveBeenCalled();
    ui.ask({ title: 'Remove Jordan?', text: '', ok: 'Remove', run });
    await fireEvent.click(await view.findByRole('button', { name: 'Remove' }));
    expect(run).toHaveBeenCalledOnce();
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
    expect(view.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(view.queryByText('Page heading')).toBeNull();
    expect(view.getAllByRole('main')).toHaveLength(1);
    // No redirect to the first page on mobile.
    expect(nav.goto).not.toHaveBeenCalledWith('/settings/profile', { replace: true });
    await fireEvent.click(view.getByRole('link', { name: /^Security/ }));
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/security');
    await fireEvent.click(within(view.getByRole('main')).getByRole('link', { name: /^Alex Example/ }));
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/profile');
    await vi.waitFor(() => expect(document.title).toBe('Settings · Example Org'));
    expect(view.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });

  it('shows the page with "Back" to its area’s list', async () => {
    const { view } = await shellAt('/admin/audit-log', 'admin', true);
    expect(within(view.getByRole('main')).getByText('Page heading')).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Administration' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/admin');
  });

  it('shows "Access denied" with "Back to home" to a user', async () => {
    const { view } = await shellAt('/admin', 'user', true);
    expect(await view.findByRole('heading', { level: 1, name: 'Access denied' })).toBeInTheDocument();
    expect(view.getAllByRole('main')).toHaveLength(1);
    await fireEvent.click(view.getByRole('button', { name: 'Back to home' }));
    expect(nav.goto).toHaveBeenLastCalledWith('/');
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
    page.url = new URL('http://localhost/admin/branding');
    await vi.waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
  });
});

/** A navigation as SvelteKit reports it to `afterNavigate`: from `from` to the current address. */
function arrived(from: string, type = 'link', delta?: number) {
  for (const callback of nav.after)
    callback({ from: { url: new URL(`http://localhost${from}`) }, to: null, type, delta });
}

describe('shell across the breakpoint', () => {
  // A setting in the new design and one that keeps its column.
  it.each(['/settings/profile', '/settings/appearance'])(
    'keeps %s mounted when the window crosses between desktop and mobile',
    async (path) => {
      const { view } = await shellAt(path);
      const pageHeading = view.getByRole('heading', { level: 1, name: 'Page heading' });
      expect(view.getByRole('navigation', { name: 'Settings' })).toBeInTheDocument();
      setPhone(true);
      // Mobile: "Back" to the area's list instead of header and navigation.
      await vi.waitFor(() => expect(view.queryByRole('navigation')).toBeNull());
      expect(view.getByRole('button', { name: 'Back: Settings' })).toBeInTheDocument();
      expect(view.getAllByRole('main')).toHaveLength(1);
      expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBe(pageHeading);
      setPhone(false);
      await vi.waitFor(() => expect(view.getByRole('navigation', { name: 'Settings' })).toBeInTheDocument());
      expect(view.getByRole('heading', { level: 1, name: 'Page heading' })).toBe(pageHeading);
    },
  );
});

describe('"Back" of the shell', () => {
  it('goes back in the history only to the entry before (without the Navigation API)', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const { view } = await shellAt('/settings/profile', 'admin', true);
    arrived('/settings');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Settings' }));
    expect(back).toHaveBeenCalledOnce();
    // `/` → `/settings/profile` → `/settings`, then browser Back: `/settings` now lies ahead, not before.
    nav.goto.mockClear();
    arrived('/settings', 'popstate', -1);
    await fireEvent.click(view.getByRole('button', { name: 'Back: Settings' }));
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
    await fireEvent.click(view.getByRole('button', { name: 'Back: Settings' }));
    expect(browser.back).not.toHaveBeenCalled();
    expect(nav.goto).toHaveBeenLastCalledWith('/settings');
    // Two entries back, then on to a new one: the two ahead are dropped, the history shrinks, the entry is new.
    arrived('/', 'popstate', -2);
    browser.length = 3;
    arrived('/settings');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Settings' }));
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
    await fireEvent.click(view.getByRole('button', { name: 'Back: Settings' }));
    expect(back).not.toHaveBeenCalled();
    expect(nav.goto).toHaveBeenLastCalledWith('/settings');
    navigation.currentEntry = { index: 2 };
    navigation.entries = () => entries('/', '/settings', '/settings/profile');
    await fireEvent.click(view.getByRole('button', { name: 'Back: Settings' }));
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
    expect(field).toHaveAttribute('placeholder', 'Search Example Org');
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

  it('opens the apps menu with Roedy Hub first and the user’s apps', async () => {
    const { view } = await homeAt(false);
    await fireEvent.click(view.getByRole('button', { name: 'Apps' }));
    await vi.waitFor(() => expect(view.getAllByRole('menuitem')).toHaveLength(2));
    const items = view.getAllByRole('menuitem');
    expect(items.map((i) => i.textContent?.trim())).toEqual(['Example Org', 'Mail']);
    await fireEvent.keyDown(items[0]!, { key: 'Escape' });
    expect(view.queryByRole('menu')).toBeNull();
    expect(view.getByRole('button', { name: 'Apps' })).toHaveFocus();
  });

  it('shows the entries of an app in the apps menu in its place', async () => {
    const apps = [...APPS, homeEntriesApp()];
    const { view } = await homeAt(false, { 'GET apps': [{ body: { apps } }, { body: { apps } }] });
    await fireEvent.click(view.getByRole('button', { name: 'Apps' }));
    await vi.waitFor(() => expect(view.getAllByRole('menuitem')).toHaveLength(5));
    const items = view.getAllByRole('menuitem');
    expect(items.map((i) => i.textContent?.trim())).toEqual(['Example Org', 'Mail', 'Mail', 'Calendar', 'Contacts']);
    expect(items[3]).toHaveAttribute('href', '/webmail/calendar/');
    await fireEvent.keyDown(items[0]!, { key: 'Escape' });
    expect(view.queryByRole('menu')).toBeNull();
    expect(view.getByRole('button', { name: 'Apps' })).toHaveFocus();
  });

  it('opens the settings with ","', async () => {
    await homeAt(false);
    await fireEvent.keyDown(document.body, { key: ',' });
    expect(nav.goto).toHaveBeenLastCalledWith('/settings/profile');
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
    expect(within(sheet).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings/profile');
  });
});
