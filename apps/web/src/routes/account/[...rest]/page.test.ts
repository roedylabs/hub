// The transitional redirect from the old settings addresses (removed with the server's new links).
import { isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { load } from './+page.ts';

function target(rest: string, search = ''): string {
  try {
    void load({ params: { rest }, url: new URL(`http://localhost/account/${rest}${search}`) } as never);
  } catch (e) {
    if (isRedirect(e)) return e.location;
    throw e;
  }
  throw new Error('no redirect');
}

describe('/account/…', () => {
  it('leads to the same page under /settings', () => {
    expect(target('')).toBe('/settings');
    expect(target('security')).toBe('/settings/security');
    expect(target('no-account', '?next=%2Fmail%2F')).toBe('/settings/no-account?next=%2Fmail%2F');
  });

  it('leads the old confirmation link to /confirm-email', () => {
    expect(target('confirm-email/b3Xr8kQ2vN')).toBe('/confirm-email?token=b3Xr8kQ2vN');
  });
});
