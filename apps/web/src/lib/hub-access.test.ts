import { afterEach, describe, expect, it } from 'vitest';
import { hubAccess } from '#lib/hub-access.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';

const rows = (admin: boolean) => hubAccess(admin).map((e) => [e.app, e.name, e.open, e.value]);

afterEach(() => prefs.reset());

describe('the hub’s entries a person opens', () => {
  it('gives everyone Start and Account, and Admin with the role Administrator', () => {
    expect(rows(true)).toEqual([
      ['start', 'Start', true, 'Always'],
      ['account', 'Account', true, 'Always'],
      ['admin', 'Admin', true, 'Administrator'],
    ]);
    expect(rows(false)).toEqual([
      ['start', 'Start', true, 'Always'],
      ['account', 'Account', true, 'Always'],
      ['admin', 'Admin', false, 'No access'],
    ]);
    expect(hubAccess(false).map((e) => e.desc)).toEqual([
      'Start page with the apps',
      'Profile, security, and settings',
      'Users, apps, and system',
    ]);
  });

  it('speaks the interface’s language', () => {
    prefs.set({ lang: 'de' });
    expect(hubAccess(false).map((e) => e.value)).toEqual(['Immer', 'Immer', 'Kein Zugriff']);
    expect(hubAccess(true)[2]?.desc).toBe('Benutzer, Apps und System');
  });
});
