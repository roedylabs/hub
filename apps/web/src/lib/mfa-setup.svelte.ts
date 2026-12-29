/**
 * The sign-in's required second step: the organization requires multi-factor
 * authentication for the account (Administration › Security)
 * and it has no authenticator app yet, so the password answered
 * `totp_setup_required` (the intermediate step in its cookie, no session
 * yet). Before the hub opens, the sign-in continues on the setup's frame with
 * the invitation's steps 4 and 5, counted as steps 2 and 3 of three (the
 * password done):
 *
 * - the app: the key from `POST auth/totp/setup` (`{id, secret, uri}`) on
 *   entering the step, the app's name and the code, confirmed with
 *   `POST auth/totp/setup/verify` (`{id, name, code}`), which adds the app,
 *   signs in and answers the recovery codes. "Back" leaves the sign-in for
 *   the password; an intermediate step that ran out (`login_expired`, also a
 *   password changed or the account locked meanwhile) does so too, with
 *   "Sign-in expired".
 * - the recovery codes, without "Back" (the app is set up and the session
 *   exists, restricted by the server until the codes are confirmed): with the
 *   box ticked, Continue confirms them (`POST auth/totp/setup/confirm` with
 *   the app's `id`), loads the account and opens the hub or `next`
 *   ("Signing in …" until it shows).
 *
 * Until Continue the session opens nothing (`GET session` answers 401
 * `codes_unconfirmed`), so a reload or a new tab shows the sign-in without
 * help from the browser's storage; the server ends the session after 30
 * minutes, the next sign-in in this browser replaces it.
 *
 * Session of this browser tab (`roedy.hub.mfa.*`): the app's name typed; the
 * key, the code and the recovery codes live in memory only.
 *
 * Design: the "Roedy Hub" design canvas, page "Sign-in", artboards
 * "Required: authenticator app" and "Required: recovery codes".
 */
import { api, failText, isApiError } from '@roedy/ui';
import type { IntroParts, StepHead } from '#lib/auth-layout.ts';
import { m } from '#lib/paraglide/messages.js';
import { locales } from '#lib/paraglide/runtime.js';
import { MFA_TITLE_CQI } from '#lib/setup-heads.ts';
import {
  TabSession,
  WizardFlow,
  type Focus,
  type ReviewRow,
  type Step,
  type WizardCopy,
  type WizardHooks,
} from '#lib/wizard.svelte.ts';

/** Longest wait for the answers of `totp/setup`, `totp/setup/verify` and `totp/setup/confirm` (as invitations). */
export const SETUP_REQUEST_MS = 15_000;

/** Steps the bars and the overview count: the password (done), the app, the recovery codes. */
export const SETUP_STEPS = 3;

export interface MfaSetupHooks extends WizardHooks {
  /** "Back" on the app's step: the sign-in's password step. */
  leave?: () => void;
  /** The intermediate step ran out (or no longer applies): the password again, with "Sign-in expired". */
  expired?: () => void;
  /**
   * Continue after the recovery codes: load settings and account, open the hub or `next`; `false` if the account did
   * not load, `out` if the session has ended meanwhile.
   */
  signedIn?: () => Promise<boolean | 'out'>;
  /**
   * The session the app's check created for `account` (its ID) no longer applies: the check answered after the sign-in
   * was left, or the recovery codes were left without Continue.
   */
  signOut?: (account: string) => void;
}

/** Key in `sessionStorage` (prefix `roedy.hub.mfa.`): the app's name. */
type SessionKey = 'app';
export const SESSION_PREFIX = 'roedy.hub.mfa.';
const SESSION = new TabSession<SessionKey>(SESSION_PREFIX);

/** Heading and intro of both steps in every language (the space the shell keeps above the overview). */
export function mfaSetupHeads(): StepHead[] {
  return locales.flatMap((locale) => {
    const o = { locale };
    const plain = (text: string): IntroParts => [text, '', ''];
    return [
      {
        title: m.setup_mfa_title({}, o),
        // Never breaks inside a word: "Authentifizierung" fits one line of the column.
        cqi: MFA_TITLE_CQI,
        long: plain(m.login_setup_mfa_intro({}, o)),
        short: plain(m.setup_mfa_intro_short({}, o)),
      },
      {
        title: m.setup_codes_title({}, o),
        long: plain(m.setup_codes_intro({}, o)),
        short: plain(m.setup_codes_intro_short({}, o)),
      },
    ];
  });
}

export class MfaSetupFlow extends WizardFlow {
  override readonly copy: WizardCopy = {
    step: (n) => m.login_setup_step({ n }),
    stepsLabel: () => m.login_setup_steps_label(),
    steps: () => [m.login_setup_step_signin(), m.setup_step_mfa(), m.setup_step_codes()],
    heads: () => mfaSetupHeads(),
    docTitle: (step) => m.login_setup_doc_title({ step }),
    // No password or review step here.
    pwIntro: () => '',
    pwIntroShort: () => '',
    mfaIntro: () => m.login_setup_mfa_intro(),
    mfaIntroShort: () => m.setup_mfa_intro_short(),
    keyError: () => m.invite_key_error(),
    reviewIntro: () => '',
    reviewIntroShort: () => '',
    finish: () => m.setup_next(),
    finishing: () => m.login_submitting(),
  };

  declare readonly hooks: MfaSetupHooks;

  /** Continue is opening the hub: leaving the page now is the way in, not a way around the codes. */
  #opening = false;
  /** The app whose recovery codes are shown: Continue confirms them for it. */
  #device = '';
  /** Whose session its check created. Someone else may have signed in by the time the codes are left. */
  #account = '';

  /** `account`: the sign-in's address or name, the account line of the recovery codes' download. */
  constructor(hooks: MfaSetupHooks = {}, account = '') {
    super(hooks, SESSION);
    this.step = 4;
    this.app = SESSION.read('app') ?? '';
    this.email = account;
  }

  override get total(): number {
    return SETUP_STEPS;
  }

  /** The app is step 2 of three, the recovery codes step 3. */
  override shown(step: Step): number {
    return step - 2;
  }

  /** "Back" on the app's step only: it leaves the sign-in. */
  protected override hasBack(step: Step): boolean {
    return step === 4;
  }

  override back(): void {
    if (this.step === 4 && !this.loading) this.hooks.leave?.();
  }

  override focusOf(step: Step): Focus {
    return step === 4 ? 'otp' : 'heading';
  }

  /** Opens the app's step: the key is requested, the focus goes as on entering it. */
  start(): void {
    this.go(4);
  }

  /** The setup has no summary. */
  override get review(): ReviewRow[] {
    return [];
  }

  // ---- Key ----

  /** One key per sign-in step: the cookie says whose. */
  protected override keyFor(): string {
    return 'setup';
  }

  protected override fetchKey(): Promise<{ id: string; secret: string; uri: string }> {
    return api('POST', 'auth/totp/setup', undefined, { signal: AbortSignal.timeout(SETUP_REQUEST_MS) });
  }

  /**
   * Adds the app and signs in: the session exists from here on, restricted until Continue confirms the recovery codes
   * that come with it. Answered after the sign-in was left (another view of the page, the page itself): signed out
   * again, nothing created stays behind.
   */
  protected override async verifyKey(code: string, name: string): Promise<{ recovery_codes: string[] }> {
    const id = this.keyNow?.id ?? '';
    const res = await api<{ user: { id: string }; recovery_codes: string[] }>(
      'POST',
      'auth/totp/setup/verify',
      { id, name, code },
      { signal: AbortSignal.timeout(SETUP_REQUEST_MS) },
    );
    this.#device = id;
    this.#account = res.user.id;
    if (this.gone) this.hooks.signOut?.(this.#account);
    return res;
  }

  // ---- Recovery codes ----

  /** Continue: with the box ticked the hub opens; unticked the error under it. */
  override submitCodes(): void {
    if (this.step !== 5 || this.loading) return;
    if (!this.saved) {
      this.savedErr = true;
      this.hooks.fail?.('saved');
      return;
    }
    void this.finish();
  }

  /**
   * Confirms the recovery codes, then loads the account and opens the hub ("Signing in …" stays until it shows). If
   * the confirmation gets no answer, "No connection"; if it or the account fails otherwise, the step stays with the
   * error toast; Continue tries again (confirming twice is fine). If the session has ended meanwhile or waits for
   * another sign-in's codes (another tab of this browser signed in since), the password again with "Sign-in expired".
   */
  override async finish(): Promise<void> {
    if (this.step !== 5 || this.loading || !this.codes.length) return;
    this.loading = true;
    this.#opening = true;
    const confirmed = await this.#confirm();
    // Left meanwhile (another view of the sign-in, such as "Forgot password?", or another route): the account does not
    // load and the hub does not open; the session goes below.
    const ok = confirmed !== true ? confirmed : this.gone ? false : ((await this.hooks.signedIn?.()) ?? true);
    if (ok === true) {
      SESSION.clear();
      return;
    }
    this.#opening = false;
    if (this.gone) {
      // Left meanwhile (another route) without the hub opening: the session goes too.
      if (ok !== 'out') this.hooks.signOut?.(this.#account);
      return;
    }
    this.loading = false;
    if (ok === 'out') {
      this.codes = [];
      SESSION.clear();
      this.hooks.expired?.();
      return;
    }
    if (ok === 'offline') return;
    this.hooks.error?.(m.login_server_error());
    this.hooks.fail?.();
  }

  /**
   * `POST auth/totp/setup/confirm` for the app whose codes are shown: `true` once the session is a full one, `out` if
   * it ended or belongs to another sign-in now, `offline` without an answer ("No connection" shows), `false` otherwise.
   */
  async #confirm(): Promise<true | 'out' | 'offline' | false> {
    try {
      await api(
        'POST',
        'auth/totp/setup/confirm',
        { id: this.#device },
        {
          signal: AbortSignal.timeout(SETUP_REQUEST_MS),
        },
      );
      return true;
    } catch (error) {
      if (isApiError(error, 401) || isApiError(error, 422, 'login_expired')) return 'out';
      return this.offline(error) ? 'offline' : false;
    }
  }

  /**
   * Leaving the page. With the recovery codes shown and Continue not chosen, the session the app's check created ends
   * (it would open nothing anyway; a reload or a closed tab leaves it to the server, which ends it after 30 minutes).
   */
  override dispose(): void {
    if (!this.gone && this.step === 5 && this.codes.length > 0 && !this.#opening) this.hooks.signOut?.(this.#account);
    super.dispose();
  }

  // ---- Answers ----

  /**
   * No answer: "No connection". The intermediate step ran out or no longer applies (`login_expired`, also after the
   * password changed or the account was locked): the password again. Anything else `other` (by default a toast).
   */
  protected override rejected(error: unknown, other?: () => void): Promise<void> {
    if (this.offline(error)) return Promise.resolve();
    if (isApiError(error, 422, 'login_expired') || isApiError(error, 422, 'invalid_credentials')) {
      this.keyReq++;
      this.dropKey();
      this.loading = false;
      this.hooks.expired?.();
    } else if (other) other();
    else this.hooks.error?.(failText(error));
    return Promise.resolve();
  }
}
