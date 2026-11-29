import { describe, expect, it } from 'vitest';
import { placeSources } from './place-source.ts';

const DBIP = { name: 'DB-IP', url: 'https://db-ip.com' };
const MAXMIND = { name: 'MaxMind GeoLite2', url: 'https://www.maxmind.com' };

describe('placeSources', () => {
  it('takes names with an https link', () => {
    expect(placeSources([DBIP, MAXMIND])).toEqual([DBIP, MAXMIND]);
  });

  it('leaves out anything else', () => {
    expect(placeSources(null)).toEqual([]);
    expect(placeSources(DBIP)).toEqual([]);
    expect(
      placeSources([
        null,
        'DB-IP',
        {},
        { name: '', url: 'https://db-ip.com' },
        { name: 'DB-IP' },
        { name: 'DB-IP', url: 'http://db-ip.com' },
        { name: 'DB-IP', url: 'javascript:alert(1)' },
        { name: 'DB-IP', url: 'not a link' },
        MAXMIND,
      ]),
    ).toEqual([MAXMIND]);
  });

  it('adds the credits of a further page once', () => {
    expect(placeSources([MAXMIND, DBIP], [DBIP])).toEqual([DBIP, MAXMIND]);
  });
});
