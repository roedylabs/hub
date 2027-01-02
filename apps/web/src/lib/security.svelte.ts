/**
 * Account › Security against the API: change password (`PUT auth/password`),
 * add and remove authenticator apps (`auth/totp/devices`), new recovery codes
 * (`POST auth/recovery-codes`), signed-in devices (`auth/sessions`), the
 * passkeys (`auth/passkeys`, flows in `#lib/passkeys.svelte.ts`) and the
 * access tokens (`auth/tokens`, flows in `#lib/access-tokens.svelte.ts`).
 *
 * Whatever changes the sign-in asks for the current password (and a code
 * with an authenticator app) in the page itself; the server checks the
 * password before the code (`api::me::Reauth`). The last app may be removed:
 * multi-factor is then off and the recovery codes are dropped – not while the
 * organization requires multi-factor for the account (`auth/me`
 * `mfa_required`): its Remove is then greyed out, and a 409 `mfa_required`
 * (required meanwhile) closes the prompt with a toast and loads again. Changing the
 * password ends all other sessions. "Sign out" (a device) goes immediately,
 * "Sign out all others" after a confirmation – the hub's toasts have no undo.
 * Errors without a text of their own show the generic error toast.
 *
 * Request sequencing: only the latest load writes state; a load that started
 * before a change confirmed by the server (app added or removed, devices
 * signed out, password changed) is discarded and loads again; late answers to
 * a closed prompt or a left page change nothing. Only one regeneration of the
 * recovery codes is on its way at a time; its codes still show after their
 * form was closed, unless multi-factor was found off in the meantime; a load
 * without apps drops the codes shown.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/security.svelte.ts`; check
 * responses in `#lib/reauth.ts`, time spans in `#lib/ago.ts`) without the
 * kept data of the session (`Kept`), the undo of the toasts, the installed
 * app of a session and the date format setting (the date follows the
 * language); with the credit for the places from GeoIP.
 */
import { SvelteSet } from 'svelte/reactivity';
import { api, failText, fieldsOf, isApiError, Loading, retryAfter, ui, waitText } from '@roedy/ui';
import { AccessTokens, type TokenList } from '#lib/access-tokens.svelte.ts';
import { copyText } from '#lib/clipboard.svelte.ts';
import { downloadCodes } from '#lib/download.ts';
import { FieldErrors, type Say, type Says } from '#lib/field-errors.svelte.ts';
import { Aside, Failure, Retry } from '#lib/load.svelte.ts';
import { formatOtp } from '#lib/login.svelte.ts';
import { badDeviceName } from '#lib/name.ts';
import { m } from '#lib/paraglide/messages.js';
import { PW_RULES, tooLong, type PasswordRuleId } from '#lib/password.ts';
import { placeSources, type PlaceSource } from '#lib/place-source.ts';
import { qrSymbol, type QrSymbol } from '#lib/qr.ts';
import type { LogEntry, LogResponse } from '#lib/own-log.svelte.ts';
import { Passkeys, type PasskeyHost, type PasskeyList } from '#lib/passkeys.svelte.ts';
import { CODE_LENGTH, needsReauth, reauthError, type ReauthError } from '#lib/reauth.ts';
import { settingsFrame } from '#lib/settings-frame.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';

export type ListStatus = 'loading' | 'ready' | 'failed';

/** Authenticator app from `GET auth/totp/devices`. */
export interface TotpDevice {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

/** State of the recovery codes. */
export interface RecoverySummary {
  total: number;
  unused: number;
  created_at: string;
}

/** Response with devices (`api::mfa::overview`); new codes only with the first app and when generating. */
export interface MfaOverview {
  devices: TotpDevice[];
  recovery: RecoverySummary | null;
  recovery_codes?: string[] | null;
}

/** Session from `GET auth/sessions` (`api::sessions::session_json`). */
export interface ListedSession {
  id: string;
  current: boolean;
  /** Browser and system in the account's language, e.g. "Firefox on Linux". */
  device: string;
  device_type: 'desktop' | 'mobile' | 'tablet';
  /** Place at sign-in from GeoIP in the account's language ("Hamburg, Germany"); `null` without. */
  place: string | null;
  /** Shortened IP address ("198.51.x.x"). */
  ip: string | null;
  created_at: string;
  last_seen_at: string;
}

/** The part of `GET auth/me` the page reads. */
interface OwnAccount {
  password_changed_at: string | null;
  /** The organization requires multi-factor authentication for this account. */
  mfa_required?: boolean;
}

/** Started enrolment (`POST auth/totp/devices/enroll`). */
interface Enrollment {
  id: string;
  /** Base32 without spaces. */
  secret: string;
  uri: string;
}

/** Add or remove an app. */
export type TotpMode = 'setup' | 'off';

/** Maximum length of an app's name as in the backend (`MAX_NAME` in `api::mfa`). */
export const MAX_APP_NAME = 64;
/** "Add authenticator app": the focus goes there when an app's tile closes with the app gone, or the setup of one. */
export const APP_ADD_ID = 'st-b-appadd';

export interface SecurityHooks {
  /**
   * The server asks for a fresh sign-in (`reauth_required`): the page sends the user to
   * `/login?reauth=1&next=/hub/account/security`.
   */
  reauth?: () => void;
  /**
   * Moves the focus to the element with this ID once it shows ("Add authenticator app", the passkeys' "Create passkey");
   * with `closed`, after an answer closed the form that had it, unless the user moved on already.
   */
  focus?: (id: string, closed?: boolean) => void;
}

export class SecurityPage {
  status = $state<ListStatus>('loading');
  readonly #failure = new Failure();
  /** Reason the first load failed (text of the card). */
  readonly failure = $derived(this.#failure.text);
  readonly #retry = new Retry();
  /** Skeleton only after 150 ms. */
  loading = new Loading();
  devices = $state<TotpDevice[]>([]);
  recovery = $state<RecoverySummary | null>(null);
  sessions = $state<ListedSession[]>([]);
  /** Whom to credit for the places shown (`place_sources`). */
  placeSources = $state<PlaceSource[]>([]);
  /** Last password change (`GET auth/me`). */
  changedAt = $state<string | null>(null);
  /** The organization requires multi-factor authentication for this account (`GET auth/me`): the last app stays. */
  mfaRequired = $state(false);
  /** Sessions whose sign-out is on its way (hidden). */
  readonly hidden = new SvelteSet<string>();

  /** The app the code of a form comes from (ID); `null`: the one used last. */
  codeApp = $state<string | null>(null);

  // Change password
  /** The form is open in the password's tile. */
  pwOpen = $state(false);
  /** Changed on this page just now: the tile says so. */
  pwNow = $state(false);
  pwCur = $state('');
  pwOtp = $state('');
  pwNew = $state('');
  pwConf = $state('');
  readonly #pwErr = new FieldErrors<'cur' | 'nw' | 'nw2' | 'code'>();
  /** Errors by field: `cur` the current password, `nw` the new one, `nw2` its repetition. */
  readonly pwErr = $derived(this.#pwErr.texts);
  pwBusy = $state(false);

  // Add or remove an authenticator app
  totpMode = $state<TotpMode | null>(null);
  totpTarget = $state<string | null>(null);
  enrollment = $state<Enrollment | null>(null);
  tName = $state('');
  tPw = $state('');
  tCode = $state('');
  readonly #tErr = new FieldErrors<'name' | 'pw' | 'code'>();
  /** Errors by field. */
  readonly tErr = $derived(this.#tErr.texts);
  /** Enrolment restarted in another window or expired: "Start over". */
  tStale = $state(false);
  tBusy = $state(false);
  qr = $derived<QrSymbol | null>(this.enrollment ? qrSymbol(this.enrollment.uri) : null);

  // Recovery codes
  /** Codes just generated, shown only once. */
  codes = $state<string[] | null>(null);
  rcForm = $state(false);
  rcPw = $state('');
  rcCode = $state('');
  readonly #rcErr = new FieldErrors<'pw' | 'code'>();
  readonly rcErr = $derived(this.#rcErr.texts);
  rcBusy = $state(false);
  #rcLocked = $state.raw<Say | null>(null);
  /** Too many wrong codes (429): "Generate" stays greyed out with the wait in its sentence. */
  readonly rcLocked = $derived(this.#rcLocked?.() ?? null);

  /** "Sign out all other devices": the confirmation is open. */
  outAsk = $state(false);
  outBusy = $state(false);

  #seq = 0;
  /** Loading what shows once more has failed. */
  #due = false;
  #enrollSeq = 0;
  #rcSeq = 0;
  /**
   * Counts the times multi-factor was found off (`#mfaOff`): a regeneration that started before cannot have committed
   * after it (the server answers 409 `mfa_disabled`), so its overview and codes are out of date. Separate from
   * `#rcSeq`, which closing the form also advances.
   */
  #offSeq = 0;
  /** Ends the lock of "Generate" (`rcLocked`) when the server's wait is over. */
  #rcUnlock: ReturnType<typeof setTimeout> | undefined;
  /** Counts changes confirmed by the server: a load that started before one does not apply. */
  #changes = 0;
  #disposed = false;
  readonly #hooks: SecurityHooks;

  /** The passkeys' list and forms. */
  readonly passkeys: Passkeys;
  /** The access tokens' list and forms. */
  readonly tokens: AccessTokens;

  constructor(hooks: SecurityHooks = {}, passkeysSupported?: boolean) {
    this.#hooks = hooks;
    const host: PasskeyHost = {
      mfa: () => this.mfa,
      codeAppBody: () => this.#codeAppBody(),
      codeAppName: () => this.#codeAppName(),
      changed: () => {
        this.#changes++;
        void this.#activity.load();
      },
      reload: () => void this.load(),
      unexpected: (error) => this.#unexpected(error),
      focus: (...to) => hooks.focus?.(...to),
    };
    this.passkeys = new Passkeys(host, passkeysSupported);
    this.tokens = new AccessTokens(host);
  }

  get mfa(): boolean {
    return this.devices.length > 0;
  }

  /** The app a code is expected from: the chosen one, otherwise the one used last. */
  get codeAppId(): string | null {
    if (this.codeApp && this.devices.some((d) => d.id === this.codeApp)) return this.codeApp;
    const last = [...this.devices].sort((a, b) => (b.last_used_at ?? '').localeCompare(a.last_used_at ?? ''))[0];
    return last?.id ?? null;
  }

  /** Name of the app a wrong code was checked against. */
  #codeAppName(): string {
    return this.devices.find((d) => d.id === this.codeAppId)?.name ?? '';
  }

  /** `code_app` for a request that checks a code. */
  #codeAppBody(): { code_app?: string } {
    const id = this.codeAppId;
    return id ? { code_app: id } : {};
  }

  /** A wrong code names the app it was checked against (`name`: the app chosen when the request started). */
  #sayCode(reauth: ReauthError, error: unknown, name: string): Say {
    return isApiError(error, 422, 'invalid_code') && name ? () => m.sec_code_wrong_app({ name }) : reauth.say;
  }

  /**
   * Loads apps, codes, devices, the last password change, passkeys and access tokens; after the first load the page
   * stays as it is on an error, and with `quiet` nothing says so.
   */
  async load(quiet = false): Promise<void> {
    const seq = ++this.#seq;
    this.#due = false;
    const changes = this.#changes;
    const keysMark = this.passkeys.mark();
    const tokensMark = this.tokens.mark();
    try {
      const [mfa, list, me, keys, tokens] = await this.loading.run(
        Promise.all([
          api<MfaOverview>('GET', 'auth/totp/devices'),
          api<{ sessions: ListedSession[]; place_sources?: unknown }>('GET', 'auth/sessions'),
          api<OwnAccount>('GET', 'auth/me'),
          api<PasskeyList>('GET', 'auth/passkeys'),
          api<TokenList>('GET', 'auth/tokens'),
        ]),
      );
      if (seq !== this.#seq || this.#disposed) return;
      // Changed in the meantime: the response is older, so load again.
      if (changes !== this.#changes) {
        void this.load(quiet);
        return;
      }
      this.devices = mfa.devices;
      this.recovery = mfa.recovery;
      // Multi-factor switched off in the meantime (another tab): the codes shown no longer work.
      if (!this.mfa) this.#mfaOff();
      this.sessions = list.sessions;
      this.placeSources = placeSources(list.place_sources);
      this.changedAt = me.password_changed_at ?? null;
      this.passkeys.loaded(keys.passkeys, keysMark);
      this.tokens.loaded(tokens.tokens, tokensMark);
      this.mfaRequired = me.mfa_required === true;
      // Required meanwhile while the last app's removal is being confirmed: it can no longer be removed.
      if (this.mfaRequired && this.totpMode === 'off' && this.devices.length === 1) this.cancelTotp();
      this.status = 'ready';
      void this.#activity.load();
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      if (isApiError(error, 401)) void session.refreshUser().catch(() => {});
      if (this.status !== 'ready') {
        this.#failure.error = error;
        this.status = 'failed';
        return;
      }
      this.#due = true;
      if (!quiet && !isApiError(error, 401)) ui.toasts.error(failText(error, m.security_list_failed()));
    }
  }

  /** The failed card's "Try again" is waiting for the answer: the card stays until then. */
  get retrying(): boolean {
    return this.status === 'failed' && this.#retry.running;
  }

  /** "Try again" of the card. */
  async retry(): Promise<void> {
    await this.#retry.run(
      () => this.load(),
      () => this.status === 'failed',
    );
  }

  /**
   * The connection is back (`network.onReturn`): what failed to load does so by itself, the page, also once more, or
   * beside it.
   */
  reload(): void {
    if (this.status === 'failed') void this.retry();
    else if (this.#due) void this.load(true);
    else this.#activity.again();
  }

  /** Leave the page: late responses change nothing any more. */
  dispose(): void {
    this.#disposed = true;
    this.passkeys.dispose();
    this.tokens.dispose();
    this.#activity.dispose();
    clearTimeout(this.#rcUnlock);
    this.#seq++;
    this.#enrollSeq++;
    this.#rcSeq++;
  }

  // ---- Change password ----

  /** Counts the password forms opened and closed: a late answer touches only the form it was sent from. */
  #pwForm = 0;

  openPassword(): void {
    this.#pwForm++;
    this.pwOpen = true;
    this.#pwErr.show({});
  }

  cancelPassword(): void {
    this.#pwForm++;
    this.pwOpen = false;
    this.pwCur = this.pwNew = this.pwConf = this.pwOtp = '';
    this.#pwErr.show({});
  }

  setPw(field: 'pwCur' | 'pwNew' | 'pwConf', value: string): void {
    this[field] = value;
    const key = ({ pwCur: 'cur', pwNew: 'nw', pwConf: 'nw2' } as const)[field];
    this.#pwErr.clear(key);
  }

  setPwOtp(value: string): void {
    this.pwOtp = formatOtp(value);
    this.#pwErr.clear('code');
  }

  async changePassword(): Promise<void> {
    if (this.pwBusy) return;
    const errors: Says<'cur' | 'nw' | 'nw2' | 'code'> = {};
    const broken = PW_RULES.find((rule) => !rule.test(this.pwNew));
    if (broken) errors.nw = m.sec_pw_rules;
    else if (tooLong(this.pwNew)) errors.nw = m.password_too_long;
    else if (this.pwNew !== this.pwConf) errors.nw2 = m.sec_pw_mismatch;
    if (!this.pwCur) errors.cur = m.sec_pw_empty;
    const mfa = this.mfa;
    if (mfa && this.pwOtp.length !== CODE_LENGTH) errors.code = m.sec_code_empty;
    if (Object.keys(errors).length) {
      this.#pwErr.show(errors);
      return;
    }
    this.pwBusy = true;
    const appName = this.#codeAppName();
    const form = this.#pwForm;
    try {
      const body = {
        current_password: this.pwCur,
        new_password: this.pwNew,
        ...(mfa ? { code: this.pwOtp, ...this.#codeAppBody() } : {}),
      };
      const res = await api<{ password_changed_at: string; sessions_ended: number }>('PUT', 'auth/password', body);
      if (this.#disposed) return;
      // The form it was sent from closes; one opened again meanwhile keeps its inputs.
      if (form === this.#pwForm) this.cancelPassword();
      this.pwNow = true;
      // All other sessions are ended (`sessions_ended`), open links from mails discarded.
      this.#changes++;
      this.sessions = this.sessions.filter((s) => s.current);
      this.changedAt = res.password_changed_at;
      ui.toasts.show(m.sec_pw_done(), 'ti-key');
      void this.#activity.load();
    } catch (error) {
      if (this.#disposed) return;
      if (form === this.#pwForm) this.#passwordFailed(error, appName);
      // A form opened again keeps its inputs, but a lost session still shows.
      else if (isApiError(error, 401)) void session.refreshUser().catch(() => {});
    } finally {
      this.pwBusy = false;
    }
  }

  #passwordFailed(error: unknown, appName: string): void {
    const reauth = reauthError(error, false, 'current_password');
    if (reauth) {
      if (reauth.clear === 'password') {
        this.pwCur = '';
        this.#pwErr.show({ cur: m.sec_pw_wrong });
      } else if (reauth.clear === 'code') {
        this.pwOtp = '';
        this.#pwErr.show({ code: this.#sayCode(reauth, error, appName) });
        // Too many attempts: under the code field, or without multi-factor under the password.
      } else this.#pwErr.show(this.mfa ? { code: reauth.say } : { cur: reauth.say });
      // Multi-factor switched on in the meantime (another tab): reload, then the code field appears.
      if (!this.mfa && isApiError(error, 422, 'invalid') && fieldsOf(error).code) void this.load();
      return;
    }
    if (isApiError(error, 422, 'invalid')) {
      const field = fieldsOf(error).new_password;
      if (field?.code === 'too_long') {
        this.#pwErr.show({ nw: m.password_too_long });
        return;
      }
      const rules = Array.isArray(field?.rules) ? (field.rules as PasswordRuleId[]) : [];
      if (PW_RULES.some((rule) => rules.includes(rule.id))) {
        this.#pwErr.show({ nw: m.sec_pw_rules });
        return;
      }
    }
    this.#unexpected(error);
  }

  // ---- Authenticator apps ----

  /** "Add authenticator app": new secret from the server, then QR code and key. */
  async addApp(): Promise<void> {
    this.cancelTotp();
    this.totpMode = 'setup';
    const seq = this.#enrollSeq;
    try {
      const res = await api<Enrollment>('POST', 'auth/totp/devices/enroll');
      if (seq === this.#enrollSeq) this.enrollment = res;
    } catch (error) {
      if (seq !== this.#enrollSeq) return;
      this.cancelTotp();
      this.#hooks.focus?.(APP_ADD_ID, true);
      this.#unexpected(error);
    }
  }

  /** Trash can of an app: ask for password and code to remove it. */
  askRemove(id: string): void {
    this.cancelTotp();
    this.totpMode = 'off';
    this.totpTarget = id;
  }

  /** "Start over" after a replaced enrolment: new secret, name and password stay. */
  restartApp(): void {
    const { tName, tPw } = this;
    void this.addApp();
    this.tName = tName;
    this.tPw = tPw;
  }

  cancelTotp(): void {
    this.#enrollSeq++;
    this.tBusy = false;
    this.totpMode = null;
    this.totpTarget = null;
    this.enrollment = null;
    this.tName = '';
    this.tPw = '';
    this.tCode = '';
    this.#tErr.show({});
    this.tStale = false;
  }

  setTName(value: string): void {
    this.tName = value;
    this.#tErr.clear('name');
  }

  setTPw(value: string): void {
    this.tPw = value;
    this.#tErr.clear('pw');
  }

  setTCode(value: string): void {
    this.tCode = formatOtp(value);
    this.#tErr.clear('code');
  }

  /** "Add" or "Remove". */
  async confirmTotp(): Promise<void> {
    const mode = this.totpMode;
    if (!mode || this.tBusy || this.tStale) return;
    const errors: Says<'name' | 'pw' | 'code'> = {};
    // The name comes first, before password and code; nothing is sent.
    if (mode === 'setup' && !this.tName.trim()) errors.name = m.sec_add_name_err;
    else if (mode === 'setup' && badDeviceName(this.tName)) errors.name = m.error_name_invalid;
    if (!this.tPw) errors.pw = m.sec_pw_empty;
    if (this.tCode.length !== CODE_LENGTH) errors.code = m.sec_code_empty;
    if (Object.keys(errors).length) {
      this.#tErr.show(errors);
      return;
    }
    if (mode === 'setup') await this.#confirmApp();
    else await this.#removeApp();
  }

  async #confirmApp(): Promise<void> {
    const enrollment = this.enrollment;
    if (!enrollment) return;
    const name = this.tName.trim();
    // Responses only apply to this prompt; closed in the meantime or another one open: fields stay.
    const seq = this.#enrollSeq;
    this.tBusy = true;
    try {
      const user = session.user?.id;
      const res = await api<MfaOverview>('POST', 'auth/totp/devices/confirm', {
        id: enrollment.id,
        ...(name ? { name } : {}),
        password: this.tPw,
        code: this.tCode,
      });
      this.#hintsChanged(user);
      if (this.#disposed) return;
      this.#applyMfa(res);
      const added = res.devices.find((d) => d.id === enrollment.id)?.name ?? name;
      this.fresh.add(enrollment.id);
      const open = seq === this.#enrollSeq;
      if (open) this.cancelTotp();
      // The codes exist only now, with the first device – even if the prompt is closed in the meantime. Their list takes
      // the focus.
      if (res.recovery_codes?.length) this.#showCodes(res.recovery_codes);
      else if (open) this.#hooks.focus?.(APP_ADD_ID, true);
      ui.toasts.show(m.sec_add_done({ name: added }), 'ti-shield-check');
      void this.#activity.load();
    } catch (error) {
      if (seq !== this.#enrollSeq) return;
      const reauth = reauthError(error, true);
      if (reauth) {
        if (reauth.clear === 'password') this.tPw = '';
        if (reauth.clear === 'code') this.tCode = '';
        this.#tErr.show(
          reauth.clear === 'password'
            ? { pw: m.sec_pw_wrong }
            : { code: isApiError(error, 422, 'invalid_code') ? m.sec_code_wrong_new : reauth.say },
        );
        return;
      }
      // Enrolment replaced in the meantime (second tab) or expired: "Start over"; the code is moot.
      if (isApiError(error, 404)) {
        this.tStale = true;
        this.tCode = '';
        return;
      }
      const field = isApiError(error, 422, 'invalid') ? fieldsOf(error).name : undefined;
      if (field) {
        this.#tErr.show({ name: field.code === 'too_long' ? m.error_name_long : m.error_name_invalid });
        return;
      }
      this.#unexpected(error);
    } finally {
      if (seq === this.#enrollSeq) this.tBusy = false;
    }
  }

  async #removeApp(): Promise<void> {
    const id = this.totpTarget;
    const target = this.devices.find((d) => d.id === id);
    if (!id || !target) return;
    const seq = this.#enrollSeq;
    this.tBusy = true;
    const appName = this.#codeAppName();
    try {
      const user = session.user?.id;
      const res = await api<MfaOverview>('DELETE', `auth/totp/devices/${encodeURIComponent(id)}`, {
        password: this.tPw,
        code: this.tCode,
        ...this.#codeAppBody(),
      });
      this.#hintsChanged(user);
      if (this.#disposed) return;
      this.#applyMfa(res);
      if (seq === this.#enrollSeq) this.cancelTotp();
      if (res.devices.length === 0) this.#mfaOff();
      ui.toasts.show(m.sec_rm_done({ name: target.name }), 'ti-trash');
      void this.#activity.load();
    } catch (error) {
      if (seq !== this.#enrollSeq) return;
      const reauth = reauthError(error);
      if (reauth) {
        if (reauth.clear === 'password') this.tPw = '';
        if (reauth.clear === 'code') this.tCode = '';
        this.#tErr.show(
          reauth.clear === 'password' ? { pw: m.sec_pw_wrong } : { code: this.#sayCode(reauth, error, appName) },
        );
        return;
      }
      if (isApiError(error, 404)) {
        // Already removed (another tab): reload the list.
        this.cancelTotp();
        void this.load();
        return;
      }
      if (isApiError(error, 409, 'mfa_required')) {
        // Required meanwhile (or another app removed in another tab): the last app stays; the page shows why.
        this.cancelTotp();
        this.mfaRequired = true;
        ui.toasts.error(m.sec_req_rm());
        void this.load();
        return;
      }
      this.#unexpected(error);
    } finally {
      if (seq === this.#enrollSeq) this.tBusy = false;
    }
  }

  async copySecret(): Promise<void> {
    if (this.enrollment && (await copyText(this.enrollment.secret))) ui.toasts.show(m.sec_key_copied(), 'ti-copy');
  }

  // ---- Recovery codes ----

  openRegen(): void {
    this.cancelRegen();
    this.rcForm = true;
    this.codes = null;
  }

  /** Closes the form; a regeneration on its way continues (`rcBusy` stays until it answers). */
  cancelRegen(): void {
    this.#rcSeq++;
    this.rcForm = false;
    this.rcPw = '';
    this.rcCode = '';
    this.#rcErr.show({});
  }

  setRcPw(value: string): void {
    this.rcPw = value;
    this.#rcErr.clear('pw');
  }

  setRcCode(value: string): void {
    this.rcCode = formatOtp(value);
    this.#rcErr.clear('code');
  }

  /**
   * "Generate new codes". Only one regeneration of this page is on its way at a time – closing the form does not end
   * it, and a form opened again waits for it (`rcBusy`) – so the server generates this page's sets in the order of
   * the answers and the latest answer is the valid set. (`recovery.created_at` is a wall-clock stamp: equal or going
   * backwards, it cannot order two sets.)
   */
  async regenerate(): Promise<void> {
    if (!this.rcForm || this.rcBusy || this.rcLocked) return;
    const errors: Says<'pw' | 'code'> = {};
    if (!this.rcPw) errors.pw = m.sec_pw_empty;
    if (this.rcCode.length !== CODE_LENGTH) errors.code = m.sec_code_empty;
    if (Object.keys(errors).length) {
      this.#rcErr.show(errors);
      return;
    }
    const seq = this.#rcSeq;
    const off = this.#offSeq;
    this.rcBusy = true;
    const appName = this.#codeAppName();
    try {
      const user = session.user?.id;
      const res = await api<MfaOverview>('POST', 'auth/recovery-codes', {
        password: this.rcPw,
        code: this.rcCode,
        ...this.#codeAppBody(),
      });
      this.#hintsChanged(user);
      if (this.#disposed) return;
      // Multi-factor was switched off in the meantime (another tab, or the last app removed here): the set was
      // generated before, its codes no longer work and the overview shown is newer.
      if (off !== this.#offSeq) return;
      this.#applyMfa(res);
      // The old codes no longer work: show the new ones even if the form was closed in the meantime; a form opened
      // again while they were on their way has its codes now and closes.
      this.cancelRegen();
      if (res.recovery_codes?.length) this.#showCodes(res.recovery_codes);
      this.codesNow = true;
      ui.toasts.show(m.sec_codes_done(), 'ti-lifebuoy');
      void this.#activity.load();
    } catch (error) {
      if (seq !== this.#rcSeq) return;
      if (isApiError(error, 429)) {
        // Too many wrong codes: "Generate" waits, the sentence names how long.
        const wait = retryAfter(error, 900);
        this.#rcLocked = () => m.sec_codes_locked({ wait: waitText(wait) });
        // When the wait is over, "Generate" works again.
        clearTimeout(this.#rcUnlock);
        this.#rcUnlock = setTimeout(() => (this.#rcLocked = null), wait * 1000);
        return;
      }
      const reauth = reauthError(error);
      if (reauth) {
        if (reauth.clear === 'password') this.rcPw = '';
        if (reauth.clear === 'code') this.rcCode = '';
        this.#rcErr.show(
          reauth.clear === 'password' ? { pw: m.sec_pw_wrong } : { code: this.#sayCode(reauth, error, appName) },
        );
        return;
      }
      if (isApiError(error, 409, 'mfa_disabled')) {
        // The last app was removed in the meantime (another tab).
        this.cancelRegen();
        void this.load();
        return;
      }
      this.#unexpected(error);
    } finally {
      this.rcBusy = false;
    }
  }

  async copyCodes(): Promise<void> {
    if (this.codes && (await copyText(this.codes.join('\n')))) ui.toasts.show(m.sec_codes_copied(), 'ti-copy');
  }

  /** Offers the codes as a file; the toast names it ("recovery-codes.txt downloaded"). */
  downloadCodes(): void {
    if (this.codes && downloadCodes(session.appName, session.user?.email ?? '', this.codes)) {
      ui.toasts.show(m.sec_codes_downloaded({ file: m.codes_file_name() }), 'ti-download');
    }
  }

  doneCodes(): void {
    this.codes = null;
  }

  // ---- Signed-in devices ----

  /** "Sign out" of another device: hidden at once, back if the server rejects it. */
  async revoke(id: string): Promise<void> {
    if (this.hidden.has(id)) return;
    const target = this.sessions.find((s) => s.id === id);
    // The own session is not signed out here (that is "Sign out" in the account menu).
    if (!target || target.current) return;
    this.hidden.add(id);
    try {
      try {
        await api('DELETE', `auth/sessions/${encodeURIComponent(id)}`);
      } catch (error) {
        // Already ended or expired.
        if (!isApiError(error, 404)) throw error;
      }
      if (this.#disposed) return;
      this.#changes++;
      this.sessions = this.sessions.filter((s) => s.id !== id);
      this.hidden.delete(id);
      ui.toasts.show(m.sec_out_one({ name: target.device }), 'ti-logout');
      void this.#activity.load();
    } catch (error) {
      if (this.#disposed) return;
      this.hidden.delete(id);
      this.#sessionsFailed(error, m.security_session_failed());
    }
  }

  /** "Sign out all others": asks first, as the toasts have no undo. */
  askRevokeOthers(): void {
    if (!this.sessions.some((s) => !s.current && !this.hidden.has(s.id))) return;
    this.outAsk = true;
  }

  async revokeOthers(): Promise<void> {
    const ids = this.sessions.filter((s) => !s.current && !this.hidden.has(s.id)).map((s) => s.id);
    if (ids.length === 0 || this.outBusy) return;
    this.outBusy = true;
    for (const id of ids) this.hidden.add(id);
    try {
      await api('POST', 'auth/sessions/revoke-others');
      if (this.#disposed) return;
      this.#changes++;
      this.sessions = this.sessions.filter((s) => s.current);
      for (const id of ids) this.hidden.delete(id);
      this.outAsk = false;
      ui.toasts.show(m.devices_out_done(), 'ti-logout');
      void this.#activity.load();
    } catch (error) {
      if (this.#disposed) return;
      for (const id of ids) this.hidden.delete(id);
      this.outAsk = false;
      this.#sessionsFailed(error, m.devices_out_failed());
    } finally {
      this.outBusy = false;
    }
  }

  // ---- Recent activity ----

  /** The newest sign-ins and changes to the security, from the own log (`GET auth/log`). */
  readonly #activity = new Aside(async () => {
    const { entries } = await api<LogResponse>('GET', 'auth/log');
    return entries.filter((e) => e.cat === 'in' || e.cat === 'sec').slice(0, 4);
  });

  /** `null` until known. One that fails to load leaves the card as it is: the log itself reports its errors. */
  get activity(): LogEntry[] | null {
    return this.#activity.last;
  }

  #sessionsFailed(error: unknown, text: string): void {
    this.#unexpected(error, text);
    if (!isApiError(error, 401)) void this.load();
  }

  // ---- internal ----

  /** Apps and codes after a change confirmed by the server. */
  #applyMfa(res: MfaOverview): void {
    this.#changes++;
    this.devices = res.devices;
    this.recovery = res.recovery;
  }

  /**
   * After a change of apps or codes the server confirmed: the settings' sidebar loads its hints again – also when
   * this page was left in the meantime, as long as the same account is signed in.
   */
  #hintsChanged(user: string | undefined): void {
    if (user && session.user?.id === user) void settingsFrame.load();
  }

  /** Multi-factor is off: the codes are dropped; changing the password no longer needs a code. */
  #mfaOff(): void {
    this.#offSeq++;
    this.codes = null;
    this.cancelRegen();
    this.pwOtp = '';
  }

  /** New codes generated on this page just now: the tile says so. */
  codesNow = $state(false);
  /** Apps added on this page just now: "Added just now". */
  readonly fresh = new SvelteSet<string>();

  #showCodes(codes: string[]): void {
    this.codes = codes;
    this.rcForm = false;
  }

  /**
   * Error toast; without a session the account reloads (the layout then shows the sign-in), a fresh sign-in asked
   * for by the server leads to it, too many requests name the wait.
   */
  #unexpected(error: unknown, text: string = m.error_act()): void {
    if (isApiError(error, 401)) void session.refreshUser().catch(() => {});
    else if (needsReauth(error)) this.#hooks.reauth?.();
    else if (isApiError(error, 429)) ui.toasts.error(m.error_limit({ wait: waitText(retryAfter(error)) }));
    else ui.toasts.error(failText(error, text));
  }
}
