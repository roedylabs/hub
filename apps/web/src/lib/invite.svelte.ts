/**
 * Flow of the invitation page against the invitation API, in the setup's six
 * steps (`WizardFlow`): the invitation (`GET invites/:token`: who invited,
 * address, role, expiry), the account (the name; the address comes from the
 * invitation), the password, multi-factor authentication (the key from
 * `POST …/totp` on entering the step, the app's name and a code confirmed
 * with `POST …/totp/verify`, which answers the recovery codes), the recovery
 * codes and the review. "Activate account" (`POST …/accept`) creates the
 * account with its authenticator app and recovery codes and signs it in;
 * there is no done screen: "Activating …" stays until the home page shows
 * ("Welcome to Roedy Hub."). Where the organization does not require
 * multi-factor authentication for the invitation's role (`mfa_required`),
 * step 4 offers "Set up later": the review without steps 4 and 5 ("Not set
 * up", "Later under Account › Security"), the account without an app. Should
 * the requirement cover the account by "Activate account" (`totp_required`),
 * step 4 opens again, now without "Set up later".
 *
 * Besides the steps: loading (step 1 with placeholders), "Invitation not
 * loaded" (a server error; "Try again"), "Invitation expired" with "Request
 * a new invitation" (`POST …/request`) and "Request sent", "Invitation
 * invalid" (an unknown, accepted or withdrawn link: 404, also in the middle
 * of the flow). A request without an answer shows "No connection"
 * (`offline`) over the page it came from; everything entered stays.
 *
 * Session of this browser tab (`roedy.hub.invite.*`): the name and the
 * app's name typed for the invitation's address; passwords, the key and the
 * recovery codes live in memory only. A reload opens the invitation again
 * with the names prefilled.
 *
 * Design: the "Roedy Hub" design canvas, page "Invitation". Taken over from
 * Roedy Mail (`apps/web/src/lib/invite.svelte.ts`) in the setup's steps.
 */
import { api, ApiError, failText, fieldsOf, isApiError, retryAfter } from '@roedy/ui';
import { invitationHeads } from '#lib/invite-heads.ts';
import { intlLocale } from '#lib/locale.ts';
import { initials, nameError, normalizeName } from '#lib/name.ts';
import { m } from '#lib/paraglide/messages.js';
import { PW_RULES } from '#lib/password.ts';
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

/**
 * Longest wait for the answer of `totp`, `totp/verify` and `request`: a server that keeps the connection open
 * without answering counts as no answer ("No connection"). Not for `accept`, which may have created the account by
 * then.
 */
export const STEP_REQUEST_MS = 15_000;

/** Loading the invitation: an unknown, accepted or withdrawn link is `invalid`, other errors `failed` ("Try again"). */
export type InviteStatus = 'loading' | 'ready' | 'invalid' | 'failed';

/** Response of `GET invites/:token`. */
export interface InviteInfo {
  email: string;
  /** Name from the invitation in display form, otherwise `null`. */
  name: string | null;
  role: 'admin' | 'user';
  /** Inviter; `null` if their account is deleted. */
  inviter: string | null;
  expires_at: string;
  expired: boolean;
  /**
   * The organization requires multi-factor authentication for the role (Administration › Security);
   * otherwise step 4 offers "Set up later".
   */
  mfa_required: boolean;
}

export interface InviteHooks extends WizardHooks {
  /**
   * The account exists (`accept`); a previous session of the browser has ended, its state no longer applies. `left`:
   * the page had been left or another invitation opened meanwhile; the new session still applies and must be loaded.
   */
  accepted?: (left: boolean) => void;
  /**
   * After "Activate account": load settings and account, open the home page with "Welcome to Roedy Hub."
   * ("Activating …" stays until then); `false` if the account is not signed in afterwards.
   */
  signedIn?: () => Promise<boolean>;
  /** The account exists, but the session did not arrive (cookie rejected): the sign-in instead. */
  toLogin?: () => void;
}

/** Keys in `sessionStorage` (prefix `roedy.hub.invite.`): the invitation's address the names were typed for. */
type SessionKey = 'email' | 'name' | 'app';
export const SESSION_PREFIX = 'roedy.hub.invite.';
const SESSION = new TabSession<SessionKey>(SESSION_PREFIX);

/** Expiry of the invitation: "Thu 3 December". */
function untilText(iso: string): string {
  return new Date(iso).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric', month: 'long' });
}

/** Focus when a step opens: its first field, otherwise its heading (step 4 decides on entering it). */
const FIRST: Partial<Record<Step, Focus>> = { 2: 'name', 3: 'pw', 4: 'otp' };

export class InviteFlow extends WizardFlow {
  override readonly copy: WizardCopy = {
    step: (n) => m.setup_step({ n }),
    stepsLabel: () => m.invite_steps_label(),
    steps: () => [
      m.invite_step_invite(),
      m.invite_step_account(),
      m.setup_step_password(),
      m.setup_step_mfa(),
      m.setup_step_codes(),
      m.setup_step_review(),
    ],
    heads: () => invitationHeads(session.appName, this.info?.inviter || null),
    docTitle: (step) => m.invite_doc_title({ step }),
    pwIntro: () => m.invite_pw_intro(),
    pwIntroShort: () => m.setup_pw_intro_short(),
    mfaIntro: () => m.invite_mfa_intro(),
    mfaIntroShort: () => m.setup_mfa_intro_short(),
    keyError: () => m.invite_key_error(),
    reviewIntro: () => m.invite_review_intro(),
    reviewIntroShort: () => m.setup_review_intro_short(),
    finish: () => m.invite_activate(),
    finishing: () => m.invite_activating(),
  };

  token = $state('');
  status = $state<InviteStatus>('loading');
  /** "Try again" of "Invitation not loaded" is running ("Checking …"). */
  retrying = $state(false);
  /** The last "Try again" failed too: the page looks as before, so screen readers hear it. */
  failedAgain = $state(false);
  info = $state<InviteInfo | null>(null);
  /** Expired (when loading, or `invite_expired` later). */
  expired = $state(false);
  /** "Request a new invitation" went through: "Request sent". */
  requested = $state(false);
  /** "Request a new invitation" is running. */
  reqLoading = $state(false);
  /** "Request a new invitation" failed on the server (not the lock): the sentence under the button. */
  reqErr = $state(false);

  declare readonly hooks: InviteHooks;
  /** Requests of the page: a new link (or leaving) invalidates their answers. */
  private req = 0;
  /** Loading the invitation got no answer: `online` asks again. */
  private lost = false;

  constructor(hooks: InviteHooks = {}) {
    super(hooks, SESSION);
  }

  override focusOf(step: Step): Focus {
    return FIRST[step] ?? 'heading';
  }

  /** "Set up later" where the organization does not require multi-factor authentication for the role. */
  override get canSkipMfa(): boolean {
    return !!this.info && !this.info.mfa_required;
  }

  // ---- Derivations ----

  /** The inviter's name, or "Your administrator" (their account is deleted). */
  inviter = $derived(this.info?.inviter || m.invite_from_fallback_subject());
  /** Initials of the inviter; without one the first letter of the hub's name ("R"). */
  inviterInitials = $derived(
    this.info?.inviter ? initials(this.info.inviter) : ([...session.appName.trim()][0] ?? 'A').toUpperCase(),
  );
  untilLabel = $derived(this.info ? untilText(this.info.expires_at) : '');
  admin = $derived(this.info?.role === 'admin');
  roleName = $derived(this.admin ? m.invite_role_admin() : m.invite_role_user());
  /** "Request a new invitation" is locked after too many requests (`retry_after`). */
  reqLocked = $derived(this.locks.active('request'));
  reqLeft = $derived(this.locks.left('request'));

  /** Step 2 complete: a name with allowed characters only (Continue is greyed out until then). */
  accountReady = $derived(!!normalizeName(this.name) && !nameError(this.name));

  /**
   * Summary of step 6, one row per entry in the order of the steps: who invited (with "Roedy Hub"; can't be
   * changed), name (initials), email (from the invitation; can't be changed), password (never shown), authenticator
   * app (its name), recovery codes. "Change" leads to the entry's step. After "Set up later" the app's row says it is
   * not set up and where to add it (always whole: the only place that says so), and there is no row for the recovery
   * codes.
   */
  override get review(): ReviewRow[] {
    const name = normalizeName(this.name);
    const later = this.mfaSkipped;
    return [
      reviewRow({
        key: 'inviter',
        step: null,
        icon: 'ti-mail-forward',
        ini: this.inviterInitials,
        label: m.invite_review_inviter(),
        value: this.inviter,
        sub: session.appName,
      }),
      reviewRow({
        key: 'name',
        step: 2,
        icon: 'ti-user',
        ini: initials(name),
        label: m.invite_review_name(),
        value: name,
      }),
      reviewRow({ key: 'email', step: null, icon: 'ti-mail', label: m.setup_review_email(), value: this.email }),
      reviewRow({ key: 'pw', step: 3, icon: 'ti-lock', label: m.setup_review_pw(), value: MASKED_PW, masked: true }),
      reviewRow({
        key: 'app',
        step: 4,
        icon: 'ti-device-mobile',
        label: m.setup_review_app(),
        value: later ? m.invite_review_app_later() : normalizeName(this.app),
        sub: later ? m.invite_review_app_later_sub() : undefined,
        subAlways: later,
      }),
      ...(later
        ? []
        : [
            reviewRow({
              key: 'codes',
              step: 5,
              icon: 'ti-lifebuoy',
              label: m.setup_review_codes(),
              value: m.setup_review_codes_value(),
            }),
          ]),
    ];
  }

  // ---- Loading ----

  /** New link (page opened): everything back to the start, then load. */
  async open(token: string): Promise<void> {
    this.req++;
    this.keyReq++;
    this.token = token;
    this.status = 'loading';
    this.retrying = false;
    this.info = null;
    this.expired = this.requested = this.reqErr = false;
    this.reqLoading = false;
    this.step = 1;
    this.loading = false;
    this.err = {};
    this.finishErr = false;
    this.name = this.email = this.app = '';
    this.pw = this.pw2 = '';
    this.otp = '';
    this.otpErr = null;
    this.otpRemaining = null;
    this.keyState = 'idle';
    this.dropKey();
    this.mfaLater = false;
    this.locks.clear('code');
    this.locks.clear('key');
    this.locks.clear('request');
    await this.load();
  }

  /**
   * `GET invites/:token`. As "Try again" of "Invitation not loaded" the page stays with "Checking …" until the
   * answer is there; failing again shakes it. No answer: "No connection" over the placeholders (or over "Invitation
   * not loaded"); it loads again once the server answers.
   */
  async load(): Promise<void> {
    const req = ++this.req;
    const again = this.status === 'failed';
    this.retrying = again;
    this.failedAgain = this.lost = false;
    try {
      const info = await api<InviteInfo>('GET', `invites/${encodeURIComponent(this.token)}`);
      if (req !== this.req) return;
      this.info = info;
      this.expired = info.expired;
      this.email = info.email;
      // What was typed in this tab for the same address stays (a reload); otherwise the name from the invitation.
      if (SESSION.read('email') === info.email) {
        this.name = SESSION.read('name') ?? info.name ?? '';
        this.app = SESSION.read('app') ?? '';
      } else {
        SESSION.clear();
        SESSION.write('email', info.email);
        this.name = info.name ?? '';
        this.app = '';
      }
      this.status = 'ready';
      // Step 1 stood there with its placeholders: whoever is on one of its links or buttons by now stays there.
      this.hooks.refocus?.(this.focusOf(this.step));
    } catch (error) {
      if (req !== this.req) return;
      if (isApiError(error, 404)) {
        this.status = 'invalid';
      } else if (this.offline(error)) {
        this.lost = true;
      } else {
        this.status = 'failed';
        this.failedAgain = again;
        if (again) this.hooks.fail?.();
      }
    } finally {
      if (req === this.req) this.retrying = false;
    }
  }

  /** "Try again" of "Invitation not loaded". */
  retry(): void {
    if (this.status === 'failed' && !this.retrying) void this.load();
  }

  /** The server answers again ("No connection" closed): loading or step 4's key asks again if it got no answer. */
  override online(): void {
    if (this.lost) void this.load();
    else super.online();
  }

  // ---- Steps 1 and 2 ----

  /** "Accept invitation": step 2 (the name from the invitation or typed before is in the field). */
  accept(): void {
    if (this.status === 'ready' && !this.expired) this.go(2);
  }

  /**
   * "Continue" on step 2 (Enter too while it is greyed out): an empty name moves the focus there, an invalid one
   * shows its messages with the shake.
   */
  submitName(): void {
    if (!normalizeName(this.name)) {
      this.hooks.focus?.('name');
      return;
    }
    if (nameError(this.name)) {
      this.failWith({ name: true }, ['name']);
      return;
    }
    SESSION.write('name', this.name.trim());
    this.go(3);
  }

  // ---- Key of step 4 ----

  protected override keyFor(): string {
    return this.token;
  }

  protected override fetchKey(token: string): Promise<{ secret: string; uri: string }> {
    return api('POST', `invites/${encodeURIComponent(token)}/totp`, undefined, {
      signal: AbortSignal.timeout(STEP_REQUEST_MS),
    });
  }

  protected override verifyKey(code: string, name: string): Promise<{ recovery_codes: string[]; key: string }> {
    return api(
      'POST',
      `invites/${encodeURIComponent(this.token)}/totp/verify`,
      { code, name },
      { signal: AbortSignal.timeout(STEP_REQUEST_MS) },
    );
  }

  /** Too many requests of the key: the lock's sentence in the box, "Try again" once it has run out. */
  protected override async keyFailed(error: unknown): Promise<void> {
    if (isApiError(error, 429)) {
      this.locks.start('key', retryAfter(error));
      this.hooks.fail?.();
      return;
    }
    await super.keyFailed(error);
  }

  // ---- Step 6 ----

  /**
   * "Activate account": `POST …/accept` with name, password and the confirmed key – without one after "Set up later".
   * `201` → the session keys and what was typed go, "Activating …" stays until the home page shows (`signedIn`); no
   * answer → "No connection"; not this key confirmed any more (another tab asked for a new one, or confirmed its own)
   * → step 4 with a new key; without a key, the organization requires the app by now (for the role as of now) → step 4
   * without "Set up later"; a name or password the server rejects → its step with the message under the field;
   * maintenance → its sentence under the summary; any other answer → the server error there (with the shake),
   * until the next try.
   */
  override async finish(): Promise<void> {
    if (!this.readyToFinish()) return;
    this.loading = true;
    this.finishErr = false;
    const req = ++this.req;
    const later = this.mfaSkipped;
    try {
      await api('POST', `invites/${encodeURIComponent(this.token)}/accept`, {
        // The same value the check of step 2 saw.
        name: normalizeName(this.name),
        password: this.pw,
        // The key whose recovery codes were saved: one another tab created and confirmed since is not this account's.
        ...(later ? {} : { key: this.confirmedKey ?? '' }),
      });
      // The account exists, even if the page is elsewhere by now (another invitation's state stays as it is).
      this.hooks.accepted?.(req !== this.req || this.gone);
      if (req !== this.req || this.gone) return;
      this.pw = this.pw2 = this.otp = '';
      this.dropKey();
      SESSION.clear();
      // "Activating …" stays until the home page shows.
      if (!((await this.hooks.signedIn?.()) ?? true) && req === this.req) {
        // The account exists, but the session did not arrive (cookie rejected): the sign-in.
        this.hooks.toLogin?.();
      }
    } catch (error) {
      if (req !== this.req || this.gone) return;
      this.loading = false;
      if (isApiError(error, 422, 'totp_required')) {
        // Sent without a key: the organization requires the app by now.
        if (later && this.info) this.info = { ...this.info, mfa_required: true };
        this.mfaLater = false;
        this.dropKey();
        this.go(4);
      } else if (isApiError(error, 422, 'invalid')) {
        this.fieldsFailed(error);
      } else if (isApiError(error, 503, 'maintenance')) {
        this.finishMsg = m.login_maintenance;
        this.finishErr = true;
        this.hooks.fail?.();
      } else {
        await this.rejected(error, () => {
          this.finishMsg = m.setup_server_error;
          this.finishErr = true;
          this.hooks.fail?.();
        });
      }
    }
  }

  /** 422 `invalid` of `accept`: the name → step 2 with its messages, the password → step 3 with its message. */
  private fieldsFailed(error: ApiError): void {
    const fields = fieldsOf(error);
    if (fields.name) {
      this.go(2, null);
      this.failWith(
        {
          name:
            fields.name.code === 'too_long' ? m.error_name_long : nameError(this.name) ? true : m.error_name_invalid,
        },
        ['name'],
      );
    } else if (fields.password) {
      this.go(3, null);
      // As the password reset: "too long", or the first rule the server named.
      const rules: unknown[] = Array.isArray(fields.password.rules) ? fields.password.rules : [];
      const rule = PW_RULES.find((r) => rules.includes(r.id)) ?? PW_RULES[0]!;
      this.failWith({ pw: fields.password.code === 'too_long' ? m.setup_pw_too_long : rule.error }, ['pw']);
    } else {
      this.finishMsg = m.setup_server_error;
      this.finishErr = true;
      this.hooks.fail?.();
    }
  }

  // ---- Expired ----

  /**
   * "Request a new invitation" (`POST …/request`, always 202 → "Request sent"). 429 locks it ("Too many attempts –
   * try again in …", the button greyed out), 422 `invite_valid` (sent again meanwhile) loads the invitation again,
   * 404 "Invitation invalid", no answer "No connection", anything else "Something went wrong. Please try again."
   * under the button.
   */
  async request(): Promise<void> {
    if (this.reqLoading || this.reqLocked) return;
    this.reqLoading = true;
    this.reqErr = false;
    const req = ++this.req;
    try {
      await api('POST', `invites/${encodeURIComponent(this.token)}/request`, undefined, {
        signal: AbortSignal.timeout(STEP_REQUEST_MS),
      });
      if (req !== this.req) return;
      this.reqLoading = false;
      this.requested = true;
    } catch (error) {
      if (req !== this.req) return;
      this.reqLoading = false;
      if (isApiError(error, 422, 'invite_valid')) {
        // Sent again meanwhile: the invitation applies again.
        this.status = 'loading';
        void this.load();
      } else if (isApiError(error, 429)) {
        this.locks.start('request', retryAfter(error));
        this.hooks.fail?.();
      } else {
        await this.rejected(error, () => {
          this.reqErr = true;
          this.hooks.fail?.();
        });
      }
    }
  }

  /** When leaving the page: stop clocks, discard answers of running requests. */
  override dispose(): void {
    this.req++;
    super.dispose();
  }

  // ---- internal ----

  /**
   * Answers every request can get: no answer ("No connection"), an unknown, accepted or withdrawn invitation
   * ("Invitation invalid"), an expired one ("Invitation expired"); everything else `other` (by default a toast).
   */
  protected override rejected(error: unknown, other?: () => void): Promise<void> {
    if (this.offline(error)) return Promise.resolve();
    if (isApiError(error, 404)) {
      this.req++;
      this.status = 'invalid';
    } else if (isApiError(error, 422, 'invite_expired')) {
      this.toExpired();
    } else if (other) other();
    else this.hooks.error?.(failText(error));
    return Promise.resolve();
  }

  private toExpired(): void {
    this.req++;
    this.keyReq++;
    this.expired = true;
    this.loading = false;
    this.step = 1;
    this.pw = this.pw2 = this.otp = '';
    this.dropKey();
    this.mfaLater = false;
    if (this.info) this.info = { ...this.info, expired: true };
  }
}
