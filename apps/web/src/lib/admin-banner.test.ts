import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@roedy/ui';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { closeBanner } from '../frame/notice-bar.ts';
import {
  BANNER0,
  BannerPage,
  CLOSED_KEY,
  closedRevision,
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

  it('follows the banner closed on this page or in another tab, and shows it again at once', () => {
    const page = new BannerPage({ scrollTo: () => {} });
    const unwatch = page.watchClosed();
    localStorage.setItem(CLOSED_KEY, '5');
    window.dispatchEvent(new CustomEvent('dismiss', { detail: { revision: 5 } }));
    expect(page.closed).toBe(5);
    localStorage.setItem(CLOSED_KEY, '6');
    window.dispatchEvent(new StorageEvent('storage', { key: CLOSED_KEY }));
    expect(page.closed).toBe(6);

    // "Show again": the bar on this page fetches at once (it gets no storage event of this tab).
    const refresh = vi.fn(() => Promise.resolve());
    const bar = Object.assign(document.createElement('roedy-notice-bar'), { refresh });
    document.body.append(bar);
    const before = refresh.mock.calls.length;
    page.unhide();
    expect(page.closed).toBeNull();
    expect(localStorage.getItem(CLOSED_KEY)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(before + 1);
    unwatch();
    localStorage.setItem(CLOSED_KEY, '7');
    window.dispatchEvent(new StorageEvent('storage', { key: CLOSED_KEY }));
    expect(page.closed).toBeNull();
    bar.remove();
  });

  it('follows a banner closed while storage is refused, and shows it again', () => {
    const page = new BannerPage({ scrollTo: () => {} });
    const unwatch = page.watchClosed();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    closeBanner(8);
    window.dispatchEvent(new CustomEvent('dismiss', { detail: { revision: 8 } }));
    expect(page.closed).toBe(8);
    page.unhide();
    expect(page.closed).toBeNull();
    expect(closedRevision()).toBeNull();
    unwatch();
    vi.restoreAllMocks();
  });

  it('leaves the label alone without a link: no error, nothing sent', () => {
    const page = new BannerPage({ scrollTo: () => {} });
    page.edits = { label_en: 'x'.repeat(30), link: '' };
    expect(page.errors.label_en).toBeUndefined();
    page.edits = { label_en: 'x'.repeat(30), link: 'https://example.com' };
    expect(page.errors.label_en).toBe('too_long');
    // A label without a link is no pending change either.
    page.edits = { label_en: 'Read more' };
    expect(page.dirty).toBe(false);
    page.edits = { label_en: 'Read more', link: 'https://example.com' };
    expect(page.dirty).toBe(true);
  });

  it('saves the removed link without the hidden label, and has nothing pending afterwards', async () => {
    const saved = { ...BANNER0, link: 'https://example.com', link_label: { en: 'Open', de: '' }, revision: 2 };
    const { calls } = mockApi({ 'PUT admin/banner': [{ body: { ...saved, link: '', revision: 3 } }] });
    const page = new BannerPage({ scrollTo: () => {} });
    page.saved = saved;
    page.edits = { label_en: 'Open it', link: '' };
    expect(page.dirty).toBe(true);
    await page.save();
    expect(calls.map((c) => c.body)).toEqual([{ link: '' }]);
    expect(page.dirty).toBe(false);
  });

  it('drops “title required” from the server once a title was typed meanwhile', async () => {
    mockApi({
      'PUT admin/banner': [{ status: 422, body: { error: 'invalid', fields: { title: { code: 'required' } } } }],
    });
    const page = new BannerPage({ scrollTo: () => {} });
    page.saved = { ...BANNER0, on: true, title: { en: 'News', de: '' } };
    page.edits = { title_en: '' };
    const saving = page.save();
    page.edits = { title_en: 'Fresh news' };
    await saving;
    expect(page.errors.title_en).toBeUndefined();
    expect(page.errors.title_de).toBeUndefined();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});
