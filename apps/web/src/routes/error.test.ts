import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { CONFIG_WAIT_MS, session } from '#lib/state/session.svelte.ts';
import { page } from '#lib/test/page.svelte.ts';
import { resetSignedIn, TEST_CONFIG } from '#lib/test/signed-in.ts';
import ErrorPage from './+error.svelte';

vi.mock('$app/state', () => ({ page }));

afterEach(() => {
  vi.restoreAllMocks();
  resetSignedIn();
  document.head.querySelector('meta[name="roedy-error"]')?.remove();
});

function gateway(code: string) {
  const meta = document.createElement('meta');
  meta.name = 'roedy-error';
  meta.content = code;
  document.head.append(meta);
}

/** The hub's brand – its logo and "Roedy Hub" – and no link but the way home, which "No connection" does without. */
function expectHubBrand(title: string) {
  expect(document.title).toBe(`${title} – Roedy Hub`);
  const name = screen.getByText('Roedy Hub');
  expect(name).toHaveClass('name');
  expect(name.closest('.brand')?.querySelector('.logo .app-icon')).toHaveAttribute('data-app', 'hub');
  expect(screen.queryByRole('contentinfo')).toBeNull();
  const home = title === 'No connection' ? [] : [screen.getByRole('link', { name: 'Go to overview' })];
  expect(screen.queryAllByRole('link')).toEqual(home);
}

describe('error page of the router', () => {
  it('shows the 404 in the hub’s brand once the layout has loaded the session', async () => {
    const { calls } = mockApi({});
    page.status = 404;
    session.status = 'loading';
    const view = render(ErrorPage);
    // Not before the configuration is there.
    expect(view.queryByRole('heading')).toBeNull();
    session.config = TEST_CONFIG;
    session.status = 'ready';
    expect(await view.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expectHubBrand('Page not found');
    expect(calls).toEqual([]);
  });

  it('shows the 404 in the hub’s brand when the session could not be loaded', () => {
    page.status = 404;
    session.status = 'error';
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expectHubBrand('Page not found');
  });

  it('shows any other router error as 500 with "Try again"', () => {
    page.status = 418;
    session.status = 'ready';
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('shows the offline page when a file of the page did not load without a connection, and loads it once there is one', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', Object.assign(new URL('http://localhost/hub/account/profile'), { reload }));
    const asked = vi.fn(() => Promise.reject<Response>(new TypeError('Failed to fetch')));
    vi.stubGlobal('fetch', asked);
    page.status = 500;
    page.error = { message: 'Internal Error', offline: true };
    onTestFinished(() => {
      page.error = null;
    });
    session.status = 'error';
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: 'No connection' })).toBeInTheDocument();
    expectHubBrand('No connection');
    asked.mockResolvedValue(new Response());
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(asked.mock.calls).toEqual([
      ['http://localhost/hub/account/profile', expect.objectContaining({ method: 'HEAD' })],
    ]);
  });

  it('ignores an unknown code of the gateway', () => {
    gateway('<script>');
    page.status = 404;
    session.status = 'ready';
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });
});

describe('error page of the gateway', () => {
  it.each([
    ['no_app_access', 'No access to this app'],
    ['origin_mismatch', 'Access denied'],
    ['app_unreachable', 'App not reachable'],
    ['app_not_ready', 'App not ready yet'],
    ['app_disabled', 'App switched off'],
    ['maintenance', 'Down for maintenance'],
    ['app_timeout', 'The app took too long'],
    ['not_found', 'Page not found'],
  ])('shows %s at the same address in the hub’s brand', async (code, title) => {
    const { calls } = mockApi({ 'GET public/config': [{ body: TEST_CONFIG }] });
    gateway(code);
    page.status = 404;
    const view = render(ErrorPage);
    expect(view.queryByRole('heading')).toBeNull();
    expect(await view.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expectHubBrand(title);
    // The layout loads nothing here; the page only the configuration, once.
    expect(calls.map((call) => call.path)).toEqual(['public/config']);
  });

  it('shows the page in the hub’s brand when the configuration does not load', async () => {
    mockApi({ 'GET public/config': [{ status: 500, body: { error: 'internal' } }] });
    gateway('app_unreachable');
    page.status = 404;
    const view = render(ErrorPage);
    expect(await view.findByRole('heading', { level: 1, name: 'App not reachable' })).toBeInTheDocument();
    expectHubBrand('App not reachable');
  });

  it('shows the page in the hub’s brand once the configuration stalls past its deadline', async () => {
    // The configuration hangs until its deadline ends it.
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    vi.stubGlobal(
      'fetch',
      (_: string, init: RequestInit = {}) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation timed out.', 'TimeoutError')),
          ),
        ),
    );
    gateway('app_unreachable');
    page.status = 404;
    const view = render(ErrorPage);
    await Promise.resolve();
    expect(timeout).toHaveBeenCalledWith(CONFIG_WAIT_MS);
    expect(view.queryByRole('heading')).toBeNull();
    deadline.abort();
    expect(await view.findByRole('heading', { level: 1, name: 'App not reachable' })).toBeInTheDocument();
    expectHubBrand('App not reachable');
  });

  it('shows the administrators’ notice and the expected end on the maintenance page', async () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    mockApi({
      'GET public/config': [
        {
          body: {
            ...TEST_CONFIG,
            maintenance: { message: { en: 'New hardware.', de: 'Neue Hardware.' }, until, manage: null },
          },
        },
      ],
    });
    localStorage.setItem('roedy.hub.prefs', JSON.stringify({ time_format: '12h' }));
    gateway('maintenance');
    page.status = 404;
    const view = render(ErrorPage);
    expect(await view.findByText(/New hardware\./)).toHaveClass('note');
    // Without the account's settings, which this page does not load: the time format stored in this browser.
    expect(view.getByText(/Expected back at about .*\d{1,2}:\d\d [AP]M\./)).toBeInTheDocument();
    // "Try again" and "Go to overview": signing out is the hub's maintenance page's (the layout's).
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Go to overview' })).toBeInTheDocument();
  });
});
