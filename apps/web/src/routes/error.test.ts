import { render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

/** The organization of `TEST_CONFIG`: its brand, "Contact support" and its links (legal notice, privacy policy). */
function expectOrganization(title: string) {
  expect(document.title).toBe(`${title} – Example Org`);
  expect(screen.getByText('Example Org')).toHaveClass('name');
  expect(screen.getByRole('link', { name: 'Contact support' }).getAttribute('href')).toMatch(
    /^mailto:support@example\.com\?subject=/,
  );
  const footer = within(screen.getByRole('contentinfo'));
  expect(footer.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Legal notice', 'https://example.com/imprint'],
    ['Privacy', 'https://example.com/privacy'],
  ]);
}

/** The hub's own brand, without "Contact support" and links: the configuration did not load. */
function expectHub() {
  expect(screen.getByText('Roedy Hub')).toHaveClass('name');
  expect(screen.queryByRole('link', { name: 'Contact support' })).toBeNull();
  expect(screen.queryByRole('contentinfo')).toBeNull();
}

describe('error page of the router', () => {
  it('shows the 404 in the organization’s brand once the layout has loaded the session', async () => {
    const { calls } = mockApi({});
    page.status = 404;
    session.status = 'loading';
    const view = render(ErrorPage);
    // So that the brand does not change under the eyes.
    expect(view.queryByRole('heading')).toBeNull();
    session.config = TEST_CONFIG;
    session.status = 'ready';
    expect(await view.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expectOrganization('Page not found');
    expect(view.getByRole('button', { name: 'Go to overview' })).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('shows the hub’s own brand when the session could not be loaded', () => {
    page.status = 404;
    session.status = 'error';
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expectHub();
  });

  it('shows any other router error as 500 with "Try again"', () => {
    page.status = 418;
    session.status = 'ready';
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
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
  ])('shows %s at the same address in the organization’s brand', async (code, title) => {
    const { calls } = mockApi({ 'GET public/config': [{ body: TEST_CONFIG }] });
    gateway(code);
    page.status = 404;
    const view = render(ErrorPage);
    expect(view.queryByRole('heading')).toBeNull();
    expect(await view.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expectOrganization(title);
    // The layout loads nothing here; the page only the configuration, once.
    expect(calls.map((call) => call.path)).toEqual(['public/config']);
  });

  it('shows the hub’s own brand when the configuration does not load', async () => {
    mockApi({ 'GET public/config': [{ status: 500, body: { error: 'internal' } }] });
    gateway('app_unreachable');
    page.status = 404;
    const view = render(ErrorPage);
    expect(await view.findByRole('heading', { level: 1, name: 'App not reachable' })).toBeInTheDocument();
    expectHub();
  });

  it('shows the hub’s own brand when the configuration stalls past its deadline', async () => {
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
    expectHub();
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
    gateway('maintenance');
    page.status = 404;
    const view = render(ErrorPage);
    expect(await view.findByText(/New hardware\./)).toHaveClass('note');
    expect(view.getByText(/Expected back at about/)).toBeInTheDocument();
    // "Try again" and "Go to overview": signing out is the hub's maintenance page's (the layout's).
    expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Go to overview' })).toBeInTheDocument();
  });
});
