import { describe, expect, it } from 'vitest';
import { areaAccent } from '#lib/area.ts';

describe('areaAccent', () => {
  it.each([
    ['/', 'apricot'],
    ['/login', 'apricot'],
    ['/login/reset', 'apricot'],
    ['/setup', 'apricot'],
    ['/invite/abc', 'apricot'],
    ['/confirm-email', 'apricot'],
    ['/nowhere', 'apricot'],
    ['/settings', 'orchid'],
    ['/settings/appearance', 'orchid'],
    ['/settings/security/passkeys', 'orchid'],
    ['/admin', 'lavender'],
    ['/admin/users/01J', 'lavender'],
    // Only the area's own addresses, not what merely starts alike.
    ['/settingsx', 'apricot'],
    ['/administration', 'apricot'],
  ] as const)('gives %s the colour %s', (path, accent) => {
    expect(areaAccent(path)).toBe(accent);
  });

  it('gives an error page the hub’s colour, whatever the address', () => {
    for (const path of ['/', '/settings/profile', '/admin/users']) expect(areaAccent(path, true)).toBe('apricot');
  });
});
