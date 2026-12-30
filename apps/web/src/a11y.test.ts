/**
 * axe-core over the pages before and around the sign-in and over the frame of
 * settings and administration (header, sidebar, the phone's bar and list, a
 * sub-page, the page's main action, account menu, the confirmation in both
 * tones and while it runs, "No connection", settings that did not load; desktop
 * and mobile) and over the error pages (every state, desktop and mobile), each
 * in the light and the dark theme (`data-mode` on `<html>`). jsdom draws
 * nothing, so the colour contrast is left to the browser audit
 * (scripts/a11y/audit.mjs); everything else axe checks (names, roles, labels,
 * ARIA, landmarks inside the page) runs here on every `pnpm test`.
 */
import { fireEvent, render, screen, type RenderResult } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ErrorView, Header, network, ui, type ErrorCode } from '@roedy/ui';
import { LOGOS } from '#lib/brand.ts';
import LoginPage from '#lib/components/LoginPage.svelte';
import type { LoginRoute } from '#lib/login.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
import { violations } from '@roedy/ui/testing';
import { page } from '#lib/test/page.svelte.ts';
import { sessionOf } from '#lib/test/session.ts';
import { setPhone } from '#lib/test/signed-in.ts';
import { stubSignIn, unstubWebAuthn } from '#lib/test/webauthn.ts';
import ConfirmEmail from './routes/confirm-email/+page.svelte';
import Invite from './routes/invite/[token]/+page.svelte';
import { inviteInfo, inviteRoutes, soon, throughInvite } from '#lib/test/invite.ts';
import { homeApp } from '#lib/test/apps.ts';
import Layout from './routes/+layout.svelte';
import Home from './routes/hub/start/+page.svelte';
import Setup from './routes/setup/+page.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto, afterNavigate: () => {} }));
// The stand-in is imported lazily: the pages above load `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

/** `public/config` as the server sends it. */
const CONFIG: PublicConfig = { setup_required: false };
const INVITE = inviteInfo();
const KEY = 'POST invites/tok/totp';
const VERIFY = 'POST invites/tok/totp/verify';
const ACCEPT = 'POST invites/tok/accept';
const REQUEST = 'POST invites/tok/request';

afterEach(() => {
  setPhone(false);
  unstubWebAuthn();
  vi.useRealTimers();
  nav.goto.mockClear();
  session.config = null;
  session.user = null;
  session.status = 'idle';
  // A case in German keeps its language in the shared preferences: the next one starts without them.
  localStorage.clear();
  prefs.reset();
  ui.reset();
  myApps.reset();
  // What the requests of a case showed about the connection does not carry over to the next.
  network.forget();
  sessionStorage.clear();
  page.url = new URL('http://localhost/');
  delete document.documentElement.dataset.mode;
});

function ready(config: Partial<PublicConfig> = {}) {
  session.config = { ...CONFIG, ...config };
  session.status = 'ready';
}

type Case = [name: string, show: () => Promise<RenderResult<never>>];

/** The error pages of the boards `fehler-nicht-gefunden` and `fehler-gateway` and the offline page. */
const ERROR_CODES = ['404', '500', 'app', '403', '502', '503', 'off', 'maintenance', '504', 'offline'] as const;

/**
 * An error page in the hub's brand, maintenance with the administrators' note, the hub's maintenance page with
 * "Sign out"; on the phone, in German and while "Try again" (offline: "Try now") runs (`busy`) too.
 */
async function errorPage(
  code: ErrorCode,
  opts: { phone?: boolean; german?: boolean; busy?: boolean; signOut?: boolean } = {},
) {
  setPhone(opts.phone ?? false);
  if (opts.german) prefs.set({ lang: 'de' });
  ready();
  const view = render(ErrorView, {
    code,
    logo: LOGOS.hub,
    appName: session.appName,
    note: code === 'maintenance' ? 'New hardware.\nExpected back at about 2:00 PM.' : null,
    // "Try again" stays busy.
    retry: () => new Promise(() => {}),
    ...(opts.signOut ? { signOut: () => {} } : {}),
  }) as RenderResult<never>;
  if (opts.busy) {
    const label = code !== 'offline' ? 'Try again' : opts.german ? 'Jetzt versuchen' : 'Try now';
    await fireEvent.click(view.getByRole('button', { name: label }));
  }
  return view;
}

/** The page sign-in at `route`; its width comes from `laidOut()` before. */
const login = (route: LoginRoute, url = 'http://localhost/login') => {
  page.url = new URL(url);
  ready();
  return render(LoginPage, { route, navigate: () => {}, home: () => {} }) as RenderResult<never>;
};

/** "Sign in again" (`?reauth=1`), laid out as `at` says. */
function signInAgain(at: LayoutOptions) {
  laidOut(at);
  session.user = sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example' }).user;
  return Promise.resolve(login({ kind: 'login' }, 'http://localhost/login?reauth=1&next=%2Fmail%2F'));
}

/**
 * The invitation at `step` (its steps, or a page beside them), laid out as `at` says; `routes` replace answers (the
 * key, the code, the acceptance, the request) and `act` leads on from there. `later`: the organization does not
 * require the app for the role, so step 4 offers "Set up later", taken on the way to steps 6 and `done`.
 */
async function invite(
  at: LayoutOptions,
  step: 'loading' | 1 | 2 | 3 | 4 | 5 | 6 | 'done' | 'expired' | 'invalid' | 'failed',
  {
    routes = {},
    later = false,
    noMail = false,
    act,
  }: { routes?: Record<string, Reply[]>; later?: boolean; noMail?: boolean; act?: () => Promise<unknown> } = {},
) {
  laidOut(at);
  const info = { ...INVITE, expired: step === 'expired', mfa_required: !later };
  mockApi({
    ...inviteRoutes('tok', info),
    ...(step === 'loading' ? { 'GET invites/tok': [pending] } : {}),
    ...(step === 'invalid' ? { 'GET invites/tok': [{ status: 404, body: { error: 'not_found' } }] } : {}),
    ...(step === 'failed' ? { 'GET invites/tok': [SERVER_ERROR, pending] } : {}),
    ...routes,
  });
  page.params = { token: 'tok' };
  ready(noMail ? { system_mail_configured: false } : {});
  const view = render(Invite) as RenderResult<never>;
  if (step !== 'loading') {
    await soon(() => expect(view.queryByText(m.invite_loading())).toBeNull());
    if (step === 'done' || (typeof step === 'number' && step > 1)) {
      await throughInvite(step as 2 | 3 | 4 | 5 | 6 | 'done', { later });
    }
  }
  await act?.();
  return view;
}

/** Presses the button `label`. */
const tap = async (label: () => string) => {
  await fireEvent.click(await screen.findByRole('button', { name: label() }));
};
const enter = async (label: () => string, value: string) => {
  await fireEvent.input(screen.getByLabelText(label()), { target: { value } });
};
/** Until the answer is there: a message, or "Checking …" and the like. */
const answered = (selector = '[role="alert"]') => soon(() => expect(document.querySelector(selector)).not.toBeNull());
/** Step 4 with a name and a code, which is sent; `shown` as soon as this is there. */
const sendCode = async (shown?: string) => {
  await enter(m.setup_app_label, 'iPhone');
  await enter(m.invite_otp_label, '123456');
  await answered(shown);
};
/** "Continue", until its answer (from step 3 on to a step 4 whose key does not come). */
const onward = async (shown?: string) => {
  await tap(m.setup_next);
  await answered(shown);
};
const requesting = async (shown?: string) => {
  await tap(m.invite_request);
  await answered(shown);
};
const BUSY = '.primary[aria-busy="true"]';

/** Every state of the invitation, on the desktop and on the phone in German. */
const INVITATION: Case[] = (
  [
    ['loading', (at) => invite(at, 'loading')],
    ['invitation', (at) => invite(at, 1)],
    ['account', (at) => invite(at, 2)],
    ['name invalid', (at) => invite(at, 2, { act: () => enter(m.setup_name_label, 'Jordan (2)') })],
    ['name at the limit', (at) => invite(at, 2, { act: () => enter(m.setup_name_label, 'a'.repeat(100)) })],
    ['password', (at) => invite(at, 3)],
    [
      'passwords do not match',
      (at) => invite(at, 3, { act: () => enter(m.setup_pw2_label, 'Safe-enough2').then(() => onward()) }),
    ],
    [
      'Caps Lock',
      (at) =>
        invite(at, 3, {
          act: async () => {
            // After the page's own focus.
            await soon(() => expect(document.activeElement).not.toBe(document.body));
            const field = screen.getByLabelText(m.setup_pw_label());
            field.focus();
            await fireEvent.keyDown(field, { key: 'A', modifierCapsLock: true });
            await answered('.plain.caps');
          },
        }),
    ],
    ['authenticator app', (at) => invite(at, 4)],
    ['authenticator app, optional', (at) => invite(at, 4, { later: true })],
    ['checking the code', (at) => invite(at, 4, { routes: { [VERIFY]: [pending] }, act: () => sendCode(BUSY) })],
    [
      'code invalid',
      (at) =>
        invite(at, 4, {
          routes: { [VERIFY]: [{ status: 422, body: { error: 'invalid_code', remaining: 4 } }] },
          act: () => sendCode(),
        }),
    ],
    ['code locked', (at) => invite(at, 4, { routes: { [VERIFY]: [LOCKED] }, act: () => sendCode() })],
    ['code, server error', (at) => invite(at, 4, { routes: { [VERIFY]: [SERVER_ERROR] }, act: () => sendCode() })],
    ['key loading', (at) => invite(at, 3, { routes: { [KEY]: [pending] }, act: () => onward('.wait') })],
    ['key failed', (at) => invite(at, 3, { routes: { [KEY]: [SERVER_ERROR] }, act: () => onward() })],
    ['key locked', (at) => invite(at, 3, { routes: { [KEY]: [LOCKED] }, act: () => onward() })],
    ['app name missing', (at) => invite(at, 4, { act: () => tap(m.login_confirm).then(() => answered()) })],
    ['app name invalid', (at) => invite(at, 4, { act: () => enter(m.setup_app_label, 'iPhone (work)') })],
    ['app name at the limit', (at) => invite(at, 4, { act: () => enter(m.setup_app_label, 'a'.repeat(64)) })],
    ['recovery codes', (at) => invite(at, 5)],
    ['recovery codes, not confirmed', (at) => invite(at, 5, { act: () => onward() })],
    ['review', (at) => invite(at, 6)],
    ['review, set up later', (at) => invite(at, 6, { later: true })],
    ['activating', (at) => invite(at, 'done', { routes: { [ACCEPT]: [pending] }, act: () => answered(BUSY) })],
    ['activating, server error', (at) => invite(at, 'done', { routes: { [ACCEPT]: [SERVER_ERROR] }, act: answered })],
    [
      'activating, maintenance',
      (at) =>
        invite(at, 'done', {
          routes: { [ACCEPT]: [{ status: 503, body: { error: 'maintenance' } }] },
          act: () => answered(),
        }),
    ],
    ['expired', (at) => invite(at, 'expired')],
    [
      'request sending',
      (at) => invite(at, 'expired', { routes: { [REQUEST]: [pending] }, act: () => requesting(BUSY) }),
    ],
    ['request locked', (at) => invite(at, 'expired', { routes: { [REQUEST]: [LOCKED] }, act: () => requesting() })],
    [
      'request, server error',
      (at) => invite(at, 'expired', { routes: { [REQUEST]: [SERVER_ERROR] }, act: () => requesting() }),
    ],
    [
      'request sent',
      (at) => invite(at, 'expired', { routes: { [REQUEST]: [{ status: 202 }] }, act: () => requesting('.tile.ok') }),
    ],
    [
      'request sent without a system mail',
      (at) =>
        invite(at, 'expired', {
          routes: { [REQUEST]: [{ status: 202 }] },
          noMail: true,
          act: () => requesting('.tile.ok'),
        }),
    ],
    ['invalid', (at) => invite(at, 'invalid')],
    ['not loaded', (at) => invite(at, 'failed')],
    [
      'not loaded, checking',
      (at) => invite(at, 'failed', { act: () => tap(m.error_retry).then(() => answered(BUSY)) }),
    ],
    [
      'no connection',
      (at) =>
        invite(at, 1, {
          act: async () => {
            window.dispatchEvent(new Event('offline'));
            await screen.findByRole('alertdialog');
          },
        }),
    ],
  ] satisfies [string, (at: LayoutOptions) => ReturnType<typeof invite>][]
).flatMap(([name, show]): Case[] => [
  [`invitation: ${name}`, () => show({})],
  [`invitation: ${name} (mobile, German)`, () => show({ phone: true, german: true })],
]);

type LayoutOptions = { phone?: boolean; german?: boolean };

/** Lays the guest pages out for the desktop or the phone (jsdom has no widths), in English or German; the language. */
function laidOut({ phone = false, german = false }: LayoutOptions) {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(phone ? 390 : 1440);
  onTestFinished(() => width.mockRestore());
  setPhone(phone);
  const texts = { locale: german ? 'de' : 'en' } as const;
  prefs.set({ lang: texts.locale });
  return texts;
}

/**
 * The password reset at `step`: "Reset password", "Check your inbox", "Set a new password", "Password changed" or "Link
 * expired or invalid". `answer` is the server's to "Send link", "Resend" or "Save password"; `typed` goes into the
 * fields before that (otherwise what is right there).
 */
async function reset(
  step: 'forgot' | 'sent' | 'newpw' | 'done' | 'linkbad',
  opts: LayoutOptions & {
    typed?: string[];
    answer?: Reply;
    caps?: boolean;
    signedIn?: boolean;
    noMail?: boolean;
    offline?: boolean;
  } = {},
) {
  const texts = laidOut(opts);
  const { answer } = opts;
  const answers = answer ? [answer] : [];
  mockApi({
    'POST auth/password/forgot': step === 'sent' ? [{ status: 202 }, ...answers] : answers,
    'GET auth/password/reset/tok': [
      step === 'linkbad' ? { status: 422, body: { error: 'invalid_token' } } : { body: { email: 'max@example.com' } },
    ],
    'POST auth/password/reset/tok': step === 'done' ? [{ body: { status: 'ok', sessions_ended: 1 } }] : answers,
  });
  // "Resend" counts down 30 s first.
  if (step === 'sent' && answer) vi.useFakeTimers({ shouldAdvanceTime: true });
  if (opts.signedIn) session.user = sessionOf({ id: '01J', email: 'max@example.com', name: 'Max Example' }).user;
  const asks = step === 'forgot' || step === 'sent';
  const view = asks
    ? login({ kind: 'forgot' }, 'http://localhost/login/forgot')
    : login({ kind: 'newpw', token: 'tok' }, 'http://localhost/login/reset/tok');
  const titled = (name: string) => view.findByRole('heading', { name });
  const press = async (name: string) => fireEvent.click(await view.findByRole('button', { name }));
  const fields = asks ? [m.login_fg_label] : [m.login_newpw_label, m.setup_pw2_label];
  if (step === 'linkbad') await titled(m.login_link_bad_title({}, texts));
  if (opts.noMail) {
    session.config = { ...CONFIG, system_mail_configured: false };
    await view.findByText(m.login_forgot_no_mail({}, texts));
  }
  if (answer || opts.typed || step === 'sent' || step === 'done') {
    const typed = opts.typed ?? (asks ? ['max@example.com'] : ['New-password-1', 'New-password-1']);
    for (const [i, value] of typed.entries()) {
      await fireEvent.input(view.getByLabelText(fields[i]!({}, texts)), { target: { value } });
    }
    await press((asks ? m.login_send : m.login_save)({}, texts));
  }
  if (step === 'sent') await titled(m.login_sent_title({}, texts));
  if (step === 'done') await titled(m.login_done_title({}, texts));
  if (step === 'sent' && answer) {
    vi.advanceTimersByTime(30_000);
    await press(m.login_resend({}, texts));
  }
  if (answer || opts.typed) {
    const shown = answer === pending ? '[aria-busy="true"]' : '[role="alert"], #si-sent';
    await vi.waitFor(() => expect(view.container.querySelector(shown)).not.toBeNull());
  }
  if (opts.caps) {
    // After the page's own first focus.
    await vi.waitFor(() => expect(document.activeElement).not.toBe(document.body));
    const field = view.getByLabelText(m.login_newpw_label({}, texts));
    field.focus();
    await fireEvent.keyDown(field, { key: 'A', modifierCapsLock: true });
    await vi.waitFor(() => expect(view.container.querySelector('.plain.caps')).not.toBeNull());
  }
  if (opts.offline) {
    window.dispatchEvent(new Event('offline'));
    await view.findByRole('alertdialog');
  }
  return view;
}

/** Every state of the password reset, on the desktop and on the phone in German. */
const RESET: Case[] = (
  [
    ['reset password', (at) => reset('forgot', at)],
    ['reset password: email missing', (at) => reset('forgot', { ...at, typed: [''] })],
    ['reset password: email invalid', (at) => reset('forgot', { ...at, typed: ['max'] })],
    ['reset password: sending', (at) => reset('forgot', { ...at, answer: pending })],
    ['reset password: locked', (at) => reset('forgot', { ...at, answer: LOCKED })],
    ['reset password: server error', (at) => reset('forgot', { ...at, answer: SERVER_ERROR })],
    ['reset password: without a system mail', (at) => reset('forgot', { ...at, noMail: true })],
    ['reset password: signed in', (at) => reset('forgot', { ...at, signedIn: true })],
    ['reset password: no connection', (at) => reset('forgot', { ...at, offline: true })],
    ['check your inbox', (at) => reset('sent', at)],
    ['check your inbox: sending again', (at) => reset('sent', { ...at, answer: pending })],
    ['check your inbox: sent again', (at) => reset('sent', { ...at, answer: { status: 202 } })],
    ['check your inbox: locked', (at) => reset('sent', { ...at, answer: LOCKED })],
    ['check your inbox: server error', (at) => reset('sent', { ...at, answer: SERVER_ERROR })],
    ['check your inbox: signed in', (at) => reset('sent', { ...at, signedIn: true })],
    ['set a new password', (at) => reset('newpw', at)],
    ['set a new password: Caps Lock', (at) => reset('newpw', { ...at, caps: true })],
    ['set a new password: mismatch', (at) => reset('newpw', { ...at, typed: ['New-password-1', 'New-password-2'] })],
    ['set a new password: saving', (at) => reset('newpw', { ...at, answer: pending })],
    ['set a new password: locked', (at) => reset('newpw', { ...at, answer: LOCKED })],
    ['set a new password: server error', (at) => reset('newpw', { ...at, answer: SERVER_ERROR })],
    ['password changed', (at) => reset('done', at)],
    ['link expired or invalid', (at) => reset('linkbad', at)],
  ] satisfies [string, (at: LayoutOptions) => ReturnType<typeof reset>][]
).flatMap(([name, show]): Case[] => [
  [name, () => show({})],
  [`${name} (mobile, German)`, () => show({ phone: true, german: true })],
]);

/** The sign-in's required setup (`totp_setup_required`): the app's step, a wrong code there, or the recovery codes. */
async function signInSetup(step: 'app' | 'app-wrong' | 'codes') {
  laidOut({});
  const key = { id: 'k1', secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', uri: 'otpauth://totp/Hub:max?secret=JBSWY3DP' };
  const codes = Array.from({ length: 10 }, (_, i) => `ABCD-EF${String(i).padStart(2, '2')}`);
  mockApi({
    'POST auth/login': [{ body: { status: 'totp_setup_required' } }],
    'POST auth/totp/setup': [{ body: key }],
    'POST auth/totp/setup/verify': [
      step === 'codes'
        ? { body: { status: 'ok', user: { id: '01J', email: 'max@example.com' }, recovery_codes: codes } }
        : { status: 422, body: { error: 'invalid_code', remaining: 4 } },
    ],
  });
  const view = login({ kind: 'login' });
  await fireEvent.input(view.getByLabelText('Email address'), { target: { value: 'max@example.com' } });
  await fireEvent.click(view.getByRole('button', { name: 'Continue' }));
  await view.findByLabelText('Password');
  await fireEvent.input(view.getByLabelText('Password'), { target: { value: 'Safe-enough1' } });
  await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
  await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
  if (step === 'app') return view;
  await fireEvent.input(view.getByLabelText('Name'), { target: { value: 'iPhone' } });
  await fireEvent.input(view.getByLabelText('Verification code'), { target: { value: '123456' } });
  if (step === 'app-wrong') await view.findByText('Invalid code – 4 attempts left.');
  else await view.findByRole('checkbox', { name: 'I’ve saved the codes in a safe place' });
  return view;
}

/** The account's authenticator apps (`devices` of `totp_required`). */
const PHONE = { id: 'd1', name: 'Phone', last_used_at: '2026-11-01T08:00:00.000Z' };
const TABLET = { id: 'd2', name: 'Tablet', last_used_at: '2026-12-05T08:00:00.000Z' };

/**
 * The sign-in up to `step`: the password with the answer `answer`, or the code step (`otp`, `bc`) with `codeAnswer`
 * and the account's `devices` (the phone alone).
 */
async function signIn(
  step: 'email-error' | 'password' | 'otp' | 'bc',
  answer?: { status: number; body: unknown },
  codeAnswer?: { status: number; body: unknown },
  devices = [PHONE],
) {
  laidOut({});
  mockApi({
    'POST auth/login': [answer ?? { body: { status: 'totp_required', devices } }],
    'POST auth/totp': [codeAnswer ?? { status: 422, body: { error: 'invalid_code', remaining: 4 } }],
    'POST auth/recovery': [codeAnswer ?? { status: 422, body: { error: 'invalid_code', remaining: 4 } }],
  });
  const view = login({ kind: 'login' });
  if (step === 'email-error') {
    await fireEvent.input(view.getByLabelText('Email address'), { target: { value: 'max' } });
    await fireEvent.click(view.getByRole('button', { name: 'Continue' }));
    return view;
  }
  await fireEvent.input(view.getByLabelText('Email address'), { target: { value: 'max@example.com' } });
  await fireEvent.click(view.getByRole('button', { name: 'Continue' }));
  await view.findByLabelText('Password');
  if (step === 'password' && !answer) return view;
  await fireEvent.input(view.getByLabelText('Password'), { target: { value: 'Safe-enough1' } });
  await fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
  if (step === 'password') {
    await vi.waitFor(() => expect(view.container.querySelector('#si-form-msg')).not.toBeNull());
    return view;
  }
  await view.findByLabelText('Code from your app');
  if (step === 'bc') await fireEvent.click(view.getByRole('button', { name: 'Use a recovery code' }));
  if (!codeAnswer) return view;
  const field = view.getByLabelText(step === 'bc' ? 'Recovery code' : 'Code from your app');
  await fireEvent.input(field, { target: { value: step === 'bc' ? 'ABCD-EFGH' : '123456' } });
  await fireEvent.click(view.getByRole('button', { name: 'Verify' }));
  await vi.waitFor(() => expect(view.container.querySelector('#si-otp-err')).not.toBeNull());
  return view;
}

/**
 * The sign-in with a passkey: the email step with "or" and the button, or (`step` password) the password step with
 * "Use a passkey instead"; with `answer` the server's answer to the passkey under the button.
 */
async function passkey(step: 'email' | 'password', answer?: { status: number; body: unknown }) {
  laidOut({});
  stubSignIn({ autofill: false });
  mockApi({
    'POST auth/passkey/options': [{ body: { publicKey: { challenge: 'AAEC', userVerification: 'required' } } }],
    'POST auth/passkey': [answer ?? { status: 422, body: { error: 'passkey_unknown' } }],
  });
  const view = login({ kind: 'login' });
  if (step === 'password') {
    await fireEvent.input(view.getByLabelText('Email address'), { target: { value: 'max@example.com' } });
    await fireEvent.click(view.getByRole('button', { name: 'Continue' }));
    await view.findByLabelText('Password');
  }
  if (!answer) return view;
  const name = step === 'email' ? 'Sign in with a passkey' : 'Use a passkey instead';
  await fireEvent.click(view.getByRole('button', { name }));
  await vi.waitFor(() => expect(view.container.querySelector('#si-pk-msg')).not.toBeNull());
  return view;
}

const SUSPENDED = { status: 422, body: { error: 'account_suspended' } };

/**
 * "Account suspended" (422 `account_suspended`): after the right password under the row "Stay signed in", after the
 * right passkey under its button (`passkey`: the step it was used on) – on the phone and in German too.
 */
async function suspended(opts: LayoutOptions & { passkey?: 'email' | 'password' } = {}) {
  const texts = laidOut(opts);
  if (opts.passkey) stubSignIn({ autofill: false });
  mockApi({
    'POST auth/login': [SUSPENDED],
    'POST auth/passkey/options': [{ body: { publicKey: { challenge: 'AAEC', userVerification: 'required' } } }],
    'POST auth/passkey': [SUSPENDED],
  });
  const view = login({ kind: 'login' });
  const click = (name: string) => fireEvent.click(view.getByRole('button', { name }));
  if (opts.passkey !== 'email') {
    await fireEvent.input(view.getByLabelText(m.login_email_label({}, texts)), {
      target: { value: 'max@example.com' },
    });
    await click(m.login_continue({}, texts));
    await view.findByLabelText(m.login_pw_label({}, texts));
  }
  if (opts.passkey) {
    await click(opts.passkey === 'email' ? m.login_pk_button({}, texts) : m.login_pk_use({}, texts));
  } else {
    await fireEvent.input(view.getByLabelText(m.login_pw_label({}, texts)), { target: { value: 'Safe-enough1' } });
    await click(m.login_submit({}, texts));
  }
  const text = m.login_suspended({}, texts);
  const id = opts.passkey ? '#si-pk-msg' : '#si-form-msg';
  await vi.waitFor(() => expect(view.container.querySelector(id)?.textContent?.trim()).toBe(text));
  return view;
}

/**
 * "Confirm email address": `check` answers the opened link, `confirm` its confirmation; `press` presses the main button
 * ("Confirm email address" or "Try again"). Ready once the page says `sees`.
 */
async function confirmEmail(
  sees: string,
  check: Reply[],
  opts: LayoutOptions & { confirm?: Reply; press?: boolean; offline?: boolean } = {},
) {
  const texts = laidOut(opts);
  mockApi({ 'POST auth/email/check': check, 'POST auth/email/confirm': opts.confirm ? [opts.confirm] : [] });
  page.url = new URL('http://localhost/confirm-email?token=tok');
  ready();
  const view = render(ConfirmEmail) as RenderResult<never>;
  if (opts.press) {
    const name = opts.confirm ? m.ce_confirm({}, texts) : m.ce_retry({}, texts);
    await vi.waitFor(() => expect(view.getByRole('button', { name })).not.toHaveAttribute('aria-disabled'));
    await fireEvent.click(view.getByRole('button', { name }));
  }
  if (opts.offline) window.dispatchEvent(new Event('offline'));
  await vi.waitFor(() => expect(view.baseElement).toHaveTextContent(sees));
  return view;
}

/** What the server says about a link; its owner, if signed in, sees the current address too. */
const link = (state: string, owner = false): Reply => ({
  body: {
    state,
    email: 'new@example.com',
    own_session: owner,
    ...(owner ? { current_email: 'alex@example.com' } : {}),
  },
});

const CONFIRM_EMAIL: Case[] = [
  ['confirm email: valid', () => confirmEmail('Current address', [link('valid', true)])],
  [
    'confirm email: valid (mobile, German)',
    () => confirmEmail('Bisherige Adresse', [link('valid', true)], { phone: true, german: true }),
  ],
  ['confirm email: not signed in', () => confirmEmail('new@example.com', [link('valid')])],
  [
    'confirm email: confirming',
    () => confirmEmail('Confirming …', [link('valid', true)], { press: true, confirm: pending }),
  ],
  [
    'confirm email: confirming failed',
    () => confirmEmail('Something went wrong.', [link('valid', true)], { press: true, confirm: SERVER_ERROR }),
  ],
  [
    'confirm email: confirming failed (mobile, German)',
    () =>
      confirmEmail('Das hat nicht geklappt.', [link('valid')], {
        press: true,
        confirm: SERVER_ERROR,
        phone: true,
        german: true,
      }),
  ],
  [
    'confirm email: confirmed',
    () => confirmEmail('Email address confirmed', [link('valid')], { press: true, confirm: link('confirmed') }),
  ],
  [
    'confirm email: confirmed (mobile, German)',
    () =>
      confirmEmail('Ihr Konto verwendet jetzt new@example.com.', [link('valid')], {
        press: true,
        confirm: link('confirmed'),
        phone: true,
        german: true,
      }),
  ],
  ['confirm email: already confirmed', () => confirmEmail('Already confirmed', [link('already_confirmed')])],
  ['confirm email: address taken', () => confirmEmail('Address already in use', [link('taken')])],
  ['confirm email: invalid', () => confirmEmail('Link invalid or expired', [link('invalid')])],
  [
    'confirm email: invalid (mobile, German)',
    () => confirmEmail('Link ungültig oder abgelaufen', [link('invalid')], { phone: true, german: true }),
  ],
  ['confirm email: checking', () => confirmEmail('Checking …', [pending])],
  ['confirm email: checking (mobile)', () => confirmEmail('Checking …', [pending], { phone: true })],
  ['confirm email: check failed', () => confirmEmail('Couldn’t check the link.', [SERVER_ERROR])],
  [
    'confirm email: check failed, trying again',
    () => confirmEmail('Checking …', [SERVER_ERROR, pending], { press: true }),
  ],
  [
    'confirm email: check failed, trying again (mobile, German)',
    () => confirmEmail('Wird geprüft …', [SERVER_ERROR, pending], { press: true, phone: true, german: true }),
  ],
  ['confirm email: locked', () => confirmEmail('Too many attempts', [LOCKED])],
  ['confirm email: no connection', () => confirmEmail('Trying again in', [link('valid')], { offline: true })],
  [
    'confirm email: no connection (mobile, German)',
    () => confirmEmail('Neuer Versuch in', [link('valid')], { offline: true, phone: true, german: true }),
  ],
];

/** Head of a page in the shell, as the account and administration pages render it. */
const pageHead = createRawSnippet(() => ({
  render: () =>
    '<div class="page"><h1 class="title">Profile</h1><p class="lead">The account you sign in with.</p></div>',
}));

/** The layout with the shell at `path`, signed in as `role`; `then` opens what the case shows. */
async function shell(
  path: string,
  opts: {
    role?: 'admin' | 'user';
    phone?: boolean;
    german?: boolean;
    then?: () => unknown;
    sees?: string;
    routes?: Parameters<typeof mockApi>[0];
  } = {},
) {
  const mode = document.documentElement.dataset.mode;
  const lang = opts.german ? 'de' : 'en';
  setPhone(opts.phone ?? false);
  prefs.set({ lang });
  page.url = new URL(`http://localhost${path}`);
  const user = sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example', role: opts.role ?? 'admin' });
  mockApi({
    'GET public/config': [{ body: CONFIG }],
    'GET session': [{ body: user }],
    'GET settings': [{ body: { version: 1, settings: { lang, mode } } }],
    ...opts.routes,
  });
  const view = render(Layout, { children: pageHead }) as RenderResult<never>;
  await vi.waitFor(() => expect(view.container.querySelector('main')).not.toBeNull());
  await opts.then?.();
  const sees = opts.sees ?? 'main';
  await vi.waitFor(() => expect(view.baseElement.querySelector(sees)).not.toBeNull());
  return view;
}

const askRemove = () =>
  ui.ask({
    title: 'Remove Jordan Hale?',
    text: 'Jordan can no longer sign in.',
    icon: 'ti-user-minus',
    ok: 'Remove',
    danger: true,
    word: 'REMOVE',
    run: () => {},
  });

/** Not dangerous: the confirmation in the accent. */
const askBanner = (run: () => void | Promise<void> = () => {}) =>
  ui.ask({ title: 'Turn the banner on?', text: 'Everyone sees it.', icon: 'ti-speakerphone', ok: 'Turn on', run });

/** A page's main action, registered with the frame. */
const mainAction = () =>
  (ui.pageAction = () => ({ label: 'Invite', icon: 'ti-user-plus', id: 'ad-invite', onclick: () => {} }));

const UPDATES = { 'GET admin/updates': [{ body: { available: 2 } }] };

/** One recovery code left: Security needs a look. */
const codesLeft = () => ({
  'GET auth/me': Array.from({ length: 3 }, () => ({
    body: { mfa_enabled: true, mfa_required: false, recovery_unused: 1, system_mail_configured: true },
  })),
});

/** The header's apps menu, open: the hub's entries, a line, an app. */
const appsMenu = () => {
  myApps.set([homeApp()]);
  ui.menu = 'apps';
};

const SHELL: Case[] = [
  ['shell: page (desktop)', () => shell('/hub/account/profile')],
  [
    'shell: administration with updates (desktop)',
    () => shell('/hub/admin/users', { routes: UPDATES, sees: 'nav .badge' }),
  ],
  ['shell: sub-page (desktop)', () => shell('/hub/admin/apps/mail', { sees: 'nav [aria-current="page"]' })],
  [
    'shell: sub-page with its name and the main action (mobile)',
    () =>
      shell('/hub/admin/apps/mail', {
        phone: true,
        then: () => {
          ui.pageName = () => 'Mail';
          mainAction();
        },
        sees: 'header.bar .act',
      }),
  ],
  [
    'shell: confirmation in the accent (desktop)',
    () => shell('/hub/admin/banner', { then: () => askBanner(), sees: '[role="alertdialog"]' }),
  ],
  [
    'shell: confirmation while the action runs (mobile)',
    () =>
      shell('/hub/admin/banner', {
        phone: true,
        then: async () => {
          askBanner(() => new Promise(() => {}));
          await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).not.toBeNull());
          ui.confirmOk();
        },
        sees: '[role="alertdialog"] [aria-busy="true"]',
      }),
  ],
  [
    'shell: no connection (desktop)',
    () => shell('/hub/admin/users', { then: () => window.dispatchEvent(new Event('offline')), sees: '#net-t' }),
  ],
  [
    'shell: no connection (mobile)',
    () =>
      shell('/hub/admin/users', {
        phone: true,
        then: () => window.dispatchEvent(new Event('offline')),
        sees: '#net-t',
      }),
  ],
  [
    'shell: no connection over Account (desktop)',
    () => shell('/hub/account/appearance', { then: () => window.dispatchEvent(new Event('offline')), sees: '#net-t' }),
  ],
  [
    'shell: no connection over Account’s list (mobile)',
    () =>
      shell('/hub/account', {
        phone: true,
        then: () => window.dispatchEvent(new Event('offline')),
        sees: '#net-t',
      }),
  ],
  [
    'shell: the account’s settings did not load (desktop)',
    () => shell('/hub/account/appearance', { routes: { 'GET settings': [SERVER_ERROR] }, sees: 'main [role="alert"]' }),
  ],
  [
    'shell: the account’s settings did not load (mobile, German)',
    () =>
      shell('/hub/account/language', {
        phone: true,
        german: true,
        routes: { 'GET settings': [SERVER_ERROR] },
        sees: 'main [role="alert"]',
      }),
  ],
  [
    'shell: account menu open (desktop)',
    () => shell('/hub/admin/users', { then: () => (ui.menu = 'account'), sees: '[role="group"] .manage' }),
  ],
  [
    'shell: apps menu open with the hub’s entries (desktop)',
    () =>
      shell('/hub/account/profile', {
        then: appsMenu,
        sees: '[role="menu"] [aria-current="page"] [data-app="account"]',
      }),
  ],
  [
    'shell: apps menu open in the administration, Admin tilted (desktop)',
    () => shell('/hub/admin/users', { then: appsMenu, sees: '[role="menu"] [aria-current="page"] [data-app="admin"]' }),
  ],
  [
    'shell: apps menu open in the administration (desktop, German)',
    () => shell('/hub/admin/users', { german: true, then: appsMenu, sees: '[role="menu"] .sep' }),
  ],
  [
    'shell: apps menu open for a user, without Admin (desktop)',
    () => shell('/hub/account/profile', { role: 'user', then: appsMenu, sees: '[role="menu"] .sep' }),
  ],
  [
    'shell: home page with "Roedy Start" and the apps menu, Start tilted (desktop)',
    () => shell('/hub/start', { then: appsMenu, sees: '[role="menu"] [aria-current="page"] [data-app="start"]' }),
  ],
  [
    'shell: home page with "Roedy Start" (mobile)',
    () => shell('/hub/start', { phone: true, sees: 'header.mobile .brand [data-app="start"]' }),
  ],
  [
    'shell: home page with "Roedy Start" (mobile, German)',
    () => shell('/hub/start', { phone: true, german: true, sees: 'header.mobile .brand [data-app="start"]' }),
  ],
  ['shell: confirmation (desktop)', () => shell('/hub/admin/users', { then: askRemove, sees: '[role="alertdialog"]' })],
  ['shell: access denied (desktop)', () => shell('/hub/admin/users', { role: 'user', sees: 'main .error' })],
  [
    'shell: list of the area (mobile)',
    () => shell('/hub/admin', { phone: true, routes: UPDATES, sees: 'main .index .badge' }),
  ],
  ['shell: list of settings (mobile)', () => shell('/hub/account', { phone: true, sees: 'main .index .acct' })],
  [
    'shell: list of settings with a warning (mobile)',
    () => shell('/hub/account', { phone: true, routes: codesLeft(), sees: 'main .index .mark' }),
  ],
  [
    'shell: list of settings with a warning (mobile, German)',
    () => shell('/hub/account', { phone: true, german: true, routes: codesLeft(), sees: 'main .index .mark' }),
  ],
  ['shell: page (mobile)', () => shell('/hub/account/security', { phone: true, sees: 'header.bar .back' })],
  [
    'shell: account menu sheet (mobile)',
    () =>
      shell('/hub/account/profile', {
        phone: true,
        then: () => (ui.menu = 'account'),
        sees: '[role="dialog"] .manage',
      }),
  ],
  [
    'shell: confirmation (mobile)',
    () => shell('/hub/admin/users', { phone: true, then: askRemove, sees: '[role="alertdialog"]' }),
  ],
  [
    'shell: access denied (mobile)',
    () => shell('/hub/admin/users', { role: 'user', phone: true, sees: 'main .error' }),
  ],
  [
    'header (mobile)',
    () => {
      ready();
      return Promise.resolve(
        render(Header, {
          isMobile: true,
          brand: { logo: LOGOS.hub, name: 'Roedy Hub' },
          accountOpen: false,
          userName: 'Alex Example',
          initials: 'AE',
        }) as RenderResult<never>,
      );
    },
  ],
];

type Reply = Parameters<typeof mockApi>[0][string][number];

const SETUP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
/** Answers that lead the setup through every step; a case replaces the one it is about. */
const SETUP_ROUTES = {
  'POST setup/token': [{ body: {} }],
  'POST setup/totp': [
    { body: { secret: SETUP_SECRET, uri: `otpauth://totp/Roedy%20Hub:alex%40example.com?secret=${SETUP_SECRET}` } },
  ],
  'POST setup/totp/verify': [{ body: { recovery_codes: Array.from({ length: 10 }, (_, i) => `ABCD-${1000 + i}`) } }],
};
/** An answer that never comes: the step stays busy. */
const pending: Reply = () => new Promise<never>(() => {});

const setupType = (view: RenderResult<never>, label: string | RegExp, value: string) =>
  fireEvent.input(view.getByLabelText(label), { target: { value } });
const setupNext = (view: RenderResult<never>, name = 'Continue') => fireEvent.click(view.getByRole('button', { name }));
/** The name of the authenticator app typed, once its key is there: it must not take its place during the check. */
async function setupAppName(view: RenderResult<never>, name: string) {
  await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
  await setupType(view, 'Name', name);
}

/**
 * The setup at step `step` (1–6), led through the steps before it with the name `app` of the authenticator app
 * stored before, laid out as `at` says; `routes` replace the answers a case is about.
 */
async function setupStep(
  step: number,
  routes: Record<string, Reply[]> = {},
  app = 'iPhone',
  at: LayoutOptions = {},
): Promise<RenderResult<never>> {
  laidOut(at);
  // Copies of the queues: the mock takes the answers out of them, and every case runs twice (light and dark).
  mockApi(Object.fromEntries(Object.entries({ ...SETUP_ROUTES, ...routes }).map(([k, v]) => [k, [...v]])));
  if (app) sessionStorage.setItem('roedy.hub.setup.app', app);
  const view = render(Setup) as RenderResult<never>;
  const heading = () => view.getByRole('heading', { level: 1 });
  if (step > 1) {
    await setupType(view, 'Setup token', 'ABCD-EFGH-JKLM');
    await setupNext(view);
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Create administrator'));
  }
  if (step > 2) {
    await setupType(view, 'Your name', 'Alex Example');
    await setupType(view, 'Email address', 'alex@example.com');
    await setupNext(view);
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Set password'));
  }
  if (step > 3) {
    await setupType(view, /^Password$/, 'Safe-enough1');
    await setupType(view, 'Confirm password', 'Safe-enough1');
    await setupNext(view);
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Multi-factor authentication'));
  }
  if (step > 4) {
    await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
    await setupType(view, 'Verification code', '123456');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Recovery codes'));
  }
  if (step > 5) {
    await fireEvent.click(view.getByRole('checkbox', { name: 'I’ve saved the codes in a safe place' }));
    await setupNext(view);
    await vi.waitFor(() => expect(heading()).toHaveTextContent('All set?'));
  }
  return view;
}

/** The setup's token step after a check with the answer `reply` (a message under the boxes). */
async function setupToken(reply: Reply): Promise<RenderResult<never>> {
  const view = await setupStep(1, { 'POST setup/token': [reply] });
  await setupType(view, 'Setup token', 'ABCD-EFGH-JKLM');
  await setupNext(view);
  await vi.waitFor(() => expect(view.getByRole('alert')).toBeInTheDocument());
  return view;
}

/** The authenticator app after the code with the answer `reply` (a message under the boxes). */
async function setupCode(reply: Reply): Promise<RenderResult<never>> {
  const view = await setupStep(4, { 'POST setup/totp/verify': [reply] });
  await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
  await setupType(view, 'Verification code', '123456');
  await vi.waitFor(() => expect(view.getByRole('alert')).toBeInTheDocument());
  return view;
}

/** The setup's step `step` after `act`, its fields typed into, a key pressed or a button clicked. */
function setupAfter(
  step: number,
  act: (view: RenderResult<never>) => Promise<unknown>,
  routes: Record<string, Reply[]> = {},
  app = 'iPhone',
) {
  return async () => {
    const view = await setupStep(step, routes, app);
    await act(view);
    return view;
  };
}

/** Every state of the setup's boards (canvas "Setup"), and its steps on the phone. */
const SETUP: Case[] = [
  ...[1, 2, 3, 4, 5, 6].map((step): Case => [
    `setup: step ${step} (mobile)`,
    () => setupStep(step, {}, 'iPhone', { phone: true }),
  ]),
  ['setup: token', () => setupStep(1)],
  [
    'setup: token, checking',
    setupAfter(
      1,
      async (view) => {
        await setupType(view, 'Setup token', 'ABCD-EFGH-JKLM');
        await setupNext(view);
        await view.findByRole('button', { name: 'Checking …' });
      },
      { 'POST setup/token': [pending] },
    ),
  ],
  ['setup: token, invalid', () => setupToken({ status: 422, body: { error: 'invalid_token', remaining: 3 } })],
  ['setup: token, locked', () => setupToken({ status: 429, body: { error: 'rate_limited', retry_after: 30 } })],
  ['setup: token, server error', () => setupToken({ status: 500, body: { error: 'internal' } })],
  [
    'setup: token, accepted',
    setupAfter(2, async (view) => {
      await setupNext(view, 'Back');
      await view.findByRole('status');
    }),
  ],
  [
    'setup: administrator',
    setupAfter(2, async (view) => {
      await setupType(view, 'Your name', 'Alex Example');
      await setupType(view, 'Email address', 'alex@example.com');
    }),
  ],
  [
    'setup: administrator, invalid name',
    setupAfter(2, async (view) => {
      await setupType(view, 'Email address', 'alex@example.com');
      await setupType(view, 'Your name', 'Alex Example (2)');
    }),
  ],
  ['setup: administrator, name at the limit', setupAfter(2, (view) => setupType(view, 'Your name', 'a'.repeat(100)))],
  ['setup: password', setupAfter(3, (view) => setupType(view, /^Password$/, 'Safe-enough1'))],
  [
    'setup: password, Caps Lock',
    setupAfter(3, async (view) => {
      // The hint shows at the focused field: the step focuses it a moment after entering.
      const pw = view.getByLabelText(/^Password$/);
      await vi.waitFor(() => expect(pw).toHaveFocus());
      await fireEvent.keyDown(pw, { key: 'A', modifierCapsLock: true });
      await vi.waitFor(() => expect(view.container.querySelector('.plain.caps')).toHaveTextContent('Caps Lock is on.'));
    }),
  ],
  ['setup: authenticator app', () => setupStep(4)],
  ['setup: authenticator app, creating the key', () => setupStep(4, { 'POST setup/totp': [pending] })],
  [
    'setup: authenticator app, key not created',
    setupAfter(4, (view) => view.findByRole('button', { name: 'Try again' }), {
      'POST setup/totp': [{ status: 500, body: {} }],
    }),
  ],
  [
    'setup: authenticator app, checking',
    setupAfter(
      4,
      async (view) => {
        await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
        await setupType(view, 'Verification code', '123456');
        await view.findByRole('button', { name: 'Checking …' });
      },
      { 'POST setup/totp/verify': [pending] },
    ),
  ],
  [
    'setup: authenticator app, invalid code',
    () => setupCode({ status: 422, body: { error: 'invalid_code', remaining: 4 } }),
  ],
  [
    'setup: authenticator app, too many codes',
    () => setupCode({ status: 429, body: { error: 'rate_limited', retry_after: 900 } }),
  ],
  ['setup: authenticator app, server error', () => setupCode({ status: 502, body: {} })],
  [
    'setup: authenticator app, name missing',
    setupAfter(
      4,
      async (view) => {
        await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
        await setupType(view, 'Verification code', '123456');
        await view.findByRole('alert');
      },
      {},
      '',
    ),
  ],
  ['setup: authenticator app, invalid name', setupAfter(4, (view) => setupAppName(view, 'iPhone (privat)'))],
  ['setup: authenticator app, name at the limit', setupAfter(4, (view) => setupAppName(view, 'x'.repeat(64)))],
  ['setup: recovery codes', () => setupStep(5)],
  [
    'setup: recovery codes, not confirmed',
    setupAfter(5, async (view) => {
      await setupNext(view);
      await view.findByRole('alert');
    }),
  ],
  ['setup: review', () => setupStep(6)],
  [
    'setup: review, setting up',
    setupAfter(
      6,
      async (view) => {
        await setupNext(view, 'Finish setup');
        await view.findByRole('button', { name: 'Setting up …' });
      },
      { 'POST setup/complete': [pending] },
    ),
  ],
  [
    'setup: review, server error',
    setupAfter(
      6,
      async (view) => {
        await setupNext(view, 'Finish setup');
        await view.findByRole('alert');
      },
      { 'POST setup/complete': [{ status: 500, body: {} }] },
    ),
  ],
  [
    'setup: no connection',
    async () => {
      const view = await setupStep(1);
      window.dispatchEvent(new Event('offline'));
      await view.findByRole('alertdialog');
      return view;
    },
  ],
];

/** Answers that lead the sign-in through its steps; a case replaces the one it is about. */
const SIGN_IN_ROUTES: Record<string, Reply[]> = {
  'POST auth/login': [{ body: { status: 'totp_required', devices: [PHONE] } }],
  'POST auth/totp': [{ status: 422, body: { error: 'invalid_code', remaining: 4 } }],
  'POST auth/recovery': [{ status: 422, body: { error: 'invalid_code', remaining: 4 } }],
  'POST auth/passkey/options': [{ body: { publicKey: { challenge: 'AAEC', userVerification: 'required' } } }],
  'POST auth/passkey': [{ status: 422, body: { error: 'passkey_unknown' } }],
  'POST auth/totp/setup': [
    { body: { id: 'k1', secret: SETUP_SECRET, uri: `otpauth://totp/Hub:max?secret=${SETUP_SECRET}` } },
  ],
  'POST auth/totp/setup/verify': [
    {
      body: {
        status: 'ok',
        user: { id: '01J', email: 'max@example.com' },
        recovery_codes: Array.from({ length: 10 }, (_, i) => `ABCD-${1000 + i}`),
      },
    },
  ],
};
const SETUP_REQUIRED: Record<string, Reply[]> = { 'POST auth/login': [{ body: { status: 'totp_setup_required' } }] };
const LOCKED: Reply = { status: 429, body: { error: 'rate_limited', retry_after: 900 } };
const SERVER_ERROR: Reply = { status: 500, body: { error: 'internal' } };
const MAINTENANCE: Reply = { status: 503, body: { error: 'maintenance' } };

type SignInView = RenderResult<never> & { texts: { locale: 'en' | 'de' } };
type SignInStep = 'email' | 'password' | 'otp' | 'bc' | 'app' | 'codes';
interface SignInOpts extends LayoutOptions {
  /** A browser with passkeys (`stubSignIn`); without it the page offers none. */
  passkeys?: Parameters<typeof stubSignIn>[0];
}

const signInClick = (view: SignInView, name: string) => fireEvent.click(view.getByRole('button', { name }));
const signInType = (view: SignInView, label: string, value: string) =>
  fireEvent.input(view.getByLabelText(label), { target: { value } });
/** The message with the id `id` is there (the answer of an attempt). */
const signInMsg = (view: SignInView, id: string) =>
  vi.waitFor(() => expect(view.container.querySelector(id)).not.toBeNull());
/** The password typed and "Sign in". */
async function signInPassword(view: SignInView) {
  await signInType(view, m.login_pw_label({}, view.texts), 'Safe-enough1');
  await signInClick(view, m.login_submit({}, view.texts));
}
/** A code typed on the open code step and "Verify". */
async function signInCode(view: SignInView, rc = false) {
  const label = rc ? m.login_bc_label({}, view.texts) : m.login_otp_label({}, view.texts);
  await signInType(view, label, rc ? 'ABCD-EFGH' : '123456');
  await signInClick(view, m.login_verify({}, view.texts));
}
/** The app's name and a code on the required setup's step for the app (a complete code is sent by itself). */
async function signInApp(view: SignInView, name = 'iPhone') {
  await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
  if (name) await signInType(view, 'Name', name);
  await signInType(view, 'Verification code', '123456');
}

/**
 * The sign-in at `step` (the required setup's `app` and `codes` too) with the answers `routes`, then `act`: a field
 * typed into, a button clicked, an answer awaited. On the phone and in German where `opts` says so.
 */
function signInAt(
  step: SignInStep,
  routes: Record<string, Reply[]> = {},
  act?: (view: SignInView) => Promise<unknown>,
  opts: SignInOpts = {},
) {
  return async (): Promise<RenderResult<never>> => {
    const texts = laidOut(opts);
    if (opts.passkeys) stubSignIn(opts.passkeys);
    const setup: Record<string, Reply[]> = step === 'app' || step === 'codes' ? SETUP_REQUIRED : {};
    // Copies of the queues: the mock takes the answers out of them, and every case runs twice (light and dark).
    mockApi(
      Object.fromEntries(Object.entries({ ...SIGN_IN_ROUTES, ...setup, ...routes }).map(([k, v]) => [k, [...v]])),
    );
    const view: SignInView = Object.assign(login({ kind: 'login' }), { texts });
    if (step !== 'email') {
      await signInType(view, m.login_email_label({}, texts), 'max@example.com');
      await signInClick(view, m.login_continue({}, texts));
      await view.findByLabelText(m.login_pw_label({}, texts));
    }
    if (step === 'otp' || step === 'bc') {
      await signInPassword(view);
      await view.findByLabelText(m.login_otp_label({}, texts));
      if (step === 'bc') await signInClick(view, m.login_use_bc({}, texts));
    }
    if (step === 'app' || step === 'codes') {
      await signInPassword(view);
      await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(/^Multi-factor/));
    }
    if (step === 'codes') {
      await signInApp(view);
      await view.findByRole('checkbox', { name: 'I’ve saved the codes in a safe place' });
    }
    await act?.(view);
    return view;
  };
}

/** The passkey's button clicked, then what shows under it (`#si-pk-msg`) or the busy button. */
const viaPasskey = (step: 'email' | 'password', wait: 'msg' | 'busy') => async (view: SignInView) => {
  await signInClick(view, step === 'email' ? 'Sign in with a passkey' : 'Use a passkey instead');
  if (wait === 'msg') await signInMsg(view, '#si-pk-msg');
  else await view.findByRole('button', { name: 'Waiting for your passkey …' });
};
/** A dialog of the browser that stays open. */
const DIALOG_OPEN = { autofill: false, answers: [() => new Promise<never>(() => {})] };
const DIALOG = { autofill: false };

/**
 * The states of the sign-in's boards (canvas "Sign-in": `Main`, `anmelden-erneut`, `anmelden-code`,
 * `anmelden-backup`, `anmelden-pflicht-1` and `-2`) the cases further down do not show.
 */
const SIGN_IN: Case[] = [
  ['sign-in: email, empty', signInAt('email', {}, (view) => signInClick(view, 'Continue'))],
  ['sign-in: email (mobile)', signInAt('email', {}, undefined, { phone: true })],
  ['sign-in: email (German)', signInAt('email', {}, undefined, { german: true })],
  ['sign-in: email (mobile, German)', signInAt('email', {}, undefined, { phone: true, german: true })],
  ['sign-in: passkey, autofill', signInAt('email', {}, undefined, { passkeys: { autofill: true } })],
  ['sign-in: passkey, waiting', signInAt('email', {}, viaPasskey('email', 'busy'), { passkeys: DIALOG_OPEN })],
  [
    'sign-in: passkey, waiting (mobile)',
    signInAt('email', {}, viaPasskey('email', 'busy'), { passkeys: DIALOG_OPEN, phone: true }),
  ],
  [
    'sign-in: passkey, failed',
    signInAt(
      'email',
      { 'POST auth/passkey': [{ status: 422, body: { error: 'passkey_invalid' } }] },
      viaPasskey('email', 'msg'),
      { passkeys: DIALOG },
    ),
  ],
  [
    'sign-in: passkey, maintenance',
    signInAt('email', { 'POST auth/passkey': [MAINTENANCE] }, viaPasskey('email', 'msg'), { passkeys: DIALOG }),
  ],
  ['sign-in: password (mobile)', signInAt('password', {}, undefined, { phone: true })],
  ['sign-in: password (German)', signInAt('password', {}, undefined, { german: true })],
  [
    'sign-in: password, signing in',
    signInAt('password', { 'POST auth/login': [pending] }, async (view) => {
      await signInPassword(view);
      await view.findByRole('button', { name: 'Signing in …' });
    }),
  ],
  [
    'sign-in: password, server error',
    signInAt('password', { 'POST auth/login': [SERVER_ERROR] }, async (view) => {
      await signInPassword(view);
      await signInMsg(view, '#si-form-msg');
    }),
  ],
  [
    'sign-in: password, maintenance',
    signInAt('password', { 'POST auth/login': [MAINTENANCE] }, async (view) => {
      await signInPassword(view);
      await signInMsg(view, '#si-form-msg');
    }),
  ],
  [
    'sign-in: password, Caps Lock',
    signInAt('password', {}, async (view) => {
      const pw = view.getByLabelText('Password');
      pw.focus();
      await fireEvent.keyDown(pw, { key: 'A', modifierCapsLock: true });
      await vi.waitFor(() => expect(view.getAllByText('Caps Lock is on.').length).toBeGreaterThan(0));
    }),
  ],
  [
    'sign-in: password, sign-in expired',
    signInAt('otp', { 'POST auth/totp': [{ status: 422, body: { error: 'login_expired' } }] }, async (view) => {
      await signInCode(view);
      await view.findByText('Sign-in expired – enter your password again.');
    }),
  ],
  [
    'sign-in: password, waiting for the passkey',
    signInAt('password', {}, viaPasskey('password', 'busy'), { passkeys: DIALOG_OPEN }),
  ],
  ['sign-in: password, passkey unknown', signInAt('password', {}, viaPasskey('password', 'msg'), { passkeys: DIALOG })],
  [
    'sign-in: password, passkey unknown (mobile)',
    signInAt('password', {}, viaPasskey('password', 'msg'), { passkeys: DIALOG, phone: true }),
  ],
  ['sign-in again (reauth, mobile)', () => signInAgain({ phone: true })],
  ['sign-in: code (mobile)', signInAt('otp', {}, undefined, { phone: true })],
  ['sign-in: code (German)', signInAt('otp', {}, undefined, { german: true })],
  [
    'sign-in: code, already used',
    signInAt('otp', { 'POST auth/totp': [{ status: 422, body: { error: 'code_used' } }] }, async (view) => {
      await signInCode(view);
      await signInMsg(view, '#si-otp-err');
    }),
  ],
  [
    'sign-in: code, checking',
    signInAt('otp', { 'POST auth/totp': [pending] }, async (view) => {
      await signInCode(view);
      await view.findByRole('button', { name: 'Checking …' });
    }),
  ],
  [
    'sign-in: code, server error',
    signInAt('otp', { 'POST auth/totp': [SERVER_ERROR] }, async (view) => {
      await signInCode(view);
      await signInMsg(view, '#si-otp-err');
    }),
  ],
  ['sign-in: recovery code (mobile, German)', signInAt('bc', {}, undefined, { phone: true, german: true })],
  [
    'sign-in: recovery code, invalid',
    signInAt('bc', {}, async (view) => {
      await signInCode(view, true);
      await signInMsg(view, '#si-otp-err');
    }),
  ],
  [
    'sign-in: recovery code, checking',
    signInAt('bc', { 'POST auth/recovery': [pending] }, async (view) => {
      await signInCode(view, true);
      await view.findByRole('button', { name: 'Checking …' });
    }),
  ],
  [
    'sign-in: recovery code, locked',
    signInAt('bc', { 'POST auth/recovery': [LOCKED] }, async (view) => {
      await signInCode(view, true);
      await signInMsg(view, '#si-otp-err');
    }),
  ],
  [
    'sign-in: recovery code, server error',
    signInAt('bc', { 'POST auth/recovery': [SERVER_ERROR] }, async (view) => {
      await signInCode(view, true);
      await signInMsg(view, '#si-otp-err');
    }),
  ],
  ['sign-in: required authenticator app (mobile)', signInAt('app', {}, undefined, { phone: true })],
  ['sign-in: required authenticator app, creating the key', signInAt('app', { 'POST auth/totp/setup': [pending] })],
  [
    'sign-in: required authenticator app, key not created',
    signInAt('app', { 'POST auth/totp/setup': [SERVER_ERROR] }, (view) =>
      view.findByRole('button', { name: 'Try again' }),
    ),
  ],
  [
    'sign-in: required authenticator app, key locked',
    signInAt(
      'app',
      { 'POST auth/totp/setup': [{ status: 429, body: { error: 'rate_limited', retry_after: 360 } }] },
      (view) => view.findByRole('alert'),
    ),
  ],
  [
    'sign-in: required authenticator app, checking',
    signInAt('app', { 'POST auth/totp/setup/verify': [pending] }, async (view) => {
      await signInApp(view);
      await view.findByRole('button', { name: 'Checking …' });
    }),
  ],
  [
    'sign-in: required authenticator app, too many codes',
    signInAt('app', { 'POST auth/totp/setup/verify': [LOCKED] }, async (view) => {
      await signInApp(view);
      await view.findByRole('alert');
    }),
  ],
  [
    'sign-in: required authenticator app, server error',
    signInAt('app', { 'POST auth/totp/setup/verify': [{ status: 502, body: {} }] }, async (view) => {
      await signInApp(view);
      await view.findByRole('alert');
    }),
  ],
  [
    'sign-in: required authenticator app, name missing',
    signInAt('app', {}, async (view) => {
      await signInApp(view, '');
      await view.findByRole('alert');
    }),
  ],
  [
    'sign-in: required authenticator app, invalid name',
    signInAt('app', {}, async (view) => {
      await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
      await signInType(view, 'Name', 'iPhone (privat)');
    }),
  ],
  [
    'sign-in: required authenticator app, name at the limit',
    signInAt('app', {}, async (view) => {
      await vi.waitFor(() => expect(view.getByLabelText('Verification code')).toBeEnabled());
      await signInType(view, 'Name', 'x'.repeat(64));
    }),
  ],
  ['sign-in: required recovery codes (mobile)', signInAt('codes', {}, undefined, { phone: true })],
  [
    'sign-in: required recovery codes, not confirmed',
    signInAt('codes', {}, async (view) => {
      await signInClick(view, 'Continue');
      await view.findByRole('alert');
    }),
  ],
  [
    'sign-in: required authenticator app, no connection',
    signInAt('app', {}, async (view) => {
      window.dispatchEvent(new Event('offline'));
      await view.findByRole('alertdialog');
    }),
  ],
];

const CASES: Case[] = [
  ...SETUP,
  ...SIGN_IN,
  ['sign-in: email', signInAt('email')],
  ['sign-in: email, invalid', () => signIn('email-error')],
  ['sign-in: password', () => signIn('password')],
  [
    'sign-in: password, wrong',
    () => signIn('password', { status: 422, body: { error: 'invalid_credentials', remaining: 4 } }),
  ],
  [
    'sign-in: password, locked',
    () => signIn('password', { status: 429, body: { error: 'rate_limited', retry_after: 30 } }),
  ],
  ['sign-in: password, account suspended', () => suspended()],
  ['sign-in: password, account suspended (German)', () => suspended({ german: true })],
  ['sign-in: password, account suspended (mobile)', () => suspended({ phone: true })],
  ['sign-in: password, account suspended (mobile, German)', () => suspended({ phone: true, german: true })],
  ['sign-in: passkey', () => passkey('email')],
  ['sign-in: passkey, unknown', () => passkey('email', { status: 422, body: { error: 'passkey_unknown' } })],
  [
    'sign-in: passkey, locked',
    () => passkey('email', { status: 429, body: { error: 'rate_limited', retry_after: 20 } }),
  ],
  ['sign-in: passkey, account suspended', () => suspended({ passkey: 'email' })],
  [
    'sign-in: passkey, account suspended (mobile, German)',
    () => suspended({ passkey: 'email', phone: true, german: true }),
  ],
  ['sign-in: password with a passkey', () => passkey('password')],
  ['sign-in: password, passkey of a suspended account', () => suspended({ passkey: 'password' })],
  [
    'sign-in: password, passkey of a suspended account (mobile, German)',
    () => suspended({ passkey: 'password', phone: true, german: true }),
  ],
  ['sign-in: password, passkey failed', () => passkey('password', { status: 422, body: { error: 'passkey_invalid' } })],
  ['sign-in: code', () => signIn('otp')],
  ['sign-in: code, several apps', () => signIn('otp', undefined, undefined, [PHONE, TABLET])],
  [
    'sign-in: code, choosing the app',
    async () => {
      const view = await signIn('otp', undefined, undefined, [PHONE, TABLET]);
      await fireEvent.click(view.getByRole('button', { name: /^Authenticator app/ }));
      await view.findByRole('listbox');
      return view;
    },
  ],
  [
    'sign-in: code, several apps, invalid',
    () => signIn('otp', undefined, { status: 422, body: { error: 'invalid_code', remaining: 4 } }, [PHONE, TABLET]),
  ],
  [
    'sign-in: code, invalid',
    () => signIn('otp', undefined, { status: 422, body: { error: 'invalid_code', remaining: 4 } }),
  ],
  [
    'sign-in: code, locked',
    () => signIn('otp', undefined, { status: 429, body: { error: 'rate_limited', retry_after: 900 } }),
  ],
  ['sign-in: recovery code', () => signIn('bc')],
  ['sign-in: required authenticator app', () => signInSetup('app')],
  ['sign-in: required authenticator app, invalid code', () => signInSetup('app-wrong')],
  ['sign-in: required recovery codes', () => signInSetup('codes')],
  [
    'sign-in: no connection',
    signInAt('email', {}, async (view) => {
      window.dispatchEvent(new Event('offline'));
      await view.findByRole('alertdialog');
    }),
  ],
  ['sign-in again (reauth)', () => signInAgain({})],
  ...RESET,
  ...INVITATION,
  ...CONFIRM_EMAIL,
  ...ERROR_CODES.flatMap((code): Case[] => [
    [`error ${code}`, () => errorPage(code)],
    [`error ${code} (mobile)`, () => errorPage(code, { phone: true })],
    [`error ${code} (mobile, German)`, () => errorPage(code, { phone: true, german: true })],
  ]),
  ['error maintenance, hub page', () => errorPage('maintenance', { signOut: true })],
  [
    'error maintenance, hub page (mobile, German)',
    () => errorPage('maintenance', { signOut: true, phone: true, german: true }),
  ],
  ['error 500, trying again', () => errorPage('500', { busy: true })],
  ['error 502, trying again (mobile)', () => errorPage('502', { busy: true, phone: true })],
  ['error offline, checking', () => errorPage('offline', { busy: true })],
  ['error offline, checking (mobile, German)', () => errorPage('offline', { busy: true, phone: true, german: true })],
  [
    'home page',
    () => {
      ready();
      session.user = sessionOf({ id: '01J', email: 'alex@example.com', name: 'Alex Example' }).user;
      return Promise.resolve(render(Home) as RenderResult<never>);
    },
  ],
  ...SHELL,
];

/** Guest pages that show the brand (besides every error page): sign-in, password reset, invitation, setup. */
const BRANDED = new Set([
  'sign-in: email',
  'password changed',
  'invitation: invitation',
  'invitation: expired',
  'setup: token',
]);

describe('the hub’s brand on the guest and error pages', () => {
  it.each(CASES.filter(([name]) => BRANDED.has(name) || name.startsWith('error ')))(
    '%s: the hub’s logo and "Roedy Hub"',
    async (_name, show) => {
      const view = await show();
      const brands = [...view.container.querySelectorAll('.brand')];
      expect(brands.length).toBeGreaterThan(0);
      for (const brand of brands) {
        expect(brand.querySelector('.logo .app-icon')).toHaveAttribute('data-app', 'hub');
        expect(brand).toHaveTextContent('Roedy Hub');
      }
      view.unmount();
    },
  );
});

describe('accessibility (axe)', () => {
  for (const mode of ['light', 'dark'] as const) {
    it.each(CASES)(`has no violations: %s (${mode})`, async (name, show) => {
      ui.animations = false;
      prefs.set({ mode });
      document.documentElement.dataset.mode = mode;
      const view = await show();
      // A guest page is laid out as its name says; without a width (`laidOut()`) it would always be the phone's.
      const stage = view.container.querySelector('.stage');
      if (stage) expect(stage.classList.contains('mobile')).toBe(name.includes('mobile'));
      // The whole body: "No connection" stands there, beside the page.
      expect(await violations(view.baseElement)).toEqual([]);
      view.unmount();
    });
  }
});
