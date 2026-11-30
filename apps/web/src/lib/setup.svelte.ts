/**
 * Flow of the setup wizard against the setup API in six steps: setup token,
 * administrator, password, multi-factor authentication (authenticator app),
 * recovery codes and review, then `setup/complete`. The setup token goes
 * along in the header `X-Setup-Token`; every response can reject it (back to
 * the token step) or report that the setup is already complete (then the
 * page reloads the session and the layout redirects to the sign-in). A
 * request without an answer shows "No connection" (`offline`); everything
 * entered stays.
 *
 * Language and theme have no step of their own: the frame's buttons switch
 * them on every step (`prefs`), the page keeps them in this tab's session
 * and `setup/complete` stores them as the administrator's settings (with the
 * default accent).
 *
 * Session of this browser tab (`sessionStorage`, keys `roedy.hub.setup.*`):
 * language, theme, name, email and the authenticator app's name. The setup
 * token, the passwords, the authenticator app's key and the recovery codes
 * live in memory only: a reload starts again at the token step with the
 * stored values prefilled.
 *
 * There is no done screen: "Finish setup" keeps "Setting up …" until the
 * signed-in home page opens (`signedIn`). Apps and system emails are added
 * afterwards under Administration; the public address comes from
 * `ROEDY_PUBLIC_URL`.
 *
 * Design: the "Roedy Hub" design canvas, page "Setup". Taken over from Roedy
 * Mail (`apps/web/src/lib/setup.svelte.ts`).
 */
import { DEFAULT_ACCENT } from '@roedy/tokens';
import {
  type AccentChoice,
  api,
  ApiError,
  failText,
  fieldsOf,
  type IconName,
  isApiError,
  type ModeName,
  NetworkError,
  retryAfter,
} from '@roedy/ui';
import { Countdown } from '#lib/countdown.svelte.ts';
import { isEmail } from '#lib/email.ts';
import { formatOtp } from '#lib/login.svelte.ts';
import { appNameError, initials, limitAppName, limitName, nameError, nameProblems, normalizeName } from '#lib/name.ts';
import { meetsPolicy, tooLong } from '#lib/password.ts';
import { m } from '#lib/paraglide/messages.js';
import { isLocale } from '#lib/paraglide/runtime.js';
import { qrSymbol, type QrSymbol } from '#lib/qr.ts';
import type { LangChoice } from '#lib/state/prefs.svelte.ts';

/** Command in the terminal box of the token step. */
export const LOG_CMD = 'docker logs roedy-hub 2>&1 | grep Setup-Token';
/**
 * Log lines under the command: the container's real output, so English
 * whatever the language of the page.
 */
export const LOG_LINES = {
  shell: 'roedy-hub — bash',
  pending: '[setup] Not set up yet',
  prefix: '[setup] ',
  token: 'Setup-Token: ',
  sample: 'XXXX-XXXX-XXXX',
} as const;
/** Failed attempts until the token lock. */
export const TOKEN_TRIES = 5;
/** Length of the lock after too many wrong codes from the app when the answer names none (seconds). */
export const CODE_LOCK_S = 900;

/** Number of steps (step indicator "Step {n} of 6"). */
export const STEPS = 6;

/**
 * 1 setup token, 2 administrator, 3 password, 4 multi-factor authentication
 * (authenticator app), 5 recovery codes, 6 review.
 */
export type Step = 1 | 2 | 3 | 4 | 5 | 6;
/** First step the wizard shows: the setup token. */
export const FIRST_STEP: Step = 1;

export type Field = 'token' | 'name' | 'email' | 'pw' | 'pw2' | 'app';
/**
 * Where focus goes when a step opens: a field, the code field of the
 * authenticator app (`otp`), its "Try again" (`retry`), the checkbox of the
 * recovery codes (`saved`, when it is not ticked) or the step heading.
 */
export type Focus = Field | 'otp' | 'retry' | 'saved' | 'heading';

// ---- Session of this browser tab ----

/** Keys in `sessionStorage` (with the prefix `roedy.hub.setup.`); token and passwords are never stored. */
export type SessionKey = 'lang' | 'dark' | 'name' | 'email' | 'app';
export const SESSION_PREFIX = 'roedy.hub.setup.';

function store(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Values whose write failed (storage full or blocked): kept for the life of
 * the page, so the wizard and `setup/complete` still see what was chosen.
 */
let unsaved: Partial<Record<SessionKey, string | null>> = {};

export function readSession(key: SessionKey): string | null {
  if (key in unsaved) return unsaved[key] ?? null;
  try {
    return store()?.getItem(SESSION_PREFIX + key) ?? null;
  } catch {
    return null;
  }
}

/** Stores a value; `null` removes it. */
export function writeSession(key: SessionKey, value: string | null): void {
  try {
    const s = store();
    if (s) {
      if (value === null) s.removeItem(SESSION_PREFIX + key);
      else s.setItem(SESSION_PREFIX + key, value);
      delete unsaved[key];
      return;
    }
  } catch {
    // Storage full or blocked: below.
  }
  // The value stays in memory only (lost on a reload).
  unsaved[key] = value;
}

/** Removes all `roedy.hub.setup.*` keys (after `setup/complete`). */
export function clearSession(): void {
  unsaved = {};
  try {
    const s = store();
    if (!s) return;
    for (let i = s.length - 1; i >= 0; i--) {
      const key = s.key(i);
      if (key?.startsWith(SESSION_PREFIX)) s.removeItem(key);
    }
  } catch {
    // Nothing to remove.
  }
}

/** Language, theme and accent; stored as the administrator's settings by `setup/complete`. */
export interface SetupChoices {
  lang: LangChoice;
  mode: ModeName;
  accent: AccentChoice;
}

/** Theme in the session: `sys`, `1` (dark) or `0` (light). */
const MODE_KEYS: Record<ModeName, string> = { system: 'sys', dark: '1', light: '0' };

/**
 * Stored choices; a tab without setup data: language and theme System. The
 * accent has no choice in the setup: the default (Apricot).
 */
export function choicesOf(): SetupChoices {
  const lang = readSession('lang');
  const dark = readSession('dark');
  return {
    lang: lang !== null && isLocale(lang) ? lang : 'system',
    mode: dark === '1' ? 'dark' : dark === '0' ? 'light' : 'system',
    accent: DEFAULT_ACCENT,
  };
}

/** Stores the language or the theme (the buttons of the frame). */
export function storeChoice(patch: Partial<Pick<SetupChoices, 'lang' | 'mode'>>): void {
  if (patch.lang !== undefined) writeSession('lang', patch.lang);
  if (patch.mode !== undefined) writeSession('dark', MODE_KEYS[patch.mode]);
}

/**
 * Error of a field: its message (a message function, resolved when shown, so it follows a language switch), or
 * `true` for a field without a text of its own (the name's messages come from `nameMessages`).
 */
export type FieldError = (() => string) | true;

/** The text of a field error in the current language; empty without one or for `true`. */
export function errorText(error: FieldError | undefined): string {
  return typeof error === 'function' ? error() : '';
}
/** Errors per field. */
export type Errors = { [K in Field]?: FieldError | undefined };

/** A row of the summary on step 6: the step it changes, its tile (initials or icon), label and value. */
export interface ReviewRow {
  /** Key of the row (tests, `{#each}`). */
  key: 'token' | 'admin' | 'email' | 'pw' | 'app' | 'codes';
  step: Exclude<Step, 6>;
  icon: IconName;
  /** Initials in place of the icon (administrator). */
  ini: string;
  label: string;
  value: string;
  /** Monospace like its field (the setup token). */
  mono: boolean;
  /** The value is a placeholder (the password): wider letter spacing. */
  masked: boolean;
}

/** Placeholder of the password in the summary: it is never shown. */
export const MASKED_PW = '••••••••••';

export interface SetupHooks {
  /** Input rejected: shake the card, focus the field (step 4: the app name or the code field; step 5: the checkbox). */
  fail?: (field?: Field | 'otp' | 'saved') => void;
  /** Incomplete step: focus the field, no message. */
  focus?: (field: Field) => void;
  /** Step changed: focus the field or heading (`null`: the focus follows from `fail`). */
  entered?: (step: Step, focus: Focus | null) => void;
  /**
   * The same step changed its state (step 4: the key arrived or failed, the lock ended): focus as on entering it, but
   * only while no control has the focus (not after a Tab to Back meanwhile).
   */
  refocus?: (focus: Focus) => void;
  /** Error without a text of its own: error toast (`ui.toasts.error`). */
  error?: (text: string) => void;
  /** A request got no answer: "No connection". */
  offline?: () => void;
  /** Reload the session: on `setup_done` the layout then shows the sign-in. */
  reload?: () => Promise<void>;
  /** After completion: load the signed-in session and open the home page ("Setting up …" stays until then). */
  signedIn?: () => Promise<void>;
}

/** Token input: upper case, pasted `XXXX-XXXX-XXXX` recognised, in groups of four. */
export function formatToken(input: string): string {
  const upper = input.toUpperCase();
  const match = /[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/.exec(upper);
  const raw = (match ? match[0] : upper).replace(/[^A-Z0-9]/g, '').slice(0, 12);
  return (raw.match(/.{1,4}/g) ?? []).join('-');
}

/** Focus when a step opens: its first field, otherwise its heading (step 4 decides on entering it). */
const FIRST: Partial<Record<Step, Focus>> = { 1: 'token', 2: 'name', 3: 'pw', 4: 'otp' };

/** Key of the authenticator app from `setup/totp`, for the email it was requested for. */
export interface TotpKey {
  email: string;
  /** Base32, for manual entry. */
  secret: string;
  /** `otpauth://` URI for the QR code. */
  uri: string;
}

/** The key on step 4: there, being created (a message in the box), or not created (a server error, "Try again"). */
export type KeyStatus = 'ready' | 'loading' | 'failed';

/** Errors of the code field: fewer than six digits, a wrong or used code, or the check failed on the server. */
export type OtpError = 'short' | 'invalid' | 'server';

export function focusOf(step: Step): Focus {
  return FIRST[step] ?? 'heading';
}

/** Messages of the administrator's name, one per problem (digits, other characters, too long). */
export function nameMessages(value: string): string[] {
  return nameProblems(value).map((p) =>
    p === 'digits' ? m.setup_name_digits() : p === 'chars' ? m.setup_name_chars() : m.error_name_long(),
  );
}

/** Message of the app name's check while typing (invalid characters), none otherwise. */
function appNameMessage(value: string): (() => string) | undefined {
  const bad = appNameError(value);
  return bad === 'invalid' ? m.setup_app_invalid : bad === 'too_long' ? m.setup_app_long : undefined;
}

/** Message of a field error of the app name from the server (`setup/totp/verify`). */
function appFieldMessage(code: string): () => string {
  return code === 'required' ? m.setup_app_empty : code === 'too_long' ? m.setup_app_long : m.setup_app_invalid;
}

export class SetupFlow {
  step = $state<Step>(FIRST_STEP);
  loading = $state(false);
  err = $state<Errors>({});

  // Step 1 (the token lives in memory only)
  token = $state('');
  /** Invalid token, locked after too many attempts, or the check failed on the server. */
  tokErr = $state<'invalid' | 'locked' | 'server' | null>(null);
  /** Attempts until the lock from `remaining`. */
  remaining = $state<number | null>(null);
  /** The server accepted the token: coming back to step 1 needs no new check until it is edited. */
  tokOk = $state(false);

  /** Step 6: `setup/complete` failed on the server; shown in place of the note until the next "Finish setup". */
  finishErr = $state(false);

  // Step 4 (key, code and recovery codes live in memory only)
  /** The last key from `setup/totp`; it belongs to `key.email`. */
  key = $state<TotpKey | null>(null);
  /**
   * `setup/totp`: running (`loading`, for `keyEmail`), failed with an answer (`failed`) or without one (`offline`:
   * asks again once the server answers); `idle` otherwise.
   */
  keyState = $state<'idle' | 'loading' | 'failed' | 'offline'>('idle');
  /** Email of the running or last `setup/totp`. */
  private keyEmail = '';
  /** Code from the app, digits only. */
  otp = $state('');
  otpErr = $state<OtpError | null>(null);
  /** Attempts until the code lock, from the last wrong code (`remaining`). */
  otpRemaining = $state<number | null>(null);
  /** The ten recovery codes of the confirmed key (step 5). */
  codes = $state<string[]>([]);

  // Step 5 (memory only, like the codes)
  /** "I’ve saved the codes in a safe place" is ticked; it belongs to `codes` and goes with them. */
  saved = $state(false);
  /** Continue with the box unticked: the error under it until it is ticked. */
  savedErr = $state(false);

  // Steps 2–4
  name = $state('');
  email = $state('');
  pw = $state('');
  pw2 = $state('');
  /** Name of the authenticator app (step 4). */
  app = $state('');

  /** Locks of the setup token and of the codes from the app, with countdown (the clock only runs while one applies). */
  readonly locks = new Countdown<'token' | 'code'>((kind) => this.freed(kind));
  /** Requests of `setup/totp`: only the answer of the last one counts. */
  private keyReq = 0;
  /** The running `setup/totp`, settled either way: the next request waits for it. */
  private keyChain: Promise<unknown> = Promise.resolve();

  readonly hooks: SetupHooks;

  constructor(hooks: SetupHooks = {}) {
    this.hooks = hooks;
    // Reload: the token step with the stored values.
    this.name = readSession('name') ?? '';
    this.email = readSession('email') ?? '';
    this.app = readSession('app') ?? '';
  }

  /** Opening the wizard: focus as on entering the step. */
  enter(): void {
    this.hooks.entered?.(this.step, focusOf(this.step));
  }

  // ---- Derivations ----

  locked = $derived(this.locks.active('token'));
  tokLeft = $derived(this.locks.left('token'));
  /** All twelve characters entered (Continue is greyed out until then). */
  tokFull = $derived(this.token.replace(/-/g, '').length === 12);

  /** The key for the current email, if there is one. */
  keyNow = $derived(this.key && this.key.email === this.email.trim() ? this.key : null);
  keyStatus = $derived<KeyStatus>(this.keyNow ? 'ready' : this.keyState === 'failed' ? 'failed' : 'loading');
  qr = $derived<QrSymbol | null>(this.keyNow ? qrSymbol(this.keyNow.uri) : null);
  /** The key in groups of four. */
  secretLabel = $derived((this.keyNow?.secret.match(/.{1,4}/g) ?? []).join(' '));
  codeLocked = $derived(this.locks.active('code'));
  codeLeft = $derived(this.locks.left('code'));
  /** Code field disabled and Confirm greyed out: locked after too many wrong codes, or no key yet. */
  otpOff = $derived(this.codeLocked || this.keyStatus !== 'ready');

  /**
   * Summary of step 6, one row per entry in the order of the steps: setup token, administrator (initials, name),
   * email, password (never shown), authenticator app (its name), recovery codes. "Change" leads to the entry's step.
   */
  get review(): ReviewRow[] {
    const name = normalizeName(this.name);
    const row = (r: Omit<ReviewRow, 'ini' | 'mono' | 'masked'> & Partial<ReviewRow>): ReviewRow => ({
      ini: '',
      mono: false,
      masked: false,
      ...r,
    });
    return [
      row({ key: 'token', step: 1, icon: 'ti-key', label: m.setup_review_token(), value: this.token, mono: true }),
      row({
        key: 'admin',
        step: 2,
        icon: 'ti-user-shield',
        ini: initials(name),
        label: m.setup_review_admin(),
        value: name,
      }),
      row({ key: 'email', step: 2, icon: 'ti-mail', label: m.setup_review_email(), value: this.email.trim() }),
      row({ key: 'pw', step: 3, icon: 'ti-lock', label: m.setup_review_pw(), value: MASKED_PW, masked: true }),
      row({
        key: 'app',
        step: 4,
        icon: 'ti-device-mobile',
        label: m.setup_review_app(),
        value: normalizeName(this.app),
      }),
      row({
        key: 'codes',
        step: 5,
        icon: 'ti-lifebuoy',
        label: m.setup_review_codes(),
        value: m.setup_review_codes_value(),
      }),
    ];
  }

  /** Step 2 complete: a name with allowed characters only and a valid email address (Continue is greyed out until then). */
  adminReady = $derived(!!normalizeName(this.name) && !nameError(this.name) && isEmail(this.email.trim()));

  /** The password meets the rules and fits (1024 bytes). */
  pwOk = $derived(meetsPolicy(this.pw) && !tooLong(this.pw));
  /** Step 3 complete: the password is fine and the confirmation equals it (Continue is greyed out until then). */
  pwReady = $derived(this.pwOk && !!this.pw2 && this.pw2 === this.pw);

  // ---- Inputs ----

  /**
   * Changes a field and discards its error. The name is checked while
   * typing: at most 100 characters (pasting is cut off too), invalid
   * characters show their messages at once. So is the app's name (at most 64
   * characters) and the password's length (over 1024 bytes); a new password
   * discards the mismatch of the confirmation. The app's name is read-only
   * while the code is checked.
   */
  edit(field: Exclude<Field, 'token'>, value: string): void {
    if (field === 'app' && this.loading) return;
    if (field === 'name') value = limitName(value);
    if (field === 'app') value = limitAppName(value);
    this[field] = value;
    if (field === 'name' || field === 'email' || field === 'app') writeSession(field, value);
    const err = { ...this.err, [field]: undefined };
    if (field === 'pw') err.pw2 = undefined;
    if (field === 'name' && nameError(value) === 'invalid') err.name = true;
    if (field === 'app') err.app = appNameMessage(value);
    if (field === 'pw' && tooLong(value)) err.pw = m.setup_pw_too_long;
    this.err = err;
  }

  /**
   * Token input; not while it is being checked (completion sends the token
   * the server accepted). Editing an accepted token makes it unaccepted.
   */
  editToken(value: string): void {
    if (this.loading) return;
    const token = formatToken(value);
    if (token !== this.token) this.tokOk = false;
    this.token = token;
    if (this.tokErr !== 'locked') this.tokErr = null;
  }

  /** The step has "Back" (locked while a request is running). */
  canBack = $derived(this.step > FIRST_STEP);

  /** "Back" keeps everything entered; not while a request is running. */
  back(): void {
    if (this.canBack && !this.loading) this.go((this.step - 1) as Step);
  }

  /**
   * "Change" in the summary: to that step, from where the user walks forward
   * through the following steps again; the accepted token, the passwords and
   * the key stay. Not while completion is running.
   */
  revisit(step: Step): void {
    if (!this.loading) this.go(step);
  }

  go(step: Step, focus: Focus | null = focusOf(step)): void {
    this.step = step;
    this.loading = false;
    this.err = {};
    this.savedErr = false;
    if (step === 4) {
      const ready = this.enterMfa();
      // The app's name first while it is empty; the code field only once the key is there.
      if (focus === 'otp' && !normalizeName(this.app)) focus = 'app';
      else if (focus === 'otp' && (!ready || this.otpOff)) focus = 'heading';
      // An invalid name kept from before (Back, reload) shows its message again.
      const message = appNameMessage(this.app);
      if (message) this.err = { app: message };
    }
    this.hooks.entered?.(step, focus);
  }

  // ---- Steps ----

  /**
   * "Continue" on step 1: checks the token (incomplete: nothing happens, the
   * button is greyed out); an accepted token goes on without a new check.
   * Any answer other than accepted, `invalid_token`, the lock or
   * `setup_done` shows the server error in place; no attempt is used up.
   */
  async submitToken(): Promise<void> {
    if (this.loading || this.locked || !this.tokFull) return;
    if (this.tokOk) {
      this.go(2);
      return;
    }
    this.loading = true;
    this.tokErr = null;
    try {
      await api('POST', 'setup/token', { token: this.token });
      if (this.gone) return;
      this.remaining = null;
      this.tokOk = true;
      this.go(2);
    } catch (error) {
      if (this.gone) return;
      this.loading = false;
      await this.rejected(error, () => {
        this.tokErr = 'server';
        this.hooks.fail?.();
      });
    }
  }

  /**
   * "Continue" on step 2 (Enter too while it is greyed out): moves the focus
   * to the first empty field, shows the name's messages (with the shake) or
   * moves the focus to an invalid address; no message for the address.
   */
  submitAdmin(): void {
    const name = normalizeName(this.name);
    const email = this.email.trim();
    if (!name || !email) {
      this.hooks.focus?.(name ? 'email' : 'name');
      return;
    }
    if (nameError(this.name)) {
      this.failWith({ name: true }, ['name']);
      return;
    }
    if (!isEmail(email)) {
      this.hooks.focus?.('email');
      return;
    }
    writeSession('name', this.name.trim());
    writeSession('email', email);
    this.go(3);
  }

  /**
   * "Continue" on step 3 (Enter too while it is greyed out): a filled
   * confirmation that differs shows its message (with the shake); otherwise
   * the focus moves to the field that is missing something, no message.
   */
  submitPw(): void {
    if (this.pwReady) {
      this.go(4);
      return;
    }
    if (this.pwOk && this.pw2) {
      this.failWith({ pw2: m.setup_pw2_mismatch }, ['pw2']);
      return;
    }
    this.hooks.focus?.(this.pwOk ? 'pw2' : 'pw');
  }

  // ---- Step 4: authenticator app ----

  /**
   * Entering step 4: an empty code field and the key for the current email. A key for another email (changed on step
   * 2 meanwhile) is dropped with its recovery codes and the ticked box of step 5; a new one is requested unless it is
   * already on its way. `true` if the key is there.
   */
  private enterMfa(): boolean {
    this.otp = '';
    this.otpErr = null;
    if (this.keyNow) return true;
    const email = this.email.trim();
    if (this.key) this.dropKey();
    if (this.keyState !== 'loading' || this.keyEmail !== email) void this.requestKey();
    return false;
  }

  /**
   * `setup/totp` for the current email. The key arrives: focus as on entering the step. A server error: "Key not
   * created" with "Try again"; no answer: "No connection", then the step asks again by itself (`online`). Answers
   * after leaving the step are kept (a key) or dropped (an error: entering again asks again).
   *
   * One request at a time: each one replaces the key the server keeps, and two at once could be stored in either
   * order. A request waits for the one before it and is not sent at all once a newer one is waiting; only the answer
   * of the last request counts.
   */
  private async requestKey(): Promise<void> {
    const email = this.email.trim();
    const req = ++this.keyReq;
    this.keyState = 'loading';
    this.keyEmail = email;
    const sent = this.keyChain.then(() =>
      req === this.keyReq
        ? api<{ secret: string; uri: string }>('POST', 'setup/totp', { email }, this.withToken())
        : null,
    );
    this.keyChain = sent.catch(() => undefined);
    try {
      const res = await sent;
      if (req !== this.keyReq || !res) return;
      this.key = { email, secret: res.secret, uri: res.uri };
      this.keyState = 'idle';
      if (this.step === 4) this.hooks.refocus?.(!normalizeName(this.app) ? 'app' : this.otpOff ? 'heading' : 'otp');
    } catch (error) {
      if (req !== this.keyReq) return;
      this.keyState = error instanceof NetworkError ? 'offline' : 'failed';
      if (this.step !== 4) return;
      await this.rejected(error, () => this.hooks.refocus?.('retry'));
    }
  }

  /** "Try again" after the key was not created. */
  retryKey(): void {
    if (this.step === 4 && this.keyStatus === 'failed') void this.requestKey();
  }

  /** The server answers again ("No connection" closed): step 4 asks again for a key that got no answer. */
  online(): void {
    if (this.step === 4 && this.keyState === 'offline' && !this.keyNow) void this.requestKey();
  }

  /**
   * Code input: digits only, at most six (pasted "123 456" works); not while it is being checked. Any edit clears
   * the wrong-code, short-code and server errors; the sixth digit confirms by itself.
   */
  editOtp(value: string): void {
    if (this.loading || this.otpOff) return;
    const otp = formatOtp(value);
    if (otp === this.otp) return;
    this.otp = otp;
    this.otpErr = null;
    if (otp.length === 6) void this.submitOtp();
  }

  /**
   * "Confirm" (or the sixth digit). The app's name comes first: without one "Please enter a name.", with invalid
   * characters their message (shake, focus in the name field; the code stays, nothing is sent). Under six digits
   * "Please enter all 6 digits." with the shake. Otherwise `setup/totp/verify` with the name: `200` keeps the
   * recovery codes and goes on; a wrong or used code clears the field and shows "Invalid code" with the attempts
   * left; `429` locks the field for `retry_after`; a rejected name shows under its field (no attempt is used up); no
   * key on the server any more asks for a new one; any other answer keeps the code and shows the server error (not
   * counted towards the lock).
   */
  async submitOtp(): Promise<void> {
    if (this.step !== 4 || this.loading || this.otpOff) return;
    const name = normalizeName(this.app);
    const nameMessage = name ? appNameMessage(this.app) : m.setup_app_empty;
    if (nameMessage) {
      this.err = { ...this.err, app: nameMessage };
      this.hooks.fail?.('app');
      return;
    }
    if (this.otp.length < 6) {
      this.otpErr = 'short';
      this.hooks.fail?.('otp');
      return;
    }
    this.loading = true;
    this.otpErr = null;
    const key = this.keyReq;
    try {
      const res = await api<{ recovery_codes: string[] }>(
        'POST',
        'setup/totp/verify',
        { code: this.otp, name },
        this.withToken(),
      );
      // Left the step meanwhile (its own request reset `loading`), or the code belonged to an older key.
      if (this.step !== 4) return;
      this.loading = false;
      if (key !== this.keyReq) return;
      this.otpRemaining = null;
      // The same key brings the same codes again (the box stays as it was); other codes are a box to tick anew.
      if (res.recovery_codes.join('\n') !== this.codes.join('\n')) this.saved = false;
      this.codes = res.recovery_codes;
      writeSession('app', this.app);
      this.go(5);
    } catch (error) {
      if (this.step !== 4) return;
      this.loading = false;
      if (key !== this.keyReq) return;
      const field = error instanceof ApiError ? fieldsOf(error).name : undefined;
      if (field) {
        this.err = { ...this.err, app: appFieldMessage(field.code) };
        this.hooks.fail?.('app');
      } else if (isApiError(error, 422, 'invalid_code') || isApiError(error, 422, 'code_used')) {
        const remaining = error.body.remaining;
        this.otpRemaining = typeof remaining === 'number' ? remaining : null;
        this.otp = '';
        this.otpErr = 'invalid';
        this.hooks.fail?.('otp');
      } else if (isApiError(error, 429)) {
        // The code lock. The token lockout answers with the same body; if that was the cause, the next check after
        // the countdown passes the token check again, and an `invalid_token` then goes through `rejected` as on
        // every step.
        this.otp = '';
        this.otpRemaining = null;
        this.locks.start('code', retryAfter(error, CODE_LOCK_S));
        this.hooks.fail?.();
      } else if (isApiError(error, 422, 'totp_required')) {
        // The server has no key any more: a new one to scan.
        this.dropKey();
        this.otp = '';
        void this.requestKey();
      } else {
        await this.rejected(error, () => {
          this.otpErr = 'server';
          this.hooks.fail?.('otp');
        });
      }
    }
  }

  // ---- Step 5: recovery codes ----

  /** The checkbox "I’ve saved the codes in a safe place"; either way it clears the error. */
  toggleSaved(): void {
    if (this.step !== 5) return;
    this.saved = !this.saved;
    this.savedErr = false;
  }

  /**
   * "Continue" on step 5 (Enter too; never greyed out): sends nothing, the codes came with the confirmed code on step
   * 4 and become valid with "Finish setup". Unticked → the error under the checkbox, the shake and the focus on it;
   * ticked → the review.
   */
  submitCodes(): void {
    if (this.step !== 5) return;
    if (!this.saved) {
      this.savedErr = true;
      this.hooks.fail?.('saved');
      return;
    }
    this.go(6);
  }

  /**
   * "Finish setup": `setup/complete` with the administrator, the language and
   * the theme. `201` → "Setting up …" stays, the session keys go and the
   * signed-in home page opens (`signedIn`); no answer → "No connection";
   * `setup_done` → reload (sign-in); a wrong or locked token → the token
   * step; no confirmed key for the email (`totp_required`) → step 4 with a
   * new key; any other answer → the server error in place of the note (with
   * the shake), until the next "Finish setup".
   *
   * Never without step 5: without recovery codes nothing is sent and step 4
   * opens, without the ticked box step 5 with its error.
   */
  async finish(): Promise<void> {
    if (this.loading) return;
    if (!this.codes.length) {
      this.go(4);
      return;
    }
    if (!this.saved) {
      this.go(5, null);
      this.submitCodes();
      return;
    }
    this.loading = true;
    this.finishErr = false;
    const body = {
      // The same value the check of step 2 saw (a tab from a copied cell becomes a space).
      name: normalizeName(this.name),
      email: this.email.trim(),
      password: this.pw,
      settings: choicesOf(),
    };
    try {
      await api('POST', 'setup/complete', body, this.withToken());
      // The administrator exists and is signed in; the page that would show it has gone (its layout takes over).
      if (this.gone) return;
      // Token, password, key and recovery codes are no longer needed; the session keys neither (the look stays applied).
      this.pw = this.pw2 = this.token = this.otp = '';
      this.tokOk = false;
      this.dropKey();
      clearSession();
      // "Setting up …" stays until the home page shows.
      void this.hooks.signedIn?.();
    } catch (error) {
      if (this.gone) return;
      this.loading = false;
      if (isApiError(error, 422, 'totp_required')) {
        // The key the code confirmed is gone (another tab asked for a new one): back to step 4 with a new key.
        this.dropKey();
        this.go(4);
        return;
      }
      await this.rejected(error, () => {
        this.finishErr = true;
        this.hooks.fail?.();
      });
    }
  }

  /** The page has left (`dispose`): answers that arrive later change nothing. */
  private gone = false;

  /** Stops clocks and drops the answers of running requests (when leaving the page). */
  dispose(): void {
    this.gone = true;
    this.keyReq++;
    this.locks.stop();
  }

  // ---- internal ----

  /** Drops the key with its recovery codes and the ticked box (a new key brings new codes to save). */
  private dropKey(): void {
    this.key = null;
    this.codes = [];
    this.saved = false;
    this.savedErr = false;
  }

  private withToken() {
    return { headers: { 'X-Setup-Token': this.token } };
  }

  /** Sets errors and reports the first field in order; `true` if there were errors. */
  private failWith(err: Errors, order: Field[]): boolean {
    if (!Object.values(err).some(Boolean)) return false;
    this.err = err;
    this.hooks.fail?.(order.find((f) => err[f]));
    return true;
  }

  /** A lock has expired: release the field (focus as on entering its step). */
  private freed(kind: 'token' | 'code'): void {
    if (kind === 'code') {
      if (this.step === 4 && !this.otpOff) this.hooks.refocus?.('otp');
      return;
    }
    this.tokErr = null;
    if (this.step === 1) this.hooks.entered?.(1, 'token');
  }

  /**
   * Responses every step can get: token wrong or locked (back to the token
   * step), setup already complete (reload, the layout redirects to the
   * sign-in), no answer ("No connection"); everything else `other`, by
   * default as a toast.
   */
  private async rejected(error: unknown, other?: () => void): Promise<void> {
    if (error instanceof NetworkError && this.hooks.offline) {
      this.hooks.offline();
      return;
    }
    if (error instanceof ApiError) {
      if (error.code === 'setup_done') {
        await this.hooks.reload?.();
        return;
      }
      if (error.code === 'invalid_token') {
        const remaining = error.body.remaining;
        this.remaining = typeof remaining === 'number' ? remaining : null;
        this.tokOk = false;
        if (this.step !== 1) this.go(1, null);
        this.tokErr = 'invalid';
        this.hooks.fail?.('token');
        return;
      }
      if (error.status === 429) {
        if (this.step !== 1) this.go(1, null);
        this.token = '';
        this.tokOk = false;
        this.tokErr = 'locked';
        this.remaining = null;
        this.locks.start('token', retryAfter(error));
        this.hooks.fail?.();
        return;
      }
    }
    if (other) other();
    else this.hooks.error?.(failText(error));
  }
}
