/**
 * What the setup and the invitation share: six steps on the same frame, the
 * last four alike (password, multi-factor authentication with the
 * authenticator app's name, recovery codes, review). `WizardFlow` holds their
 * state and logic; `SetupFlow` (`#lib/setup.svelte.ts`) and `InviteFlow`
 * (`#lib/invite.svelte.ts`) add their first two steps, their requests and
 * their answers. The step components of `#lib/components/setup/` show either
 * flow; the texts that differ come from the flow's `copy`. The sign-in's
 * required setup (`#lib/mfa-setup.svelte.ts`) uses steps 4 and 5 alone, in
 * its own count of three (`total`, `shown`). Only the invitation may leave
 * steps 4 and 5 out ("Set up later", `canSkipMfa`); in the setup and the
 * sign-in's required setup the authenticator app is mandatory.
 *
 * Session of this browser tab (`TabSession`): what was typed that may stay
 * (names, address); passwords, keys and recovery codes live in memory only.
 *
 * Design: the "Roedy Hub" design canvas, pages "Setup" and "Invitation".
 */
import {
  ApiError,
  fieldsOf,
  type IconName,
  isApiError,
  network,
  NetworkError,
  retryAfter,
  type SetupHead,
} from '@roedy/ui';
import { Countdown } from '#lib/countdown.svelte.ts';
import { formatOtp } from '#lib/login.svelte.ts';
import { appNameError, limitAppName, limitName, nameError, nameProblems, normalizeName } from '#lib/name.ts';
import { meetsPolicy, tooLong } from '#lib/password.ts';
import { m } from '#lib/paraglide/messages.js';
import { qrSymbol, type QrSymbol } from '#lib/qr.ts';

/** Number of steps (step indicator "Step {n} of 6"). */
export const STEPS = 6;

/**
 * 1 and 2 the flow's own (setup token and administrator; invitation and
 * account), 3 password, 4 multi-factor authentication (authenticator app),
 * 5 recovery codes, 6 review.
 */
export type Step = 1 | 2 | 3 | 4 | 5 | 6;

/** Length of the lock after too many wrong codes from the app when the answer names none (seconds). */
export const CODE_LOCK_S = 900;

export type Field = 'token' | 'name' | 'email' | 'pw' | 'pw2' | 'app';
/**
 * Where focus goes when a step opens: a field, the code field of the
 * authenticator app (`otp`), its "Try again" (`retry`), the checkbox of the
 * recovery codes (`saved`, when it is not ticked) or the step heading.
 */
export type Focus = Field | 'otp' | 'retry' | 'saved' | 'heading';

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
  key: 'token' | 'inviter' | 'admin' | 'name' | 'email' | 'pw' | 'app' | 'codes';
  /** The step "Change" opens; `null`: the entry can't be changed here (no "Change"). */
  step: Exclude<Step, 6> | null;
  icon: IconName;
  /** Initials in place of the icon. */
  ini: string;
  label: string;
  value: string;
  /** A second, quieter line ("Roedy Hub" under who invited; where to add an app left for later). */
  sub?: string | undefined;
  /**
   * The second line always shows whole: at every height level, not only at the roomier ones, and on more lines where
   * it does not fit one (where to add an app left for later).
   */
  subAlways?: boolean;
  /** Monospace like its field (the setup token). */
  mono: boolean;
  /** The value is a placeholder (the password): wider letter spacing. */
  masked: boolean;
}

/** A summary row with the defaults (no initials, plain font). */
export function reviewRow(r: Omit<ReviewRow, 'ini' | 'mono' | 'masked'> & Partial<ReviewRow>): ReviewRow {
  return { ini: '', mono: false, masked: false, ...r };
}

/** Placeholder of the password in the summary: it is never shown. */
export const MASKED_PW = '••••••••••';

/** Texts of the shared steps that differ between the setup and the invitation. */
export interface WizardCopy {
  /** The step bars' name ("Step 3 of 6"). */
  step: (n: number) => string;
  /** Name of the step overview and its six entries. */
  stepsLabel: () => string;
  steps: () => string[];
  /** Heading and intro of every step in every language (the space kept above the overview). */
  heads: () => SetupHead[];
  /** Document title of a step ("Password · Setup"). */
  docTitle: (step: string) => string;
  pwIntro: () => string;
  pwIntroShort: () => string;
  mfaIntro: () => string;
  mfaIntroShort: () => string;
  /** The key could not be created: what to do. */
  keyError: () => string;
  reviewIntro: () => string;
  reviewIntroShort: () => string;
  finish: () => string;
  finishing: () => string;
}

export interface WizardHooks {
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
}

// ---- Session of this browser tab ----

function store(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Values of one flow in this tab's `sessionStorage` under `prefix`. A write that fails (storage full or blocked)
 * keeps the value for the life of the page, so the flow still sees what was typed.
 */
export class TabSession<K extends string> {
  private unsaved: Partial<Record<K, string | null>> = {};
  readonly prefix: string;

  constructor(prefix: string) {
    this.prefix = prefix;
  }

  read(key: K): string | null {
    if (key in this.unsaved) return this.unsaved[key] ?? null;
    try {
      return store()?.getItem(this.prefix + key) ?? null;
    } catch {
      return null;
    }
  }

  /** Stores a value; `null` removes it. */
  write(key: K, value: string | null): void {
    try {
      const s = store();
      if (s) {
        if (value === null) s.removeItem(this.prefix + key);
        else s.setItem(this.prefix + key, value);
        delete this.unsaved[key];
        return;
      }
    } catch {
      // Storage full or blocked: below.
    }
    // The value stays in memory only (lost on a reload).
    this.unsaved[key] = value;
  }

  /** Removes all keys of the prefix. */
  clear(): void {
    this.unsaved = {};
    try {
      const s = store();
      if (!s) return;
      for (let i = s.length - 1; i >= 0; i--) {
        const key = s.key(i);
        if (key?.startsWith(this.prefix)) s.removeItem(key);
      }
    } catch {
      // Nothing to remove.
    }
  }
}

/** Key of the authenticator app, for what it was requested for (the setup: the email; the invitation: its link). */
export interface TotpKey {
  owner: string;
  /** The key's id on the server, where its check needs it (the sign-in's required setup). */
  id?: string | undefined;
  /** Base32, for manual entry. */
  secret: string;
  /** `otpauth://` URI for the QR code. */
  uri: string;
}

/**
 * The key on step 4: there, being created (a message in the box), not created (a server error, "Try again"), or
 * locked after too many requests (the invitation; "Try again" once the lock has run out).
 */
export type KeyStatus = 'ready' | 'loading' | 'failed' | 'locked';

/** Errors of the code field: fewer than six digits, a wrong or used code, or the check failed on the server. */
export type OtpError = 'short' | 'invalid' | 'server';

/** Messages of a name, one per problem (digits, other characters, too long). */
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

/** Message of a field error of the app name from the server (`…/totp/verify`). */
function appFieldMessage(code: string): () => string {
  return code === 'required' ? m.setup_app_empty : code === 'too_long' ? m.setup_app_long : m.setup_app_invalid;
}

/**
 * Locks with countdown: every wizard has `code` (the codes from the app) and `key` (the key's requests); a flow adds
 * its own (the setup's `token`, the invitation's `request`).
 */
export type WizardLock = 'code' | 'key' | (string & {});

export abstract class WizardFlow {
  abstract readonly copy: WizardCopy;

  step = $state<Step>(1);
  loading = $state(false);
  err = $state<Errors>({});

  /** Step 6: the last step failed on the server; shown under the summary until the next try. */
  finishErr = $state(false);
  /** The sentence of `finishErr` ("Something went wrong.", the invitation's maintenance). */
  finishMsg = $state<() => string>(m.setup_server_error);

  // Step 4 (key, code and recovery codes live in memory only)
  /** The last key; it belongs to `key.owner`. */
  key = $state<TotpKey | null>(null);
  /**
   * The key's request: running (`loading`, for `keyOwner`), failed (`failed`) or lost with the connection (`offline`:
   * asks again once the server answers); `idle` otherwise.
   */
  keyState = $state<'idle' | 'loading' | 'failed' | 'offline'>('idle');
  /** For what the running or last key request was made. */
  private keyOwner = '';
  /** Code from the app, digits only. */
  otp = $state('');
  otpErr = $state<OtpError | null>(null);
  /** Attempts until the code lock, from the last wrong code (`remaining`). */
  otpRemaining = $state<number | null>(null);
  /** The ten recovery codes of the confirmed key (step 5). */
  codes = $state<string[]>([]);
  /** Name of the confirmed key, if the server gives one (the invitation's `accept` names the key whose codes were saved). */
  confirmedKey: string | null = null;
  /**
   * "Set up later" was chosen on step 4 (`skipMfa`); confirming a code there takes it back. It counts only while the
   * flow offers it (`mfaSkipped`).
   */
  mfaLater = $state(false);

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

  /** Locks with countdown (the clock only runs while one applies). */
  readonly locks = new Countdown<WizardLock>((kind) => this.freed(kind));
  /** Requests of the key: only the answer of the last one counts. */
  protected keyReq = 0;
  /** The running key request, settled either way: the next request waits for it. */
  private keyChain: Promise<unknown> = Promise.resolve();
  /** The page has left (`dispose`): answers that arrive later change nothing. */
  protected gone = false;

  readonly hooks: WizardHooks;
  protected readonly session: TabSession<string>;

  constructor(hooks: WizardHooks, session: TabSession<string>) {
    this.hooks = hooks;
    this.session = session;
  }

  // ---- What each flow adds ----

  /** What the key is requested for (a key for anything else is dropped on entering step 4). */
  protected abstract keyFor(): string;
  /**
   * Requests a new key (secret and otpauth URI) for `owner`, what `keyFor()` was when it was asked for: a request that
   * waited behind an earlier one is sent for the key it will be stored under, even if the field changed meanwhile.
   */
  protected abstract fetchKey(owner: string): Promise<{ secret: string; uri: string; id?: string }>;
  /** Checks a code from the app under the app's name; answers the recovery codes (and the invitation the key's name). */
  protected abstract verifyKey(code: string, name: string): Promise<{ recovery_codes: string[]; key?: string }>;
  /** Answers every request of the flow can get; everything else `other` (by default a toast). */
  protected abstract rejected(error: unknown, other?: () => void): Promise<void>;
  /** The summary of step 6. */
  abstract get review(): ReviewRow[];
  /** The last step's action ("Finish setup", "Activate account"). */
  abstract finish(): Promise<void>;
  /** Where the focus goes when `step` opens. */
  abstract focusOf(step: Step): Focus;

  /**
   * Step 4 offers "Set up later": the authenticator app is not required here (the invitation, where the organization
   * does not require multi-factor authentication for the role). The setup and the sign-in's required setup never do.
   */
  get canSkipMfa(): boolean {
    return false;
  }

  // ---- Derivations ----

  /**
   * Steps 4 and 5 are left out: "Set up later" was chosen where it is offered. The review says the app is not set up
   * and has no row for the recovery codes, its Back leads to step 4, and the last step goes without the codes.
   */
  mfaSkipped = $derived(this.mfaLater && this.canSkipMfa);

  /** The key for what it is needed for now, if there is one. */
  keyNow = $derived(this.key && this.key.owner === this.keyFor() ? this.key : null);
  /** The key's requests are locked (the invitation, after too many). */
  keyLocked = $derived(this.locks.active('key'));
  keyLeft = $derived(this.locks.left('key'));
  keyStatus = $derived<KeyStatus>(
    this.keyNow ? 'ready' : this.keyLocked ? 'locked' : this.keyState === 'failed' ? 'failed' : 'loading',
  );
  qr = $derived<QrSymbol | null>(this.keyNow ? qrSymbol(this.keyNow.uri) : null);
  /** The key in groups of four. */
  secretLabel = $derived((this.keyNow?.secret.match(/.{1,4}/g) ?? []).join(' '));
  codeLocked = $derived(this.locks.active('code'));
  codeLeft = $derived(this.locks.left('code'));
  /** Code field disabled and Confirm greyed out: locked after too many wrong codes, or no key yet. */
  otpOff = $derived(this.codeLocked || this.keyStatus !== 'ready');

  /** The password meets the rules and fits (1024 bytes). */
  pwOk = $derived(meetsPolicy(this.pw) && !tooLong(this.pw));
  /** Step 3 complete: the password is fine and the confirmation equals it (Continue is greyed out until then). */
  pwReady = $derived(this.pwOk && !!this.pw2 && this.pw2 === this.pw);

  /** The step has "Back" (locked while a request is running). */
  canBack = $derived(this.hasBack(this.step));

  /** Number of steps the bars and the overview count. */
  get total(): number {
    return STEPS;
  }

  /** A step's number in the bars and the overview. */
  shown(step: Step): number {
    return step;
  }

  /** Whether `step` has "Back": every step after the first. */
  protected hasBack(step: Step): boolean {
    return step > 1;
  }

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
    if (field === 'name' || field === 'email' || field === 'app') this.session.write(field, value);
    const err = { ...this.err, [field]: undefined };
    if (field === 'pw') err.pw2 = undefined;
    if (field === 'name' && nameError(value) === 'invalid') err.name = true;
    if (field === 'app') err.app = appNameMessage(value);
    if (field === 'pw' && tooLong(value)) err.pw = m.setup_pw_too_long;
    this.err = err;
  }

  /** Opening the flow's first step: focus as on entering it. */
  enter(): void {
    this.hooks.entered?.(this.step, this.focusOf(this.step));
  }

  /** "Back" keeps everything entered; not while a request is running. After "Set up later" the review's leads to step 4. */
  back(): void {
    if (!this.canBack || this.loading) return;
    this.go(this.step === 6 && this.mfaSkipped ? 4 : ((this.step - 1) as Step));
  }

  /**
   * "Change" in the summary: to that step, from where the user walks forward
   * through the following steps again; passwords and the key stay. Not while
   * the last step is running.
   */
  revisit(step: Step): void {
    if (!this.loading) this.go(step);
  }

  go(step: Step, focus: Focus | null = this.focusOf(step)): void {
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

  // ---- Step 3: password ----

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
   * Entering step 4: an empty code field and the key for what it is needed for now. A key for something else
   * (another email on step 2) is dropped with its recovery codes and the ticked box of step 5; a new one is requested
   * unless it is already on its way, or the requests are locked. `true` if the key is there.
   */
  private enterMfa(): boolean {
    this.otp = '';
    this.otpErr = null;
    if (this.keyNow) return true;
    const owner = this.keyFor();
    if (this.key) this.dropKey();
    if (!this.keyLocked && (this.keyState !== 'loading' || this.keyOwner !== owner)) void this.requestKey();
    return false;
  }

  /**
   * A new key. It arrives: focus as on entering the step. A server error, or only this request got no answer: "Key not
   * created" with "Try again"; the connection is lost: "No connection", then the step asks again by itself (`online`).
   * Answers after leaving the step are kept (a key) or dropped (an error: entering again asks again).
   *
   * One request at a time: each one replaces the key the server keeps, and two at once could be stored in either
   * order. A request waits for the one before it and is not sent at all once a newer one is waiting; only the answer
   * of the last request counts.
   */
  protected async requestKey(): Promise<void> {
    const owner = this.keyFor();
    const req = ++this.keyReq;
    this.keyState = 'loading';
    this.keyOwner = owner;
    const sent = this.keyChain.then(() => (req === this.keyReq ? this.fetchKey(owner) : null));
    this.keyChain = sent.catch(() => undefined);
    try {
      const res = await sent;
      if (req !== this.keyReq || !res) return;
      this.key = { owner, secret: res.secret, uri: res.uri, id: res.id };
      this.keyState = 'idle';
      if (this.step === 4) this.hooks.refocus?.(!normalizeName(this.app) ? 'app' : this.otpOff ? 'heading' : 'otp');
    } catch (error) {
      if (req !== this.keyReq) return;
      this.keyState = error instanceof NetworkError && network.offline ? 'offline' : 'failed';
      if (this.step !== 4) return;
      await this.keyFailed(error);
    }
  }

  /**
   * The key's request failed (on step 4): `rejected`, except that "No connection" stays away while the hub is there.
   * Too many requests of the key: the lock's sentence in the box, "Try again" once it has run out.
   */
  private async keyFailed(error: unknown): Promise<void> {
    const retry = () => this.refocusRetry();
    if (error instanceof NetworkError && this.keyState === 'failed') {
      retry();
      return;
    }
    await this.rejected(error, () => {
      if (!isApiError(error, 429)) {
        retry();
        return;
      }
      this.locks.start('key', retryAfter(error));
      this.hooks.fail?.();
    });
  }

  /** "Try again" is there (no key, or its lock has ended): it gets the focus, the app's name first while it is empty. */
  private refocusRetry(): void {
    this.hooks.refocus?.(normalizeName(this.app) ? 'retry' : 'app');
  }

  /**
   * "Set up later" on step 4, where it is offered (`canSkipMfa`), not while a code is checked: the review, without
   * steps 4 and 5. The key stays in memory, so Back or "Change" on the review shows it again.
   */
  skipMfa(): void {
    if (this.step !== 4 || this.loading || !this.canSkipMfa) return;
    this.mfaLater = true;
    this.go(6);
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
   * "Please enter all 6 digits." with the shake. Otherwise the check with the name: `200` keeps the recovery codes
   * and goes on; a wrong or used code clears the field and shows "Invalid code" with the attempts left; `429` locks
   * the field for `retry_after`; a rejected name shows under its field (no attempt is used up); no key on the server
   * any more asks for a new one; any other answer keeps the code and shows the server error (not counted towards the
   * lock). Without an answer (no connection, the wait ran out, the body broke off) the same check goes once more
   * (`verifyAgain`): the server may have confirmed it already and answers the same recovery codes again.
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
      const res = await this.verifyAgain(this.otp, name, () => this.step === 4 && key === this.keyReq);
      // Left the step meanwhile (its own request reset `loading`), or the code belonged to an older key (`loading` is
      // then another check's, such as one of the next invitation's in the same flow).
      if (this.step !== 4 || key !== this.keyReq) return;
      this.loading = false;
      this.otpRemaining = null;
      // The same key brings the same codes again (the box stays as it was); other codes are a box to tick anew.
      if (res.recovery_codes.join('\n') !== this.codes.join('\n')) this.saved = false;
      this.codes = res.recovery_codes;
      this.confirmedKey = res.key ?? null;
      this.mfaLater = false;
      this.session.write('app', this.app);
      this.go(5);
    } catch (error) {
      if (this.step !== 4 || key !== this.keyReq) return;
      this.loading = false;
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
        // The code lock. The setup's token lockout answers with the same body; if that was the cause, the next check
        // after the countdown passes the token check again, and an `invalid_token` then goes through `rejected` as on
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

  /**
   * `verifyKey`, sent once more with the same code and name if the first gets no answer (`NetworkError`) while
   * `current` holds. The server may have confirmed the code without the answer arriving; the same request again
   * answers the same recovery codes (and the sign-in's session) instead of new ones.
   */
  private async verifyAgain(
    code: string,
    name: string,
    current: () => boolean,
  ): Promise<{ recovery_codes: string[]; key?: string }> {
    try {
      return await this.verifyKey(code, name);
    } catch (error) {
      if (!(error instanceof NetworkError) || this.gone || !current()) throw error;
      return this.verifyKey(code, name);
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
   * 4 and become valid with the last step. Unticked → the error under the checkbox, the shake and the focus on it;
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
   * Before the last step's request: never without step 5, unless "Set up later" left steps 4 and 5 out. Without
   * recovery codes nothing is sent and step 4 opens, without the ticked box step 5 with its error. `true` if the
   * request may go.
   */
  protected readyToFinish(): boolean {
    if (this.loading) return false;
    if (this.mfaSkipped) return true;
    if (!this.codes.length) {
      this.go(4);
      return false;
    }
    if (!this.saved) {
      this.go(5, null);
      this.submitCodes();
      return false;
    }
    return true;
  }

  /** Stops clocks and drops the answers of running requests (when leaving the page). */
  dispose(): void {
    this.gone = true;
    this.keyReq++;
    this.locks.stop();
  }

  // ---- internal ----

  /** Drops the key with its recovery codes and the ticked box (a new key brings new codes to save). */
  protected dropKey(): void {
    this.key = null;
    this.codes = [];
    this.confirmedKey = null;
    this.saved = false;
    this.savedErr = false;
  }

  /** Sets errors and reports the first field in order; `true` if there were errors. */
  protected failWith(err: Errors, order: Field[]): boolean {
    if (!Object.values(err).some(Boolean)) return false;
    this.err = err;
    this.hooks.fail?.(order.find((f) => err[f]));
    return true;
  }

  /** A lock has expired: release what it held (focus as on entering its step). */
  protected freed(kind: WizardLock): void {
    if (kind === 'code') {
      if (this.step === 4 && !this.otpOff) this.hooks.refocus?.('otp');
    } else if (kind === 'key') {
      if (this.step === 4) this.refocusRetry();
    }
  }

  /** Not an answer of the server: "No connection" (`true`), if the page shows it. */
  protected offline(error: unknown): boolean {
    if (!(error instanceof NetworkError) || !this.hooks.offline) return false;
    this.hooks.offline();
    return true;
  }
}
