/**
 * Flow of the sign-in page against the login API and "Forgot/reset password".
 * The sign-in has three steps: the email address (checked here only, the
 * server never says whether an account exists), the password with "Stay
 * signed in", then the code of the authenticator app or a recovery code.
 * A passkey signs in on its own instead, without password and code: from
 * the email field's autofill list, the button "Sign in with a passkey" on
 * the email step or "Use a passkey instead" on the password step; its answer
 * goes the same way as the password's.
 * An account the organization requires multi-factor for that has no
 * authenticator app sets one up instead (`setup`, the steps of
 * `#lib/mfa-setup.svelte.ts`) before the hub opens, after the password as
 * after a passkey.
 * Wrong input names the attempts left (`remaining` of the server), the last
 * one locks with a countdown. After the sign-in the step stays busy until the
 * home page (or `next`) shows. "Reset password" with "Email sent" and "Set a
 * new password" from the link in the mail follow.
 *
 * The routes `/login`, `/login/forgot` and `/login/reset/[token]` show the
 * same page: `route()` opens the matching step, step changes report the route
 * back (`navigate`). Unexpected answers show "Something went wrong" in place,
 * a request without an answer "No connection".
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/login.svelte.ts`), with the
 * sign-in split into email and password and without "Hello".
 */
import { api, clockText, fieldsOf, isApiError, network, NetworkError, retryAfter } from '@roedy/ui';
import { Countdown } from '#lib/countdown.svelte.ts';
import { isEmail } from '#lib/email.ts';
import { PW_RULES, meetsPolicy, tooLong, type PasswordRuleId } from '#lib/password.ts';
import { m } from '#lib/paraglide/messages.js';
import { session } from '#lib/state/session.svelte.ts';
import { autofillSupported, getPasskey, PasskeyError, passkeysSupported, type CredentialJSON } from '#lib/webauthn.ts';
import { TabSession } from '#lib/wizard.svelte.ts';

/** Lifetime of the intermediate step for the second factor. */
export const STEP_MS = 5 * 60_000;
/** "Resend" after 30 seconds at the earliest. */
export const RESEND_S = 30;

export type View = 'email' | 'login' | 'otp' | 'backup' | 'setup' | 'forgot' | 'sent' | 'newpw' | 'pwdone' | 'linkbad';
/** Route of the page: `/login`, `/login/forgot` or `/login/reset/[token]`. */
export type LoginRoute = { kind: 'login' } | { kind: 'forgot' } | { kind: 'newpw'; token: string };
/** The fields of the screens, and the passkey's button (`pk`, on the email and the password step). */
export type Field = 'id' | 'pw' | 'otp' | 'bc' | 'fg' | 'np' | 'np2' | 'pk';

/** Two spellings of one address: the server compares them like `COLLATE NOCASE` (ASCII letters only). */
const foldAscii = (s: string) => s.trim().replace(/[A-Z]/g, (c) => c.toLowerCase());
const sameAddress = (a: string, b: string) => foldAscii(a) === foldAscii(b);

/** Steps of `/login/forgot` (`FG_VIEWS`) and from the link in the mail (`LINK_VIEWS`). */
const FG_VIEWS: readonly View[] = ['forgot', 'sent'];
const LINK_VIEWS: readonly View[] = ['newpw', 'pwdone', 'linkbad'];

/** Values of the page that are not part of the flow (back button of "Reset password", the result screens' links). */
export interface LoginPageValues {
  fgAuthed: boolean;
  fgBackLabel: string;
  /** Where the links lead in a new tab; a plain click changes the screen (`navigate`, `home`) and keeps the address. */
  hrefs: { login: string; forgot: string; home: string };
}

/** User from the sign-in response (`api::auth::user_json`). */
export interface SignedInUser {
  id: string;
  email: string;
  display_name: string;
  role: 'admin' | 'user';
}

export interface LoginHooks {
  /** Input rejected: shake the card, focus the field. */
  fail?: (field?: Field) => void;
  /** New step: focus the field. */
  focus?: (field: Field) => void;
  /** "Save password" on an incomplete "Set a new password": the field that is missing something gets the focus. */
  missing?: (field: Field) => void;
  /** A lock of the step ran out: the field may take the focus again (desktop). */
  unlocked?: (field: Field) => void;
  /** The step belongs to another route (`onFgView`, `onPwNewLeave`). */
  navigate?: (to: 'login' | 'forgot') => void;
  /** "Back to ‹app name›" when signed in on `/login/forgot` (`onFgHome`). */
  home?: () => void;
  /**
   * Signed in: load settings and account, go on to the home page or `next`;
   * `false` if the account did not load, `out` if the server answered without
   * a session (it ended in the meantime).
   */
  signedIn?: () => Promise<boolean | 'out'>;
  /** The session just created for `account` (its ID) no longer applies (the step was left meanwhile): sign out. */
  signOut?: (account: string) => void;
  /** Password changed via the link: all sessions have ended, also one in this browser. */
  passwordReset?: () => void;
  /** A request got no answer: "No connection" (everything typed stays); without it an error toast. */
  offline?: () => void;
}

/** Locks of the buttons and the countdown of "Resend". */
type LockKind = 'pw' | 'code' | 'np' | 'fg' | 'resend' | 'pk';

/** An authenticator app of the account as the code step offers it (`devices` of `totp_required`). */
export interface SignInApp {
  id: string;
  name: string;
  /** When a code from it was last accepted (or the one that confirmed it). */
  last_used_at: string;
}

type LoginAnswer =
  | { status: 'ok'; user: SignedInUser }
  | { status: 'totp_required'; devices?: SignInApp[] }
  | { status: 'totp_setup_required' };

/**
 * Message under the password step's row "Stay signed in": wrong (attempts left), server error, maintenance, or that
 * the account is suspended (422 `account_suspended`, which the server says only after the right password).
 */
export type PwNote =
  { kind: 'wrong'; left: number } | { kind: 'server' } | { kind: 'maintenance' } | { kind: 'suspended' };
/**
 * Message under the passkey's button: the passkey is not known here, it did not sign in (failed check, expired
 * challenge), server error, maintenance, or that the account is suspended (after the right passkey).
 */
export type PkNote =
  { kind: 'unknown' } | { kind: 'fail' } | { kind: 'server' } | { kind: 'maintenance' } | { kind: 'suspended' };
/** Message under the code boxes: wrong (attempts left), already used, server error. */
export type CodeNote = { kind: 'bad'; left: number } | { kind: 'used' } | { kind: 'server' };

/** Code of the authenticator app: digits only, at most six. */
export function formatOtp(input: string): string {
  return input.replace(/\D/g, '').slice(0, 6);
}

/** Recovery code: capital letters and digits, `XXXX-XXXX`. */
export function formatRecovery(input: string): string {
  const raw = input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}

const DAY_MS = 86_400_000;

/** The calendar day in this browser's time zone as a number (the account's time zone is unknown before the sign-in). */
function localDay(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}

/** When an app was last used, under its name: today, yesterday, or how many days ago (calendar days). */
export function appUsedText(at: string, now = Date.now()): string {
  const days = Math.max(0, localDay(now) - localDay(Date.parse(at)));
  return days < 1 ? m.login_app_used0() : days === 1 ? m.login_app_used1() : m.login_app_usedn({ n: days });
}

/** The app used last; on a tie the older one (the server lists them oldest first). */
function usedLast(apps: readonly SignInApp[]): SignInApp | null {
  let last: SignInApp | null = null;
  for (const app of apps) if (!last || Date.parse(app.last_used_at) > Date.parse(last.last_used_at)) last = app;
  return last;
}

/** Time of a lock in the sentence ("30 s", "15 min"): seconds under a minute, otherwise whole minutes. */
export function lockTime(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  return s < 60 ? `${s}\u00a0s` : `${Math.ceil(s / 60)}\u00a0min`;
}

/** The autofill request is renewed this long before its challenge expires (the server's `timeout`, five minutes). */
export const AUTOFILL_RENEW_MS = 30_000;
/** An autofill request the browser ended sooner than this is not started again (no loop of requests). */
const AUTOFILL_MIN_MS = 2_000;

/** `remaining` of a 422 answer, or `null`. */
function remainingOf(error: unknown): number | null {
  const body = (error as { body?: { remaining?: unknown } } | null)?.body;
  const n = body?.remaining;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

export class LoginFlow {
  view = $state<View>('email');

  // Step email
  ident = $state('');
  idErr = $state<'required' | 'invalid' | null>(null);

  // Step password
  pw = $state('');
  remember = $state(true);
  loading = $state(false);
  pwErr = $state<'required' | 'too_long' | null>(null);
  /** The intermediate step ran out (422 `login_expired`): a sentence under the field until the password is edited or sent. */
  expired = $state(false);
  pwNote = $state<PwNote | null>(null);
  /** Length of the running sign-in lock in seconds. */
  pwLockTotal = $state(0);

  // Steps code and recovery code
  /** The account's authenticator apps (`totp_required`), oldest first. */
  apps = $state<SignInApp[]>([]);
  /** The app chosen in this tab (kept in `sessionStorage`); it counts only while it is one of `apps`. */
  private chosenApp = $state<string | null>(null);
  otp = $state('');
  bc = $state('');
  codeLoading = $state(false);
  codeNote = $state<CodeNote | null>(null);
  /** Start of the intermediate step (`stepAt`), for the sentence after long locks. */
  stepAt = $state(0);
  /** Length of the running code lock in seconds (shared by both kinds of code). */
  codeLockTotal = $state(0);

  // Passkey (email and password step)
  /** The browser's dialog is open (`wait`), or the server checks the passkey (`sign`). */
  pk = $state<'idle' | 'wait' | 'sign'>('idle');
  pkNote = $state<PkNote | null>(null);
  /** Length of the running passkey lock in seconds. */
  pkLockTotal = $state(0);
  /** The browser has WebAuthn: the button shows. */
  readonly pkSupported: boolean = passkeysSupported();

  // Reset password and email sent
  fgErr = $state<'required' | 'invalid' | null>(null);
  /** "Send link" got an unexpected answer: "Something went wrong" under the field until it is edited or sent. */
  fgSrv = $state(false);
  fgLoading = $state(false);
  /** Countdown of "Resend" runs after 429 until `retry_after` (`rsLimit`). */
  rsLimit = $state(false);
  /** "Resend" is running: disabled with a spinner. */
  resending = $state(false);
  /** "Resend" went out ("Email sent again."), or got an unexpected answer ("Something went wrong"). */
  rsDone = $state<'sent' | 'server' | null>(null);

  // Set a new password
  token = $state('');
  /** The account the link is for (from checking it), for password managers; empty until known. */
  npEmail = $state('');
  np = $state('');
  /** "Confirm password". */
  np2 = $state('');
  /** From the server: `policy` (the rules in `npBad`) or `too_long`; until the new password is edited. */
  npErr = $state<'policy' | 'too_long' | null>(null);
  /** Rules named by the server (422 `policy`). */
  npBad = $state<PasswordRuleId[]>([]);
  /** "Save password" with a filled confirmation that differs: "The passwords don’t match." until either is edited. */
  np2Err = $state(false);
  npLoading = $state(false);
  /** "Save password" got an unexpected answer: "Something went wrong" under the fields until edited or sent. */
  npSrv = $state(false);
  /** `sessions_ended` of the response. */
  ended = $state(0);
  /** The connection was lost while the link was checked: `online` checks it again. */
  private checkLost = false;

  /** Locks and countdown (the clock only runs while one applies). */
  /** Locks and countdown (the clock only runs while one applies). */
  readonly locks = new Countdown<LockKind>((kind) => this.freed(kind));
  /** Signed in: account and settings are loading, the page leaves for the home page. */
  private signingIn = false;
  /** A route that came in while signing in; applied if the account does not load. */
  private routeWhileSigningIn: LoginRoute | null = null;
  /**
   * The server signed in, but account and settings did not load: the next "Sign in" / "Verify" loads them again
   * instead of sending the password or the (already used) code once more.
   */
  private handoff = false;
  /** The address of the account `handoff` belongs to: only "Sign in" for that address loads it again. */
  private handoffAs = '';
  /** The step the required setup started from (the password, or a passkey on either step): "Back" returns there. */
  private setupFrom: 'email' | 'login' = 'login';
  /** Running request; a step change invalidates its response. */
  private req = 0;
  /** The email step shows: its autofill request should run. */
  private autofillWanted = false;
  /** The running autofill request (conditional mediation); aborting it ends it without a word. */
  private autofillCtl: AbortController | null = null;
  /** Renews the autofill request before its challenge expires. */
  private autofillTimer: ReturnType<typeof setTimeout> | undefined;
  /** The open dialog's request; "Escape" aborts it. */
  private pkCtl: AbortController | null = null;

  readonly hooks: LoginHooks;
  /** This tab's choice of the authenticator app (`roedy.hub.login.app`). */
  private readonly tab = new TabSession<'app'>('roedy.hub.login.');

  constructor(hooks: LoginHooks = {}) {
    this.hooks = hooks;
    this.chosenApp = this.tab.read('app');
  }

  // ---- Derived values ----

  private pwLeft = $derived(this.locks.left('pw'));
  private codeLeft = $derived(this.locks.left('code'));
  private npLeft = $derived(this.locks.left('np'));
  private fgLeft = $derived(this.locks.left('fg'));
  private pkLeft = $derived(this.locks.left('pk'));
  private coolLeft = $derived(this.locks.left('resend'));

  /** Under the email field. */
  idMsg = $derived(
    this.idErr === 'required' ? m.login_email_required() : this.idErr === 'invalid' ? m.login_email_invalid() : '',
  );
  /** Under the password field: its error, or that the intermediate step ran out. */
  pwMsg = $derived(
    this.pwErr === 'required'
      ? m.login_pw_required()
      : this.pwErr === 'too_long'
        ? m.password_too_long()
        : this.expired
          ? m.login_expired()
          : '',
  );
  pwLocked = $derived(this.pwLeft > 0);
  /**
   * The password step's message (under "Stay signed in"): the lock with its time (it ticks; screen readers hear
   * `login_locked_sr`), otherwise the answer of the last attempt.
   */
  pwNoteText = $derived.by(() => {
    if (this.pwLeft) return m.setup_locked_in({ time: lockTime(this.pwLeft) });
    const note = this.pwNote;
    if (!note) return '';
    if (note.kind === 'server') return m.login_server_error();
    if (note.kind === 'maintenance') return m.login_maintenance();
    if (note.kind === 'suspended') return m.login_suspended();
    return note.left === 1 ? m.login_wrong_one() : m.login_wrong({ n: note.left });
  });

  /** The app the code comes from: the one chosen in this tab, otherwise the one used last. */
  app = $derived(this.apps.find((a) => a.id === this.chosenApp) ?? usedLast(this.apps));
  /** Several apps: a menu to choose from. */
  manyApps = $derived(this.apps.length > 1);

  pkLocked = $derived(this.pkLeft > 0);
  /**
   * Under the passkey's button: the lock with its time (it ticks; screen readers hear `login_locked_sr`), otherwise
   * the answer of the last attempt. Unknown and failed point to the other way in: email address and password on the
   * email step, the password on the password step.
   */
  pkNoteText = $derived.by(() => {
    if (this.pkLeft) return m.setup_locked_in({ time: lockTime(this.pkLeft) });
    const note = this.pkNote;
    if (!note) return '';
    const app = session.appName;
    const pw = this.view === 'login';
    if (note.kind === 'unknown') return pw ? m.login_pk_unknown_pw({ app }) : m.login_pk_unknown({ app });
    if (note.kind === 'fail') return pw ? m.login_pk_fail_pw() : m.login_pk_fail();
    if (note.kind === 'maintenance') return m.login_maintenance();
    if (note.kind === 'suspended') return m.login_suspended();
    return m.login_server_error();
  });

  codeLocked = $derived(this.codeLeft > 0);
  /** The lock lasts longer than the intermediate step: the password is needed again afterwards. */
  private codeAfter = $derived(
    this.codeLeft > 0 && this.stepAt > 0 && (this.locks.until('code') ?? 0) > this.stepAt + STEP_MS,
  );
  /** Under the code boxes: the lock with its time (it ticks; screen readers hear `codeLockSr`), otherwise the last answer. */
  codeNoteText = $derived.by(() => {
    if (this.codeLeft) {
      const text = m.setup_locked_in({ time: lockTime(this.codeLeft) });
      return this.codeAfter ? `${text} ${m.login_code_lock_after()}` : text;
    }
    const note = this.codeNote;
    if (!note) return '';
    if (note.kind === 'server') return m.login_server_error();
    // A code from the app names the app it was checked against.
    const name = this.view === 'otp' ? this.app?.name : undefined;
    if (note.kind === 'used') return name ? m.login_code_used_app({ name }) : m.login_code_used();
    if (name)
      return note.left === 1 ? m.login_code_bad_one_app({ name }) : m.login_code_bad_app({ name, n: note.left });
    return note.left === 1 ? m.login_code_bad_one() : m.login_code_bad({ n: note.left });
  });
  /** What screen readers hear of a code lock (the visible sentence ticks). */
  codeLockSr = $derived(
    this.codeLeft ? (this.codeAfter ? `${m.login_locked_sr()} ${m.login_code_lock_after()}` : m.login_locked_sr()) : '',
  );
  /** "Verify" is greyed out until every box is filled, and while locked. */
  codeReady = $derived(
    !this.codeLocked && (this.view === 'backup' ? this.bc.replace('-', '').length === 8 : this.otp.length === 6),
  );

  /** "You’ve been signed out on all devices." after "Password changed". */
  pwDoneEnded = $derived(this.ended > 0);
  /** Over 1024 bytes (while typing) or too long according to the server. */
  npTooLong = $derived(this.npErr === 'too_long' || tooLong(this.np));
  /** Under the new password: "too long", or the first rule the server named. */
  npMsg = $derived.by(() => {
    if (this.npTooLong) return m.password_too_long();
    if (this.npErr !== 'policy') return null;
    const rule = PW_RULES.find((r) => this.npBad.includes(r.id)) ?? PW_RULES[0];
    return rule?.error() ?? null;
  });
  /** The new password meets the rules (the server's too) and fits. */
  npOk = $derived(meetsPolicy(this.np) && !this.npErr && !this.npTooLong);
  /** Both passwords match ("Passwords match"). */
  npMatch = $derived(!!this.np2 && this.np2 === this.np);
  /** "The passwords don’t match." under the confirmation. */
  np2Msg = $derived(this.np2Err ? m.setup_pw2_mismatch() : null);
  npLocked = $derived(this.npLeft > 0);
  /** Under the password fields: the lock with its time (it ticks; screen readers hear `login_locked_sr`). */
  npLockText = $derived(this.npLeft ? m.setup_locked_in({ time: lockTime(this.npLeft) }) : '');
  /** "Save password" is greyed out until all four chips are met, the password fits and no lock runs. */
  npReady = $derived(this.npOk && this.npMatch && !this.npLocked);

  /** Under the address field: empty or malformed. */
  fgMsg = $derived(
    this.fgErr === 'required' ? m.login_email_required() : this.fgErr === 'invalid' ? m.login_email_invalid() : '',
  );
  fgLocked = $derived(this.fgLeft > 0);
  /** Under the address field: the lock with its time (it ticks; screen readers hear `login_locked_sr`). */
  fgLockText = $derived(this.fgLeft ? m.setup_locked_in({ time: lockTime(this.fgLeft) }) : '');

  /** "Resend" is disabled: counting down or running. */
  resendBlocked = $derived(this.coolLeft > 0 || this.resending);
  /** Counting down (`m:ss`), running, or ready. */
  resendState = $derived<'wait' | 'busy' | 'ready'>(this.resending ? 'busy' : this.coolLeft > 0 ? 'wait' : 'ready');
  resendLabel = $derived(
    this.resending
      ? m.login_sending()
      : this.coolLeft > 0
        ? m.login_resend_wait({ time: clockText(this.coolLeft) })
        : m.login_resend(),
  );
  resendLimited = $derived(this.rsLimit && this.coolLeft > 0);
  /**
   * Under "Resend": after a 429 the lock with its time (it ticks; screen readers hear `login_locked_sr`), "Something
   * went wrong", or "Email sent again.".
   */
  resendNote = $derived.by((): { tone: 'err' | 'ok'; text: string; sr?: string } | null => {
    if (this.resendLimited)
      return { tone: 'err', text: m.setup_locked_in({ time: lockTime(this.coolLeft) }), sr: m.login_locked_sr() };
    if (this.rsDone === 'server') return { tone: 'err', text: m.login_server_error() };
    if (this.rsDone === 'sent') return { tone: 'ok', text: m.login_sent_again() };
    return null;
  });

  /**
   * A request is running: changes to another step wait for the
   * response (otherwise it would change something on the server that the page no longer shows).
   */
  busy = $derived(this.loading || this.codeLoading || this.fgLoading || this.npLoading || this.pk !== 'idle');

  /** Address the link went to: "Check your inbox" names it and "Resend" sends it again (the field may change meanwhile). */
  sentTo = $state('');

  // ---- Route ----

  /**
   * The route has changed (page opened, back in the browser): open the matching
   * step if it is not open yet.
   */
  route(to: LoginRoute): void {
    // Signed in: the page is leaving; should the account not load, this route applies then.
    if (this.signingIn) {
      this.routeWhileSigningIn = to;
      return;
    }
    // A route that stays on the sign-in keeps a pending account retry; leaving for another flow ends it.
    if (to.kind === 'newpw') {
      if (!LINK_VIEWS.includes(this.view) || to.token !== this.token) this.openNewPw(to.token);
    } else if (to.kind === 'forgot') {
      if (!FG_VIEWS.includes(this.view)) this.openFgDirect();
    } else if (FG_VIEWS.includes(this.view) || LINK_VIEWS.includes(this.view)) {
      this.toLogin();
    }
  }

  /** A fresh sign-in (`reauth=1`) of the signed-in account: straight to the password for its address. */
  reauth(email: string): void {
    this.ident = email;
    this.view = 'login';
  }

  // ---- Step email ----

  editIdent(value: string): void {
    this.ident = value;
    this.idErr = null;
    this.pkNote = null;
  }

  /** "Continue": the address is only checked here; every address goes on to the password. */
  submitEmail(): void {
    if (this.busy) return;
    this.pkNote = null;
    const id = this.ident.trim();
    // The server takes at most 254 bytes (umlauts count double).
    const fits = new TextEncoder().encode(id).length <= 254;
    this.idErr = !id ? 'required' : !isEmail(id) || !fits ? 'invalid' : null;
    if (this.idErr) {
      this.hooks.fail?.('id');
      return;
    }
    this.ident = id;
    this.toPassword();
  }

  // ---- Step password ----

  editPw(value: string): void {
    this.pw = value;
    this.pwErr = null;
    this.expired = false;
    this.pwNote = null;
  }

  /** "Stay signed in"; fixed while the sign-in runs (the request already carries the choice). */
  toggleRemember(): void {
    if (this.loading || this.pk === 'sign') return;
    this.remember = !this.remember;
  }

  /** "Change" and "Back": the email step, the address kept and the password dropped. */
  toEmail(): void {
    if (this.busy) return;
    this.req++;
    this.handoff = false;
    this.view = 'email';
    this.pw = '';
    this.pwErr = null;
    this.expired = false;
    this.pwNote = null;
    this.pkNote = null;
    this.hooks.focus?.('id');
  }

  async submit(): Promise<void> {
    if (this.loading || this.pwLocked || this.pk !== 'idle') return;
    if (this.handoff && sameAddress(this.ident, this.handoffAs)) {
      this.loading = true;
      this.pwNote = null;
      await this.finish();
      return;
    }
    // A session of another account (a passkey picked for it, the address changed since) is not loaded for this one:
    // its password signs in afresh.
    this.handoff = false;
    this.pwErr = !this.pw ? 'required' : tooLong(this.pw) ? 'too_long' : null;
    this.expired = false;
    this.pwNote = null;
    this.pkNote = null;
    if (this.pwErr) {
      this.hooks.fail?.('pw');
      return;
    }
    this.loading = true;
    const req = ++this.req;
    try {
      const res = await api<LoginAnswer>('POST', 'auth/login', {
        login: this.ident.trim(),
        password: this.pw,
        remember: this.remember,
      });
      if (req !== this.req) {
        // Step left meanwhile: do not leave a created session behind.
        if (res.status === 'ok') this.hooks.signOut?.(res.user.id);
        return;
      }
      await this.answered(res);
    } catch (error) {
      if (req !== this.req) return;
      this.loading = false;
      if (isApiError(error, 422, 'invalid_credentials')) {
        // Unknown accounts too, and suspended ones with a wrong password, deliberately without a difference.
        const left = remainingOf(error);
        this.pw = '';
        this.pwNote = left === null ? { kind: 'server' } : { kind: 'wrong', left };
        this.hooks.fail?.('pw');
      } else if (isApiError(error, 422, 'account_suspended')) {
        // The password was right, the account is suspended: said in place, the input stays.
        this.pwNote = { kind: 'suspended' };
        this.hooks.fail?.();
      } else if (isApiError(error, 429)) {
        this.pw = '';
        this.pwLockTotal = retryAfter(error);
        this.locks.start('pw', this.pwLockTotal);
        this.hooks.fail?.();
      } else if (isApiError(error, 422, 'invalid') && fieldsOf(error).password?.code === 'too_long') {
        this.pwErr = 'too_long';
        this.hooks.fail?.('pw');
      } else if (error instanceof NetworkError && this.hooks.offline) {
        this.hooks.offline();
      } else {
        // Maintenance mode: only administrators sign in.
        this.pwNote = isApiError(error, 503, 'maintenance') ? { kind: 'maintenance' } : { kind: 'server' };
        this.hooks.fail?.();
      }
    }
  }

  // ---- Passkey ----

  /**
   * The email step shows (`autofill`): the browser offers this site's passkeys in the email field's autofill list
   * (conditional mediation, where it can), renewed before its challenge expires; picking one signs in. `false` when
   * the step goes: the request ends without a word.
   */
  autofill(on: boolean): void {
    this.autofillWanted = on;
    if (on) void this.startAutofill();
    else this.stopAutofill();
  }

  /**
   * "Sign in with a passkey" and "Use a passkey instead": the browser's dialog for any passkey of this site (the
   * autofill request ends first), then `POST auth/passkey`. Cancelled in the dialog nothing is said and the focus
   * goes back to the button; every attempt gets fresh options (a challenge is used once).
   */
  async signInWithPasskey(): Promise<void> {
    if (this.busy || this.pkLocked || !this.pkSupported) return;
    if (this.handoff) {
      this.pk = 'sign';
      this.pkNote = null;
      await this.finish();
      return;
    }
    this.stopAutofill();
    this.pkStart('wait');
    const req = ++this.req;
    const ctl = new AbortController();
    this.pkCtl = ctl;
    let credential: CredentialJSON;
    try {
      const options = await this.pkOptions(ctl.signal);
      if (req !== this.req) return;
      credential = await getPasskey(options, { signal: ctl.signal });
    } catch (error) {
      if (req !== this.req) return;
      this.pkCtl = null;
      this.pk = 'idle';
      this.pkFailed(error);
      return;
    }
    if (req !== this.req) return;
    this.pkCtl = null;
    await this.sendPasskey(credential);
  }

  /** "Escape" while the browser's dialog is about to open or open: it ends without a word, the focus on the button. */
  cancelPasskey(): void {
    if (this.pk !== 'wait') return;
    this.req++;
    this.pkCtl?.abort();
    this.pkCtl = null;
    this.pk = 'idle';
    this.hooks.focus?.('pk');
    void this.startAutofill();
  }

  // ---- Steps code and recovery code ----

  editOtp(value: string): void {
    this.otp = formatOtp(value);
    this.codeNote = null;
  }

  editBc(value: string): void {
    this.bc = formatRecovery(value);
    this.codeNote = null;
  }

  /** "Verify": greyed out until every box is filled; Enter then only moves the focus to the boxes. */
  async submitCode(): Promise<void> {
    if (this.codeLoading || this.codeLocked) return;
    if (this.handoff) {
      this.codeLoading = true;
      this.codeNote = null;
      await this.finish();
      return;
    }
    const kind = this.view === 'backup' ? 'bc' : 'otp';
    if (!this.codeReady) {
      this.hooks.missing?.(kind);
      return;
    }
    this.codeLoading = true;
    this.codeNote = null;
    const req = ++this.req;
    const path = kind === 'otp' ? 'auth/totp' : 'auth/recovery';
    // The code is checked against the chosen app only.
    const body = kind === 'otp' ? { code: this.otp, code_app: this.app?.id ?? '' } : { code: this.bc };
    try {
      const res = await api<{ status: 'ok'; user: SignedInUser }>('POST', path, body);
      if (req !== this.req) {
        // Step left meanwhile: do not leave a created session behind.
        this.hooks.signOut?.(res.user.id);
        return;
      }
      await this.finish(res.user);
    } catch (error) {
      if (req !== this.req) return;
      this.codeLoading = false;
      this.codeFailed(kind, error);
    }
  }

  /**
   * Another app in the menu (the chosen one too): the code typed so far is cleared, and with it the last answer. Kept
   * for this tab, so that the next sign-in here offers it again.
   */
  pickApp(id: string): void {
    if (this.busy || this.codeLocked || !this.apps.some((a) => a.id === id)) return;
    this.chosenApp = id;
    this.tab.write('app', id);
    this.otp = '';
    this.codeNote = null;
  }

  /** "Use a recovery code" and "Use the code from your app". */
  switchCode(): void {
    if (this.busy) return;
    this.req++;
    const view = this.view === 'backup' ? 'otp' : 'backup';
    this.clearCodes();
    this.view = view;
    this.hooks.focus?.(view === 'otp' ? 'otp' : 'bc');
  }

  /** "Back" from a code step: the password step, address kept, password empty. */
  leaveOtp(): void {
    if (this.busy) return;
    this.req++;
    this.handoff = false;
    this.clearCodes();
    this.toPassword();
  }

  // ---- Required setup of an authenticator app ----

  /**
   * "Back" on the setup's app step: the step it started from, address kept, password empty (the password step, or
   * the email step after a passkey there).
   */
  leaveSetup(): void {
    if (this.view !== 'setup') return;
    this.req++;
    this.fromSetup();
  }

  /** The setup's intermediate step ran out: back as above, on the password step with "Sign-in expired". */
  setupExpired(): void {
    if (this.view !== 'setup') return;
    this.req++;
    this.fromSetup();
    // The note belongs to the password step only.
    this.expired = this.setupFrom === 'login';
  }

  private fromSetup(): void {
    if (this.setupFrom === 'login') {
      this.toPassword();
      return;
    }
    this.view = 'email';
    this.pw = '';
    this.hooks.focus?.('id');
  }

  /**
   * The setup signed in: load account and settings and leave for the home page or `next` (as `finish`); `false` if
   * the account did not load (the setup's step stays), `out` if its session has ended meanwhile (the setup then goes
   * back to the password, `setupExpired`). A route that came in meanwhile applies then.
   */
  async setupSignedIn(): Promise<boolean | 'out'> {
    this.signingIn = true;
    this.routeWhileSigningIn = null;
    const ok = (await this.hooks.signedIn?.()) ?? true;
    if (ok === true) return true;
    this.signingIn = false;
    const to = this.routeWhileSigningIn;
    this.routeWhileSigningIn = null;
    if (to) this.route(to);
    return ok;
  }

  // ---- Reset password ----

  /** "Forgot password?": the identifier becomes the address, route `/login/forgot`. */
  openForgot(): void {
    if (this.busy) return;
    this.req++;
    this.handoff = false;
    this.view = 'forgot';
    this.fgErr = null;
    this.fgSrv = false;
    this.fgLoading = false;
    this.idErr = null;
    this.pwErr = null;
    this.expired = false;
    this.pwNote = null;
    this.hooks.focus?.('fg');
    this.hooks.navigate?.('forgot');
  }

  editEmail(value: string): void {
    this.ident = value;
    this.fgErr = null;
    this.fgSrv = false;
  }

  /** "Use a different email" (and "Back" on mobile) from "Check your inbox": "Reset password" with the address sent. */
  otherEmail(): void {
    if (this.busy) return;
    this.req++;
    this.view = 'forgot';
    this.ident = this.sentTo;
    this.fgErr = null;
    this.fgSrv = false;
    this.hooks.focus?.('fg');
  }

  /** Back from "Reset password" and "Email sent"; when signed in to the home page. */
  fgBack(authed: boolean): void {
    if (this.busy) return;
    if (authed) {
      this.req++;
      this.hooks.home?.();
      return;
    }
    this.backToLogin();
  }

  /** "Back to sign-in" from the steps of the routes `/login/…`. */
  backToLogin(): void {
    if (this.busy) return;
    this.toLogin();
    this.hooks.navigate?.('login');
  }

  async submitForgot(): Promise<void> {
    // Without a system mail the server accepts the request all the same, but no link goes out.
    if (this.fgLoading || this.fgLocked || !session.systemMail) return;
    const email = this.ident.trim();
    if (!isEmail(email)) {
      this.fgErr = email ? 'invalid' : 'required';
      this.fgSrv = false;
      this.hooks.fail?.('fg');
      return;
    }
    this.fgLoading = true;
    this.fgErr = null;
    this.fgSrv = false;
    const req = ++this.req;
    try {
      await api('POST', 'auth/password/forgot', { email });
      if (req !== this.req) return;
      this.fgLoading = false;
      this.locks.clear('fg');
      this.sentTo = email;
      this.rsDone = null;
      this.view = 'sent';
      this.cool(RESEND_S, false);
    } catch (error) {
      if (req !== this.req) return;
      this.fgLoading = false;
      if (isApiError(error, 429)) {
        // Only the limit per IP address answers like this; the one per address acts silently.
        this.locks.start('fg', retryAfter(error));
        this.hooks.fail?.();
      } else if (isApiError(error, 422, 'invalid')) {
        this.fgErr = 'invalid';
        this.hooks.fail?.('fg');
      } else if (error instanceof NetworkError && this.hooks.offline) {
        this.hooks.offline();
      } else {
        this.fgSrv = true;
        this.hooks.fail?.();
      }
    }
  }

  /** "Resend": 30 seconds again, after 429 until `retry_after` with a notice. */
  async resend(): Promise<void> {
    if (this.resendBlocked) return;
    this.resending = true;
    this.rsDone = null;
    const req = this.req;
    try {
      await api('POST', 'auth/password/forgot', { email: this.sentTo });
      // Left "Email sent" meanwhile (another address sent since): its screen says nothing about this resend.
      if (req !== this.req || this.view !== 'sent') return;
      this.cool(RESEND_S, false);
      this.rsDone = 'sent';
    } catch (error) {
      // Left "Email sent" meanwhile: no lock, message or "No connection" over another screen.
      if (req !== this.req || this.view !== 'sent') return;
      if (isApiError(error, 429)) this.cool(retryAfter(error), true);
      else if (error instanceof NetworkError && this.hooks.offline) this.hooks.offline();
      else this.rsDone = 'server';
    } finally {
      this.resending = false;
    }
  }

  // ---- Set a new password ----

  /** A new password discards the server's verdict on the old one and the mismatch. */
  editNp(value: string): void {
    this.np = value;
    this.npErr = null;
    this.npBad = [];
    this.np2Err = false;
    this.npSrv = false;
  }

  editNp2(value: string): void {
    this.np2 = value;
    this.np2Err = false;
    this.npSrv = false;
  }

  /**
   * "Save password" (`POST auth/password/reset/:token`), Enter too while it is
   * greyed out. Incomplete: a filled confirmation that differs shows the
   * mismatch (shake, focus there); otherwise the focus moves to the field that
   * is missing something. Only saving checks the link; afterwards nobody is
   * signed in.
   */
  async submitNp(): Promise<void> {
    if (this.npLoading || this.npLocked) return;
    if (!this.npReady) {
      if (this.npOk && this.np2) {
        this.np2Err = true;
        this.hooks.fail?.('np2');
      } else {
        this.hooks.missing?.(this.npOk ? 'np2' : 'np');
      }
      return;
    }
    this.npLoading = true;
    this.npSrv = false;
    const req = ++this.req;
    const sent = this.np;
    try {
      const res = await api<{ status: 'ok'; sessions_ended: number }>(
        'POST',
        `auth/password/reset/${encodeURIComponent(this.token)}`,
        { password: sent },
      );
      // Even if the page is elsewhere by now: the sessions have ended.
      this.hooks.passwordReset?.();
      if (req !== this.req) return;
      this.npLoading = false;
      this.view = 'pwdone';
      this.clearNp();
      this.ended = res.sessions_ended;
    } catch (error) {
      if (req !== this.req) return;
      this.npLoading = false;
      if (isApiError(error, 422, 'invalid_token')) {
        // Expired, used or replaced, without a difference; the passwords are discarded.
        this.view = 'linkbad';
        this.clearNp();
      } else if (isApiError(error, 429)) {
        // The passwords stay; "Save password" is greyed out until the lock has run out.
        this.locks.start('np', retryAfter(error));
        this.hooks.fail?.();
      } else if (isApiError(error, 422, 'invalid') && fieldsOf(error).password) {
        // The verdict is about the password sent; one edited meanwhile is checked again on its own save.
        if (this.np === sent) this.npPolicy(fieldsOf(error).password ?? { code: 'policy' });
      } else if (error instanceof NetworkError && this.hooks.offline) {
        this.hooks.offline();
      } else {
        this.npSrv = true;
        this.hooks.fail?.();
      }
    }
  }

  /** "Go to sign-in" after "Password changed": fields empty. */
  pwDoneLogin(): void {
    this.view = 'email';
    this.ident = '';
    this.pw = '';
    this.idErr = null;
    this.pwErr = null;
    this.expired = false;
    this.pwNote = null;
    this.hooks.focus?.('id');
    this.hooks.navigate?.('login');
  }

  /** "Request a new link" after "Link expired or invalid": field empty. */
  reqNewLink(): void {
    this.req++;
    this.view = 'forgot';
    this.ident = '';
    this.clearNp();
    this.fgErr = null;
    this.fgSrv = false;
    this.fgLoading = false;
    this.hooks.focus?.('fg');
    this.hooks.navigate?.('forgot');
  }

  // ---- Leaving ----

  /**
   * When leaving the page: stop clocks, discard responses of running
   * requests (a created session is signed out).
   */
  dispose(): void {
    this.req++;
    this.locks.stop();
    this.autofill(false);
    this.pkReset();
  }

  // ---- Internal ----

  /**
   * Signed in: the step stays busy ("Signing in …", "Checking …") while account and settings load and the page
   * leaves for the home page or `next`. If that fails, the step is usable again with "Something went wrong".
   * `user` is the account the server signed in (absent when its load is tried again).
   */
  private async finish(user?: SignedInUser): Promise<void> {
    this.signingIn = true;
    this.handoff = false;
    if (user) this.handoffAs = user.email;
    this.routeWhileSigningIn = null;
    const ok = (await this.hooks.signedIn?.()) ?? true;
    if (ok === true) return;
    const byPasskey = this.pk !== 'idle';
    this.signingIn = false;
    this.loading = false;
    this.codeLoading = false;
    this.pk = 'idle';
    // The session exists: trying again loads the account, it sends nothing again. A session that has already ended
    // (`out`) is not tried again: the next attempt signs in afresh (a passkey with a new challenge).
    this.handoff = ok === false;
    if (byPasskey) this.pkNote = { kind: 'server' };
    else if (this.view === 'login') this.pwNote = { kind: 'server' };
    else this.codeNote = { kind: 'server' };
    const to = this.routeWhileSigningIn;
    this.routeWhileSigningIn = null;
    if (to) this.route(to);
    else this.hooks.fail?.();
  }

  /**
   * The answer of a sign-in with the password or a passkey: signed in (`finish`), the required setup of an
   * authenticator app, or on to the code of the app (never after a passkey). Both ways in take the same path here.
   */
  private async answered(res: LoginAnswer): Promise<void> {
    if (res.status === 'ok') {
      await this.finish(res.user);
      return;
    }
    this.loading = false;
    this.pk = 'idle';
    if (res.status === 'totp_setup_required') {
      // The organization requires an app the account doesn't have yet: it is set up first (the step focuses).
      this.setupFrom = this.view === 'email' ? 'email' : 'login';
      this.view = 'setup';
      this.pw = '';
      return;
    }
    this.apps = res.devices ?? [];
    this.view = 'otp';
    this.pw = '';
    this.clearCodes();
    this.stepAt = Date.now();
    this.hooks.focus?.('otp');
  }

  /** A route change starts a new step: a passkey attempt still running no longer answers here, the button is free. */
  private pkReset(): void {
    this.pkCtl?.abort();
    this.pkCtl = null;
    this.pk = 'idle';
    this.pkNote = null;
  }

  /** A passkey attempt begins (`wait` for the dialog, `sign` from the autofill list): earlier messages go. */
  private pkStart(state: 'wait' | 'sign'): void {
    this.pk = state;
    this.pkNote = null;
    this.idErr = null;
    this.pwErr = null;
    this.pwNote = null;
    this.expired = false;
  }

  /** A fresh challenge (`POST auth/passkey/options`): the options for `navigator.credentials.get()`. */
  private async pkOptions(signal?: AbortSignal): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const res = await api<{ publicKey: PublicKeyCredentialRequestOptionsJSON }>(
      'POST',
      'auth/passkey/options',
      undefined,
      signal ? { signal } : {},
    );
    return res.publicKey;
  }

  /**
   * The passkey the browser gave goes to the server (`POST auth/passkey`) with "Stay signed in": the box's value on
   * the password step, the default `true` on the email step, which does not show the box.
   */
  private async sendPasskey(credential: CredentialJSON): Promise<void> {
    this.pkStart('sign');
    const req = ++this.req;
    const remember = this.view === 'email' ? true : this.remember;
    try {
      const res = await api<LoginAnswer>('POST', 'auth/passkey', { credential, remember });
      if (req !== this.req) {
        // Step left meanwhile: do not leave a created session behind.
        if (res.status === 'ok') this.hooks.signOut?.(res.user.id);
        return;
      }
      await this.answered(res);
    } catch (error) {
      if (req !== this.req) return;
      this.pk = 'idle';
      this.pkFailed(error);
    }
  }

  /**
   * A passkey attempt that did not sign in: cancelled in the browser without a word (the focus on the button), an
   * unknown or rejected passkey and a suspended account with their sentence under the button, 429 locks the button,
   * maintenance and other answers like the password's. The autofill request starts again with a fresh challenge.
   */
  private pkFailed(error: unknown): void {
    if (error instanceof PasskeyError && error.failure === 'cancelled') {
      this.hooks.focus?.('pk');
    } else if (error instanceof PasskeyError || isApiError(error, 422, 'passkey_invalid')) {
      this.pkNote = { kind: 'fail' };
      this.hooks.fail?.('pk');
    } else if (isApiError(error, 422, 'passkey_unknown')) {
      this.pkNote = { kind: 'unknown' };
      this.hooks.fail?.('pk');
    } else if (isApiError(error, 422, 'account_suspended')) {
      // The passkey was right, the account is suspended.
      this.pkNote = { kind: 'suspended' };
      this.hooks.fail?.('pk');
    } else if (isApiError(error, 429)) {
      this.pkLockTotal = retryAfter(error);
      this.locks.start('pk', this.pkLockTotal);
      this.hooks.fail?.();
    } else if (error instanceof NetworkError && this.hooks.offline) {
      this.hooks.offline();
    } else {
      // Maintenance mode: only administrators sign in.
      this.pkNote = isApiError(error, 503, 'maintenance') ? { kind: 'maintenance' } : { kind: 'server' };
      this.hooks.fail?.();
    }
    void this.startAutofill();
  }

  /**
   * Starts the autofill request if the email step wants one and nothing else runs. Anything that goes wrong on the
   * way leaves it off without a word (the button still works); a request the browser ends by itself starts again
   * unless it ended at once.
   */
  private async startAutofill(): Promise<void> {
    if (!this.autofillWanted || this.autofillCtl || this.view !== 'email' || this.pk !== 'idle' || this.pkLocked)
      return;
    const ctl = new AbortController();
    this.autofillCtl = ctl;
    const mine = () => this.autofillCtl === ctl;
    const end = () => {
      if (!mine()) return;
      clearTimeout(this.autofillTimer);
      this.autofillCtl = null;
    };
    let options: PublicKeyCredentialRequestOptionsJSON;
    // The challenge's five minutes start on the server, before its answer arrives, so the wait counts from the request:
    // the longer of the monotonic clock (a system time set back cannot shorten it) and the wall clock (it keeps running
    // while the device sleeps, where the monotonic one may not). A device asleep after that can still miss the
    // renewal; a pick over expired options then fails and the request starts again.
    let asked: number;
    let askedAt: number;
    try {
      if (!(await autofillSupported())) return end();
      if (!mine()) return;
      asked = performance.now();
      askedAt = Date.now();
      options = await this.pkOptions(ctl.signal);
    } catch {
      return end();
    }
    if (!mine()) return;
    // Renewed 30 s before the challenge expires (halfway for a short one). Options that came too late for that are
    // not offered: a fresh request at once (it took long itself, so this does not spin).
    const timeout = options.timeout ?? 300_000;
    const waited = Math.max(performance.now() - asked, Date.now() - askedAt);
    const renewIn = timeout - Math.min(AUTOFILL_RENEW_MS, timeout / 2) - waited;
    if (renewIn <= 0) {
      end();
      void this.startAutofill();
      return;
    }
    clearTimeout(this.autofillTimer);
    this.autofillTimer = setTimeout(() => {
      if (!mine()) return;
      this.stopAutofill();
      void this.startAutofill();
    }, renewIn);
    const since = performance.now();
    let credential: CredentialJSON;
    try {
      credential = await getPasskey(options, { autofill: true, signal: ctl.signal });
    } catch (error) {
      // Aborted here (the dialog, a renewal, the step left): nothing more to do.
      if (!mine()) return;
      end();
      const again = error instanceof PasskeyError && error.failure === 'cancelled';
      if (again && performance.now() - since >= AUTOFILL_MIN_MS) void this.startAutofill();
      return;
    }
    if (!mine()) return;
    end();
    await this.sendPasskey(credential);
  }

  /** Ends the autofill request without a word. */
  private stopAutofill(): void {
    clearTimeout(this.autofillTimer);
    const ctl = this.autofillCtl;
    this.autofillCtl = null;
    ctl?.abort();
  }

  /** Answers of the code steps: 429 locks both kinds, `code_used` does not count, an expired step needs the password. */
  private codeFailed(kind: 'otp' | 'bc', error: unknown): void {
    if (isApiError(error, 422, 'login_expired') || isApiError(error, 422, 'invalid_credentials')) {
      this.clearCodes();
      this.stepAt = 0;
      this.toPassword();
      this.expired = true;
      return;
    }
    if (isApiError(error, 429)) {
      this.setCode(kind, '');
      this.codeLockTotal = retryAfter(error);
      this.locks.start('code', this.codeLockTotal);
      this.hooks.fail?.();
      return;
    }
    if (isApiError(error, 422, 'code_used')) {
      this.setCode(kind, '');
      // A used recovery code is wrong for the sign-in; it uses up no attempt, the server names those left.
      const left = remainingOf(error);
      this.codeNote = kind === 'otp' ? { kind: 'used' } : left === null ? { kind: 'server' } : { kind: 'bad', left };
      this.hooks.fail?.(kind);
      return;
    }
    if (isApiError(error, 422, 'invalid_code')) {
      const left = remainingOf(error);
      this.setCode(kind, '');
      this.codeNote = left === null ? { kind: 'server' } : { kind: 'bad', left };
      this.hooks.fail?.(kind);
      return;
    }
    if (error instanceof NetworkError && this.hooks.offline) {
      this.hooks.offline();
      return;
    }
    this.codeNote = { kind: 'server' };
    this.hooks.fail?.();
  }

  private setCode(kind: 'otp' | 'bc', value: string): void {
    if (kind === 'otp') this.otp = value;
    else this.bc = value;
  }

  private clearCodes(): void {
    this.otp = '';
    this.bc = '';
    this.codeNote = null;
    this.codeLoading = false;
  }

  /** The password step (from the email step, back from a code step, an expired intermediate step). */
  private toPassword(): void {
    this.view = 'login';
    this.pw = '';
    this.pwErr = null;
    this.expired = false;
    this.pwNote = null;
    this.hooks.focus?.('pw');
  }

  /** Back to the sign-in without a route change (back in the browser, "Back to sign-in" of the reset steps). */
  private toLogin(): void {
    this.req++;
    // A sign-in left running on another route no longer answers here (its session is signed out on arrival).
    this.loading = false;
    this.pkReset();
    this.clearCodes();
    this.fgLoading = false;
    this.fgErr = null;
    this.fgSrv = false;
    this.clearNp();
    this.npLoading = false;
    // With an address the password step, otherwise the address.
    if (isEmail(this.ident.trim())) {
      this.toPassword();
    } else {
      this.view = 'email';
      this.pw = '';
      this.hooks.focus?.('id');
    }
  }

  /** `/login/forgot` directly (`openFgDirect`): field empty. */
  private openFgDirect(): void {
    this.req++;
    this.handoff = false;
    this.view = 'forgot';
    this.ident = '';
    this.fgErr = null;
    this.fgSrv = false;
    this.fgLoading = false;
    this.idErr = null;
    this.pwErr = null;
    this.expired = false;
    this.pwNote = null;
    this.loading = false;
    this.pkReset();
    this.hooks.focus?.('fg');
  }

  private openNewPw(token: string): void {
    this.req++;
    this.handoff = false;
    this.loading = false;
    this.pkReset();
    this.token = token;
    this.npEmail = '';
    this.view = 'newpw';
    this.clearNp();
    this.npLoading = false;
    this.hooks.focus?.('np');
    void this.checkLink(token);
  }

  /**
   * The page behind the link checks it at once (`GET auth/password/reset/:token`, it stays valid): an expired, used
   * or unknown one opens "Link expired or invalid"; a valid one names the account for password managers. Without a
   * connection "No connection" shows, and `online` checks again. Anything else leaves the page as it is (saving checks
   * the link again).
   */
  private async checkLink(token: string): Promise<void> {
    const req = this.req;
    const here = () => req === this.req && this.view === 'newpw' && this.token === token;
    this.checkLost = false;
    try {
      const res = await api<{ email: string }>('GET', `auth/password/reset/${encodeURIComponent(token)}`);
      if (here()) this.npEmail = res.email;
    } catch (error) {
      if (!here()) return;
      if (isApiError(error, 422, 'invalid_token')) {
        this.req++;
        this.npLoading = false;
        this.view = 'linkbad';
        this.clearNp();
      } else if (error instanceof NetworkError && network.offline) {
        this.checkLost = true;
        this.hooks.offline?.();
      }
    }
  }

  /** The server answers again ("No connection" has closed): a check of the link that was lost runs again. */
  online(): void {
    if (this.checkLost && this.view === 'newpw') void this.checkLink(this.token);
  }

  /** Both passwords and what was said about them (they live in memory only). */
  private clearNp(): void {
    this.np = '';
    this.np2 = '';
    this.npErr = null;
    this.npBad = [];
    this.np2Err = false;
    this.npSrv = false;
  }

  /**
   * 422 `invalid` when saving: "too long", or `policy` with `rules` (the first
   * named rule's error, the named chips red). The passwords stay.
   */
  private npPolicy(detail: { code: string; rules?: unknown }): void {
    const ids = Array.isArray(detail.rules) ? detail.rules.filter((r): r is string => typeof r === 'string') : [];
    if (detail.code === 'too_long') {
      this.npErr = 'too_long';
      this.npBad = [];
    } else {
      this.npErr = 'policy';
      this.npBad = PW_RULES.filter((rule) => ids.includes(rule.id)).map((rule) => rule.id);
    }
    this.hooks.fail?.('np');
  }

  /** Countdown of "Resend" (`startCool`); after 429 with a notice (`rsLimit`). */
  private cool(seconds: number, limited: boolean): void {
    this.locks.start('resend', seconds);
    this.rsLimit = limited;
  }

  /** A lock has expired: notice gone, the field ready again. */
  private freed(kind: LockKind): void {
    if (kind === 'resend') this.rsLimit = false;
    else if (kind === 'pw' && this.view === 'login') this.hooks.unlocked?.('pw');
    else if (kind === 'pk') void this.startAutofill();
    else if (kind === 'code' && this.view === 'otp') this.hooks.unlocked?.('otp');
    else if (kind === 'code' && this.view === 'backup') this.hooks.unlocked?.('bc');
  }
}
