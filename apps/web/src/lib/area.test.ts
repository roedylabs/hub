import { describe, expect, it } from 'vitest';
import { areaAccent } from '#lib/area.ts';
import { COLORS } from '#lib/brand.ts';

describe('areaAccent', () => {
  it.each([
    ['/hub/start', 'start'],
    ['/hub/start/', 'start'],
    ['/hub/start/notifications', 'start'],
    ['/hub/start/notifications/', 'start'],
    ['/login', 'hub'],
    ['/login/reset', 'hub'],
    ['/setup', 'hub'],
    ['/invite/abc', 'hub'],
    ['/confirm-email', 'hub'],
    ['/nowhere', 'hub'],
    ['/hub/account', 'account'],
    ['/hub/account/appearance', 'account'],
    ['/hub/account/security/passkeys', 'account'],
    ['/hub/admin', 'admin'],
    ['/hub/admin/users/01J', 'admin'],
    // Only the area's own addresses, not what merely starts alike, nor `/hub` above them.
    ['/hub', 'hub'],
    ['/hub/starter', 'hub'],
    ['/hub/accounts', 'hub'],
    ['/hub/start/notifications/all', 'hub'],
    ['/hub/administrator', 'hub'],
    ['/settings/profile', 'hub'],
    ['/admin', 'hub'],
    ['/admin/users', 'hub'],
  ] as const)('gives %s the colour of %s', (path, key) => {
    expect(areaAccent(path)).toBe(COLORS[key]);
  });

  it('gives an error page the hub’s colour, whatever the address', () => {
    for (const path of ['/hub/start', '/hub/start/notifications', '/hub/account/profile', '/hub/admin/users'])
      expect(areaAccent(path, true)).toBe(COLORS.hub);
  });
});
