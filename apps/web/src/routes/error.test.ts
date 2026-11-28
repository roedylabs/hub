import { render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRAND0 } from '@roedy/ui';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { page } from '#lib/test/page.svelte.ts';
import ErrorPage from './+error.svelte';

vi.mock('$app/state', () => ({ page }));

afterEach(() => {
  vi.unstubAllGlobals();
  page.status = 200;
  document.head.querySelector('meta[name="roedy-error"]')?.remove();
});

function gateway(code: string) {
  const meta = document.createElement('meta');
  meta.name = 'roedy-error';
  meta.content = code;
  document.head.append(meta);
}

describe('error page of the router and the gateway', () => {
  it('shows the router’s 404 for an unknown address', () => {
    page.status = 404;
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });

  it('shows any other router error as 500', () => {
    page.status = 418;
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeInTheDocument();
  });

  it.each([
    ['no_app_access', 'No access to this app'],
    ['origin_mismatch', 'Access denied'],
    ['app_unreachable', 'App not reachable'],
    ['app_not_ready', 'App not ready yet'],
    ['app_disabled', 'App switched off'],
    ['maintenance', 'Down for maintenance'],
    ['app_timeout', 'The app took too long'],
    ['not_found', 'Page not found'],
  ])('shows the gateway’s error %s at the same address', (code, title) => {
    gateway(code);
    page.status = 404;
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
  });

  it('shows the administrators’ notice and the expected end on the maintenance page', async () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const { calls } = mockApi({
      'GET public/config': [
        {
          body: {
            name: 'Example Org',
            branding: BRAND0,
            org: { email: 'help@example.com' },
            setup_required: false,
            maintenance: { message: { en: 'New hardware.', de: 'Neue Hardware.' }, until, manage: null },
          },
        },
      ],
    });
    gateway('maintenance');
    page.status = 404;
    const view = render(ErrorPage);
    expect(await view.findByText(/New hardware\./)).toBeInTheDocument();
    expect(view.getByText(/Expected back at about/)).toBeInTheDocument();
    expect(calls.map((c) => c.path)).toEqual(['public/config']);
  });

  it('ignores an unknown code of the gateway', () => {
    gateway('<script>');
    page.status = 404;
    const view = render(ErrorPage);
    expect(view.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });
});
