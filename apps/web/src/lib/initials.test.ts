import { describe, expect, it } from 'vitest';
import { initialsOf } from '#lib/initials.ts';

describe('initials', () => {
  it('takes the first letters of the first and the last word, in upper case', () => {
    expect(initialsOf('Alex Example')).toBe('AE');
    expect(initialsOf('  alex von example  ')).toBe('AE');
    expect(initialsOf('Alex')).toBe('A');
    expect(initialsOf('李 明')).toBe('李明');
  });

  it('answers "?" without a word', () => {
    expect(initialsOf('')).toBe('?');
    expect(initialsOf('   ')).toBe('?');
  });

  it('keeps a letter outside the basic plane whole: a code point, not half a surrogate pair', () => {
    expect(initialsOf('\u{10400}da Smith')).toBe('\u{10400}S');
    expect(initialsOf('Smith \u{10428}da')).toBe('S\u{10400}');
  });
});
