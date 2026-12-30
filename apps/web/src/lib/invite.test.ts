// Flow of the invitation (`InviteFlow`): loading, the first two steps, the requests of steps 4 and 6 and the pages
// beside the steps. The shared steps' rules (password, code input, codes box) are tested with the setup
// (`#lib/setup.test.ts`); the screens in `src/routes/invite/[token]/page.test.ts`.
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { InviteFlow, SESSION_PREFIX, type InviteHooks, type InviteInfo } from '#lib/invite.svelte.ts';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { CODE_LOCK_S, MASKED_PW } from '#lib/wizard.svelte.ts';

const TOKEN = 'b'.repeat(43);
const INFO: InviteInfo = {
  email: 'jordan.hale@example.com',
  name: 'Jordan Hale',
  role: 'user',
  inviter: 'Alex Example',
  expires_at: '2026-12-03T10:00:00.000Z',
  expired: false,
  mfa_required: true,
};
/** An invitation whose role the organization's requirement does not cover: step 4 offers "Set up later". */
const OPTIONAL: InviteInfo = { ...INFO, mfa_required: false };
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const ENROLL = { secret: SECRET, uri: `otpauth://totp/Hub:jordan.hale%40example.com?secret=${SECRET}` };
const CODES = Array.from({ length: 10 }, (_, i) => `ABCD-EF${String(i).padStart(2, '2')}`);
const USER = { id: '01K', email: INFO.email, display_name: 'Jordan Hale', role: 'user' };

const CONFIG: PublicConfig = { setup_required: false };

const show = `GET invites/${TOKEN}`;
const totp = `POST invites/${TOKEN}/totp`;
const verify = `POST invites/${TOKEN}/totp/verify`;
const accept = `POST invites/${TOKEN}/accept`;
const request = `POST invites/${TOKEN}/request`;

/** No answer: the request fails before it reaches the server. */
const noAnswer = () => Promise.reject(new TypeError('Failed to fetch'));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  session.config = null;
  sessionStorage.clear();
});

function hooks() {
  return {
    fail: vi.fn(),
    focus: vi.fn(),
    entered: vi.fn(),
    refocus: vi.fn(),
    error: vi.fn(),
    offline: vi.fn(),
    accepted: vi.fn<(left: boolean) => void>(),
    signedIn: vi.fn(() => Promise.resolve(true)),
    toLogin: vi.fn(),
  } satisfies InviteHooks;
}

/** A loaded invitation on step 1. */
async function opened(routes: Parameters<typeof mockApi>[0] = {}, info: InviteInfo = INFO) {
  session.config = CONFIG;
  const api = mockApi({ [show]: [{ body: info }], ...routes });
  const h = hooks();
  const flow = new InviteFlow(h);
  await flow.open(TOKEN);
  return { flow, h, ...api };
}

/** On step 4 with name and password; the key is there. */
async function atMfa(routes: Parameters<typeof mockApi>[0] = {}, info: InviteInfo = INFO) {
  const ctx = await opened({ [totp]: [{ body: ENROLL }], ...routes }, info);
  ctx.flow.accept();
  ctx.flow.submitName();
  ctx.flow.edit('pw', 'Safe-enough1');
  ctx.flow.edit('pw2', 'Safe-enough1');
  ctx.flow.submitPw();
  await vi.waitFor(() => expect(ctx.flow.keyStatus).toBe('ready'));
  return ctx;
}

/** On step 6: the key confirmed under "iPhone", the codes saved. */
async function atReview(routes: Parameters<typeof mockApi>[0] = {}, info: InviteInfo = INFO) {
  const ctx = await atMfa({ [verify]: [{ body: { recovery_codes: CODES, key: 'K1' } }], ...routes }, info);
  ctx.flow.edit('app', 'iPhone');
  ctx.flow.editOtp('123456');
  await vi.waitFor(() => expect(ctx.flow.step).toBe(5));
  ctx.flow.toggleSaved();
  ctx.flow.submitCodes();
  expect(ctx.flow.step).toBe(6);
  return ctx;
}

describe('Loading', () => {
  it('opens step 1 with the invitation, the name from it and the address', async () => {
    const { flow, h } = await opened();
    expect([flow.status, flow.step, flow.expired]).toEqual(['ready', 1, false]);
    expect([flow.name, flow.email, flow.inviter, flow.inviterInitials]).toEqual([
      'Jordan Hale',
      INFO.email,
      'Alex Example',
      'AE',
    ]);
    expect(flow.roleName).toBe('User');
    expect(flow.untilLabel).toBe('Thu, December 3');
    // Step 1 stood there while it loaded: the heading gets the focus unless a link or button of it has it by now.
    expect(h.refocus).toHaveBeenCalledWith('heading');
    expect(h.entered).not.toHaveBeenCalled();
  });

  it('names "Your administrator" when the inviter’s account is gone and an administrator’s role', async () => {
    const { flow } = await opened({}, { ...INFO, inviter: null, role: 'admin' });
    expect([flow.inviter, flow.inviterInitials, flow.roleName]).toEqual(['Your administrator', 'R', 'Administrator']);
  });

  it('keeps what was typed in this tab for the same address, not for another one', async () => {
    sessionStorage.setItem(`${SESSION_PREFIX}email`, INFO.email);
    sessionStorage.setItem(`${SESSION_PREFIX}name`, 'Jordan Q. Hale');
    sessionStorage.setItem(`${SESSION_PREFIX}app`, 'Pixel');
    let { flow } = await opened();
    expect([flow.name, flow.app]).toEqual(['Jordan Q. Hale', 'Pixel']);

    ({ flow } = await opened({}, { ...INFO, email: 'kim@example.com', name: null }));
    expect([flow.name, flow.app]).toEqual(['', '']);
    expect(sessionStorage.getItem(`${SESSION_PREFIX}email`)).toBe('kim@example.com');
    expect(sessionStorage.getItem(`${SESSION_PREFIX}name`)).toBeNull();
  });

  it('shows "Invitation invalid" for an unknown link and "Invitation expired" for an expired one', async () => {
    session.config = CONFIG;
    mockApi({ [show]: [{ status: 404, body: { error: 'not_found' } }] });
    const flow = new InviteFlow(hooks());
    await flow.open(TOKEN);
    expect(flow.status).toBe('invalid');

    const { flow: old } = await opened({}, { ...INFO, expired: true });
    expect([old.status, old.expired]).toEqual(['ready', true]);
  });

  it('shows "Invitation not loaded" after a server error; "Try again" checks and shakes when it fails again', async () => {
    session.config = CONFIG;
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    mockApi({
      [show]: [
        { status: 500, body: { error: 'internal' } },
        () => new Promise((resolve) => (answer = resolve)),
        { body: INFO },
      ],
    });
    const h = hooks();
    const flow = new InviteFlow(h);
    await flow.open(TOKEN);
    expect([flow.status, flow.failedAgain]).toEqual(['failed', false]);
    expect(h.fail).not.toHaveBeenCalled();

    flow.retry();
    expect(flow.retrying).toBe(true);
    answer({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(flow.retrying).toBe(false));
    expect([flow.status, flow.failedAgain, h.fail.mock.calls.length]).toEqual(['failed', true, 1]);

    flow.retry();
    // Taken back while it checks: failing once more is said once more.
    expect(flow.failedAgain).toBe(false);
    await vi.waitFor(() => expect(flow.status).toBe('ready'));
  });

  it('shows "No connection" over the placeholders without an answer and loads again once the server answers', async () => {
    session.config = CONFIG;
    const { calls } = mockApi({ [show]: [noAnswer, noAnswer, { body: INFO }] });
    const h = hooks();
    const flow = new InviteFlow(h);
    await flow.open(TOKEN);
    expect([flow.status, h.offline.mock.calls.length]).toEqual(['loading', 1]);
    // The server answered once, then the connection was gone again.
    flow.online();
    await vi.waitFor(() => expect(h.offline).toHaveBeenCalledTimes(2));
    expect(flow.status).toBe('loading');
    flow.online();
    await vi.waitFor(() => expect(flow.status).toBe('ready'));
    expect(h.fail).not.toHaveBeenCalled();
    // Back online later, there is nothing left to ask for.
    flow.online();
    expect(calls).toHaveLength(3);
  });

  it('shows "Invitation not loaded" when only this request gets no answer and the hub is there', async () => {
    session.config = CONFIG;
    const { calls } = mockApi({ [show]: [noAnswer, noAnswer, { body: INFO }], [ASKED]: [{ body: CONFIG }] });
    const h = hooks();
    const flow = new InviteFlow(h);
    await flow.open(TOKEN);
    expect([flow.status, flow.failedAgain]).toEqual(['failed', false]);
    // Asked twice, then it waits for the button: an answer of the hub does not repeat it.
    flow.online();
    expect(calls).toHaveLength(2);
    expect(h.offline).not.toHaveBeenCalled();
    flow.retry();
    await vi.waitFor(() => expect(flow.status).toBe('ready'));
  });

  it('shows "No connection" over "Invitation not loaded" when "Try again" gets no answer', async () => {
    session.config = CONFIG;
    const { calls } = mockApi({ [show]: [{ status: 500, body: {} }, noAnswer, { body: INFO }] });
    const h = hooks();
    const flow = new InviteFlow(h);
    await flow.open(TOKEN);
    // Offline and back while the page only stands there: it asks when its button is pressed.
    flow.online();
    expect(calls).toHaveLength(1);
    flow.retry();
    await vi.waitFor(() => expect(h.offline).toHaveBeenCalled());
    expect([flow.status, flow.retrying, flow.failedAgain]).toEqual(['failed', false, false]);
    flow.online();
    expect(flow.retrying).toBe(true);
    await vi.waitFor(() => expect(flow.status).toBe('ready'));
    expect(h.fail).not.toHaveBeenCalled();
  });

  it('drops the answer of an invitation the page has left for another one', async () => {
    session.config = CONFIG;
    let late: (a: { status: number; body: unknown }) => void = () => {};
    mockApi({ [show]: [() => new Promise((resolve) => (late = resolve)), { body: INFO }] });
    const flow = new InviteFlow(hooks());
    const first = flow.open(TOKEN);
    await flow.open(TOKEN);
    late({ status: 404, body: { error: 'not_found' } });
    await first;
    expect(flow.status).toBe('ready');
  });
});

describe('Steps 1 and 2', () => {
  it('goes on to the account; an empty name only moves the focus, an invalid one shows its messages', async () => {
    const { flow, h } = await opened({}, { ...INFO, name: null });
    flow.accept();
    expect(flow.step).toBe(2);
    expect(h.entered).toHaveBeenLastCalledWith(2, 'name');
    expect(flow.accountReady).toBe(false);

    flow.submitName();
    expect([flow.step, h.focus.mock.calls]).toEqual([2, [['name']]]);

    flow.edit('name', 'Jordan (2)');
    expect(flow.err.name).toBe(true);
    flow.submitName();
    expect([flow.step, h.fail.mock.calls.at(-1)]).toEqual([2, ['name']]);

    flow.edit('name', '  Jordan   Hale ');
    expect(flow.accountReady).toBe(true);
    flow.submitName();
    expect(flow.step).toBe(3);
    expect(sessionStorage.getItem(`${SESSION_PREFIX}name`)).toBe('Jordan   Hale');
  });

  it('"Back" from step 2 leads to the invitation', async () => {
    const { flow } = await opened();
    flow.accept();
    flow.back();
    expect(flow.step).toBe(1);
  });
});

describe('Step 4: the key', () => {
  it('asks for the key on entering the step and confirms the code with the app’s name', async () => {
    const { flow, calls } = await atMfa({ [verify]: [{ body: { recovery_codes: CODES } }] });
    expect(calls.filter((c) => c.path.endsWith('/totp'))).toHaveLength(1);
    flow.edit('app', ' iPhone ');
    flow.editOtp('123 456');
    await vi.waitFor(() => expect(flow.step).toBe(5));
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { code: '123456', name: 'iPhone' } });
    expect(flow.codes).toEqual(CODES);
    expect(sessionStorage.getItem(`${SESSION_PREFIX}app`)).toBe(' iPhone ');
  });

  it('confirms once more when the answer got lost and takes the codes the server answers again', async () => {
    const { flow, calls } = await atMfa({
      [verify]: [
        () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
        { body: { recovery_codes: CODES, key: 'K1' } },
      ],
    });
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    await vi.waitFor(() => expect(flow.step).toBe(5));
    expect(calls.filter((c) => c.path.endsWith('/totp/verify'))).toHaveLength(2);
    expect([flow.codes, flow.confirmedKey]).toEqual([CODES, 'K1']);
  });

  it('leaves the check of another invitation running when an earlier one answers late', async () => {
    let late: (a: { status: number; body: unknown }) => void = () => {};
    const { flow } = await atMfa({
      [show]: [{ body: INFO }, { body: INFO }],
      [totp]: [{ body: ENROLL }, { body: ENROLL }],
      [verify]: [() => new Promise((resolve) => (late = resolve)), () => new Promise(() => {})],
    });
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    expect(flow.loading).toBe(true);
    // The page opens the invitation again (the same flow) and gets to its code while the first check still runs.
    await flow.open(TOKEN);
    flow.accept();
    flow.submitName();
    flow.edit('pw', 'Safe-enough1');
    flow.edit('pw2', 'Safe-enough1');
    flow.submitPw();
    await vi.waitFor(() => expect(flow.keyStatus).toBe('ready'));
    flow.edit('app', 'Pixel');
    flow.editOtp('654321');
    expect(flow.loading).toBe(true);
    late({ status: 422, body: { error: 'invalid_code', remaining: 4 } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Still the second check's: its app name stays locked until its own answer.
    expect([flow.loading, flow.otpErr]).toEqual([true, null]);
  });

  it('shows a wrong code with the attempts left and locks after too many', async () => {
    const { flow, h } = await atMfa({
      [verify]: [
        { status: 422, body: { error: 'invalid_code', remaining: 3 } },
        { status: 429, body: { error: 'rate_limited', retry_after: 900 } },
      ],
    });
    flow.edit('app', 'iPhone');
    flow.editOtp('111111');
    await vi.waitFor(() => expect(flow.otpErr).toBe('invalid'));
    expect([flow.otp, flow.otpRemaining]).toEqual(['', 3]);
    expect(h.fail).toHaveBeenLastCalledWith('otp');
    flow.editOtp('222222');
    await vi.waitFor(() => expect(flow.codeLocked).toBe(true));
    expect(flow.codeLeft).toBe(CODE_LOCK_S);
    expect(flow.otpOff).toBe(true);
  });

  it.each([
    { app: 'iPhone', focus: 'retry' },
    { app: '', focus: 'app' },
  ])(
    'locks the key’s requests after too many (429), asks again after the lock (name "$app")',
    async ({ app, focus }) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const ctx = await opened({
        [totp]: [{ status: 429, body: { error: 'rate_limited', retry_after: 90 } }, { body: ENROLL }],
      });
      const { flow, h } = ctx;
      flow.accept();
      flow.submitName();
      flow.edit('pw', 'Safe-enough1');
      flow.edit('pw2', 'Safe-enough1');
      flow.submitPw();
      await vi.waitFor(() => expect(flow.keyStatus).toBe('locked'));
      expect(flow.keyLeft).toBe(90);
      expect(h.fail).toHaveBeenCalled();
      flow.retryKey();
      expect(ctx.calls.filter((c) => c.path.endsWith('/totp'))).toHaveLength(1);
      flow.edit('app', app);

      await vi.advanceTimersByTimeAsync(91_000);
      expect(flow.keyStatus).toBe('failed');
      expect(h.refocus).toHaveBeenLastCalledWith(focus);
      flow.retryKey();
      await vi.waitFor(() => expect(flow.keyStatus).toBe('ready'));
    },
  );

  it('shows "No connection" for the key also when its deadline ends while the hub is asked, and asks again by itself', async () => {
    let silent = () => {};
    const { flow, h } = await opened({
      [totp]: [noAnswer, { body: ENROLL }],
      [ASKED]: [() => new Promise((_, reject) => (silent = () => reject(new TypeError('Failed to fetch'))))],
    });
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
    onTestFinished(() => timeout.mockRestore());
    flow.accept();
    flow.submitName();
    flow.edit('pw', 'Safe-enough1');
    flow.edit('pw2', 'Safe-enough1');
    flow.submitPw();
    await new Promise((resolve) => setTimeout(resolve));
    deadline.abort(new DOMException('too long', 'TimeoutError'));
    await new Promise((resolve) => setTimeout(resolve));
    // Not "Key not created" for a moment, and then the message over it.
    expect(flow.keyStatus).toBe('loading');
    silent();
    await vi.waitFor(() => expect(h.offline).toHaveBeenCalledOnce());
    flow.online();
    await vi.waitFor(() => expect(flow.keyStatus).toBe('ready'));
  });

  it('opens "Invitation expired" or "Invitation invalid" when the key’s request says so', async () => {
    let { flow } = await opened({ [totp]: [{ status: 422, body: { error: 'invite_expired' } }] });
    flow.accept();
    flow.submitName();
    flow.edit('pw', 'Safe-enough1');
    flow.edit('pw2', 'Safe-enough1');
    flow.submitPw();
    await vi.waitFor(() => expect(flow.expired).toBe(true));
    expect([flow.step, flow.pw]).toEqual([1, '']);

    ({ flow } = await opened({ [totp]: [{ status: 404, body: { error: 'not_found' } }] }));
    flow.accept();
    flow.submitName();
    flow.edit('pw', 'Safe-enough1');
    flow.edit('pw2', 'Safe-enough1');
    flow.submitPw();
    await vi.waitFor(() => expect(flow.status).toBe('invalid'));
  });
});

describe('Step 4: set up later', () => {
  it('is offered only where the organization does not require multi-factor for the role', async () => {
    const required = await atMfa();
    expect(required.flow.canSkipMfa).toBe(false);
    required.flow.skipMfa();
    expect([required.flow.step, required.flow.mfaLater]).toEqual([4, false]);

    const { flow, h } = await atMfa({}, OPTIONAL);
    expect(flow.canSkipMfa).toBe(true);
    flow.skipMfa();
    expect([flow.step, flow.mfaSkipped]).toEqual([6, true]);
    expect(h.entered).toHaveBeenLastCalledWith(6, 'heading');
  });

  it('leaves out steps 4 and 5: the review says so, its Back leads to step 4', async () => {
    const { flow } = await atMfa({}, OPTIONAL);
    flow.skipMfa();
    expect(flow.review.map((r) => [r.key, r.step, r.value, r.sub])).toEqual([
      ['inviter', null, 'Alex Example', 'Roedy Hub'],
      ['name', 2, 'Jordan Hale', undefined],
      ['email', null, INFO.email, undefined],
      ['pw', 3, MASKED_PW, undefined],
      ['app', 4, 'Not set up', 'Later under Account › Security'],
    ]);
    // Where to add the app always shows whole; the hub's name only at the roomier levels, on one line.
    expect(flow.review.filter((r) => r.subAlways).map((r) => r.key)).toEqual(['app']);
    flow.back();
    expect(flow.step).toBe(4);
    // The key stays: the same QR code without a new request.
    expect(flow.keyStatus).toBe('ready');
  });

  it('is taken back by a confirmed code: the review with the app and its codes', async () => {
    const { flow } = await atMfa({ [verify]: [{ body: { recovery_codes: CODES, key: 'K1' } }] }, OPTIONAL);
    flow.skipMfa();
    flow.revisit(4);
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    await vi.waitFor(() => expect(flow.step).toBe(5));
    expect(flow.mfaLater).toBe(false);
    flow.toggleSaved();
    flow.submitCodes();
    expect(flow.review.map((r) => [r.key, r.value])).toEqual([
      ['inviter', 'Alex Example'],
      ['name', 'Jordan Hale'],
      ['email', INFO.email],
      ['pw', MASKED_PW],
      ['app', 'iPhone'],
      ['codes', '10 codes saved'],
    ]);
    flow.back();
    expect(flow.step).toBe(5);
  });

  it('is locked while a code is checked', async () => {
    const { flow } = await atMfa({ [verify]: [() => new Promise(() => {})] }, OPTIONAL);
    flow.edit('app', 'iPhone');
    flow.editOtp('123456');
    expect(flow.loading).toBe(true);
    flow.skipMfa();
    expect([flow.step, flow.mfaLater]).toEqual([4, false]);
  });

  it('activates the account without a key', async () => {
    const { flow, h, calls } = await atMfa({ [accept]: [{ status: 201, body: { user: USER } }] }, OPTIONAL);
    flow.skipMfa();
    await flow.finish();
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: `invites/${TOKEN}/accept` });
    expect(calls.at(-1)?.body).toEqual({ name: 'Jordan Hale', password: 'Safe-enough1' });
    expect(h.signedIn).toHaveBeenCalled();
  });

  it('activates with the confirmed key where the app was set up although it was not required', async () => {
    const { flow, calls } = await atReview({ [accept]: [{ status: 201, body: { user: USER } }] }, OPTIONAL);
    expect([flow.canSkipMfa, flow.mfaSkipped]).toEqual([true, false]);
    await flow.finish();
    expect(calls.at(-1)?.body).toEqual({ name: 'Jordan Hale', password: 'Safe-enough1', key: 'K1' });
  });

  it('leads back to step 4 without "Set up later" once the organization requires the app', async () => {
    const { flow, calls } = await atMfa(
      {
        [accept]: [{ status: 422, body: { error: 'totp_required' } }],
        [totp]: [{ body: ENROLL }, { body: { ...ENROLL, secret: 'C'.repeat(32) } }],
      },
      OPTIONAL,
    );
    flow.skipMfa();
    await flow.finish();
    expect([flow.step, flow.loading, flow.canSkipMfa, flow.mfaLater]).toEqual([4, false, false, false]);
    expect(flow.info?.mfa_required).toBe(true);
    await vi.waitFor(() => expect(flow.keyNow?.secret).toBe('C'.repeat(32)));
    expect(calls.filter((c) => c.path.endsWith('/totp'))).toHaveLength(2);
    // "Set up later" is gone: only the app's way is left.
    flow.skipMfa();
    expect(flow.step).toBe(4);
  });

  it('starts over with a new link', async () => {
    const { flow } = await atMfa({ [show]: [{ body: OPTIONAL }, { body: OPTIONAL }] }, OPTIONAL);
    flow.skipMfa();
    await flow.open(TOKEN);
    expect([flow.step, flow.mfaLater]).toEqual([1, false]);
  });
});

describe('Step 6: activate the account', () => {
  it('summarises the steps; who invited and the address can’t be changed', async () => {
    const { flow } = await atReview();
    expect(flow.review.map((r) => [r.key, r.step, r.value])).toEqual([
      ['inviter', null, 'Alex Example'],
      ['name', 2, 'Jordan Hale'],
      ['email', null, INFO.email],
      ['pw', 3, MASKED_PW],
      ['app', 4, 'iPhone'],
      ['codes', 5, '10 codes saved'],
    ]);
    expect(flow.review[0]).toMatchObject({ ini: 'AE', sub: 'Roedy Hub' });
  });

  it('creates the account with name, password and the confirmed key, then signs in; nothing typed stays', async () => {
    const { flow, h, calls } = await atReview({ [accept]: [{ status: 201, body: { user: USER } }] });
    await flow.finish();
    expect(calls.at(-1)).toMatchObject({
      method: 'POST',
      path: `invites/${TOKEN}/accept`,
      body: { name: 'Jordan Hale', password: 'Safe-enough1', key: 'K1' },
    });
    expect(h.accepted).toHaveBeenCalledWith(false);
    expect(h.signedIn).toHaveBeenCalled();
    expect([flow.loading, flow.pw, flow.codes]).toEqual([true, '', []]);
    expect(sessionStorage.getItem(`${SESSION_PREFIX}name`)).toBeNull();
    expect(h.toLogin).not.toHaveBeenCalled();
  });

  it('goes to the sign-in when the session did not arrive', async () => {
    const { flow, h } = await atReview({ [accept]: [{ status: 201, body: { user: USER } }] });
    h.signedIn.mockResolvedValue(false);
    await flow.finish();
    expect(h.toLogin).toHaveBeenCalled();
  });

  it('shows maintenance and server errors under the summary', async () => {
    const { flow, h } = await atReview({
      [accept]: [
        { status: 503, body: { error: 'maintenance' } },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    await flow.finish();
    expect([flow.step, flow.finishErr, flow.loading]).toEqual([6, true, false]);
    expect(flow.finishMsg()).toMatch(/^Maintenance is under way/);
    expect(h.fail).toHaveBeenCalled();
    await flow.finish();
    expect(flow.finishMsg()).toBe('Something went wrong.');
  });

  it('leads back to the step of a field the server rejected', async () => {
    const { flow, h } = await atReview({
      [accept]: [
        { status: 422, body: { error: 'invalid', fields: { password: { code: 'policy', rules: ['num'] } } } },
        { status: 422, body: { error: 'invalid', fields: { name: { code: 'too_long' } } } },
      ],
    });
    await flow.finish();
    expect(flow.step).toBe(3);
    expect(typeof flow.err.pw === 'function' && flow.err.pw()).toMatch(/digit|number|character/i);
    expect(h.fail).toHaveBeenLastCalledWith('pw');
    flow.revisit(6);
    await flow.finish();
    expect(flow.step).toBe(2);
    expect(typeof flow.err.name === 'function' && flow.err.name()).toBe('The name is too long.');
  });

  it('asks for a new key when the server holds no confirmed one', async () => {
    const { flow, calls } = await atReview({
      [accept]: [{ status: 422, body: { error: 'totp_required' } }],
      [totp]: [{ body: ENROLL }, { body: { ...ENROLL, secret: 'C'.repeat(32) } }],
    });
    await flow.finish();
    expect([flow.step, flow.codes, flow.saved]).toEqual([4, [], false]);
    await vi.waitFor(() => expect(flow.keyNow?.secret).toBe('C'.repeat(32)));
    expect(calls.filter((c) => c.path.endsWith('/totp'))).toHaveLength(2);
  });

  it('opens "Invitation expired" or "Invitation invalid" when the invitation went meanwhile', async () => {
    let { flow } = await atReview({ [accept]: [{ status: 422, body: { error: 'invite_expired' } }] });
    await flow.finish();
    expect([flow.expired, flow.step]).toEqual([true, 1]);
    ({ flow } = await atReview({ [accept]: [{ status: 404, body: { error: 'not_found' } }] }));
    await flow.finish();
    expect(flow.status).toBe('invalid');
  });
});

describe('Invitation expired', () => {
  it('requests a new invitation: "Sending …", then "Request sent"', async () => {
    let answer: (a: { status: number }) => void = () => {};
    const { flow } = await opened(
      { [request]: [() => new Promise((resolve) => (answer = resolve))] },
      { ...INFO, expired: true },
    );
    const sent = flow.request();
    expect(flow.reqLoading).toBe(true);
    answer({ status: 202 });
    await sent;
    expect([flow.reqLoading, flow.requested]).toEqual([false, true]);
  });

  it('locks the button after 429 and shows a server error as a sentence', async () => {
    const { flow, h } = await opened(
      {
        [request]: [
          { status: 500, body: { error: 'internal' } },
          { status: 429, body: { error: 'rate_limited', retry_after: 360 } },
        ],
      },
      { ...INFO, expired: true },
    );
    await flow.request();
    expect([flow.reqErr, flow.requested]).toEqual([true, false]);
    expect(h.error).not.toHaveBeenCalled();
    await flow.request();
    expect([flow.reqErr, flow.reqLocked, flow.reqLeft]).toEqual([false, true, 360]);
    expect(h.fail).toHaveBeenCalledTimes(2);
  });

  it('loads the invitation again when it was sent again meanwhile', async () => {
    const { flow } = await opened(
      {
        [request]: [{ status: 422, body: { error: 'invite_valid' } }],
        [show]: [{ body: { ...INFO, expired: true } }, { body: INFO }],
      },
      { ...INFO, expired: true },
    );
    await flow.request();
    await vi.waitFor(() => expect(flow.expired).toBe(false));
    expect(flow.status).toBe('ready');
  });
});
