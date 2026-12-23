import { describe, expect, it } from 'vitest';
import { HOME_PATH, hubPageOf, isGuestPath, isHome, needsUser, pageTitle, redirectFor } from '#lib/routes.ts';

describe('routes', () => {
  it('knows the guest pages and those that need a user', () => {
    for (const path of ['/setup', '/login', '/login/forgot', '/login/reset/t', '/invite/t', '/confirm-email']) {
      expect(isGuestPath(path), path).toBe(true);
      expect(needsUser(path), path).toBe(false);
    }
    // With and without the slash at the end: the router opens both.
    for (const path of [
      '/hub/start',
      '/hub/start/',
      '/hub/start/notifications',
      '/hub/start/notifications/',
      '/hub/account',
      '/hub/account/',
      '/hub/account/security',
      '/hub/account/security/',
      '/hub/admin',
      '/hub/admin/users',
      '/hub/admin/users/',
    ]) {
      expect(needsUser(path), path).toBe(true);
      expect(isGuestPath(path), path).toBe(false);
    }
    // Other paths belong to the apps (or are the router's 404); `/` and `/hub` only lead on to the home page.
    for (const path of [
      '/',
      '/hub',
      '/hub/',
      '/mail/',
      '/hubs/',
      '/hub/accounts',
      '/hub/administrator',
      '/hub/starter',
      '/hub/start/x',
      '/hub/start/notifications/x',
      '/invite',
    ]) {
      expect(needsUser(path), path).toBe(false);
    }
  });

  it('knows the hub’s own pages: the dashboard and Notifications', () => {
    for (const path of ['/hub/start', '/hub/start/']) expect(hubPageOf(path), path).toBe('dashboard');
    for (const path of ['/hub/start/notifications', '/hub/start/notifications/']) {
      expect(hubPageOf(path), path).toBe('notifications');
    }
    for (const path of ['/', '/hub', '/hub/start/notifications/x', '/hub/account/notifications', '/hub/admin']) {
      expect(hubPageOf(path), path).toBeNull();
    }
  });

  it('knows the home page with and without a slash at its end, and nothing else', () => {
    expect(HOME_PATH).toBe('/hub/start');
    for (const path of ['/hub/start', '/hub/start/']) expect(isHome(path), path).toBe(true);
    for (const path of ['/', '', '/hub', '/hub/start//', '/hub/starter', '/hub/account', '/start', '/mail/hub/start']) {
      expect(isHome(path), path).toBe(false);
    }
  });

  it('has no page and no redirect outside its areas: the router’s 404, signed in or not', () => {
    for (const path of ['/settings', '/settings/profile', '/admin', '/admin/users', '/start', '/notifications']) {
      expect(needsUser(path), path).toBe(false);
      expect(isGuestPath(path), path).toBe(false);
      for (const authed of [true, false]) {
        expect(redirectFor(path, { setupRequired: false, authed }), path).toBeNull();
      }
    }
  });

  it('redirects to the setup, the sign-in and on', () => {
    const guest = { setupRequired: false, authed: false };
    const user = { setupRequired: false, authed: true };
    expect(redirectFor('/login', { setupRequired: true, authed: false })).toEqual({ to: 'setup' });
    expect(redirectFor('/setup', { setupRequired: true, authed: false })).toBeNull();
    expect(redirectFor('/hub/start', { setupRequired: true, authed: false })).toEqual({ to: 'setup' });
    expect(redirectFor('/hub/start', guest)).toEqual({ to: 'login', next: '/hub/start' });
    expect(redirectFor('/hub/start/notifications', guest)).toEqual({ to: 'login', next: '/hub/start/notifications' });
    expect(redirectFor('/hub/account', { ...guest, here: '/hub/account?x=1' })).toEqual({
      to: 'login',
      next: '/hub/account?x=1',
    });
    expect(redirectFor('/setup', guest)).toEqual({ to: 'login', next: '/hub/start' });
    expect(redirectFor('/login', guest)).toBeNull();
    expect(redirectFor('/mail/', guest)).toBeNull();
    expect(redirectFor('/login', user)).toEqual({ to: 'next' });
    expect(redirectFor('/login', { ...user, reauth: true })).toBeNull();
    expect(redirectFor('/login/forgot', user)).toBeNull();
    expect(redirectFor('/setup', user)).toEqual({ to: 'home' });
    expect(redirectFor('/setup', { ...user, leavingSetup: true })).toBeNull();
    expect(redirectFor('/hub/start', user)).toBeNull();
    expect(redirectFor('/hub/start/notifications', user)).toBeNull();
  });

  it('titles the pages', () => {
    // The hub's own pages belong to Start, as others to Account and Administration.
    expect(pageTitle({ path: '/hub/start', appName: 'Roedy Hub' })).toBe('Dashboard · Start · Roedy Hub');
    expect(pageTitle({ path: '/hub/start/notifications', appName: 'Roedy Hub' })).toBe(
      'Notifications · Start · Roedy Hub',
    );
    expect(pageTitle({ path: '/login', appName: 'Roedy Hub', auth: 'Sign in · Roedy Hub' })).toBe(
      'Sign in · Roedy Hub',
    );
    expect(pageTitle({ path: '/confirm-email', appName: 'Roedy Hub' })).toBe('Confirm email address – Roedy Hub');
  });

  it('names the account and administration pages and the start of their areas (WCAG 2.4.2)', () => {
    expect(pageTitle({ path: '/hub/account/profile', appName: 'Roedy Hub' })).toBe('Profile · Account · Roedy Hub');
    expect(pageTitle({ path: '/hub/admin/audit-log', appName: 'Roedy Hub' })).toBe(
      'Audit log · Administration · Roedy Hub',
    );
    // A sub-page takes the page it belongs to.
    expect(pageTitle({ path: '/hub/admin/apps/mail', appName: 'Roedy Hub' })).toBe('Apps · Administration · Roedy Hub');
    expect(pageTitle({ path: '/hub/account', appName: 'Roedy Hub' })).toBe('Account · Roedy Hub');
    expect(pageTitle({ path: '/hub/admin', appName: 'Roedy Hub' })).toBe('Administration · Roedy Hub');
    expect(pageTitle({ path: '/hub/admin/users', appName: 'Roedy Hub', error: '403' })).toBe(
      'Access denied – Roedy Hub',
    );
  });
});
