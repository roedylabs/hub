/**
 * The passkeys under Settings › Security (canvas "Settings › Account",
 * artboard "Security", card "Passkeys") against the API of `api::passkeys`:
 * the list (`GET auth/passkeys`, loaded with the page), "Add passkey" and
 * removing one.
 *
 * Adding: name, password and – while an authenticator app is set up – its
 * code (`POST auth/passkeys/options`), then the browser asks for fingerprint,
 * face or device PIN (`navigator.credentials.create`, `#lib/webauthn.ts`),
 * then the answer is stored (`POST auth/passkeys`). Closing the browser's
 * dialog says nothing, the focus goes back to "Create passkey"; a passkey the
 * authenticator already holds, or one the server refuses, says so under the
 * fields. Without WebAuthn in the browser "Add passkey" is greyed out; the
 * passkeys shown can still be removed. Removing asks for the password (and
 * the code) inside the passkey's tile.
 *
 * A passkey is a sign-in of its own besides password and app: it neither
 * replaces them nor turns multi-factor on. There is no renaming.
 *
 * Request sequencing as for the apps (`#lib/security.svelte.ts`): answers to a
 * form closed or opened again in the meantime only update the list. An add
 * or removal whose request overlapped another one (a form closed while its
 * request runs, then another change) reads the list again instead of setting
 * it from its answer: the server may have handled them in either order, so
 * its list may miss the other change. That read is the passkeys' own, apart
 * from the page's other reads, and a list set after it started wins.
 */
import { SvelteSet } from 'svelte/reactivity';
import { api, fieldsOf, isApiError, ui } from '@roedy/ui';
import { formatOtp } from '#lib/login.svelte.ts';
import { badDeviceName } from '#lib/name.ts';
import { m } from '#lib/paraglide/messages.js';
import { CODE_LENGTH, reauthError, type ReauthError } from '#lib/reauth.ts';
import type { FieldErrors } from '#lib/security.svelte.ts';
import { createPasskey, PasskeyError, passkeysSupported } from '#lib/webauthn.ts';

/** A passkey from `GET auth/passkeys`. */
export interface Passkey {
  id: string;
  name: string;
  /** The password manager or platform that holds it, known by its AAGUID ("Google Password Manager"); `null` without. */
  provider: string | null;
  /** Backed up there (backup eligible): usable on the user's other devices. */
  synced: boolean;
  created_at: string;
  last_used_at: string | null;
}

/** The answer of `GET auth/passkeys`, `POST auth/passkeys` (with `id`, the new one) and `DELETE auth/passkeys/:id`. */
export interface PasskeyList {
  passkeys: Passkey[];
  id?: string;
}

/** Where a passkey lives: its password manager, otherwise synced or on one device only. */
export function passkeyWhere(p: Passkey): string {
  return p.provider ?? (p.synced ? m.pk_synced() : m.pk_one_device());
}

/** What the page lends the passkeys: multi-factor, the code's app and the handling of other errors. */
export interface PasskeyHost {
  /** An authenticator app is set up: the forms ask for its code. */
  mfa(): boolean;
  /** `code_app` for a request that checks a code. */
  codeAppBody(): { code_app?: string };
  /** Name of the app a wrong code was checked against. */
  codeAppName(): string;
  /** A change confirmed by the server: loads started before it are discarded, the activity reloads. */
  changed(): void;
  /** Loads the page again (multi-factor switched on elsewhere). */
  reload(): void;
  /** Error toast, a lost session or a fresh sign-in. */
  unexpected(error: unknown): void;
  /** Moves the focus to the element with this ID once it shows. */
  focus(id: string): void;
}

/** "Create passkey": the focus goes back there when the browser's dialog is closed. */
export const CREATE_ID = 'st-b-pkcreate';
/** "Add passkey": the focus goes back there when the form closes. */
export const ADD_ID = 'st-b-pkadd';

export class Passkeys {
  list = $state<Passkey[]>([]);
  /** Added on this page just now: "Added just now". */
  readonly fresh = new SvelteSet<string>();
  /** The browser can create passkeys; otherwise "Add passkey" is greyed out. */
  readonly supported: boolean;

  // Add
  open = $state(false);
  name = $state('');
  pw = $state('');
  code = $state('');
  /** Errors by field: `name`, `pw`, `code`. */
  err = $state<FieldErrors>({});
  /** What went wrong in the browser or the server's check, under the fields. */
  msg = $state<string | null>(null);
  busy = $state(false);

  // Remove
  /** The passkey whose removal is asked for. */
  rm = $state<string | null>(null);
  rmPw = $state('');
  rmCode = $state('');
  rmErr = $state<FieldErrors>({});
  rmBusy = $state(false);

  /** Counts the add forms opened and closed: a late answer touches only the form it was sent from. */
  #form = 0;
  #rmForm = 0;
  /** Counts the changes in password and code (and the forms): options asked for with older inputs are not kept. */
  #inputs = 0;
  /** The adds and removals in flight: one that overlapped another does not set the list from its answer. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, nothing renders it
  readonly #inFlight = new Set<{ overlapped: boolean }>();
  /**
   * Counts the list's own reads and the lists set from an answer: a read overtaken by a newer list does not apply, the
   * page's load included (`mark`, `loaded`).
   */
  #listSeq = 0;
  /** Ends the browser's dialog when the form closes or the page is left. */
  #abort: AbortController | null = null;
  /**
   * The server's options after the browser's dialog was closed: trying again uses them while their challenge is
   * valid, as the code was used up by the check. Gone once the inputs change or an answer was sent.
   */
  #options: { publicKey: PublicKeyCredentialCreationOptionsJSON; until: number } | null = null;
  #disposed = false;
  readonly #host: PasskeyHost;

  constructor(host: PasskeyHost, supported = passkeysSupported()) {
    this.#host = host;
    this.supported = supported;
  }

  dispose(): void {
    this.#disposed = true;
    this.#form++;
    this.#rmForm++;
    this.#abort?.abort();
  }

  /** "Add passkey": the form opens in its tile. */
  openAdd(): void {
    if (!this.supported) return;
    this.cancelRemove();
    this.cancelAdd();
    this.open = true;
  }

  cancelAdd(): void {
    this.#form++;
    this.#abort?.abort();
    this.#abort = null;
    this.open = false;
    this.busy = false;
    this.#inputs++;
    this.#options = null;
    this.name = this.pw = this.code = '';
    this.err = {};
    this.msg = null;
  }

  setName(value: string): void {
    this.name = value;
    this.msg = null;
    if (this.err.name) this.err = { ...this.err, name: undefined };
  }

  setPw(value: string): void {
    this.pw = value;
    this.#inputs++;
    this.#options = null;
    this.msg = null;
    if (this.err.pw) this.err = { ...this.err, pw: undefined };
  }

  setCode(value: string): void {
    this.code = formatOtp(value);
    this.#inputs++;
    this.#options = null;
    this.msg = null;
    if (this.err.code) this.err = { ...this.err, code: undefined };
  }

  /** "Create passkey": password (and code), then the browser, then the server stores it. */
  async add(): Promise<void> {
    if (!this.open || this.busy) return;
    const mfa = this.#host.mfa();
    const errors: FieldErrors = {};
    // The name comes first, before password and code; nothing is sent.
    if (!this.name.trim()) errors.name = m.sec_add_name_err();
    else if (badDeviceName(this.name)) errors.name = m.error_name_invalid();
    if (!this.pw) errors.pw = m.sec_pw_empty();
    if (mfa && this.code.length !== CODE_LENGTH) errors.code = m.sec_code_empty();
    if (Object.keys(errors).length) {
      this.err = errors;
      return;
    }
    const form = this.#form;
    const name = this.name.trim();
    const appName = this.#host.codeAppName();
    this.busy = true;
    this.msg = null;
    try {
      const publicKey = await this.#creationOptions(mfa);
      if (form !== this.#form || this.#disposed) return;
      const abort = new AbortController();
      this.#abort = abort;
      const credential = await createPasskey(publicKey, abort.signal);
      if (form !== this.#form || this.#disposed) return;
      // The challenge is used up by the answer, whatever the server says.
      this.#options = null;
      const { res, overlapped } = await this.#change(() =>
        api<PasskeyList>('POST', 'auth/passkeys', { credential, name }),
      );
      if (this.#disposed) return;
      this.#applyList(res, overlapped);
      if (res.id) this.fresh.add(res.id);
      if (form === this.#form) {
        this.cancelAdd();
        this.#host.focus(ADD_ID);
      }
      const added = res.passkeys.find((p) => p.id === res.id)?.name ?? name;
      ui.toasts.show(m.pk_done({ name: added }), 'ti-lock-check');
    } catch (error) {
      if (form !== this.#form || this.#disposed) return;
      this.#addFailed(error, mfa, appName);
    } finally {
      if (form === this.#form) {
        this.busy = false;
        this.#abort = null;
      }
    }
  }

  /** The options for the browser: those kept from the last try while valid, otherwise after password (and code). */
  async #creationOptions(mfa: boolean): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const kept = this.#options;
    if (kept && Date.now() < kept.until) return kept.publicKey;
    this.#options = null;
    const form = this.#form;
    const inputs = this.#inputs;
    // The challenge may be up to the request's duration older than its answer.
    const sent = Date.now();
    const { publicKey } = await api<{ publicKey: PublicKeyCredentialCreationOptionsJSON }>(
      'POST',
      'auth/passkeys/options',
      { password: this.pw, ...(mfa ? { code: this.code, ...this.#host.codeAppBody() } : {}) },
    );
    // Kept only for the inputs they were asked with; a margin before the server's timeout (five minutes), for the
    // browser's dialog.
    if (form === this.#form && inputs === this.#inputs) {
      this.#options = { publicKey, until: sent + (publicKey.timeout ?? 300_000) - 60_000 };
    }
    return publicKey;
  }

  /** Sends an add or removal and tells whether another one was in flight at the same time. */
  async #change(request: () => Promise<PasskeyList>): Promise<{ res: PasskeyList; overlapped: boolean }> {
    const change = { overlapped: this.#inFlight.size > 0 };
    for (const other of this.#inFlight) other.overlapped = true;
    this.#inFlight.add(change);
    try {
      const res = await request();
      return { res, overlapped: change.overlapped };
    } finally {
      this.#inFlight.delete(change);
    }
  }

  /** The list after a change confirmed by the server; after overlapping changes the page loads again. */
  #applyList(res: PasskeyList, overlapped: boolean): void {
    this.#host.changed();
    if (overlapped) {
      void this.#reloadList();
    } else {
      this.#listSeq++;
      this.list = res.passkeys;
    }
  }

  /** Taken by the page's load before it reads: `loaded` then sets its list only if no newer one came since. */
  mark(): number {
    return this.#listSeq;
  }

  /** The list from the page's load, unless the passkeys read or set a newer one after `mark`; older reads then yield. */
  loaded(list: Passkey[], mark: number): void {
    if (mark !== this.#listSeq) return;
    this.#listSeq++;
    this.list = list;
  }

  /** Reads the list again (`GET auth/passkeys`), apart from the page's other reads. */
  async #reloadList(): Promise<void> {
    const seq = ++this.#listSeq;
    try {
      const res = await api<PasskeyList>('GET', 'auth/passkeys');
      if (seq !== this.#listSeq || this.#disposed) return;
      this.list = res.passkeys;
    } catch (error) {
      if (seq !== this.#listSeq || this.#disposed) return;
      this.#host.unexpected(error);
    }
  }

  #addFailed(error: unknown, mfa: boolean, appName: string): void {
    if (error instanceof PasskeyError) {
      // Closed or timed out: nothing to say, the user may try again.
      if (error.failure === 'cancelled') this.#host.focus(CREATE_ID);
      else this.msg = error.failure === 'exists' ? m.pk_exists() : m.pk_failed();
      return;
    }
    if (this.#reauthFailed(error, mfa, appName, 'add')) return;
    if (isApiError(error, 409, 'passkey_exists')) {
      this.msg = m.pk_exists();
      return;
    }
    // The answer doesn't check out, or its challenge expired (five minutes) or belongs to another session.
    if (isApiError(error, 422, 'passkey_invalid')) {
      this.msg = m.pk_failed();
      return;
    }
    const field = isApiError(error, 422, 'invalid') ? fieldsOf(error).name : undefined;
    if (field) {
      this.err = { name: field.code === 'too_long' ? m.error_name_long() : m.error_name_invalid() };
      return;
    }
    this.#host.unexpected(error);
  }

  /**
   * A response to password or code: the field it concerns shows it. An app set up in the meantime (another tab) asks
   * for its code: the page loads again, then the code field shows.
   */
  #reauthFailed(error: unknown, mfa: boolean, appName: string, form: 'add' | 'rm'): boolean {
    const reauth = reauthError(error);
    if (!reauth) return false;
    const errors = this.#reauthErrors(reauth, error, mfa, appName);
    if (form === 'add') {
      if (reauth.clear === 'password') this.pw = '';
      if (reauth.clear === 'code') this.code = '';
      this.err = errors;
    } else {
      if (reauth.clear === 'password') this.rmPw = '';
      if (reauth.clear === 'code') this.rmCode = '';
      this.rmErr = errors;
    }
    if (!mfa && isApiError(error, 422, 'invalid') && fieldsOf(error).code) this.#host.reload();
    return true;
  }

  #reauthErrors(reauth: ReauthError, error: unknown, mfa: boolean, appName: string): FieldErrors {
    if (reauth.clear === 'password') return { pw: m.sec_pw_wrong() };
    // A code was asked for but none sent: the app is new on this page.
    if (!mfa && isApiError(error, 422, 'invalid') && fieldsOf(error).code) return { code: m.sec_code_empty() };
    if (reauth.clear === 'code') {
      return {
        code: isApiError(error, 422, 'invalid_code') && appName ? m.sec_code_wrong_app({ name: appName }) : reauth.text,
      };
    }
    // Too many attempts: under the code field, or without multi-factor under the password.
    return mfa ? { code: reauth.text } : { pw: reauth.text };
  }

  // ---- Remove ----

  /** Trash can of a passkey: asks for password (and code) in its tile. */
  askRemove(id: string): void {
    this.cancelAdd();
    this.cancelRemove();
    this.rm = id;
  }

  cancelRemove(): void {
    this.#rmForm++;
    this.rm = null;
    this.rmBusy = false;
    this.rmPw = this.rmCode = '';
    this.rmErr = {};
  }

  setRmPw(value: string): void {
    this.rmPw = value;
    if (this.rmErr.pw) this.rmErr = { ...this.rmErr, pw: undefined };
  }

  setRmCode(value: string): void {
    this.rmCode = formatOtp(value);
    if (this.rmErr.code) this.rmErr = { ...this.rmErr, code: undefined };
  }

  async remove(): Promise<void> {
    const target = this.list.find((p) => p.id === this.rm);
    if (!target || this.rmBusy) return;
    const mfa = this.#host.mfa();
    const errors: FieldErrors = {};
    if (!this.rmPw) errors.pw = m.sec_pw_empty();
    if (mfa && this.rmCode.length !== CODE_LENGTH) errors.code = m.sec_code_empty();
    if (Object.keys(errors).length) {
      this.rmErr = errors;
      return;
    }
    const form = this.#rmForm;
    const appName = this.#host.codeAppName();
    this.rmBusy = true;
    try {
      const body = { password: this.rmPw, ...(mfa ? { code: this.rmCode, ...this.#host.codeAppBody() } : {}) };
      const { res, overlapped } = await this.#change(() =>
        api<PasskeyList>('DELETE', `auth/passkeys/${encodeURIComponent(target.id)}`, body),
      );
      if (this.#disposed) return;
      this.#applyList(res, overlapped);
      this.fresh.delete(target.id);
      if (form === this.#rmForm) this.cancelRemove();
      ui.toasts.show(m.pk_rm_done({ name: target.name }), 'ti-trash');
    } catch (error) {
      if (form !== this.#rmForm || this.#disposed) return;
      if (this.#reauthFailed(error, mfa, appName, 'rm')) return;
      if (isApiError(error, 404)) {
        // Already removed (another tab): load the list again.
        this.cancelRemove();
        void this.#reloadList();
        return;
      }
      this.#host.unexpected(error);
    } finally {
      if (form === this.#rmForm) this.rmBusy = false;
    }
  }
}
