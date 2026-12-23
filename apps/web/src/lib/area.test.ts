import { describe, expect, it } from 'vitest';
import { areaAccent } from '#lib/area.ts';

describe('areaAccent', () => {
  it.each([
    ['/hub/start', 'honey'],
    ['/hub/start/', 'honey'],
    ['/hub/start/notifications', 'honey'],
    ['/hub/start/notifications/', 'honey'],
    ['/login', 'apricot'],
    ['/login/reset', 'apricot'],
    ['/setup', 'apricot'],
    ['/invite/abc', 'apricot'],
    ['/confirm-email', 'apricot'],
    ['/nowhere', 'apricot'],
    ['/hub/account', 'orchid'],
    ['/hub/account/appearance', 'orchid'],
    ['/hub/account/security/passkeys', 'orchid'],
    ['/hub/admin', 'lavender'],
    ['/hub/admin/users/01J', 'lavender'],
    // Only the area's own addresses, not what merely starts alike, nor `/hub` above them.
    ['/hub', 'apricot'],
    ['/hub/starter', 'apricot'],
    ['/hub/accounts', 'apricot'],
    ['/hub/start/notifications/all', 'apricot'],
    ['/hub/administrator', 'apricot'],
    ['/settings/profile', 'apricot'],
    ['/admin', 'apricot'],
    ['/admin/users', 'apricot'],
  ] as const)('gives %s the colour %s', (path, accent) => {
    expect(areaAccent(path)).toBe(accent);
  });

  it('gives an error page the hub’s colour, whatever the address', () => {
    for (const path of ['/hub/start', '/hub/start/notifications', '/hub/account/profile', '/hub/admin/users'])
      expect(areaAccent(path, true)).toBe('apricot');
  });
});
