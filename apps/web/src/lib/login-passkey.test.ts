// Signing in with a passkey (`LoginFlow`): the email field's autofill request, the button on the email step, the
// link on the password step, and the answers of the browser and the server.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTOFILL_RENEW_MS, LoginFlow, type Field } from '#lib/login.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { ASSERTION, stubSignIn, unstubWebAuthn } from '#lib/test/webauthn.ts';

const USER = { id: '01J', email: 'max@example.net', display_name: 'Max Example', role: 'user' };
/** The server's options for `navigator.credentials.get()` (five minutes). */
const OPTIONS = {
  publicKey: {
    challenge: 'AAEC',
    rpId: 'localhost',
    timeout: 300_000,
    userVerification: 'required',
    allowCredentials: [],
  },
};
const options = () => ({ body: OPTIONS });

afterEach(() => {
  unstubWebAuthn();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function hooks() {
  return {
    fail: vi.fn<(field?: Field) => void>(),
    focus: vi.fn<(field: Field) => void>(),
    signedIn: vi.fn((): Promise<boolean | 'out'> => Promise.resolve(true)),
    signOut: vi.fn(),
    offline: vi.fn(),
  };
}

/** Lets the flow's promises run (requests, the browser's answers). */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The bodies sent to `POST auth/passkey`. */
const sent = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.filter((c) => c.method === 'POST' && c.path === 'auth/passkey').map((c) => c.body);
const optionsAsked = (calls: { path: string }[]) => calls.filter((c) => c.path === 'auth/passkey/options').length;

describe('passkey support', () => {
  it('offers no passkey where the browser has no WebAuthn', async () => {
    const { calls } = mockApi({});
    const flow = new LoginFlow(hooks());
    expect(flow.pkSupported).toBe(false);
    flow.autofill(true);
    await flow.signInWithPasskey();
    await settle();
    expect(calls).toEqual([]);
  });

  it('starts no autofill request where the browser has no conditional mediation', async () => {
    const browser = stubSignIn({ autofill: false });
    const { calls } = mockApi({});
    const flow = new LoginFlow(hooks());
    expect(flow.pkSupported).toBe(true);
    flow.autofill(true);
    await settle();
    expect(calls).toEqual([]);
    expect(browser.get).not.toHaveBeenCalled();
  });
});

describe('autofill in the email field', () => {
  it('offers the passkeys once the step shows and signs in with the one picked, “Stay signed in” on', async () => {
    const browser = stubSignIn();
    const h = hooks();
    const { calls } = mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
    });
    const flow = new LoginFlow(h);
    flow.autofill(true);
    await settle();
    expect(browser.get).toHaveBeenCalledOnce();
    expect(browser.get.mock.calls[0]?.[0].mediation).toBe('conditional');
    expect(browser.autofillOpen()).toBe(true);
    // Nothing waits on the page while the list is only offered.
    expect(flow.pk).toBe('idle');
    expect(flow.busy).toBe(false);

    browser.pick();
    await settle();
    expect(sent(calls)).toEqual([{ credential: ASSERTION, remember: true }]);
    expect(h.signedIn).toHaveBeenCalledOnce();
    // “Signing in …” until the page leaves.
    expect(flow.pk).toBe('sign');
    expect(flow.busy).toBe(true);
  });

  it('ends the request when the step goes, and starts a fresh one when it shows again', async () => {
    const browser = stubSignIn();
    const { calls } = mockApi({ 'POST auth/passkey/options': [options(), options()] });
    const flow = new LoginFlow(hooks());
    flow.autofill(true);
    await settle();
    expect(browser.autofillOpen()).toBe(true);
    flow.autofill(false);
    await settle();
    expect(browser.autofillOpen()).toBe(false);
    expect(browser.get.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    flow.autofill(true);
    await settle();
    expect(optionsAsked(calls)).toBe(2);
    expect(browser.autofillOpen()).toBe(true);
    flow.dispose();
    expect(browser.autofillOpen()).toBe(false);
  });

  it('renews the request before its challenge expires', async () => {
    vi.useFakeTimers();
    const browser = stubSignIn();
    const { calls } = mockApi({ 'POST auth/passkey/options': [options(), options()] });
    const flow = new LoginFlow(hooks());
    flow.autofill(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(optionsAsked(calls)).toBe(1);
    await vi.advanceTimersByTimeAsync(300_000 - AUTOFILL_RENEW_MS - 1);
    expect(optionsAsked(calls)).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(optionsAsked(calls)).toBe(2);
    expect(browser.get).toHaveBeenCalledTimes(2);
    expect(browser.get.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    expect(browser.autofillOpen()).toBe(true);
    flow.dispose();
  });

  it('counts the challenge’s time from the request, so slow options do not delay the renewal', async () => {
    vi.useFakeTimers();
    stubSignIn();
    const slow = () => new Promise<{ body: unknown }>((resolve) => setTimeout(() => resolve(options()), 10_000));
    const { calls } = mockApi({ 'POST auth/passkey/options': [slow, options()] });
    const flow = new LoginFlow(hooks());
    flow.autofill(true);
    await vi.advanceTimersByTimeAsync(10_000);
    // 30 s before the five minutes, counted from the request: 260 s after the slow answer.
    await vi.advanceTimersByTimeAsync(300_000 - AUTOFILL_RENEW_MS - 10_000 - 1);
    expect(optionsAsked(calls)).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(optionsAsked(calls)).toBe(2);
    flow.dispose();
  });

  it('is not delayed by the system clock going back while the options come', async () => {
    vi.useFakeTimers();
    stubSignIn();
    const slow = () =>
      new Promise<{ body: unknown }>((resolve) =>
        setTimeout(() => {
          vi.setSystemTime(Date.now() - 60_000);
          resolve(options());
        }, 10_000),
      );
    const { calls } = mockApi({ 'POST auth/passkey/options': [slow, options()] });
    const flow = new LoginFlow(hooks());
    flow.autofill(true);
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(300_000 - AUTOFILL_RENEW_MS - 10_000);
    expect(optionsAsked(calls)).toBe(2);
    flow.dispose();
  });

  it('counts a sleep of the device while the options come (the wall clock jumps ahead)', async () => {
    vi.useFakeTimers();
    const browser = stubSignIn();
    const slept = () =>
      new Promise<{ body: unknown }>((resolve) =>
        setTimeout(() => {
          // Four minutes and 50 s asleep: the monotonic clock saw 10 s, the wall clock all of it.
          vi.setSystemTime(Date.now() + 280_000);
          resolve(options());
        }, 10_000),
      );
    const { calls } = mockApi({ 'POST auth/passkey/options': [slept, options()] });
    const flow = new LoginFlow(hooks());
    flow.autofill(true);
    await vi.advanceTimersByTimeAsync(10_000);
    // Too late for a renewal in time: not offered, fresh options at once.
    expect(optionsAsked(calls)).toBe(2);
    expect(browser.get).toHaveBeenCalledOnce();
    flow.dispose();
  });

  it('does not offer options that arrive too close to their expiry, it asks for fresh ones at once', async () => {
    vi.useFakeTimers();
    const browser = stubSignIn();
    const late = () => new Promise<{ body: unknown }>((resolve) => setTimeout(() => resolve(options()), 290_000));
    const { calls } = mockApi({ 'POST auth/passkey/options': [late, options()] });
    const flow = new LoginFlow(hooks());
    flow.autofill(true);
    await vi.advanceTimersByTimeAsync(290_000);
    expect(optionsAsked(calls)).toBe(2);
    expect(browser.get).toHaveBeenCalledOnce();
    // The fresh options renew on time again.
    await vi.advanceTimersByTimeAsync(300_000 - AUTOFILL_RENEW_MS - 1);
    expect(optionsAsked(calls)).toBe(2);
    flow.dispose();
  });

  it('stays off without a word when the options do not come', async () => {
    const browser = stubSignIn();
    const h = hooks();
    mockApi({ 'POST auth/passkey/options': [{ status: 429, body: { error: 'rate_limited', retry_after: 20 } }] });
    const flow = new LoginFlow(h);
    flow.autofill(true);
    await settle();
    expect(browser.get).not.toHaveBeenCalled();
    expect(flow.pkNoteText).toBe('');
    expect(flow.pkLocked).toBe(false);
    expect(h.fail).not.toHaveBeenCalled();
  });

  it('names an unknown passkey under the button and offers the passkeys again with a fresh challenge', async () => {
    const browser = stubSignIn();
    const h = hooks();
    const { calls } = mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [{ status: 422, body: { error: 'passkey_unknown' } }],
    });
    const flow = new LoginFlow(h);
    flow.autofill(true);
    await settle();
    browser.pick();
    await settle();
    expect(flow.pk).toBe('idle');
    expect(flow.pkNoteText).toBe(
      'This passkey isn’t known to Roedy Hub. Sign in with your email address and password.',
    );
    expect(h.fail).toHaveBeenCalledWith('pk');
    expect(optionsAsked(calls)).toBe(2);
    expect(browser.autofillOpen()).toBe(true);
    // Typing an address clears the sentence.
    flow.editIdent('m');
    expect(flow.pkNoteText).toBe('');
    flow.dispose();
  });
});

describe('“Sign in with a passkey”', () => {
  it('ends the autofill request first, then signs in in the browser’s dialog', async () => {
    const browser = stubSignIn();
    const h = hooks();
    const { calls } = mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
    });
    const flow = new LoginFlow(h);
    flow.autofill(true);
    await settle();
    const run = flow.signInWithPasskey();
    expect(flow.pk).toBe('wait');
    expect(flow.busy).toBe(true);
    expect(browser.get.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    await run;
    expect(browser.get).toHaveBeenCalledTimes(2);
    expect(browser.get.mock.calls[1]?.[0].mediation).toBeUndefined();
    expect(optionsAsked(calls)).toBe(2);
    expect(sent(calls)).toEqual([{ credential: ASSERTION, remember: true }]);
    expect(h.signedIn).toHaveBeenCalledOnce();
    expect(flow.pk).toBe('sign');
  });

  it('says nothing when the dialog is cancelled: the focus back on the button, the autofill again', async () => {
    const browser = stubSignIn({ answers: [{ error: 'NotAllowedError' }] });
    const h = hooks();
    const { calls } = mockApi({ 'POST auth/passkey/options': [options(), options(), options()] });
    const flow = new LoginFlow(h);
    flow.autofill(true);
    await settle();
    await flow.signInWithPasskey();
    await settle();
    expect(flow.pk).toBe('idle');
    expect(flow.pkNoteText).toBe('');
    expect(h.fail).not.toHaveBeenCalled();
    expect(h.focus).toHaveBeenLastCalledWith('pk');
    expect(sent(calls)).toEqual([]);
    expect(optionsAsked(calls)).toBe(3);
    expect(browser.autofillOpen()).toBe(true);
    flow.dispose();
  });

  it('cancels the wait with Escape like the dialog’s Cancel', async () => {
    const browser = stubSignIn({ answers: [() => new Promise(() => {})] });
    const h = hooks();
    const { calls } = mockApi({ 'POST auth/passkey/options': [options()] });
    const flow = new LoginFlow(h);
    const run = flow.signInWithPasskey();
    await settle();
    expect(flow.pk).toBe('wait');
    flow.cancelPasskey();
    await run;
    expect(browser.get.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    expect(flow.pk).toBe('idle');
    expect(flow.busy).toBe(false);
    expect(flow.pkNoteText).toBe('');
    expect(h.focus).toHaveBeenLastCalledWith('pk');
    expect(sent(calls)).toEqual([]);
  });

  it('names a failed passkey (from the server or the browser) and asks for fresh options each time', async () => {
    stubSignIn({ answers: [ASSERTION, { error: 'SecurityError' }] });
    const h = hooks();
    const { calls } = mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [{ status: 422, body: { error: 'passkey_invalid' } }],
    });
    const flow = new LoginFlow(h);
    const fail = 'Signing in with the passkey didn’t work. Try again, or sign in with your email address and password.';
    await flow.signInWithPasskey();
    expect(flow.pkNoteText).toBe(fail);
    expect(h.fail).toHaveBeenLastCalledWith('pk');
    await flow.signInWithPasskey();
    expect(flow.pkNoteText).toBe(fail);
    expect(optionsAsked(calls)).toBe(2);
    expect(sent(calls)).toHaveLength(1);
  });

  it('locks the button after 429 with a ticking time, then offers the passkeys again', async () => {
    vi.useFakeTimers();
    const browser = stubSignIn();
    const h = hooks();
    const { calls } = mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [{ status: 429, body: { error: 'rate_limited', retry_after: 20 } }],
    });
    const flow = new LoginFlow(h);
    await flow.signInWithPasskey();
    flow.autofill(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.pkLocked).toBe(true);
    expect(flow.pkNoteText).toBe(`Too many attempts – try again in 20\u00a0s.`);
    expect(h.fail).toHaveBeenLastCalledWith();
    // Locked: neither the button nor the autofill asks.
    await flow.signInWithPasskey();
    expect(optionsAsked(calls)).toBe(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(flow.pkLocked).toBe(false);
    expect(flow.pkNoteText).toBe('');
    expect(optionsAsked(calls)).toBe(2);
    expect(browser.autofillOpen()).toBe(true);
    flow.dispose();
  });

  it('says that only administrators sign in during maintenance, other answers “Something went wrong”', async () => {
    stubSignIn();
    mockApi({
      'POST auth/passkey/options': [options(), { status: 500, body: { error: 'internal' } }],
      'POST auth/passkey': [{ status: 503, body: { error: 'maintenance' } }],
    });
    const flow = new LoginFlow(hooks());
    await flow.signInWithPasskey();
    expect(flow.pkNoteText).toBe(
      'Maintenance is under way: only administrators can sign in right now. Please try again later.',
    );
    await flow.signInWithPasskey();
    expect(flow.pkNoteText).toBe('Something went wrong. Please try again.');
  });

  it('says after the right passkey that the account is suspended, under the button of either step', async () => {
    stubSignIn();
    const h = hooks();
    const suspended = { status: 422, body: { error: 'account_suspended' } };
    mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [suspended, suspended],
    });
    const flow = new LoginFlow(h);
    await flow.signInWithPasskey();
    expect(flow.pkNote).toEqual({ kind: 'suspended' });
    expect(flow.pkNoteText).toBe('Your account is suspended. Please contact your administrator.');
    expect(flow.pk).toBe('idle');
    expect(flow.pkLocked).toBe(false);
    expect(h.fail).toHaveBeenLastCalledWith('pk');
    // The password step: the same sentence, not the password's.
    flow.editIdent('max@example.net');
    flow.submitEmail();
    expect(flow.pkNoteText).toBe('');
    await flow.signInWithPasskey();
    expect(flow.view).toBe('login');
    expect(flow.pkNoteText).toBe('Your account is suspended. Please contact your administrator.');
    expect(flow.pwNoteText).toBe('');
    expect(h.signedIn).not.toHaveBeenCalled();
    flow.dispose();
  });

  it('shows “No connection” without an answer', async () => {
    stubSignIn();
    const h = hooks();
    mockApi({});
    const flow = new LoginFlow(h);
    await flow.signInWithPasskey();
    expect(h.offline).toHaveBeenCalledOnce();
    expect(flow.pk).toBe('idle');
    expect(flow.pkNoteText).toBe('');
  });

  it('loads the account again if it did not load, without asking for a passkey again', async () => {
    const browser = stubSignIn();
    const h = hooks();
    h.signedIn.mockResolvedValueOnce(false);
    const { calls } = mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
    });
    const flow = new LoginFlow(h);
    await flow.signInWithPasskey();
    expect(flow.pk).toBe('idle');
    expect(flow.pkNoteText).toBe('Something went wrong. Please try again.');
    await flow.signInWithPasskey();
    expect(h.signedIn).toHaveBeenCalledTimes(2);
    expect(browser.get).toHaveBeenCalledOnce();
    expect(sent(calls)).toHaveLength(1);
  });

  it('signs in afresh with another address after a passkey whose account did not load', async () => {
    stubSignIn();
    const h = hooks();
    h.signedIn.mockResolvedValueOnce(false);
    const { calls } = mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
      'POST auth/login': [{ body: { status: 'ok', user: USER } }],
    });
    const flow = new LoginFlow(h);
    await flow.signInWithPasskey();
    expect(flow.pkNoteText).toBe('Something went wrong. Please try again.');
    // Another account: its password is sent, the passkey's session is not just loaded again.
    flow.editIdent('erika@example.net');
    flow.submitEmail();
    flow.editPw('Safe-enough1');
    await flow.submit();
    expect(calls.filter((c) => c.path === 'auth/login')).toHaveLength(1);
    expect(h.signedIn).toHaveBeenCalledTimes(2);
  });

  it('signs in afresh with an address changed while the account was loading', async () => {
    stubSignIn();
    const h = hooks();
    let loaded: (ok: boolean) => void = () => {};
    h.signedIn.mockReturnValueOnce(new Promise((resolve) => (loaded = resolve)));
    const { calls } = mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
      'POST auth/login': [{ body: { status: 'ok', user: USER } }],
    });
    const flow = new LoginFlow(h);
    const run = flow.signInWithPasskey();
    await settle();
    expect(h.signedIn).toHaveBeenCalledOnce();
    flow.editIdent('erika@example.net');
    loaded(false);
    await run;
    flow.submitEmail();
    flow.editPw('Safe-enough1');
    await flow.submit();
    expect(calls.filter((c) => c.path === 'auth/login')).toHaveLength(1);
  });

  it('sends the password of an address typed but not sent before another account’s passkey whose account did not load', async () => {
    stubSignIn();
    const h = hooks();
    h.signedIn.mockResolvedValueOnce(false);
    const { calls } = mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
      'POST auth/login': [{ body: { status: 'ok', user: { ...USER, email: 'erika@example.net' } } }],
    });
    const flow = new LoginFlow(h);
    flow.editIdent('erika@example.net');
    // The passkey is Max's: his session, but his account does not load.
    await flow.signInWithPasskey();
    flow.submitEmail();
    flow.editPw('Safe-enough1');
    await flow.submit();
    expect(calls.filter((c) => c.path === 'auth/login')).toHaveLength(1);
  });

  it('loads the passkey’s account again for its own address, in any case, without the password', async () => {
    stubSignIn();
    const h = hooks();
    h.signedIn.mockResolvedValueOnce(false);
    const { calls } = mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
    });
    const flow = new LoginFlow(h);
    await flow.signInWithPasskey();
    flow.editIdent('Max@Example.net');
    flow.submitEmail();
    flow.editPw('Safe-enough1');
    await flow.submit();
    expect(calls.filter((c) => c.path === 'auth/login')).toHaveLength(0);
    expect(h.signedIn).toHaveBeenCalledTimes(2);
  });

  it('asks for a fresh passkey if the session has ended before the account loaded', async () => {
    const browser = stubSignIn();
    const h = hooks();
    h.signedIn.mockResolvedValueOnce('out');
    const { calls } = mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }, { body: { status: 'ok', user: USER } }],
    });
    const flow = new LoginFlow(h);
    await flow.signInWithPasskey();
    expect(flow.pk).toBe('idle');
    expect(flow.pkNoteText).toBe('Something went wrong. Please try again.');
    await flow.signInWithPasskey();
    expect(browser.get).toHaveBeenCalledTimes(2);
    expect(optionsAsked(calls)).toBe(2);
    expect(sent(calls)).toHaveLength(2);
    expect(h.signedIn).toHaveBeenCalledTimes(2);
  });

  it('signs out a session that arrives after the step was left', async () => {
    stubSignIn();
    const h = hooks();
    let answer: (a: { body: unknown }) => void = () => {};
    mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [() => new Promise((resolve) => (answer = resolve))],
    });
    const flow = new LoginFlow(h);
    const run = flow.signInWithPasskey();
    await settle();
    expect(flow.pk).toBe('sign');
    // “Continue” waits for the answer; leaving the page does not.
    flow.editIdent('max@example.net');
    flow.submitEmail();
    expect(flow.view).toBe('email');
    flow.dispose();
    answer({ body: { status: 'ok', user: USER } });
    await run;
    expect(h.signOut).toHaveBeenCalledExactlyOnceWith(USER.id);
    expect(h.signedIn).not.toHaveBeenCalled();
  });
});

describe('the setup the organization requires, after a passkey', () => {
  it('opens the setup of an authenticator app, not its code, and “Back” returns to the step the passkey came from', async () => {
    stubSignIn();
    const h = hooks();
    mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [{ body: { status: 'totp_setup_required' } }, { body: { status: 'totp_setup_required' } }],
    });
    // From an empty email field: back to the address.
    const flow = new LoginFlow(h);
    await flow.signInWithPasskey();
    expect(flow.view).toBe('setup');
    expect(flow.busy).toBe(false);
    expect(h.signedIn).not.toHaveBeenCalled();
    flow.setupExpired();
    expect(flow.view).toBe('email');
    expect(flow.expired).toBe(false);
    // With an address: back to its password, “Sign-in expired”.
    flow.editIdent('max@example.net');
    flow.submitEmail();
    await flow.signInWithPasskey();
    expect(flow.view).toBe('setup');
    flow.setupExpired();
    expect(flow.view).toBe('login');
    expect(flow.expired).toBe(true);
  });

  it('“Back” on the setup returns to the step the passkey came from, without “Sign-in expired”', async () => {
    stubSignIn();
    mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [{ body: { status: 'totp_setup_required' } }, { body: { status: 'totp_setup_required' } }],
    });
    const flow = new LoginFlow(hooks());
    // A valid address typed but not sent with “Continue”: still the email step.
    flow.editIdent('max@example.net');
    await flow.signInWithPasskey();
    flow.leaveSetup();
    expect(flow.view).toBe('email');
    expect(flow.ident).toBe('max@example.net');
    flow.submitEmail();
    await flow.signInWithPasskey();
    expect(flow.view).toBe('setup');
    flow.leaveSetup();
    expect(flow.view).toBe('login');
    expect(flow.expired).toBe(false);
  });
});

describe('“Use a passkey instead” on the password step', () => {
  /** The password step for an address, with a password typed. */
  function atPassword(h = hooks()) {
    const flow = new LoginFlow(h);
    flow.editIdent('max@example.net');
    flow.submitEmail();
    flow.editPw('Safe-enough1');
    return flow;
  }

  it('signs in with the passkey and “Stay signed in” as ticked, the earlier answer gone', async () => {
    stubSignIn();
    const h = hooks();
    const { calls } = mockApi({
      'POST auth/login': [{ status: 422, body: { error: 'invalid_credentials', remaining: 4 } }],
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
    });
    const flow = atPassword(h);
    await flow.submit();
    expect(flow.pwNoteText).not.toBe('');
    flow.toggleRemember();
    const run = flow.signInWithPasskey();
    expect(flow.pwNoteText).toBe('');
    // “Sign in” waits meanwhile.
    await flow.submit();
    await run;
    expect(calls.filter((c) => c.path === 'auth/login')).toHaveLength(1);
    expect(sent(calls)).toEqual([{ credential: ASSERTION, remember: false }]);
    expect(h.signedIn).toHaveBeenCalledOnce();
    expect(flow.view).toBe('login');
  });

  it('keeps “Stay signed in” fixed while the passkey signs in (the request already carries it)', async () => {
    stubSignIn();
    let answer: (a: { body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [() => new Promise((resolve) => (answer = resolve))],
    });
    const flow = atPassword();
    const run = flow.signInWithPasskey();
    await settle();
    expect(flow.pk).toBe('sign');
    flow.toggleRemember();
    expect(flow.remember).toBe(true);
    answer({ body: { status: 'ok', user: USER } });
    await run;
    expect(sent(calls)).toEqual([{ credential: ASSERTION, remember: true }]);
  });

  it('sends “Stay signed in” on the email step, which does not show the box, even if it was cleared before “Change”', async () => {
    stubSignIn();
    const { calls } = mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
    });
    const flow = atPassword();
    flow.toggleRemember();
    flow.toEmail();
    await flow.signInWithPasskey();
    expect(sent(calls)).toEqual([{ credential: ASSERTION, remember: true }]);
  });

  it('frees the button when the route changes while the passkey signs in; the late session is signed out', async () => {
    stubSignIn();
    const h = hooks();
    let answer: (a: { body: unknown }) => void = () => {};
    const { calls } = mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [() => new Promise((resolve) => (answer = resolve)), { body: { status: 'ok', user: USER } }],
    });
    const flow = atPassword(h);
    const run = flow.signInWithPasskey();
    await settle();
    expect(flow.pk).toBe('sign');
    // To `/login/forgot` and back in the browser (the address field there starts empty, so back on the email step).
    flow.route({ kind: 'forgot' });
    expect(flow.view).toBe('forgot');
    expect(flow.busy).toBe(false);
    flow.route({ kind: 'login' });
    expect(flow.view).toBe('email');
    answer({ body: { status: 'ok', user: USER } });
    await run;
    expect(h.signOut).toHaveBeenCalledExactlyOnceWith(USER.id);
    expect(h.signedIn).not.toHaveBeenCalled();
    await flow.signInWithPasskey();
    expect(sent(calls)).toHaveLength(2);
    expect(h.signedIn).toHaveBeenCalledOnce();
  });

  it('points to the password, not the address, when the passkey is unknown or fails', async () => {
    stubSignIn();
    mockApi({
      'POST auth/passkey/options': [options(), options()],
      'POST auth/passkey': [
        { status: 422, body: { error: 'passkey_unknown' } },
        { status: 422, body: { error: 'passkey_invalid' } },
      ],
    });
    const flow = atPassword();
    await flow.signInWithPasskey();
    expect(flow.pkNoteText).toBe('This passkey isn’t known to Roedy Hub. Sign in with your password.');
    await flow.signInWithPasskey();
    expect(flow.pkNoteText).toBe('Signing in with the passkey didn’t work. Try again, or sign in with your password.');
    // Signing in with the password clears it.
    mockApi({ 'POST auth/login': [{ status: 422, body: { error: 'invalid_credentials', remaining: 3 } }] });
    await flow.submit();
    expect(flow.pkNoteText).toBe('');
  });

  it('runs no autofill request on the password step', async () => {
    const browser = stubSignIn();
    mockApi({});
    const flow = atPassword();
    flow.autofill(true);
    await settle();
    expect(browser.get).not.toHaveBeenCalled();
  });

  it('confirms a fresh sign-in (reauth=1) with a passkey', async () => {
    stubSignIn();
    const h = hooks();
    const { calls } = mockApi({
      'POST auth/passkey/options': [options()],
      'POST auth/passkey': [{ body: { status: 'ok', user: USER } }],
    });
    const flow = new LoginFlow(h);
    flow.reauth('max@example.net');
    await flow.signInWithPasskey();
    expect(sent(calls)).toHaveLength(1);
    expect(h.signedIn).toHaveBeenCalledOnce();
  });
});
