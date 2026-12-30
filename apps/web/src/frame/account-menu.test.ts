import { render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { PALETTE } from '@roedy/tokens';
import { AccountMenu, connectSettings, DEFAULT_PREFS, ERROR_TOAST_MS, Toast, type HubPrefs } from '@roedy/ui';
import { violations } from '@roedy/ui/testing';
import { trimSharedPrefs } from '#lib/shared-prefs.ts';
import { TAB_CHANNEL as HUB_CHANNEL } from '#lib/state/session.svelte.ts';
import { AccountState, LOGOUT_URL, parseAccount, SETTINGS_URL, TAB_CHANNEL } from './account.ts';
import { BACKOFF_MS } from './live.ts';
import { RoedyAccountMenu, TAG, TOAST_MS } from './account-menu.ts';
import { ACCOUNT_CSS } from './account-styles.ts';
import { SESSION_URL, STALE_MS } from './base.ts';
import { RoedyAccountMenu as FromFrame } from './frame.ts';
import { ACCOUNT_MESSAGES } from './messages.ts';
import { PREFS_KEY, timeFormat } from './time.ts';

const PHOTO = '/api/v1/users/01J/avatar?v=2';
const t = ACCOUNT_MESSAGES.en;
const de = ACCOUNT_MESSAGES.de;
/** The option for German: named in its own language, also in the English menu. */
const GERMAN = `DE ${t.german}`;

interface Settings {
  mode: string | null;
  lang: string;
  time_format: string;
}
interface Answer {
  status: number;
  body?: unknown;
}

/** The hub's answer to a request in the name of an account other than the one that is signed in. */
const MISMATCH: Answer = { status: 409, body: { error: 'account_mismatch' } };

/** A hub with one account: its settings with their version, as the server keeps them, and what it was asked. */
function mockHub(user: Record<string, unknown> = {}, settings: Partial<Settings> = {}) {
  const calls: { method: string; url: string; account: string | undefined; body: unknown; init: RequestInit }[] = [];
  const hub = {
    calls,
    user: {
      id: '01J',
      name: 'Alex Example',
      email: 'alex@example.com',
      role: 'admin',
      avatar: { color: 'sage', photo: null },
      ...user,
    } as Record<string, unknown> | null,
    version: 7,
    settings: { mode: 'light', lang: 'en', time_format: '24h', ...settings },
    /** Answers in the hub's place for the next requests of a kind (`PUT /api/v1/settings`), one after the other. */
    next: {} as Record<string, (Answer | Promise<Answer> | Error)[]>,
    prefs: () =>
      ({
        ...DEFAULT_PREFS,
        theme: hub.settings.mode ?? 'system',
        language: hub.settings.lang,
        time_format: hub.settings.time_format,
      }) as HubPrefs,
    /** Another tab or device. */
    change(patch: Partial<Settings>) {
      Object.assign(hub.settings, patch);
      hub.version++;
    },
    /** Someone else signs in, in a tab that does not tell this one; the settings are theirs from then on. */
    signIn(id: string, name: string, own: Partial<Settings> = {}) {
      hub.user = { ...hub.user, id, name };
      hub.settings = { mode: 'light', lang: 'en', time_format: '24h', ...own };
    },
    asked: (what?: string) => calls.map(({ method, url }) => `${method} ${url}`).filter((c) => !what || c === what),
  };
  const answer = (method: string, url: string, account: string | undefined, body: unknown): Answer => {
    if (!hub.user) return { status: 401, body: { error: 'unauthorized' } };
    if (account !== undefined && account !== hub.user.id && url !== SESSION_URL) return MISMATCH;
    if (`${method} ${url}` === `GET ${SESSION_URL}`) {
      const admin = hub.user.role === 'admin' ? '/hub/admin' : null;
      const links = { start: '/hub/start', account: '/hub/account', admin, version: '1.0.0' };
      return { status: 200, body: { user: hub.user, prefs: hub.prefs(), session: { id: 's' }, hub: links } };
    }
    if (`${method} ${url}` === `POST ${LOGOUT_URL}`) {
      hub.user = null;
      return { status: 204 };
    }
    if (url !== SETTINGS_URL) throw new TypeError('unexpected request');
    const stored = () => ({ version: hub.version, settings: { ...hub.settings } });
    if (method === 'PUT') {
      const sent = body as { version: number; settings: Partial<Settings> };
      if (sent.version !== hub.version) return { status: 409, body: { error: 'version_conflict', ...stored() } };
      hub.change(sent.settings);
    }
    return { status: 200, body: { id: hub.user.id, ...stored() } };
  };
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const account = (init.headers as Record<string, string>)['X-Roedy-Account'];
    calls.push({ method, url, account, body, init });
    const own = await hub.next[`${method} ${url}`]?.shift();
    if (own instanceof Error) throw own;
    const reply = own ?? answer(method, url, account, body);
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal('fetch', fetch);
  return hub;
}

/** A `BroadcastChannel` between the elements of a test, each of them a tab. */
class Channel extends EventTarget {
  static open = new Set<Channel>();
  static posted: [name: string, data: unknown][] = [];
  readonly name: string;
  constructor(name: string) {
    super();
    this.name = name;
    Channel.open.add(this);
  }
  postMessage(data: unknown) {
    Channel.posted.push([this.name, data]);
    for (const other of Channel.open) {
      if (other === this || other.name !== this.name) continue;
      setTimeout(() => other.dispatchEvent(new MessageEvent('message', { data })));
    }
  }
  close() {
    Channel.open.delete(this);
  }
}

/** Lets the pending requests, their answers and the messages between tabs finish. */
async function settle() {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

async function mount(attributes: Record<string, string> = {}, parent: Element = document.body) {
  const element = document.createElement(TAG);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  parent.append(element);
  await settle();
  return element;
}

/** The system's scheme, and no motion. Returns how it turns. */
function system(dark = false) {
  const scheme = Object.assign(new EventTarget(), { matches: dark });
  const still = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal('matchMedia', (query: string) => (query.includes('dark') ? scheme : still));
  return (now: boolean) => {
    scheme.matches = now;
    scheme.dispatchEvent(new Event('change'));
  };
}

const shadow = (element: RoedyAccountMenu) => element.shadowRoot!;
const one = <T extends HTMLElement>(element: RoedyAccountMenu, selector: string) =>
  shadow(element).querySelector<T>(selector)!;
const avatar = (element: RoedyAccountMenu) => one<HTMLButtonElement>(element, '[part="button"]');
const menu = (element: RoedyAccountMenu) => one(element, '[part="menu"]');
const radio = (element: RoedyAccountMenu, name: string) =>
  one<HTMLButtonElement>(element, `[role="radio"][aria-label="${name}"]`);
/** What is marked in the two groups. */
const marked = (element: RoedyAccountMenu) =>
  [...shadow(element).querySelectorAll('[role="radio"][aria-checked="true"]')].map((option) =>
    option.getAttribute('aria-label'),
  );
/** A link or a button of the menu by its text. */
const control = (element: RoedyAccountMenu, name: string) =>
  [...shadow(element).querySelectorAll<HTMLElement>('.pop a:not([hidden]), .pop button')].find(
    (el) => el.textContent.trim() === name,
  );
const toast = (element: RoedyAccountMenu) => one(element, '[part="toast"]');
/** The message that something did not work, while it shows. */
const said = (element: RoedyAccountMenu) => (toast(element).hidden ? '' : toast(element).textContent);
const focused = (element: RoedyAccountMenu) => shadow(element).activeElement as HTMLElement | null;
const key = (element: RoedyAccountMenu, name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true, ...init });
  focused(element)!.dispatchEvent(event);
  return event;
};
/** The shared settings of a `change` event. */
const told = (event: Event | undefined) => (event as CustomEvent<{ prefs: HubPrefs }>).detail.prefs;
const copy = () => JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<HubPrefs> | null;

/** Where the page went, and that it was loaded anew, which jsdom cannot. */
const left = vi.fn<(to: string) => void>();
const reloaded = vi.fn();

beforeEach(() => {
  history.replaceState(null, '', '/mail/inbox?q=1#top');
  vi.stubGlobal('BroadcastChannel', Channel);
  vi.stubGlobal('location', { ...window.location, replace: left, reload: reloaded });
  system();
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('lang');
  Channel.open.clear();
  Channel.posted = [];
  left.mockReset();
  reloaded.mockReset();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('<roedy-account-menu>', () => {
  it('is defined by the frame: the avatar, and behind it the account and what it can do', async () => {
    expect(FromFrame).toBe(RoedyAccountMenu);
    mockHub();
    const element = await mount();
    expect(avatar(element)).toHaveAttribute('aria-expanded', 'false');
    expect(avatar(element)).not.toHaveAttribute('aria-haspopup');
    expect(avatar(element)).toHaveAttribute('title', 'Alex Example');
    // The initials are decoration, the name is for screen readers.
    expect(avatar(element).querySelector('.face')).toHaveAttribute('aria-hidden', 'true');
    expect([...avatar(element).children].map((part) => part.textContent)).toEqual(['AE', 'Alex Example', '']);

    avatar(element).click();
    expect(element.open).toBe(true);
    expect(avatar(element)).toHaveAttribute('aria-expanded', 'true');
    // Not a menu in the ARIA sense: it holds radio groups.
    expect(menu(element)).toHaveAttribute('role', 'group');
    expect(menu(element)).toHaveAttribute('aria-label', 'Alex Example');
    expect(one(element, '.name')).toHaveTextContent('Alex Example');
    expect(one(element, '.email')).toHaveTextContent('alex@example.com');
    expect(control(element, 'Manage account')).toHaveAttribute('href', '/hub/account');
    expect(control(element, 'Administration')).toHaveAttribute('href', '/hub/admin');
    expect([...shadow(element).querySelectorAll('.row .label')].map((label) => label.textContent)).toEqual([
      'Administration',
      'Appearance',
      'Language',
      'Sign out',
    ]);
    const names = (el: Element) => el.getAttribute('aria-label');
    expect(
      [...shadow(element).querySelectorAll('[role="radiogroup"]')].map((g) => [names(g), [...g.children].map(names)]),
    ).toEqual([
      ['Appearance', ['Light', 'Dark']],
      ['Language', [GERMAN, 'EN English']],
    ]);
    expect(marked(element)).toEqual(['Light', 'EN English']);
    // Each language in its own words.
    expect(radio(element, GERMAN).lang).toBe('de');
    expect(said(element)).toBe('');
  });

  it('says the same words as the hub’s own menu, in both languages', async () => {
    mockHub();
    for (const lang of ['en', 'de'] as const) {
      connectSettings({ lang: () => lang });
      const option = { label: 'x', on: false, onClick: () => {} };
      const own = render(AccountMenu, {
        isMobile: false,
        initials: 'AE',
        userName: 'Alex Example',
        userEmail: 'alex@example.com',
        modeSeg: [{ ...option, icon: 'ti-sun' }],
        langSeg: [{ ...option, id: 'de', code: 'DE', name: t.german }],
        accountHref: '/hub/account',
        openAccountSettings: () => {},
        adminHref: '/hub/admin',
        openAdmin: () => {},
        logout: () => {},
      });
      const words = [...own.container.querySelectorAll('.manage, .label, .logout')].map((el) => el.textContent.trim());
      expect(words).toHaveLength(5);
      const element = await mount({ lang });
      expect([...shadow(element).querySelectorAll('.manage, .label')].map((el) => el.textContent)).toEqual(words);
      expect(menu(element).lang).toBe(lang);
      own.unmount();
      element.remove();
    }
    connectSettings({});
  });

  it('shows a long name and address whole, and lets an address go on in the next line as the hub’s menu does', async () => {
    const email = 'maximiliane.von-der_aue@mail.example.com';
    const breaks = (el: Element) => el.innerHTML.replaceAll('<!---->', '').replaceAll('<wbr aria-hidden="true">', '|');
    for (const name of ['Maximiliane Sophie von der Aue', '']) {
      mockHub({ name, email });
      const element = await mount();
      const own = render(AccountMenu, {
        ...{ isMobile: false, initials: 'MA', userName: name || email, userEmail: email, modeSeg: [], langSeg: [] },
        ...{ accountHref: '/hub/account', openAccountSettings: () => {}, logout: () => {} },
      });
      for (const part of ['.name', '.email']) {
        const text = one(element, part);
        expect(breaks(text)).toBe(breaks(own.container.querySelector(part)!));
        expect(text.textContent).toBe(part === '.name' && name ? name : email);
      }
      expect(breaks(one(element, '.email'))).toBe('maximiliane.|von-|der_|aue@|mail.|example.|com');
      own.unmount();
      element.remove();
    }
  });

  it('leaves out the administration for users, and shows the address without a name', async () => {
    mockHub({ role: 'user', name: '' });
    const element = await mount();
    element.show();
    expect(control(element, 'Administration')).toBeUndefined();
    expect(one(element, '.name')).toHaveTextContent('alex@example.com');
    expect(menu(element)).toHaveAttribute('aria-label', 'alex@example.com');
    expect(one(element, '.me .face')).toHaveTextContent('?');
  });

  it('shows the photo, and the initials in the person’s colour without one that loads', async () => {
    const hub = mockHub({ avatar: { color: 'lavender', photo: PHOTO } });
    const element = await mount();
    const photos = () => [...shadow(element).querySelectorAll('img')];
    expect(photos().map((img) => [img.getAttribute('src'), img.alt])).toEqual([
      [PHOTO, ''],
      [PHOTO, ''],
    ]);
    const [first] = photos();
    await element.refresh();
    expect(photos()[0]).toBe(first);
    const { style } = one(element, '.root');
    expect(style.getPropertyValue('--_av')).toBe('var(--_lavender)');
    expect(style.getPropertyValue('--_av-ink')).toBe('var(--_lavender-ink)');
    expect(style.getPropertyValue('--_av-soft')).toBe('color-mix(in oklab, var(--_lavender) 26%, var(--_surface))');
    expect(style.getPropertyValue('--_av-softfg')).toBe('color-mix(in oklab, var(--_lavender) 52%, #2b1405)');

    first!.dispatchEvent(new Event('error'));
    expect(photos()).toEqual([]);
    expect(one(element, '.me .face')).toHaveTextContent('AE');
    // The next photo is another one.
    hub.user!.avatar = { color: null, photo: '/api/v1/users/01J/avatar?v=3' };
    await element.refresh();
    expect(photos()).toHaveLength(2);
    expect(style.getPropertyValue('--_av')).toBe('var(--_apricot)');
    element.setAttribute('theme', 'dark');
    expect(style.getPropertyValue('--_av-soft')).toBe('color-mix(in oklab, var(--_apricot) 22%, var(--_surface))');
    expect(style.getPropertyValue('--_av-softfg')).toBe('color-mix(in oklab, var(--_apricot) 80%, white)');
  });

  it('takes of the session only what it knows, and no address outside of the hub', () => {
    const user = { id: '01J', name: 'Alex Example', email: 'alex@example.com' };
    const body = { user, prefs: { theme: 'sepia', language: 'fr' }, hub: { account: '//evil.example' } };
    expect(parseAccount(body)).toEqual({
      ...user,
      initials: 'AE',
      photo: null,
      color: 'apricot',
      theme: 'system',
      language: 'system',
      links: { account: '/hub/account', admin: null },
    });
    const odd = { color: 'constructor', photo: 'https://evil.example/x.png' };
    expect(parseAccount({ user: { ...user, avatar: odd } })).toMatchObject({ color: 'apricot', photo: null });
    for (const other of [null, undefined, 'x', [], {}, { user: null }, { user: { name: 'No id' } }])
      expect(parseAccount(other)).toBeNull();
  });

  describe('with the keyboard', () => {
    it('stays on the avatar, with the menu as what follows, and closes when the focus goes on', async () => {
      mockHub();
      const element = await mount();
      const beside = document.createElement('button');
      document.body.append(beside);
      avatar(element).focus();
      avatar(element).click();
      expect(focused(element)).toBe(avatar(element));
      control(element, 'Manage account')!.focus();
      avatar(element).focus();
      expect(element.open).toBe(true);
      beside.focus();
      expect(element.open).toBe(false);

      avatar(element).click();
      control(element, 'Sign out')!.focus();
      beside.focus();
      expect(element.open).toBe(false);
    });

    it('closes with Escape, which gives the focus back to the avatar or to what opened it', async () => {
      mockHub();
      const element = await mount();
      const toggled = vi.fn();
      element.addEventListener('toggle', toggled);
      avatar(element).click();
      radio(element, 'Dark').focus();
      expect(key(element, 'Escape').defaultPrevented).toBe(true);
      expect(element.open).toBe(false);
      expect(focused(element)).toBe(avatar(element));
      expect(toggled).toHaveBeenCalledTimes(2);

      const opener = document.createElement('button');
      document.body.append(opener);
      element.show(opener);
      expect(focused(element)).toBe(menu(element));
      key(element, 'Escape');
      expect(document.activeElement).toBe(opener);
    });

    it('chooses the colour scheme with the arrow keys, but only moves between the languages', async () => {
      const hub = mockHub();
      const element = await mount();
      element.show();
      const light = radio(element, 'Light');
      const dark = radio(element, 'Dark');
      const german = radio(element, GERMAN);
      const english = radio(element, 'EN English');
      // One tab stop per group, on what applies.
      expect([light, dark, german, english].map((option) => option.tabIndex)).toEqual([0, -1, -1, 0]);
      light.focus();
      expect(key(element, 'ArrowRight').defaultPrevented).toBe(true);
      expect(focused(element)).toBe(dark);
      expect(marked(element)).toEqual(['Dark', 'EN English']);
      expect([light, dark].map((option) => option.tabIndex)).toEqual([-1, 0]);
      await settle();
      expect(hub.settings.mode).toBe('dark');
      key(element, 'ArrowDown');
      await settle();
      expect(hub.settings.mode).toBe('light');

      const requests = hub.calls.length;
      english.focus();
      for (const [name, to] of [
        ['ArrowLeft', german],
        ['ArrowUp', english],
        ['Home', german],
        ['End', english],
        ['ArrowRight', german],
      ] as const) {
        key(element, name);
        expect(focused(element)).toBe(to);
      }
      // Other keys and shortcuts are the page's and the browser's.
      expect(key(element, 'x').defaultPrevented).toBe(false);
      expect(key(element, 'ArrowLeft', { altKey: true }).defaultPrevented).toBe(false);
      expect(focused(element)).toBe(german);
      expect(marked(element)).toEqual(['Light', 'EN English']);
      await settle();
      expect(hub.calls).toHaveLength(requests);
    });
  });

  describe('a choice', () => {
    it('shows at once, is stored for the account, and everyone is told', async () => {
      const hub = mockHub({}, { time_format: '12h' });
      const element = await mount();
      element.show();
      const changed = vi.fn<(event: Event) => void>();
      document.addEventListener('change', changed, { once: true });
      radio(element, 'Dark').click();
      expect(marked(element)).toEqual(['Dark', 'EN English']);
      expect(changed).not.toHaveBeenCalled();
      await settle();
      // Whoever is signed in may ask who that is; the rest is for this account alone.
      expect(hub.calls.map(({ method, url, account, body }) => [method, url, account, body])).toEqual([
        ['GET', SESSION_URL, undefined, undefined],
        ['GET', SETTINGS_URL, '01J', undefined],
        ['PUT', SETTINGS_URL, '01J', { version: 7, settings: { mode: 'dark' } }],
        ['GET', SESSION_URL, undefined, undefined],
      ]);
      // Outlives a navigation, and carries what the hub asks of a change.
      const { init } = hub.calls[2]!;
      expect(init).toMatchObject({ keepalive: true, credentials: 'same-origin', cache: 'no-store' });
      expect(init.headers).toMatchObject({ 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' });
      // The page, the copy for the apps in other tabs, the frame in this one, and the hub's tabs.
      expect(changed).toHaveBeenCalledOnce();
      expect(told(changed.mock.calls[0]?.[0])).toEqual(hub.prefs());
      expect(copy()).toEqual(hub.prefs());
      expect(timeFormat()).toBe('12h');
      expect(TAB_CHANNEL).toBe(HUB_CHANNEL);
      expect(Channel.posted).toEqual([[HUB_CHANNEL, '01J']]);
      expect(said(element)).toBe('');

      // The version of the settings is known by now.
      radio(element, GERMAN).click();
      await settle();
      expect(hub.asked().slice(4)).toEqual([`PUT ${SETTINGS_URL}`, `GET ${SESSION_URL}`]);
      expect(hub.settings).toMatchObject({ mode: 'dark', lang: 'de' });
    });

    it('keeps the focus where it is when the page speaks another language after it', async () => {
      mockHub();
      const element = await mount({ lang: 'en' });
      element.addEventListener('change', (event) => {
        element.lang = told(event).language;
      });
      element.show();
      const german = radio(element, GERMAN);
      german.focus();
      german.click();
      await settle();
      expect(control(element, de.signOut)).toBeDefined();
      expect(radio(element, de.dark)).toHaveAttribute('title', de.dark);
      expect(focused(element)).toBe(german);
      expect(element.open).toBe(true);
    });

    it('goes on top of what another tab or device has changed meanwhile', async () => {
      const hub = mockHub();
      const element = await mount();
      radio(element, 'Dark').click();
      await settle();
      hub.change({ lang: 'de' });
      radio(element, 'Light').click();
      await settle();
      expect(hub.calls.slice(4).map(({ method, body }) => [method, body])).toEqual([
        ['PUT', { version: 8, settings: { mode: 'light' } }],
        ['PUT', { version: 9, settings: { mode: 'light' } }],
        ['GET', undefined],
      ]);
      expect(hub.settings).toMatchObject({ mode: 'light', lang: 'de' });
      expect(marked(element)).toEqual(['Light', GERMAN]);
      expect(said(element)).toBe('');
    });

    it('goes back and says so when the hub does not take it, or is out of reach', async () => {
      const hub = mockHub();
      const element = await mount();
      element.show();
      const changed = vi.fn();
      element.addEventListener('change', changed);
      const put = `PUT ${SETTINGS_URL}`;
      const conflict = { status: 409, body: { error: 'version_conflict', version: 7, settings: {} } };
      for (const [name, answers] of [
        ['refused', [{ status: 422, body: { error: 'invalid' } }]],
        ['broken', [{ status: 502 }]],
        ['out of reach', [new TypeError('Failed to fetch')]],
        ['overtaken again and again', [conflict, conflict, conflict]],
      ] as const) {
        hub.next[put] = [...answers];
        radio(element, 'Dark').click();
        expect(marked(element), name).toEqual(['Dark', 'EN English']);
        expect(said(element), name).toBe('');
        await settle();
        expect(marked(element), name).toEqual(['Light', 'EN English']);
        expect(said(element), name).toBe(t.notSaved);
      }
      expect(hub.asked(put)).toHaveLength(6);
      expect(hub.settings.mode).toBe('light');
      expect(changed).not.toHaveBeenCalled();
      expect(copy()).toBeNull();
      expect(Channel.posted).toEqual([]);

      // Said until the next try at most.
      radio(element, 'Dark').click();
      expect(said(element)).toBe('');
      await settle();
      expect(changed).toHaveBeenCalledOnce();
      expect(said(element)).toBe('');
    });

    it('waits for the one before it, and both are told at once', async () => {
      const hub = mockHub();
      const element = await mount();
      const changed = vi.fn<(event: Event) => void>();
      element.addEventListener('change', changed);
      const slow = Promise.withResolvers<Answer>();
      hub.next[`PUT ${SETTINGS_URL}`] = [slow.promise];
      radio(element, 'Dark').click();
      await settle();
      radio(element, GERMAN).click();
      radio(element, 'Light').click();
      await settle();
      expect(marked(element)).toEqual(['Light', GERMAN]);
      expect(hub.asked(`PUT ${SETTINGS_URL}`)).toHaveLength(1);
      hub.change({ mode: 'dark' });
      slow.resolve({ status: 200, body: { version: hub.version, settings: hub.settings } });
      await settle();
      expect(hub.calls.at(-2)?.body).toEqual({ version: 8, settings: { lang: 'de', mode: 'light' } });
      expect(changed).toHaveBeenCalledOnce();
      expect(told(changed.mock.calls[0]?.[0])).toMatchObject({ theme: 'light', language: 'de' });
      expect(Channel.posted).toHaveLength(1);
    });

    it('counts as lost only when no later choice of the same setting is stored', async () => {
      const hub = mockHub();
      const element = await mount();
      const put = `PUT ${SETTINGS_URL}`;
      hub.next[put] = [{ status: 500 }];
      for (const name of ['Dark', 'Light', 'Dark']) radio(element, name).click();
      await settle();
      expect(hub.asked(put)).toHaveLength(2);
      expect(hub.settings.mode).toBe('dark');
      expect(said(element)).toBe('');
      // Another setting does not make up for it.
      hub.next[put] = [{ status: 500 }];
      for (const name of ['Light', GERMAN]) radio(element, name).click();
      await settle();
      expect(hub.settings).toMatchObject({ mode: 'dark', lang: 'de' });
      expect(marked(element)).toEqual(['Dark', GERMAN]);
      expect(said(element)).toBe(t.notSaved);
    });

    it.each([
      ['whose version is not known yet', 'GET', { status: 200, body: { version: 7, settings: {} } }],
      ['that met a conflict', 'PUT', { status: 409, body: { error: 'version_conflict', version: 7, settings: {} } }],
      ['that was stored, with another behind it', 'PUT', { status: 200, body: { version: 8, settings: {} } }],
    ])('%s goes no further when someone else signs in', async (_, method, answer) => {
      const hub = mockHub();
      const element = await mount();
      const late = Promise.withResolvers<Answer>();
      hub.next[`${method} ${SETTINGS_URL}`] = [late.promise];
      radio(element, 'Dark').click();
      await settle();
      radio(element, GERMAN).click();
      hub.user = { ...hub.user, id: '02K', name: 'Robin Example' };
      new Channel(HUB_CHANNEL).postMessage('02K');
      await settle();
      expect(element.shadowRoot!.querySelector('.name')).toHaveTextContent('Robin Example');
      expect(marked(element)).toEqual(['Light', 'EN English']);
      const sent = hub.asked(`PUT ${SETTINGS_URL}`);
      late.resolve(answer);
      await settle();
      expect(hub.asked(`PUT ${SETTINGS_URL}`)).toEqual(sent);
      expect(hub.settings).toMatchObject({ mode: 'light', lang: 'en' });
      expect(marked(element)).toEqual(['Light', 'EN English']);
      // Nor is it for them to hear that it is lost.
      expect(said(element)).toBe('');
    });

    it('that is lost is for nobody else to hear of', async () => {
      const hub = mockHub();
      const element = await mount();
      const late = [Promise.withResolvers<Answer>(), Promise.withResolvers<Answer>()] as const;
      /** One choice is refused, and the next is on its way, when someone else signs in. */
      const signIn = async (id: string, { promise }: (typeof late)[number]) => {
        hub.next[`PUT ${SETTINGS_URL}`] = [{ status: 500 }, promise, { status: 500 }];
        for (const name of ['Dark', GERMAN]) radio(element, name).click();
        await settle();
        hub.user = { ...hub.user, id };
        new Channel(HUB_CHANNEL).postMessage(id);
        await settle();
        expect(marked(element)).toEqual(['Light', 'EN English']);
      };
      const stored = { status: 200, body: { version: 8, settings: {} } };
      await signIn('02K', late[0]);
      late[0].resolve(stored);
      await settle();
      expect(said(element)).toBe('');
      // Unless it is their own, which waited behind it.
      await signIn('03L', late[1]);
      radio(element, 'Dark').click();
      late[1].resolve(stored);
      await settle();
      expect(said(element)).toBe(t.notSaved);
      // What comes after that starts afresh.
      radio(element, GERMAN).click();
      await settle();
      expect(said(element)).toBe('');
    });

    describe('for someone who is no longer signed in, as no other tab has told', () => {
      const put = `PUT ${SETTINGS_URL}`;
      const read = `GET ${SESSION_URL}`;
      const version = `GET ${SETTINGS_URL}`;
      const robins = { mode: 'dark', lang: 'de' };

      it.each<[string, (hub: ReturnType<typeof mockHub>, choose: () => void, signIn: () => void) => unknown, string[]]>(
        [
          [
            'whose version is not known yet',
            (_hub, choose, signIn) => {
              signIn();
              choose();
            },
            [version],
          ],
          [
            'whose version is known',
            async (hub, choose, signIn) => {
              choose();
              await settle();
              hub.calls.length = 0;
              signIn();
              choose();
            },
            [put],
          ],
          [
            'that meets a conflict first',
            async (hub, choose, signIn) => {
              const late = Promise.withResolvers<Answer>();
              hub.next[put] = [late.promise];
              choose();
              await settle();
              signIn();
              late.resolve({ status: 409, body: { error: 'version_conflict', version: 6, settings: {} } });
            },
            [version, put, put],
          ],
        ],
      )('is refused, and the menu finds out by itself who is: one %s', async (_, chosen, sent) => {
        const hub = mockHub();
        const element = await mount();
        element.show();
        const changed = vi.fn();
        const choose = () => radio(element, 'Dark').click();
        hub.calls.length = 0;
        let theirs = '';
        const signIn = () => {
          element.addEventListener('change', changed);
          hub.signIn('02K', 'Robin Example', robins);
          theirs = JSON.stringify([hub.version, hub.settings]);
        };
        await chosen(hub, choose, signIn);
        await settle();
        // Asked once who is, and then there is quiet.
        expect(hub.asked()).toEqual([...sent, read]);
        expect(hub.calls.slice(0, -1).map(({ account }) => account)).toEqual(sent.map(() => '01J'));
        expect(JSON.stringify([hub.version, hub.settings])).toBe(theirs);
        // Robin's menu, and nobody hears of what someone else has lost.
        expect(one(element, '.name')).toHaveTextContent('Robin Example');
        expect(marked(element)).toEqual(['Dark', GERMAN]);
        expect(said(element)).toBe('');
        expect(changed).not.toHaveBeenCalled();
        expect(element.open).toBe(true);

        radio(element, 'Light').click();
        await settle();
        expect(hub.calls.findLast(({ method }) => method === 'PUT')?.account).toBe('02K');
        expect(hub.settings).toMatchObject({ mode: 'light', lang: 'de' });
      });

      it('is refused also behind one that the hub has stored, which is told of', async () => {
        const hub = mockHub();
        const element = await mount();
        const changed = vi.fn<(event: Event) => void>();
        element.addEventListener('change', changed);
        const late = Promise.withResolvers<Answer>();
        hub.next[put] = [late.promise];
        radio(element, 'Dark').click();
        await settle();
        radio(element, GERMAN).click();
        hub.signIn('02K', 'Robin Example');
        late.resolve({ status: 200, body: { id: '01J', version: 8, settings: {} } });
        await settle();
        expect(hub.asked(put)).toHaveLength(2);
        expect([hub.version, hub.settings]).toMatchObject([7, { mode: 'light', lang: 'en' }]);
        expect(marked(element)).toEqual(['Light', 'EN English']);
        expect(said(element)).toBe('');
        // The settings that apply now, in this page and for the others.
        expect(told(changed.mock.lastCall?.[0])).toEqual(hub.prefs());
        expect(copy()).toEqual(hub.prefs());
        expect(Channel.posted).toEqual([[HUB_CHANNEL, '02K']]);
      });

      it('counts as lost while nobody can say who is', async () => {
        const hub = mockHub();
        const element = await mount();
        hub.signIn('02K', 'Robin Example', { lang: 'de' });
        hub.next[read] = [new TypeError('Failed to fetch')];
        radio(element, 'Dark').click();
        await settle();
        expect(hub.asked().slice(1)).toEqual([version, read]);
        expect(hub.settings.mode).toBe('light');
        expect(one(element, '.name')).toHaveTextContent('Alex Example');
        expect(marked(element)).toEqual(['Light', 'EN English']);
        expect(said(element)).toBe(t.notSaved);
        // As after any read that failed.
        dispatchEvent(new Event('online'));
        await settle();
        expect(one(element, '.name')).toHaveTextContent('Robin Example');
        expect(marked(element)).toEqual(['Light', GERMAN]);
      });

      it('does not hold up the sign-out, however long it takes to hear who is, and nothing follows that', async () => {
        const hub = mockHub();
        const element = await mount();
        const [first, second, asking] = Array.from({ length: 3 }, () => Promise.withResolvers<Answer>());
        hub.next[put] = [first!.promise, second!.promise];
        radio(element, 'Dark').click();
        await settle();
        radio(element, GERMAN).click();
        first!.resolve({ status: 200, body: { id: '01J', version: 8, settings: {} } });
        await settle();
        // One is stored, one on its way, and one waits.
        radio(element, 'Light').click();
        hub.next[read] = [asking!.promise];
        const out = element.signOut();
        await settle();
        expect(hub.asked(`POST ${LOGOUT_URL}`)).toEqual([]);
        // The hub refuses it for a moment only: the same person is back.
        second!.resolve(MISMATCH);
        await settle();
        expect(hub.asked().slice(-2)).toEqual([read, `POST ${LOGOUT_URL}`]);
        await expect(out).resolves.toBe(true);
        expect(left.mock.calls).toEqual([['/login']]);

        const { length } = hub.calls;
        asking!.resolve({
          status: 200,
          body: { user: { id: '02K', name: 'Robin Example' }, prefs: hub.prefs(), hub: {} },
        });
        await settle();
        expect(hub.calls).toHaveLength(length);
        expect(Channel.posted).toEqual([[HUB_CHANNEL, null]]);
        expect(said(element)).toBe('');
      });

      it('leaves everything as it is when the sign-out behind it fails', async () => {
        const hub = mockHub();
        const element = await mount();
        const asking = Promise.withResolvers<Answer>();
        hub.next[put] = [MISMATCH];
        hub.next[read] = [asking.promise];
        hub.next[`POST ${LOGOUT_URL}`] = [{ status: 500 }];
        radio(element, 'Dark').click();
        await expect(element.signOut()).resolves.toBe(false);
        expect(said(element)).toBe(t.notSignedOut);
        // Chosen while nobody can say yet for whom: it waits for that, and both stay marked.
        radio(element, GERMAN).click();
        await settle();
        expect(hub.asked(put)).toHaveLength(1);
        expect(marked(element)).toEqual(['Dark', GERMAN]);
        asking.resolve({ status: 200, body: { user: hub.user, prefs: hub.prefs(), hub: {} } });
        await settle();
        expect(hub.settings).toMatchObject({ mode: 'light', lang: 'de' });
        expect(marked(element)).toEqual(['Light', GERMAN]);
        expect(said(element)).toBe(t.notSaved);
      });
    });

    it('that waits is stored when the same person signs in again meanwhile', async () => {
      const hub = mockHub();
      const element = await mount();
      const late = Promise.withResolvers<Answer>();
      hub.next[`PUT ${SETTINGS_URL}`] = [late.promise];
      radio(element, 'Dark').click();
      await settle();
      radio(element, GERMAN).click();
      // Another session of the same account, of which the other tabs hear.
      new Channel(HUB_CHANNEL).postMessage('01J');
      await settle();
      hub.change({ mode: 'dark' });
      late.resolve({ status: 200, body: { id: '01J', version: hub.version, settings: hub.settings } });
      await settle();
      expect(hub.calls.findLast(({ method }) => method === 'PUT')).toMatchObject({
        account: '01J',
        body: { version: 8, settings: { lang: 'de' } },
      });
      expect(hub.settings).toMatchObject({ mode: 'dark', lang: 'de' });
      expect(marked(element)).toEqual(['Dark', GERMAN]);
      expect(said(element)).toBe('');
    });

    it('goes nowhere before it is known whose it is', async () => {
      const hub = mockHub();
      const nothing = () => {};
      await expect(new AccountState(nothing, nothing).choose({ mode: 'dark' })).resolves.toBe(false);
      expect(hub.calls).toEqual([]);
    });

    it('does not fall back to an answer from before it', async () => {
      const hub = mockHub();
      const element = await mount();
      const changed = vi.fn<(event: Event) => void>();
      element.addEventListener('change', changed);
      const before = { status: 200, body: { user: hub.user, prefs: hub.prefs(), hub: {} } };
      const slow = Promise.withResolvers<Answer>();
      hub.next[`GET ${SESSION_URL}`] = [slow.promise];
      void element.refresh();
      radio(element, 'Dark').click();
      await settle();
      slow.resolve(before);
      await settle();
      expect(marked(element)).toEqual(['Dark', 'EN English']);
      expect(changed).toHaveBeenCalledOnce();
      expect(told(changed.mock.calls[0]?.[0])).toMatchObject({ theme: 'dark' });
    });

    it('is told once the settings can be read again, when they could not right after it', async () => {
      const hub = mockHub();
      const element = await mount();
      const changed = vi.fn();
      element.addEventListener('change', changed);
      hub.next[`GET ${SESSION_URL}`] = [new TypeError('Failed to fetch')];
      radio(element, 'Dark').click();
      await settle();
      expect(hub.settings.mode).toBe('dark');
      expect(marked(element)).toEqual(['Dark', 'EN English']);
      expect(said(element)).toBe('');
      expect(changed).not.toHaveBeenCalled();
      dispatchEvent(new Event('online'));
      await settle();
      expect(changed).toHaveBeenCalledOnce();
      expect(copy()).toEqual(hub.prefs());
      // Only once.
      dispatchEvent(new Event('online'));
      await element.refresh();
      expect(changed).toHaveBeenCalledOnce();
    });

    it('is told after a pause when the settings cannot be read right after it, and then there is quiet', async () => {
      const hub = mockHub();
      const element = await mount();
      const changed = vi.fn();
      element.addEventListener('change', changed);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const read = `GET ${SESSION_URL}`;
      hub.next[read] = [{ status: 502 }, { status: 502 }];
      radio(element, 'Dark').click();
      await vi.advanceTimersByTimeAsync(BACKOFF_MS[0] - 1);
      expect(hub.asked(read)).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(BACKOFF_MS[1]);
      expect(hub.asked(read)).toHaveLength(3);
      expect(changed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(changed).toHaveBeenCalledOnce();
      expect(copy()).toEqual(hub.prefs());
      const { length } = hub.calls;
      // Nobody waits to hear of anything: a read that fails is not tried again and again.
      hub.next[read] = [{ status: 502 }];
      void element.refresh();
      await vi.advanceTimersByTimeAsync(BACKOFF_MS[3]);
      expect(hub.calls).toHaveLength(length + 1);
    });

    it('is told to the page also when the menu is no longer in it', async () => {
      const hub = mockHub();
      const element = await mount();
      const [page, own] = [vi.fn<(event: Event) => void>(), vi.fn()];
      document.addEventListener('change', page);
      onTestFinished(() => document.removeEventListener('change', page));
      element.addEventListener('change', own);
      radio(element, 'Dark').click();
      await settle();
      expect(page).toHaveBeenCalledOnce();
      const slow = Promise.withResolvers<Answer>();
      hub.next[`PUT ${SETTINGS_URL}`] = [slow.promise];
      radio(element, 'Light').click();
      await settle();
      element.remove();
      hub.change({ mode: 'light' });
      slow.resolve({ status: 200, body: { version: hub.version, settings: hub.settings } });
      await settle();
      expect(page).toHaveBeenCalledTimes(2);
      expect(told(page.mock.lastCall?.[0])).toEqual(hub.prefs());
      // Whoever listens at the menu itself still hears of it there.
      expect(own).toHaveBeenCalledTimes(2);
    });

    it('works without storage and without channels', async () => {
      vi.stubGlobal('BroadcastChannel', undefined);
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Refused', 'SecurityError');
      });
      const hub = mockHub({}, { time_format: '12h' });
      const element = await mount();
      const changed = vi.fn();
      element.addEventListener('change', changed);
      radio(element, 'Dark').click();
      await settle();
      expect(hub.settings.mode).toBe('dark');
      expect(changed).toHaveBeenCalledOnce();
      // The rest of the frame in this page still has the time format.
      expect(timeFormat()).toBe('12h');
      dispatchEvent(new StorageEvent('storage', { key: null }));
    });

    it('marks what the page shows while it is left to the system, and fixes it when chosen', async () => {
      const turn = system(true);
      const hub = mockHub({}, { mode: null, lang: 'system' });
      const element = await mount();
      element.show();
      expect(marked(element)).toEqual(['Dark']);
      expect(radio(element, GERMAN).tabIndex).toBe(0);
      turn(false);
      expect(marked(element)).toEqual(['Light']);
      radio(element, 'Light').click();
      await settle();
      expect(hub.settings.mode).toBe('light');
      turn(true);
      expect(marked(element)).toEqual(['Light']);
    });
  });

  describe('between tabs', () => {
    /** Another tab, and the messages that it hears. */
    const listen = () => {
      const tab = new Channel(HUB_CHANNEL);
      const heard: unknown[] = [];
      tab.addEventListener('message', (event) => heard.push((event as MessageEvent).data));
      return { tab, heard };
    };

    it('follows a choice in another tab by reading alone, and then there is quiet', async () => {
      const hub = mockHub();
      const [here, there] = [await mount(), await mount()];
      const [changedHere, changedThere] = [vi.fn(), vi.fn()];
      here.addEventListener('change', changedHere);
      there.addEventListener('change', changedThere);
      radio(here, 'Dark').click();
      await settle();
      radio(there, GERMAN).click();
      await settle();
      for (const element of [here, there]) expect(marked(element)).toEqual(['Dark', GERMAN]);
      expect(changedHere).toHaveBeenCalledOnce();
      expect(changedThere).toHaveBeenCalledOnce();
      expect(Channel.posted).toHaveLength(2);
      const { length } = hub.calls;
      await settle();
      expect(hub.calls).toHaveLength(length);
    });

    it('shows a new name, new settings and a sign-out in the hub, and tells nobody', async () => {
      const hub = mockHub();
      const element = await mount();
      element.show();
      const tab = new Channel(HUB_CHANNEL);
      hub.user!.name = 'Sam Example';
      hub.change({ mode: 'dark' });
      tab.postMessage('01J');
      await settle();
      expect(one(element, '.name')).toHaveTextContent('Sam Example');
      expect(marked(element)).toEqual(['Dark', 'EN English']);
      expect(copy()).toBeNull();
      hub.user = null;
      tab.postMessage(null);
      await settle();
      expect(one(element, '.msg')).toHaveTextContent(t.signedOut);
      expect(Channel.posted).toHaveLength(2);
      // No longer in the page, it no longer listens.
      element.remove();
      const { length } = hub.calls;
      tab.postMessage('01J');
      await settle();
      expect(hub.calls).toHaveLength(length);
      expect([...Channel.open]).toEqual([tab]);
      // Back in it soon after, as when an app builds its header anew, it asks what it has missed.
      hub.user = { id: '01J', name: 'Robin Example' };
      document.body.append(element);
      await settle();
      expect(one(element, '.name')).toHaveTextContent('Robin Example');
    });

    it('tells of a choice that is stored once the menu is out of the page', async () => {
      const hub = mockHub();
      const element = await mount();
      const { tab, heard } = listen();
      const slow = Promise.withResolvers<Answer>();
      hub.next[`PUT ${SETTINGS_URL}`] = [slow.promise];
      radio(element, 'Dark').click();
      await settle();
      element.remove();
      hub.change({ mode: 'dark' });
      slow.resolve({ status: 200, body: { version: hub.version, settings: hub.settings } });
      await settle();
      expect(heard).toEqual(['01J']);
      expect(copy()).toEqual(hub.prefs());
      expect([...Channel.open]).toEqual([tab]);
    });

    it('is asked again by a menu that comes back into the page, whatever it was told outside of it', async () => {
      const hub = mockHub();
      const element = await mount();
      const slow = Promise.withResolvers<Answer>();
      hub.next[`PUT ${SETTINGS_URL}`] = [slow.promise];
      radio(element, 'Dark').click();
      await settle();
      element.remove();
      hub.change({ mode: 'dark' });
      slow.resolve({ status: 200, body: { version: hub.version, settings: hub.settings } });
      await settle();
      // Meanwhile another tab chooses, and nobody here hears of it.
      hub.change({ mode: 'light', lang: 'de' });
      document.body.append(element);
      await settle();
      expect(marked(element)).toEqual(['Light', GERMAN]);

      // Nor does an answer count that was asked for before and is still on its way.
      const before = { status: 200, body: { user: hub.user, prefs: hub.prefs(), hub: {} } };
      const late = Promise.withResolvers<Answer>();
      hub.next[`GET ${SESSION_URL}`] = [late.promise];
      void element.refresh();
      element.remove();
      hub.change({ mode: 'dark' });
      document.body.append(element);
      late.resolve(before);
      await settle();
      expect(marked(element)).toEqual(['Dark', GERMAN]);
    });

    it('tells of a sign-out for which the app has taken the menu out of the page', async () => {
      const hub = mockHub();
      const element = await mount();
      const { tab, heard } = listen();
      // Its question takes the place of the header.
      element.addEventListener('signout', (event) => {
        event.preventDefault();
        element.remove();
      });
      element.show();
      control(element, 'Sign out')!.click();
      await settle();
      expect(hub.asked(`POST ${LOGOUT_URL}`)).toEqual([]);
      await expect(element.signOut()).resolves.toBe(true);
      await settle();
      expect(heard).toEqual([null]);
      expect(left).toHaveBeenCalledWith('/login');
      expect([...Channel.open]).toEqual([tab]);
    });
  });

  describe('the sign-out', () => {
    it('ends the session, tells the other tabs and leads to the sign-in', async () => {
      const hub = mockHub();
      localStorage.setItem(PREFS_KEY, JSON.stringify(hub.prefs()));
      const element = await mount();
      element.show();
      const asked = vi.fn();
      document.addEventListener('signout', asked, { once: true });
      control(element, 'Sign out')!.click();
      await settle();
      expect(asked).toHaveBeenCalledOnce();
      expect(hub.calls.at(-1)).toMatchObject({ method: 'POST', url: LOGOUT_URL, account: '01J' });
      expect(hub.calls.at(-1)!.init.headers).toMatchObject({ 'X-Requested-With': 'fetch' });
      expect(Channel.posted).toEqual([[HUB_CHANNEL, null]]);
      expect(left.mock.calls).toEqual([['/login']]);
      // The copy keeps what the hub's own sign-out leaves in it.
      const kept = copy();
      expect(Object.keys(kept!)).toEqual(['theme', 'language', 'font_size', 'animations']);
      localStorage.setItem(PREFS_KEY, JSON.stringify(hub.prefs()));
      trimSharedPrefs();
      expect(copy()).toEqual(kept);
      // Should the page stay after all, the menu asks again before it shows the account.
      element.close();
      element.show();
      await settle();
      expect(one(element, '.msg')).toHaveTextContent(t.signedOut);
    });

    it('waits while an app holds it back, and goes on when the app says so', async () => {
      const hub = mockHub();
      const element = await mount();
      element.addEventListener('signout', (event) => event.preventDefault());
      element.show();
      control(element, 'Sign out')!.focus();
      control(element, 'Sign out')!.click();
      await settle();
      // The menu makes room for the app's question, and the avatar has the focus.
      expect(element.open).toBe(false);
      expect(focused(element)).toBe(avatar(element));
      expect(hub.asked(`POST ${LOGOUT_URL}`)).toEqual([]);
      // A dialog of the app gives the focus back to the element.
      avatar(element).blur();
      element.focus();
      expect(focused(element)).toBe(avatar(element));
      await expect(element.signOut()).resolves.toBe(true);
      expect(left).toHaveBeenCalledWith('/login');
    });

    it('leaves the focus to the app’s dialog when that opens at once', async () => {
      mockHub();
      const element = await mount();
      const question = document.createElement('button');
      document.body.append(question);
      element.addEventListener('signout', (event) => {
        event.preventDefault();
        question.focus();
      });
      element.show();
      control(element, 'Sign out')!.focus();
      control(element, 'Sign out')!.click();
      expect(element.open).toBe(false);
      expect(document.activeElement).toBe(question);
    });

    it('stays as it is and says so when it fails', async () => {
      const hub = mockHub();
      const element = await mount();
      element.show();
      const post = `POST ${LOGOUT_URL}`;
      for (const failure of [new TypeError('Failed to fetch'), { status: 500 }]) {
        hub.next[post] = [failure];
        control(element, 'Sign out')!.click();
        await settle();
        expect(said(element)).toBe(t.notSignedOut);
        expect(element.open).toBe(true);
      }
      // The menu does not have to be open for it.
      element.close();
      hub.next[post] = [{ status: 502 }];
      const signedOut = element.signOut();
      expect(said(element)).toBe('');
      await expect(signedOut).resolves.toBe(false);
      expect(element.open).toBe(false);
      expect(said(element)).toBe(t.notSignedOut);
      expect(left).not.toHaveBeenCalled();
      expect(Channel.posted).toEqual([]);
    });

    it('is done when the session had ended already, as after an answer that was lost', async () => {
      const hub = mockHub();
      const element = await mount();
      hub.user = null;
      hub.next[`POST ${LOGOUT_URL}`] = [new TypeError('Failed to fetch')];
      await expect(element.signOut()).resolves.toBe(false);
      expect(said(element)).toBe(t.notSignedOut);
      expect(left).not.toHaveBeenCalled();
      await expect(element.signOut()).resolves.toBe(true);
      expect(said(element)).toBe('');
      expect(left).toHaveBeenCalledWith('/login');
    });

    it('leaves someone else signed in who has taken the place of the one it shows, and loads the page anew', async () => {
      const hub = mockHub();
      localStorage.setItem(PREFS_KEY, JSON.stringify(hub.prefs()));
      const element = await mount();
      element.show();
      hub.signIn('02K', 'Robin Example');
      control(element, 'Sign out')!.click();
      await settle();
      expect(hub.asked(`POST ${LOGOUT_URL}`)).toHaveLength(1);
      expect(hub.user).toMatchObject({ id: '02K' });
      expect([reloaded.mock.calls.length, left.mock.calls.length, said(element)]).toEqual([1, 0, '']);
      // Nobody has signed out: no tab is told so, and the settings stay.
      expect([Channel.posted, copy()]).toEqual([[], hub.prefs()]);
      // Whoever signs out in this menu from now on is Robin.
      await expect(element.signOut()).resolves.toBe(true);
      expect(hub.calls.at(-1)).toMatchObject({ url: LOGOUT_URL, account: '02K' });
      expect([hub.user, left.mock.calls]).toEqual([null, [['/login']]]);
    });

    it('is that of the one it showed, also when a choice before it finds out first who is signed in', async () => {
      const hub = mockHub();
      const element = await mount();
      const late = Promise.withResolvers<Answer>();
      hub.next[`PUT ${SETTINGS_URL}`] = [late.promise];
      radio(element, 'Dark').click();
      await settle();
      const out = element.signOut();
      hub.signIn('02K', 'Robin Example');
      new Channel(HUB_CHANNEL).postMessage('02K');
      await settle();
      expect(avatar(element)).toHaveAttribute('title', 'Robin Example');
      late.resolve({ status: 200, body: { version: 8, settings: {} } });
      await expect(out).resolves.toBe(true);
      expect(hub.calls.findLast(({ url }) => url === LOGOUT_URL)?.account).toBe('01J');
      expect([hub.user?.id, reloaded.mock.calls.length, left.mock.calls.length]).toEqual(['02K', 1, 0]);
    });

    it('lets a choice arrive first, and the one that waits behind it', async () => {
      const hub = mockHub();
      const element = await mount();
      element.show();
      const slow = Array.from({ length: 2 }, () => Promise.withResolvers<Answer>());
      hub.next[`PUT ${SETTINGS_URL}`] = slow.map(({ promise }) => promise);
      radio(element, 'Dark').click();
      await settle();
      radio(element, GERMAN).click();
      control(element, 'Sign out')!.click();
      for (const [at, { resolve }] of slow.entries()) {
        await settle();
        expect([hub.asked(`PUT ${SETTINGS_URL}`).length, hub.asked(`POST ${LOGOUT_URL}`).length]).toEqual([at + 1, 0]);
        resolve({ status: 200, body: { version: 8 + at, settings: {} } });
      }
      await settle();
      expect(hub.asked(`POST ${LOGOUT_URL}`)).toHaveLength(1);
      expect(left).toHaveBeenCalledWith('/login');
    });

    it('does not depend on a choice before it that the hub does not take', async () => {
      const hub = mockHub();
      const element = await mount();
      element.show();
      hub.next[`PUT ${SETTINGS_URL}`] = [{ status: 500 }];
      radio(element, 'Dark').click();
      control(element, 'Sign out')!.click();
      await settle();
      expect(hub.asked(`POST ${LOGOUT_URL}`)).toHaveLength(1);
      expect(left).toHaveBeenCalledWith('/login');
    });

    it('leaves nothing to an answer from before it', async () => {
      const hub = mockHub();
      localStorage.setItem(PREFS_KEY, JSON.stringify(hub.prefs()));
      const element = await mount();
      const changed = vi.fn();
      element.addEventListener('change', changed);
      element.show();
      // What applies after a choice is read again, and that takes longer than the sign-out.
      const { user } = hub;
      const slow = Promise.withResolvers<Answer>();
      hub.next[`GET ${SESSION_URL}`] = [slow.promise];
      radio(element, 'Dark').click();
      control(element, 'Sign out')!.click();
      await settle();
      expect(left).toHaveBeenCalledWith('/login');
      const kept = copy();
      expect(kept).not.toHaveProperty('time_format');
      slow.resolve({ status: 200, body: { user, prefs: hub.prefs(), hub: {} } });
      await settle();
      expect(copy()).toEqual(kept);
      expect(changed).not.toHaveBeenCalled();
      // Nor is it news of who is signed in, should the page stay after all.
      element.close();
      element.show();
      await settle();
      expect(one(element, '.msg')).toHaveTextContent(t.signedOut);
    });
  });

  describe('the message that something did not work', () => {
    /** An open menu with a choice on its way. Returns how the hub refuses it. */
    async function choosing() {
      const hub = mockHub();
      const element = await mount();
      element.show();
      const { promise, resolve } = Promise.withResolvers<Answer>();
      hub.next[`PUT ${SETTINGS_URL}`] = [promise];
      radio(element, 'Dark').click();
      await settle();
      return { element, refuse: () => resolve({ status: 500 }) };
    }

    it('is that of the hub, which the frame does not load', async () => {
      const { element, refuse } = await choosing();
      refuse();
      await settle();
      const { container } = render(Toast, {
        toast: { id: 1, text: t.notSaved, undo: false, error: true },
        isMobile: false,
      });
      const parts = (message: Element) => [
        message.getAttribute('role'),
        message.textContent.trim(),
        ...[...message.querySelectorAll('path')].map((path) => path.getAttribute('d')),
      ];
      expect(parts(toast(element))).toEqual(parts(container.querySelector('.toast')!));
      expect(TOAST_MS).toBe(ERROR_TOAST_MS);
    });

    it('shows for a few seconds, whether the menu is open or not', async () => {
      const { element, refuse } = await choosing();
      element.close();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      refuse();
      await vi.advanceTimersByTimeAsync(0);
      expect(said(element)).toBe(t.notSaved);
      expect(toast(element)).toHaveAttribute('lang', 'en');
      element.show();
      expect(marked(element)).toEqual(['Light', 'EN English']);
      vi.advanceTimersByTime(TOAST_MS - 1);
      expect(said(element)).toBe(t.notSaved);
      vi.advanceTimersByTime(1);
      expect(said(element)).toBe('');
      expect(element.open).toBe(true);
    });

    it('leaves the menu open and the focus in it when pressed', async () => {
      const { element, refuse } = await choosing();
      refuse();
      await settle();
      const press = (type: string) =>
        toast(element).dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, cancelable: true }));
      press('pointerdown');
      expect(element.open).toBe(true);
      // Prevented: the browser moves no focus.
      expect(press('mousedown')).toBe(false);
    });

    describe('in the top layer', () => {
      /** The popovers that show, one above the other: jsdom has none. */
      let layers: HTMLElement[] = [];
      const browser = {
        showPopover(this: HTMLElement) {
          if (!this.isConnected) throw new DOMException('Not in the page', 'InvalidStateError');
          layers.push(this);
        },
        hidePopover(this: HTMLElement) {
          layers = layers.filter((layer) => layer !== this);
        },
        matches(this: HTMLElement, selector: string) {
          return selector === ':popover-open' ? layers.includes(this) : Element.prototype.matches.call(this, selector);
        },
      };
      beforeEach(() => void Object.assign(HTMLElement.prototype, browser));
      afterEach(() => {
        for (const name of Object.keys(browser)) Reflect.deleteProperty(HTMLElement.prototype, name);
        layers = [];
      });
      const names = () => layers.map((layer) => layer.classList[0]);

      it('lies above the menu, also when that opens after it', async () => {
        const { element, refuse } = await choosing();
        expect(names()).toEqual(['scrim', 'pop']);
        refuse();
        await settle();
        expect(names()).toEqual(['scrim', 'pop', 'toast']);
        element.close();
        expect(names()).toEqual(['toast']);
        element.show();
        expect(names()).toEqual(['scrim', 'pop', 'toast']);
        element.remove();
        expect(names()).toEqual([]);
      });

      it('says nothing once the menu is out of the page', async () => {
        const { element, refuse } = await choosing();
        element.remove();
        refuse();
        await settle();
        expect(names()).toEqual([]);
      });
    });
  });

  describe('without an account', () => {
    it('offers to sign in when signed out, coming back to this page', async () => {
      const hub = mockHub();
      hub.user = null;
      const element = await mount();
      expect(avatar(element)).toHaveAttribute('title', 'Account');
      expect(avatar(element)).toHaveClass('none');
      expect(avatar(element).querySelector('svg')).not.toBeNull();
      element.show();
      expect(menu(element)).toHaveAttribute('aria-label', 'Account');
      expect(one(element, '.msg')).toHaveTextContent('You’re not signed in');
      expect(control(element, 'Sign in')).toHaveAttribute('href', '/login?next=%2Fmail%2Finbox%3Fq%3D1%23top');
      expect(shadow(element).querySelector('.card, [role="radio"]')).toBeNull();
    });

    it('shows nobody while it loads, and tries again when the hub is out of reach', async () => {
      const hub = mockHub();
      const first = Promise.withResolvers<Answer>();
      hub.next[`GET ${SESSION_URL}`] = [first.promise, { status: 502 }];
      const element = await mount();
      element.show();
      // A figure would only flash up.
      expect(one(element, '.me .face').childNodes).toHaveLength(0);
      expect(one(element, '[role="status"]')).toHaveTextContent('Loading data …');
      first.resolve({ status: 500 });
      await settle();
      expect(one(element, '.msg')).toHaveTextContent('Couldn’t load your account');

      const retry = control(element, 'Try again')!;
      retry.focus();
      retry.click();
      expect(one(element, '.msg')).toHaveTextContent('Loading data …');
      // The button is gone, the focus stays in the menu.
      expect(focused(element)).toBe(menu(element));
      await settle();
      expect(control(element, 'Try again')).toBeDefined();
      // By itself too, once the connection is back or the page is shown again.
      hub.next[`GET ${SESSION_URL}`] = [new TypeError('Failed to fetch')];
      dispatchEvent(new Event('online'));
      await settle();
      expect(control(element, 'Try again')).toBeDefined();
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();
      expect(one(element, '.name')).toHaveTextContent('Alex Example');
      expect(element.open).toBe(true);
    });

    it('keeps the account it has when reading it again fails', async () => {
      const hub = mockHub();
      const element = await mount();
      hub.next[`GET ${SESSION_URL}`] = [{ status: 502 }];
      await element.refresh();
      element.show();
      expect(one(element, '.name')).toHaveTextContent('Alex Example');
    });

    it('offers the sign-in when the session has ended under a choice', async () => {
      const hub = mockHub();
      const element = await mount();
      element.show();
      hub.user = null;
      radio(element, 'Dark').click();
      await settle();
      expect(one(element, '.msg')).toHaveTextContent(t.signedOut);
      expect(hub.asked(`PUT ${SETTINGS_URL}`)).toEqual([]);
      // The menu says it all: a message besides would lie over "Sign in" on the phone.
      expect(said(element)).toBe('');
    });

    it.each(['GET', 'PUT'])('brings nobody back with an answer from before the session ended (%s)', async (method) => {
      const hub = mockHub();
      const element = await mount();
      element.show();
      // Only the first choice asks for the version of the settings.
      if (method === 'PUT') radio(element, 'Dark').click();
      await settle();
      const { user } = hub;
      const slow = Promise.withResolvers<Answer>();
      hub.next[`GET ${SESSION_URL}`] = [slow.promise];
      void element.refresh();
      hub.user = null;
      radio(element, method === 'PUT' ? 'Light' : 'Dark').click();
      await settle();
      expect(hub.asked().at(-1)).toBe(`${method} ${SETTINGS_URL}`);
      slow.resolve({ status: 200, body: { user, prefs: hub.prefs(), hub: {} } });
      await settle();
      expect(one(element, '.msg')).toHaveTextContent(t.signedOut);
    });

    it('shows who has signed in meanwhile, even if it hears last that the old session ended', async () => {
      const hub = mockHub();
      const element = await mount();
      element.show();
      const late = Promise.withResolvers<Answer>();
      hub.next[`GET ${SETTINGS_URL}`] = [late.promise];
      radio(element, 'Dark').click();
      hub.user = { ...hub.user, id: '02K', name: 'Robin Example' };
      new Channel(TAB_CHANNEL).postMessage('02K');
      await settle();
      expect(one(element, '.name')).toHaveTextContent('Robin Example');
      // Nothing to ask the hub for, which may be out of reach.
      hub.next[`GET ${SESSION_URL}`] = [{ status: 502 }];
      late.resolve({ status: 401 });
      await settle();
      expect(one(element, '.name')).toHaveTextContent('Robin Example');
      expect(marked(element)).toEqual(['Light', 'EN English']);
    });
  });

  it('reads the account again when the menu opens and it is no longer new', async () => {
    const hub = mockHub();
    const element = await mount();
    element.show();
    element.close();
    await settle();
    expect(hub.asked()).toEqual([`GET ${SESSION_URL}`]);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + STALE_MS + 1000 });
    hub.change({ lang: 'de' });
    element.show();
    await settle();
    expect(hub.asked()).toHaveLength(2);
    expect(marked(element)).toEqual(['Light', GERMAN]);
  });

  it('closes with a link that is followed, not with one opened beside', async () => {
    const hub = mockHub();
    const element = await mount();
    // jsdom cannot navigate.
    element.addEventListener('click', (event) => event.preventDefault());
    for (const name of ['Manage account', 'Administration', 'Sign in']) {
      if (name === 'Sign in') hub.user = null;
      await element.refresh();
      element.show();
      const click = (init: MouseEventInit = {}) =>
        control(element, name)!.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, ...init }),
        );
      click({ ctrlKey: true });
      expect(element.open).toBe(true);
      click();
      expect(element.open).toBe(false);
    }
  });

  it('lines up with the avatar, 12 px below it, however the pointer has it grow', async () => {
    mockHub();
    const element = await mount();
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1200);
    Object.defineProperty(menu(element), 'offsetWidth', { configurable: true, value: 340 });
    one(element, '.root').getBoundingClientRect = () => new DOMRect(1130, 13, 46, 46);
    avatar(element).getBoundingClientRect = () => new DOMRect(1128.85, 11.85, 48.3, 48.3);
    element.show();
    expect([menu(element).style.left, menu(element).style.top]).toEqual(['836px', '71px']);
    element.setAttribute('align', 'start');
    expect(menu(element).style.left).toBe('848px');
  });

  it('follows the system’s scheme unless the app sets one', async () => {
    const turn = system(true);
    mockHub();
    const element = await mount();
    const root = one(element, '.root');
    expect(root).toHaveClass('dark');
    element.setAttribute('theme', 'light');
    expect(root).not.toHaveClass('dark');
    element.setAttribute('theme', 'dark');
    turn(false);
    expect(root).toHaveClass('dark');
  });

  describe('on the phone', () => {
    beforeEach(() => {
      Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 390 });
    });
    afterEach(() => void Reflect.deleteProperty(document.documentElement, 'clientWidth'));

    it('is a sheet, a dialog that takes the focus and gives it back', async () => {
      mockHub();
      const element = await mount();
      expect(avatar(element)).toHaveAttribute('aria-haspopup', 'dialog');
      avatar(element).click();
      expect(menu(element)).toHaveClass('sheet');
      expect(menu(element)).toHaveAttribute('role', 'dialog');
      expect(menu(element)).toHaveAttribute('aria-label', 'Alex Example');
      expect(focused(element)).toBe(menu(element));
      expect([...menu(element).children].map((part) => part.className)).toEqual(['grip', 'body']);
      key(element, 'Escape');
      expect(element.open).toBe(false);
      expect(focused(element)).toBe(avatar(element));
    });

    it('keeps the keyboard: one stop in each group, and the first one behind the last', async () => {
      mockHub();
      const element = await mount();
      avatar(element).click();
      expect(menu(element)).toHaveAttribute('aria-modal', 'true');
      const stops = ['Manage account', 'Administration', 'Light', 'EN', 'Sign out', 'Manage account'];
      const names = stops.map(() => {
        expect(key(element, 'Tab').defaultPrevented).toBe(true);
        return focused(element)!.textContent.trim() || focused(element)!.ariaLabel;
      });
      expect(names).toEqual(stops);
      expect(element.open).toBe(true);
    });

    it('has no axe violations as a sheet', async () => {
      mockHub();
      const main = document.createElement('main');
      document.body.append(main);
      const element = await mount({}, main);
      element.show();
      expect(await violations(main)).toEqual([]);
    });
  });

  it('has no axe violations, closed and open, with a message and without an account', async () => {
    const hub = mockHub();
    const main = document.createElement('main');
    document.body.append(main);
    const element = await mount({}, main);
    expect(await violations(main)).toEqual([]);
    element.show();
    expect(await violations(main)).toEqual([]);
    hub.next[`PUT ${SETTINGS_URL}`] = [{ status: 500 }];
    radio(element, 'Dark').click();
    await settle();
    expect(said(element)).toBe(t.notSaved);
    expect(await violations(main)).toEqual([]);
    hub.user = null;
    await element.refresh();
    expect(await violations(main)).toEqual([]);
  });

  it('takes the page’s colours, for the avatars too, and stays within its own names', () => {
    for (const [name, [fill, ink]] of Object.entries(PALETTE))
      expect(ACCOUNT_CSS).toContain(`--_${name}:var(--${name},${fill});--_${name}-ink:var(--${name}-ink,${ink});`);
    // What a rule uses is set: a private name that is not would leave the rule without a word.
    const names = (pattern: RegExp) => new Set([...ACCOUNT_CSS.matchAll(pattern)].map(([, name]) => name!));
    const set = names(/(--_[\w-]+):/g);
    // The element sets the person's colour, and what is mixed from it.
    expect([...names(/var\((--_[\w-]+)/g)].filter((name) => !set.has(name)).sort()).toEqual([
      '--_av',
      '--_av-ink',
      '--_av-soft',
      '--_av-softfg',
    ]);
  });
});
