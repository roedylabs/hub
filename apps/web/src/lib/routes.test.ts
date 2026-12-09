import { describe, expect, it } from 'vitest';
import { isGuestPath, needsUser, pageTitle, redirectFor } from '#lib/routes.ts';

describe('routes', () => {
  it('knows the guest pages and those that need a user', () => {
    for (const path of ['/setup', '/login', '/login/forgot', '/login/reset/t', '/invite/t', '/confirm-email']) {
      expect(isGuestPath(path), path).toBe(true);
      expect(needsUser(path), path).toBe(false);
    }
    for (const path of ['/', '/settings', '/settings/security', '/admin', '/admin/users']) {
      expect(needsUser(path), path).toBe(true);
    }
    // Other paths belong to the apps (or are the router's 404).
    for (const path of ['/mail/', '/settingsx', '/administrator', '/invite']) expect(needsUser(path), path).toBe(false);
  });

  it('redirects to the setup, the sign-in and on', () => {
    const guest = { setupRequired: false, authed: false };
    const user = { setupRequired: false, authed: true };
    expect(redirectFor('/login', { setupRequired: true, authed: false })).toEqual({ to: 'setup' });
    expect(redirectFor('/setup', { setupRequired: true, authed: false })).toBeNull();
    expect(redirectFor('/', guest)).toEqual({ to: 'login', next: '/' });
    expect(redirectFor('/settings', { ...guest, here: '/settings?x=1' })).toEqual({
      to: 'login',
      next: '/settings?x=1',
    });
    expect(redirectFor('/setup', guest)).toEqual({ to: 'login', next: '/' });
    expect(redirectFor('/login', guest)).toBeNull();
    expect(redirectFor('/mail/', guest)).toBeNull();
    expect(redirectFor('/login', user)).toEqual({ to: 'next' });
    expect(redirectFor('/login', { ...user, reauth: true })).toBeNull();
    expect(redirectFor('/login/forgot', user)).toBeNull();
    expect(redirectFor('/setup', user)).toEqual({ to: 'home' });
    expect(redirectFor('/setup', { ...user, leavingSetup: true })).toBeNull();
    expect(redirectFor('/', user)).toBeNull();
  });

  it('titles the pages', () => {
    expect(pageTitle({ path: '/', appName: 'Example Org' })).toBe('Example Org');
    expect(pageTitle({ path: '/login', appName: 'Example Org', auth: 'Sign in · Example Org' })).toBe(
      'Sign in · Example Org',
    );
    expect(pageTitle({ path: '/confirm-email', appName: 'Example Org' })).toBe('Confirm email address – Example Org');
  });

  it('names the account and administration pages and the start of their areas (WCAG 2.4.2)', () => {
    expect(pageTitle({ path: '/settings/profile', appName: 'Example Org' })).toBe('Profile · Settings · Example Org');
    expect(pageTitle({ path: '/admin/audit-log', appName: 'Example Org' })).toBe(
      'Audit log · Administration · Example Org',
    );
    // A sub-page takes the page it belongs to.
    expect(pageTitle({ path: '/admin/apps/mail', appName: 'Example Org' })).toBe('Apps · Administration · Example Org');
    expect(pageTitle({ path: '/settings', appName: 'Example Org' })).toBe('Settings · Example Org');
    expect(pageTitle({ path: '/admin', appName: 'Example Org' })).toBe('Administration · Example Org');
    expect(pageTitle({ path: '/admin/users', appName: 'Example Org', error: '403' })).toBe(
      'Access denied – Example Org',
    );
  });
});
