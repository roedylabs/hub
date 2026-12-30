// Taken over in part from Roedy Mail (`apps/web/src/lib/email-confirm.test.ts`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { sessionOf } from '#lib/test/session.ts';
import { EmailConfirmFlow } from '#lib/email-confirm.svelte.ts';

const ME = sessionOf({ id: 'u0', email: 'alex@example.com', name: 'Alex Example' }).user;
const TOKEN = 'a'.repeat(64);
const VALID = { state: 'valid', email: 'new@example.com', own_session: true, current_email: 'alex@example.com' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  session.user = null;
  prefs.reset();
});

type Routes = Parameters<typeof mockApi>[0];

/** The flow with the hooks the page sets, the link opened. */
async function opened(routes: Routes) {
  const api = mockApi(routes);
  const flow = new EmailConfirmFlow();
  const hooks = { offline: vi.fn(), result: vi.fn(), refused: vi.fn() };
  flow.onoffline = hooks.offline;
  flow.onresult = hooks.result;
  flow.onrefused = hooks.refused;
  await flow.open(TOKEN);
  return { flow, hooks, ...api };
}

/** A request that gets no answer. */
const lost = () => Promise.reject(new TypeError('Failed to fetch'));

/** An answer that waits for `give`. */
function held() {
  let give: (answer: { status?: number; body: unknown }) => void = () => {};
  const answer = new Promise<{ status?: number; body: unknown }>((resolve) => (give = resolve));
  return { route: () => answer, give };
}

describe('checking the link', () => {
  it('only checks on opening; the owner sees the current address', async () => {
    const { flow, calls } = await opened({ 'POST auth/email/check': [{ body: VALID }] });
    expect(calls.map((c) => [c.path, c.body])).toEqual([['auth/email/check', { token: TOKEN }]]);
    expect([flow.phase, flow.email, flow.current, flow.busy]).toEqual([
      'ask',
      'new@example.com',
      'alex@example.com',
      false,
    ]);
  });

  it('shows the current address only to the own session', async () => {
    const { flow } = await opened({
      'POST auth/email/check': [{ body: { ...VALID, own_session: false } }],
    });
    expect([flow.phase, flow.current]).toEqual(['ask', '']);
  });

  it.each([
    ['already_confirmed', 'already'],
    ['taken', 'taken'],
    ['invalid', 'invalid'],
    ['unknown', 'invalid'],
  ])('maps the state %s to the phase %s', async (state, phase) => {
    const { flow } = await opened({ 'POST auth/email/check': [{ body: { state, own_session: false } }] });
    expect(flow.phase).toBe(phase);
  });

  it('stays in `checking` until the server answers', async () => {
    const check = held();
    mockApi({ 'POST auth/email/check': [check.route] });
    const flow = new EmailConfirmFlow();
    const open = flow.open(TOKEN);
    expect(flow.phase).toBe('checking');
    check.give({ body: { state: 'invalid', own_session: false } });
    await open;
    expect(flow.phase).toBe('invalid');
  });

  it('a newer link wins over a late answer to the older one', async () => {
    const check = held();
    mockApi({
      'POST auth/email/check': [
        check.route,
        { body: { state: 'taken', email: 'other@example.com', own_session: false } },
      ],
    });
    const flow = new EmailConfirmFlow();
    const older = flow.open('old');
    await flow.open(TOKEN);
    check.give({ body: VALID });
    await older;
    expect([flow.phase, flow.email]).toEqual(['taken', 'other@example.com']);
  });

  it('offers "Try again" after a failed check; failing again calls `onrefused`', async () => {
    const { flow, hooks, calls } = await opened({
      'POST auth/email/check': [{ status: 500, body: {} }, { status: 500, body: {} }, { body: VALID }],
    });
    expect([flow.phase, hooks.refused.mock.calls.length]).toEqual(['check-failed', 0]);
    flow.retry();
    expect(flow.busy).toBe(true);
    await vi.waitFor(() => expect(flow.busy).toBe(false));
    expect([flow.phase, hooks.refused.mock.calls.length]).toEqual(['check-failed', 1]);
    flow.retry();
    await vi.waitFor(() => expect(flow.phase).toBe('ask'));
    expect(hooks.refused).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(3);
  });

  it('keeps checking during a lock after 429 and checks again by itself when it ends', async () => {
    vi.useFakeTimers();
    const { flow, calls } = await opened({
      'POST auth/email/check': [
        { status: 429, body: { error: 'rate_limited', retry_after: 2 } },
        { body: { state: 'invalid', own_session: false } },
      ],
    });
    expect([flow.phase, flow.lock.left('check')]).toEqual(['checking', 2]);
    // "Try again" does nothing while the lock runs.
    flow.retry();
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2500);
    expect(flow.phase).toBe('invalid');
    expect(calls).toHaveLength(2);
    flow.dispose();
  });

  it('a new link lifts the lock of the one before', async () => {
    vi.useFakeTimers();
    const { flow, calls } = await opened({
      'POST auth/email/check': [{ status: 429, body: { error: 'rate_limited', retry_after: 2 } }, { body: VALID }],
    });
    await flow.open('next');
    expect([flow.phase, flow.lock.active('check')]).toEqual(['ask', false]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(calls).toHaveLength(2);
    flow.dispose();
  });
});

describe('confirming', () => {
  it('confirms with the button and refreshes the own session', async () => {
    session.user = ME;
    const { flow, calls } = await opened({
      'POST auth/email/check': [{ body: VALID }],
      'POST auth/email/confirm': [{ body: { ...VALID, state: 'confirmed' } }],
      'GET session': [{ body: sessionOf({ ...ME, email: 'new@example.com' }) }],
    });
    const confirm = flow.confirm();
    expect(flow.busy).toBe(true);
    await confirm;
    expect([flow.phase, flow.busy, flow.email]).toEqual(['confirmed', false, 'new@example.com']);
    await vi.waitFor(() => expect(session.user?.email).toBe('new@example.com'));
    expect(calls.map((c) => [c.path, c.body])).toEqual([
      ['auth/email/check', { token: TOKEN }],
      ['auth/email/confirm', { token: TOKEN }],
      ['session', undefined],
    ]);
  });

  it('loads the settings, too, where this tab shows nobody, as the sign-in was in another one since', async () => {
    const settings = { mode: 'dark', time_zone_auto: false };
    const { flow, calls } = await opened({
      'POST auth/email/check': [{ body: VALID }],
      'POST auth/email/confirm': [{ body: { ...VALID, state: 'confirmed' } }],
      'GET settings': [{ body: { id: ME.id, version: 1, settings } }],
      'GET session': [{ body: sessionOf({ ...ME, email: 'new@example.com' }) }],
    });
    await flow.confirm();
    await vi.waitFor(() => expect(session.user?.email).toBe('new@example.com'));
    expect([prefs.remote, prefs.values.mode]).toEqual([true, 'dark']);
    expect(calls.map((c) => c.path).slice(2)).toEqual(['settings', 'session']);
  });

  it('loads no account without an own session; a link invalid by now shows `invalid`', async () => {
    const { flow, calls } = await opened({
      'POST auth/email/check': [{ body: { ...VALID, own_session: false } }],
      'POST auth/email/confirm': [{ body: { state: 'invalid', own_session: false } }],
    });
    await flow.confirm();
    expect(flow.phase).toBe('invalid');
    expect(calls.map((c) => c.path)).toEqual(['auth/email/check', 'auth/email/confirm']);
  });

  it('reports a failed confirmation under the button and clears it on the next attempt', async () => {
    const second = held();
    const { flow } = await opened({
      'POST auth/email/check': [{ body: VALID }],
      'POST auth/email/confirm': [{ status: 500, body: {} }, second.route],
    });
    await flow.confirm();
    expect([flow.phase, flow.failed, flow.busy]).toEqual(['ask', true, false]);
    const again = flow.confirm();
    expect(flow.failed).toBe(false);
    second.give({ body: { ...VALID, state: 'taken', own_session: false } });
    await again;
    expect([flow.phase, flow.current]).toEqual(['taken', '']);
  });

  it('meets the lock like the check: nothing works until it ends, then the link is checked again', async () => {
    vi.useFakeTimers();
    const { flow, hooks, calls } = await opened({
      'POST auth/email/check': [{ body: VALID }, { body: VALID }],
      'POST auth/email/confirm': [{ status: 429, body: { error: 'rate_limited', retry_after: 2 } }],
    });
    await flow.confirm();
    expect([flow.phase, flow.failed, flow.busy, flow.lock.left('check')]).toEqual(['checking', false, false, 2]);
    await flow.confirm();
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2500);
    expect([flow.phase, flow.busy]).toEqual(['ask', false]);
    expect(calls.map((c) => c.path)).toEqual(['auth/email/check', 'auth/email/confirm', 'auth/email/check']);
    // The link's state came by itself, not with the button.
    expect(hooks.result.mock.calls).toEqual([[false], [false]]);
    flow.dispose();
  });

  it('refreshes the own session too when an earlier confirmation went through', async () => {
    session.user = ME;
    const { flow } = await opened({
      'POST auth/email/check': [{ body: VALID }],
      'POST auth/email/confirm': [{ body: { ...VALID, state: 'already_confirmed' } }],
      'GET session': [{ body: sessionOf({ ...ME, email: 'new@example.com' }) }],
    });
    await flow.confirm();
    expect(flow.phase).toBe('already');
    await vi.waitFor(() => expect(session.user?.email).toBe('new@example.com'));
  });

  it('confirms only in `ask` and only once at a time', async () => {
    const { flow, calls } = await opened({
      'POST auth/email/check': [{ body: VALID }],
      'POST auth/email/confirm': [{ body: { ...VALID, state: 'confirmed', own_session: false } }],
    });
    const first = flow.confirm();
    await flow.confirm();
    await first;
    await flow.confirm();
    expect(calls.filter((c) => c.path === 'auth/email/confirm')).toHaveLength(1);
  });
});

describe('without an answer', () => {
  it('keeps the phase of a lost check for "No connection" and checks again once the server answers', async () => {
    const { flow, hooks, calls } = await opened({ 'POST auth/email/check': [lost, { body: VALID }] });
    expect([flow.phase, flow.busy, hooks.offline.mock.calls.length]).toEqual(['checking', false, 1]);
    flow.online();
    await vi.waitFor(() => expect(flow.phase).toBe('ask'));
    // Only the lost one runs again.
    flow.online();
    expect(calls).toHaveLength(2);
  });

  it('keeps "Try again" of a lost second check, which is no refusal', async () => {
    const { flow, hooks } = await opened({
      'POST auth/email/check': [{ status: 500, body: {} }, lost, { body: VALID }],
    });
    flow.retry();
    await vi.waitFor(() => expect(hooks.offline).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(flow.busy).toBe(false));
    expect([flow.phase, hooks.refused.mock.calls.length]).toEqual(['check-failed', 0]);
    flow.online();
    await vi.waitFor(() => expect(flow.phase).toBe('ask'));
  });

  it('says that the check failed when only it gets no answer and the hub is there', async () => {
    const { flow, hooks, calls } = await opened({
      'POST auth/email/check': [lost, lost, { body: VALID }],
      [ASKED]: [{ body: {} }, { body: {} }],
    });
    expect([flow.phase, flow.busy]).toEqual(['check-failed', false]);
    flow.retry();
    await vi.waitFor(() => expect(flow.busy).toBe(false));
    expect([flow.phase, hooks.refused.mock.calls.length]).toEqual(['check-failed', 1]);
    // It waits for the button: an answer of the hub does not repeat it.
    flow.online();
    expect(calls).toHaveLength(2);
    expect(hooks.offline).not.toHaveBeenCalled();
    flow.retry();
    await vi.waitFor(() => expect(flow.phase).toBe('ask'));
  });

  it('a lost confirmation waits for the button', async () => {
    const { flow, hooks, calls } = await opened({
      'POST auth/email/check': [{ body: VALID }],
      'POST auth/email/confirm': [lost, { body: { ...VALID, state: 'already_confirmed', own_session: false } }],
    });
    await flow.confirm();
    expect([flow.phase, flow.failed, flow.busy, hooks.offline.mock.calls.length]).toEqual(['ask', false, false, 1]);
    flow.online();
    expect(calls).toHaveLength(2);
    await flow.confirm();
    expect(flow.phase).toBe('already');
  });

  it('says that it failed where no page shows "No connection"', async () => {
    mockApi({ 'POST auth/email/check': [lost, { body: VALID }], 'POST auth/email/confirm': [lost] });
    const flow = new EmailConfirmFlow();
    await flow.open(TOKEN);
    expect(flow.phase).toBe('check-failed');
    flow.retry();
    await vi.waitFor(() => expect(flow.phase).toBe('ask'));
    await flow.confirm();
    expect([flow.phase, flow.failed]).toEqual(['ask', true]);
  });
});

describe('what the page hears', () => {
  it('names each result, and whether it was asked for with the button', async () => {
    vi.useFakeTimers();
    const { flow, hooks } = await opened({
      'POST auth/email/check': [
        { status: 429, body: { error: 'rate_limited', retry_after: 1 } },
        { status: 500, body: {} },
        { body: VALID },
      ],
      'POST auth/email/confirm': [
        { status: 500, body: {} },
        { body: { ...VALID, state: 'confirmed', own_session: false } },
      ],
    });
    // Neither the lock nor a failed check is a result.
    await vi.advanceTimersByTimeAsync(1500);
    expect([flow.phase, hooks.result.mock.calls]).toEqual(['check-failed', []]);
    flow.retry();
    await vi.advanceTimersByTimeAsync(1);
    expect([flow.phase, hooks.result.mock.calls]).toEqual(['ask', [[true]]]);
    await flow.confirm();
    expect(hooks.result).toHaveBeenCalledOnce();
    await flow.confirm();
    expect([flow.phase, hooks.result.mock.calls]).toEqual(['confirmed', [[true], [true]]]);
    flow.dispose();
  });

  it('tells a result that comes by itself from one with the button', async () => {
    const { hooks } = await opened({ 'POST auth/email/check': [{ body: VALID }] });
    expect(hooks.result.mock.calls).toEqual([[false]]);
  });

  it('hears nothing any more after leaving; the own session still gets the new address', async () => {
    session.user = ME;
    const [check, confirm] = [held(), held()];
    mockApi({
      'POST auth/email/check': [check.route, { body: VALID }],
      'POST auth/email/confirm': [confirm.route],
      'GET session': [{ body: sessionOf({ ...ME, email: 'new@example.com' }) }],
    });
    const left = new EmailConfirmFlow();
    const result = vi.fn();
    left.onresult = result;
    const open = left.open(TOKEN);
    left.dispose();
    check.give({ body: VALID });
    await open;
    expect([left.phase, result.mock.calls]).toEqual(['checking', []]);

    const flow = new EmailConfirmFlow();
    await flow.open(TOKEN);
    flow.onresult = result;
    const confirming = flow.confirm();
    flow.dispose();
    confirm.give({ body: { ...VALID, state: 'confirmed' } });
    await confirming;
    expect([flow.phase, result.mock.calls]).toEqual(['ask', []]);
    await vi.waitFor(() => expect(session.user?.email).toBe('new@example.com'));
  });
});
