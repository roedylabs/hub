import { isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { loginHref } from '#lib/next.ts';
import { HOME_PATH, redirectFor } from '#lib/routes.ts';
import { load as root } from './+page.ts';
import { load as hub } from './hub/+page.ts';

/** Where the router goes on from an address without a page of its own. */
function leadsTo(load: () => never): string {
  try {
    load();
  } catch (error) {
    if (isRedirect(error)) return error.location;
    throw error;
  }
}

// `/hub/` is `/hub` to the router, which drops the slash at the end.
describe.each([
  ['/', root],
  ['/hub', hub],
])('`%s`', (_, load) => {
  it('leads to the home page', () => {
    expect(leadsTo(load)).toBe('/hub/start');
    expect(leadsTo(load)).toBe(HOME_PATH);
  });

  it('shows the home page to a signed-in account', () => {
    expect(redirectFor(leadsTo(load), { setupRequired: false, authed: true })).toBeNull();
  });

  it('sends guests on to the sign-in, which leads home by itself', () => {
    const to = redirectFor(leadsTo(load), { setupRequired: false, authed: false });
    expect(to).toEqual({ to: 'login', next: '/hub/start' });
    expect(loginHref('/hub/start')).toBe('/login');
  });

  it('sends everyone on to the setup while no administrator exists', () => {
    expect(redirectFor(leadsTo(load), { setupRequired: true, authed: false })).toEqual({ to: 'setup' });
  });
});
