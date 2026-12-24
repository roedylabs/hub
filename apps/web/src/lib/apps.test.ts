import { afterEach, describe, expect, it } from 'vitest';
import {
  accessOptions,
  appName,
  appStatus,
  codeLeft,
  codeValidity,
  defaultAccess,
  defaultRole,
  eventsProblem,
  roleName,
  shownEntries,
  textIn,
  usersText,
} from '#lib/apps.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { disabledApp, homeApp, homeEntriesApp, offlineApp, pairedApp, pendingApp } from '#lib/test/apps.ts';

const NOW = Date.parse('2026-10-26T12:00:00Z');

afterEach(() => prefs.reset());

describe('apps', () => {
  it('shows the entries in their apps’ places, keyed by app and entry, with their app’s status', () => {
    const shown = shownEntries([homeEntriesApp({ status: 'offline' }), homeApp()]);
    expect(shown.map((e) => [e.key, e.slug, e.id, e.name, e.url, e.status])).toEqual([
      ['webmail/mail', 'webmail', 'mail', 'Mail', '/webmail/mail', 'offline'],
      ['webmail/calendar', 'webmail', 'calendar', 'Calendar', '/webmail/calendar', 'offline'],
      ['webmail/contacts', 'webmail', 'contacts', 'Contacts', '/webmail/contacts', 'offline'],
      ['mail', 'mail', null, 'Mail', '/mail/', 'online'],
    ]);
  });

  it('takes texts in the interface’s language, otherwise English', () => {
    expect(textIn({ en: 'Mail', de: 'Post' })).toBe('Mail');
    prefs.set({ lang: 'de' });
    expect(textIn({ en: 'Mail', de: 'Post' })).toBe('Post');
    expect(textIn({ en: 'Only' })).toBe('Only');
    expect(textIn(null, 'fallback')).toBe('fallback');
    // Remembered on the device: back to English for the other tests.
    prefs.set({ lang: 'en' });
  });

  it('names a pending app by its slug', () => {
    expect(appName(pairedApp())).toBe('Mail');
    expect(appName(pendingApp())).toBe('wiki');
  });

  it('knows the default role, role names and what a new user gets', () => {
    expect(defaultRole(pairedApp())?.id).toBe('user');
    expect(defaultRole(pendingApp())).toBeNull();
    expect(roleName(pairedApp(), 'admin')).toBe('Administrator');
    expect(roleName(pairedApp(), 'gone')).toBe('gone');
    expect(defaultAccess(pairedApp())).toBe('user');
    expect(defaultAccess(offlineApp())).toBeNull();
  });

  it('offers "No access" and the roles, the current one checked', () => {
    expect(accessOptions(pairedApp(), 'admin').map((o) => [o.value, o.label, o.isDefault, o.on])).toEqual([
      [null, 'No access', false, false],
      ['user', 'User', true, false],
      ['admin', 'Administrator', false, true],
    ]);
    expect(accessOptions(pairedApp(), null)[0]?.on).toBe(true);
    expect(accessOptions(pairedApp(), null)[1]?.desc).toBe('Reads and sends email');
  });

  it('describes the status: online, offline, not checked, pending with its code', () => {
    expect(appStatus(pairedApp(), NOW)).toMatchObject({
      kind: 'online',
      label: 'Online',
      detail: 'Last contact 2 min ago',
    });
    expect(appStatus(offlineApp(), NOW)).toMatchObject({
      kind: 'offline',
      label: 'Offline',
      detail: 'Last online 3 hours ago',
    });
    expect(appStatus(offlineApp({ online_at: null }), NOW).detail).toBe('Never online yet');
    expect(appStatus(pairedApp({ health: null, contacted_at: null }), NOW)).toMatchObject({
      kind: 'unknown',
      detail: '',
    });
    expect(appStatus(pendingApp('2026-10-26T12:09:30Z'), NOW)).toMatchObject({
      kind: 'pending',
      label: 'Waiting for pairing',
      detail: 'Pairing code valid for 10 min',
    });
    expect(appStatus(pendingApp('2026-10-26T11:00:00Z'), NOW).detail).toBe('Pairing code expired');
    expect(appStatus(pendingApp('', { pairing: null }), NOW).detail).toBe('Pairing code expired');
  });

  it('puts "Switched off" before every other status', () => {
    expect(appStatus(disabledApp(), NOW)).toMatchObject({
      kind: 'disabled',
      label: 'Switched off',
      detail: 'Hidden for everyone',
      icon: 'ti-eye-off',
    });
    expect(appStatus(disabledApp({ health: 'offline' }), NOW).kind).toBe('disabled');
    expect(appStatus(pendingApp('2026-10-26T12:09:30Z', { enabled: false }), NOW).kind).toBe('disabled');
    // Its events wait on purpose: no problem to report.
    expect(eventsProblem(disabledApp(), NOW)).toBe('');
  });

  it('counts down a pairing code by the minute and tells an expired one', () => {
    expect(codeLeft(pendingApp('2026-10-26T12:09:30Z'), NOW)).toBe('10 min');
    expect(codeLeft(pendingApp('2026-10-26T12:00:01Z'), NOW)).toBe('1 min');
    expect(codeLeft(pendingApp('2026-10-26T12:00:00Z'), NOW)).toBeNull();
    // A new one is valid for 15 minutes, also where the server's clock is a little ahead.
    expect(codeLeft(pendingApp('2026-10-26T12:15:00Z'), NOW)).toBe('15 min');
    expect(codeLeft(pendingApp('2026-10-26T12:15:08Z'), NOW)).toBe('15 min');
    expect(codeLeft(pendingApp('2026-10-26T12:14:00Z'), NOW)).toBe('14 min');
    expect(codeLeft(pairedApp(), NOW)).toBeNull();
    // Switched off, the code still runs: the status no longer says how long.
    const off = pendingApp('2026-10-26T12:09:30Z', { enabled: false });
    expect([appStatus(off, NOW).detail, codeValidity(off, NOW)]).toEqual([
      'Hidden for everyone',
      'Pairing code valid for 10 min',
    ]);
    expect(codeValidity(pairedApp(), NOW)).toBe('Pairing code expired');
  });

  it('counts people', () => {
    expect([0, 1, 2].map(usersText)).toEqual(['0 users', '1 user', '2 users']);
  });

  it('reports failing event deliveries', () => {
    expect(eventsProblem(pairedApp(), NOW)).toBe('');
    expect(eventsProblem(offlineApp(), NOW)).toBe('Events can’t be delivered (first failure 2 hours ago, 4 waiting).');
    const given = offlineApp({ events: { ...offlineApp().events, given_up: true, retry_at: null } });
    expect(eventsProblem(given, NOW)).toBe(
      'Events haven’t been delivered for 7 days. The hub waits until the app is back.',
    );
  });
});
