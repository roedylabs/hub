import { isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { loginHref } from '#lib/next.ts';
import { HOME_PATH, redirectFor } from '#lib/routes.ts';
import { load } from './+page.ts';
import { trailingSlash } from './hub/+page.ts';

/** Where the router goes on from `/`. */
function leadsTo(): string {
  try {
    load();
  } catch (error) {
    if (isRedirect(error)) return error.location;
    throw error;
  }
}

describe('the root `/`', () => {
  it('leads to the home page, whose address ends with a slash', () => {
    expect(leadsTo()).toBe('/hub/');
    expect(leadsTo()).toBe(HOME_PATH);
    expect(trailingSlash).toBe('always');
  });

  it('shows the home page to a signed-in account', () => {
    expect(redirectFor(leadsTo(), { setupRequired: false, authed: true })).toBeNull();
  });

  it('sends guests on to the sign-in, which leads home by itself', () => {
    const to = redirectFor(leadsTo(), { setupRequired: false, authed: false });
    expect(to).toEqual({ to: 'login', next: '/hub/' });
    expect(loginHref('/hub/')).toBe('/login');
  });

  it('sends everyone on to the setup while no administrator exists', () => {
    expect(redirectFor(leadsTo(), { setupRequired: true, authed: false })).toEqual({ to: 'setup' });
  });
});
