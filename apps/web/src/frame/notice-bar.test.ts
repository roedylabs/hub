import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MODES } from '@roedy/tokens';
import { DEFAULT_PREFS } from '@roedy/ui';
import { contrast, hex, over, violations, zoomPage } from '@roedy/ui/testing';
import { writeSharedPrefs } from '#lib/shared-prefs.ts';
import de from '../../messages/de.json';
import en from '../../messages/en.json';
import { RoedyNoticeBar as FromFrame } from './frame.ts';
import { ICONS } from './icons.ts';
import { NOTICE_MESSAGES } from './messages.ts';
import {
  CLOSED_KEY,
  FRESH_MS,
  NOTICES_URL,
  POLL_MS,
  RoedyNoticeBar,
  TAG,
  httpsLink,
  parseNotices,
  readClosed,
  reopenBanner,
  rowsOf,
  type Notices,
} from './notice-bar.ts';
import { NOTICE_CSS } from './notice-styles.ts';
import { endText, PREFS_KEY, setTimeFormat } from './time.ts';

const NOW = Date.parse('2026-11-28T18:00:00Z');

const BANNER = {
  revision: 3,
  title: { en: 'New: Calendar', de: 'Neu: Kalender' },
  text: { en: 'Plan together.', de: 'Gemeinsam planen.' },
  link: 'https://example.com/calendar',
  link_label: null,
  tone: 'soft',
  icon: 'ti-calendar-event',
  closable: true,
  ends_at: null,
};
const MAINTENANCE = { message: null, until: null, manage: null };

/** Answers `GET /api/v1/notices` with `body` (changeable) or `status`. */
function mockNotices(reply: { status?: number; body?: unknown }) {
  const fetch = vi.fn((url: string) => {
    if (url !== NOTICES_URL) return Promise.reject(new TypeError('unexpected request'));
    const status = reply.status ?? 200;
    return Promise.resolve(new Response(status === 200 ? JSON.stringify(reply.body) : null, { status }));
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function mount(attributes: Record<string, string> = {}, parent: HTMLElement = document.body) {
  const element = document.createElement(TAG);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  // Started before it is placed, the first fetch is the only one.
  const loaded = element.refresh();
  parent.append(element);
  await loaded;
  return element;
}

const shadow = (element: RoedyNoticeBar) => element.shadowRoot!;
const region = (element: RoedyNoticeBar) => shadow(element).querySelector('section')!;
const rows = (element: RoedyNoticeBar) => [...shadow(element).querySelectorAll<HTMLElement>('[part="notice"]')];
const live = (element: RoedyNoticeBar) => shadow(element).querySelector('[role="status"]')!;

beforeEach(() => {
  history.replaceState(null, '', '/mail/inbox');
  localStorage.clear();
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('lang');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('parsing', () => {
  it('takes maintenance mode and banner, leaving out what does not fit', () => {
    const notices = parseNotices({
      maintenance: {
        message: { en: 'Soon', de: 'Bald' },
        until: '2026-11-28T19:30:00Z',
        manage: '/hub/admin/maintenance',
      },
      banner: BANNER,
    });
    expect(notices.maintenance).toEqual({
      message: { en: 'Soon', de: 'Bald' },
      until: Date.parse('2026-11-28T19:30:00Z'),
      manage: '/hub/admin/maintenance',
    });
    expect(notices.banner).toMatchObject({ revision: 3, tone: 'soft', icon: 'ti-calendar-event', closable: true });

    const odd = parseNotices({
      maintenance: { message: { en: '', de: '' }, until: 'soon', manage: '//evil.example/' },
      banner: { ...BANNER, link: 'javascript:alert(1)', tone: 'pink', icon: 'ti-skull', closable: 'yes' },
    });
    expect(odd.maintenance).toEqual({ message: null, until: null, manage: null });
    expect(odd.banner).toMatchObject({ link: null, tone: 'accent', icon: 'ti-speakerphone', closable: false });
    // Without a title or revision there is no banner.
    expect(parseNotices({ banner: { ...BANNER, title: null } }).banner).toBeNull();
    expect(parseNotices({ banner: { ...BANNER, revision: '3' } }).banner).toBeNull();
    expect(parseNotices(null)).toEqual({ maintenance: null, banner: null });
  });

  it('allows only https links with a host', () => {
    expect(httpsLink('https://example.com/a b')).toBe('https://example.com/a%20b');
    expect(httpsLink('http://example.com')).toBeNull();
    expect(httpsLink('https://localhost')).toBeNull();
    expect(httpsLink('/hub/admin')).toBeNull();
    expect(httpsLink(7)).toBeNull();
  });

  it('has every notice text in English and German', () => {
    const keys = (messages: Record<string, string>) => Object.keys(messages).filter((k) => k.startsWith('notice_'));
    expect(keys(de)).toEqual(keys(en));
    expect(keys(en)).toHaveLength(Object.keys(NOTICE_MESSAGES.en).length);
  });
});

describe('rows', () => {
  const ctx = { now: NOW, locale: 'en' as const, closed: null, path: '/mail/' };
  const t = NOTICE_MESSAGES.en;
  const notices = (body: unknown): Notices => parseNotices(body);

  it('shows maintenance mode with its default text, the notice and the expected end', () => {
    const [row] = rowsOf(notices({ maintenance: MAINTENANCE }), ctx, t);
    expect(row).toMatchObject({
      key: 'maintenance',
      tone: 'warning',
      title: 'Maintenance',
      text: t.maintText,
      link: null,
    });
    const until = Date.parse('2026-11-28T19:30:00Z');
    const [own] = rowsOf(
      notices({
        maintenance: { ...MAINTENANCE, message: { en: 'Upgrading.', de: 'Update.' }, until: '2026-11-28T19:30:00Z' },
      }),
      { ...ctx, locale: 'de' },
      NOTICE_MESSAGES.de,
    );
    expect(own?.text).toBe(`Update. Bis etwa ${endText(until, NOW, 'de')}.`);
    // A past end is not shown.
    const [past] = rowsOf(notices({ maintenance: { ...MAINTENANCE, until: '2026-11-28T17:00:00Z' } }), ctx, t);
    expect(past?.text).toBe(t.maintText);
  });

  it('gives administrators their texts and "Manage", except on that page', () => {
    const body = { maintenance: { ...MAINTENANCE, manage: '/hub/admin/maintenance' } };
    const [row] = rowsOf(notices(body), ctx, t);
    expect(row).toMatchObject({
      title: t.maintAdminTitle,
      text: t.maintAdminText,
      link: { href: '/hub/admin/maintenance', label: 'Manage', external: false },
    });
    expect(rowsOf(notices(body), { ...ctx, path: '/hub/admin/maintenance' }, t)[0]?.link).toBeNull();
  });

  it('shows the banner until it ends or is closed in its revision', () => {
    const [row] = rowsOf(notices({ banner: BANNER }), ctx, t);
    expect(row).toMatchObject({
      key: 'banner',
      tone: 'soft',
      title: 'New: Calendar',
      text: 'Plan together.',
      link: { href: 'https://example.com/calendar', label: 'Learn more', external: true },
      closable: 3,
    });
    expect(rowsOf(notices({ banner: BANNER }), { ...ctx, closed: 3 }, t)).toEqual([]);
    expect(rowsOf(notices({ banner: BANNER }), { ...ctx, closed: 2 }, t)).toHaveLength(1);
    expect(rowsOf(notices({ banner: { ...BANNER, ends_at: '2026-11-28T18:00:00Z' } }), ctx, t)).toEqual([]);
    const label = rowsOf(notices({ banner: { ...BANNER, link_label: { en: 'Open', de: 'Öffnen' } } }), ctx, t);
    expect(label[0]?.link?.label).toBe('Open');
  });

  it('puts maintenance mode first', () => {
    const keys = rowsOf(notices({ maintenance: MAINTENANCE, banner: BANNER }), ctx, t).map((row) => row.key);
    expect(keys).toEqual(['maintenance', 'banner']);
  });

  it('leaves out the notices in omit', () => {
    const both = notices({ maintenance: MAINTENANCE, banner: BANNER });
    const keys = (...omit: string[]) => rowsOf(both, { ...ctx, omit: new Set(omit) }, t).map((row) => row.key);
    expect(keys('maintenance')).toEqual(['banner']);
    expect(keys('banner')).toEqual(['maintenance']);
    expect(keys('maintenance', 'banner')).toEqual([]);
    expect(keys()).toEqual(['maintenance', 'banner']);
  });
});

describe('frame', () => {
  it('defines the notice bar when the frame is loaded', () => {
    expect(FromFrame).toBe(RoedyNoticeBar);
    expect(customElements.get(TAG)).toBe(RoedyNoticeBar);
  });

  it('takes the design tokens of the page where it sets them, else its own', () => {
    expect(NOTICE_CSS).toContain('--_acc:var(--acc,#f5a06e)');
    expect(NOTICE_CSS).toContain('--_danger:var(--danger,#b3412e)');
    expect(NOTICE_CSS).toContain('--_danger:var(--danger,#f0a594)');
    // The rules use only private names (`--_…`) and the tones' own (`--n-…`).
    const rules = NOTICE_CSS.replace(/--_[a-z0-9]+:var\(--[a-z0-9-]+,/g, '');
    expect(rules).not.toMatch(/var\(--(?!_|n-)/);
  });

  it('rings what the keyboard has reached in the colour of the text: it stands out in every tone', () => {
    expect(NOTICE_CSS.match(/outline:[^;}]+/g)).toEqual(['outline:none', 'outline:var(--_ring-w) solid currentColor']);
  });
});

describe('look', () => {
  it('sets title, text and link in a row of 14 px, on the phone one below the other', () => {
    expect(NOTICE_CSS).toMatch(/\n\.n\{[^}]*min-height:36px;padding:4px 44px;[^}]*font-size:14px;line-height:1\.4;/);
    expect(NOTICE_CSS).toMatch(
      /\n\.body\{[^}]*flex-wrap:wrap;[^}]*justify-content:center;gap:3px 10px;text-align:center/,
    );
    const phone = NOTICE_CSS.slice(NOTICE_CSS.indexOf('@media (max-width:639.98px)'));
    expect(phone).toContain('.n{padding:6px 42px 7px 14px}');
    expect(phone).toContain('.body{flex-direction:column;');
    expect(phone).toContain('.close{top:4px}');
  });

  it('tints the link less in the warning tone, where the text’s contrast is the smallest', () => {
    expect(NOTICE_CSS).toMatch(/\.n\.accent\{[^}]*--n-link:14%/);
    expect(NOTICE_CSS).toMatch(/\.n\.warning\{[^}]*--n-link:10%/);
  });

  it('keeps that contrast under the pointer: there the warning tone gets darker, not lighter', () => {
    const shares = /\.n\.warning\{[^}]*--n-link:(\d+)%;--n-over:(\d+)%\}/.exec(NOTICE_CSS)!;
    const [rest, shade] = [Number(shares[1]) / 100, Number(shares[2]) / 100];
    const darker = 'background:color-mix(in oklab,var(--_shade) var(--n-over),transparent)';
    expect(NOTICE_CSS).toContain(`.warning :is(.act,.close):hover{${darker}}`);
    for (const mode of ['light', 'dark'] as const) {
      const [ground, text] = [hex(MODES[mode]['--danger']), hex(MODES[mode]['--surface'])];
      expect(contrast(text, over(ground, text, rest)), mode).toBeGreaterThan(4.6);
      expect(contrast(text, over(ground, hex(MODES[mode]['--shade']), shade)), mode).toBeGreaterThan(4.6);
      // On the page of an app without the tokens as well.
      expect(NOTICE_CSS, mode).toContain(`--_shade:var(--shade,${MODES[mode]['--shade']})`);
    }
  });
});

describe('<roedy-notice-bar>', () => {
  it('keeps the focus ring at 2 px of the screen where the page is zoomed, with the tokens or without', async () => {
    mockNotices({ body: { maintenance: null, banner: BANNER } });
    const element = await mount();
    const link = shadow(element).querySelector('a')!;
    const width = () => shadow(element).querySelector<HTMLElement>('.root')!.style.getPropertyValue('--_ring-w');
    // Until something has the focus, the style sheet's.
    expect(width()).toBe('');
    for (const [zoom, wanted] of [
      [0.92, '3px'],
      [1, '2px'],
      [1.1, '2px'],
    ] as const) {
      const unzoom = zoomPage(zoom);
      link.focus();
      expect(width(), String(zoom)).toBe(wanted);
      link.blur();
      unzoom();
    }
  });

  it('is empty without notices, and a labelled region with them', async () => {
    const reply: { body: unknown } = { body: { maintenance: null, banner: null } };
    mockNotices(reply);
    const element = await mount();
    expect(region(element).hidden).toBe(true);
    expect(rows(element)).toEqual([]);

    reply.body = { maintenance: { ...MAINTENANCE, manage: '/hub/admin/maintenance' }, banner: BANNER };
    await element.refresh();
    expect(region(element).hidden).toBe(false);
    expect(region(element).getAttribute('aria-label')).toBe('Notices');
    expect(rows(element).map((row) => row.dataset.notice)).toEqual(['maintenance', 'banner']);
    const [maintenance, banner] = rows(element);
    expect(maintenance?.textContent).toContain('Maintenance mode is on');
    expect(maintenance?.querySelector('a')?.getAttribute('href')).toBe('/hub/admin/maintenance');
    const link = banner?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com/calendar');
    expect(link?.target).toBe('_blank');
    expect(link?.rel).toBe('noopener noreferrer');
    expect(banner?.classList.contains('soft')).toBe(true);
    expect(maintenance?.classList.contains('warning')).toBe(true);
    // Icon and title, the text, the link. Spaces between them for whoever reads the text alone.
    expect([...banner!.querySelector('.body')!.children].map((part) => part.className)).toEqual([
      'head',
      'text',
      'act',
    ]);
    expect(banner!.querySelector('.body')!.textContent).toBe('New: Calendar Plan together. Learn more');
    expect(banner!.querySelector('.head svg')).toHaveAttribute('aria-hidden', 'true');
    // Each link with its arrow: the banner's leaves the page, "Manage" stays in the hub.
    const arrow = (row?: HTMLElement) => [...(row?.querySelectorAll('a path') ?? [])].map((p) => p.getAttribute('d'));
    expect(arrow(banner)).toEqual(ICONS.arrowUpRight);
    expect(arrow(maintenance)).toEqual(ICONS.arrowRight);
    expect(banner!.querySelector('.body')!.contains(shadow(element).querySelector('[part="close"]'))).toBe(false);
  });

  it('announces a notice that appears later, not one that is there at the start', async () => {
    const reply: { body: unknown } = { body: { maintenance: null, banner: BANNER } };
    mockNotices(reply);
    const element = await mount();
    expect(live(element).textContent).toBe('');
    reply.body = { maintenance: MAINTENANCE, banner: BANNER };
    await element.refresh();
    expect(live(element).textContent).toBe(`Maintenance. ${NOTICE_MESSAGES.en.maintText}`);
    await element.refresh();
    expect(live(element).textContent).toBe('');
  });

  it('speaks the language of the page or its attribute', async () => {
    mockNotices({ body: { maintenance: MAINTENANCE, banner: BANNER } });
    document.documentElement.lang = 'de-AT';
    const element = await mount();
    expect(region(element).getAttribute('aria-label')).toBe('Hinweise');
    expect(rows(element)[1]?.textContent).toContain('Neu: Kalender');
    element.setAttribute('lang', 'en');
    expect(rows(element)[1]?.textContent).toContain('New: Calendar');
  });

  it('closes the banner until its next revision, in every tab', async () => {
    const reply: { body: unknown } = { body: { maintenance: null, banner: BANNER } };
    mockNotices(reply);
    const element = await mount();
    const close = shadow(element).querySelector<HTMLButtonElement>('[part="close"]')!;
    expect(close.getAttribute('aria-label')).toBe('Close notice');
    close.click();
    expect(rows(element)).toEqual([]);
    expect(localStorage.getItem(CLOSED_KEY)).toBe('3');
    // Another bar on the page or in another tab follows the storage event.
    const other = await mount();
    expect(rows(other)).toEqual([]);
    localStorage.setItem(CLOSED_KEY, '1');
    dispatchEvent(new StorageEvent('storage', { key: CLOSED_KEY }));
    expect(rows(element)).toHaveLength(1);
    // A new revision shows again.
    localStorage.setItem(CLOSED_KEY, '3');
    reply.body = { maintenance: null, banner: { ...BANNER, revision: 4 } };
    await element.refresh();
    expect(rows(element)).toHaveLength(1);
    // Not closable: no button.
    reply.body = { maintenance: null, banner: { ...BANNER, revision: 5, closable: false } };
    await element.refresh();
    expect(shadow(element).querySelector('[part="close"]')).toBeNull();
  });

  it('closes the banner in every bar of the page at once, with storage or without', async () => {
    mockNotices({ body: { maintenance: null, banner: BANNER } });
    const [a, b] = [await mount(), await mount()];
    shadow(a).querySelector<HTMLButtonElement>('[part="close"]')!.click();
    expect(rows(b)).toEqual([]);
    reopenBanner();
    await vi.waitFor(() => expect(rows(b)).toHaveLength(1));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    shadow(b).querySelector<HTMLButtonElement>('[part="close"]')!.click();
    expect(rows(a)).toEqual([]);
    vi.restoreAllMocks();
    reopenBanner();
  });

  it('follows another tab again once it stores a closed revision', async () => {
    mockNotices({ body: { maintenance: null, banner: BANNER } });
    const element = await mount();
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    shadow(element).querySelector<HTMLButtonElement>('[part="close"]')!.click();
    expect(readClosed()).toBe(3);
    refuse.mockRestore();
    // Another tab closed an older revision: this page's newer banner shows again, storage speaks again.
    localStorage.setItem(CLOSED_KEY, '2');
    dispatchEvent(new StorageEvent('storage', { key: CLOSED_KEY }));
    expect(readClosed()).toBe(2);
    expect(rows(element)).toHaveLength(1);
    localStorage.clear();
  });

  it('writes the end of maintenance mode in the account’s time format, and follows its change silently', async () => {
    // Another day at any time of the day the test runs, in local time.
    const end = new Date(new Date().getFullYear() + 1, 10, 28, 21, 30);
    const day = `Nov 28, ${end.getFullYear()}`;
    mockNotices({ body: { maintenance: { ...MAINTENANCE, until: end.toISOString() }, banner: null } });
    const element = await mount();
    const text = () => rows(element)[0]?.querySelector('.text')?.textContent;
    const announced = () => shadow(element).querySelector('[role="status"]')?.textContent;
    expect(text()).toBe(`${NOTICE_MESSAGES.en.maintText} Until about ${day}, 21:30.`);
    // Chosen in this tab, then another one in another tab.
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
    expect(text()).toBe(`${NOTICE_MESSAGES.en.maintText} Until about ${day}, 9:30 PM.`);
    localStorage.setItem(PREFS_KEY, JSON.stringify({ time_format: '24h' }));
    dispatchEvent(new StorageEvent('storage', { key: 'roedy.mail.view' }));
    expect(text()).toContain('9:30 PM');
    dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY }));
    expect(text()).toContain('21:30');
    // Again in this tab, but the browser refuses to store it.
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
    refuse.mockRestore();
    expect(text()).toContain('9:30 PM');
    expect(announced()).toBe('');
    element.remove();
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '24h' });
    expect(text()).toContain('9:30 PM');
    localStorage.clear();
    setTimeFormat();
  });

  it('leaves its rows alone while they stay the same: new ones fade in', async () => {
    const until = new Date(new Date().getFullYear() + 1, 10, 28, 21, 30).toISOString();
    const reply = { body: { maintenance: { ...MAINTENANCE, until }, banner: BANNER } };
    mockNotices(reply);
    const element = await mount();
    const before = rows(element);
    expect(before).toHaveLength(2);
    const kept = () => rows(element).every((row, i) => row === before[i]);
    // Another setting (written twice: chosen, and as the server has it), the theme, and the next fetch.
    writeSharedPrefs({ ...DEFAULT_PREFS, theme: 'dark' });
    writeSharedPrefs({ ...DEFAULT_PREFS, theme: 'dark' });
    element.setAttribute('theme', 'dark');
    await element.refresh();
    expect(kept()).toBe(true);
    // The end in another time format, and one row fewer.
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
    expect(kept()).toBe(false);
    expect(rows(element)[0]).toHaveTextContent('9:30 PM');
    reply.body = { ...reply.body, maintenance: null as never };
    await element.refresh();
    expect(rows(element).map((row) => row.dataset.notice)).toEqual(['banner']);
    localStorage.clear();
    setTimeFormat();
  });

  it('announces only the banner that shows again when another tab clears the storage, not the other time format', async () => {
    const end = new Date(new Date().getFullYear() + 1, 10, 28, 21, 30);
    localStorage.setItem(PREFS_KEY, JSON.stringify({ time_format: '12h' }));
    localStorage.setItem(CLOSED_KEY, String(BANNER.revision));
    mockNotices({ body: { maintenance: { ...MAINTENANCE, until: end.toISOString() }, banner: BANNER } });
    const element = await mount();
    const texts = () => rows(element).map((row) => row.querySelector('.text')?.textContent);
    expect(texts()).toEqual([expect.stringContaining('9:30 PM')]);
    localStorage.clear();
    // The event of `clear()` has no key.
    dispatchEvent(new StorageEvent('storage'));
    expect(texts()).toEqual([expect.stringContaining('21:30'), BANNER.text.en]);
    expect(live(element).textContent).toBe(`${BANNER.title.en}. ${BANNER.text.en}`);
  });

  it('keeps the focus in the bar after closing the banner', async () => {
    mockNotices({ body: { maintenance: { ...MAINTENANCE, manage: '/hub/admin/maintenance' }, banner: BANNER } });
    const element = await mount();
    const close = shadow(element).querySelector<HTMLButtonElement>('[part="close"]')!;
    close.focus();
    close.click();
    expect(rows(element)).toHaveLength(1);
    expect(shadow(element).activeElement?.textContent).toBe('Manage');
  });

  it('fetches once more when asked during a fetch', async () => {
    const reply: { body: unknown } = { body: { maintenance: null, banner: null } };
    const fetch = mockNotices(reply);
    const element = await mount();
    const first = element.refresh();
    reply.body = { maintenance: MAINTENANCE, banner: null };
    const second = element.refresh();
    expect(element.refresh()).toBe(second);
    await first;
    await second;
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(rows(element)).toHaveLength(1);
  });

  it('keeps a closed banner closed in this page when storage refuses it, and says so', async () => {
    mockNotices({ body: { maintenance: null, banner: BANNER } });
    const element = await mount();
    const dismissed = vi.fn();
    document.addEventListener('dismiss', dismissed);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    shadow(element).querySelector<HTMLButtonElement>('[part="close"]')!.click();
    expect(rows(element)).toEqual([]);
    expect((dismissed.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({ revision: 3 });
    expect(readClosed()).toBe(3);
    await element.refresh();
    expect(rows(element)).toEqual([]);
    // Placed again (say by the app's framework), and a second bar of the page: still closed.
    element.remove();
    document.body.append(element);
    await element.refresh();
    expect(rows(element)).toEqual([]);
    expect(rows(await mount())).toEqual([]);
    // "Show again" brings it back in every bar of the page.
    reopenBanner();
    await vi.waitFor(() => expect(rows(element)).toHaveLength(1));
    expect(readClosed()).toBeNull();
    document.removeEventListener('dismiss', dismissed);
    vi.restoreAllMocks();
  });

  it('tells the page when a fetch brings other notices, the first one included', async () => {
    const reply: { body: unknown } = { body: { maintenance: MAINTENANCE, banner: null } };
    mockNotices(reply);
    const changed = vi.fn();
    document.addEventListener('change', changed);
    const element = await mount();
    expect(changed).toHaveBeenCalledOnce();
    const first = changed.mock.calls[0]?.[0] as CustomEvent;
    expect(first.target).toBe(element);
    expect(first.detail).toEqual({ maintenance: true, banner: false });
    await element.refresh();
    expect(changed).toHaveBeenCalledOnce();
    reply.body = { maintenance: null, banner: BANNER };
    await element.refresh();
    expect((changed.mock.calls[1]?.[0] as CustomEvent).detail).toEqual({ maintenance: false, banner: true });
    // What it shows: a closed banner does not count.
    shadow(element).querySelector<HTMLButtonElement>('[part="close"]')!.click();
    reply.body = { maintenance: MAINTENANCE, banner: BANNER };
    await element.refresh();
    expect((changed.mock.calls[2]?.[0] as CustomEvent).detail).toEqual({ maintenance: true, banner: false });
    reopenBanner();
    document.removeEventListener('change', changed);
  });

  it('leaves out the notices its attribute omit names, and tells the page what it shows', async () => {
    mockNotices({ body: { maintenance: MAINTENANCE, banner: BANNER } });
    const changed = vi.fn();
    document.addEventListener('change', changed);
    const element = await mount({ omit: 'maintenance' });
    expect(rows(element).map((row) => row.dataset.notice)).toEqual(['banner']);
    expect((changed.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({ maintenance: false, banner: true });
    element.removeAttribute('omit');
    expect(rows(element).map((row) => row.dataset.notice)).toEqual(['maintenance', 'banner']);
    element.setAttribute('omit', ' banner  maintenance ');
    expect(rows(element)).toEqual([]);
    expect(region(element).hidden).toBe(true);
    document.removeEventListener('change', changed);
  });

  it('keeps what it shows when the hub does not answer', async () => {
    const reply: { status?: number; body?: unknown } = { body: { maintenance: MAINTENANCE, banner: null } };
    mockNotices(reply);
    const element = await mount();
    reply.status = 503;
    await element.refresh();
    expect(rows(element)).toHaveLength(1);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    await element.refresh();
    expect(rows(element)).toHaveLength(1);
  });

  it('fetches again on a timer, on return and when the banner ends', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(NOW);
    const ends = new Date(NOW + 60_000).toISOString();
    const fetch = mockNotices({ body: { maintenance: null, banner: { ...BANNER, ends_at: ends } } });
    const element = await mount();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(rows(element)).toHaveLength(1);
    // Back on the page within the fresh time: nothing.
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(FRESH_MS);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fetch).toHaveBeenCalledTimes(2);
    await element.refresh();
    // The banner leaves at its end without a fetch.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(rows(element)).toEqual([]);
    const before = fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(fetch.mock.calls.length).toBeGreaterThan(before);
    for (const [, init] of fetch.mock.calls as unknown as [string, RequestInit][]) {
      expect(init).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
    }
    element.remove();
    const after = fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(fetch.mock.calls.length).toBe(after);
  });

  it('has no axe violations, light and dark', async () => {
    mockNotices({ body: { maintenance: { ...MAINTENANCE, manage: '/hub/admin/maintenance' }, banner: BANNER } });
    const main = document.createElement('main');
    document.body.append(main);
    const element = await mount({}, main);
    expect(await violations(main)).toEqual([]);
    element.setAttribute('theme', 'dark');
    expect(await violations(main)).toEqual([]);
  });
});
