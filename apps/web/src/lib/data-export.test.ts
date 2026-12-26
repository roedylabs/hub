import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { DataExport, type DataCopy } from '#lib/data-export.svelte.ts';
import { downloadBlob } from '#lib/download.ts';
import { READ_TIMEOUT_MS } from '#lib/profile.svelte.ts';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';

vi.mock('#lib/download.ts', () => ({ downloadBlob: vi.fn(() => true) }));

const OWNER = '01JUSER';
const PREPARING = { state: 'preparing', requested_at: '2026-12-02T09:00:00.000Z' } as const satisfies DataCopy;
const READY = {
  state: 'ready',
  requested_at: '2026-12-02T09:00:00.000Z',
  ready_at: '2026-12-02T09:00:02.000Z',
  expires_at: '2026-12-09T09:00:02.000Z',
  file: 'roedy-hub-alex-example.zip',
  size: 2_400_000,
} as const satisfies DataCopy;

const READ = 'GET auth/me/export';
const REQUEST = 'POST auth/me/export';
const REMOVE = 'DELETE auth/me/export';
const DOWNLOAD = 'GET auth/me/export/download';

type Answer = { status?: number; body?: unknown; raw?: string };
const is = (copy: DataCopy | null, status = 200): Answer => ({ status, body: { export: copy } });
const FAILED: Answer = { status: 500, body: { error: 'internal' } };
const SIGNED_OUT: Answer = { status: 401, body: { error: 'unauthorized' } };
const OTHER_ACCOUNT: Answer = { status: 409, body: { error: 'account_mismatch' } };
const NOT_FOUND: Answer = { status: 404, body: { error: 'not_found' } };
const FILE: Answer = { raw: 'PK' };
/** No answer at all. Only to this request if the hub answers when it is asked, else the connection is lost. */
const UNANSWERED = () => Promise.reject(new TypeError('Failed to fetch'));
const hubIsThere = () => ({ [ASKED]: [{ body: {} }] });

/** An answer that only arrives with `release()`. */
function later(answer: Answer) {
  let release = () => {};
  const reply = () =>
    new Promise<Answer>((resolve) => {
      release = () => resolve(answer);
    });
  return { reply, release: () => release() };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Each reload of the session's account ends with `done()`, the oldest first or the newest; every other one fails. */
function reloading() {
  const ends: (() => void)[] = [];
  let count = 0;
  const refresh = vi.spyOn(session, 'refreshUser').mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        ends.push(count++ % 2 ? () => reject(new Error('offline')) : resolve);
      }),
  );
  const done = async (which: 'oldest' | 'newest' = 'oldest') => {
    (which === 'oldest' ? ends.shift() : ends.pop())?.();
    await settle();
  };
  return { refresh, done };
}

/** The copy of `OWNER` as its first read finds it, and the requests from then on. */
async function shown(copy: DataCopy | null, routes: Parameters<typeof mockApi>[0] = {}) {
  const { [READ]: reads = [], ...rest } = routes;
  const { calls } = mockApi({ [READ]: [is(copy), ...reads], ...rest });
  const exp = new DataExport(OWNER);
  await exp.read();
  expect(exp.copy).toEqual(copy);
  calls.length = 0;
  return { exp, calls };
}

const sent = (calls: ReturnType<typeof mockApi>['calls']) => calls.map((c) => `${c.method} ${c.path}`);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(downloadBlob).mockReset().mockReturnValue(true);
  ui.toasts.dismiss();
});

describe('reading the state of the copy', () => {
  it('knows nothing until the server has answered', async () => {
    for (const copy of [null, PREPARING, READY]) {
      const answer = later(is(copy));
      const { calls } = mockApi({ [READ]: [answer.reply] });
      const exp = new DataExport(OWNER);
      const read = exp.read();
      expect([exp.copy, exp.reading, exp.failed]).toEqual([undefined, true, false]);
      answer.release();
      await read;
      expect([exp.copy, exp.reading, exp.failed]).toEqual([copy, false, false]);
      expect(sent(calls)).toEqual([READ]);
      // There when the page opened: nothing to announce.
      expect(ui.toast).toBeNull();
    }
  });

  it('says that it failed only while nothing is known, and never with a toast', async () => {
    mockApi({ [READ]: [FAILED, is(PREPARING), FAILED] });
    const exp = new DataExport(OWNER);
    await exp.read();
    expect([exp.copy, exp.failed]).toEqual([undefined, true]);
    const again = exp.read();
    // The failure stays until there is something else to show.
    expect([exp.reading, exp.failed]).toEqual([true, true]);
    await again;
    expect([exp.copy, exp.failed]).toEqual([PREPARING, false]);
    await exp.read();
    expect([exp.copy, exp.failed]).toEqual([PREPARING, false]);
    // No answer at all.
    await exp.read();
    expect([exp.copy, exp.failed, exp.reading]).toEqual([PREPARING, false, false]);
    expect(ui.toast).toBeNull();
  });

  it('reloads the session once it has ended', async () => {
    const refresh = vi.spyOn(session, 'refreshUser').mockRejectedValue(new Error('offline'));
    const { exp } = await shown(PREPARING, { [READ]: [SIGNED_OUT] });
    await exp.read();
    expect(refresh).toHaveBeenCalledOnce();
    expect(exp.copy).toEqual(PREPARING);
    expect(ui.toast).toBeNull();
  });

  it('asks once at a time', async () => {
    const answer = later(is(null));
    const { calls } = mockApi({ [READ]: [answer.reply] });
    const exp = new DataExport(OWNER);
    const read = exp.read();
    await exp.read();
    expect(sent(calls)).toEqual([READ]);
    answer.release();
    await read;
    expect(exp.copy).toBeNull();
  });

  it('gives up on a read that stalls, so that the next one can ask again', async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        // Only the read stalls: anything else the app asks the hub meanwhile gets an answer.
        if (!url.endsWith('/auth/me/export')) return Promise.resolve(new Response('{}'));
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
        });
      }),
    );
    const exp = new DataExport(OWNER);
    const read = exp.read();
    await settle();
    expect([exp.reading, exp.failed]).toEqual([true, false]);
    deadline.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    await Promise.race([read, settle()]);
    expect(timeout).toHaveBeenCalledWith(READ_TIMEOUT_MS);
    expect([exp.reading, exp.failed]).toEqual([false, true]);
    timeout.mockRestore();
    mockApi({ [READ]: [is(READY)] });
    await exp.read();
    expect([exp.copy, exp.failed]).toEqual([READY, false]);
  });

  it('announces a copy that is ready only where it was being prepared before', async () => {
    const { exp } = await shown(PREPARING, { [READ]: [is(PREPARING), is(READY), is(READY), is(null)] });
    await exp.read();
    expect(ui.toast).toBeNull();
    await exp.read();
    expect(exp.copy).toEqual(READY);
    expect(ui.toast).toMatchObject({ text: 'Your copy is ready', icon: 'ti-circle-check', error: false });
    ui.toasts.dismiss();
    await exp.read();
    // Deleted on another device.
    await exp.read();
    expect(exp.copy).toBeNull();
    expect(ui.toast).toBeNull();
  });

  it('says nothing when the copy was canceled elsewhere', async () => {
    const { exp } = await shown(PREPARING, { [READ]: [is(null)] });
    await exp.read();
    expect(exp.copy).toBeNull();
    expect(ui.toast).toBeNull();
  });
});

describe('requesting a copy', () => {
  it('names the account, and shows the copy being prepared once the server says so', async () => {
    // 202 for a new one, 200 for one that is being prepared already (requested on another device).
    for (const status of [202, 200]) {
      const answer = later(is(PREPARING, status));
      const { exp, calls } = await shown(null, { [REQUEST]: [answer.reply] });
      const request = exp.request();
      expect([exp.copy, exp.busy]).toEqual([null, 'request']);
      expect(ui.toast).toBeNull();
      answer.release();
      await request;
      expect([exp.copy, exp.busy]).toEqual([PREPARING, null]);
      expect(calls.map((c) => c.body)).toEqual([{ id: OWNER }]);
      expect(ui.toast).toMatchObject({ text: 'Preparing your copy', icon: 'ti-hourglass', error: false });
      ui.toasts.dismiss();
    }
  });

  it('names the wait after too many, and leaves everything as it is', async () => {
    const { exp } = await shown(null, {
      [REQUEST]: [{ status: 429, body: { error: 'rate_limited', retry_after: 1800 } }],
    });
    await exp.request();
    expect([exp.copy, exp.busy]).toEqual([null, null]);
    expect(ui.toast).toMatchObject({ text: 'Too many requests. Try again in 30 minutes.', error: true });
  });

  it('asks for none unless the server said that there is none: it would replace the one there is', async () => {
    const { calls } = mockApi({ [READ]: [FAILED] });
    const unknown = new DataExport(OWNER);
    await unknown.request();
    await unknown.read();
    await unknown.request();
    expect(sent(calls)).toEqual([READ]);
    for (const copy of [PREPARING, READY]) {
      const known = await shown(copy);
      await known.exp.request();
      expect(known.calls).toEqual([]);
    }
  });
});

describe('canceling and deleting', () => {
  it('names the account, and says what was there when it was clicked', async () => {
    for (const [copy, text, icon] of [
      [PREPARING, 'Request canceled', undefined],
      [READY, 'Copy deleted', 'ti-trash'],
    ] as const) {
      const answer = later(is(null));
      const { exp, calls } = await shown(copy, { [REMOVE]: [answer.reply] });
      const remove = exp.remove();
      expect([exp.copy, exp.busy]).toEqual([copy, 'remove']);
      expect(ui.toast).toBeNull();
      answer.release();
      await remove;
      expect([exp.copy, exp.busy]).toEqual([null, null]);
      expect(calls.map((c) => c.body)).toEqual([{ id: OWNER }]);
      expect([ui.toast?.text, ui.toast?.icon, ui.toast?.error]).toEqual([text, icon, false]);
      ui.toasts.dismiss();
    }
  });

  it('sends nothing without a copy', async () => {
    const { exp, calls } = await shown(null);
    await exp.remove();
    expect(calls).toEqual([]);
  });
});

describe('downloading', () => {
  it('offers the file under its name, and keeps the copy', async () => {
    const answer = later(FILE);
    const { exp, calls } = await shown(READY, { [DOWNLOAD]: [answer.reply] });
    const download = exp.download();
    expect(exp.busy).toBe('download');
    expect(downloadBlob).not.toHaveBeenCalled();
    answer.release();
    await download;
    expect(sent(calls)).toEqual([DOWNLOAD]);
    expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(READY.file, expect.any(Blob));
    expect(await vi.mocked(downloadBlob).mock.calls[0]?.[1].text()).toBe('PK');
    expect(ui.toast).toMatchObject({ text: `${READY.file} downloaded`, icon: 'ti-download', error: false });
    expect([exp.copy, exp.busy]).toEqual([READY, null]);
  });

  it('says so when the browser cannot save it', async () => {
    vi.mocked(downloadBlob).mockReturnValue(false);
    const { exp } = await shown(READY, { [DOWNLOAD]: [FILE] });
    await exp.download();
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
  });

  it('says that the copy is gone, then shows what there is now', async () => {
    const now = later(is(null));
    const { exp, calls } = await shown(READY, { [DOWNLOAD]: [NOT_FOUND], [READ]: [now.reply] });
    const download = exp.download();
    await vi.waitFor(() => expect(exp.reading).toBe(true));
    expect(ui.toast).toMatchObject({ text: 'This copy no longer exists.', error: true });
    expect([exp.copy, exp.busy]).toEqual([READY, null]);
    now.release();
    await download;
    expect(exp.copy).toBeNull();
    expect(sent(calls)).toEqual([DOWNLOAD, READ]);
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it('asks anew when a read from before the copy was gone is still on its way', async () => {
    const old = later(is(READY));
    const { exp, calls } = await shown(READY, { [READ]: [old.reply, is(null)], [DOWNLOAD]: [NOT_FOUND] });
    const read = exp.read();
    await exp.download();
    expect(ui.toast).toMatchObject({ text: 'This copy no longer exists.', error: true });
    expect(sent(calls)).toEqual([READ, DOWNLOAD]);
    old.release();
    await read;
    expect(exp.copy).toBeNull();
    expect(sent(calls)).toEqual([READ, DOWNLOAD, READ]);
  });

  it('sends nothing unless a copy is ready', async () => {
    for (const copy of [null, PREPARING]) {
      const { exp, calls } = await shown(copy);
      await exp.download();
      expect(calls).toEqual([]);
    }
  });
});

describe('while something is on its way', () => {
  it('takes no other click and asks for nothing', async () => {
    for (const [copy, first, route, answer] of [
      [null, 'request', REQUEST, is(PREPARING, 202)],
      [PREPARING, 'remove', REMOVE, is(null)],
      [READY, 'remove', REMOVE, is(null)],
      [READY, 'download', DOWNLOAD, FILE],
    ] as const) {
      const slow = later(answer);
      const { exp, calls } = await shown(copy, { [route]: [slow.reply] });
      const run = exp[first]();
      await Promise.all([exp.request(), exp.remove(), exp.download()]);
      expect(sent(calls)).toEqual([route]);
      slow.release();
      await run;
      expect(exp.busy).toBeNull();
      expect(sent(calls)).toEqual([route]);
    }
  });

  it('reads once a click is through, unless its answer named the state', async () => {
    for (const [copy, click, route, answer, follows] of [
      [null, 'request', REQUEST, is(PREPARING, 202), false],
      [PREPARING, 'remove', REMOVE, is(null), false],
      [READY, 'remove', REMOVE, is(null), false],
      [null, 'request', REQUEST, FAILED, true],
      [PREPARING, 'remove', REMOVE, FAILED, true],
      [READY, 'remove', REMOVE, FAILED, true],
      [READY, 'download', DOWNLOAD, FAILED, true],
      [READY, 'download', DOWNLOAD, FILE, true],
    ] as const) {
      const now = { ...PREPARING, requested_at: '2026-12-03T09:00:00.000Z' };
      const slow = later(answer);
      const { exp, calls } = await shown(copy, { [route]: [slow.reply], [READ]: [is(now)] });
      const run = exp[click]();
      // The connection is back.
      await exp.read();
      expect(sent(calls)).toEqual([route]);
      slow.release();
      await run;
      expect(sent(calls)).toEqual(follows ? [route, READ] : [route]);
      if (follows) expect(exp.copy).toEqual(now);
      ui.toasts.dismiss();
    }
  });

  it('reads again when a click has failed that an answer was dropped for', async () => {
    const read = later(is(null));
    const click = later(FAILED);
    const { exp, calls } = await shown(READY, { [READ]: [read.reply, is(null)], [REMOVE]: [click.reply] });
    const both = [exp.read(), exp.remove()];
    read.release();
    await settle();
    expect(exp.copy).toEqual(READY);
    click.release();
    await Promise.all(both);
    expect(exp.copy).toBeNull();
    expect(sent(calls)).toEqual([READ, REMOVE, READ]);
  });

  it('drops the answer to a read that began before, whichever comes first', async () => {
    for (const readFirst of [true, false]) {
      for (const [copy, first, route, answer, old] of [
        [null, 'request', REQUEST, PREPARING, null],
        [PREPARING, 'remove', REMOVE, null, READY],
      ] as const) {
        const read = later(is(old));
        const click = later(is(answer));
        const { exp, calls } = await shown(copy, { [READ]: [read.reply], [route]: [click.reply] });
        const both = [exp.read(), exp[first]()];
        if (readFirst) {
          read.release();
          await settle();
          // Nothing of it shows, not even until the click has its answer.
          expect(exp.copy).toEqual(copy);
          expect(ui.toast).toBeNull();
        }
        click.release();
        await settle();
        read.release();
        await Promise.all(both);
        expect(exp.copy).toEqual(answer);
        expect(ui.toast?.text).toBe(first === 'request' ? 'Preparing your copy' : 'Request canceled');
        expect(sent(calls)).toEqual([READ, route]);
        ui.toasts.dismiss();
      }
    }
  });

  it('drops it as well when two clicks have brought back the state it began with', async () => {
    const old = later(is(READY));
    const { exp, calls } = await shown(null, {
      [READ]: [old.reply],
      [REQUEST]: [is(PREPARING, 202)],
      [REMOVE]: [is(null)],
    });
    const read = exp.read();
    await exp.request();
    await exp.remove();
    old.release();
    await read;
    expect(exp.copy).toBeNull();
    expect(ui.toast?.text).toBe('Request canceled');
    expect(sent(calls)).toEqual([READ, REQUEST, REMOVE]);
  });
});

describe('when it fails', () => {
  const CLICKS = [
    [null, 'request', REQUEST],
    [PREPARING, 'remove', REMOVE],
    [READY, 'remove', REMOVE],
    [READY, 'download', DOWNLOAD],
  ] as const;

  it('says so and leaves the copy as it is', async () => {
    for (const [copy, click, route] of CLICKS) {
      // An answer that says no, and none at all: with the connection lost, or only to this request.
      for (const [answer, hub, text] of [
        [FAILED, {}, 'That didn’t work. Please try again.'],
        [UNANSWERED, {}, 'No connection. Please try again.'],
        [UNANSWERED, hubIsThere(), 'That didn’t work. Please try again.'],
      ] as const) {
        // A download is tried a second time while the hub is there.
        const { exp } = await shown(copy, { [route]: [answer, answer], [READ]: [is(copy)], ...hub });
        await exp[click]();
        expect(ui.toast).toMatchObject({ text, error: true });
        expect([exp.copy, exp.busy, exp.failed]).toEqual([copy, null, false]);
        ui.toasts.dismiss();
      }
    }
  });

  it('reads the state once after a click whose answer alone got lost: it may have arrived all the same', async () => {
    for (const [copy, click, route, read, now] of [
      [null, 'request', REQUEST, is(PREPARING), PREPARING],
      [PREPARING, 'remove', REMOVE, is(null), null],
      [READY, 'remove', REMOVE, is(null), null],
      // Only once, also when that fails.
      [READY, 'remove', REMOVE, FAILED, READY],
    ] as const) {
      const { exp, calls } = await shown(copy, { [route]: [UNANSWERED], [READ]: [read], ...hubIsThere() });
      await exp[click]();
      expect(sent(calls)).toEqual([route, READ]);
      expect(exp.copy).toEqual(now);
      expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
      ui.toasts.dismiss();
    }
    // A download changes nothing: only the request itself goes out once more.
    const { exp, calls } = await shown(READY, { [DOWNLOAD]: [UNANSWERED, UNANSWERED], ...hubIsThere() });
    await exp.download();
    expect(sent(calls)).toEqual([DOWNLOAD, DOWNLOAD]);
  });

  it('reads it anew then when a read from before the click is still on its way', async () => {
    const old = later(is(READY));
    const { exp, calls } = await shown(READY, {
      [READ]: [old.reply, is(null)],
      [REMOVE]: [UNANSWERED],
      ...hubIsThere(),
    });
    const read = exp.read();
    await exp.remove();
    expect(sent(calls)).toEqual([READ, REMOVE]);
    old.release();
    await read;
    expect(exp.copy).toBeNull();
    expect(sent(calls)).toEqual([READ, REMOVE, READ]);
  });

  it('reads nothing after an answer that says no, nor with the connection lost: its return does that', async () => {
    for (const [copy, click, route] of CLICKS) {
      for (const answer of [FAILED, UNANSWERED]) {
        const { exp, calls } = await shown(copy, { [route]: [answer] });
        await exp[click]();
        expect(sent(calls)).toEqual([route]);
        ui.toasts.dismiss();
      }
    }
  });

  it('leaves it to the session when that has ended or belongs to another account', async () => {
    const { refresh, done } = reloading();
    for (const [copy, click, route] of CLICKS) {
      for (const answer of click === 'download' ? [SIGNED_OUT] : [SIGNED_OUT, OTHER_ACCOUNT]) {
        const { exp, calls } = await shown(copy, { [route]: [answer], [READ]: [is(PREPARING)] });
        await exp[click]();
        expect(refresh).toHaveBeenCalledOnce();
        expect(ui.toast).toBeNull();
        expect([exp.copy, exp.busy]).toEqual([copy, null]);
        // Until it is known who is signed in, a read could name another account's copy.
        await exp.read();
        expect(sent(calls)).toEqual([route]);
        // Still the same account: what was due follows.
        await done();
        expect(sent(calls)).toEqual([route, READ]);
        expect(exp.copy).toEqual(PREPARING);
        refresh.mockClear();
      }
    }
  });

  it('reads nothing either once a read says that the session has ended, whichever ends first', async () => {
    const { refresh, done } = reloading();
    for (const readFirst of [true, false]) {
      const read = later(SIGNED_OUT);
      const click = later(NOT_FOUND);
      const { exp, calls } = await shown(READY, { [READ]: [read.reply, is(null)], [DOWNLOAD]: [click.reply] });
      const both = [exp.read(), exp.download()];
      for (const { release } of readFirst ? [read, click] : [click, read]) {
        release();
        await settle();
      }
      await Promise.all(both);
      expect(refresh).toHaveBeenCalledOnce();
      expect(sent(calls)).toEqual([READ, DOWNLOAD]);
      expect(exp.copy).toEqual(READY);
      await done();
      expect(sent(calls)).toEqual([READ, DOWNLOAD, READ]);
      expect(exp.copy).toBeNull();
      refresh.mockClear();
    }
  });

  it('waits for the last one when the session is being reloaded more than once', async () => {
    const { refresh, done } = reloading();
    const { exp, calls } = await shown(READY, { [REMOVE]: [OTHER_ACCOUNT, SIGNED_OUT], [READ]: [is(null)] });
    await exp.remove();
    await exp.remove();
    await exp.read();
    expect(refresh).toHaveBeenCalledTimes(2);
    await done();
    expect(sent(calls)).toEqual([REMOVE, REMOVE]);
    await done();
    expect(sent(calls)).toEqual([REMOVE, REMOVE, READ]);
  });

  it('waits for the newest one only: what an older one says no longer counts', async () => {
    const { done } = reloading();
    const { exp, calls } = await shown(READY, { [REMOVE]: [OTHER_ACCOUNT, SIGNED_OUT], [READ]: [is(null), is(null)] });
    await exp.remove();
    await exp.remove();
    await exp.read();
    expect(sent(calls)).toEqual([REMOVE, REMOVE]);
    await done('newest');
    expect(sent(calls)).toEqual([REMOVE, REMOVE, READ]);
    await done();
    expect(sent(calls)).toEqual([REMOVE, REMOVE, READ]);
  });

  it('waits for it no longer than a read may take: one that stalls must not hold the card', async () => {
    const refresh = vi.spyOn(session, 'refreshUser').mockReturnValue(new Promise(() => {}));
    const { exp, calls } = await shown(READY, { [REMOVE]: [OTHER_ACCOUNT], [READ]: [is(null)] });
    vi.useFakeTimers();
    await exp.remove();
    await exp.read();
    expect(refresh).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
    expect(sent(calls)).toEqual([REMOVE]);
    // What was due follows.
    await vi.advanceTimersByTimeAsync(1);
    expect(sent(calls)).toEqual([REMOVE, READ]);
    expect(exp.copy).toBeNull();
  });

  it('takes the answer to a click meanwhile: the server gives it only to the account that the click names', async () => {
    const { refresh, done } = reloading();
    const click = later(is(null));
    const { exp, calls } = await shown(READY, { [READ]: [SIGNED_OUT], [REMOVE]: [click.reply] });
    const both = [exp.read(), exp.remove()];
    await settle();
    expect(refresh).toHaveBeenCalledOnce();
    click.release();
    await Promise.all(both);
    expect(exp.copy).toBeNull();
    expect(ui.toast?.text).toBe('Copy deleted');
    await done();
    expect(sent(calls)).toEqual([READ, REMOVE]);
  });

  it('drops the answer to a read that arrives before it is known who is signed in', async () => {
    const { done } = reloading();
    const read = later(is(READY));
    const { exp, calls } = await shown(PREPARING, { [READ]: [read.reply, is(null)], [REMOVE]: [OTHER_ACCOUNT] });
    const reading = exp.read();
    await exp.remove();
    read.release();
    await reading;
    expect(exp.copy).toEqual(PREPARING);
    expect(ui.toast).toBeNull();
    expect(sent(calls)).toEqual([READ, REMOVE]);
    await done();
    expect(sent(calls)).toEqual([READ, REMOVE, READ]);
    expect(exp.copy).toBeNull();
  });
});

describe('after `dispose`', () => {
  it('writes nothing, saves no file and says nothing, whatever still arrives', async () => {
    // A late 401 of the account before would drop the new sign-in's request for the session.
    const refresh = vi.spyOn(session, 'refreshUser').mockResolvedValue(undefined);
    for (const [copy, call, route, answers] of [
      [PREPARING, 'read', READ, [is(READY), FAILED, SIGNED_OUT]],
      [null, 'request', REQUEST, [is(PREPARING, 202), FAILED, SIGNED_OUT, OTHER_ACCOUNT]],
      [READY, 'remove', REMOVE, [is(null), FAILED, SIGNED_OUT, OTHER_ACCOUNT]],
      [READY, 'download', DOWNLOAD, [FILE, FAILED, SIGNED_OUT, NOT_FOUND]],
    ] as const) {
      for (const answer of answers) {
        const slow = later(answer);
        const { exp, calls } = await shown(copy, { [route]: [slow.reply] });
        const run = exp[call]();
        // One more that is due, and would follow a click.
        await exp.read();
        exp.dispose();
        slow.release();
        await run;
        expect(exp.copy).toEqual(copy);
        expect(exp.failed).toBe(false);
        expect(sent(calls)).toEqual([route]);
      }
    }
    expect(refresh).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(ui.toast).toBeNull();
  });

  it('sends nothing anymore', async () => {
    const { exp, calls } = await shown(READY);
    exp.dispose();
    await Promise.all([exp.read(), exp.remove(), exp.download()]);
    expect(calls).toEqual([]);
  });
});
