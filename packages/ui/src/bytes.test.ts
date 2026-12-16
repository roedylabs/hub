import { describe, expect, it } from 'vitest';
import { byteText } from './bytes.ts';

describe('byteText', () => {
  it('writes bytes with one decimal from KB on', () => {
    expect(byteText(512, 'en')).toBe('512 B');
    expect(byteText(1540, 'en')).toBe('1.5 KB');
    expect(byteText(5_112_000, 'en')).toBe('5.1 MB');
    expect(byteText(5e9, 'en')).toBe('5.0 GB');
    expect(byteText(1540, 'de')).toBe('1,5 KB');
    expect(byteText(-1, 'en')).toBe('0 B');
  });
});
