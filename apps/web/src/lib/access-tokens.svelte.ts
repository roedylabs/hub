/**
 * The access tokens under Settings › Security (canvas "Roedy Hub", board "Account › Security", card "Access tokens")
 * against the API of `api::tokens`: the list (`GET auth/tokens`, loaded with the page), "Create token", and revoking
 * a token – or removing an expired one, which stays listed for 30 days after it expired.
 *
 * Creating: name, password and – while an authenticator app is set up – its code (`POST auth/tokens`). The server
 * checks the count (20 valid tokens) and the name (unique among the valid ones, whatever the case) before the
 * password, so these use up no attempt. A new token shows once in its tile, with "Copy token", until its "Done"; as the
 * server never shows it again, it is shown even when its form was closed while the request ran, beside another new
 * token not yet done, and while the list lacks it (a read of the list failed). Revoking or removing is confirmed
 * inside the token's tile, without password.
 *
 * Request sequencing as for the passkeys (`#lib/passkeys.svelte.ts`): answers to a form closed or opened again in the
 * meantime only update the list; a change whose request overlapped another one reads the list again instead of
 * setting it from its answer, and a list set after a read started wins.
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { api, fieldsOf, isApiError, ui } from '@roedy/ui';
import { copyText } from '#lib/clipboard.svelte.ts';
import { FieldErrors, type Say, type Says } from '#lib/field-errors.svelte.ts';
import { formatOtp } from '#lib/login.svelte.ts';
import { badDeviceName } from '#lib/name.ts';
import { m } from '#lib/paraglide/messages.js';
import type { PasskeyHost } from '#lib/passkeys.svelte.ts';
import { CODE_LENGTH, reauthError, reauthFields } from '#lib/reauth.ts';

/** A token from `GET auth/tokens`. */
export interface AccessToken {
  id: string;
  name: string;
  created_at: string;
  expires_at: string;
  /** `null`: never used. */
  last_used_at: string | null;
  /** Refused since `expires_at`; listed for 30 days after it. */
  expired: boolean;
}

/**
 * The answer of `GET auth/tokens`, `POST auth/tokens` (with the new token's `id` and the token itself, `token`) and
 * `DELETE auth/tokens/:id`.
 */
export interface TokenList {
  tokens: AccessToken[];
  id?: string;
  token?: string;
}

/** What the page lends the tokens: the same as to the passkeys. */
export type TokenHost = PasskeyHost;

/** "Create token": the focus goes back there when the form closes, a new token is done or a token went. */
export const TOKEN_ADD_ID = 'st-b-tkadd';
/** The name in the open form of "Create token": takes the focus instead of "Create token" while the form is open. */
export const TOKEN_NAME_ID = 'st-f-tkname';
/** "Copy token" beside a new token: the focus goes there once it shows. */
export const tokenCopyId = (id: string): string => `st-b-tkcopy-${id}`;
/** Maximum length of a token's name as in the backend (`MAX_NAME` in `api::tokens`). */
export const MAX_TOKEN_NAME = 64;

export class AccessTokens {
  list = $state<AccessToken[]>([]);
  /** Created on this page just now: "Created just now". */
  readonly fresh = new SvelteSet<string>();
  /** The tokens created just now, each shown once in its tile until its "Done", with the token's row from the answer. */
  readonly shown = new SvelteMap<string, { token: string; row: AccessToken }>();

  /** The tiles: the list, then a token created just now that the list lacks while it shows (a read failed). */
  get rows(): AccessToken[] {
    const missing = [...this.shown.values()].filter((s) => !this.list.some((t) => t.id === s.row.id));
    return missing.length ? [...this.list, ...missing.map((s) => s.row)] : this.list;
  }

  // Create
  open = $state(false);
  name = $state('');
  pw = $state('');
  code = $state('');
  readonly #err = new FieldErrors<'name' | 'pw' | 'code'>();
  /** Errors by field. */
  readonly err = $derived(this.#err.texts);
  #msg = $state.raw<Say | null>(null);
  /** The server's refusal under the fields (the most tokens allowed). */
  readonly msg = $derived(this.#msg?.() ?? null);
  busy = $state(false);

  // Revoke or remove
  /** The token whose revocation (or removal, expired) is being confirmed. */
  rm = $state<string | null>(null);
  rmBusy = $state(false);

  /** Counts the forms opened and closed: a late answer touches only the form it was sent from. */
  #form = 0;
  #rmForm = 0;
  /** The changes in flight: one that overlapped another does not set the list from its answer. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, nothing renders it
  readonly #inFlight = new Set<{ overlapped: boolean }>();
  /**
   * Counts the list's own reads and the lists set from an answer: a read overtaken by a newer list does not apply, the
   * page's load included (`mark`, `loaded`).
   */
  #listSeq = 0;
  #disposed = false;
  readonly #host: TokenHost;

  constructor(host: TokenHost) {
    this.#host = host;
  }

  dispose(): void {
    this.#disposed = true;
    this.#form++;
    this.#rmForm++;
  }

  /** "Create token": the form opens in its tile; a revocation being confirmed closes. */
  openAdd(): void {
    this.cancelRemove();
    this.cancelAdd();
    this.open = true;
  }

  cancelAdd(): void {
    this.#form++;
    this.open = false;
    this.busy = false;
    this.name = this.pw = this.code = '';
    this.#err.show({});
    this.#msg = null;
  }

  setName(value: string): void {
    this.name = value;
    this.#msg = null;
    this.#err.clear('name');
  }

  setPw(value: string): void {
    this.pw = value;
    this.#err.clear('pw');
  }

  setCode(value: string): void {
    this.code = formatOtp(value);
    this.#err.clear('code');
  }

  /** "Create token": the new token shows in its tile. */
  async add(): Promise<void> {
    if (!this.open || this.busy) return;
    const mfa = this.#host.mfa();
    const errors: Says<'name' | 'pw' | 'code'> = {};
    // Missing fields first, as the server checks; nothing is sent.
    if (!this.name.trim()) errors.name = m.sec_add_name_err;
    else if (badDeviceName(this.name)) errors.name = m.error_name_invalid;
    if (!this.pw) errors.pw = m.sec_pw_empty;
    if (mfa && this.code.length !== CODE_LENGTH) errors.code = m.sec_code_empty;
    if (Object.keys(errors).length) {
      this.#err.show(errors);
      return;
    }
    const form = this.#form;
    const name = this.name.trim();
    const appName = this.#host.codeAppName();
    this.busy = true;
    this.#msg = null;
    try {
      const body = { name, password: this.pw, ...(mfa ? { code: this.code, ...this.#host.codeAppBody() } : {}) };
      const { res, overlapped } = await this.#change(() => api<TokenList>('POST', 'auth/tokens', body));
      if (this.#disposed) return;
      this.#applyList(res, overlapped);
      // The answer lists the new token (read with its creation): its row shows even if the list is not set from it.
      const row = res.tokens.find((t) => t.id === res.id);
      if (res.token && row) {
        this.fresh.add(row.id);
        this.shown.set(row.id, { token: res.token, row });
      }
      if (form === this.#form) {
        this.cancelAdd();
        if (row) this.#host.focus(tokenCopyId(row.id));
      }
      ui.toasts.show(m.tk_done({ name: row?.name ?? name }), 'ti-terminal-2');
    } catch (error) {
      if (form !== this.#form || this.#disposed) return;
      this.#addFailed(error, mfa, appName);
    } finally {
      if (form === this.#form) this.busy = false;
    }
  }

  /** "Done" under a new token: it is not shown again. */
  done(id: string): void {
    this.shown.delete(id);
  }

  /** "Copy token": a toast once it is on the clipboard. */
  async copy(id: string): Promise<void> {
    const token = this.shown.get(id)?.token;
    if (token && (await copyText(token))) ui.toasts.show(m.tk_copied(), 'ti-copy');
  }

  /** Sends a change and tells whether another one was in flight at the same time. */
  async #change(request: () => Promise<TokenList>): Promise<{ res: TokenList; overlapped: boolean }> {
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

  /** The list after a change confirmed by the server; after overlapping changes it is read again. */
  #applyList(res: TokenList, overlapped: boolean): void {
    this.#host.changed();
    if (overlapped) {
      void this.#reloadList();
    } else {
      this.#listSeq++;
      this.list = res.tokens;
    }
  }

  /** Taken by the page's load before it reads: `loaded` then sets its list only if no newer one came since. */
  mark(): number {
    return this.#listSeq;
  }

  /** The list from the page's load, unless the tokens read or set a newer one after `mark`. */
  loaded(list: AccessToken[], mark: number): void {
    if (mark !== this.#listSeq) return;
    this.#listSeq++;
    this.list = list;
  }

  /** Reads the list again (`GET auth/tokens`), apart from the page's other reads. */
  async #reloadList(): Promise<void> {
    const seq = ++this.#listSeq;
    try {
      const res = await api<TokenList>('GET', 'auth/tokens');
      if (seq !== this.#listSeq || this.#disposed) return;
      this.list = res.tokens;
    } catch (error) {
      if (seq !== this.#listSeq || this.#disposed) return;
      this.#host.unexpected(error);
    }
  }

  #addFailed(error: unknown, mfa: boolean, appName: string): void {
    if (isApiError(error, 409, 'too_many_tokens')) {
      this.#msg = m.tk_too_many;
      return;
    }
    // The name is checked with password and code, and its count and uniqueness before them: its field shows it.
    const name = isApiError(error, 422, 'invalid') ? fieldsOf(error).name : undefined;
    if (name) {
      this.#err.show({ name: sayName(name.code) });
      return;
    }
    const reauth = reauthError(error);
    if (reauth) {
      if (reauth.clear === 'password') this.pw = '';
      if (reauth.clear === 'code') this.code = '';
      this.#err.show(reauthFields(reauth, error, mfa, appName));
      // An app set up in the meantime (another tab) asks for its code: the page loads again, then the field shows.
      if (!mfa && isApiError(error, 422, 'invalid') && fieldsOf(error).code) this.#host.reload();
      return;
    }
    this.#host.unexpected(error);
  }

  // ---- Revoke or remove ----

  /** Trash can of a token: the confirmation opens in its tile. */
  askRemove(id: string): void {
    this.cancelRemove();
    this.rm = id;
  }

  cancelRemove(): void {
    this.#rmForm++;
    this.rm = null;
    this.rmBusy = false;
  }

  /**
   * "Revoke" (or "Remove", expired): the token goes from the list. True when the answer closed the confirmation, its
   * buttons with it: the page then gives the focus they had to the form or to "Create token".
   */
  async remove(): Promise<boolean> {
    const target = this.list.find((t) => t.id === this.rm);
    if (!target || this.rmBusy) return false;
    const form = this.#rmForm;
    this.rmBusy = true;
    try {
      const { res, overlapped } = await this.#change(() =>
        api<TokenList>('DELETE', `auth/tokens/${encodeURIComponent(target.id)}`),
      );
      if (this.#disposed) return false;
      this.#applyList(res, overlapped);
      this.fresh.delete(target.id);
      const closed = form === this.#rmForm;
      if (closed) this.cancelRemove();
      const done = target.expired ? m.tk_rm_exp_done({ name: target.name }) : m.tk_rm_done({ name: target.name });
      ui.toasts.show(done, 'ti-trash');
      return closed;
    } catch (error) {
      if (form !== this.#rmForm || this.#disposed) return false;
      if (isApiError(error, 404)) {
        // Gone already (another tab, or removed 30 days after it expired): read the list again.
        this.cancelRemove();
        void this.#reloadList();
        return true;
      }
      this.#host.unexpected(error);
      return false;
    } finally {
      if (form === this.#rmForm) this.rmBusy = false;
    }
  }
}

/** What says why the server refused a name. */
function sayName(code: string): Say {
  switch (code) {
    case 'required':
      return m.sec_add_name_err;
    case 'too_long':
      return m.error_name_long;
    case 'taken':
      return m.tk_taken;
    default:
      return m.error_name_invalid;
  }
}
