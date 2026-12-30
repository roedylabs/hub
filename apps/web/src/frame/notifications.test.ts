import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BELL_MESSAGES } from './messages.ts';

// The live count: the test plays the stream.
const live = vi.hoisted(() => ({ listeners: new Set<(unread: number) => void>() }));
vi.mock('./live.ts', () => ({
  subscribe: (listener: (unread: number) => void) => {
    live.listeners.add(listener);
    return () => live.listeners.delete(listener);
  },
}));

const { ALL, byDay, localPath, newest, Notifications, ONCE_MORE_MS, PAGE, parseList, READ_URL, sourceOf, when } =
  await import('./notifications.ts');
const { onReplaced, replaced } = await import('./base.ts');
type Change = import('./notifications.ts').NotificationsChange;

const NOW = Date.parse('2026-11-28T15:00:00Z');
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();

/** A notification as the hub sends it. */
const sent = (id: string, age: number, read = false, more: object = {}) => ({
  id,
  app: null,
  topic: 'updates',
  title: `Title ${id}`,
  body: null,
  link: '/hub/admin/updates',
  created_at: minutesAgo(age),
  read,
  ...more,
});

/** The session the hub answers in, and whose it is. */
const SESSION = 'S1';
const ACCOUNT = '01J';

const listOf = (entries: ReturnType<typeof sent>[], more = false) => ({
  notifications: entries,
  unread: entries.filter((n) => !n.read).length,
  more,
  session: SESSION,
  account: ACCOUNT,
});

const LIST = listOf([sent('N3', 5), sent('N2', 180), sent('N1', 60 * 30, true)]);

type Reply = Response | Promise<Response>;

/** Answers the requests one after the other; a missing answer is no answer. */
function mockHub(...replies: (Reply | undefined)[]) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}`);
      return Promise.resolve(replies.shift() ?? Promise.reject(new TypeError('no answer')));
    }),
  );
  return calls;
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const refused = () => new Response(null, { status: 500 });
const pending = () => {
  let answer: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => (answer = resolve));
  return { response, answer };
};

/** Lets the pending fetches and their answers finish. */
async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

const count = (unread: number) => {
  for (const listener of live.listeners) listener(unread);
};

/** The IDs shown, the unread ones with a star. */
const shown = (store: InstanceType<typeof Notifications>) =>
  store.view.kind === 'ready' ? store.view.items.map((n) => `${n.id}${n.read ? '' : '*'}`).join(' ') : store.view.kind;

let leave: (() => void)[] = [];
/** Connects until the end of the test. */
const connect = (store: InstanceType<typeof Notifications>, need = {}) => {
  const stop = store.connect(need);
  leave.push(stop);
  return stop;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});

afterEach(() => {
  for (const stop of leave) stop();
  leave = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
  live.listeners.clear();
});

describe('parseList', () => {
  it('reads the list and leaves out what does not fit', () => {
    const list = parseList({
      ...LIST,
      notifications: [
        ...LIST.notifications,
        { id: 'bad', title: 'No time' },
        { id: 'N0', title: 'Foreign link', created_at: minutesAgo(1), link: '//evil.example/x', app: { slug: 1 } },
      ],
    });
    expect(list?.items.map((n) => n.id)).toEqual(['N3', 'N2', 'N1', 'N0']);
    expect(list?.items[3]).toMatchObject({ link: null, app: null, read: false, body: null });
    expect(list?.unread).toBe(2);
    expect([list?.session, list?.account]).toEqual([SESSION, ACCOUNT]);
    expect(parseList({ ...LIST, session: undefined, account: 7 })).toMatchObject({ session: null, account: null });
    expect(parseList({})).toBeNull();
  });

  it('takes only paths of this origin as links', () => {
    expect(localPath('/mail/inbox?q=1')).toBe('/mail/inbox?q=1');
    for (const foreign of ['https://evil.example', '//evil.example', '/\\evil.example', '/a\nb', 'mail', 1, null])
      expect(localPath(foreign)).toBeNull();
  });
});

describe('newest', () => {
  it('gives the newest rows of a list that has as many or all there are, else none', () => {
    const { items } = parseList(LIST)!;
    const ids = (more: boolean, limit: number, rows: number) =>
      newest({ kind: 'ready', items, more, limit, session: SESSION, account: ACCOUNT }, rows)?.map((n) => n.id);
    // The list may hold more, for one who shows more.
    expect(ids(true, 2, 2)).toEqual(['N3', 'N2']);
    expect(ids(false, 2, 2)).toEqual(['N3', 'N2']);
    // Fewer than asked for: some of them were removed since, or these are all.
    expect(ids(true, ALL, ALL)).toEqual(['N3', 'N2', 'N1']);
    expect(ids(false, PAGE, ALL)).toEqual(['N3', 'N2', 'N1']);
    expect(ids(true, PAGE, ALL)).toBeUndefined();
    expect(newest({ kind: 'loading' }, PAGE)).toBeNull();
  });
});

describe('when', () => {
  const t = BELL_MESSAGES.en;
  it('says how long ago', () => {
    expect(when(NOW - 10_000, NOW, t, 'en')).toBe('Just now');
    expect(when(NOW - 5 * 60_000, NOW, t, 'en')).toBe('5 min');
    expect(when(NOW - 3 * 3_600_000, NOW, t, 'en')).toBe('3 h');
    expect(when(NOW - 3 * 3_600_000, NOW, BELL_MESSAGES.de, 'de')).toBe('3 Std.');
    expect(when(NOW - 24 * 3_600_000, NOW, t, 'en')).toBe('Yesterday');
    expect(when(NOW - 3 * 86_400_000, NOW, t, 'en')).toBe('Wed');
    expect(when(NOW - 3 * 86_400_000, NOW, BELL_MESSAGES.de, 'de')).toBe('Mi.');
    expect(when(NOW - 20 * 86_400_000, NOW, t, 'en')).toBe('Nov 8');
    expect(when(NOW - 20 * 86_400_000, NOW, BELL_MESSAGES.de, 'de')).toBe('8. Nov.');
  });

  it('counts the days across the turn of the year', () => {
    const morning = new Date(2027, 0, 1, 9, 0).getTime();
    const on = (...date: [number, number, number, number]) => when(new Date(...date).getTime(), morning, t, 'en');
    expect(on(2027, 0, 1, 0)).toBe('9 h');
    expect(on(2026, 11, 31, 23)).toBe('Yesterday');
    expect(on(2026, 11, 28, 12)).toBe('Mon');
    expect(on(2026, 11, 24, 12)).toBe('Dec 24');
  });
});

describe('the groups and where a notification comes from', () => {
  it('parts today’s from the earlier ones', () => {
    const { items } = parseList(LIST)!;
    const [today, earlier] = byDay(items, NOW);
    expect(today.map((n) => n.id)).toEqual(['N3', 'N2']);
    expect(earlier.map((n) => n.id)).toEqual(['N1']);
  });

  it('names the app, of the hub’s own the entry and the topic', () => {
    const { items } = parseList(
      listOf([
        sent('a', 1, false, { app: { slug: 'mail', name: 'Mail', icon: null }, topic: 'security' }),
        sent('b', 1, false, { topic: 'security' }),
        sent('c', 1, false, { topic: 'users' }),
        sent('d', 1, false, { topic: 'constructor' }),
      ]),
    )!;
    expect(items.map((n) => sourceOf(n, BELL_MESSAGES.en))).toEqual([
      'Mail',
      'Account · Security',
      'Admin · Users',
      '',
    ]);
    expect(sourceOf(items[1]!, BELL_MESSAGES.de)).toBe('Account · Sicherheit');
  });
});

describe('the notifications several parts of a page share', () => {
  it('asks once, gives every one the same list and number and hears of the count while someone is there', async () => {
    const calls = mockHub(ok(LIST));
    const store = new Notifications();
    const heard: Change[][] = [[], []];
    store.listen((change) => heard[0]!.push(change));
    const stop = store.listen((change) => heard[1]!.push(change));
    expect(store.view).toEqual({ kind: 'loading' });
    const first = connect(store);
    const second = connect(store);
    expect(live.listeners.size).toBe(1);
    await settle();
    expect(calls).toEqual([`GET /api/v1/notifications?limit=${PAGE}`]);
    expect(shown(store)).toBe('N3* N2* N1');
    expect(store.unread).toBe(2);
    expect(heard[0]).toEqual([{ list: true, count: true, fresh: [] }]);
    expect(heard[1]).toEqual(heard[0]);
    stop();
    store.markRead('N3');
    expect(heard.map((changes) => changes.length)).toEqual([2, 1]);
    first();
    expect(live.listeners.size).toBe(1);
    second();
    expect(live.listeners.size).toBe(0);
  });

  it('fetches as many as the one who shows the most needs, also when that one comes later', async () => {
    const all = [sent('N3', 5), sent('N2', 180), sent('N1', 60 * 30)];
    const calls = mockHub(ok(listOf(all.slice(0, 2), true)), ok(listOf(all)), ok(listOf(all.slice(0, 2), true)));
    const store = new Notifications();
    connect(store);
    await settle();
    expect(shown(store)).toBe('N3* N2*');
    const page = connect(store, { rows: ALL });
    await settle();
    expect(shown(store)).toBe('N3* N2* N1*');
    expect(calls).toEqual(['GET /api/v1/notifications?limit=30', 'GET /api/v1/notifications?limit=200']);
    // Nothing arrived: the older one was only not asked for before.
    page();
    await store.refresh();
    expect(calls.at(-1)).toBe('GET /api/v1/notifications?limit=30');
  });

  it('does not ask again when one who needs more comes and the list is whole, or during the first fetch', async () => {
    const whole = mockHub(ok(LIST));
    const store = new Notifications();
    connect(store);
    await settle();
    connect(store, { rows: ALL });
    await settle();
    expect(whole).toHaveLength(1);

    const calls = mockHub(ok(LIST), ok(LIST));
    const other = new Notifications();
    connect(other, { rows: ALL });
    connect(other);
    await settle();
    expect(calls).toEqual(['GET /api/v1/notifications?limit=200']);
  });

  it('asks again for one who comes back after the fetch for more had failed', async () => {
    const calls = mockHub(ok(listOf([sent('N3', 5)], true)), undefined, ok(LIST));
    const store = new Notifications();
    connect(store);
    await settle();
    const page = connect(store, { rows: ALL, shown: () => true });
    await settle();
    expect(store.failure).toMatchObject({ status: null });
    page();
    // At once, not only once the data is older than 30 s: the list there is holds the first ones only.
    connect(store, { rows: ALL, shown: () => true });
    await settle();
    expect(calls).toEqual([
      'GET /api/v1/notifications?limit=30',
      'GET /api/v1/notifications?limit=200',
      'GET /api/v1/notifications?limit=200',
    ]);
    expect(shown(store)).toBe('N3* N2* N1');
  });

  it('does not ask again for one who comes back to as many as it needs, also when there are more', async () => {
    const calls = mockHub(ok(listOf([sent('N3', 5)], true)), ok(listOf(LIST.notifications, true)));
    const store = new Notifications();
    connect(store);
    await settle();
    connect(store, { rows: ALL, shown: () => true })();
    await settle();
    // Left before the answer; it counts all the same.
    expect(shown(store)).toBe('N3* N2* N1');
    connect(store, { rows: ALL, shown: () => true });
    await settle();
    expect(calls).toHaveLength(2);
  });

  it.each([
    { does: 'keeps the list there is when the shorter one has more', more: true, rows: 'N3* N2* N1' },
    { does: 'takes the shorter one when it is whole', more: false, rows: 'N4* N3*' },
  ])('$does, for one who comes back during a fetch for fewer', async ({ more, rows }) => {
    const fewer = pending();
    const calls = mockHub(ok(listOf([sent('N3', 5)], true)), ok({ ...LIST, more: true }), fewer.response);
    const store = new Notifications();
    connect(store);
    await settle();
    const page = connect(store, { rows: ALL, shown: () => true });
    await settle();
    page();
    // Something new while only the number shows: a fetch for the first ones.
    count(3);
    connect(store, { rows: ALL, shown: () => true });
    expect(shown(store)).toBe('N3* N2* N1');
    fewer.answer(ok(listOf([sent('N4', 0), sent('N3', 5)], more)));
    await settle();
    // Then one for all of them, which fails here.
    expect(calls.slice(2)).toEqual(['GET /api/v1/notifications?limit=30', 'GET /api/v1/notifications?limit=200']);
    expect(store.failure).not.toBeNull();
    expect(shown(store)).toBe(rows);
    expect(newest(store.view, ALL)).not.toBeNull();
  });

  it('takes the list of a fetch for fewer if the one there is has too few rows as well', async () => {
    const fewer = pending();
    mockHub(ok(listOf([sent('N3', 5)], true)), fewer.response);
    const store = new Notifications();
    connect(store);
    await settle();
    void store.refresh();
    connect(store, { rows: ALL });
    fewer.answer(ok(listOf([sent('N4', 0), sent('N3', 5)], true)));
    await settle();
    // The one for all of them fails here.
    expect(store.failure).not.toBeNull();
    expect(shown(store)).toBe('N4* N3*');
  });

  it('asks again after a fetch under way that was for fewer', async () => {
    const { response, answer } = pending();
    const calls = mockHub(response, ok(LIST));
    const store = new Notifications();
    connect(store);
    connect(store, { rows: ALL });
    answer(ok(listOf([sent('N3', 5)], true)));
    await settle();
    expect(calls).toEqual(['GET /api/v1/notifications?limit=30', 'GET /api/v1/notifications?limit=200']);
    expect(shown(store)).toBe('N3* N2* N1');
  });

  it('shows the list there was to one who comes after a time without anyone, and fetches it again', async () => {
    const calls = mockHub(ok(LIST), ok(listOf([sent('N4', 0), ...LIST.notifications])), ok(LIST));
    const store = new Notifications();
    const changes: Change[] = [];
    store.listen((change) => changes.push(change));
    // Left again before the hub has answered: what happens after that answer goes unheard.
    connect(store)();
    await settle();
    expect(shown(store)).toBe('N3* N2* N1');
    const stop = connect(store);
    expect(shown(store)).toBe('N3* N2* N1');
    await settle();
    expect(calls).toHaveLength(2);
    expect(shown(store)).toBe('N4* N3* N2* N1');
    expect(changes.at(-1)?.fresh?.map((n) => n.id)).toEqual(['N4']);
    stop();
    connect(store);
    await settle();
    expect(calls).toHaveLength(3);
  });
});

describe('the live count', () => {
  it('fetches at once when it grows or someone shows the list, else it only marks it as out of date', async () => {
    const calls = mockHub(ok(LIST), ok(LIST), ok(LIST), ok(LIST));
    const store = new Notifications();
    let open = false;
    connect(store, { shown: () => open });
    await settle();
    count(1);
    await settle();
    expect(store.unread).toBe(1);
    expect(calls).toHaveLength(1);
    // Opened: now someone looks at it.
    store.freshen();
    await settle();
    expect(calls).toHaveLength(2);
    open = true;
    count(0);
    await settle();
    expect(calls).toHaveLength(3);
    open = false;
    count(3);
    await settle();
    expect(calls).toHaveLength(4);
  });

  it('marks every row as read with a count of none', async () => {
    mockHub(ok(LIST));
    const store = new Notifications();
    connect(store);
    await settle();
    count(0);
    expect(shown(store)).toBe('N3 N2 N1');
  });

  it('keeps a count that came during a fetch whose list says otherwise, and asks again', async () => {
    const [before, after] = [pending(), pending()];
    const calls = mockHub(ok(LIST), before.response, after.response);
    const store = new Notifications();
    connect(store);
    await settle();
    void store.refresh();
    // All of them read in another tab, after the hub had put this list together.
    count(0);
    before.answer(ok(LIST));
    await settle();
    expect(store.unread).toBe(0);
    expect(shown(store)).toBe('N3 N2 N1');
    expect(calls).toHaveLength(3);
    // Without another count meanwhile the list's number holds again.
    after.answer(ok(listOf([sent('N4', 0), ...LIST.notifications.map((n) => ({ ...n, read: true }))])));
    await settle();
    expect(store.unread).toBe(1);
    expect(shown(store)).toBe('N4* N3 N2 N1');
    expect(calls).toHaveLength(3);
  });

  it('leaves a list out of date that a count overtook, until the hub has answered again', async () => {
    const [same, other] = [pending(), pending()];
    const calls = mockHub(ok(LIST), same.response, ok(LIST), other.response, undefined, ok(LIST));
    const store = new Notifications();
    connect(store);
    await settle();
    void store.refresh();
    // The same number, but maybe of others: the next look asks, nothing else does.
    count(2);
    same.answer(ok(LIST));
    await settle();
    expect(calls).toHaveLength(2);
    store.freshen();
    await settle();
    expect(calls).toHaveLength(3);
    store.freshen();
    expect(calls).toHaveLength(3);
    // Another number: asked again at once, without an answer on the next look.
    void store.refresh();
    count(1);
    other.answer(ok(LIST));
    await settle();
    expect(calls).toHaveLength(5);
    expect(store.unread).toBe(1);
    store.freshen();
    await settle();
    expect(calls).toHaveLength(6);
    expect(store.unread).toBe(2);
  });

  it('tells what arrived: unread, not seen yet, and no older than the newest there was', async () => {
    const rows = LIST.notifications;
    mockHub(
      ok(LIST),
      ok(listOf([sent('N5', 1), sent('N4', 2, true), ...rows])),
      ok(listOf([sent('N5', 1), sent('N4', 2, true), ...rows, sent('N0', 60 * 40)])),
    );
    const store = new Notifications();
    const changes: Change[] = [];
    store.listen((change) => changes.push(change));
    connect(store);
    await settle();
    expect(changes.at(-1)?.fresh).toEqual([]);
    count(3);
    await settle();
    expect(changes.at(-1)?.fresh?.map((n) => n.id)).toEqual(['N5']);
    // An older one moves up as others are removed elsewhere: nothing new.
    count(4);
    await settle();
    expect(changes.at(-1)?.fresh).toEqual([]);
  });
});

describe('a new one at a full bell, where the oldest leaves for it', () => {
  /** The newest `rows` of a full bell. */
  const newestOf = (rows: number, unread: (row: number) => boolean) =>
    Array.from({ length: rows }, (_, i) => sent(`N${ALL - i}`, i + 1, !unread(i)));

  it.each([
    { bell: 'all of them unread', unread: ALL, list: newestOf(PAGE, () => true), asks: true },
    { bell: 'the oldest unread, newer ones read', unread: 150, list: newestOf(PAGE, (row) => row > 20), asks: true },
    // The number would have grown.
    { bell: 'the older ones read', unread: 3, list: newestOf(PAGE, (row) => row < 3), asks: false },
    { bell: 'none unread', unread: 0, list: newestOf(PAGE, () => false), asks: false },
    // The other places are taken by notifications of an app that is hidden: the list is all there is to see.
    { bell: 'three shown, the last unread', unread: 2, list: newestOf(3, (row) => row > 0), more: false, asks: true },
    { bell: 'three shown, the last read', unread: 2, list: newestOf(3, (row) => row < 2), more: false, asks: false },
  ])('is told though the number stays, if that may be: $bell', async ({ unread, list, more = true, asks }) => {
    const fresh = sent('NEW', 0);
    const calls = mockHub(ok({ ...listOf(list, more), unread }), ok({ ...listOf([fresh, ...list], more), unread }));
    const store = new Notifications();
    const arrived: string[] = [];
    store.listen((change) => arrived.push(...(change.fresh ?? []).map((n) => n.id)));
    connect(store);
    await settle();
    count(unread);
    await settle();
    expect(calls).toHaveLength(asks ? 2 : 1);
    expect(arrived).toEqual(asks ? ['NEW'] : []);
    expect(store.unread).toBe(unread);
  });

  it.each([
    { ends: 'in an unread one', rows: ALL, last: true, asks: true },
    { ends: 'in a read one', rows: ALL, last: false, asks: false },
    // One more has a place, hidden with its app.
    { ends: 'in an unread one, a row short of the full bell', rows: ALL - 1, last: true, asks: true },
  ])('is told after the page with all of them was left, if their list ends $ends', async ({ rows, last, asks }) => {
    const list = listOf(newestOf(rows, (row) => row === 0 || (last && row === rows - 1)));
    const calls = mockHub(ok(list), ok(list));
    const store = new Notifications();
    connect(store);
    connect(store, { rows: ALL })();
    await store.refresh();
    expect(store.view).toMatchObject({ more: false, items: { length: rows } });
    const before = calls.length;
    count(list.unread);
    await settle();
    expect(calls).toHaveLength(before + (asks ? 1 : 0));
  });
});

describe('a fetch that fails', () => {
  it('says why: the hub’s error, or no answer; and tries again', async () => {
    const error = { error: 'unavailable', message: 'down' };
    const calls = mockHub(new Response(JSON.stringify(error), { status: 503 }), undefined, ok(LIST));
    const store = new Notifications();
    connect(store);
    await settle();
    expect(store.view).toEqual({ kind: 'failed', status: 503, body: error });
    expect(store.failure).toEqual(store.view);
    await store.retry();
    expect(store.view).toEqual({ kind: 'failed', status: null, body: {} });
    const again = store.retry();
    expect(store.view).toEqual({ kind: 'loading' });
    await again;
    expect(calls).toHaveLength(3);
    expect(shown(store)).toBe('N3* N2* N1');
    expect(store.failure).toBeNull();
  });

  it('is an error too when the answer is no list', async () => {
    mockHub(new Response('<html>', { status: 200 }));
    const store = new Notifications();
    connect(store);
    await settle();
    expect(store.view).toEqual({ kind: 'failed', status: 200, body: {} });
  });

  it('keeps the list there is and says so', async () => {
    mockHub(ok(LIST), undefined, ok(LIST));
    const store = new Notifications();
    const changes: Change[] = [];
    store.listen((change) => changes.push(change));
    connect(store);
    await settle();
    await store.refresh();
    expect(shown(store)).toBe('N3* N2* N1');
    expect(store.failure).toMatchObject({ status: null });
    expect(changes.at(-1)).toEqual({});
    await store.refresh();
    expect(store.failure).toBeNull();
  });

  it.each([
    ['the page is shown again', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['the connection is back', () => dispatchEvent(new Event('online'))],
  ])('is made up for as soon as %s, and only once', async (_, happens) => {
    const calls = mockHub(ok(LIST), refused(), ok(LIST));
    const store = new Notifications();
    connect(store);
    await settle();
    // Fresh as the list is, nothing asks for another one.
    happens();
    await settle();
    expect(calls).toHaveLength(1);
    // The number grows, the list to it does not come.
    count(3);
    await settle();
    expect(calls).toHaveLength(2);
    happens();
    await settle();
    expect(calls).toHaveLength(3);
    expect(store.failure).toBeNull();
    happens();
    await settle();
    expect(calls).toHaveLength(3);
  });

  describe('while someone looks at the list', () => {
    const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW });
    });

    it('is followed by one more after a moment, which brings what the number counts already', async () => {
      const newer = listOf([sent('N4', 0), ...LIST.notifications]);
      const calls = mockHub(ok(LIST), refused(), ok(newer));
      const store = new Notifications();
      connect(store, { shown: () => true });
      await later(0);
      count(3);
      await later(ONCE_MORE_MS - 1);
      expect(shown(store)).toBe('N3* N2* N1');
      expect(calls).toHaveLength(2);
      await later(1);
      expect(calls).toHaveLength(3);
      expect(shown(store)).toBe('N4* N3* N2* N1');
    });

    it('is followed by no third one if that fails too, until the next count', async () => {
      const calls = mockHub(ok(LIST));
      const store = new Notifications();
      connect(store, { shown: () => true });
      await later(0);
      count(3);
      await later(20 * ONCE_MORE_MS);
      expect(calls).toHaveLength(3);
      count(4);
      await later(20 * ONCE_MORE_MS);
      expect(calls).toHaveLength(5);
    });

    it('waits for the next look when nobody looks any more by then, and is not needed after another one', async () => {
      const calls = mockHub(ok(LIST), refused(), refused(), ok(LIST));
      const store = new Notifications();
      let open = true;
      connect(store, { shown: () => open });
      await later(0);
      count(3);
      await later(0);
      open = false;
      await later(20 * ONCE_MORE_MS);
      expect(calls).toHaveLength(2);
      // Opened again: that asks, and fails; the next count comes before the one more.
      open = true;
      store.freshen();
      await later(ONCE_MORE_MS - 1);
      expect(calls).toHaveLength(3);
      count(2);
      await later(20 * ONCE_MORE_MS);
      expect(calls).toHaveLength(4);
      expect(shown(store)).toBe('N3* N2* N1');
    });

    it('is left to "Try again" where there is no list at all, and to the next account once it is another one', async () => {
      const calls = mockHub(refused(), ok(LIST), refused());
      const store = new Notifications();
      connect(store, { shown: () => true });
      await later(20 * ONCE_MORE_MS);
      expect(calls).toHaveLength(1);
      await store.retry();
      count(3);
      await later(0);
      expect(calls).toHaveLength(3);
      store.reset();
      await later(0);
      expect(calls).toHaveLength(4);
      await later(20 * ONCE_MORE_MS);
      expect(calls).toHaveLength(4);
    });
  });

  it('is none when the session is over: signed out, nothing unread', async () => {
    mockHub(ok(LIST), new Response(null, { status: 401 }));
    const store = new Notifications();
    connect(store);
    await settle();
    await store.refresh();
    expect(store.view).toEqual({ kind: 'signed-out' });
    expect(store.failure).toBeNull();
    expect(store.unread).toBe(0);
  });
});

describe('after an outage', () => {
  it('fetches the list again, unless one has come since or is on its way and comes', async () => {
    const [mine, other] = [pending(), pending()];
    const calls = mockHub(ok(LIST), ok(LIST), mine.response, other.response, ok(LIST));
    const store = new Notifications();
    connect(store);
    await settle();
    // The list is from before it.
    vi.setSystemTime(NOW + 1000);
    await store.recover(NOW + 500);
    expect(calls).toHaveLength(2);
    // One has come since.
    await store.recover(NOW + 500);
    expect(calls).toHaveLength(2);
    // The browser is back online: the bell fetches a list that old by itself.
    vi.setSystemTime(NOW + 60_000);
    dispatchEvent(new Event('online'));
    expect(calls).toHaveLength(3);
    let recovered = store.recover(NOW + 50_000);
    mine.answer(ok(LIST));
    await recovered;
    expect(calls).toHaveLength(3);
    // That fetch fails.
    vi.setSystemTime(NOW + 120_000);
    dispatchEvent(new Event('online'));
    recovered = store.recover(NOW + 110_000);
    other.answer(refused());
    await recovered;
    expect(calls).toHaveLength(5);
    expect(store.failure).toBeNull();
  });
});

describe('removing while something else is under way', () => {
  const removed = () => new Response(null, { status: 204 });

  /** The list, then these answers; everything after them gets none. */
  async function listed(...replies: Reply[]) {
    const calls = mockHub(ok(LIST), ...replies);
    const store = new Notifications();
    connect(store);
    await settle();
    return { calls, store };
  }

  it('leaves the row out of a list fetched before the hub removed it, and out of its number once', async () => {
    const removal = pending();
    const { calls, store } = await listed(removal.response, ok(LIST));
    void store.remove('N3');
    await store.refresh();
    expect(shown(store)).toBe('N2* N1');
    expect(store.unread).toBe(1);
    // Nothing to remove twice.
    void store.remove('N3');
    removal.answer(removed());
    await settle();
    expect(shown(store)).toBe('N2* N1');
    expect(store.unread).toBe(1);
    expect(calls).toEqual([
      'GET /api/v1/notifications?limit=30',
      'DELETE /api/v1/notifications/N3',
      'GET /api/v1/notifications?limit=30',
    ]);
  });

  it('puts it back from that list when the hub refuses', async () => {
    const removal = pending();
    const { store } = await listed(removal.response, ok(listOf([sent('N4', 1), ...LIST.notifications])));
    void store.remove('N3');
    await store.refresh();
    expect(shown(store)).toBe('N4* N2* N1');
    expect(store.unread).toBe(2);
    removal.answer(refused());
    await settle();
    expect(shown(store)).toBe('N4* N3* N2* N1');
    expect(store.unread).toBe(3);
  });

  it.each([
    { hub: 'still counts it', unread: 3 },
    { hub: 'has removed it already', unread: 2 },
  ])('takes it out of the number of a list that ends before it, if the hub $hub', async ({ unread }) => {
    const removal = pending();
    const store = new Notifications();
    const [first, second] = LIST.notifications as [object, object, object];
    const next = { notifications: [sent('N4', 0), first], more: true };
    const calls = mockHub(
      ok({ notifications: [first, second], unread: 2, more: true }),
      removal.response,
      ok({ ...next, unread }),
      ok({ ...next, unread: 2 }),
    );
    connect(store);
    await settle();
    void store.remove('N2');
    expect(store.unread).toBe(1);
    // N4 came and took the place of N2, the last one the list had.
    await store.refresh();
    expect(shown(store)).toBe('N4* N3*');
    expect(store.unread).toBe(2);
    // The list cannot tell which of the two it was: the hub is asked once it has answered.
    removal.answer(removed());
    await settle();
    expect(calls).toHaveLength(4);
    expect(store.unread).toBe(2);
  });

  it('counts it again when the hub refuses and the list ends before it', async () => {
    const removal = pending();
    const store = new Notifications();
    const [first, second] = LIST.notifications as [object, object, object];
    mockHub(
      ok({ notifications: [first, second], unread: 2, more: true }),
      removal.response,
      ok({ notifications: [sent('N4', 0), first], unread: 3, more: true }),
    );
    connect(store);
    await settle();
    void store.remove('N2');
    await store.refresh();
    expect(store.unread).toBe(2);
    removal.answer(refused());
    await settle();
    expect(shown(store)).toBe('N4* N3*');
    expect(store.unread).toBe(3);
  });

  it('leaves the number of a list that ends before it alone if it was read', async () => {
    const store = new Notifications();
    const first = sent('N3', 5);
    // Two unread ones more than the list has.
    mockHub(
      ok({ notifications: [first, sent('N2', 180, true)], unread: 3, more: true }),
      pending().response,
      ok({ notifications: [sent('N4', 0), first], unread: 4, more: true }),
    );
    connect(store);
    await settle();
    void store.remove('N2');
    await store.refresh();
    expect(shown(store)).toBe('N4* N3*');
    expect(store.unread).toBe(4);
  });

  it('believes the number of a list that goes further back than the row it no longer has', async () => {
    const removal = pending();
    const store = new Notifications();
    const [first, second] = LIST.notifications as [object, object, object];
    // Three unread ones more than the list has.
    mockHub(
      ok({ notifications: [first, second], unread: 5, more: true }),
      removal.response,
      ok({ notifications: [second, sent('N0', 60 * 40)], unread: 4, more: true }),
    );
    connect(store);
    await settle();
    void store.remove('N3');
    await store.refresh();
    expect(shown(store)).toBe('N2* N0*');
    expect(store.unread).toBe(4);
  });

  it.each([
    { order: 'the read first', readFirst: true },
    { order: 'the removal first', readFirst: false },
  ])('counts a row whose read fails only as long as it is there ($order)', async ({ readFirst }) => {
    for (const [gone, rows, unread] of [
      [true, 'N2* N1', 1],
      [false, 'N3* N2* N1', 2],
    ] as const) {
      const [read, removal] = [pending(), pending()];
      const { store } = await listed(read.response, removal.response);
      store.markRead('N3');
      void store.remove('N3');
      expect(store.unread).toBe(1);
      const answers = [() => read.answer(refused()), () => removal.answer(gone ? removed() : refused())];
      if (!readFirst) answers.reverse();
      answers[0]!();
      await settle();
      expect(store.unread).toBe(1);
      answers[1]!();
      await settle();
      expect(shown(store)).toBe(rows);
      expect(store.unread).toBe(unread);
    }
  });

  it.each([
    ['N3', 'N2'],
    ['N2', 'N3'],
  ] as const)('puts several back in their places, %s first', async (first, second) => {
    const removals = { N3: pending(), N2: pending() };
    const { store } = await listed(removals.N3.response, removals.N2.response);
    void store.remove('N3');
    void store.remove('N2');
    expect(shown(store)).toBe('N1');
    removals[first].answer(refused());
    await settle();
    expect(shown(store)).toBe(`${first}* N1`);
    removals[second].answer(refused());
    await settle();
    expect(shown(store)).toBe('N3* N2* N1');
    expect(store.unread).toBe(2);
  });
});

describe('a "Mark all as read" that fails', () => {
  it.each(['read', 'removal'])(
    'counts a row whose own %s failed meanwhile along with all it had taken',
    async (own) => {
      const [change, all] = [pending(), pending()];
      // Five unread ones, two of them in the list; nothing but the two changes is answered after it.
      mockHub(ok({ ...listOf(LIST.notifications, true), unread: 5 }), change.response, all.response);
      const store = new Notifications();
      connect(store);
      await settle();
      if (own === 'read') store.markRead('N3');
      else void store.remove('N3');
      void store.markAll();
      expect(store.unread).toBe(0);
      change.answer(refused());
      await settle();
      expect(store.unread).toBe(1);
      all.answer(refused());
      await settle();
      expect(shown(store)).toBe('N3* N2* N1');
      expect(store.unread).toBe(5);
    },
  );
});

describe('the session of the list', () => {
  /** What was sent with the requests. */
  const sentBodies = () => {
    const { calls } = vi.mocked(fetch).mock;
    return calls.flatMap(([, init]): unknown[] => (typeof init?.body === 'string' ? [JSON.parse(init.body)] : []));
  };

  it.each([
    { hub: 'names it', session: SESSION, named: { session: SESSION } },
    { hub: 'does not say', session: undefined, named: {} },
  ])('goes along with what is read in it, if the hub $hub', async ({ session, named }) => {
    mockHub(ok({ ...LIST, session }), ok({ unread: 1 }), ok({ unread: 0 }));
    const store = new Notifications();
    connect(store);
    await settle();
    store.markRead('N3');
    await settle();
    await store.markAll();
    expect(sentBodies()).toEqual([
      { ids: ['N3'], ...named },
      { all: true, ...named },
    ]);
  });

  it.each([
    { what: 'one', read: (store: InstanceType<typeof Notifications>) => store.markRead('N3') },
    { what: 'all', read: (store: InstanceType<typeof Notifications>) => void store.markAll() },
  ])('keeps $what read from another account signed in since, and shows that one’s', async ({ read }) => {
    const theirs = pending();
    const mismatch = new Response(JSON.stringify({ error: 'session_mismatch' }), { status: 409 });
    const calls = mockHub(ok(LIST), mismatch, theirs.response, ok({ unread: 0 }));
    const store = new Notifications();
    connect(store);
    await settle();
    read(store);
    await settle();
    // Taken back, and asked anew.
    expect(shown(store)).toBe('N3* N2* N1');
    expect(store.unread).toBe(2);
    expect(calls.slice(1)).toEqual([`POST ${READ_URL}`, `GET /api/v1/notifications?limit=${PAGE}`]);
    theirs.answer(ok({ ...listOf([sent('M1', 1)]), session: 'S2' }));
    await settle();
    expect(shown(store)).toBe('M1*');
    await store.markAll();
    expect(sentBodies().at(-1)).toEqual({ all: true, session: 'S2' });
    expect(shown(store)).toBe('M1');
  });
});

describe('the account of the list', () => {
  /** The requests, each with the account it names. */
  const named = () =>
    vi
      .mocked(fetch)
      .mock.calls.map(([, init]) => (init?.headers as Record<string, string | undefined>)['X-Roedy-Account']);
  const mismatch = () => new Response(JSON.stringify({ error: 'account_mismatch' }), { status: 409 });
  const theirs = () => ok({ ...listOf([sent('M1', 1)]), session: 'S2', account: '02K' });
  type Store = InstanceType<typeof Notifications>;

  it('is named in everything that is sent once the hub has said whose it is', async () => {
    mockHub(ok(LIST), ok({ unread: 1 }), new Response(null, { status: 204 }), ok(LIST));
    const store = new Notifications();
    connect(store);
    await settle();
    store.markRead('N3');
    await settle();
    await store.remove('N1');
    await store.refresh();
    expect(named()).toEqual([undefined, ACCOUNT, ACCOUNT, ACCOUNT]);
    // A hub that does not say gets the requests without it.
    mockHub(ok({ ...LIST, account: undefined }), ok({ ...LIST, account: undefined }));
    const other = new Notifications();
    connect(other);
    await settle();
    await other.refresh();
    expect(named()).toEqual([undefined, undefined]);
  });

  it.each<[string, (store: Store) => unknown]>([
    ['reading one', (store) => store.markRead('N3')],
    ['reading all', (store) => store.markAll()],
    ['a removal', (store) => store.remove('N3')],
    ['a new look', (store) => store.refresh()],
  ])('gives way to that of someone else who has signed in: found by %s', async (_, ask) => {
    const anew = pending();
    const calls = mockHub(ok(LIST), mismatch(), anew.response);
    const store = new Notifications();
    const told = vi.fn();
    const stop = onReplaced(told);
    leave.push(stop);
    const changes: Change[] = [];
    connect(store);
    await settle();
    store.listen((change) => changes.push(change));
    await ask(store);
    await settle();
    // Nothing of it is left, and whose the next list is only that one says.
    expect([shown(store), store.unread, store.failure]).toEqual(['loading', 0, null]);
    expect(calls.slice(2)).toEqual([`GET /api/v1/notifications?limit=${PAGE}`]);
    expect(named()).toEqual([undefined, ACCOUNT, undefined]);
    expect(told.mock.calls).toEqual([[ACCOUNT]]);
    anew.answer(theirs());
    await settle();
    expect([shown(store), store.unread, calls.length]).toEqual(['M1*', 1, 3]);
    // They are not announced as new.
    expect(changes.at(-1)?.fresh).toEqual([]);
  });

  it('gives way also when another part of the frame finds out, but only for its own account', async () => {
    const calls = mockHub(ok(LIST), theirs());
    const store = new Notifications();
    const stop = connect(store);
    await settle();
    replaced('03L');
    await settle();
    expect([shown(store), calls.length]).toEqual(['N3* N2* N1', 1]);
    replaced(ACCOUNT);
    await settle();
    expect([shown(store), calls.length]).toEqual(['M1*', 2]);
    // Nobody is there to show them any more.
    stop();
    replaced('02K');
    await settle();
    expect([shown(store), calls.length]).toEqual(['M1*', 2]);
  });
});

describe('reset', () => {
  it('forgets everything and fetches anew for who is there', async () => {
    const calls = mockHub(ok(LIST), ok(listOf([sent('M1', 1)])));
    const store = new Notifications();
    const changes: Change[] = [];
    store.listen((change) => changes.push(change));
    connect(store);
    await settle();
    store.reset();
    expect(store.view).toEqual({ kind: 'loading' });
    expect(store.unread).toBe(0);
    expect(changes.at(-1)).toEqual({ list: true, count: true });
    await settle();
    expect(calls).toHaveLength(2);
    expect(shown(store)).toBe('M1*');
    // Another account's: nothing that has just arrived.
    expect(changes.at(-1)?.fresh).toEqual([]);
  });

  it('asks for nothing when nobody is there any more', async () => {
    const calls = mockHub(ok(LIST));
    const store = new Notifications();
    const stop = connect(store);
    await settle();
    store.reset();
    stop();
    await settle();
    expect(calls).toHaveLength(1);
  });

  it('drops the answers to what was asked before it', async () => {
    const [list, read, removed] = [pending(), pending(), pending()];
    const calls = mockHub(ok(LIST), read.response, removed.response, list.response, ok(listOf([sent('M1', 1)])));
    const store = new Notifications();
    connect(store);
    await settle();
    store.markRead('N3');
    void store.remove('N2');
    void store.refresh();
    store.reset();
    await settle();
    expect(shown(store)).toBe('M1*');
    list.answer(ok(LIST));
    read.answer(ok({ unread: 7 }));
    removed.answer(new Response(null, { status: 500 }));
    await settle();
    expect(calls).toEqual([
      'GET /api/v1/notifications?limit=30',
      `POST ${READ_URL}`,
      'DELETE /api/v1/notifications/N2',
      'GET /api/v1/notifications?limit=30',
      'GET /api/v1/notifications?limit=30',
    ]);
    expect(shown(store)).toBe('M1*');
    expect(store.unread).toBe(1);
  });
});
