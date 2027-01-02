import { render, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS, NoConnection, Reconnect } from '@roedy/ui';
import { pointer, violations } from '@roedy/ui/testing';
import de from '../../messages/de.json';
import en from '../../messages/en.json';
import { BELL_CSS } from './bell-styles.ts';
import { BELL_MESSAGES } from './messages.ts';
import { icon } from './icons.ts';
import { PREFS_KEY, setTimeFormat } from './time.ts';
import { NOTIFICATIONS_PATH } from '#lib/routes.ts';
import { writeSharedPrefs } from '#lib/shared-prefs.ts';

// The live count: the test plays the stream.
const live = vi.hoisted(() => ({ listeners: new Set<(unread: number) => void>() }));
vi.mock('./live.ts', () => ({
  subscribe: (listener: (unread: number) => void) => {
    live.listeners.add(listener);
    return () => live.listeners.delete(listener);
  },
}));

const { ALL_PATH, RoedyNotificationBell, TAG } = await import('./bell.ts');
const { ALL, LIST_URL, notifications, PAGE, READ_URL } = await import('./notifications.ts');
const { RoedyNotificationBell: FromFrame } = await import('./frame.ts');

const NOW = Date.parse('2026-11-28T15:00:00Z');
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();

const LIST = {
  notifications: [
    {
      id: 'N3',
      app: { slug: 'calendar', name: 'Calendar', icon: '/api/v1/apps/calendar/icon.svg?v=1' },
      topic: 'invitations',
      title: 'Invitation: Team meeting',
      body: 'Anna Example invites you',
      link: '/calendar/events/1',
      created_at: minutesAgo(5),
      read: false,
    },
    {
      id: 'N2',
      app: null,
      topic: 'security',
      title: 'New sign-in',
      body: 'Firefox on Linux, 198.51.x.x. Not you? Sign out the device.',
      link: '/hub/account/security',
      created_at: minutesAgo(180),
      read: false,
    },
    {
      id: 'N1',
      app: { slug: 'contacts', name: 'Contacts', icon: '/api/v1/apps/contacts/icon.svg?v=1' },
      topic: 'shared',
      title: 'Address book shared',
      body: null,
      link: null,
      created_at: minutesAgo(60 * 30),
      read: true,
    },
  ],
  unread: 2,
  more: false,
};

type Reply = { status: number; body?: unknown };

/** Answers the hub's endpoints in order; records the requests. */
function mockHub(lists: Reply[], others: Record<string, Reply> = {}) {
  const calls: { url: string; method: string; body: unknown; keepalive: boolean | undefined }[] = [];
  const fetch = vi.fn((url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push({
      url,
      method,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      keepalive: init.keepalive,
    });
    const reply =
      method === 'GET' && url.startsWith(LIST_URL)
        ? lists.length > 1
          ? lists.shift()
          : lists[0]
        : others[`${method} ${url}`];
    if (!reply) return Promise.reject(new TypeError('unexpected request'));
    return Promise.resolve(
      new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status }),
    );
  });
  vi.stubGlobal('fetch', fetch);
  return calls;
}

type Bell = InstanceType<typeof RoedyNotificationBell>;

async function mount(attributes: Record<string, string> = {}): Promise<Bell> {
  const element = document.createElement(TAG);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  // Placing it fetches the list.
  await settle();
  return element;
}

/** Lets the pending fetches and their answers finish. */
async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

const shadow = (element: Bell) => element.shadowRoot!;
const toggle = (element: Bell) => shadow(element).querySelector<HTMLButtonElement>('.toggle')!;
const panel = (element: Bell) => shadow(element).querySelector<HTMLElement>('[role="dialog"]')!;
const rows = (element: Bell) => [...shadow(element).querySelectorAll<HTMLElement>('.row')];
/** "All notifications" below the list. */
const all = (element: Bell) => shadow(element).querySelector<HTMLAnchorElement>('.all')!;
/** Clicks "All notifications"; whether the click is left to the browser or, in the hub, to the router after it. */
function follows(element: Bell, init: MouseEventInit = {}): boolean {
  let left = false;
  // jsdom cannot navigate.
  const last = (event: Event) => {
    left = !event.defaultPrevented;
    event.preventDefault();
  };
  addEventListener('click', last, { once: true });
  all(element).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, ...init }));
  removeEventListener('click', last);
  return left;
}
const focused = (element: Bell) => shadow(element).activeElement as HTMLElement | null;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const key = (element: Bell, name: string) =>
  (focused(element) ?? panel(element)).dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true }),
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  history.replaceState(null, '', '/mail/inbox?q=1');
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('lang');
  vi.unstubAllGlobals();
  vi.useRealTimers();
  live.listeners.clear();
  notifications.reset();
});

describe('<roedy-notification-bell>', () => {
  it('is defined by the frame and shows the unread count on the button', async () => {
    expect(FromFrame).toBe(RoedyNotificationBell);
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    expect(toggle(bell).getAttribute('aria-label')).toBe('Notifications, 2 unread');
    expect(toggle(bell).getAttribute('aria-haspopup')).toBe('dialog');
    expect(shadow(bell).querySelector('.badge')!.textContent).toBe('2');
    expect(bell.unread).toBe(2);
    expect(bell.open).toBe(false);
  });

  it('stops receiving live counts while detached and listens again when reinserted', async () => {
    const calls = mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    toggle(bell).click();
    expect(bell.open).toBe(true);

    bell.remove();
    expect(bell.open).toBe(false);
    const requests = calls.length;
    for (const listener of live.listeners) listener(5);
    expect(bell.unread).toBe(2);
    expect(calls).toHaveLength(requests);

    document.body.append(bell);
    for (const listener of live.listeners) listener(0);
    expect(bell.unread).toBe(0);
    expect(toggle(bell).getAttribute('aria-label')).toBe('Notifications');
  });

  it('opens the panel with the groups and rows, and closes with Escape', async () => {
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    const toggled = vi.fn();
    bell.addEventListener('toggle', toggled);
    toggle(bell).click();
    expect(bell.open).toBe(true);
    expect(toggle(bell).getAttribute('aria-expanded')).toBe('true');
    expect(panel(bell).getAttribute('aria-labelledby')).toBe('title');
    expect(focused(bell)).toBe(panel(bell));
    expect(shadow(bell).querySelector('#title')!.textContent).toBe('Notifications');
    expect(shadow(bell).querySelector('.pill')!.textContent).toBe('2 new');
    expect([...shadow(bell).querySelectorAll('.label')].map((l) => l.textContent)).toEqual(['Today', 'Earlier']);
    const [first, second, third] = rows(bell);
    expect(first!.querySelector('a')!.getAttribute('href')).toBe('/calendar/events/1');
    expect(first!.textContent).toContain('Unread: Invitation: Team meeting5 minAnna Example invites youCalendar');
    expect(second!.querySelector('.tile.security')).not.toBeNull();
    expect(second!.querySelector('.src')!.textContent).toBe('Account · Security');
    expect(third!.querySelector('button.open')).not.toBeNull();
    expect(third!.classList.contains('unread')).toBe(false);
    expect(first!.querySelector('.remove')!.getAttribute('aria-label')).toBe('Remove: Invitation: Team meeting');
    expect(shadow(bell).querySelector('a[aria-label="Notification settings"]')!.getAttribute('href')).toBe(
      '/hub/account/notifications',
    );

    key(bell, 'ArrowDown');
    expect(focused(bell)).toBe(first!.querySelector('.open'));
    key(bell, 'ArrowUp');
    expect(focused(bell)).toBe(third!.querySelector('.open'));
    key(bell, 'Escape');
    expect(bell.open).toBe(false);
    expect(focused(bell)).toBe(toggle(bell));
    expect(toggled).toHaveBeenCalledTimes(2);
  });

  it('returns the focus to the element that opened it with show(opener)', async () => {
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    const opener = document.createElement('button');
    document.body.append(opener);
    bell.show(opener);
    expect(bell.open).toBe(true);
    key(bell, 'Escape');
    expect(bell.open).toBe(false);
    expect(document.activeElement).toBe(opener);
    // Opened without one first: a later show(opener) still names where Escape goes.
    bell.show();
    bell.show(opener);
    key(bell, 'Escape');
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('writes the full times in the account’s time format while it is open, too, with the focus where it is', async () => {
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    toggle(bell).click();
    const [first] = rows(bell);
    const open = first!.querySelector<HTMLElement>('.open')!;
    open.focus();
    const at = new Date(NOW - 5 * 60_000);
    const minutes = String(at.getMinutes()).padStart(2, '0');
    const day = 'Saturday, November 28, 2026';
    const h24 = `${day}, ${String(at.getHours()).padStart(2, '0')}:${minutes}`;
    const h12 = `${day}, ${at.getHours() % 12 || 12}:${minutes} ${at.getHours() < 12 ? 'AM' : 'PM'}`;
    const title = (row = first!) => row.querySelector('time')!.title;
    expect(title()).toBe(h24);
    try {
      // In this tab, and in another one.
      writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
      expect(title()).toBe(h12);
      localStorage.setItem(PREFS_KEY, JSON.stringify({ time_format: '24h' }));
      dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY }));
      expect(title()).toBe(h24);
      // Again in this one, but the browser refuses to store it.
      const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
      writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
      refuse.mockRestore();
      expect(title()).toBe(h12);
      expect(rows(bell)[0]).toBe(first);
      expect(focused(bell)).toBe(open);
      // The rows of the next opening too.
      toggle(bell).click();
      toggle(bell).click();
      expect(rows(bell)[0]).not.toBe(first);
      expect(title(rows(bell)[0])).toBe(h12);
    } finally {
      localStorage.clear();
      setTimeFormat();
    }
  });

  it('opening a row marks it read and follows its link', async () => {
    const calls = mockHub([{ status: 200, body: LIST }], {
      [`POST ${READ_URL}`]: { status: 200, body: { unread: 1 } },
    });
    const bell = await mount();
    const changed = vi.fn();
    bell.addEventListener('change', changed);
    toggle(bell).click();
    const link = rows(bell)[0]!.querySelector<HTMLAnchorElement>('.open')!;
    link.addEventListener('click', (event) => event.preventDefault());
    link.click();
    await flush();
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { ids: ['N3'] }, keepalive: true });
    expect(bell.unread).toBe(1);
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ detail: { unread: 1 } }));
    expect(bell.open).toBe(false);
  });

  it('leads to the hub’s page with all of them, below the list in every state but signed out', async () => {
    const states: [state: string, reply: Response | null, text: string][] = [
      ['the list', new Response(JSON.stringify(LIST), { status: 200 }), 'New sign-in'],
      [
        'none',
        new Response(JSON.stringify({ notifications: [], unread: 0, more: false }), { status: 200 }),
        'All quiet',
      ],
      ['loading', null, 'Loading notifications …'],
      ['failed', new Response(null, { status: 500 }), 'Your notifications couldn’t be loaded'],
      ['signed out', new Response(null, { status: 401 }), 'You’re not signed in'],
    ];
    for (const [state, reply, text] of states) {
      notifications.reset();
      vi.stubGlobal(
        'fetch',
        vi.fn(() => (reply ? Promise.resolve(reply) : new Promise(() => {}))),
      );
      const bell = await mount();
      toggle(bell).click();
      expect(panel(bell).textContent, state).toContain(text);
      const link = all(bell);
      expect(link.hidden, state).toBe(state === 'signed out');
      expect(link.textContent, state).toBe('All notifications');
      expect(link.getAttribute('href'), state).toBe('/hub/start/notifications');
      // Outside of what scrolls, the last one in the panel.
      expect(link.previousElementSibling, state).toBe(shadow(bell).querySelector('.body'));
      expect(link.nextElementSibling, state).toBeNull();
      bell.remove();
    }
    // The address the hub itself has for the page.
    expect(ALL_PATH).toBe(NOTIFICATIONS_PATH);
  });

  it('shows the newest 30, also where the hub’s page has more of them, and counts every unread one', async () => {
    const many = Array.from({ length: 45 }, (_, i) => ({
      ...LIST.notifications[0]!,
      id: `M${i}`,
      created_at: minutesAgo(i + 1),
    }));
    const calls = mockHub([{ status: 200, body: { notifications: many, unread: 45, more: false } }], {
      [`DELETE ${LIST_URL}/M0`]: { status: 204 },
    });
    const bell = await mount();
    const leave = notifications.connect({ rows: ALL, shown: () => true });
    await settle();
    expect(calls.map((c) => c.url)).toEqual([`${LIST_URL}?limit=${PAGE}`]);
    toggle(bell).click();
    const ids = () => rows(bell).map((row) => row.dataset.id);
    expect(ids()).toEqual(many.slice(0, PAGE).map((n) => n.id));
    expect(shadow(bell).querySelector('.badge')!.textContent).toBe('45');
    expect(shadow(bell).querySelector('.pill')!.textContent).toBe('45 new');
    // The next one takes the place of one that goes.
    rows(bell)[0]!.querySelector<HTMLButtonElement>('.remove')!.click();
    await settle();
    expect(ids()).toEqual(many.slice(1, PAGE + 1).map((n) => n.id));
    leave();
  });

  it('closes on the way to the page with all of them and leaves the link to the browser', async () => {
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    for (const init of [{}, { ctrlKey: true }]) {
      toggle(bell).click();
      expect(all(bell)).not.toHaveAttribute('aria-current');
      expect(follows(bell, init)).toBe(true);
      expect(bell.open).toBe(false);
    }
  });

  it.each([ALL_PATH, `${ALL_PATH}/`])('only closes where that page is open (%s)', async (path) => {
    history.replaceState(null, '', path);
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    toggle(bell).click();
    expect(all(bell)).toHaveAttribute('aria-current', 'page');
    all(bell).focus();
    expect(follows(bell)).toBe(false);
    expect(bell.open).toBe(false);
    expect(focused(bell)).toBe(toggle(bell));
    // A new tab is the browser's, here as well.
    toggle(bell).click();
    expect(follows(bell, { metaKey: true })).toBe(true);
    expect(bell.open).toBe(false);
  });

  it('keeps the focus on the link while the list changes, and in the panel when the link goes', async () => {
    mockHub([
      { status: 200, body: LIST },
      { status: 200, body: { ...LIST, notifications: LIST.notifications.slice(1) } },
      { status: 401 },
    ]);
    const bell = await mount();
    toggle(bell).click();
    const link = all(bell);
    link.focus();
    await bell.refresh();
    expect(rows(bell)).toHaveLength(2);
    expect(all(bell)).toBe(link);
    expect(focused(bell)).toBe(link);
    // ↑ and ↓ go to the rows from here.
    key(bell, 'ArrowUp');
    expect(focused(bell)).toBe(rows(bell).at(-1)!.querySelector('.open'));
    link.focus();
    key(bell, 'ArrowDown');
    expect(focused(bell)).toBe(rows(bell)[0]!.querySelector('.open'));
    link.focus();
    await bell.refresh();
    expect(link.hidden).toBe(true);
    expect(bell.open).toBe(true);
    expect(focused(bell)).toBe(panel(bell));
  });

  it('closes when focus leaves the panel, also back to the button, but not on a press of the button', async () => {
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    toggle(bell).click();
    const first = rows(bell)[0]!.querySelector<HTMLElement>('.open')!;
    first.focus();
    // Shift+Tab back to the button.
    toggle(bell).focus();
    expect(bell.open).toBe(false);
    // A press on the button: focus moves first, the click closes it.
    toggle(bell).click();
    first.focus();
    toggle(bell).dispatchEvent(new MouseEvent('pointerdown', { button: 0 }));
    toggle(bell).focus();
    expect(bell.open).toBe(true);
    toggle(bell).click();
    expect(bell.open).toBe(false);
  });

  describe('under a dialog that comes over it', () => {
    const press = (target: Element) =>
      target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
    const count = (unread: number) => {
      for (const listener of live.listeners) listener(unread);
    };
    /** The list with one more, `N4`. */
    const newer = { ...LIST.notifications[0], id: 'N4', title: 'Reminder', created_at: minutesAgo(0) };
    const LONGER = { status: 200, body: { ...LIST, notifications: [newer, ...LIST.notifications], unread: 3 } };
    const ids = (bell: Bell) => rows(bell).map((row) => row.dataset.id);

    // jsdom lays nothing out: here the test says when the dialog that the panel watches changes its size.
    let watched: Element[] = [];
    let resized = () => {};
    beforeEach(() => {
      watched = [];
      class Sizes {
        readonly #resized: () => void;
        #dialogs: Element[] = [];
        constructor(callback: () => void) {
          this.#resized = callback;
        }
        observe(element: Element) {
          // The page itself is watched for the panel's place.
          if (element === document.body) return;
          this.#dialogs.push(element);
          watched = this.#dialogs;
          resized = this.#resized;
        }
        disconnect() {
          if (watched === this.#dialogs) watched = [];
          this.#dialogs = [];
        }
      }
      vi.stubGlobal('ResizeObserver', Sizes);
    });
    /** From here on the test moves the time. */
    const stopClock = () => vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW });

    /** The panel open, with the focus on the notification `N2`. */
    async function onRow(...later: Reply[]) {
      mockHub([{ status: 200, body: LIST }, ...later]);
      const bell = await mount();
      toggle(bell).click();
      const row = rows(bell)[1]!.querySelector<HTMLElement>('.open')!;
      row.focus();
      return { bell, row };
    }

    /** "No connection" over the page, once it has the focus. */
    async function noConnection() {
      const view = render(NoConnection, { net: new Reconnect({ probe: () => Promise.resolve(false) }), text: '' });
      const message = view.getByRole('alertdialog', { name: 'No connection' });
      const retry = within(message).getByRole('button', { name: 'Try now' });
      await vi.waitFor(() => expect(document.activeElement).toBe(retry));
      return { retry, ground: message.parentElement!, answered: () => view.unmount() };
    }

    it('stays open under "No connection", also when that is pressed, and gets the focus back', async () => {
      const { bell, row } = await onRow();
      const { retry, ground, answered } = await noConnection();
      expect(bell.open).toBe(true);
      for (const target of [ground, retry]) press(target);
      expect(bell.open).toBe(true);
      answered();
      expect(focused(bell)).toBe(row);
      // And closes like before.
      press(document.body);
      expect(bell.open).toBe(false);
    });

    it('shows what came meanwhile once the focus is back, and keeps it on its notification', async () => {
      const { bell, row } = await onRow(LONGER);
      const { answered } = await noConnection();
      // The hub answers the bell before the message has asked it again.
      count(3);
      await settle();
      expect(toggle(bell).getAttribute('aria-label')).toBe('Notifications, 3 unread');
      expect(row.isConnected).toBe(true);
      answered();
      expect(ids(bell)).toEqual(['N4', 'N3', 'N2', 'N1']);
      expect(focused(bell)?.dataset.key).toBe('open:N2');
      expect(shadow(bell).querySelector('.pill')!.textContent).toBe('3 new');
    });

    it('shows it also when nothing had the focus before, and the message gives it back to nothing', async () => {
      const { bell, row } = await onRow(LONGER);
      row.blur();
      const { ground, answered } = await noConnection();
      count(3);
      await settle();
      expect(ids(bell)).toEqual(['N3', 'N2', 'N1']);
      expect(watched).toEqual([ground.firstElementChild]);
      stopClock();
      answered();
      resized();
      vi.advanceTimersByTime(100);
      expect(ids(bell)).toEqual(['N4', 'N3', 'N2', 'N1']);
      expect(document.activeElement).toBe(document.body);
    });

    it('keeps the focus in the panel when nothing is left to mark as read meanwhile', async () => {
      const { bell } = await onRow({
        status: 200,
        body: { ...LIST, notifications: LIST.notifications.map((n) => ({ ...n, read: true })), unread: 0 },
      });
      shadow(bell).querySelector<HTMLElement>('.mark-all')!.focus();
      const { answered } = await noConnection();
      count(0);
      await settle();
      answered();
      expect(shadow(bell).querySelector('.mark-all')).toBeDisabled();
      expect(focused(bell)).toBe(panel(bell));
    });

    // Without them the panel lies in the page.
    describe.each([
      ['with popovers', true],
      ['without popovers', false],
    ])('%s', (_, popovers) => {
      // jsdom has neither popovers nor `showModal()`; it knows their states only as selectors that match nothing. Here
      // `data-open` stands for them.
      const states = (selector: string) => selector.replaceAll(/:modal|:popover-open/g, '[data-open]');
      const browser = {
        ...(popovers && { showPopover: vi.fn(), hidePopover: vi.fn() }),
        closest(this: Element, selector: string) {
          return Element.prototype.closest.call(this, states(selector));
        },
        querySelectorAll(this: Element, selector: string) {
          return Element.prototype.querySelectorAll.call(this, states(selector));
        },
        matches(this: Element, selector: string) {
          return Element.prototype.matches.call(this, states(selector));
        },
      };
      beforeEach(() => void Object.assign(HTMLElement.prototype, browser));
      afterEach(() => {
        for (const name of Object.keys(browser)) Reflect.deleteProperty(HTMLElement.prototype, name);
      });

      /** Adds `html` to the page: a dialog, on its ground or as its own. */
      function add(html: string): HTMLElement {
        document.body.insertAdjacentHTML('beforeend', html);
        return document.body.lastElementChild as HTMLElement;
      }
      // For jsdom a popover never shows, and what does not show gets no focus.
      const OPEN =
        '<div popover="manual" data-open style="display: block"><div aria-modal="true"><button></button></div></div>';
      const NATIVE = '<dialog open data-open><button></button></dialog>';
      /** Puts `el` into a web component in `parent`. */
      function inComponent<T extends HTMLElement>(parent: HTMLElement, el: T): T {
        return parent.appendChild(document.createElement('div')).attachShadow({ mode: 'open' }).appendChild(el);
      }
      /** The dialog gets the focus, as when a page opens one. */
      function enter(ground: HTMLElement) {
        const button = ground.querySelector('button')!;
        button.focus();
        expect(document.activeElement).toBe(button);
      }

      it.each([
        ['stays open', 'one in an open popover', OPEN],
        ['stays open', 'one of the browser’s own', NATIVE],
        // From the top layer the panel would cover it.
        [
          popovers ? 'closes' : 'stays open',
          'one in the page',
          '<div><div aria-modal="true"><button></button></div></div>',
        ],
        ['closes', 'one that is not modal', '<dialog open><button></button></dialog>'],
      ])('%s under %s', async (does, _, html) => {
        const open = does === 'stays open';
        const { bell } = await onRow();
        const ground = add(html);
        enter(ground);
        expect(bell.open).toBe(open);
        press(ground);
        expect(bell.open).toBe(open);
      });

      it.each([
        ['one in an open popover, unless from a button in it', OPEN, true],
        ['one of the browser’s own, also from a button in it, as nothing else can be used', NATIVE, false],
      ])('does not open over %s', async (_, html, fromInside) => {
        mockHub([{ status: 200, body: LIST }]);
        const bell = await mount();
        const ground = add(html);
        enter(ground);
        const inside = document.activeElement as HTMLElement;
        toggle(bell).click();
        bell.show();
        expect(bell.open).toBe(false);
        expect(toggle(bell)).toHaveAttribute('aria-expanded', 'false');
        expect(document.activeElement).toBe(inside);
        // Also from one that a web component in it has.
        for (const opener of [inside, inComponent(inside.parentElement!, document.createElement('button'))]) {
          bell.show(opener);
          expect(bell.open).toBe(fromInside);
          bell.close();
        }
        ground.remove();
        bell.show();
        expect(bell.open).toBe(true);
      });

      it.each([
        ['one in an open popover', OPEN],
        ['one of the browser’s own', NATIVE],
      ])('opens in %s that it lies in itself, also in a web component there', async (_, html) => {
        mockHub(Array.from({ length: 3 }, () => ({ status: 200, body: LIST })));
        const bell = await mount();
        const dialog = add(html).querySelector('button')!.parentElement!;
        for (const place of [() => dialog.appendChild(bell), () => inComponent(dialog, bell)]) {
          place();
          await settle();
          toggle(bell).click();
          expect(bell.open).toBe(true);
          bell.close();
        }
      });

      it('is not kept by one that waits closed in the page: it shows what comes, and a click outside closes it', async () => {
        const { bell, row } = await onRow({ status: 200, body: { ...LIST, unread: 3 } });
        const closed = add('<div popover="manual"><div aria-modal="true"></div></div>').firstElementChild!;
        // jsdom lays nothing out: where the state does not say it, the dialog does.
        if (!popovers) closed.checkVisibility = () => false;
        // Nothing has the focus: the panel looks for a dialog in the whole page.
        row.blur();
        count(3);
        await settle();
        expect(shadow(bell).querySelector('.pill')!.textContent).toBe('3 new');
        const over = add(OPEN);
        press(document.body);
        expect(bell.open).toBe(true);
        over.remove();
        press(document.body);
        expect(bell.open).toBe(false);
      });

      it.each([
        ['is removed', OPEN, (ground: HTMLElement) => ground.remove()],
        ['closes', NATIVE, (ground: HTMLElement) => ground.removeAttribute('data-open')],
      ])('shows what came meanwhile once the dialog %s, without the focus too', async (_, html, go) => {
        const { bell } = await onRow(LONGER);
        const ground = add(html);
        enter(ground);
        count(3);
        await settle();
        stopClock();
        // Another size alone, as in a window made narrower, does not say that it is gone.
        resized();
        vi.advanceTimersByTime(100);
        expect(ids(bell)).toEqual(['N3', 'N2', 'N1']);
        go(ground);
        resized();
        vi.advanceTimersByTime(100);
        expect(ids(bell)).toEqual(['N4', 'N3', 'N2', 'N1']);
        expect(watched).toEqual([]);
      });

      it('waits for the next dialog that has the focus, and then a moment for the focus', async () => {
        const { bell, row } = await onRow(LONGER);
        const [first, second] = [add(OPEN), add(OPEN)];
        enter(first);
        count(3);
        await settle();
        stopClock();
        enter(second);
        first.remove();
        resized();
        vi.advanceTimersByTime(100);
        expect(ids(bell)).toEqual(['N3', 'N2', 'N1']);
        expect(watched).toEqual([second.firstElementChild]);
        second.remove();
        resized();
        vi.advanceTimersByTime(90);
        // Its notification is still the same element.
        row.focus();
        expect(ids(bell)).toEqual(['N4', 'N3', 'N2', 'N1']);
        expect(focused(bell)?.dataset.key).toBe('open:N2');
      });

      it('sees with the next change, too, that the dialog is gone, and still has the list that waited', async () => {
        const { bell } = await onRow(LONGER);
        const ground = add(OPEN);
        enter(ground);
        count(3);
        await settle();
        stopClock();
        ground.remove();
        // The number alone.
        count(4);
        expect(ids(bell)).toEqual(['N3', 'N2', 'N1']);
        vi.advanceTimersByTime(100);
        expect(ids(bell)).toEqual(['N4', 'N3', 'N2', 'N1']);
      });

      it('gives the page its whole moment to put the focus back, whatever the dialog did right before', async () => {
        const { bell, row } = await onRow(LONGER);
        const ground = add(OPEN);
        enter(ground);
        count(3);
        await settle();
        stopClock();
        resized();
        vi.advanceTimersByTime(50);
        ground.remove();
        resized();
        vi.advanceTimersByTime(60);
        // Back again, and gone for good: the moment starts anew.
        document.body.append(ground);
        enter(ground);
        resized();
        vi.advanceTimersByTime(10);
        ground.remove();
        resized();
        vi.advanceTimersByTime(90);
        row.focus();
        expect(ids(bell)).toEqual(['N4', 'N3', 'N2', 'N1']);
        expect(focused(bell)?.dataset.key).toBe('open:N2');
      });

      it('gives it that moment anew after another dialog that comes and goes meanwhile', async () => {
        const { bell, row } = await onRow(LONGER);
        const first = add(OPEN);
        enter(first);
        count(3);
        await settle();
        stopClock();
        first.remove();
        resized();
        vi.advanceTimersByTime(20);
        const second = add(OPEN);
        enter(second);
        expect(watched).toEqual([second.firstElementChild]);
        vi.advanceTimersByTime(40);
        second.remove();
        resized();
        vi.advanceTimersByTime(90);
        row.focus();
        expect(ids(bell)).toEqual(['N4', 'N3', 'N2', 'N1']);
        expect(focused(bell)?.dataset.key).toBe('open:N2');
      });

      it('waits in that moment also for a list that comes only then', async () => {
        const { bell, row } = await onRow(LONGER);
        const ground = add(OPEN);
        enter(ground);
        stopClock();
        ground.remove();
        count(3);
        await vi.advanceTimersByTimeAsync(90);
        expect(ids(bell)).toEqual(['N3', 'N2', 'N1']);
        row.focus();
        expect(ids(bell)).toEqual(['N4', 'N3', 'N2', 'N1']);
        expect(focused(bell)?.dataset.key).toBe('open:N2');
      });

      it('leaves the dialog alone once it is closed itself', async () => {
        const { bell } = await onRow(LONGER);
        const ground = add(OPEN);
        enter(ground);
        count(3);
        await settle();
        expect(watched).toEqual([ground.firstElementChild]);
        stopClock();
        ground.remove();
        // jsdom may have started one of its own.
        const timers = vi.getTimerCount();
        resized();
        expect(vi.getTimerCount()).toBe(timers + 1);
        bell.close();
        expect(watched).toEqual([]);
        expect(vi.getTimerCount()).toBe(timers);
      });
    });
  });

  it('a failed "read" leaves the notification unread', async () => {
    const calls = mockHub([{ status: 200, body: LIST }], { [`POST ${READ_URL}`]: { status: 500 } });
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[2]!.querySelector<HTMLElement>('.open')!.click();
    // N1 was read already: no request. N2 has a link; stop the navigation.
    const security = rows(bell)[1]!.querySelector<HTMLAnchorElement>('.open')!;
    security.addEventListener('click', (event) => event.preventDefault());
    security.click();
    expect(bell.unread).toBe(1);
    await settle();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    // Fetched again: the server's count, the row unread.
    expect(bell.unread).toBe(2);
    toggle(bell).click();
    expect(rows(bell)[1]!.classList.contains('unread')).toBe(true);
  });

  it('a failed "read" with a failed refresh too restores the count', async () => {
    const linkless = {
      ...LIST,
      notifications: [{ ...LIST.notifications[0]!, link: null }],
      unread: 1,
    };
    mockHub([{ status: 200, body: linkless }, { status: 500 }], { [`POST ${READ_URL}`]: { status: 500 } });
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLElement>('button.open')!.click();
    expect(bell.unread).toBe(0);
    await settle();
    expect(bell.unread).toBe(1);
    expect(toggle(bell).getAttribute('aria-label')).toBe('Notifications, 1 unread');
    expect(rows(bell)[0]!.classList.contains('unread')).toBe(true);
  });

  it('a failed "read" after a live count keeps the live count', async () => {
    const linkless = { ...LIST, notifications: [{ ...LIST.notifications[0]!, link: null }], unread: 1 };
    let fail: () => void = () => {};
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST')
        return new Promise<Response>((resolve) => (fail = () => resolve(new Response(null, { status: 500 }))));
      // The first load, then the refresh after the failure fails as well.
      return fetch.mock.calls.length === 1
        ? Promise.resolve(new Response(JSON.stringify(linkless), { status: 200 }))
        : Promise.resolve(new Response(null, { status: 500 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLElement>('button.open')!.click();
    expect(bell.unread).toBe(0);
    // The stream still counts it (the read never reached the server).
    for (const listener of live.listeners) listener(1);
    await settle();
    fail();
    await settle();
    expect(bell.unread).toBe(1);
    expect(rows(bell)[0]!.classList.contains('unread')).toBe(true);
  });

  it('overlapping reads: a failed one after a successful one keeps the server count', async () => {
    const two = {
      ...LIST,
      notifications: LIST.notifications.slice(0, 2).map((n) => ({ ...n, link: null })),
      unread: 2,
    };
    const answers: ((reply: Response) => void)[] = [];
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') return new Promise<Response>((resolve) => answers.push(resolve));
      return fetch.mock.calls.length === 1
        ? Promise.resolve(new Response(JSON.stringify(two), { status: 200 }))
        : Promise.resolve(new Response(null, { status: 500 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    for (const row of rows(bell)) row.querySelector<HTMLElement>('button.open')!.click();
    expect(bell.unread).toBe(0);
    answers[0]!(new Response(JSON.stringify({ unread: 1 }), { status: 200 }));
    await settle();
    answers[1]!(new Response(null, { status: 500 }));
    await settle();
    expect(bell.unread).toBe(1);
  });

  it('a failed read before a successful "mark all as read" keeps everything read', async () => {
    const two = {
      ...LIST,
      notifications: LIST.notifications.slice(0, 2).map((n) => ({ ...n, link: null })),
      unread: 2,
    };
    const answers: ((reply: Response) => void)[] = [];
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') return new Promise<Response>((resolve) => answers.push(resolve));
      return fetch.mock.calls.length === 1
        ? Promise.resolve(new Response(JSON.stringify(two), { status: 200 }))
        : Promise.resolve(new Response(null, { status: 500 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLElement>('button.open')!.click();
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    answers[1]!(new Response(JSON.stringify({ unread: 0 }), { status: 200 }));
    await settle();
    answers[0]!(new Response(null, { status: 500 }));
    await settle();
    expect(bell.unread).toBe(0);
    expect(rows(bell).map((r) => r.className + (r.querySelector('.dot') ? '+dot' : ''))).toEqual(['row', 'row']);
  });

  it('a read that fails before the answer of a later "mark all as read" ends read', async () => {
    const two = {
      ...LIST,
      notifications: LIST.notifications.slice(0, 2).map((n) => ({ ...n, link: null })),
      unread: 2,
    };
    const answers: ((reply: Response) => void)[] = [];
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') return new Promise<Response>((resolve) => answers.push(resolve));
      return fetch.mock.calls.length === 1
        ? Promise.resolve(new Response(JSON.stringify(two), { status: 200 }))
        : Promise.resolve(new Response(null, { status: 500 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLElement>('button.open')!.click();
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    // The read fails first (its refresh fails too): unread again for now.
    answers[0]!(new Response(null, { status: 500 }));
    await settle();
    expect(rows(bell)[0]!.classList.contains('unread')).toBe(true);
    // "Mark all as read" goes through: it covered that one.
    answers[1]!(new Response(JSON.stringify({ unread: 0 }), { status: 200 }));
    await settle();
    expect(bell.unread).toBe(0);
    // Also when the list is built again: opened anew it asks once more, as the refresh has failed, and in vain.
    toggle(bell).click();
    toggle(bell).click();
    await settle();
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(rows(bell).map((r) => r.className + (r.querySelector('.dot') ? '+dot' : ''))).toEqual(['row', 'row']);
  });

  it('a failed read sent after "mark all as read" stays retryable', async () => {
    const one = { ...LIST, notifications: [{ ...LIST.notifications[1]!, link: null }], unread: 1 };
    const fresh = {
      ...LIST,
      notifications: [
        { ...LIST.notifications[0]!, link: null },
        { ...one.notifications[0]!, read: true },
      ],
      unread: 1,
    };
    const answers: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') return new Promise<Response>((resolve) => answers.push(resolve));
      gets += 1;
      const body = gets === 1 ? one : gets === 2 ? fresh : null;
      return Promise.resolve(new Response(body && JSON.stringify(body), { status: body ? 200 : 500 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    // "Mark all as read" is sent, its answer delayed.
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    // A new one arrives and shows; it is opened, its read sent.
    for (const listener of live.listeners) listener(1);
    await settle();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N3', 'N2']);
    rows(bell)[0]!.querySelector<HTMLElement>('button.open')!.click();
    expect(bell.unread).toBe(0);
    // The late answer of "all", then the failed read; the refresh fails too.
    answers[0]!(new Response(JSON.stringify({ unread: 0 }), { status: 200 }));
    await settle();
    answers[1]!(new Response(null, { status: 500 }));
    await settle();
    expect(bell.unread).toBe(1);
    expect(rows(bell)[0]!.classList.contains('unread')).toBe(true);
    // Opening it again sends the read again.
    rows(bell)[0]!.querySelector<HTMLElement>('button.open')!.click();
    expect(answers).toHaveLength(3);
  });

  it('a press with another button, or one released, leaves Tab to the button closing the panel', async () => {
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    const press = (type: string, button = 0) =>
      toggle(bell).dispatchEvent(new MouseEvent(type, { button, bubbles: true }));
    toggle(bell).click();
    const first = rows(bell)[0]!.querySelector<HTMLElement>('.open')!;
    // A secondary press (context menu): no click follows.
    press('pointerdown', 2);
    first.focus();
    toggle(bell).focus();
    expect(bell.open).toBe(false);
    // A primary press released without a click.
    toggle(bell).click();
    press('pointerdown');
    press('pointerup');
    first.focus();
    toggle(bell).focus();
    expect(bell.open).toBe(false);
  });

  it('keeps the focus in the panel when another device reads them all: the button that had it is disabled', async () => {
    const read = LIST.notifications.map((n) => ({ ...n, read: true }));
    mockHub([
      { status: 200, body: LIST },
      { status: 200, body: { ...LIST, notifications: read, unread: 0 } },
      { status: 200, body: LIST },
      { status: 200, body: { ...LIST, notifications: read.slice(1), unread: 0 } },
    ]);
    const bell = await mount();
    const markAll = () => shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!;
    toggle(bell).click();
    markAll().focus();
    // The count alone comes first, then the list to it.
    for (const listener of live.listeners) listener(0);
    expect(markAll()).toBeDisabled();
    expect(focused(bell)).toBe(panel(bell));
    await settle();
    expect(focused(bell)).toBe(panel(bell));
    // The same with a list that is drawn anew.
    await bell.refresh();
    markAll().focus();
    await bell.refresh();
    expect(rows(bell)).toHaveLength(2);
    expect(markAll()).toBeDisabled();
    expect(focused(bell)).toBe(panel(bell));
    // Another control keeps it.
    shadow(bell).querySelector<HTMLElement>('[data-key="settings"]')!.focus();
    for (const listener of live.listeners) listener(0);
    expect(focused(bell)?.dataset.key).toBe('settings');
  });

  it('marks the rows as read where they are, without building the list anew', async () => {
    mockHub([{ status: 200, body: LIST }], { [`POST ${READ_URL}`]: { status: 200, body: { unread: 0 } } });
    const bell = await mount();
    toggle(bell).click();
    const before = rows(bell);
    expect(before.filter((row) => row.matches('.unread'))).toHaveLength(2);
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    await flush();
    expect(rows(bell).filter((row) => row.matches('.unread'))).toHaveLength(0);
    expect(rows(bell).map((row, i) => row === before[i])).toEqual([true, true, true]);
  });

  it('marks all as read and removes a row, keeping focus in the list', async () => {
    const calls = mockHub([{ status: 200, body: LIST }], {
      [`POST ${READ_URL}`]: { status: 200, body: { unread: 0 } },
      [`DELETE ${LIST_URL}/N3`]: { status: 204 },
    });
    const bell = await mount();
    toggle(bell).click();
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    await flush();
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { all: true } });
    expect(bell.unread).toBe(0);
    expect(shadow(bell).querySelector<HTMLElement>('.pill')!.hidden).toBe(true);
    expect(shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.disabled).toBe(true);
    expect(shadow(bell).querySelectorAll('.dot')).toHaveLength(0);

    const remove = rows(bell)[0]!.querySelector<HTMLButtonElement>('.remove')!;
    remove.focus();
    remove.click();
    await flush();
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: `${LIST_URL}/N3` });
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N2', 'N1']);
    expect(focused(bell)).toBe(rows(bell)[0]!.querySelector('.open'));
  });

  it.each([
    { status: 500, expectedIds: ['N3', 'N2', 'N1'], unread: 2, gets: 2 },
    { status: 404, expectedIds: ['N2', 'N1'], unread: 1, gets: 1 },
  ])('reconciles an optimistic removal when DELETE returns $status', async ({ status, expectedIds, unread, gets }) => {
    const calls = mockHub([{ status: 200, body: LIST }], {
      [`DELETE ${LIST_URL}/N3`]: { status },
    });
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLButtonElement>('.remove')!.click();
    expect(rows(bell).map((row) => row.dataset.id)).toEqual(['N2', 'N1']);
    expect(bell.unread).toBe(1);

    await settle();
    expect(rows(bell).map((row) => row.dataset.id)).toEqual(expectedIds);
    expect(bell.unread).toBe(unread);
    expect(calls.filter((call) => call.method === 'GET')).toHaveLength(gets);
  });

  it('an app’s icon fills the tile of its notices, in the tile’s corners', async () => {
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    toggle(bell).click();
    const tile = rows(bell)[0]!.querySelector('.tile')!;
    expect(tile.querySelector('img')!.getAttribute('src')).toBe('/api/v1/apps/calendar/icon.svg?v=1');
    expect(tile.querySelector('.icon')).toBeNull();
    const rule = (selector: string) => BELL_CSS.split('\n').find((line) => line.startsWith(`${selector}{`)) ?? '';
    for (const part of ['width:100%', 'height:100%', 'border-radius:inherit'])
      expect(rule('.tile img')).toContain(part);
    // The dot of an unread one stands out of the tile, which therefore does not clip.
    expect(tile.querySelector('.dot')).not.toBeNull();
    expect(rule('.tile')).not.toContain('overflow');
  });

  it('an app topic named like an object property gets the bell icon', async () => {
    const odd = {
      ...LIST,
      notifications: [{ ...LIST.notifications[0]!, app: { slug: 'calendar', name: 'Calendar' }, topic: 'constructor' }],
      unread: 1,
    };
    mockHub([{ status: 200, body: odd }]);
    const bell = await mount();
    toggle(bell).click();
    const paths = [...rows(bell)[0]!.querySelectorAll('.tile path')].map((path) => path.getAttribute('d'));
    expect(paths).toEqual([...icon(document, 'bell').querySelectorAll('path')].map((path) => path.getAttribute('d')));
  });

  it.each([
    ['security', 'shieldCheck', 'Account · Security', 'Account · Sicherheit'],
    ['updates', 'download', 'Admin · Updates', 'Admin · Updates'],
    ['apps', 'plug', 'Admin · Apps', 'Admin · Apps'],
    ['users', 'userPlus', 'Admin · Users', 'Admin · Benutzer'],
  ] as const)('the hub’s own notices on %s show the entry, the topic and its icon', async (topic, glyph, en, de) => {
    const own = { ...LIST, notifications: [{ ...LIST.notifications[1]!, id: 'N9', topic }], unread: 1 };
    mockHub([{ status: 200, body: own }]);
    const bell = await mount();
    toggle(bell).click();
    expect(rows(bell)[0]!.querySelector('.src')!.textContent).toBe(en);
    const paths = [...rows(bell)[0]!.querySelectorAll('.tile path')].map((path) => path.getAttribute('d'));
    expect(paths).toEqual([...icon(document, glyph).querySelectorAll('path')].map((path) => path.getAttribute('d')));
    // The entries' names are names, the topic is translated.
    bell.setAttribute('lang', 'de');
    expect(rows(bell)[0]!.querySelector('.src')!.textContent).toBe(de);
  });

  it('a topic of the hub it does not know shows no source', async () => {
    const own = { ...LIST, notifications: [{ ...LIST.notifications[1]!, topic: 'constructor' }], unread: 1 };
    mockHub([{ status: 200, body: own }]);
    const bell = await mount();
    toggle(bell).click();
    expect(rows(bell)[0]!.querySelector('.src')).toBeNull();
  });

  it('draws the number as a 19 px pill on the button, popping in unless animations are off', async () => {
    const rule = /\n\.badge\{([^}]*)\}/.exec(BELL_CSS)![1]!;
    for (const part of ['top:2px', 'right:1px', 'min-width:19px', 'height:19px', 'border-radius:9999px'])
      expect(rule).toContain(part);
    expect(rule).toContain('box-shadow:0 0 0 2.5px var(--_surface)');
    expect(BELL_CSS).toContain('.still .pop,.still .scrim,.still .badge{animation:none}');
    mockHub([{ status: 200, body: LIST }]);
    document.body.style.setProperty('--dur', '0ms');
    const bell = await mount();
    expect(shadow(bell).querySelector('.badge')).not.toHaveAttribute('hidden');
    expect(shadow(bell).querySelector('.root')).toHaveClass('still');
    document.body.style.removeProperty('--dur');
  });

  it('draws the link 44 px high on the panel, 48 px and without a shadow in the sheet', () => {
    const rule = (selector: string) => BELL_CSS.split('\n').find((line) => line.startsWith(`${selector}{`)) ?? '';
    for (const part of ['height:44px', 'margin:8px 6px 2px', 'background:var(--_surface)', 'box-shadow:var(--_sh1)'])
      expect(rule('.all')).toContain(part);
    expect(rule('.all .icon')).toContain('font-size:16px');
    for (const part of ['height:48px', 'margin:10px 6px 0', 'background:var(--_surface2)', 'box-shadow:none'])
      expect(rule('.sheet .all')).toContain(part);
    expect(rule('.sheet .all .icon')).toContain('font-size:17px');
    // It gives under the finger, without animations at once.
    expect(BELL_CSS).toContain('.all:active{transform:scale(.98)}');
    expect(BELL_CSS).toContain('.still .all{transition:none}');
  });

  it('keeps its height while it loads, fails and tries again: what stands for the list is as high each time', () => {
    const rule = BELL_CSS.split('\n').find((line) => line.startsWith('.state{'))!;
    expect(rule).toContain('min-height:200px');
    expect(rule).toContain('justify-content:center');
  });

  it('lights a row up only under a pointer: nothing sticks after a tap, and the focus shows it for the keyboard', () => {
    const touch = BELL_CSS.replace(/@media \(hover:hover\)\{(?:[^{}]*\{[^{}]*\})*\}/g, '');
    expect(touch).not.toContain(':hover');
    expect(touch).toContain('.row:focus-within{background:var(--_hov)}');
    expect(BELL_CSS).toContain('.row:hover{background:var(--_hov)}');
  });

  it('lines up 6 px past the button and 14 px below it, above it where there is more room', async () => {
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount();
    const pop = panel(bell);
    const list = pop.querySelector<HTMLElement>('.body')!;
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1200);
    vi.stubGlobal('innerHeight', 800);
    vi.spyOn(pop, 'offsetWidth', 'get').mockReturnValue(392);
    // The head and the paddings take 70 px; the list has more than it shows, shortened to the window at first.
    vi.spyOn(pop, 'offsetHeight', 'get').mockReturnValue(170);
    vi.spyOn(list, 'offsetHeight', 'get').mockReturnValue(100);
    vi.spyOn(list, 'scrollHeight', 'get').mockReturnValue(2000);
    const place = (x: number, y: number) => {
      vi.spyOn(toggle(bell), 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x, y, width: 40, height: 40 }),
      );
      bell.close();
      bell.show();
      return [pop.style.left, pop.style.top, pop.style.bottom, pop.style.maxHeight];
    };
    expect(place(1000, 18)).toEqual(['654px', '72px', 'auto', '716px']);
    expect(place(1150, 18)).toEqual(['796px', '72px', 'auto', '716px']);
    // 490 px in all: room for them below a button in the middle, above one near the bottom.
    expect(place(1000, 240)).toEqual(['654px', '294px', 'auto', '494px']);
    expect(place(1000, 700)).toEqual(['654px', 'auto', '114px', '674px']);
    bell.setAttribute('align', 'start');
    expect(place(100, 18)[0]).toBe('94px');
    // The list scrolls under the head; the panel itself does not.
    expect(BELL_CSS).toContain('max-height:420px;overflow-y:auto');
  });

  it('a "mark all as read" answer older than a live count does not replace it', async () => {
    // N4 is new and unread; the others are read.
    const fresh = {
      ...LIST,
      notifications: [
        { ...LIST.notifications[0]!, id: 'N4' },
        ...LIST.notifications.map((n) => ({ ...n, read: true })),
      ],
      unread: 1,
    };
    const answers: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') return new Promise<Response>((resolve) => answers.push(resolve));
      gets += 1;
      return Promise.resolve(new Response(JSON.stringify(gets === 1 ? LIST : fresh), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    // A new one arrives while the answer is under way; the list shows it.
    for (const listener of live.listeners) listener(1);
    await settle();
    expect(bell.unread).toBe(1);
    // The late answer counted before it: the server's state decides.
    answers[0]!(new Response(JSON.stringify({ unread: 0 }), { status: 200 }));
    await settle();
    expect(gets).toBe(3);
    expect(bell.unread).toBe(1);
    expect(rows(bell)[0]!.classList.contains('unread')).toBe(true);
    expect(shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.disabled).toBe(false);
  });

  it('a list fetched before a confirmed read is fetched again', async () => {
    const after = { ...LIST, notifications: LIST.notifications.map((n) => ({ ...n, read: true })), unread: 0 };
    const answers: ((reply: Response) => void)[] = [];
    const lists: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') return new Promise<Response>((resolve) => answers.push(resolve));
      gets += 1;
      if (gets === 1) return Promise.resolve(new Response(JSON.stringify(LIST), { status: 200 }));
      return new Promise<Response>((resolve) => lists.push(resolve));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    // A refresh starts, then "mark all as read" goes through before it answers.
    void bell.refresh();
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    answers[0]!(new Response(JSON.stringify({ unread: 0 }), { status: 200 }));
    await settle();
    lists[0]!(new Response(JSON.stringify(LIST), { status: 200 }));
    await settle();
    // Not shown: fetched once more.
    expect(bell.unread).toBe(0);
    expect(rows(bell).filter((r) => r.classList.contains('unread'))).toHaveLength(0);
    expect(lists).toHaveLength(2);
    lists[1]!(new Response(JSON.stringify(after), { status: 200 }));
    await settle();
    expect(bell.unread).toBe(0);
  });

  it('a failed "mark all as read" whose refresh fails too makes the rows unread again', async () => {
    const two = { ...LIST, notifications: LIST.notifications.map((n) => ({ ...n, link: null })) };
    const calls = mockHub([{ status: 200, body: two }, { status: 500 }], {
      [`POST ${READ_URL}`]: { status: 500 },
    });
    const bell = await mount();
    toggle(bell).click();
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    expect(bell.unread).toBe(0);
    await settle();
    expect(bell.unread).toBe(2);
    expect(rows(bell).map((r) => r.classList.contains('unread'))).toEqual([true, true, false]);
    expect(shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.disabled).toBe(false);
    // A row without a link can send its read again.
    rows(bell)[0]!.querySelector<HTMLElement>('button.open')!.click();
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { ids: ['N3'] } });
  });

  it('a failed removal whose refresh fails too puts the row back', async () => {
    mockHub([{ status: 200, body: LIST }, { status: 500 }], {
      [`DELETE ${LIST_URL}/N2`]: { status: 500 },
    });
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[1]!.querySelector<HTMLButtonElement>('.remove')!.click();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N3', 'N1']);
    expect(bell.unread).toBe(1);
    await settle();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N3', 'N2', 'N1']);
    expect(bell.unread).toBe(2);
    expect(rows(bell)[1]!.classList.contains('unread')).toBe(true);
  });

  it('a removal that fails after a later "mark all as read" went through puts the row back read', async () => {
    const deletes: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'DELETE') return new Promise<Response>((resolve) => deletes.push(resolve));
      if (init.method === 'POST') return Promise.resolve(new Response(JSON.stringify({ unread: 0 }), { status: 200 }));
      gets += 1;
      return Promise.resolve(
        new Response(gets === 1 ? JSON.stringify(LIST) : null, { status: gets === 1 ? 200 : 500 }),
      );
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    // The unread N2 is removed, its answer delayed; "Mark all as read" goes through meanwhile.
    rows(bell)[1]!.querySelector<HTMLButtonElement>('.remove')!.click();
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    await settle();
    expect(bell.unread).toBe(0);
    // The removal fails, the refresh too: N2 is back, read like everything else.
    deletes[0]!(new Response(null, { status: 500 }));
    await settle();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N3', 'N2', 'N1']);
    expect(bell.unread).toBe(0);
    expect(rows(bell).filter((r) => r.classList.contains('unread'))).toHaveLength(0);
  });

  it('a removal that fails after a live count keeps that count', async () => {
    const deletes: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'DELETE') return new Promise<Response>((resolve) => deletes.push(resolve));
      gets += 1;
      return Promise.resolve(
        new Response(gets === 1 ? JSON.stringify(LIST) : null, { status: gets === 1 ? 200 : 500 }),
      );
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    // The unread N2 is removed, its answer delayed; a live count that still holds it comes meanwhile.
    rows(bell)[1]!.querySelector<HTMLButtonElement>('.remove')!.click();
    expect(bell.unread).toBe(1);
    for (const listener of live.listeners) listener(2);
    await settle();
    expect(bell.unread).toBe(2);
    // The removal fails, the refreshes too: N2 is back, not counted twice.
    deletes[0]!(new Response(null, { status: 500 }));
    await settle();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N3', 'N2', 'N1']);
    expect(bell.unread).toBe(2);
  });

  it('a read answer older than a live count does not replace it', async () => {
    const linkless = { ...LIST, notifications: LIST.notifications.map((n) => ({ ...n, link: null })) };
    // N4 is new and unread; N3 is read now.
    const fresh = {
      ...LIST,
      notifications: [
        { ...linkless.notifications[0]!, id: 'N4' },
        { ...linkless.notifications[0]!, read: true },
        ...linkless.notifications.slice(1),
      ],
      unread: 2,
    };
    const answers: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') return new Promise<Response>((resolve) => answers.push(resolve));
      gets += 1;
      return Promise.resolve(new Response(JSON.stringify(gets === 1 ? linkless : fresh), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLElement>('button.open')!.click();
    expect(bell.unread).toBe(1);
    // A new one arrives while the read is under way; the list shows it.
    for (const listener of live.listeners) listener(2);
    await settle();
    expect(bell.unread).toBe(2);
    // The late answer counted before it: the server's state decides.
    answers[0]!(new Response(JSON.stringify({ unread: 1 }), { status: 200 }));
    await settle();
    expect(gets).toBe(3);
    expect(bell.unread).toBe(2);
  });

  it('a failed "mark all as read" does not count a row removed meanwhile', async () => {
    const linkless = { ...LIST, notifications: LIST.notifications.map((n) => ({ ...n, link: null })) };
    const posts: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') return new Promise<Response>((resolve) => posts.push(resolve));
      if (init.method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }));
      gets += 1;
      return Promise.resolve(
        new Response(gets === 1 ? JSON.stringify(linkless) : null, { status: gets === 1 ? 200 : 500 }),
      );
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    // "Mark all as read" is under way; N3 is removed and that goes through.
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    rows(bell)[0]!.querySelector<HTMLButtonElement>('.remove')!.click();
    await settle();
    // "Mark all as read" fails, the refresh too: only N2 is unread.
    posts[0]!(new Response(null, { status: 500 }));
    await settle();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N2', 'N1']);
    expect(bell.unread).toBe(1);
  });

  it('a "mark all as read" that goes through covers a row whose removal failed meanwhile', async () => {
    const posts: ((reply: Response) => void)[] = [];
    const deletes: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') return new Promise<Response>((resolve) => posts.push(resolve));
      if (init.method === 'DELETE') return new Promise<Response>((resolve) => deletes.push(resolve));
      gets += 1;
      return Promise.resolve(
        new Response(gets === 1 ? JSON.stringify(LIST) : null, { status: gets === 1 ? 200 : 500 }),
      );
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    // The unread N2 is removed, then "Mark all as read"; both under way.
    rows(bell)[1]!.querySelector<HTMLButtonElement>('.remove')!.click();
    shadow(bell).querySelector<HTMLButtonElement>('.mark-all')!.click();
    // The removal fails first (its refresh too): N2 is back, unread.
    deletes[0]!(new Response(null, { status: 500 }));
    await settle();
    expect(rows(bell)[1]!.classList.contains('unread')).toBe(true);
    // "Mark all as read" goes through: it covered N2, also when the list is built again.
    posts[0]!(new Response(JSON.stringify({ unread: 0 }), { status: 200 }));
    await settle();
    toggle(bell).click();
    toggle(bell).click();
    expect(bell.unread).toBe(0);
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N3', 'N2', 'N1']);
    expect(rows(bell).filter((r) => r.classList.contains('unread'))).toHaveLength(0);
  });

  it('a refresh does not bring back a row whose removal is under way', async () => {
    const deletes: ((reply: Response) => void)[] = [];
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'DELETE') return new Promise<Response>((resolve) => deletes.push(resolve));
      return Promise.resolve(new Response(JSON.stringify(LIST), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLButtonElement>('.remove')!.click();
    // A refresh fetched before the removal still has N3.
    await bell.refresh();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N2', 'N1']);
    expect(bell.unread).toBe(1);
    deletes[0]!(new Response(null, { status: 204 }));
    await settle();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N2', 'N1']);
    expect(bell.unread).toBe(1);
  });

  it('a removal that goes through after a refresh and a newer count keeps that count', async () => {
    const deletes: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'DELETE') return new Promise<Response>((resolve) => deletes.push(resolve));
      gets += 1;
      return Promise.resolve(new Response(gets <= 2 ? JSON.stringify(LIST) : null, { status: gets <= 2 ? 200 : 500 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLButtonElement>('.remove')!.click();
    // A refresh fetched before the removal still counts N3; then the live count without it (its refresh fails).
    await bell.refresh();
    expect(bell.unread).toBe(1);
    for (const listener of live.listeners) listener(1);
    await settle();
    expect(bell.unread).toBe(1);
    // The removal's answer: N3 goes, the count stays.
    deletes[0]!(new Response(null, { status: 204 }));
    await settle();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N2', 'N1']);
    expect(bell.unread).toBe(1);
  });

  it('a removal that goes through after a refresh and an older count asks the server, again on opening', async () => {
    const after = { ...LIST, notifications: LIST.notifications.slice(1), unread: 1 };
    const deletes: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'DELETE') return new Promise<Response>((resolve) => deletes.push(resolve));
      gets += 1;
      // The list, the refresh that still has N3, two failed fetches, then the server's state.
      const body = gets <= 2 ? LIST : gets >= 5 ? after : null;
      return Promise.resolve(new Response(body && JSON.stringify(body), { status: body ? 200 : 500 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLButtonElement>('.remove')!.click();
    // A refresh fetched before the removal still has N3; then a live count from before it (its refresh fails).
    await bell.refresh();
    for (const listener of live.listeners) listener(2);
    await settle();
    expect(bell.unread).toBe(2);
    // The removal's answer: N3 goes; which count is right is unknown and the fetch fails.
    deletes[0]!(new Response(null, { status: 204 }));
    await settle();
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N2', 'N1']);
    expect(gets).toBe(4);
    // Opening again asks the server.
    toggle(bell).click();
    toggle(bell).click();
    await settle();
    expect(gets).toBe(5);
    expect(bell.unread).toBe(1);
  });

  it('a removal that goes through after an older live count asks the server, again on opening', async () => {
    const after = { ...LIST, notifications: LIST.notifications.slice(1), unread: 1 };
    const deletes: ((reply: Response) => void)[] = [];
    let gets = 0;
    const fetch = vi.fn((url: string, init: RequestInit = {}) => {
      if (init.method === 'DELETE') return new Promise<Response>((resolve) => deletes.push(resolve));
      gets += 1;
      // The list, two failed fetches, then the server's state.
      const body = gets === 1 ? LIST : gets >= 4 ? after : null;
      return Promise.resolve(new Response(body && JSON.stringify(body), { status: body ? 200 : 500 }));
    });
    vi.stubGlobal('fetch', fetch);
    const bell = await mount();
    toggle(bell).click();
    rows(bell)[0]!.querySelector<HTMLButtonElement>('.remove')!.click();
    expect(bell.unread).toBe(1);
    // A live count from before the removal reached the server (its refresh fails).
    for (const listener of live.listeners) listener(2);
    await settle();
    expect(bell.unread).toBe(2);
    // The removal goes through; whether that count held it is unknown and the fetch fails.
    deletes[0]!(new Response(null, { status: 204 }));
    await settle();
    expect(gets).toBe(3);
    // Opening again asks the server.
    toggle(bell).click();
    toggle(bell).click();
    await settle();
    expect(gets).toBe(4);
    expect(bell.unread).toBe(1);
    expect(rows(bell).map((r) => r.dataset.id)).toEqual(['N2', 'N1']);
  });

  it('follows the live count: fetches again and announces what is new', async () => {
    const fresh = {
      ...LIST,
      notifications: [
        { ...LIST.notifications[0], id: 'N4', title: 'Reminder', created_at: minutesAgo(0) },
        ...LIST.notifications,
      ],
      unread: 3,
    };
    mockHub([
      { status: 200, body: LIST },
      { status: 200, body: fresh },
    ]);
    const bell = await mount();
    const status = shadow(bell).querySelector('[role="status"]')!;
    expect(status.textContent).toBe('');
    for (const listener of live.listeners) listener(3);
    expect(bell.unread).toBe(3);
    await vi.waitFor(() => expect(status.textContent).toBe('New notification: Reminder'));
    // A lower count only updates the number while closed.
    for (const listener of live.listeners) listener(1);
    expect(toggle(bell).getAttribute('aria-label')).toBe('Notifications, 1 unread');
    bell.remove();
    expect(live.listeners.size).toBe(0);
  });

  it('shows the empty, signed-out and failed states', async () => {
    mockHub([{ status: 200, body: { notifications: [], unread: 0, more: false } }]);
    const empty = await mount();
    toggle(empty).click();
    expect(panel(empty).textContent).toContain('All quiet');
    expect(shadow(empty).querySelector('.badge')!.hasAttribute('hidden')).toBe(true);
    expect(toggle(empty).getAttribute('aria-label')).toBe('Notifications');
    empty.remove();

    mockHub([{ status: 401 }]);
    const out = await mount();
    toggle(out).click();
    expect(panel(out).textContent).toContain('You’re not signed in');
    expect(shadow(out).querySelector('a.btn')!.getAttribute('href')).toBe(
      `/login?next=${encodeURIComponent('/mail/inbox?q=1')}`,
    );
    out.remove();

    mockHub([{ status: 500 }, { status: 200, body: LIST }]);
    const failed = await mount();
    toggle(failed).click();
    expect(panel(failed).textContent).toContain('Your notifications couldn’t be loaded');
    shadow(failed).querySelector<HTMLButtonElement>('.btn')!.click();
    await vi.waitFor(() => expect(rows(failed)).toHaveLength(3));
  });

  it('speaks German and follows the theme attribute', async () => {
    document.documentElement.lang = 'de';
    mockHub([{ status: 200, body: LIST }]);
    const bell = await mount({ theme: 'dark' });
    expect(shadow(bell).querySelector('.root')!.classList.contains('dark')).toBe(true);
    expect(toggle(bell).getAttribute('aria-label')).toBe('Benachrichtigungen, 2 ungelesen');
    toggle(bell).click();
    expect(shadow(bell).querySelector('.pill')!.textContent).toBe('2 neu');
    expect(all(bell).textContent).toBe(de.bell_all);
    expect(panel(bell).lang).toBe('de');
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const lang of ['en', 'de'] as const) {
      it(`has no axe violations, closed and open (${theme}, ${lang})`, async () => {
        document.documentElement.lang = lang;
        mockHub([{ status: 200, body: LIST }]);
        const main = document.createElement('main');
        document.body.append(main);
        const bell = document.createElement(TAG);
        bell.setAttribute('theme', theme);
        main.append(bell);
        await settle();
        expect(await violations(main)).toEqual([]);
        toggle(bell).click();
        expect(await violations(main)).toEqual([]);
      });
    }
  }

  describe('on the phone', () => {
    /** A window narrower than 640 px. */
    beforeEach(() => {
      Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 390 });
    });
    afterEach(() => {
      Reflect.deleteProperty(document.documentElement, 'clientWidth');
    });

    const scrim = (element: Bell) => shadow(element).querySelector<HTMLElement>('.scrim')!;
    /** Open as a popover, or without the API not hidden. */
    const shown = (el: HTMLElement) =>
      typeof el.showPopover === 'function' ? el.matches(':popover-open') : !el.hidden;
    /** Timers and frames by hand: the sheet glides for 380 ms. */
    const clock = () =>
      vi.useFakeTimers({
        toFake: ['Date', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
        now: NOW,
      });

    it('is a sheet over a scrim, its grab handle on top and the list scrolling under the head', async () => {
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      expect(shown(scrim(bell))).toBe(false);
      toggle(bell).click();
      expect(panel(bell)).toHaveClass('sheet');
      expect(scrim(bell)).toHaveClass('sheet');
      expect(scrim(bell)).toHaveAttribute('aria-hidden', 'true');
      expect(shown(scrim(bell))).toBe(true);
      expect(shown(panel(bell))).toBe(true);
      const [grip, head, body, link] = [...panel(bell).children];
      expect(grip).toHaveClass('grip');
      expect(grip).toHaveAttribute('aria-hidden', 'true');
      expect(head).toHaveClass('head');
      expect(body).toHaveClass('body');
      expect(body!.querySelectorAll('.row')).toHaveLength(3);
      expect(link).toBe(all(bell));
      bell.close();
      expect(shown(scrim(bell))).toBe(false);
      expect(shown(panel(bell))).toBe(false);
    });

    it('glides down on Escape and a tap on the scrim before it closes, then the focus is on the button', async () => {
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      clock();
      for (const close of [() => key(bell, 'Escape'), () => scrim(bell).click()]) {
        toggle(bell).click();
        close();
        expect(panel(bell).style.translate).toBe('0px 48px');
        expect(scrim(bell).style.opacity).toBe('0');
        expect(bell.open).toBe(true);
        // While it glides it takes no keys.
        key(bell, 'ArrowDown');
        expect(focused(bell)).toBe(panel(bell));
        vi.advanceTimersByTime(380);
        expect(bell.open).toBe(false);
        expect(focused(bell)).toBe(toggle(bell));
        vi.advanceTimersByTime(20);
        expect(panel(bell).style.translate).toBe('');
      }
    });

    it('stays open when it is shown again while it glides out, also after it was closed another way', async () => {
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      clock();
      toggle(bell).click();
      key(bell, 'Escape');
      vi.advanceTimersByTime(100);
      bell.show();
      expect(panel(bell).style.translate).toBe('');
      expect(scrim(bell).style.opacity).toBe('');
      vi.advanceTimersByTime(400);
      expect(bell.open).toBe(true);

      key(bell, 'Escape');
      vi.advanceTimersByTime(100);
      bell.close();
      expect(bell.open).toBe(false);
      toggle(bell).click();
      expect(panel(bell).style.translate).toBe('');
      expect(scrim(bell).style.opacity).toBe('');
      vi.advanceTimersByTime(400);
      expect(bell.open).toBe(true);
      expect(shown(panel(bell))).toBe(true);
      expect(focused(bell)).toBe(panel(bell));
    });

    it('stays open when it is opened again while the finger that dragged it is still down', async () => {
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      clock();
      // Closed with Escape, or another way (the page, a tap next to it).
      for (const close of [() => key(bell, 'Escape'), () => bell.close()]) {
        toggle(bell).click();
        Object.defineProperty(panel(bell), 'offsetHeight', { configurable: true, value: 400 });
        const row = rows(bell)[0]!;
        pointer('pointerdown', 100, 100, row);
        pointer('pointermove', 100, 110);
        pointer('pointermove', 100, 290);
        expect(panel(bell).style.translate).toBe('0px 180px');
        close();
        expect(bell.open).toBe(false);
        toggle(bell).click();
        expect(panel(bell).style.translate).toBe('');
        expect(scrim(bell).style.opacity).toBe('');
        pointer('pointermove', 100, 300);
        expect(panel(bell).style.translate).toBe('');
        vi.advanceTimersByTime(200);
        pointer('pointerup', 100, 300);
        window.dispatchEvent(new MouseEvent('click'));
        vi.advanceTimersByTime(500);
        expect(bell.open).toBe(true);
        bell.close();
      }
    });

    it('keeps the list where it was scrolled to when it is fetched again, and starts at its top when opened', async () => {
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      toggle(bell).click();
      const body = shadow(bell).querySelector<HTMLElement>('.body')!;
      const row = () => rows(bell)[1]!.querySelector<HTMLElement>('.open')!;
      const before = row();
      before.focus();
      // Focused with a tap, not with the keyboard, and scrolled on since.
      vi.spyOn(before, 'matches').mockReturnValue(false);
      body.scrollTop = 120;
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      await bell.refresh();
      // New rows in the same list: it keeps its position, also from the focus that comes back to its row.
      expect(row()).not.toBe(before);
      expect(shadow(bell).querySelector('.body')).toBe(body);
      expect(body.scrollTop).toBe(120);
      expect(focused(bell)).toBe(row());
      expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
      // Focused with the keyboard (`:focus-visible`), the row comes back into view.
      await bell.refresh();
      expect(focused(bell)).toBe(row());
      expect(focus).toHaveBeenLastCalledWith({ preventScroll: false });
      focus.mockRestore();

      bell.close();
      bell.show();
      expect(body.scrollTop).toBe(0);
    });

    it('keeps the focus in the sheet on a press of the scrim', async () => {
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      toggle(bell).click();
      const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      scrim(bell).dispatchEvent(press);
      expect(press.defaultPrevented).toBe(true);
    });

    it('follows the finger down and closes past 30 %, springs back otherwise, and lets the list scroll first', async () => {
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      clock();
      toggle(bell).click();
      Object.defineProperty(panel(bell), 'offsetHeight', { configurable: true, value: 400 });
      const row = rows(bell)[0]!;
      const drag = (to: number) => {
        pointer('pointerdown', 100, 100, row);
        pointer('pointermove', 100, 110);
        pointer('pointermove', 100, to);
      };

      drag(160);
      expect(panel(bell).style.translate).toBe('0px 50px');
      expect(scrim(bell).style.opacity).toBe(String(1 - 50 / 400));
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 160);
      window.dispatchEvent(new MouseEvent('click'));
      // Springing back (jsdom writes `0 0` as `0px`).
      expect(panel(bell).style.translate).toBe('0px');
      vi.advanceTimersByTime(500);
      expect(panel(bell).style.translate).toBe('');
      expect(bell.open).toBe(true);

      // A list scrolled down scrolls first (the browser's own scrolling): the sheet stays.
      const body = shadow(bell).querySelector<HTMLElement>('.body')!;
      Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 900 });
      Object.defineProperty(body, 'clientHeight', { configurable: true, value: 300 });
      body.style.overflowY = 'auto';
      body.scrollTop = 120;
      drag(160);
      expect(panel(bell).style.translate).toBe('');
      pointer('pointerup', 100, 160);
      // At its top the list takes the sheet along.
      body.scrollTop = 0;

      drag(260);
      expect(panel(bell).style.translate).toBe('0px 150px');
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 260);
      window.dispatchEvent(new MouseEvent('click'));
      vi.advanceTimersByTime(300);
      expect(bell.open).toBe(false);
      expect(focused(bell)).toBe(toggle(bell));
    });

    it('follows the finger from the link below the list as well, which opens nothing then', async () => {
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      clock();
      toggle(bell).click();
      Object.defineProperty(panel(bell), 'offsetHeight', { configurable: true, value: 400 });
      pointer('pointerdown', 100, 500, all(bell));
      pointer('pointermove', 100, 510);
      pointer('pointermove', 100, 560);
      expect(panel(bell).style.translate).toBe('0px 50px');
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 560);
      // The click that ends the drag.
      expect(follows(bell)).toBe(false);
      vi.advanceTimersByTime(500);
      expect(panel(bell).style.translate).toBe('');
      expect(bell.open).toBe(true);
    });

    it('glides down from the link where the page with all of them is open', async () => {
      history.replaceState(null, '', ALL_PATH);
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      clock();
      toggle(bell).click();
      all(bell).click();
      expect(panel(bell).style.translate).toBe('0px 48px');
      expect(bell.open).toBe(true);
      vi.advanceTimersByTime(380);
      expect(bell.open).toBe(false);
      expect(focused(bell)).toBe(toggle(bell));
      vi.advanceTimersByTime(20);
    });

    it('keeps the keyboard: Tab goes round through the head, the rows and the link below', async () => {
      mockHub([{ status: 200, body: { ...LIST, notifications: LIST.notifications.slice(0, 2) } }]);
      const bell = await mount();
      toggle(bell).click();
      expect(panel(bell)).toHaveAttribute('aria-modal', 'true');
      const stops = ['mark-all', 'settings', 'open:N3', 'remove:N3', 'open:N2', 'remove:N2', 'all', 'mark-all'];
      for (const stop of stops) {
        key(bell, 'Tab');
        expect(focused(bell)?.dataset.key).toBe(stop);
      }
      expect(bell.open).toBe(true);
    });

    it('closes with the sign-in and the settings, where the page opens them without being loaded', async () => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('reduce'),
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      mockHub([{ status: 200, body: LIST }, { status: 401 }]);
      const bell = await mount();
      const opener = document.createElement('button');
      document.body.append(opener);
      // jsdom cannot navigate.
      bell.addEventListener('click', (event) => event.preventDefault());
      const follow = (link: string, init: MouseEventInit = {}) =>
        shadow(bell)
          .querySelector(`[data-key="${link}"]`)!
          .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, ...init }));
      for (const link of ['settings', 'sign-in']) {
        bell.show(opener);
        await settle();
        // A tab of its own is the browser's.
        follow(link, { ctrlKey: true });
        expect(bell.open, link).toBe(true);
        follow(link);
        expect(bell.open, link).toBe(false);
        expect(document.activeElement).toBe(opener);
        await bell.refresh();
      }
    });

    it('closes at once with reduced motion', async () => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('reduce'),
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      mockHub([{ status: 200, body: LIST }]);
      const bell = await mount();
      toggle(bell).click();
      expect(shadow(bell).querySelector('.root')).toHaveClass('still');
      key(bell, 'Escape');
      expect(bell.open).toBe(false);
      expect(panel(bell).style.translate).toBe('');
      expect(focused(bell)).toBe(toggle(bell));
    });

    it('has no axe violations as a sheet', async () => {
      mockHub([{ status: 200, body: LIST }]);
      const main = document.createElement('main');
      document.body.append(main);
      const bell = document.createElement(TAG);
      main.append(bell);
      await settle();
      toggle(bell).click();
      expect(await violations(main)).toEqual([]);
    });
  });

  it('uses only message keys that exist in both languages', () => {
    const keys = Object.keys(en).filter((k) => k.startsWith('bell_'));
    // And the names of the hub's entries, which are the switcher's.
    expect(keys.length + 2).toBe(Object.keys(BELL_MESSAGES.en).length);
    expect(Object.keys(de).filter((k) => k.startsWith('bell_'))).toEqual(keys);
  });
});
