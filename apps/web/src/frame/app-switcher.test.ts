import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { violations } from '@roedy/ui/testing';
import { LOGOS } from '#lib/brand.ts';
import de from '../../messages/de.json';
import en from '../../messages/en.json';
import {
  APPS_URL,
  RoedyAppSwitcher,
  SESSION_URL,
  STALE_MS,
  TAG,
  currentEntry,
  currentHubEntry,
  parseApps,
  parseLinks,
  typeahead,
  vertical,
} from './app-switcher.ts';
import { ACCOUNT_CSS } from './account-styles.ts';
import { BELL_CSS } from './bell-styles.ts';
import { RoedyAppSwitcher as FromFrame } from './frame.ts';
import { replaced } from './base.ts';
import { localeOf, MESSAGES } from './messages.ts';
import { CSS } from './styles.ts';

const APPS = {
  apps: [
    {
      slug: 'mail',
      name: 'Mail',
      description: 'Email for the team',
      url: '/mail/',
      icon: '/api/v1/apps/mail/icon.svg?v=1',
      status: 'online',
      entries: [
        {
          id: null,
          name: 'Mail',
          description: 'Email for the team',
          url: '/mail/',
          icon: '/api/v1/apps/mail/icon.svg?v=1',
        },
      ],
    },
    {
      slug: 'contacts',
      name: 'Contacts',
      description: '',
      url: '/contacts/',
      icon: '/api/v1/apps/contacts/icon.svg?v=1',
      status: 'offline',
      entries: [
        { id: null, name: 'Contacts', description: '', url: '/contacts/', icon: '/api/v1/apps/contacts/icon.svg?v=1' },
      ],
    },
  ],
};
/** An app with entries: Notes at its root, Calendar below it; offline. */
const WITH_ENTRIES = {
  slug: 'work',
  name: 'Work',
  description: 'Notes and calendar',
  url: '/work/',
  icon: '/api/v1/apps/work/icon.svg?v=1',
  status: 'offline',
  entries: [
    {
      id: 'notes',
      name: 'Notes',
      description: 'Shared notes',
      url: '/work/',
      icon: '/api/v1/apps/work/entries/notes/icon.svg',
    },
    {
      id: 'calendar',
      name: 'Calendar',
      description: 'Events',
      url: '/work/calendar',
      icon: '/api/v1/apps/work/entries/calendar/icon.svg',
    },
  ],
};
const SESSION = {
  user: { role: 'admin', name: 'Alex Example', avatar: { color: 'sage', photo: null } },
  hub: { start: '/hub/start', account: '/hub/account', admin: '/hub/admin' },
};

type Reply = { status: number; body?: unknown };

/** Answers the hub's endpoints; the replies may change between calls. */
function mockHub(replies: { apps: Reply; session?: Reply }) {
  const fetch = vi.fn((url: string) => {
    const reply = url === APPS_URL ? replies.apps : url === SESSION_URL ? (replies.session ?? { status: 401 }) : null;
    if (!reply) return Promise.reject(new TypeError('unexpected request'));
    return Promise.resolve(
      new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status }),
    );
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function mount(attributes: Record<string, string> = {}): Promise<RoedyAppSwitcher> {
  const element = document.createElement(TAG);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  await element.refresh();
  return element;
}

const shadow = (element: RoedyAppSwitcher) => element.shadowRoot!;
const toggle = (element: RoedyAppSwitcher) => shadow(element).querySelector<HTMLButtonElement>('.toggle')!;
const items = (element: RoedyAppSwitcher) => [...shadow(element).querySelectorAll<HTMLElement>('[role="menuitem"]')];
const focused = (element: RoedyAppSwitcher) => shadow(element).activeElement as HTMLElement | null;
const label = (item: HTMLElement | null | undefined) => item?.dataset.label;
const menuOf = (element: RoedyAppSwitcher) => shadow(element).querySelector<HTMLElement>('[role="menu"]')!;
/** What of the menu is in the tab order. */
const tabStops = (element: RoedyAppSwitcher) => items(element).filter((item) => item.tabIndex >= 0);
const key = (element: RoedyAppSwitcher, name: string, init: KeyboardEventInit = {}) =>
  (focused(element) ?? toggle(element)).dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true, ...init }),
  );

beforeEach(() => {
  history.replaceState(null, '', '/mail/inbox?q=1#top');
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('lang');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('parsing', () => {
  it('keeps the apps with the needed fields and only paths on this origin', () => {
    const apps = parseApps({
      apps: [
        ...APPS.apps,
        { slug: 'x', name: 'X', url: '//evil.example/', icon: '/i.svg' },
        { slug: 'y', name: 'Y', url: 'javascript:alert(1)', icon: '/i.svg' },
        { slug: 'z', name: 'Z', url: '/z/', icon: '/\\evil.example/i.svg' },
        // The URL parser drops tabs and line breaks: these would lead to another origin.
        { slug: 'n', name: 'N', url: '/\n/evil.example/', icon: '/i.svg' },
        { slug: 't', name: 'T', url: '/n/', icon: '/\t/evil.example/i.svg' },
        { slug: 'r', name: 'R', url: '/\r/evil.example/', icon: '/i.svg' },
        { slug: 'q', name: 'Q', url: '/q/?next=%0A', icon: '/i.svg?v=1' },
        { name: 'No slug', url: '/n/', icon: '/i.svg' },
        null,
      ],
    });
    expect(apps?.map((app) => app.slug)).toEqual(['mail', 'contacts', 'q']);
    expect(parseApps({ apps: 'none' })).toBeNull();
    expect(parseApps(null)).toBeNull();
  });

  it('keeps the entries with the needed fields; an app without any is shown as itself', () => {
    const apps = parseApps({
      apps: [
        {
          ...WITH_ENTRIES,
          entries: [
            ...WITH_ENTRIES.entries,
            { id: 'x', name: 'X', url: '//evil.example/', icon: '/i.svg' },
            { id: 'y', url: '/work/y', icon: '/i.svg' },
            null,
          ],
        },
        {
          slug: 'q',
          name: 'Q',
          url: '/q/',
          icon: '/q.svg',
          entries: [{ id: 'z', name: 'Z', url: 'z', icon: '/z.svg' }],
        },
        { slug: 'r', name: 'R', url: '/r/', icon: '/r.svg' },
      ],
    });
    expect(apps?.map((app) => app.entries.map((e) => [e.id, e.name, e.url]))).toEqual([
      [
        ['notes', 'Notes', '/work/'],
        ['calendar', 'Calendar', '/work/calendar'],
      ],
      [[null, 'Q', '/q/']],
      [[null, 'R', '/r/']],
    ]);
  });

  it('marks the entry with the longest address the page is at or below, else the first', () => {
    const [app] = parseApps({ apps: [WITH_ENTRIES] }) ?? [];
    const entries = app?.entries ?? [];
    expect(currentEntry(entries, '/work/calendar/event/7')?.id).toBe('calendar');
    expect(currentEntry(entries, '/work/calendar')?.id).toBe('calendar');
    expect(currentEntry(entries, '/work/calendar/')?.id).toBe('calendar');
    expect(currentEntry(entries, '/work/notes/1')?.id).toBe('notes');
    expect(currentEntry(entries, '/work')?.id).toBe('notes');
    expect(currentEntry(entries.slice(1), '/work/notes/1')?.id).toBe('calendar');
    expect(currentEntry([], '/work/')).toBeUndefined();
    // Compared as the browser serializes paths: an address with "é" matches the encoded page path.
    const cafe = [entries[0]!, { ...entries[1]!, id: 'cafe', url: '/work/café' }];
    expect(currentEntry(cafe, '/work/caf%C3%A9/menu')?.id).toBe('cafe');
    expect(currentEntry(cafe, '/work/café/menu')?.id).toBe('cafe');
  });

  it('compares the addresses of entries by whole segments', () => {
    const at = (id: string, url: string) => ({ id, name: id, description: '', url, icon: '/i.svg' });
    const entries = [at('contacts', '/webmail/contacts'), at('mail', '/webmail/mail')];
    expect(currentEntry(entries, '/webmail/mail')?.id).toBe('mail');
    expect(currentEntry(entries, '/webmail/mail/42')?.id).toBe('mail');
    // A path that only starts alike is another page: the first entry, as everywhere else in the app.
    expect(currentEntry(entries, '/webmail/mailbox')?.id).toBe('contacts');
    expect(currentEntry(entries, '/webmail/mail-rules/1')?.id).toBe('contacts');
    expect(currentEntry(entries, '/webmail')?.id).toBe('contacts');
    // An entry at the app's start holds every page no other entry does.
    const start = [...entries, at('start', '/webmail/')];
    expect(currentEntry(start, '/webmail/mail/42')?.id).toBe('mail');
    expect(currentEntry(start, '/webmail/mailbox')?.id).toBe('start');
    expect(currentEntry(start, '/webmail')?.id).toBe('start');
    // The longer address wins whether or not the other one ends with a slash, and a query is no part of it.
    const nested = [at('mail', '/webmail/mail/'), at('rules', '/webmail/mail/r?view=all')];
    expect(currentEntry(nested, '/webmail/mail/r')?.id).toBe('rules');
    expect(currentEntry(nested, '/webmail/mail/r/7')?.id).toBe('rules');
    expect(currentEntry(nested, '/webmail/mail/rest')?.id).toBe('mail');
  });

  it('takes the hub links from the session, with defaults', () => {
    expect(parseLinks(SESSION)).toEqual({ start: '/hub/start', account: '/hub/account', admin: '/hub/admin' });
    expect(parseLinks({ hub: { account: '/\t/evil.example/', admin: '/hub/admin\u0000' } })).toEqual({
      start: '/hub/start',
      account: '/hub/account',
      admin: null,
    });
    expect(parseLinks({ hub: { start: 'https://evil.example/', admin: null } })).toEqual({
      start: '/hub/start',
      account: '/hub/account',
      admin: null,
    });
    expect(parseLinks(null)).toEqual({ start: '/hub/start', account: '/hub/account', admin: null });
  });

  it('finds the hub’s entry of a page: Start, Account and Administration, each with its pages', () => {
    const links = { start: '/hub/start', account: '/hub/account', admin: '/hub/admin' };
    expect(currentHubEntry(links, '/hub/start')).toBe('home');
    expect(currentHubEntry(links, '/hub/start/')).toBe('home');
    expect(currentHubEntry(links, '/hub/start/notifications')).toBe('home');
    expect(currentHubEntry(links, '/hub/account')).toBe('account');
    expect(currentHubEntry(links, '/hub/account/profile')).toBe('account');
    expect(currentHubEntry(links, '/hub/admin/users')).toBe('admin');
    // `/hub` itself belongs to none, and neither does what only starts alike.
    expect(currentHubEntry(links, '/hub')).toBeNull();
    expect(currentHubEntry(links, '/hub/nowhere')).toBeNull();
    expect(currentHubEntry(links, '/hub/starter')).toBeNull();
    expect(currentHubEntry(links, '/hub/accounts')).toBeNull();
    expect(currentHubEntry(links, '/hub/administrator')).toBeNull();
    expect(currentHubEntry(links, '/admin/users')).toBeNull();
    expect(currentHubEntry(links, '/mail/')).toBeNull();
    expect(currentHubEntry({ ...links, admin: null }, '/hub/admin/users')).toBeNull();
    expect(currentHubEntry({ ...links, account: '/' }, '/mail/')).toBeNull();
  });

  it('picks German for every German tag, else English', () => {
    expect(localeOf('de')).toBe('de');
    expect(localeOf('de-AT')).toBe('de');
    expect(localeOf('DE_ch')).toBe('de');
    expect(localeOf('en-GB')).toBe('en');
    expect(localeOf('fr')).toBe('en');
    expect(localeOf('')).toBe('en');
    expect(localeOf(undefined)).toBe('en');
  });

  it('has every switcher text in English and German', () => {
    const keys = (messages: Record<string, string>) => Object.keys(messages).filter((k) => k.startsWith('switcher_'));
    expect(keys(de)).toEqual(keys(en));
    expect(keys(en).length).toBeGreaterThan(0);
  });
});

describe('frame', () => {
  it('defines the switcher when the frame is loaded', () => {
    expect(FromFrame).toBe(RoedyAppSwitcher);
    expect(customElements.get(TAG)).toBe(RoedyAppSwitcher);
  });

  it('takes the design tokens of the page where it sets them, else its own', () => {
    // Light fallbacks on `.root`, dark ones on `.root.dark`.
    expect(CSS).toContain('--_pop:var(--pop,#fffdfa)');
    expect(CSS).toContain('--_pop:var(--pop,#322b25)');
    expect(CSS).toContain('--_acc:var(--acc,#f5a06e)');
    expect(CSS).toMatch(/--_accsoft:var\(--accsoft,color-mix\(in oklab, var\(--_acc\) 26%, var\(--_surface\)\)\)/);
    // The rules use only the private names, never a page's token directly.
    const rules = CSS.replace(/--_[a-z0-9-]+:var\(--[a-z0-9-]+,/g, '');
    expect(rules).not.toMatch(/var\(--(?!_)/);
  });

  it('rings what the keyboard has reached in the tone of the accent that stands out, and no panel as a whole', () => {
    // The page's own `--ring` is not asked: a variable of that name may hold anything there.
    const [light, dark] = [/\n\.root\{([^}]*)\}/, /\n\.root\.dark\{([^}]*)\}/].map((rule) => rule.exec(CSS)![1]!);
    expect(light).toContain('--_ring:var(--_deep);');
    expect(dark).toContain('--_ring:var(--_acc);');
    for (const css of [CSS, ACCOUNT_CSS, BELL_CSS]) {
      expect(css.match(/outline:[^;}]+/g)).toEqual([
        'outline:none',
        'outline:var(--_ring-w) solid var(--_ring)',
        'outline:none',
      ]);
      expect(css).toContain('\n:focus-visible{outline:var(--_ring-w) solid var(--_ring);outline-offset:2px}');
      expect(css).toContain('\n.pop:focus{outline:none}');
      // The list scrolls up to the panel's edge: a stop of the keyboard in Firefox.
      expect(css).toContain('\n.body:focus-visible{outline-offset:calc(-1*var(--_ring-w))}');
    }
  });

  it('draws the entries’ logos on their plates, tilts only the hub’s open entry', () => {
    // Start on honey, Account on orchid, Admin on lavender: the hub's own colours, the same in light and dark and
    // whatever the page's palette is.
    expect(CSS).toContain('.logo.start{--_plate:#f2c46b;--_plateink:#3d2a00}');
    expect(CSS).toContain('.logo.account{--_plate:#da98d9;--_plateink:#3d103e}');
    expect(CSS).toContain('.logo.admin{--_plate:#b0a2f2;--_plateink:#21134d}');
    expect(CSS).toContain('.tile.logo{background:var(--_plate);color:var(--_plateink)}');
    // Only the logos the menu shows.
    expect([...CSS.matchAll(/\.logo\.(\w+)\{/g)].map((match) => match[1])).toEqual(['start', 'account', 'admin']);
    // The mark's layers: the back at 55 %, the front with a rim in the plate's colour.
    expect(CSS).toContain('.logo .back{fill:currentColor;opacity:.55}');
    expect(CSS).toContain('.logo .front{fill:currentColor;stroke:var(--_plate);');
    // No tile is tilted by itself: only the one of the hub's entry that is open.
    expect(CSS).toContain('.hub-entries [aria-current="page"] .tile{transform:rotate(-4deg)}');
    expect(CSS.match(/transform:rotate/g)).toHaveLength(1);
    // Account's tile is no avatar any more.
    expect(CSS).not.toContain('.me');
  });

  it('fills the tile with an app’s icon, shows an offline app pale and lifts an entry only under a pointer', () => {
    expect(CSS).toContain('.tile img{display:block;width:100%;height:100%}');
    expect(CSS).toContain('.offline .tile{filter:saturate(.15);opacity:.6}');
    // After a tap nothing stays lifted or tinted; pressed, an entry gives way for a finger too.
    const touch = CSS.replace(/@media \(hover:hover\)\{(?:[^{}]*\{[^{}]*\})*\}/g, '');
    expect(touch).not.toContain(':hover');
    expect(CSS).toContain('.app:hover{background:var(--_hov);transform:translateY(-2px)}');
    expect(CSS).toContain('.app:active{transform:scale(.985)}');
    // Reduced motion comes last: it undoes the transitions above it.
    expect(CSS.trimEnd()).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^@]*\.app,\.row\{transition:none\}\}$/);
  });
});

describe('navigation helpers', () => {
  /** Items at fixed positions: a grid of three columns, then full-width rows. */
  function laidOut(rects: [number, number, number, number][]): HTMLElement[] {
    return rects.map(([left, top, width, height], i) => {
      const item = document.createElement('a');
      item.dataset.label = `Item ${i}`;
      item.getBoundingClientRect = () => DOMRect.fromRect({ x: left, y: top, width, height });
      return item;
    });
  }

  it('moves by row in a grid and wraps around', () => {
    // Row 1: 0 1 2, row 2: 3, then two full rows 4 and 5.
    const items = laidOut([
      [0, 0, 90, 90],
      [100, 0, 90, 90],
      [200, 0, 90, 90],
      [0, 100, 90, 90],
      [0, 200, 290, 44],
      [0, 250, 290, 44],
    ]);
    expect(vertical(items, 1, 1)).toBe(items[3]);
    expect(vertical(items, 3, 1)).toBe(items[4]);
    expect(vertical(items, 4, 1)).toBe(items[5]);
    // Wrapping: the item of the top row closest to the full-width row's middle.
    expect(vertical(items, 5, 1)).toBe(items[1]);
    expect(vertical(items, 4, -1)).toBe(items[3]);
    expect(vertical(items, 2, -1)).toBe(items[5]);
    expect(vertical(items, -1, 1)).toBe(items[0]);
    expect(vertical(items, -1, -1)).toBe(items[5]);
  });

  it('moves one by one without layout', () => {
    const items = laidOut([
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    expect(vertical(items, 0, 1)).toBe(items[1]);
    expect(vertical(items, 1, 1)).toBe(items[0]);
    expect(vertical(items, 0, -1)).toBe(items[1]);
  });

  it('finds the next item by its first letter', () => {
    const items = ['Mail', 'Contacts', 'Home', 'Manage account'].map((name) => {
      const item = document.createElement('a');
      item.dataset.label = name;
      return item;
    });
    expect(typeahead(items, 0, 'm')).toBe(items[3]);
    expect(typeahead(items, 3, 'M')).toBe(items[0]);
    expect(typeahead(items, 0, 'x')).toBeUndefined();
  });
});

describe('<roedy-app-switcher>', () => {
  it('lists the hub’s entries, a line, then the apps, the current one marked', async () => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    const element = await mount();
    const button = toggle(element);
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAccessibleName('Apps');

    button.click();
    expect(element.open).toBe(true);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const menu = menuOf(element);
    expect(menu).toHaveAccessibleName('Apps');
    // The hub's entries by their short names.
    expect(items(element).map(label)).toEqual(['Start', 'Account', 'Admin', 'Mail', 'Contacts']);
    const [home, account, admin, mail, contacts] = items(element);
    // Start, Account and Admin with their logos: the mark's shapes, each with its layer.
    expect(home).toHaveAccessibleName('Start');
    const startLogo = home!.querySelector('.tile')!;
    expect(startLogo.className).toBe('tile logo start');
    expect([...startLogo.querySelectorAll('path')].map((path) => path.getAttribute('class'))).toEqual(
      LOGOS.start.mark.map((shape) => shape.layer),
    );
    expect(startLogo.querySelector('img')).toBeNull();
    expect(account).toHaveAccessibleName('Account');
    const accountLogo = account!.querySelector('.tile')!;
    expect(accountLogo.className).toBe('tile logo account');
    expect(accountLogo.querySelector('svg')).toHaveAttribute('viewBox', '0 0 48 48');
    expect([...accountLogo.querySelectorAll('path')].map((path) => path.getAttribute('class'))).toEqual(
      LOGOS.account.mark.map((shape) => shape.layer),
    );
    expect(accountLogo.querySelector('path.line')).toHaveAttribute('stroke-width', '2.8');
    expect(accountLogo.querySelector('path.back')).not.toHaveAttribute('stroke-width');
    // No picture and no initials: Account's tile shows the same to everyone.
    expect(accountLogo.querySelector('img')).toBeNull();
    expect(accountLogo).toHaveTextContent('');
    // Every item named by its content, the tile hidden: a name by `aria-labelledby` could leave visible text out of
    // it, which axe in Chromium reports (WCAG 2.5.3).
    for (const item of items(element)) expect(item).not.toHaveAttribute('aria-labelledby');
    expect(admin).toHaveAccessibleName('Admin');
    const adminLogo = admin!.querySelector('.tile')!;
    expect(adminLogo.className).toBe('tile logo admin');
    expect([...adminLogo.querySelectorAll('path')].map((path) => path.getAttribute('d'))).toEqual(
      LOGOS.admin.mark.map((shape) => shape.d),
    );
    for (const tile of menu.querySelectorAll('.tile')) expect(tile).toHaveAttribute('aria-hidden', 'true');
    // The hub's entries in a grid of their own: only there a tile is tilted, and only the open entry's.
    expect(home?.parentElement).toHaveClass('hub-entries');
    expect(mail?.parentElement).not.toHaveClass('hub-entries');
    // The line between them, the hub's entries not marked in an app.
    expect(menu.querySelector('.grid + [role="separator"] + .grid')).not.toBeNull();
    expect(menu.querySelector('[role="separator"]')?.previousElementSibling).toContainElement(admin!);
    for (const entry of [home, account, admin]) expect(entry).not.toHaveAttribute('aria-current');
    // The current app comes from the path (`/mail/…`).
    expect(mail).toHaveAttribute('aria-current', 'page');
    expect(mail).toHaveAttribute('href', '/mail/');
    expect(mail).toHaveAccessibleName('Mail');
    expect(mail).toHaveAttribute('title', 'Email for the team');
    expect(mail?.querySelector('img')).toHaveAttribute('src', '/api/v1/apps/mail/icon.svg?v=1');
    expect(contacts).not.toHaveAttribute('aria-current');
    // Offline: the tile is pale, and the item's description says why; its text is the name alone.
    expect(contacts).toHaveAccessibleName('Contacts');
    expect(contacts).toHaveClass('offline');
    expect(contacts).toHaveAccessibleDescription('Offline');
    expect(contacts).toHaveTextContent(/^Contacts$/);
    expect(mail).not.toHaveClass('offline');
    expect(mail).not.toHaveAttribute('aria-describedby');
    expect(home).toHaveAttribute('href', '/hub/start');
    expect(account).toHaveAttribute('href', '/hub/account');
    expect(admin).toHaveAttribute('href', '/hub/admin');
    // Focus on the first item, which alone is in the tab order; the others are reached with the arrow keys.
    expect(focused(element)).toBe(home);
    expect(tabStops(element)).toEqual([home]);
  });

  it('marks the hub’s entry of the page, whoever is signed in', async () => {
    const photo = '/api/v1/users/01J/avatar?v=2';
    mockHub({
      apps: { status: 200, body: APPS },
      session: { status: 200, body: { ...SESSION, user: { ...SESSION.user, avatar: { color: null, photo } } } },
    });
    history.replaceState(null, '', '/hub/account/security');
    const element = await mount();
    toggle(element).click();
    const [home, account] = items(element);
    expect(account).toHaveAttribute('aria-current', 'page');
    expect(items(element).filter((item) => item.hasAttribute('aria-current'))).toEqual([account]);
    // The user's picture is the avatar's, not Account's tile.
    expect(account!.querySelector('.tile')).toHaveClass('logo', 'account');
    expect(account!.querySelector('img')).toBeNull();
    // Start's tile is its logo, drawn in the page: nothing to load, nothing to fall back from.
    expect(home!.querySelector('.tile')).toHaveClass('logo', 'start');
    expect(home!.querySelector('img')).toBeNull();
  });

  it.each(['/hub/start', '/hub/start/notifications'])('marks Start, and it alone, on its page %s', async (path) => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    history.replaceState(null, '', path);
    const element = await mount();
    toggle(element).click();
    const [start] = items(element);
    expect(label(start)).toBe('Start');
    expect(start).toHaveAttribute('href', '/hub/start');
    expect(items(element).filter((item) => item.hasAttribute('aria-current'))).toEqual([start]);
  });

  it('shows Start and Account with the default links without a session', async () => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 500 } });
    history.replaceState(null, '', '/hub/start');
    const element = await mount();
    toggle(element).click();
    expect(items(element).map(label)).toEqual(['Start', 'Account', 'Mail', 'Contacts']);
    expect(items(element)[0]).toHaveAttribute('aria-current', 'page');
    expect(items(element)[1]).toHaveAttribute('href', '/hub/account');
    expect(items(element)[1]?.querySelector('.tile.logo.account svg')).not.toBeNull();
  });

  it('marks the app named in `current` and leaves out administration for users', async () => {
    mockHub({
      apps: { status: 200, body: APPS },
      session: { status: 200, body: { ...SESSION, hub: { ...SESSION.hub, admin: null } } },
    });
    const element = await mount({ current: 'contacts' });
    toggle(element).click();
    expect(items(element).map(label)).toEqual(['Start', 'Account', 'Mail', 'Contacts']);
    expect(items(element)[3]).toHaveAttribute('aria-current', 'page');
    expect(items(element)[2]).not.toHaveAttribute('aria-current');
  });

  it('shows the entries of an app in its place, the current one by the path, all offline with their app', async () => {
    mockHub({
      apps: { status: 200, body: { apps: [APPS.apps[0], WITH_ENTRIES] } },
      session: { status: 200, body: SESSION },
    });
    history.replaceState(null, '', '/work/calendar/week');
    const element = await mount();
    toggle(element).click();
    expect(items(element).map(label)).toEqual(['Start', 'Account', 'Admin', 'Mail', 'Notes', 'Calendar']);
    const [, , , mail, notes, calendar] = items(element);
    expect(mail).not.toHaveAttribute('aria-current');
    expect(notes).not.toHaveAttribute('aria-current');
    expect(calendar).toHaveAttribute('aria-current', 'page');
    expect(calendar).toHaveAttribute('href', '/work/calendar');
    expect(calendar).toHaveAttribute('title', 'Events');
    expect(calendar?.querySelector('img')).toHaveAttribute('src', '/api/v1/apps/work/entries/calendar/icon.svg');
    expect(notes).toHaveAccessibleDescription('Offline');
    expect(calendar).toHaveAccessibleDescription('Offline');
    // Elsewhere in the app: its first entry.
    history.replaceState(null, '', '/work/settings');
    element.close();
    toggle(element).click();
    expect(items(element)[4]).toHaveAttribute('aria-current', 'page');
    expect(items(element)[5]).not.toHaveAttribute('aria-current');
  });

  it('works with the keyboard (menu button pattern)', async () => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    const element = await mount();
    const button = toggle(element);
    const toggles = vi.fn();
    element.addEventListener('toggle', toggles);

    button.focus();
    key(element, 'ArrowUp');
    expect(element.open).toBe(true);
    expect(label(focused(element))).toBe('Contacts');
    key(element, 'ArrowDown');
    expect(label(focused(element))).toBe('Start');
    key(element, 'ArrowRight');
    expect(label(focused(element))).toBe('Account');
    key(element, 'ArrowLeft');
    key(element, 'ArrowLeft');
    expect(label(focused(element))).toBe('Contacts');
    key(element, 'Home');
    expect(label(focused(element))).toBe('Start');
    key(element, 'End');
    expect(label(focused(element))).toBe('Contacts');
    key(element, 'a');
    expect(label(focused(element))).toBe('Account');
    key(element, 'a');
    expect(label(focused(element))).toBe('Admin');
    // In the tab order is the one with the focus, as a menu that scrolls needs; one is also without the focus.
    expect(tabStops(element)).toEqual([focused(element)]);
    focused(element)!.blur();
    await element.refresh();
    expect(tabStops(element)).toHaveLength(1);
    items(element)[2]!.focus();

    // Space activates the item like Enter.
    const clicked = vi.fn((event: Event) => event.preventDefault());
    focused(element)!.addEventListener('click', clicked);
    key(element, ' ');
    expect(clicked).toHaveBeenCalledOnce();

    // Escape closes and returns focus to the button.
    key(element, 'Escape');
    expect(element.open).toBe(false);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(focused(element)).toBe(button);
    expect(toggles).toHaveBeenCalledTimes(2);

    // ArrowDown on the button opens at the first item; Tab closes.
    key(element, 'ArrowDown');
    expect(label(focused(element))).toBe('Start');
    key(element, 'Tab');
    expect(element.open).toBe(false);
  });

  it('closes on a click outside, the button and close()', async () => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    const element = await mount();
    const outside = document.createElement('p');
    document.body.append(outside);

    toggle(element).click();
    items(element)[0]!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    expect(element.open).toBe(true);
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    expect(element.open).toBe(false);

    toggle(element).click();
    toggle(element).click();
    expect(element.open).toBe(false);

    toggle(element).click();
    element.close();
    expect(element.open).toBe(false);
  });

  it('offers to sign in when signed out, coming back to this page', async () => {
    mockHub({ apps: { status: 401, body: { error: 'unauthorized' } } });
    const element = await mount();
    toggle(element).click();
    const menu = shadow(element).querySelector('[role="menu"]')!;
    expect(menu).toHaveAccessibleDescription('You’re not signed in');
    expect(items(element).map(label)).toEqual(['Sign in', 'Start']);
    expect(items(element)[0]).toHaveAttribute('href', `/login?next=${encodeURIComponent('/mail/inbox?q=1#top')}`);
    expect(items(element)[1]).toHaveAttribute('href', '/hub/start');
    // The home page's short name is the same in German.
    element.setAttribute('lang', 'de');
    expect(items(element).map(label)).toEqual([MESSAGES.de.signIn, 'Start']);
  });

  it('shows an error with a retry, and keeps shown apps when a refresh fails', async () => {
    const replies: { apps: Reply; session?: Reply } = { apps: { status: 503 } };
    const fetch = mockHub(replies);
    const element = await mount();
    toggle(element).click();
    expect(shadow(element).querySelector('[role="menu"]')).toHaveAccessibleDescription('Couldn’t load your apps');
    expect(items(element).map(label)).toEqual(['Try again', 'Start']);

    replies.apps = { status: 200, body: APPS };
    replies.session = { status: 200, body: SESSION };
    items(element)[0]!.click();
    expect(shadow(element).querySelector('[role="status"]')).toHaveTextContent('Loading apps …');
    await vi.waitFor(() => expect(items(element).map(label)).toContain('Mail'));
    expect(label(focused(element))).toBe('Start');

    // Stale data is fetched again on opening; a failure keeps the apps.
    element.close();
    replies.apps = { status: 500 };
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + STALE_MS + 1);
    const calls = fetch.mock.calls.length;
    toggle(element).click();
    await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(calls));
    await element.refresh();
    expect(items(element).map(label)).toContain('Mail');
  });

  it('asks for the apps of the one it shows, and shows those of someone else who is signed in by now', async () => {
    let now = { id: '01J', role: 'admin', apps: APPS.apps };
    const asked: [string, string | undefined][] = [];
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const fetch = vi.fn((url: string, init: RequestInit) => {
      const account = (init.headers as Record<string, string>)['X-Roedy-Account'];
      asked.push([url, account]);
      const { apps, ...user } = now;
      const admin = user.role === 'admin' ? '/hub/admin' : null;
      const reply =
        url === SESSION_URL
          ? answer(200, { user, hub: { ...SESSION.hub, admin } })
          : account !== undefined && account !== user.id
            ? answer(409, { error: 'account_mismatch' })
            : answer(200, { apps });
      return Promise.resolve(reply);
    });
    vi.stubGlobal('fetch', fetch);
    const element = await mount();
    toggle(element).click();
    // Whose they are the hub says with the first answer.
    expect(asked.splice(0)).toEqual([
      [APPS_URL, undefined],
      [SESSION_URL, undefined],
    ]);
    await element.refresh();
    expect(asked.splice(0)[0]).toEqual([APPS_URL, '01J']);
    expect(items(element).map(label)).toEqual(['Start', 'Account', 'Admin', 'Mail', 'Contacts']);

    now = { id: '02K', role: 'user', apps: APPS.apps.slice(1) };
    await element.refresh();
    expect(items(element).map(label)).toEqual(['Start', 'Account', 'Contacts']);
    expect(asked.splice(0)).toEqual([
      [APPS_URL, '01J'],
      [SESSION_URL, undefined],
      [APPS_URL, undefined],
      [SESSION_URL, undefined],
    ]);

    // Another part of the frame may find out first, which then concerns this one or not.
    now = { id: '03L', role: 'user', apps: [] };
    replaced('01J');
    await vi.waitFor(() => Promise.resolve());
    expect(asked).toEqual([]);
    replaced('02K');
    await vi.waitFor(() => expect(items(element).map(label)).toEqual(['Start', 'Account']));
    element.remove();
    asked.length = 0;
    replaced('03L');
    expect(asked).toEqual([]);
    // Back in the page it asks again, as it has not heard of anyone meanwhile.
    document.body.append(element);
    expect(asked).toEqual([
      [APPS_URL, '03L'],
      [SESSION_URL, undefined],
    ]);
  });

  it('shows the hub’s entries alone without apps: no line, no message', async () => {
    mockHub({ apps: { status: 200, body: { apps: [] } }, session: { status: 200, body: SESSION } });
    const element = await mount();
    toggle(element).click();
    const menu = menuOf(element);
    expect(items(element).map(label)).toEqual(['Start', 'Account', 'Admin']);
    expect(menu).not.toHaveAttribute('aria-describedby');
    expect(shadow(element).querySelector('.sep, .msg')).toBeNull();
  });

  it('lines up 6 px past the button and 14 px below it, at either edge and inside the window', async () => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    const element = await mount();
    const button = toggle(element);
    const pop = shadow(element).querySelector<HTMLElement>('.pop')!;
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1200);
    vi.spyOn(pop, 'offsetWidth', 'get').mockReturnValue(300);
    const place = (left: number) => {
      vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: left, y: 18, width: 40, height: 40 }),
      );
      element.close();
      button.click();
      return [pop.style.left, pop.style.top];
    };
    expect(place(1000)).toEqual(['746px', '72px']);
    // Never closer than 12 px to the window's edge.
    expect(place(1155)).toEqual(['888px', '72px']);
    element.setAttribute('align', 'start');
    expect(place(100)).toEqual(['94px', '72px']);
    expect(place(10)).toEqual(['12px', '72px']);
  });

  it('speaks the language of the page or its own lang', async () => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    document.documentElement.lang = 'de-DE';
    const element = await mount();
    toggle(element).click();
    // The entries' names are names: Start, Account and Admin in German too.
    expect(items(element).map(label)).toEqual(['Start', 'Account', 'Admin', 'Mail', 'Contacts']);
    expect(items(element)[4]).toHaveAccessibleDescription('Offline');
    expect(shadow(element).querySelector('.pop')).toHaveAttribute('lang', 'de');

    element.setAttribute('lang', 'en');
    expect(items(element).map(label)).toEqual(['Start', 'Account', 'Admin', 'Mail', 'Contacts']);
    expect(toggle(element)).toHaveAccessibleName('Apps');
  });

  it('follows the system theme unless the app sets one', async () => {
    mockHub({ apps: { status: 200, body: APPS } });
    let dark = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return dark && query.includes('dark');
      },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }));
    const element = await mount();
    const root = shadow(element).querySelector('.root')!;
    expect(root).toHaveClass('dark');
    dark = false;
    for (const listener of listeners) listener();
    expect(root).not.toHaveClass('dark');

    element.setAttribute('theme', 'dark');
    expect(root).toHaveClass('dark');
    element.setAttribute('theme', 'light');
    dark = true;
    for (const listener of listeners) listener();
    expect(root).not.toHaveClass('dark');

    element.remove();
    expect(listeners.size).toBe(0);
  });

  it('asks only the hub, on the same origin', async () => {
    const fetch = mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    await mount();
    expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual([APPS_URL, SESSION_URL].sort());
    for (const [, init] of fetch.mock.calls as unknown as [string, RequestInit][]) {
      expect(init).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
    }
  });

  it('opens from a button of the app’s own with show(opener), which gets the focus back', async () => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    const element = await mount();
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    element.show(opener);
    expect(element.open).toBe(true);
    expect(label(focused(element))).toBe('Start');
    key(element, 'Escape');
    expect(element.open).toBe(false);
    expect(document.activeElement).toBe(opener);
    // Without one, and with one that is gone by then, it is the switcher's button.
    for (const from of [undefined, opener]) {
      element.show(from);
      opener.remove();
      key(element, 'Escape');
      expect(focused(element)).toBe(toggle(element));
    }
  });

  it('leaves one panel of the frame open at a time', async () => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    const [one, other] = [await mount(), await mount()];
    one.show();
    other.show();
    expect(one.open).toBe(false);
    expect(other.open).toBe(true);
    expect(label(focused(other))).toBe('Start');
  });

  describe('on the phone', () => {
    /** The width of the window, in jsdom without a layout. */
    const width = (value: number) =>
      Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value });
    beforeEach(() => void width(390));
    afterEach(() => void Reflect.deleteProperty(document.documentElement, 'clientWidth'));

    const sheet = (element: RoedyAppSwitcher) => shadow(element).querySelector<HTMLElement>('.pop')!;
    const links = (element: RoedyAppSwitcher) => [...sheet(element).querySelectorAll('a')];
    const follow = (element: RoedyAppSwitcher, name: string, init: MouseEventInit = {}) =>
      links(element)
        .find((link) => link.textContent === name)!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, ...init }));

    it('is a sheet: a dialog named by its title, with the entries as links and the focus on it', async () => {
      mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
      const element = await mount();
      expect(toggle(element)).toHaveAttribute('aria-haspopup', 'dialog');
      expect(toggle(element)).toHaveAttribute('aria-controls', 'panel');
      toggle(element).click();
      expect(sheet(element)).toHaveClass('sheet');
      expect(sheet(element)).toHaveAttribute('role', 'dialog');
      expect(sheet(element)).toHaveAttribute('aria-labelledby', 'title');
      expect(shadow(element).querySelector('#title')).toHaveTextContent('Apps');
      expect(focused(element)).toBe(sheet(element));
      expect([...sheet(element).children].map((part) => part.className)).toEqual(['grip', 'body']);
      expect(links(element).map((link) => link.textContent)).toEqual(['Start', 'Account', 'Admin', 'Mail', 'Contacts']);
      // No menu: Tab goes from link to link, and the arrow keys scroll.
      expect(sheet(element).querySelector('[role="menu"], [role="menuitem"], [role="none"], a[tabindex]')).toBeNull();
      expect(links(element).find((link) => link.ariaCurrent)).toHaveTextContent('Mail');
      key(element, 'ArrowDown');
      expect(focused(element)).toBe(sheet(element));
      expect(CSS).toContain('.sheet .hub-entries [aria-current="page"] .tile{transform:none}');
      // Behind the last one comes the first.
      expect(sheet(element)).toHaveAttribute('aria-modal', 'true');
      const names = links(element).map((link) => link.textContent);
      for (const name of [...names, names[0]]) {
        key(element, 'Tab');
        expect(focused(element)).toHaveTextContent(name!);
      }
      expect(element.open).toBe(true);
    });

    it('opens from the app’s bar, and closes with an entry that is followed', async () => {
      mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('reduced-motion'),
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      const element = await mount();
      const tab = document.createElement('button');
      document.body.append(tab);
      // jsdom cannot navigate.
      element.addEventListener('click', (event) => event.preventDefault());
      element.show(tab);
      follow(element, 'Contacts', { ctrlKey: true });
      expect(element.open).toBe(true);
      for (const name of ['Contacts', 'Mail']) {
        element.show(tab);
        follow(element, name);
        expect(element.open).toBe(false);
        expect(document.activeElement).toBe(tab);
      }
    });

    it.each([401, 500])('closes with the links it has without the apps, too (%i)', async (status) => {
      mockHub({ apps: { status } });
      const element = await mount();
      element.addEventListener('click', (event) => event.preventDefault());
      for (const name of status === 401 ? ['Sign in', 'Start'] : ['Start']) {
        element.show();
        follow(element, name, { ctrlKey: true });
        expect(element.open).toBe(true);
        follow(element, name);
        expect(element.open).toBe(false);
        expect(focused(element)).toBe(toggle(element));
      }
    });

    it('turns from the menu into the sheet and back with the window', async () => {
      mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
      const element = await mount();
      element.show();
      width(1024);
      dispatchEvent(new Event('resize'));
      expect(element.open).toBe(true);
      expect(sheet(element)).not.toHaveClass('sheet');
      expect(sheet(element)).not.toHaveAttribute('role');
      expect(menuOf(element)).toHaveAttribute('aria-labelledby', 'title');
      expect(items(element)).toHaveLength(5);
      expect(toggle(element)).toHaveAttribute('aria-haspopup', 'menu');
      expect(toggle(element)).toHaveAttribute('aria-controls', 'menu');
      items(element)[1]!.focus();
      width(390);
      dispatchEvent(new Event('resize'));
      expect(items(element)).toHaveLength(0);
      expect(focused(element)).toHaveTextContent('Account');
    });

    it('offers to sign in or to try again there too', async () => {
      const replies = { apps: { status: 401 } as Reply };
      mockHub(replies);
      const element = await mount();
      element.show();
      expect(shadow(element).querySelector('.msg')).toHaveTextContent('You’re not signed in');
      expect(links(element).map((link) => link.textContent)).toEqual(['Sign in', 'Start']);
      replies.apps = { status: 500 };
      await element.refresh();
      shadow(element).querySelector<HTMLButtonElement>('.row')!.click();
      expect(shadow(element).querySelector('.msg')).toHaveTextContent('Loading apps');
      expect(focused(element)).toBe(sheet(element));
      await element.refresh();
      expect(shadow(element).querySelector('.row')).toHaveTextContent('Try again');
    });

    it('has no axe violations as a sheet', async () => {
      mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
      const main = document.createElement('main');
      document.body.append(main);
      const element = document.createElement(TAG);
      main.append(element);
      await element.refresh();
      element.show();
      expect(await violations(main)).toEqual([]);
    });
  });

  it('has no axe violations, closed and open', async () => {
    mockHub({ apps: { status: 200, body: APPS }, session: { status: 200, body: SESSION } });
    const main = document.createElement('main');
    document.body.append(main);
    const element = document.createElement(TAG);
    main.append(element);
    await element.refresh();
    expect(await violations(main)).toEqual([]);
    toggle(element).click();
    expect(await violations(main)).toEqual([]);
  });
});
