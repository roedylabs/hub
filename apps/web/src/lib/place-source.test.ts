import { describe, expect, it } from 'vitest';
import { placeSource } from './place-source.ts';

describe('placeSource', () => {
  it('takes a name with an https link', () => {
    expect(placeSource({ name: 'DB-IP', url: 'https://db-ip.com' })).toEqual({
      name: 'DB-IP',
      url: 'https://db-ip.com',
    });
  });

  it('shows nothing for anything else', () => {
    for (const value of [
      null,
      undefined,
      'DB-IP',
      {},
      { name: '', url: 'https://db-ip.com' },
      { name: 'DB-IP' },
      { name: 'DB-IP', url: 'http://db-ip.com' },
      { name: 'DB-IP', url: 'javascript:alert(1)' },
      { name: 'DB-IP', url: 'not a link' },
    ]) {
      expect(placeSource(value)).toBeNull();
    }
  });
});
