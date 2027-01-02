import { afterEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_URL } from './account.ts';
import { TAG as MENU } from './account-menu.ts';
import { APPS_URL, TAG as SWITCHER } from './app-switcher.ts';
import { AccountMismatch, onReplaced, replaced, request, SESSION_URL } from './base.ts';
import './frame.ts';
import { LIST_URL, notifications } from './notifications.ts';

const BELL = 'roedy-notification-bell';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** What the hub writes for Alex once their language is German. */
const GERMAN = { app: 'Post', title: 'Für Alex', locale: 'de' };

/** A hub in which one of two people is signed in, or nobody; `asked` lists the requests with the account they name. */
function mockHub() {
  const people = {
    alex: { id: '01J', name: 'Alex Example', app: 'Mail', title: 'For Alex', locale: 'en' },
    robin: { id: '02K', name: 'Robin Example', app: 'Contacts', title: 'For Robin', locale: 'de' },
  };
  type Person = (typeof people)['alex'];
  const hub = {
    ...people,
    now: people.alex as Person | null,
    asked: [] as [string, string | undefined][],
    /** Until when the answer to the next request for a path is on its way: whose it is, is decided before. */
    late: {} as Record<string, Promise<void> | undefined>,
  };
  const answer = (path: string, { id, name, app, title, locale }: Person): unknown => {
    if (path === SESSION_URL) return { user: { id, name, email: 'x@example.com', locale }, prefs: {}, hub: {} };
    if (path === SETTINGS_URL) return { id, version: 1, settings: {} };
    if (path === APPS_URL) return { apps: [{ slug: 'x', name: app, url: '/x/', icon: '/x.svg' }] };
    const row = { id: `n-${id}`, title, topic: 'security', created_at: new Date().toISOString(), read: false };
    return { notifications: [row], unread: 1, more: false, session: `s-${id}`, account: id };
  };
  const fetch = (url: string, init: RequestInit = {}) => {
    const path = url.replace(/\?.*/, '');
    const account = (init.headers as Record<string, string>)['X-Roedy-Account'];
    hub.asked.push([`${init.method ?? 'GET'} ${path}`, account]);
    if (!hub.now) return Promise.resolve(json({ error: 'unauthorized' }, 401));
    const refused = account !== undefined && account !== hub.now.id && path !== SESSION_URL;
    if (init.method === 'PUT' && /"lang":"de"/.test(init.body as string)) Object.assign(hub.now, GERMAN);
    const reply = refused ? json({ error: 'account_mismatch' }, 409) : json(answer(path, hub.now));
    const late = hub.late[path] ?? Promise.resolve();
    delete hub.late[path];
    return late.then(() => reply);
  };
  vi.stubGlobal('fetch', vi.fn(fetch));
  return hub;
}

async function settle() {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('a request to the hub', () => {
  it('names the account it is for, and none without one', async () => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => Promise.resolve(json({})));
    vi.stubGlobal('fetch', fetch);
    await request('/api/v1/x', {}, '01J');
    await request('/api/v1/x', { method: 'POST', body: '{}' }, null);
    expect(fetch.mock.calls.map(([, init]) => init.headers)).toEqual([
      { Accept: 'application/json', 'X-Roedy-Account': '01J' },
      { Accept: 'application/json', 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' },
    ]);
  });

  it('fails when the hub refuses it for the account, which everyone who listens hears before', async () => {
    const heard: string[] = [];
    const stop = onReplaced((account) => heard.push(account));
    vi.stubGlobal('fetch', () => Promise.resolve(json({ error: 'account_mismatch' }, 409)));
    const failed = request('/api/v1/x', {}, '01J').catch((error: unknown) => [error, [...heard]]);
    expect(await failed).toEqual([expect.any(AccountMismatch), ['01J']]);
    // Without an account there is nobody whom that could concern.
    expect((await request('/api/v1/x')).status).toBe(409);
    stop();
    replaced('01J');
    expect(heard).toEqual(['01J']);
  });

  it.each([
    ['another conflict', json({ error: 'version_conflict', version: 3 }, 409)],
    ['one without JSON', new Response('conflict', { status: 409 })],
  ])('passes %s on, with its body still to be read', async (_, answer) => {
    const heard = vi.fn();
    const stop = onReplaced(heard);
    const body = await answer.clone().text();
    vi.stubGlobal('fetch', () => Promise.resolve(answer));
    const response = await request('/api/v1/x', {}, '01J');
    expect([response.status, await response.text()]).toEqual([409, body]);
    expect(heard).not.toHaveBeenCalled();
    stop();
  });
});

describe('the frame of a page', () => {
  /** Whom each of the three shows. */
  const shown = () => {
    const root = (tag: string) => document.querySelector(tag)!.shadowRoot!;
    const text = (tag: string, selector: string) => root(tag).querySelector(selector)?.textContent ?? null;
    return [
      text(MENU, '.name'),
      root(SWITCHER).querySelector('[href="/x/"]')?.getAttribute('data-label') ?? null,
      /(For|Für) (Alex|Robin)/.exec(root(BELL).textContent)?.[0] ?? null,
    ];
  };

  const element = (tag: string) =>
    document.querySelector<HTMLElement & { show: () => void; close: () => void; refresh: () => void }>(tag)!;
  /** Opens one after the other: what a closed one shows is built when it opens. */
  const open = () => {
    for (const tag of [MENU, SWITCHER, BELL]) {
      element(tag).show();
      element(tag).close();
    }
  };

  it.each<[string, string, string[]]>([
    ['the menu, which reads the account again', MENU, []],
    ['the switcher', SWITCHER, [`GET ${APPS_URL}`]],
    ['the bell', BELL, [`GET ${LIST_URL}`]],
  ])('shows one person: someone else who has signed in is found by %s, and all follow', async (_, finder, refused) => {
    const hub = mockHub();
    document.body.append(...[MENU, SWITCHER, BELL].map((tag) => document.createElement(tag)));
    await settle();
    open();
    await settle();
    expect(shown()).toEqual(['Alex Example', 'Mail', 'For Alex']);

    hub.now = hub.robin;
    hub.asked.length = 0;
    element(finder).refresh();
    await settle();
    open();
    expect(shown()).toEqual(['Robin Example', 'Contacts', 'For Robin']);
    // Nothing more is asked in the name of the one before, and then there is quiet.
    expect(hub.asked.filter(([, account]) => account === hub.alex.id).map(([what]) => what)).toEqual(refused);
    const { length } = hub.asked;
    await settle();
    expect(hub.asked).toHaveLength(length);
  });

  it.each([
    ['the switcher, which opens', SWITCHER, APPS_URL, true],
    ['the bell, which opens', BELL, LIST_URL, true],
    ['the switcher, which asks again', SWITCHER, APPS_URL, false],
    ['the bell, which asks again', BELL, LIST_URL, false],
  ])('shows them also in %s, when an answer from before comes after all', async (_, tag, path, first) => {
    const hub = mockHub();
    const answered = Promise.withResolvers<void>();
    // The bell's list is the document's, so it is there from the test before.
    notifications.reset();
    if (first) hub.late[path] = answered.promise;
    document.body.append(...[MENU, SWITCHER, BELL].map((name) => document.createElement(name)));
    await settle();
    if (!first) {
      hub.late[path] = answered.promise;
      element(tag).refresh();
    }
    // The menu finds out while the answer for Alex is on its way.
    hub.now = hub.robin;
    element(MENU).refresh();
    await settle();
    answered.resolve();
    await settle();
    open();
    expect(shown()).toEqual(['Robin Example', 'Contacts', 'For Robin']);
  });

  it.each([
    ['came outside', true],
    ['comes after all', false],
  ])(
    'shows them in the switcher once that is back in the page, though an answer from before %s',
    async (_, outside) => {
      const hub = mockHub();
      const switcher = document.createElement(SWITCHER);
      document.body.append(switcher);
      await settle();
      const answered = Promise.withResolvers<void>();
      hub.late[APPS_URL] = answered.promise;
      element(SWITCHER).refresh();
      switcher.remove();
      hub.now = hub.robin;
      if (outside) answered.resolve();
      await settle();
      document.body.append(switcher);
      await settle();
      answered.resolve();
      await settle();
      element(SWITCHER).show();
      expect(switcher.shadowRoot!.querySelector('[data-label="Contacts"]')).not.toBeNull();
      expect(switcher.shadowRoot!.querySelector('[data-label="Mail"]')).toBeNull();
    },
  );

  it.each([
    ['the menu', MENU],
    ['the switcher', SWITCHER],
    ['the bell', BELL],
  ])('shows them also where it has shown nobody for a while, when %s finds out', async (_, finder) => {
    const hub = mockHub();
    document.body.append(...[MENU, SWITCHER, BELL].map((tag) => document.createElement(tag)));
    await settle();
    hub.now = null;
    for (const tag of [MENU, SWITCHER, BELL]) if (tag !== finder) element(tag).refresh();
    await settle();
    open();
    expect(shown().filter((one) => one !== null)).toHaveLength(1);

    hub.now = hub.robin;
    element(finder).refresh();
    await settle();
    open();
    expect(shown()).toEqual(['Robin Example', 'Contacts', 'For Robin']);
  });

  describe('in another language', () => {
    /** The three in the page, as they are after a while. */
    async function frame() {
      const hub = mockHub();
      notifications.reset();
      document.body.append(...[MENU, SWITCHER, BELL].map((tag) => document.createElement(tag)));
      await settle();
      hub.asked.length = 0;
      return hub;
    }
    const choose = (option: string) =>
      element(MENU).shadowRoot!.querySelector<HTMLElement>(`[role="radio"]${option}`)!.click();
    /** What was asked for of what the hub writes, and how often. */
    const asked = (hub: ReturnType<typeof mockHub>) =>
      [APPS_URL, LIST_URL].map((url) => hub.asked.filter(([what]) => what === `GET ${url}`).length);

    it('has names and notifications in the one chosen in the menu, once it is stored', async () => {
      const hub = await frame();
      const stored = Promise.withResolvers<void>();
      hub.late[SETTINGS_URL] = stored.promise;
      choose('[lang="de"]');
      await settle();
      expect(asked(hub)).toEqual([0, 0]);
      stored.resolve();
      await settle();
      expect(asked(hub)).toEqual([1, 1]);
      open();
      expect(shown()).toEqual(['Alex Example', 'Post', 'Für Alex']);
    });

    it('follows the browser once the hub has heard of its language, which the account goes by', async () => {
      const hub = await frame();
      // Chosen, it stays as it is: the hub says so, and nothing else is asked for.
      dispatchEvent(new Event('languagechange'));
      await settle();
      expect(hub.asked.map(([what]) => what)).toEqual([`GET ${SESSION_URL}`]);

      const heard = Promise.withResolvers<void>();
      hub.late[SESSION_URL] = heard.promise;
      Object.assign(hub.alex, GERMAN);
      dispatchEvent(new Event('languagechange'));
      await settle();
      expect(asked(hub)).toEqual([0, 0]);
      heard.resolve();
      await settle();
      expect(asked(hub)).toEqual([1, 1]);
      open();
      expect(shown()).toEqual(['Alex Example', 'Post', 'Für Alex']);

      element(MENU).remove();
      hub.asked.length = 0;
      dispatchEvent(new Event('languagechange'));
      expect(hub.asked).toEqual([]);
    });

    it('asks for nothing after a choice of the colour scheme, nor for the language there is', async () => {
      const hub = await frame();
      choose('[aria-label="Dark"]');
      await settle();
      choose('[lang="en"]');
      await settle();
      expect(hub.asked.filter(([what]) => what.startsWith('PUT'))).not.toHaveLength(0);
      expect(asked(hub)).toEqual([0, 0]);
    });

    it('follows a choice made elsewhere, in place of what is on its way from before', async () => {
      const hub = await frame();
      const answered = Promise.withResolvers<void>();
      for (const [tag, url] of [
        [SWITCHER, APPS_URL],
        [BELL, LIST_URL],
      ] as const) {
        hub.late[url] = answered.promise;
        element(tag).refresh();
      }
      Object.assign(hub.alex, GERMAN);
      element(MENU).refresh();
      await settle();
      answered.resolve();
      await settle();
      expect(asked(hub)).toEqual([2, 2]);
      open();
      expect(shown()).toEqual(['Alex Example', 'Post', 'Für Alex']);
    });

    it('asks only once for someone else whose language that is', async () => {
      const hub = await frame();
      hub.now = hub.robin;
      element(MENU).refresh();
      await settle();
      expect(asked(hub)).toEqual([1, 1]);
      open();
      expect(shown()).toEqual(['Robin Example', 'Contacts', 'For Robin']);
    });
  });
});
