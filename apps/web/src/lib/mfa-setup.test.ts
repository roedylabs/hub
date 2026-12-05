// Flow of the sign-in's required setup (`MfaSetupFlow`): its count of three, the key and the check against
// `auth/totp/setup`, the expired intermediate step and the way into the hub. The shared steps' rules (code input,
// codes box) are tested with the setup (`#lib/setup.test.ts`); the screens in `#lib/components/LoginPage.test.ts`.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setupFrame } from '#lib/components/setup/frame.ts';
import { clearCodesPending } from '#lib/codes-pending.ts';
import { MfaSetupFlow, SESSION_PREFIX, type MfaSetupHooks } from '#lib/mfa-setup.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const KEY = { id: 'k1', secret: SECRET, uri: `otpauth://totp/Hub:max%40example.net?secret=${SECRET}` };
const CODES = Array.from({ length: 10 }, (_, i) => `ABCD-EF${String(i).padStart(2, '2')}`);
const USER = { id: '01J', email: 'max@example.net', display_name: 'Max Example', role: 'user' };

const setup = 'POST auth/totp/setup';
const verify = 'POST auth/totp/setup/verify';

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

/** Mark of recovery codes shown and not yet confirmed (`#lib/codes-pending.ts`). */
const pending = () => localStorage.getItem('roedy.hub.mfa.pending');

function hooks() {
  return {
    fail: vi.fn(),
    focus: vi.fn(),
    entered: vi.fn(),
    refocus: vi.fn(),
    error: vi.fn(),
    offline: vi.fn(),
    leave: vi.fn(),
    expired: vi.fn(),
    signedIn: vi.fn((): Promise<boolean | 'out'> => Promise.resolve(true)),
    signOut: vi.fn(),
  } satisfies MfaSetupHooks;
}

/** The app's step with the key there. */
async function started(routes: Parameters<typeof mockApi>[0] = {}, h = hooks()) {
  const api = mockApi({ [setup]: [{ body: KEY }], ...routes });
  const flow = new MfaSetupFlow(h);
  flow.start();
  await vi.waitFor(() => expect(flow.keyStatus).toBe('ready'));
  return { flow, h, ...api };
}

/** The recovery codes' step. */
async function atCodes(h = hooks()) {
  const ctx = await started({ [verify]: [{ body: { status: 'ok', user: USER, recovery_codes: CODES } }] }, h);
  ctx.flow.edit('app', 'iPhone');
  ctx.flow.editOtp('123456');
  await vi.waitFor(() => expect(ctx.flow.step).toBe(5));
  return ctx;
}

describe('MfaSetupFlow', () => {
  it('counts the app as step 2 of three and the codes as step 3, after the password', async () => {
    const { flow } = await started();
    expect(flow.step).toBe(4);
    const frame = setupFrame(flow, 4);
    expect(frame.bars).toEqual({ n: 2, total: 3, label: 'Step 2 of 3' });
    expect(frame.overview).toEqual({
      label: 'Sign-in steps',
      items: ['Password', 'Multi-factor authentication', 'Recovery codes'],
      current: 2,
    });
    expect(frame.back?.label).toBe('Back');
    expect(flow.copy.mfaIntro()).toBe(
      'Your organization requires a second step. Scan the QR code with your authenticator app and enter the code it shows.',
    );
    expect(flow.copy.docTitle('Authenticator app')).toBe('Authenticator app · Sign-in');
    // Heading and intro of both steps in both languages.
    expect(flow.copy.heads()).toHaveLength(4);
    expect(setupFrame(flow, 5).bars.n).toBe(3);
  });

  it('asks for the key on entering and confirms the code with its id and the app’s name', async () => {
    const h = hooks();
    const { flow, calls } = await atCodes(h);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([setup, verify]);
    expect(calls[1]?.body).toEqual({ id: 'k1', name: 'iPhone', code: '123456' });
    expect(h.signOut).not.toHaveBeenCalled();
    // Until Continue, a reload or a new tab signs out first.
    expect(pending()).toMatch(/^shown:\d+$/);
    expect(flow.codes).toEqual(CODES);
    expect(h.entered).toHaveBeenLastCalledWith(5, 'heading');
    // The app's name stays in this tab.
    expect(sessionStorage.getItem(`${SESSION_PREFIX}app`)).toBe('iPhone');
  });

  it('"Back" on the app’s step leaves the sign-in; the codes have none', async () => {
    const h = hooks();
    const { flow } = await atCodes(h);
    expect(flow.canBack).toBe(false);
    expect(setupFrame(flow, 5).back).toBeUndefined();
    flow.back();
    expect(h.leave).not.toHaveBeenCalled();

    const again = await started();
    expect(again.flow.canBack).toBe(true);
    again.flow.back();
    expect(again.h.leave).toHaveBeenCalledOnce();
  });

  it('takes the sign-in’s account for the codes’ download', () => {
    mockApi({ [setup]: [{ body: KEY }] });
    expect(new MfaSetupFlow(hooks(), 'max@example.net').email).toBe('max@example.net');
  });

  it('marks the codes as unconfirmed before the check; a refused code drops the mark, no answer keeps it', async () => {
    const reply = Promise.withResolvers<{ status: number; body: unknown }>();
    const { flow } = await started({
      [verify]: [() => reply.promise, () => Promise.reject(new TypeError('Failed to fetch'))],
    });
    flow.edit('app', 'iPhone');
    flow.editOtp('111111');
    // The cookie may come with an answer that breaks off: marked while the check runs.
    await vi.waitFor(() => expect(flow.loading).toBe(true));
    expect(pending()).toMatch(/^checking:\d+$/);
    reply.resolve({ status: 422, body: { error: 'invalid_code', remaining: 4 } });
    await vi.waitFor(() => expect(flow.otpErr).toBe('invalid'));
    expect(pending()).toBeNull();

    flow.editOtp('222222');
    await vi.waitFor(() => expect(flow.loading).toBe(false));
    // The check is over and its session may exist: marked anew, also if another tab cleared the storage meanwhile.
    expect(pending()).toMatch(/^shown:\d+$/);
  });

  it('leaves another tab’s unconfirmed codes marked when its own code is refused', async () => {
    const { flow } = await started({ [verify]: [{ status: 422, body: { error: 'login_expired' } }] });
    // Another tab's check took the shared intermediate step first and shows its codes.
    localStorage.setItem('roedy.hub.mfa.pending', 'shown');
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    await vi.waitFor(() => expect(flow.loading).toBe(false));
    expect(pending()).toBe('shown');
  });

  it('does not bring back a mark that Continue in another tab cleared meanwhile', async () => {
    const reply = Promise.withResolvers<{ status: number; body: unknown }>();
    const { flow } = await started({ [verify]: [() => reply.promise] });
    localStorage.setItem('roedy.hub.mfa.pending', 'shown');
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    await vi.waitFor(() => expect(flow.loading).toBe(true));
    // The other tab chooses Continue: its codes are confirmed and the mark goes.
    clearCodesPending();
    reply.resolve({ status: 422, body: { error: 'login_expired' } });
    await vi.waitFor(() => expect(flow.loading).toBe(false));
    expect(pending()).toBeNull();
  });

  it('marks the codes as shown once the session is there, also after the mark was dropped meanwhile', async () => {
    const reply = Promise.withResolvers<{ body: unknown }>();
    const { flow } = await started({ [verify]: [() => reply.promise] });
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    await vi.waitFor(() => expect(flow.loading).toBe(true));
    // A check longer than its mark is fresh: another tab starting now finds no session yet and drops it.
    clearCodesPending();
    reply.resolve({ body: { status: 'ok', user: USER, recovery_codes: CODES } });
    await vi.waitFor(() => expect(flow.step).toBe(5));
    expect(pending()).toMatch(/^shown:\d+$/);
  });

  it('signs out again when the app is confirmed after the sign-in was left', async () => {
    const reply = Promise.withResolvers<{ body: unknown }>();
    const { flow, h } = await started({ [verify]: [() => reply.promise] });
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    await vi.waitFor(() => expect(flow.loading).toBe(true));
    flow.dispose();
    reply.resolve({ body: { status: 'ok', user: USER, recovery_codes: CODES } });
    await vi.waitFor(() => expect(h.signOut).toHaveBeenCalledOnce());
    // The mark stays until the sign-out is sure: the next start ends the session or finds none.
    expect(pending()).toMatch(/^shown:\d+$/);
    expect(flow.step).toBe(4);
    expect(flow.codes).toEqual([]);
  });

  it('signs out when the recovery codes are left without Continue; not while Continue opens the hub', async () => {
    const h = hooks();
    const { flow } = await atCodes(h);
    flow.dispose();
    expect(h.signOut).toHaveBeenCalledOnce();

    const opening = hooks();
    opening.signedIn.mockImplementationOnce(() => new Promise<boolean>(() => {}));
    const next = await atCodes(opening);
    next.flow.toggleSaved();
    next.flow.submitCodes();
    next.flow.dispose();
    expect(opening.signOut).not.toHaveBeenCalled();
  });

  it('goes back to the password when the session has ended before Continue', async () => {
    const h = hooks();
    h.signedIn.mockResolvedValueOnce('out');
    const { flow } = await atCodes(h);
    flow.toggleSaved();
    await flow.finish();
    expect(h.expired).toHaveBeenCalledOnce();
    expect(h.error).not.toHaveBeenCalled();
    expect([flow.loading, flow.codes]).toEqual([false, []]);
    expect(pending()).toBeNull();
    // Leaving now signs nothing out: the session is gone already.
    flow.dispose();
    expect(h.signOut).not.toHaveBeenCalled();
  });

  it('confirms once more when the answer got lost and takes the codes the server answers again', async () => {
    const { flow, h, calls } = await started({
      [verify]: [
        () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
        { body: { status: 'ok', user: USER, recovery_codes: CODES } },
      ],
    });
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    await vi.waitFor(() => expect(flow.step).toBe(5));
    const sent = { id: 'k1', name: 'iPhone', code: '123456' };
    expect(calls.filter((c) => c.path === 'auth/totp/setup/verify').map((c) => c.body)).toEqual([sent, sent]);
    expect(flow.codes).toEqual(CODES);
    expect(h.offline).not.toHaveBeenCalled();
  });

  it('does not confirm once more after the sign-in was left', async () => {
    const reply = Promise.withResolvers<{ body: unknown }>();
    const { flow, calls } = await started({ [verify]: [() => reply.promise] });
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    await vi.waitFor(() => expect(flow.loading).toBe(true));
    flow.dispose();
    reply.reject(new TypeError('Failed to fetch'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.filter((c) => c.path === 'auth/totp/setup/verify')).toHaveLength(1);
  });

  it('shows a wrong code with the attempts left, and asks for a new key when the server has none', async () => {
    const { flow, h, calls } = await started({
      [verify]: [
        { status: 422, body: { error: 'invalid_code', remaining: 4 } },
        { status: 422, body: { error: 'totp_required' } },
      ],
      [setup]: [{ body: KEY }, { body: { ...KEY, id: 'k2' } }],
    });
    flow.edit('app', 'iPhone');
    flow.editOtp('111111');
    await vi.waitFor(() => expect(flow.otpErr).toBe('invalid'));
    expect(flow.otpRemaining).toBe(4);
    expect(h.fail).toHaveBeenLastCalledWith('otp');
    flow.editOtp('222222');
    await vi.waitFor(() => expect(flow.keyNow?.id).toBe('k2'));
    expect(calls.filter((c) => c.path === 'auth/totp/setup')).toHaveLength(2);
  });

  it('goes back to the password when the intermediate step ran out', async () => {
    const { flow, h } = await started({ [verify]: [{ status: 422, body: { error: 'login_expired' } }] });
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    await vi.waitFor(() => expect(h.expired).toHaveBeenCalledOnce());
    expect(flow.loading).toBe(false);
    expect(flow.keyNow).toBeNull();

    const late = hooks();
    mockApi({ [setup]: [{ status: 422, body: { error: 'login_expired' } }] });
    new MfaSetupFlow(late).start();
    await vi.waitFor(() => expect(late.expired).toHaveBeenCalledOnce());
  });

  it('shows "No connection" when the key gets no answer and asks again once the server answers', async () => {
    const h = hooks();
    mockApi({ [setup]: [() => Promise.reject(new TypeError('Failed to fetch')), { body: KEY }] });
    const flow = new MfaSetupFlow(h);
    flow.start();
    await vi.waitFor(() => expect(h.offline).toHaveBeenCalledOnce());
    flow.online();
    await vi.waitFor(() => expect(flow.keyStatus).toBe('ready'));
  });

  it('needs the box ticked, then opens the hub ("Signing in …" until it shows)', async () => {
    const h = hooks();
    let done: (ok: boolean) => void = () => {};
    h.signedIn.mockImplementationOnce(() => new Promise<boolean>((resolve) => (done = resolve)));
    const { flow } = await atCodes(h);
    flow.submitCodes();
    expect(flow.savedErr).toBe(true);
    expect(h.fail).toHaveBeenLastCalledWith('saved');
    expect(h.signedIn).not.toHaveBeenCalled();

    flow.toggleSaved();
    flow.submitCodes();
    expect(flow.loading).toBe(true);
    expect(flow.copy.finishing()).toBe('Signing in …');
    expect(h.signedIn).toHaveBeenCalledOnce();
    done(true);
    await vi.waitFor(() => expect(sessionStorage.getItem(`${SESSION_PREFIX}app`)).toBeNull());
  });

  it('stays on the codes with the error toast when the account does not load; Continue tries again', async () => {
    const h = hooks();
    h.signedIn.mockResolvedValueOnce(false);
    const { flow } = await atCodes(h);
    flow.toggleSaved();
    await flow.finish();
    expect(flow.loading).toBe(false);
    expect(flow.step).toBe(5);
    expect(h.error).toHaveBeenCalledWith('Something went wrong. Please try again.');
    flow.submitCodes();
    await vi.waitFor(() => expect(h.signedIn).toHaveBeenCalledTimes(2));
  });
});
