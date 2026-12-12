import { describe, expect, it } from 'vitest';
import {
  FIRST_PAGE,
  isLegacy,
  isSectionHome,
  pageOf,
  panelGroups,
  parentOf,
  sectionName,
  sectionOf,
} from '#lib/settings-nav.ts';

describe('settings navigation', () => {
  it('structures settings and administration into groups and pages', () => {
    expect(panelGroups('account').map((g) => [g.label, g.pages.map((p) => [p.label, p.route, p.icon])])).toEqual([
      [
        'Personal',
        [
          ['Profile', '/settings/profile', 'ti-user'],
          ['Security', '/settings/security', 'ti-lock'],
          ['Notifications', '/settings/notifications', 'ti-bell'],
          ['Log', '/settings/log', 'ti-list-search'],
        ],
      ],
      [
        'Display & language',
        [
          ['Appearance', '/settings/appearance', 'ti-palette'],
          ['Language & region', '/settings/language', 'ti-language'],
          ['General', '/settings/general', 'ti-adjustments-horizontal'],
        ],
      ],
    ]);
    expect(panelGroups('admin').map((g) => [g.label, g.pages.map((p) => p.id)])).toEqual([
      [null, ['users', 'apps', 'organization', 'branding']],
      ['System', ['security', 'email', 'maintenance', 'updates', 'banner', 'audit-log']],
    ]);
    expect(panelGroups('admin').flatMap((g) => g.pages.map((p) => p.icon))).toEqual([
      'ti-users',
      'ti-grid-dots',
      'ti-building',
      'ti-brush',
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
    expect(sectionOf('/settings')).toBe('account');
    expect(sectionOf('/settings/security')).toBe('account');
    expect(sectionOf('/admin')).toBe('admin');
    expect(sectionOf('/admin/audit-log')).toBe('admin');
    // The guest page "Confirm email" has no shell.
    expect(sectionOf('/confirm-email')).toBeNull();
    expect(sectionOf('/')).toBeNull();
    expect(sectionOf('/accounts')).toBeNull();
    expect(sectionOf('/administration')).toBeNull();
    expect(pageOf('/settings/profile')).toMatchObject({ id: 'profile', label: 'Profile' });
    expect(pageOf('/admin/users/01J')?.id).toBe('users');
    expect(pageOf('/settings')).toBeNull();
    expect(pageOf('/confirm-email')).toBeNull();
    expect(pageOf('/login')).toBeNull();
  });

  it('knows the start of each area and its first page', () => {
    expect(isSectionHome('/settings')).toBe(true);
    expect(isSectionHome('/admin/')).toBe(true);
    expect(isSectionHome('/settings/profile')).toBe(false);
    expect(isSectionHome('/')).toBe(false);
    expect(FIRST_PAGE).toEqual({ account: '/settings/profile', admin: '/admin/users' });
    expect(sectionName('account')).toBe('Account');
    expect(sectionName('admin')).toBe('Administration');
  });

  it('says what the administration’s pages are for, as the canvas words it', () => {
    const desc = (id: string) =>
      panelGroups('admin')
        .flatMap((g) => g.pages)
        .find((p) => p.id === id)?.desc;
    expect(desc('organization')).toBe('Company details, support, and legal.');
    expect(desc('security')).toBe('Sign-in rules that apply to every account.');
    expect(desc('maintenance')).toBe('Maintenance mode, backups, and storage.');
  });

  it('knows the page a sub-page belongs to', () => {
    expect(parentOf('/admin/apps/mail')).toMatchObject({ id: 'apps', route: '/admin/apps', label: 'Apps' });
    expect(parentOf('/admin/users/01J')?.id).toBe('users');
    // A page itself has none, with a trailing slash either; nor has the start of an area or another address.
    expect(parentOf('/admin/apps')).toBeNull();
    expect(parentOf('/admin/apps/')).toBeNull();
    expect(parentOf('/admin')).toBeNull();
    expect(parentOf('/settings/profile')).toBeNull();
    expect(parentOf('/')).toBeNull();
  });

  it('flags the pages that still draw their own heading inside the frame', () => {
    const flagged = (section: 'account' | 'admin') =>
      panelGroups(section)
        .flatMap((g) => g.pages)
        .filter((p) => p.legacy)
        .map((p) => p.id);
    // Rebuilt on the frame's cards: Profile, Security, Notifications and Log; Users, a person's page and Security.
    expect(flagged('account')).toEqual(['appearance', 'language', 'general']);
    expect(flagged('admin')).toEqual([
      'apps',
      'organization',
      'branding',
      'email',
      'maintenance',
      'updates',
      'banner',
      'audit-log',
    ]);
    expect(isLegacy('/settings/profile')).toBe(false);
    expect(isLegacy('/settings/general')).toBe(true);
    expect(isLegacy('/admin/users')).toBe(false);
    // A sub-page has its own flag: an app's page is flagged, a person's page is built on the cards.
    expect(isLegacy('/admin/apps/mail')).toBe(true);
    expect(isLegacy('/admin/users/01J')).toBe(false);
    expect(isLegacy('/admin')).toBe(false);
    expect(isLegacy('/')).toBe(false);
  });
});
