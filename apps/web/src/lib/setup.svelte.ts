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
import { type AccentChoice, api, ApiError, failText, isApiError, type ModeName, retryAfter } from '@roedy/ui';
import { isEmail } from '#lib/email.ts';
import { initials, nameError, normalizeName } from '#lib/name.ts';
import { m } from '#lib/paraglide/messages.js';
import { isLocale } from '#lib/paraglide/runtime.js';
import { setupHeads } from '#lib/setup-heads.ts';
import type { LangChoice } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import {
  MASKED_PW,
  reviewRow,
  TabSession,
  WizardFlow,
  type Focus,
  type ReviewRow,
  type Step,
  type WizardCopy,
  type WizardHooks,
} from '#lib/wizard.svelte.ts';

export {
  CODE_LOCK_S,
  errorText,
  MASKED_PW,
  nameMessages,
  STEPS,
  type Errors,
  type Field,
  type FieldError,
  type Focus,
  type KeyStatus,
  type OtpError,
  type ReviewRow,
  type Step,
  type TotpKey,
} from '#lib/wizard.svelte.ts';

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
/** First step the wizard shows: the setup token. */
export const FIRST_STEP: Step = 1;

// ---- Session of this browser tab ----

/** Keys in `sessionStorage` (with the prefix `roedy.hub.setup.`); token and passwords are never stored. */
export type SessionKey = 'lang' | 'dark' | 'name' | 'email' | 'app';
export const SESSION_PREFIX = 'roedy.hub.setup.';

const SESSION = new TabSession<SessionKey>(SESSION_PREFIX);

export function readSession(key: SessionKey): string | null {
  return SESSION.read(key);
}

/** Stores a value; `null` removes it. */
export function writeSession(key: SessionKey, value: string | null): void {
  SESSION.write(key, value);
}

/** Removes all `roedy.hub.setup.*` keys (after `setup/complete`). */
export function clearSession(): void {
  SESSION.clear();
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

export interface SetupHooks extends WizardHooks {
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

export function focusOf(step: Step): Focus {
  return FIRST[step] ?? 'heading';
}

/** Texts of the shared steps in the setup. */
const COPY: WizardCopy = {
  step: (n) => m.setup_step({ n }),
  stepsLabel: () => m.setup_steps_label(),
  steps: () => [
    m.setup_step_token(),
    m.setup_step_admin(),
    m.setup_step_password(),
    m.setup_step_mfa(),
    m.setup_step_codes(),
    m.setup_step_review(),
  ],
  heads: () => setupHeads(session.appName),
  docTitle: (step) => m.setup_doc_title({ step }),
  pwIntro: () => m.setup_pw_intro(),
  pwIntroShort: () => m.setup_pw_intro_short(),
  mfaIntro: () => m.setup_mfa_intro(),
  mfaIntroShort: () => m.setup_mfa_intro_short(),
  keyError: () => m.setup_mfa_key_error(),
  reviewIntro: () => m.setup_review_intro(),
  reviewIntroShort: () => m.setup_review_intro_short(),
  nextTitle: () => m.setup_review_next_title(),
  nextText: () => m.setup_review_next_text(),
  finish: () => m.setup_finish(),
  finishing: () => m.setup_finishing(),
};

export class SetupFlow extends WizardFlow {
  override readonly copy = COPY;

  // Step 1 (the token lives in memory only)
  token = $state('');
  /** Invalid token, locked after too many attempts, or the check failed on the server. */
  tokErr = $state<'invalid' | 'locked' | 'server' | null>(null);
  /** Attempts until the lock from `remaining`. */
  remaining = $state<number | null>(null);
  /** The server accepted the token: coming back to step 1 needs no new check until it is edited. */
  tokOk = $state(false);

  declare readonly hooks: SetupHooks;

  constructor(hooks: SetupHooks = {}) {
    super(hooks, SESSION);
    // Reload: the token step with the stored values.
    this.name = readSession('name') ?? '';
    this.email = readSession('email') ?? '';
    this.app = readSession('app') ?? '';
  }

  override focusOf(step: Step): Focus {
    return focusOf(step);
  }

  // ---- Derivations ----

  locked = $derived(this.locks.active('token'));
  tokLeft = $derived(this.locks.left('token'));
  /** All twelve characters entered (Continue is greyed out until then). */
  tokFull = $derived(this.token.replace(/-/g, '').length === 12);

  /**
   * Summary of step 6, one row per entry in the order of the steps: setup token, administrator (initials, name),
   * email, password (never shown), authenticator app (its name), recovery codes. "Change" leads to the entry's step.
   */
  override get review(): ReviewRow[] {
    const name = normalizeName(this.name);
    return [
      reviewRow({
        key: 'token',
        step: 1,
        icon: 'ti-key',
        label: m.setup_review_token(),
        value: this.token,
        mono: true,
      }),
      reviewRow({
        key: 'admin',
        step: 2,
        icon: 'ti-user-shield',
        ini: initials(name),
        label: m.setup_review_admin(),
        value: name,
      }),
      reviewRow({ key: 'email', step: 2, icon: 'ti-mail', label: m.setup_review_email(), value: this.email.trim() }),
      reviewRow({ key: 'pw', step: 3, icon: 'ti-lock', label: m.setup_review_pw(), value: MASKED_PW, masked: true }),
      reviewRow({
        key: 'app',
        step: 4,
        icon: 'ti-device-mobile',
        label: m.setup_review_app(),
        value: normalizeName(this.app),
      }),
      reviewRow({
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

  // ---- Inputs ----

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

  // ---- Key of step 4 ----

  protected override keyFor(): string {
    return this.email.trim();
  }

  protected override fetchKey(): Promise<{ secret: string; uri: string }> {
    return api('POST', 'setup/totp', { email: this.email.trim() }, this.withToken());
  }

  protected override verifyKey(code: string, name: string): Promise<{ recovery_codes: string[] }> {
    return api('POST', 'setup/totp/verify', { code, name }, this.withToken());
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
  override async finish(): Promise<void> {
    if (!this.readyToFinish()) return;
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

  // ---- internal ----

  private withToken() {
    return { headers: { 'X-Setup-Token': this.token } };
  }

  /** A lock has expired: release the field (focus as on entering its step). */
  protected override freed(kind: string): void {
    if (kind !== 'token') {
      super.freed(kind);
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
  protected override async rejected(error: unknown, other?: () => void): Promise<void> {
    if (this.offline(error)) return;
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
