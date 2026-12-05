// Taken over from Roedy Mail (`apps/web/src/lib/url.test.ts`), only `hostOf`.
import { describe, expect, it } from 'vitest';
import { hostOf } from './url.ts';

describe('Addresses', () => {
  it('returns host with port only for http(s) addresses', () => {
    expect(hostOf('https://mail.example.com:8443/path')).toBe('mail.example.com:8443');
    expect(hostOf('https://mail.example.com:443')).toBe('mail.example.com');
    expect(hostOf('ftp://mail.example.com')).toBe('');
    expect(hostOf('https://')).toBe('');
    expect(hostOf('not a url')).toBe('');
  });
});
