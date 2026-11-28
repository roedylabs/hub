import { describe, expect, it } from 'vitest';
import { ApiError } from '@roedy/ui';
import {
  BANNER0,
  draftOf,
  errorText,
  errorsOf,
  fieldError,
  iconOf,
  isBannerLink,
  shownText,
  toneOf,
} from '#lib/admin-banner.svelte.ts';

describe('admin banner', () => {
  it('allows only https links with a dot in the host', () => {
    for (const good of ['https://example.com/new', 'HTTPS://a.b']) expect(isBannerLink(good), good).toBe(true);
    for (const bad of ['http://example.com', 'https://localhost', 'example.com', 'https://exa mple.com'])
      expect(isBannerLink(bad), bad).toBe(false);
  });

  it('checks fields like the server', () => {
    expect(fieldError('title_en', 'x'.repeat(40))).toBeNull();
    expect(fieldError('title_de', 'x'.repeat(41))).toBe('too_long');
    expect(fieldError('text_en', 'x'.repeat(141))).toBe('too_long');
    expect(fieldError('label_en', 'x'.repeat(25))).toBe('too_long');
    expect(fieldError('text_de', 'a\u0007')).toBe('invalid');
    expect(fieldError('link', 'http://example.com')).toBe('invalid');
    expect(fieldError('link', ' ')).toBeNull();
    expect(fieldError('ends', '2020-01-01T10:00')).toBe('past');
    expect(fieldError('closable', true)).toBeNull();
    expect(errorText('label_en', 'too_long')).toBe('Up to 24 characters.');
    expect(errorText('link', 'invalid')).toBe('The address must start with https:// and have a domain.');
  });

  it('maps the server’s fields to the inputs', () => {
    const error = new ApiError(422, {
      error: 'invalid',
      fields: {
        'title.en': { code: 'too_long' },
        'link_label.de': { code: 'invalid' },
        ends_at: { code: 'past' },
        tone: { code: 'invalid' },
      },
    });
    expect(errorsOf(error)).toEqual({ title_en: 'too_long', label_de: 'invalid', ends: 'past', tone: 'invalid' });
    expect(errorsOf(new ApiError(422, { error: 'invalid', fields: { title: { code: 'required' } } }))).toEqual({
      title_en: 'required',
      title_de: 'required',
    });
  });

  it('shows the other language where one is empty, and known tones and icons', () => {
    const d = { ...draftOf(BANNER0), title_en: 'News', text_de: 'Neu' };
    expect(shownText(d, 'title', 'de')).toBe('News');
    expect(shownText(d, 'text', 'en')).toBe('Neu');
    expect(shownText(d, 'label', 'en')).toBe('');
    expect(toneOf('pink')).toBe('accent');
    expect(toneOf('dark')).toBe('dark');
    expect(iconOf('ti-skull')).toBe('ti-speakerphone');
    expect(iconOf('ti-gift')).toBe('ti-gift');
  });
});
