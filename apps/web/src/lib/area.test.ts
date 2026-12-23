import { describe, expect, it } from 'vitest';
import { areaAccent } from '#lib/area.ts';

describe('areaAccent', () => {
  it.each([
    ['/hub/', 'honey'],
    ['/hub', 'honey'],
    ['/hub/notifications', 'honey'],
    ['/hub/notifications/', 'honey'],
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
    // Only the area's own addresses, not what merely starts alike.
    ['/hub/accounts', 'apricot'],
    ['/hub/notifications/all', 'apricot'],
    ['/hub/administrator', 'apricot'],
    ['/settings/profile', 'apricot'],
    ['/admin', 'apricot'],
    ['/admin/users', 'apricot'],
  ] as const)('gives %s the colour %s', (path, accent) => {
    expect(areaAccent(path)).toBe(accent);
  });

  it('gives an error page the hub’s colour, whatever the address', () => {
    for (const path of ['/hub/', '/hub/notifications', '/hub/account/profile', '/hub/admin/users'])
      expect(areaAccent(path, true)).toBe('apricot');
  });
});
