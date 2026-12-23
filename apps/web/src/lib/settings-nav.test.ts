import { describe, expect, it } from 'vitest';
import {
  FIRST_PAGE,
  isLegacy,
  isSectionHome,
  pageOf,
  panelGroups,
  parentOf,
  sectionEntry,
  sectionName,
  sectionOf,
} from '#lib/settings-nav.ts';

describe('settings navigation', () => {
  it('structures settings and administration into groups and pages', () => {
    expect(panelGroups('account').map((g) => [g.label, g.pages.map((p) => [p.label, p.route, p.icon])])).toEqual([
      [
        'Personal',
        [
          ['Profile', '/hub/account/profile', 'ti-user'],
          ['Security', '/hub/account/security', 'ti-lock'],
          ['Notifications', '/hub/account/notifications', 'ti-bell'],
          ['Log', '/hub/account/log', 'ti-list-search'],
        ],
      ],
      [
        'Display & language',
        [
          ['Appearance', '/hub/account/appearance', 'ti-palette'],
          ['Language & region', '/hub/account/language', 'ti-language'],
          ['General', '/hub/account/general', 'ti-adjustments-horizontal'],
        ],
      ],
    ]);
    // The canvas's groups and order: "Directory" with people and apps, then "System".
    expect(panelGroups('admin').map((g) => [g.label, g.pages.map((p) => p.id)])).toEqual([
      ['Directory', ['users', 'apps']],
      ['System', ['security', 'email', 'maintenance', 'updates', 'banner', 'audit-log']],
    ]);
    expect(panelGroups('admin').flatMap((g) => g.pages.map((p) => p.icon))).toEqual([
      'ti-users',
      'ti-grid-dots',
      'ti-shield-lock',
      'ti-mail',
      'ti-tool',
      'ti-cloud-download',
      'ti-speakerphone',
      'ti-list-details',
    ]);
  });

  it('gives every page a subtitle', () => {
    for (const section of ['account', 'admin'] as const) {
      for (const p of panelGroups(section).flatMap((g) => g.pages)) expect(p.desc, p.id).not.toBe('');
    }
  });

  it('finds the area and the page of an address, also of subpages', () => {
    expect(sectionOf('/hub/account')).toBe('account');
    expect(sectionOf('/hub/account/security')).toBe('account');
    expect(sectionOf('/hub/admin')).toBe('admin');
    expect(sectionOf('/hub/admin/audit-log')).toBe('admin');
    // The guest page "Confirm email" has no shell.
    expect(sectionOf('/confirm-email')).toBeNull();
    // Only the areas' own addresses: not the home page above them, nor what merely starts alike.
    expect(sectionOf('/hub/start')).toBeNull();
    expect(sectionOf('/hub')).toBeNull();
    expect(sectionOf('/hub/accounts')).toBeNull();
    expect(sectionOf('/hub/administrator')).toBeNull();
    expect(pageOf('/hub/account/profile')).toMatchObject({ id: 'profile', label: 'Profile' });
    expect(pageOf('/hub/admin/users/01J')?.id).toBe('users');
    // With a slash at the end too.
    expect(sectionOf('/hub/account/')).toBe('account');
    expect(pageOf('/hub/account/profile/')?.id).toBe('profile');
    expect(pageOf('/hub/account')).toBeNull();
    expect(pageOf('/hub/start')).toBeNull();
    expect(pageOf('/confirm-email')).toBeNull();
    expect(pageOf('/login')).toBeNull();
  });

  it('knows the areas under `/hub` only: `/settings` and `/admin` belong to none', () => {
    for (const path of [
      '/settings',
      '/settings/',
      '/settings/profile',
      '/admin',
      '/admin/',
      '/admin/users',
      '/admin/apps/mail',
    ]) {
      expect(sectionOf(path), path).toBeNull();
      expect(pageOf(path), path).toBeNull();
      expect(parentOf(path), path).toBeNull();
      expect(isSectionHome(path), path).toBe(false);
    }
  });

  it('knows the start of each area and its first page', () => {
    expect(isSectionHome('/hub/account')).toBe(true);
    expect(isSectionHome('/hub/admin/')).toBe(true);
    expect(isSectionHome('/hub/account/profile')).toBe(false);
    expect(isSectionHome('/hub/start')).toBe(false);
    expect(FIRST_PAGE).toEqual({ account: '/hub/account/profile', admin: '/hub/admin/users' });
    // An area opens on its first page, on the phone on its list.
    expect([sectionEntry('account', false), sectionEntry('admin', false)]).toEqual([
      '/hub/account/profile',
      '/hub/admin/users',
    ]);
    expect([sectionEntry('account', true), sectionEntry('admin', true)]).toEqual(['/hub/account', '/hub/admin']);
    expect(sectionName('account')).toBe('Account');
    expect(sectionName('admin')).toBe('Administration');
  });

  it('says what the administration’s pages are for, as the canvas words it', () => {
    const desc = (id: string) =>
      panelGroups('admin')
        .flatMap((g) => g.pages)
        .find((p) => p.id === id)?.desc;
    expect(desc('security')).toBe('Sign-in rules that apply to every account.');
    expect(desc('maintenance')).toBe('Maintenance mode, backups, and storage.');
  });

  it('knows the page a sub-page belongs to', () => {
    expect(parentOf('/hub/admin/apps/mail')).toMatchObject({ id: 'apps', route: '/hub/admin/apps', label: 'Apps' });
    expect(parentOf('/hub/admin/users/01J')?.id).toBe('users');
    // A page itself has none, with a trailing slash either; nor has the start of an area or another address.
    expect(parentOf('/hub/admin/apps')).toBeNull();
    expect(parentOf('/hub/admin/apps/')).toBeNull();
    expect(parentOf('/hub/admin')).toBeNull();
    expect(parentOf('/hub/account/profile')).toBeNull();
    expect(parentOf('/hub/start')).toBeNull();
  });

  it('flags the pages that still draw their own heading inside the frame', () => {
    const flagged = (section: 'account' | 'admin') =>
      panelGroups(section)
        .flatMap((g) => g.pages)
        .filter((p) => p.legacy)
        .map((p) => p.id);
    // Rebuilt on the frame's cards: every page of the account but General, and the whole administration.
    expect(flagged('account')).toEqual(['general']);
    expect(flagged('admin')).toEqual([]);
    expect(isLegacy('/hub/account/profile')).toBe(false);
    expect(isLegacy('/hub/account/appearance')).toBe(false);
    expect(isLegacy('/hub/account/language')).toBe(false);
    expect(isLegacy('/hub/account/general')).toBe(true);
    expect(isLegacy('/hub/admin/users')).toBe(false);
    expect(isLegacy('/hub/admin/apps')).toBe(false);
    // Every sub-page is: an app's page, the hub's own and a person's.
    expect(isLegacy('/hub/admin/apps/mail')).toBe(false);
    expect(isLegacy('/hub/admin/apps/hub')).toBe(false);
    expect(isLegacy('/hub/admin/users/01J')).toBe(false);
    expect(isLegacy('/hub/admin')).toBe(false);
    expect(isLegacy('/hub/start')).toBe(false);
  });
});
