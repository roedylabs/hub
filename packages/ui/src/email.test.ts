import { describe, expect, it } from 'vitest';
import { emailParts } from './email.ts';

describe('emailParts', () => {
  it('ends a part after each sign an address may break at', () => {
    expect(emailParts('jordan-anne.example_hale@mail.example.com')).toEqual([
      'jordan-',
      'anne.',
      'example_',
      'hale@',
      'mail.',
      'example.',
      'com',
    ]);
  });

  it('leaves out nothing, and what has none of the signs is one part', () => {
    for (const text of ['alex@example.com', 'a..b@', 'Alex Example', '']) expect(emailParts(text).join('')).toBe(text);
    expect(emailParts('Alex Example')).toEqual(['Alex Example']);
  });
});
