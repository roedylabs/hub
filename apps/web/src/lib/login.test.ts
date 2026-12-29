// Taken over from Roedy Mail (`apps/web/src/lib/login.test.ts`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { LoginFlow, appUsedText, formatOtp, formatRecovery, lockTime, type Field } from '#lib/login.svelte.ts';

const USER = { id: '01J', email: 'max@example.net', display_name: 'Max Example', role: 'user' };
const TOKEN = 'a'.repeat(64);

/** The account's authenticator apps as `totp_required` lists them: the tablet was used last. */
const APPS = [
  { id: 'd1', name: 'Phone', last_used_at: '2026-11-01T08:00:00.000Z' },
  { id: 'd2', name: 'Tablet', last_used_at: '2026-12-05T08:00:00.000Z' },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
  session.config = null;
});

function hooks() {
  return {
    fail: vi.fn<(field?: Field) => void>(),
    focus: vi.fn<(field: Field) => void>(),
    missing: vi.fn<(field: Field) => void>(),
    unlocked: vi.fn<(field: Field) => void>(),
    navigate: vi.fn<(to: 'login' | 'forgot') => void>(),
    home: vi.fn(),
    signedIn: vi.fn((): Promise<boolean | 'out'> => Promise.resolve(true)),
    signOut: vi.fn(),
    passwordReset: vi.fn(),
    offline: vi.fn(),
  };
}

/** Flow in the password step with address and password. */
function filled(h = hooks()) {
  const flow = new LoginFlow(h);
  flow.editIdent('max@example.net');
  flow.submitEmail();
  flow.editPw('Safe-enough1');
  return { flow, h };
}

/** Flow in the code step (after `totp_required` with `apps`, by default the phone alone). */
async function atCode(h = hooks(), apps = APPS.slice(0, 1)) {
  mockApi({ 'POST auth/login': [{ body: { status: 'totp_required', devices: apps } }] });
  const { flow } = filled(h);
  await flow.submit();
  return { flow, h };
}

describe('helpers', () => {
  it('formats the authenticator code and the recovery code', () => {
    expect(formatOtp('12 34-567')).toBe('123456');
    expect(formatRecovery('abcd')).toBe('ABCD');
    expect(formatRecovery('abcd efgh x')).toBe('ABCD-EFGH');
    expect(formatRecovery('ab-c')).toBe('ABC');
  });

  it('says when an app was last used in calendar days of the browser time zone', () => {
    // The tests run in Europe/Berlin (UTC+1 in December).
    const now = Date.parse('2026-12-06T12:00:00.000Z');
    expect(appUsedText('2026-12-06T07:00:00.000Z', now)).toBe('Last used today');
    expect(appUsedText('2026-12-05T11:00:00.000Z', now)).toBe('Last used yesterday');
    expect(appUsedText('2026-11-02T12:00:00.000Z', now)).toBe('Last used 34 days ago');
    // A clock running behind the server's: today, never a negative count.
    expect(appUsedText('2026-12-06T12:05:00.000Z', now)).toBe('Last used today');
    // Shortly after midnight: 23:30 the evening before is yesterday, 23:00 two evenings before two days ago.
    const night = Date.parse('2026-12-06T00:00:00.000Z');
    expect(appUsedText('2026-12-05T22:30:00.000Z', night)).toBe('Last used yesterday');
    expect(appUsedText('2026-12-04T22:00:00.000Z', night)).toBe('Last used 2 days ago');
    // Late in the evening: 01:30 the same day is still today.
    expect(appUsedText('2026-12-06T00:30:00.000Z', Date.parse('2026-12-06T22:00:00.000Z'))).toBe('Last used today');
  });

  it('names a lock in seconds under a minute, otherwise in whole minutes', () => {
    expect(lockTime(30)).toBe('30 s');
    expect(lockTime(0.2)).toBe('1 s');
    expect(lockTime(61)).toBe('2 min');
    expect(lockTime(900)).toBe('15 min');
  });
});

describe('step email', () => {
  it('starts with the address and checks it here only, without a request', () => {
    const h = hooks();
    const { calls } = mockApi({});
    const flow = new LoginFlow(h);
    expect(flow.view).toBe('email');
    flow.submitEmail();
    expect(flow.idMsg).toBe('Enter your email address.');
    expect(h.fail).toHaveBeenCalledWith('id');
    flow.editIdent('max');
    expect(flow.idMsg).toBe('');
    flow.submitEmail();
    expect(flow.idMsg).toBe('Enter a valid email address.');
    expect(flow.view).toBe('email');
    // More than the server's 254 bytes (umlauts count double), though under 254 characters.
    flow.editIdent(`${'ä'.repeat(130)}@example.net`);
    flow.submitEmail();
    expect(flow.idMsg).toBe('Enter a valid email address.');
    flow.editIdent('  max@example.net ');
    flow.submitEmail();
    expect(flow.view).toBe('login');
    expect(flow.ident).toBe('max@example.net');
    expect(h.focus).toHaveBeenLastCalledWith('pw');
    expect(calls).toHaveLength(0);
  });

  it('goes back from the password with the address kept and the password dropped', () => {
    const { flow, h } = filled();
    flow.toEmail();
    expect(flow.view).toBe('email');
    expect(flow.ident).toBe('max@example.net');
    expect(flow.pw).toBe('');
    expect(h.focus).toHaveBeenLastCalledWith('id');
  });

  it('starts a fresh sign-in at the password of the given account', () => {
    const flow = new LoginFlow(hooks());
    flow.reauth('max@example.net');
    expect(flow.view).toBe('login');
    expect(flow.ident).toBe('max@example.net');
  });
});

describe('step password', () => {
  it('can sign in again after leaving a running sign-in for a reset link and coming back', async () => {
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    mockApi({
      'POST auth/login': [
        () => new Promise((resolve) => (answer = resolve)),
        { status: 422, body: { error: 'invalid_credentials', remaining: 8 } },
      ],
      'POST auth/logout': [{ status: 204 }],
    });
    const { flow, h } = filled();
    const first = flow.submit();
    expect(flow.loading).toBe(true);
    flow.route({ kind: 'newpw', token: 'tok' });
    flow.route({ kind: 'login' });
    expect(flow.loading).toBe(false);
    expect(flow.view).toBe('login');
    // The late success of the left sign-in is signed out, not applied.
    answer({ status: 200, body: { status: 'ok', user: USER } });
    await first;
    expect(h.signOut).toHaveBeenCalledExactlyOnceWith(USER.id);
    expect(h.signedIn).not.toHaveBeenCalled();
    flow.editPw('Safe-enough1');
    await flow.submit();
    expect(flow.pwNoteText).toBe('Email address or password is incorrect – 8 attempts left.');
  });

  it('requires the password before asking, and one that fits', async () => {
    const h = hooks();
    const { calls } = mockApi({});
    const { flow } = filled(h);
    flow.editPw('');
    await flow.submit();
    expect(flow.pwMsg).toBe('Enter your password.');
    expect(h.fail).toHaveBeenLastCalledWith('pw');
    flow.editPw('é'.repeat(513));
    expect(flow.pwMsg).toBe('');
    await flow.submit();
    expect(flow.pwMsg).toBe('The password is too long.');
    expect(calls).toHaveLength(0);
  });

  it('names the attempts left on wrong credentials and clears the password', async () => {
    const { calls } = mockApi({
      'POST auth/login': [
        { status: 422, body: { error: 'invalid_credentials', remaining: 4 } },
        { status: 422, body: { error: 'invalid_credentials', remaining: 1 } },
      ],
    });
    const { flow, h } = filled();
    await flow.submit();
    expect(calls[0]!.body).toEqual({ login: 'max@example.net', password: 'Safe-enough1', remember: true });
    expect(flow.pw).toBe('');
    expect(flow.pwNoteText).toBe('Email address or password is incorrect – 4 attempts left.');
    expect(h.fail).toHaveBeenLastCalledWith('pw');
    flow.editPw('x');
    expect(flow.pwNoteText).toBe('');
    await flow.submit();
    expect(flow.pwNoteText).toBe('Email address or password is incorrect – 1 attempt left.');
  });

  it('locks after 429 with a ticking time, then frees the field', async () => {
    vi.useFakeTimers();
    mockApi({ 'POST auth/login': [{ status: 429, body: { error: 'rate_limited', retry_after: 300 } }] });
    const { flow, h } = filled();
    await flow.submit();
    expect(flow.pwLocked).toBe(true);
    expect(flow.pw).toBe('');
    expect(flow.pwNoteText).toBe('Too many attempts – try again in 5 min.');
    vi.advanceTimersByTime(271_000);
    expect(flow.pwNoteText).toBe('Too many attempts – try again in 29 s.');
    // Locked: no request.
    flow.editPw('again');
    await flow.submit();
    vi.advanceTimersByTime(30_000);
    expect(flow.pwLocked).toBe(false);
    expect(flow.pwNoteText).toBe('');
    expect(h.unlocked).toHaveBeenCalledWith('pw');
    flow.dispose();
  });

  it('keeps “Stay signed in” while the sign-in runs', async () => {
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    mockApi({ 'POST auth/login': [() => new Promise((resolve) => (answer = resolve))] });
    const { flow } = filled();
    flow.toggleRemember();
    expect(flow.remember).toBe(false);
    const run = flow.submit();
    flow.toggleRemember();
    expect(flow.remember).toBe(false);
    answer({ status: 422, body: { error: 'invalid_credentials', remaining: 9 } });
    await run;
    flow.toggleRemember();
    expect(flow.remember).toBe(true);
  });

  it('shows “No connection” without an answer, everything typed stays', async () => {
    mockApi({});
    const { flow, h } = filled();
    await flow.submit();
    expect(h.offline).toHaveBeenCalledOnce();
    expect(flow.pw).toBe('Safe-enough1');
    expect(flow.pwNoteText).toBe('');
  });

  it('says in place that only administrators sign in during maintenance', async () => {
    mockApi({ 'POST auth/login': [{ status: 503, body: { error: 'maintenance' } }] });
    const { flow } = filled();
    await flow.submit();
    expect(flow.pwNoteText).toBe(
      'Maintenance is under way: only administrators can sign in right now. Please try again later.',
    );
  });

  it('says after the right password that the account is suspended and whom to contact, the input stays', async () => {
    const { calls } = mockApi({ 'POST auth/login': [{ status: 422, body: { error: 'account_suspended' } }] });
    const { flow, h } = filled();
    await flow.submit();
    expect(calls).toHaveLength(1);
    expect(flow.pwNote).toEqual({ kind: 'suspended' });
    expect(flow.pwNoteText).toBe('Your account is suspended. Please contact your administrator.');
    // Not a wrong password: the input stays, nothing is locked, and the step is the same.
    expect(flow.pw).toBe('Safe-enough1');
    expect(flow.pwLocked).toBe(false);
    expect(flow.loading).toBe(false);
    expect(flow.view).toBe('login');
    expect(h.fail).toHaveBeenLastCalledWith();
    expect(h.signedIn).not.toHaveBeenCalled();
    // Editing the password takes the sentence away.
    flow.editPw('Safe-enough12');
    expect(flow.pwNoteText).toBe('');
  });

  it('shows other answers as “Something went wrong” in place, the input stays', async () => {
    mockApi({ 'POST auth/login': [{ status: 503, body: { error: 'busy' } }] });
    const { flow, h } = filled();
    await flow.submit();
    expect(flow.pwNoteText).toBe('Something went wrong. Please try again.');
    expect(flow.pw).toBe('Safe-enough1');
    expect(h.fail).toHaveBeenLastCalledWith();
  });

  it('stays busy after the sign-in until the page leaves', async () => {
    mockApi({ 'POST auth/login': [{ body: { status: 'ok', user: USER } }] });
    const { flow, h } = filled();
    await flow.submit();
    expect(h.signedIn).toHaveBeenCalledOnce();
    expect(flow.loading).toBe(true);
    expect(flow.busy).toBe(true);
    // Back in the browser meanwhile: the page is leaving anyway.
    flow.route({ kind: 'forgot' });
    expect(flow.view).toBe('login');
  });

  it('is usable again with “Something went wrong” if the account is not signed in afterwards', async () => {
    const { calls } = mockApi({ 'POST auth/login': [{ body: { status: 'ok', user: USER } }] });
    const h = hooks();
    h.signedIn.mockResolvedValueOnce(false);
    const { flow } = filled(h);
    await flow.submit();
    expect(flow.loading).toBe(false);
    expect(flow.pwNoteText).toBe('Something went wrong. Please try again.');
    // Signed in at the server already: "Sign in" loads the account again, it sends nothing again.
    await flow.submit();
    expect(calls).toHaveLength(1);
    expect(h.signedIn).toHaveBeenCalledTimes(2);
  });

  it('keeps the account retry when a route that came in meanwhile stays on the sign-in', async () => {
    const { calls } = mockApi({ 'POST auth/login': [{ body: { status: 'ok', user: USER } }] });
    const h = hooks();
    let done: (ok: boolean) => void = () => {};
    h.signedIn.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)));
    const { flow } = filled(h);
    const run = flow.submit();
    await vi.waitFor(() => expect(h.signedIn).toHaveBeenCalled());
    // Forward to /login/forgot and back: the last route is the sign-in's own.
    flow.route({ kind: 'forgot' });
    flow.route({ kind: 'login' });
    done(false);
    await run;
    expect(flow.view).toBe('login');
    await flow.submit();
    expect(calls).toHaveLength(1);
    expect(h.signedIn).toHaveBeenCalledTimes(2);
  });

  it('applies a route that came in while the account loaded, if it does not load', async () => {
    mockApi({ 'POST auth/login': [{ body: { status: 'ok', user: USER } }] });
    const h = hooks();
    let done: (ok: boolean) => void = () => {};
    h.signedIn.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)));
    const { flow } = filled(h);
    const run = flow.submit();
    await vi.waitFor(() => expect(h.signedIn).toHaveBeenCalled());
    flow.route({ kind: 'forgot' });
    expect(flow.view).toBe('login');
    done(false);
    await run;
    expect(flow.view).toBe('forgot');
  });

  it('does not change the step while a request is running', async () => {
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    mockApi({ 'POST auth/login': [() => new Promise((resolve) => (answer = resolve))] });
    const { flow } = filled();
    const run = flow.submit();
    flow.toEmail();
    flow.openForgot();
    expect(flow.view).toBe('login');
    answer({ status: 422, body: { error: 'invalid_credentials', remaining: 9 } });
    await run;
  });

  it('goes to the code step with active multi-factor, the password dropped', async () => {
    const { flow, h } = await atCode();
    expect(flow.view).toBe('otp');
    expect(flow.pw).toBe('');
    expect(flow.loading).toBe(false);
    expect(h.focus).toHaveBeenLastCalledWith('otp');
  });
});

describe('required setup of an authenticator app', () => {
  /** Flow in the setup (after `totp_setup_required`). */
  async function atSetup(h = hooks()) {
    mockApi({ 'POST auth/login': [{ body: { status: 'totp_setup_required' } }] });
    const { flow } = filled(h);
    await flow.submit();
    return { flow, h };
  }

  it('sets an app up after the password when the organization requires one, the password dropped', async () => {
    const { flow, h } = await atSetup();
    expect(flow.view).toBe('setup');
    expect(flow.pw).toBe('');
    expect(flow.loading).toBe(false);
    // The setup focuses its own step.
    expect(h.focus).not.toHaveBeenCalledWith('otp');
    expect(h.signedIn).not.toHaveBeenCalled();
  });

  it('"Back" returns to the password with the address kept', async () => {
    const { flow, h } = await atSetup();
    flow.leaveSetup();
    expect([flow.view, flow.ident, flow.pw, flow.expired]).toEqual(['login', 'max@example.net', '', false]);
    expect(h.focus).toHaveBeenLastCalledWith('pw');
  });

  it('an intermediate step that ran out needs the password again with "Sign-in expired"', async () => {
    const { flow } = await atSetup();
    flow.setupExpired();
    expect(flow.view).toBe('login');
    expect(flow.pwMsg).toBe('Sign-in expired – enter your password again.');
    // Only from the setup.
    flow.editPw('x');
    flow.setupExpired();
    expect(flow.expired).toBe(false);
  });

  it('loads the account once the setup signed in; a route that came in meanwhile applies if it does not load', async () => {
    const { flow, h } = await atSetup();
    expect(await flow.setupSignedIn()).toBe(true);
    expect(h.signedIn).toHaveBeenCalledOnce();

    let done: (ok: boolean) => void = () => {};
    h.signedIn.mockImplementationOnce(() => new Promise<boolean>((resolve) => (done = resolve)));
    const run = flow.setupSignedIn();
    flow.route({ kind: 'forgot' });
    expect(flow.view).toBe('setup');
    done(false);
    expect(await run).toBe(false);
    expect(flow.view).toBe('forgot');
  });

  it('tells the setup when the session ended before the account loaded', async () => {
    const { flow, h } = await atSetup();
    h.signedIn.mockResolvedValueOnce('out');
    expect(await flow.setupSignedIn()).toBe('out');
  });
});

describe('resend', () => {
  it('reports a resend without an answer only while “Email sent” is open', async () => {
    mockApi({ 'POST auth/password/forgot': [{ status: 202 }] });
    const h = hooks();
    const flow = new LoginFlow(h);
    flow.openForgot();
    flow.editEmail('max@example.net');
    await flow.submitForgot();
    expect(flow.view).toBe('sent');
    flow.locks.clear('resend');
    let fail: (error: Error) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise((_, reject) => (fail = reject))),
    );
    const sent = flow.resend();
    flow.backToLogin();
    fail(new TypeError('Failed to fetch'));
    await sent;
    expect(h.offline).not.toHaveBeenCalled();
    expect(flow.resendNote).toBeNull();
    // Still on "Email sent": "No connection".
    flow.openForgot();
    flow.editEmail('max@example.net');
    mockApi({ 'POST auth/password/forgot': [{ status: 202 }] });
    await flow.submitForgot();
    flow.locks.clear('resend');
    mockApi({});
    await flow.resend();
    expect(h.offline).toHaveBeenCalledOnce();
  });
});

describe('steps code and recovery code', () => {
  it('keeps “Verify” greyed out until every box is filled; Enter then only moves to the boxes', async () => {
    const { flow, h } = await atCode();
    const { calls } = mockApi({ 'POST auth/totp': [{ body: { status: 'ok', user: USER } }] });
    flow.editOtp('12 34 5');
    expect(flow.otp).toBe('12345');
    expect(flow.codeReady).toBe(false);
    await flow.submitCode();
    expect(h.missing).toHaveBeenCalledWith('otp');
    expect(calls).toHaveLength(0);
    // The sixth digit does not send by itself.
    flow.editOtp('123456');
    expect(flow.codeReady).toBe(true);
    expect(calls).toHaveLength(0);
    await flow.submitCode();
    expect(calls[0]!.body).toEqual({ code: '123456', code_app: 'd1' });
    expect(h.signedIn).toHaveBeenCalledOnce();
    expect(flow.codeLoading).toBe(true);
  });

  it('signs out the session a code created after its step was left', async () => {
    const { flow, h } = await atCode();
    const reply = Promise.withResolvers<{ body: unknown }>();
    mockApi({ 'POST auth/totp': [() => reply.promise] });
    flow.editOtp('123456');
    const checking = flow.submitCode();
    flow.route({ kind: 'forgot' });
    reply.resolve({ body: { status: 'ok', user: USER } });
    await checking;
    expect(h.signOut).toHaveBeenCalledExactlyOnceWith(USER.id);
    expect(h.signedIn).not.toHaveBeenCalled();
  });

  it('names the attempts left on a wrong code and a used code by itself, with the app', async () => {
    const { flow, h } = await atCode();
    mockApi({
      'POST auth/totp': [
        { status: 422, body: { error: 'invalid_code', remaining: 3 } },
        { status: 422, body: { error: 'code_used' } },
      ],
    });
    flow.editOtp('111111');
    await flow.submitCode();
    expect(flow.otp).toBe('');
    expect(flow.codeNoteText).toBe('Invalid code from “Phone” – 3 attempts left.');
    expect(h.fail).toHaveBeenLastCalledWith('otp');
    flow.editOtp('222222');
    expect(flow.codeNoteText).toBe('');
    await flow.submitCode();
    expect(flow.codeNoteText).toBe('Code already used – wait for the next one in “Phone”.');
  });

  it('names the last attempt with the app', async () => {
    const { flow } = await atCode();
    mockApi({ 'POST auth/totp': [{ status: 422, body: { error: 'invalid_code', remaining: 1 } }] });
    flow.editOtp('111111');
    await flow.submitCode();
    expect(flow.codeNoteText).toBe('Invalid code from “Phone” – 1 attempt left.');
  });

  it('offers the apps, preselects the one used last and sends the code for the chosen one', async () => {
    const { flow } = await atCode(hooks(), APPS);
    expect(flow.apps).toEqual(APPS);
    expect(flow.manyApps).toBe(true);
    expect(flow.app?.id).toBe('d2');
    flow.editOtp('123');
    // Another app clears the code (and an answer for the other app).
    flow.pickApp('d1');
    expect(flow.app?.id).toBe('d1');
    expect(flow.otp).toBe('');
    flow.editOtp('123456');
    const { calls } = mockApi({ 'POST auth/totp': [{ status: 422, body: { error: 'invalid_code', remaining: 4 } }] });
    await flow.submitCode();
    expect(calls[0]!.body).toEqual({ code: '123456', code_app: 'd1' });
    expect(flow.codeNoteText).toBe('Invalid code from “Phone” – 4 attempts left.');
    flow.pickApp('d2');
    expect(flow.codeNoteText).toBe('');
  });

  it('keeps the chosen app for the tab, as long as the account has it', async () => {
    const first = await atCode(hooks(), APPS);
    first.flow.pickApp('d1');
    expect(sessionStorage.getItem('roedy.hub.login.app')).toBe('d1');
    // The next sign-in in this tab offers it again.
    const again = await atCode(hooks(), APPS);
    expect(again.flow.app?.id).toBe('d1');
    // Another account's apps: the one used last.
    const other = await atCode(hooks(), [
      { id: 'e1', name: 'Work phone', last_used_at: '2026-10-01T08:00:00.000Z' },
      { id: 'e2', name: 'Watch', last_used_at: '2026-10-01T08:00:00.000Z' },
    ]);
    expect(other.flow.app?.id).toBe('e1');
  });

  it('takes no other app while a code is checked, while locked or one it does not offer', async () => {
    vi.useFakeTimers();
    const { flow } = await atCode(hooks(), APPS);
    flow.pickApp('gone');
    expect(flow.app?.id).toBe('d2');
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    mockApi({ 'POST auth/totp': [() => new Promise((resolve) => (answer = resolve))] });
    flow.editOtp('111111');
    const run = flow.submitCode();
    flow.pickApp('d1');
    expect(flow.app?.id).toBe('d2');
    answer({ status: 429, body: { error: 'rate_limited', retry_after: 60 } });
    await run;
    expect(flow.codeLocked).toBe(true);
    flow.pickApp('d1');
    expect(flow.app?.id).toBe('d2');
    flow.dispose();
  });

  it('loads the account again after a code was accepted, without sending the code again', async () => {
    const h = hooks();
    h.signedIn.mockResolvedValueOnce(false);
    const { flow } = await atCode(h);
    const { calls } = mockApi({ 'POST auth/totp': [{ body: { status: 'ok', user: USER } }] });
    flow.editOtp('123456');
    await flow.submitCode();
    expect(flow.codeNoteText).toBe('Something went wrong. Please try again.');
    await flow.submitCode();
    expect(calls).toHaveLength(1);
    expect(h.signedIn).toHaveBeenCalledTimes(2);
  });

  it('names the attempts left for a used recovery code, without an app', async () => {
    const { flow } = await atCode();
    flow.switchCode();
    mockApi({ 'POST auth/recovery': [{ status: 422, body: { error: 'code_used', remaining: 3 } }] });
    flow.editBc('ABCD-EFGH');
    await flow.submitCode();
    expect(flow.codeNoteText).toBe('Invalid code – 3 attempts left.');
  });

  it('switches to the recovery code and back, the code cleared', async () => {
    const { flow, h } = await atCode();
    flow.editOtp('123');
    flow.switchCode();
    expect(flow.view).toBe('backup');
    expect(flow.otp).toBe('');
    expect(h.focus).toHaveBeenLastCalledWith('bc');
    const { calls } = mockApi({
      'POST auth/recovery': [{ status: 422, body: { error: 'invalid_code', remaining: 1 } }],
    });
    flow.editBc('abcd efgh');
    expect(flow.bc).toBe('ABCD-EFGH');
    expect(flow.codeReady).toBe(true);
    await flow.submitCode();
    expect(calls[0]!.body).toEqual({ code: 'ABCD-EFGH' });
    expect(flow.codeNoteText).toBe('Invalid code – 1 attempt left.');
    flow.switchCode();
    expect(flow.view).toBe('otp');
  });

  it('locks both kinds after 429; beyond the intermediate step the password is needed again', async () => {
    vi.useFakeTimers();
    const { flow } = await atCode();
    mockApi({ 'POST auth/totp': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }] });
    flow.editOtp('111111');
    await flow.submitCode();
    expect(flow.codeLocked).toBe(true);
    expect(flow.codeReady).toBe(false);
    expect(flow.codeNoteText).toBe('Too many attempts – try again in 15 min. Enter your password again afterwards.');
    expect(flow.codeLockSr).toBe(
      'Too many attempts. Entry is locked for a moment. Enter your password again afterwards.',
    );
    flow.switchCode();
    expect(flow.codeLocked).toBe(true);
    flow.dispose();
  });

  it('names only the wait time for short locks (limit per IP address)', async () => {
    vi.useFakeTimers();
    const { flow } = await atCode();
    mockApi({ 'POST auth/totp': [{ status: 429, body: { error: 'rate_limited', retry_after: 30 } }] });
    flow.editOtp('111111');
    await flow.submitCode();
    expect(flow.codeNoteText).toBe('Too many attempts – try again in 30 s.');
    expect(flow.codeLockSr).toBe('Too many attempts. Entry is locked for a moment.');
    flow.dispose();
  });

  it('goes back to the password with “Sign-in expired” on login_expired', async () => {
    const { flow, h } = await atCode();
    mockApi({ 'POST auth/totp': [{ status: 422, body: { error: 'login_expired' } }] });
    flow.editOtp('111111');
    await flow.submitCode();
    expect(flow.view).toBe('login');
    expect(flow.pwMsg).toBe('Sign-in expired – enter your password again.');
    expect(h.focus).toHaveBeenLastCalledWith('pw');
    flow.editPw('a');
    expect(flow.pwMsg).toBe('');
  });

  it('shows other answers as “Something went wrong” under the boxes', async () => {
    const { flow } = await atCode();
    mockApi({ 'POST auth/totp': [{ status: 500, body: { error: 'internal' } }] });
    flow.editOtp('111111');
    await flow.submitCode();
    expect(flow.codeNoteText).toBe('Something went wrong. Please try again.');
    expect(flow.otp).toBe('111111');
  });

  it('“Back” waits for the response of the code, then returns to the password', async () => {
    const { flow } = await atCode();
    let answer: (a: { status: number; body: unknown }) => void = () => {};
    mockApi({ 'POST auth/totp': [() => new Promise((resolve) => (answer = resolve))] });
    flow.editOtp('111111');
    const run = flow.submitCode();
    flow.leaveOtp();
    expect(flow.view).toBe('otp');
    answer({ status: 422, body: { error: 'invalid_code', remaining: 4 } });
    await run;
    flow.leaveOtp();
    expect(flow.view).toBe('login');
    expect(flow.ident).toBe('max@example.net');
    expect(flow.pw).toBe('');
  });
});

describe('reset password', () => {
  it('takes the identifier from “Forgot password?” and changes the route', () => {
    const { flow, h } = filled();
    flow.openForgot();
    expect(flow.view).toBe('forgot');
    expect(flow.ident).toBe('max@example.net');
    expect(h.navigate).toHaveBeenCalledWith('forgot');
    // The route follows; the step stays.
    flow.route({ kind: 'forgot' });
    expect(flow.ident).toBe('max@example.net');
  });

  it('opens /login/forgot directly with an empty field', () => {
    const { flow, h } = filled();
    flow.route({ kind: 'forgot' });
    expect(flow.view).toBe('forgot');
    expect(flow.ident).toBe('');
    expect(h.focus).toHaveBeenCalledWith('fg');
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it('checks the address and then always shows “Email sent”', async () => {
    vi.useFakeTimers();
    const { calls } = mockApi({ 'POST auth/password/forgot': [{ status: 202 }, { status: 202 }] });
    const h = hooks();
    const flow = new LoginFlow(h);
    flow.route({ kind: 'forgot' });
    await flow.submitForgot();
    expect(flow.fgMsg).toBe('Enter your email address.');
    flow.editEmail('max@');
    await flow.submitForgot();
    expect(flow.fgMsg).toBe('Enter a valid email address.');
    expect(h.fail).toHaveBeenLastCalledWith('fg');
    expect(calls).toHaveLength(0);
    flow.editEmail(' max@example.net ');
    await flow.submitForgot();
    expect(calls[0]?.body).toEqual({ email: 'max@example.net' });
    expect(flow.view).toBe('sent');
    expect(flow.sentTo).toBe('max@example.net');
    expect(flow.resendLabel).toBe('Resend in 0:30');
    expect(flow.resendState).toBe('wait');
    expect(flow.resendBlocked).toBe(true);
    expect(flow.resendNote).toBeNull();
    await flow.resend();
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(30_000);
    expect(flow.resendLabel).toBe('Resend');
    expect(flow.resendState).toBe('ready');
    await flow.resend();
    expect(calls).toHaveLength(2);
    expect(flow.resendLabel).toBe('Resend in 0:30');
    expect(flow.resendLimited).toBe(false);
    expect(flow.resendNote).toEqual({ tone: 'ok', text: 'Email sent again.' });
    flow.dispose();
  });

  it('sends nothing and checks nothing without a system mail', async () => {
    const { calls } = mockApi({ 'POST auth/password/forgot': [{ status: 202 }] });
    const h = hooks();
    const flow = new LoginFlow(h);
    flow.route({ kind: 'forgot' });
    session.config = { setup_required: false, system_mail_configured: false };
    await flow.submitForgot();
    flow.editEmail('max@example.net');
    await flow.submitForgot();
    expect([flow.view, flow.fgMsg, flow.fgLoading]).toEqual(['forgot', '', false]);
    expect(h.fail).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
    // Set up meanwhile: the link goes out.
    session.config = { setup_required: false, system_mail_configured: true };
    await flow.submitForgot();
    expect(flow.view).toBe('sent');
    flow.dispose();
  });

  it('locks “Send link” and “Resend” after 429', async () => {
    vi.useFakeTimers();
    mockApi({
      'POST auth/password/forgot': [
        { status: 429, body: { error: 'rate_limited', retry_after: 360 } },
        { status: 202 },
        { status: 429, body: { error: 'rate_limited', retry_after: 360 } },
      ],
    });
    const h = hooks();
    const flow = new LoginFlow(h);
    flow.route({ kind: 'forgot' });
    flow.editEmail('max@example.net');
    await flow.submitForgot();
    expect(flow.fgLocked).toBe(true);
    expect(flow.fgLockText).toBe('Too many attempts – try again in 6\u00a0min.');
    vi.advanceTimersByTime(60_000);
    expect(flow.fgLockText).toBe('Too many attempts – try again in 5\u00a0min.');
    expect(flow.view).toBe('forgot');
    expect(flow.ident).toBe('max@example.net');
    expect(h.fail).toHaveBeenCalledWith();
    vi.advanceTimersByTime(300_000);
    expect(flow.fgLocked).toBe(false);
    expect(flow.fgLockText).toBe('');
    await flow.submitForgot();
    expect(flow.view).toBe('sent');
    vi.advanceTimersByTime(30_000);
    await flow.resend();
    expect(flow.resendLabel).toBe('Resend in 6:00');
    expect(flow.resendBlocked).toBe(true);
    expect(flow.resendLimited).toBe(true);
    expect(flow.resendNote).toEqual({
      tone: 'err',
      text: 'Too many attempts – try again in 6\u00a0min.',
      sr: 'Too many attempts. Entry is locked for a moment.',
    });
    vi.advanceTimersByTime(360_000);
    expect(flow.resendLimited).toBe(false);
    expect(flow.resendNote).toBeNull();
    expect(flow.resendLabel).toBe('Resend');
    flow.dispose();
  });

  it('names and resends the address the request sent, not one typed while it ran', async () => {
    vi.useFakeTimers();
    let answer: () => void = () => undefined;
    const { calls } = mockApi({
      'POST auth/password/forgot': [
        () => new Promise<{ status: number }>((resolve) => (answer = () => resolve({ status: 202 }))),
        { status: 202 },
      ],
    });
    const flow = new LoginFlow(hooks());
    flow.route({ kind: 'forgot' });
    flow.editEmail(' max@example.net ');
    const sending = flow.submitForgot();
    flow.editEmail('other@example.net');
    answer();
    await sending;
    expect(flow.view).toBe('sent');
    expect(flow.sentTo).toBe('max@example.net');
    vi.advanceTimersByTime(30_000);
    await flow.resend();
    expect(calls.map((c) => c.body)).toEqual([{ email: 'max@example.net' }, { email: 'max@example.net' }]);
    flow.dispose();
  });

  it('blocks “Resend” while it runs and starts the countdown again', async () => {
    vi.useFakeTimers();
    mockApi({ 'POST auth/password/forgot': [{ status: 202 }] });
    const flow = new LoginFlow(hooks());
    flow.route({ kind: 'forgot' });
    flow.editEmail('max@example.net');
    await flow.submitForgot();
    vi.advanceTimersByTime(30_000);
    expect(flow.resendBlocked).toBe(false);
    let answer: (res: Response) => void = () => undefined;
    const fetch = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    vi.stubGlobal('fetch', fetch);
    const running = flow.resend();
    expect(flow.resending).toBe(true);
    expect(flow.resendBlocked).toBe(true);
    expect(flow.resendState).toBe('busy');
    expect(flow.resendLabel).toBe('Sending …');
    // A second press while it runs sends nothing.
    await flow.resend();
    expect(fetch).toHaveBeenCalledOnce();
    answer(new Response(null, { status: 202 }));
    await running;
    expect(flow.resending).toBe(false);
    expect(flow.resendLabel).toBe('Resend in 0:30');
    expect(flow.resendLimited).toBe(false);
    flow.dispose();
  });

  it('shows “Something went wrong” under the field until the address is edited', async () => {
    mockApi({ 'POST auth/password/forgot': [{ status: 500, body: { error: 'internal' } }] });
    const h = hooks();
    const flow = new LoginFlow(h);
    flow.route({ kind: 'forgot' });
    flow.editEmail('max@example.net');
    await flow.submitForgot();
    expect(flow.view).toBe('forgot');
    expect(flow.fgSrv).toBe(true);
    expect(h.fail).toHaveBeenCalledWith();
    expect(h.offline).not.toHaveBeenCalled();
    flow.editEmail('max@example.org');
    expect(flow.fgSrv).toBe(false);
  });

  it('shows “No connection” when “Send link” gets no answer, the address kept', async () => {
    mockApi({});
    const h = hooks();
    const flow = new LoginFlow(h);
    flow.route({ kind: 'forgot' });
    flow.editEmail('max@example.net');
    await flow.submitForgot();
    expect(h.offline).toHaveBeenCalledOnce();
    expect(flow.fgSrv).toBe(false);
    expect(flow.ident).toBe('max@example.net');
  });

  it('says “Something went wrong” under “Resend” after another failure', async () => {
    vi.useFakeTimers();
    mockApi({ 'POST auth/password/forgot': [{ status: 202 }, { status: 500, body: { error: 'internal' } }] });
    const h = hooks();
    const flow = new LoginFlow(h);
    flow.route({ kind: 'forgot' });
    flow.editEmail('max@example.net');
    await flow.submitForgot();
    vi.advanceTimersByTime(30_000);
    await flow.resend();
    expect(flow.resendNote).toEqual({ tone: 'err', text: 'Something went wrong. Please try again.' });
    expect(flow.resendBlocked).toBe(false);
    expect(h.offline).not.toHaveBeenCalled();
    flow.dispose();
  });

  it('ignores a resend that answers after another address was sent', async () => {
    vi.useFakeTimers();
    let answer: () => void = () => undefined;
    mockApi({
      'POST auth/password/forgot': [
        { status: 202 },
        () => new Promise<{ status: number }>((resolve) => (answer = () => resolve({ status: 202 }))),
        { status: 202 },
      ],
    });
    const flow = new LoginFlow(hooks());
    flow.route({ kind: 'forgot' });
    flow.editEmail('max@example.net');
    await flow.submitForgot();
    vi.advanceTimersByTime(30_000);
    const old = flow.resend();
    flow.otherEmail();
    flow.editEmail('other@example.net');
    await flow.submitForgot();
    expect(flow.sentTo).toBe('other@example.net');
    answer();
    await old;
    expect(flow.resendNote).toBeNull();
    flow.dispose();
  });

  it('ignores a rate limit that answers after another address was sent', async () => {
    vi.useFakeTimers();
    let answer: () => void = () => undefined;
    mockApi({
      'POST auth/password/forgot': [
        { status: 202 },
        () =>
          new Promise<{ status: number; body: unknown }>(
            (resolve) => (answer = () => resolve({ status: 429, body: { error: 'rate_limited', retry_after: 360 } })),
          ),
        { status: 202 },
      ],
    });
    const flow = new LoginFlow(hooks());
    flow.route({ kind: 'forgot' });
    flow.editEmail('max@example.net');
    await flow.submitForgot();
    vi.advanceTimersByTime(30_000);
    const old = flow.resend();
    flow.otherEmail();
    flow.editEmail('other@example.net');
    await flow.submitForgot();
    answer();
    await old;
    expect(flow.resendLimited).toBe(false);
    expect(flow.resendNote).toBeNull();
    expect(flow.resendLabel).toBe('Resend in 0:30');
    flow.dispose();
  });

  it('returns from “Check your inbox” to the address on “Use a different email”', async () => {
    mockApi({ 'POST auth/password/forgot': [{ status: 202 }] });
    const h = hooks();
    const flow = new LoginFlow(h);
    flow.route({ kind: 'forgot' });
    flow.editEmail(' max@example.net ');
    await flow.submitForgot();
    flow.otherEmail();
    expect(flow.view).toBe('forgot');
    expect(flow.ident).toBe('max@example.net');
    expect(h.focus).toHaveBeenLastCalledWith('fg');
    expect(h.navigate).not.toHaveBeenCalled();
    flow.dispose();
  });

  it('leads back to sign-in or, when signed in, to the home page', () => {
    const { flow, h } = filled();
    flow.openForgot();
    flow.fgBack(true);
    expect(h.home).toHaveBeenCalledOnce();
    flow.fgBack(false);
    expect(flow.view).toBe('login');
    expect(h.navigate).toHaveBeenLastCalledWith('login');
    expect(h.focus).toHaveBeenLastCalledWith('pw');
  });

  it('goes to sign-in on “Back” in the browser without a new navigation', () => {
    const { flow, h } = filled();
    flow.openForgot();
    h.navigate.mockClear();
    flow.route({ kind: 'login' });
    expect(flow.view).toBe('login');
    expect(h.navigate).not.toHaveBeenCalled();
  });
});

describe('set a new password', () => {
  function atNewPw(h = hooks()) {
    const flow = new LoginFlow(h);
    flow.route({ kind: 'newpw', token: TOKEN });
    return { flow, h };
  }

  /** The requests that save (the page checks the link with a `GET` on opening). */
  const saves = <T extends { method: string }>(calls: T[]) => calls.filter((c) => c.method === 'POST');

  /** Both passwords filled in, ready to save. */
  function ready(h = hooks()) {
    const { flow } = atNewPw(h);
    flow.editNp('New-password1');
    flow.editNp2('New-password1');
    return { flow, h };
  }

  it('opens the step from the link, focusing the new password', () => {
    const { flow, h } = atNewPw();
    expect(flow.view).toBe('newpw');
    expect(flow.np).toBe('');
    expect(flow.np2).toBe('');
    expect(flow.npReady).toBe(false);
    expect(h.focus).toHaveBeenCalledWith('np');
  });

  it('checks the link on opening and names its account for password managers', async () => {
    const { calls } = mockApi({ [`GET auth/password/reset/${TOKEN}`]: [{ body: { email: 'max@example.net' } }] });
    const { flow } = atNewPw();
    expect(flow.npEmail).toBe('');
    await vi.waitFor(() => expect(flow.npEmail).toBe('max@example.net'));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET auth/password/reset/${TOKEN}`]);
    expect(flow.view).toBe('newpw');
  });

  it('opens “Link expired or invalid” at once for a spent link, typed passwords discarded', async () => {
    mockApi({ [`GET auth/password/reset/${TOKEN}`]: [{ status: 422, body: { error: 'invalid_token' } }] });
    const { flow } = atNewPw();
    flow.editNp('New-password1');
    await vi.waitFor(() => expect(flow.view).toBe('linkbad'));
    expect(flow.np).toBe('');
    expect(flow.npEmail).toBe('');
  });

  it('leaves the page as it is when the check gets another answer', async () => {
    mockApi({
      [`GET auth/password/reset/${TOKEN}`]: [{ status: 429, body: { error: 'rate_limited', retry_after: 60 } }],
    });
    const { flow, h } = atNewPw();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(flow.view).toBe('newpw');
    expect(h.offline).not.toHaveBeenCalled();
  });

  it('shows “No connection” when the check gets no answer and checks again once the server answers', async () => {
    const lost = () => Promise.reject(new TypeError('offline'));
    const { calls } = mockApi({
      [`GET auth/password/reset/${TOKEN}`]: [lost, { body: { email: 'max@example.net' } }],
    });
    const { flow, h } = atNewPw();
    flow.editNp('New-password1');
    await vi.waitFor(() => expect(h.offline).toHaveBeenCalledOnce());
    expect(flow.view).toBe('newpw');
    flow.online();
    await vi.waitFor(() => expect(flow.npEmail).toBe('max@example.net'));
    expect(flow.np).toBe('New-password1');
    // Checked by now: “No connection” over a later request does not check it once more.
    flow.online();
    expect(calls).toHaveLength(2);
  });

  it('leaves the page as it is when only the check gets no answer and the hub is there', async () => {
    const lost = () => Promise.reject(new TypeError('offline'));
    const { calls } = mockApi({ [`GET auth/password/reset/${TOKEN}`]: [lost, lost], [ASKED]: [{ body: {} }] });
    const { flow, h } = atNewPw();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(flow.view).toBe('newpw');
    // Saving checks the link: an answer of the hub does not repeat it.
    flow.online();
    expect(calls).toHaveLength(2);
    expect(h.offline).not.toHaveBeenCalled();
  });

  it('does not check a lost link again on another step', async () => {
    const { calls } = mockApi({
      [`GET auth/password/reset/${TOKEN}`]: [() => Promise.reject(new TypeError('offline'))],
    });
    const { flow, h } = atNewPw();
    await vi.waitFor(() => expect(h.offline).toHaveBeenCalledOnce());
    flow.route({ kind: 'login' });
    flow.online();
    expect(calls).toHaveLength(1);
  });

  it('ignores the check’s answer once the page shows another link or step', async () => {
    let answer: (value: { status: number; body: unknown }) => void = () => undefined;
    mockApi({ [`GET auth/password/reset/${TOKEN}`]: [() => new Promise((resolve) => (answer = resolve))] });
    const { flow } = atNewPw();
    flow.route({ kind: 'login' });
    answer({ status: 422, body: { error: 'invalid_token' } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(flow.view).toBe('email');
  });

  it('is ready once all four chips are met and the password fits', () => {
    const { flow } = atNewPw();
    flow.editNp('short');
    flow.editNp2('short');
    expect([flow.npOk, flow.npMatch, flow.npReady]).toEqual([false, true, false]);
    flow.editNp('New-password1');
    expect([flow.npOk, flow.npMatch, flow.npReady]).toEqual([true, false, false]);
    flow.editNp2('New-password1');
    expect(flow.npReady).toBe(true);
    // Over 1024 bytes: the message at once, not ready; it goes as soon as the password fits.
    const long = `Aa1${'ü'.repeat(511)}`;
    flow.editNp(long);
    flow.editNp2(long);
    expect(flow.npMsg).toBe('The password is too long.');
    expect(flow.npReady).toBe(false);
    flow.editNp('New-password1');
    expect(flow.npMsg).toBeNull();
  });

  it('moves to the field that is missing something, without a request', async () => {
    const { calls } = mockApi({});
    const { flow, h } = atNewPw();
    await flow.submitNp();
    expect(h.missing).toHaveBeenLastCalledWith('np');
    flow.editNp('New-password1');
    await flow.submitNp();
    expect(h.missing).toHaveBeenLastCalledWith('np2');
    expect(flow.np2Msg).toBeNull();
    expect(h.fail).not.toHaveBeenCalled();
    expect(saves(calls)).toHaveLength(0);
  });

  it('shows the mismatch under a filled confirmation that differs; editing either clears it', async () => {
    const { calls } = mockApi({});
    const { flow, h } = atNewPw();
    flow.editNp('New-password1');
    flow.editNp2('New-password2');
    await flow.submitNp();
    expect(flow.np2Msg).toBe('The passwords don’t match.');
    expect(h.fail).toHaveBeenCalledWith('np2');
    flow.editNp2('New-password');
    expect(flow.np2Msg).toBeNull();
    await flow.submitNp();
    expect(flow.np2Msg).not.toBeNull();
    flow.editNp('New-password');
    expect(flow.np2Msg).toBeNull();
    expect(saves(calls)).toHaveLength(0);
  });

  it('reports “Password changed” without sign-in, the passwords cleared', async () => {
    const { calls } = mockApi({
      [`POST auth/password/reset/${TOKEN}`]: [{ body: { status: 'ok', sessions_ended: 2 } }],
    });
    const { flow, h } = ready();
    const pending = flow.submitNp();
    expect(flow.npLoading).toBe(true);
    await pending;
    expect(saves(calls)[0]?.body).toEqual({ password: 'New-password1' });
    expect(flow.view).toBe('pwdone');
    expect(flow.pwDoneEnded).toBe(true);
    expect([flow.np, flow.np2]).toEqual(['', '']);
    expect(h.passwordReset).toHaveBeenCalledOnce();
    flow.pwDoneLogin();
    expect(flow.view).toBe('email');
    expect(flow.ident).toBe('');
    expect(flow.pw).toBe('');
    expect(h.navigate).toHaveBeenCalledWith('login');
    expect(h.focus).toHaveBeenLastCalledWith('id');
  });

  it('knows whether devices were signed out', async () => {
    mockApi({ [`POST auth/password/reset/${TOKEN}`]: [{ body: { status: 'ok', sessions_ended: 0 } }] });
    const { flow } = ready();
    await flow.submitNp();
    expect(flow.view).toBe('pwdone');
    expect(flow.pwDoneEnded).toBe(false);
  });

  it('reports a changed password also after “Back” in the browser', async () => {
    let answer: (value: { body: unknown }) => void = () => undefined;
    mockApi({ [`POST auth/password/reset/${TOKEN}`]: [() => new Promise((resolve) => (answer = resolve))] });
    const { flow, h } = ready();
    const pending = flow.submitNp();
    flow.backToLogin();
    expect(flow.view).toBe('newpw');
    flow.route({ kind: 'login' });
    answer({ body: { status: 'ok', sessions_ended: 1 } });
    await pending;
    expect(h.passwordReset).toHaveBeenCalledOnce();
    expect(flow.view).toBe('email');
  });

  it('shows “Link expired or invalid”, the passwords discarded, and requests a new one', async () => {
    mockApi({ [`POST auth/password/reset/${TOKEN}`]: [{ status: 422, body: { error: 'invalid_token' } }] });
    const { flow, h } = ready();
    await flow.submitNp();
    expect(flow.view).toBe('linkbad');
    expect([flow.np, flow.np2]).toEqual(['', '']);
    flow.ident = 'old@example.com';
    flow.reqNewLink();
    expect(flow.view).toBe('forgot');
    expect(flow.ident).toBe('');
    expect(h.navigate).toHaveBeenCalledWith('forgot');
    expect(h.focus).toHaveBeenLastCalledWith('fg');
  });

  it('goes back to sign-in from “Link expired or invalid” with the identifier kept', async () => {
    mockApi({ [`POST auth/password/reset/${TOKEN}`]: [{ status: 422, body: { error: 'invalid_token' } }] });
    const { flow, h } = ready();
    flow.ident = 'max@example.net';
    await flow.submitNp();
    flow.backToLogin();
    expect(flow.view).toBe('login');
    expect(flow.ident).toBe('max@example.net');
    expect(h.navigate).toHaveBeenLastCalledWith('login');
    expect(h.focus).toHaveBeenLastCalledWith('pw');
  });

  it('takes over the rules of the server until the password is edited, and “too long”', async () => {
    mockApi({
      [`POST auth/password/reset/${TOKEN}`]: [
        { status: 422, body: { error: 'invalid', fields: { password: { code: 'policy', rules: ['case', 'num'] } } } },
        { status: 422, body: { error: 'invalid', fields: { password: { code: 'too_long' } } } },
      ],
    });
    const { flow, h } = ready();
    await flow.submitNp();
    // The first named rule's error; the named chips red; the passwords stay.
    expect(flow.npMsg).toBe('The new password needs upper- and lowercase letters.');
    expect(flow.npBad).toEqual(['case', 'num']);
    expect(flow.npReady).toBe(false);
    expect(h.fail).toHaveBeenLastCalledWith('np');
    expect([flow.np, flow.np2]).toEqual(['New-password1', 'New-password1']);
    flow.editNp('New-password1');
    expect(flow.npMsg).toBeNull();
    expect(flow.npBad).toEqual([]);
    expect(flow.npReady).toBe(true);
    await flow.submitNp();
    expect(flow.npMsg).toBe('The password is too long.');
    expect(flow.np).toBe('New-password1');
    expect(flow.view).toBe('newpw');
  });

  it('ignores a policy verdict when the password was edited while saving', async () => {
    let answer: (value: { status: number; body: unknown }) => void = () => undefined;
    mockApi({ [`POST auth/password/reset/${TOKEN}`]: [() => new Promise((resolve) => (answer = resolve))] });
    const { flow, h } = ready();
    const pending = flow.submitNp();
    flow.editNp('New-password12');
    flow.editNp2('New-password12');
    answer({ status: 422, body: { error: 'invalid', fields: { password: { code: 'policy', rules: ['num'] } } } });
    await pending;
    expect(flow.npLoading).toBe(false);
    expect(flow.npMsg).toBeNull();
    expect(flow.npBad).toEqual([]);
    expect(flow.npReady).toBe(true);
    expect(h.fail).not.toHaveBeenCalled();
  });

  it('falls back to the length rule for a policy without known rules', async () => {
    mockApi({
      [`POST auth/password/reset/${TOKEN}`]: [
        { status: 422, body: { error: 'invalid', fields: { password: { code: 'policy' } } } },
      ],
    });
    const { flow } = ready();
    await flow.submitNp();
    expect(flow.npMsg).toBe('The new password must be at least 10 characters long.');
    expect(flow.npBad).toEqual([]);
  });

  it('locks “Save password” after 429 with the time in the sentence; the passwords stay', async () => {
    vi.useFakeTimers();
    const { calls } = mockApi({
      [`POST auth/password/reset/${TOKEN}`]: [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
    });
    const { flow, h } = ready();
    await flow.submitNp();
    expect(h.fail).toHaveBeenCalledWith();
    expect(flow.npLocked).toBe(true);
    expect(flow.npLockText).toBe('Too many attempts – try again in 15\u00a0min.');
    expect(flow.npReady).toBe(false);
    expect([flow.np, flow.np2]).toEqual(['New-password1', 'New-password1']);
    // Enter while locked does nothing.
    await flow.submitNp();
    expect(saves(calls)).toHaveLength(1);
    expect(h.missing).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300_000);
    expect(flow.npLockText).toBe('Too many attempts – try again in 10\u00a0min.');
    vi.advanceTimersByTime(600_000);
    expect(flow.npLockText).toBe('');
    expect(flow.npReady).toBe(true);
    flow.dispose();
  });

  it('shows “No connection” without an answer, the passwords kept', async () => {
    mockApi({});
    const { flow, h } = ready();
    await flow.submitNp();
    expect(h.offline).toHaveBeenCalledOnce();
    expect(flow.view).toBe('newpw');
    expect(flow.npLoading).toBe(false);
    expect([flow.np, flow.np2]).toEqual(['New-password1', 'New-password1']);
  });

  it('shows “Something went wrong” for other answers until a password is edited', async () => {
    mockApi({ [`POST auth/password/reset/${TOKEN}`]: [{ status: 500, body: { error: 'internal' } }] });
    const { flow, h } = ready();
    await flow.submitNp();
    expect(flow.npSrv).toBe(true);
    expect(h.fail).toHaveBeenCalledWith();
    expect(h.offline).not.toHaveBeenCalled();
    expect(flow.view).toBe('newpw');
    flow.editNp2('New-password1');
    expect(flow.npSrv).toBe(false);
  });

  it('never writes the passwords to storage', async () => {
    localStorage.clear();
    sessionStorage.clear();
    mockApi({
      [`POST auth/password/reset/${TOKEN}`]: [
        { status: 422, body: { error: 'invalid', fields: { password: { code: 'too_long' } } } },
      ],
    });
    const { flow } = ready();
    await flow.submitNp();
    const stored = [localStorage, sessionStorage].flatMap((store) =>
      Object.keys(store).map((key) => `${key}=${store.getItem(key) ?? ''}`),
    );
    expect(stored.join('\n')).not.toContain('New-password1');
  });

  it('opens a new link also from another step', () => {
    const { flow } = ready();
    flow.route({ kind: 'newpw', token: 'b'.repeat(64) });
    expect(flow.token).toBe('b'.repeat(64));
    expect([flow.np, flow.np2]).toEqual(['', '']);
    flow.route({ kind: 'login' });
    expect(flow.view).toBe('email');
  });
});
