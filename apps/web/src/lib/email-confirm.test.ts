// Taken over in part from Roedy Mail (`apps/web/src/lib/email-confirm.test.ts`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from '#lib/state/fetch-mock.ts';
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
});

async function opened(routes: Parameters<typeof mockApi>[0]) {
  const api = mockApi(routes);
  const flow = new EmailConfirmFlow();
  await flow.open(TOKEN);
  return { flow, ...api };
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
    let answer: (a: { body: unknown }) => void = () => {};
    mockApi({ 'POST auth/email/check': [() => new Promise((resolve) => (answer = resolve))] });
    const flow = new EmailConfirmFlow();
    const open = flow.open(TOKEN);
    expect(flow.phase).toBe('checking');
    answer({ body: { state: 'invalid', own_session: false } });
    await open;
    expect(flow.phase).toBe('invalid');
  });

  it('a newer link wins over a late answer to the older one', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    mockApi({
      'POST auth/email/check': [
        () => new Promise((resolve) => (answer = resolve)),
        { body: { state: 'taken', email: 'other@example.com', own_session: false } },
      ],
    });
    const flow = new EmailConfirmFlow();
    const older = flow.open('old');
    await flow.open(TOKEN);
    answer({ body: VALID });
    await older;
    expect([flow.phase, flow.email]).toEqual(['taken', 'other@example.com']);
  });

  it('offers "Try again" after a failed check; failing again calls `onrefused`', async () => {
    const { flow, calls } = await opened({
      'POST auth/email/check': [{ status: 500, body: {} }, { status: 500, body: {} }, { body: VALID }],
    });
    const refused = vi.fn();
    flow.onrefused = refused;
    expect(flow.phase).toBe('check-failed');
    flow.retry();
    expect(flow.busy).toBe(true);
    await vi.waitFor(() => expect(flow.busy).toBe(false));
    expect([flow.phase, refused.mock.calls.length]).toEqual(['check-failed', 1]);
    flow.retry();
    await vi.waitFor(() => expect(flow.phase).toBe('ask'));
    expect(refused).toHaveBeenCalledOnce();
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
    let answer: (a: { body: unknown }) => void = () => {};
    const { flow } = await opened({
      'POST auth/email/check': [{ body: VALID }],
      'POST auth/email/confirm': [{ status: 500, body: {} }, () => new Promise((resolve) => (answer = resolve))],
    });
    await flow.confirm();
    expect([flow.phase, flow.failed, flow.busy]).toEqual(['ask', true, false]);
    const again = flow.confirm();
    expect(flow.failed).toBe(false);
    answer({ body: { ...VALID, state: 'taken', own_session: false } });
    await again;
    expect([flow.phase, flow.current]).toEqual(['taken', '']);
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
