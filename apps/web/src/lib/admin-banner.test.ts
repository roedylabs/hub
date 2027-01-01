import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, ui } from '@roedy/ui';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { closeBanner } from '../frame/notice-bar.ts';
import { NOTICE_CSS } from '../frame/notice-styles.ts';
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
  otherText,
  shownText,
  TONES,
  toneColors,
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
    expect(shownText({ ...d, title_de: ' Neues ' }, 'title', 'de')).toBe('Neues');
    expect(otherText(d, 'title', 'de')).toBe('News');
    expect(otherText(d, 'title', 'en')).toBe('');
    expect(toneOf('pink')).toBe('accent');
    expect(toneOf('dark')).toBe('dark');
    expect(iconOf('ti-skull')).toBe('ti-speakerphone');
    expect(iconOf('ti-gift')).toBe('ti-gift');
  });

  it('draws the tones as the notice bar does, with the page’s own tokens', () => {
    for (const tone of TONES) {
      const { bg, ink, sub, link } = toneColors(tone);
      const rule = NOTICE_CSS.match(new RegExp(`\\.n\\.${tone}\\{([^}]*)\\}`))?.[1]?.replaceAll('--_', '--');
      expect(rule, tone).toContain(`--n-bg:${bg};--n-ink:${ink};--n-sub:${sub};`);
      const share = rule?.match(/--n-link:([^;]+)/)?.[1];
      expect(link, tone).toBe(`color-mix(in oklab, ${ink} ${share}, transparent)`);
      // The bar's private names (`--_…`) mean nothing outside its shadow root.
      expect(bg + ink + sub + link, tone).not.toContain('--_');
    }
  });

  it('edits the interface’s language until another one is picked', () => {
    const page = new BannerPage({ scrollTo: () => {} });
    expect(page.lang).toBe('en');
    prefs.set({ lang: 'de' });
    expect(page.lang).toBe('de');
    page.lang = 'de';
    prefs.set({ lang: 'en' });
    expect(page.lang).toBe('de');
  });

  it('stays in the language typed in, when the interface then changes its own', () => {
    const page = new BannerPage({ scrollTo: () => {} });
    // Nothing of these is in a language.
    page.set('link', 'https://example.com');
    page.set('closable', false);
    prefs.set({ lang: 'de' });
    expect(page.lang).toBe('de');
    page.set('title_de', 'Neues');
    prefs.set({ lang: 'en' });
    expect(page.lang).toBe('de');
    page.set('text_de', 'Seit heute');
    expect(page.lang).toBe('de');
    page.lang = 'en';
    page.set('title_en', 'News');
    expect(page.lang).toBe('en');
  });

  it('needs a title in one language while the banner is on, at the one being edited', () => {
    const page = new BannerPage({ scrollTo: () => {} });
    page.saved = { ...BANNER0, on: true, title: { en: 'News', de: '' } };
    expect(page.errors).toEqual({});
    page.set('title_en', ' ');
    expect(page.errors).toEqual({ title_en: 'required' });
    page.lang = 'de';
    expect(page.errors).toEqual({ title_de: 'required' });
    expect(page.badLangs).toEqual(['de']);
    page.set('title_de', 'Neues');
    expect(page.errors).toEqual({});
    // While it is off nobody sees it: no title is needed yet.
    page.saved = BANNER0;
    page.set('title_de', '');
    expect(page.errors).toEqual({});
  });

  it('takes an incomplete end for an error until it is complete, empty or discarded', () => {
    const page = new BannerPage({ scrollTo: () => {} });
    page.set('ends', '', true);
    expect(page.errors.ends).toBe('invalid');
    // There is something to discard, although the value is the saved one.
    expect(page.dirty).toBe(true);
    page.set('ends', '');
    expect(page.errors.ends).toBeUndefined();
    expect(page.dirty).toBe(false);
    page.set('ends', '', true);
    // Another field leaves the date as it is.
    page.set('closable', false);
    expect(page.errors.ends).toBe('invalid');
    page.discard();
    expect(page.errors).toEqual({});
    expect(page.dirty).toBe(false);
  });

  it('neither switches while it saves nor saves while it switches', async () => {
    const saved = { ...BANNER0, title: { en: 'News', de: '' }, revision: 1 };
    const { calls } = mockApi({
      'PUT admin/banner': [{ body: { ...saved, link: 'https://example.com' } }, { body: { ...saved, on: true } }],
    });
    const page = new BannerPage({ scrollTo: () => {} });
    page.saved = saved;
    page.set('link', 'https://example.com');
    const saving = page.save();
    page.toggle();
    expect(ui.confirm).toBeNull();
    await saving;
    expect(page.dirty).toBe(false);

    page.toggle();
    page.set('tone', 'dark');
    ui.confirmOk();
    expect(page.switching).toBe(true);
    await page.save();
    expect(calls).toHaveLength(2);
    await vi.waitFor(() => expect(page.switching).toBe(false));
    expect(calls.map((c) => c.body)).toEqual([{ link: 'https://example.com' }, { tone: 'dark', on: true }]);
  });

  it('keeps the failed state while it tries again, and loads behind a write under way', async () => {
    let finish: (reply: { body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'GET admin/banner': [{ status: 500, body: { error: 'internal' } }, { body: { ...BANNER0, revision: 4 } }],
      'PUT admin/banner': [() => new Promise((resolve) => (finish = resolve))],
    });
    const page = new BannerPage({ scrollTo: () => {} });
    await page.load();
    expect(page.status).toBe('failed');

    // An earlier visit of the page still saves.
    const earlier = new BannerPage({ scrollTo: () => {} });
    earlier.set('tone', 'dark');
    const saving = earlier.save();
    const again = page.retry();
    expect(page.retrying).toBe(true);
    expect(page.status).toBe('failed');
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    finish({ body: { ...BANNER0, tone: 'dark', revision: 4 } });
    await Promise.all([saving, again]);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET']);
    expect(page.status).toBe('ready');
    expect(page.retrying).toBe(false);
    expect(page.saved.revision).toBe(4);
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

  it('shows “title required” from the server, unless a title was typed meanwhile', async () => {
    const refused = { status: 422, body: { error: 'invalid', fields: { title: { code: 'required' } } } };
    mockApi({ 'PUT admin/banner': [refused, refused] });
    const scrollTo = vi.fn();
    const page = new BannerPage({ scrollTo });
    // Here the banner is still off, so its title may go; someone turned it on elsewhere meanwhile.
    page.saved = { ...BANNER0, title: { en: 'News', de: '' } };
    page.set('title_en', '');
    const saving = page.save();
    page.set('title_en', 'Fresh news');
    await saving;
    expect(page.errors).toEqual({});
    expect(scrollTo).not.toHaveBeenCalled();

    page.set('title_en', '');
    await page.save();
    expect(page.errors).toEqual({ title_en: 'required' });
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith('content');
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  prefs.set({ lang: 'en' });
});
