/**
 * Administration › Email: the sending account of the system mails against
 * `GET/PUT admin/system-mail` and `POST admin/system-mail/test`: status,
 * connection (the address of a Stalwart server, the email address of the
 * hub's own account there and an app password of it), sender, delivery, test
 * email and the bar "Unsaved changes".
 *
 * Status, "Test connection" and the test email belong to the stored account,
 * the one the hub sends with, whatever the fields show; new credentials are
 * checked by saving them. Status: "Checking" during a check, "Not set up"
 * without a sending account, otherwise the result of the last check. A stored
 * account without a check (`unchecked`) is checked silently by the page after
 * loading, meanwhile "Checking …"; if that does not work (no response), "Not
 * checked" stays.
 *
 * The page knows the app password only as input: an empty field keeps the
 * stored one as long as the server address stays (`has_secret`; another
 * address drops it on the server). A new app password always goes with the
 * address the form shows (`server_url`), so it never reaches an address it
 * was not entered for. "Save" sends the changed fields right away (the bar
 * shows "Saving …"); the backend checks a changed connection itself (status
 * "Checking" during the request) and answers with the stored account and the
 * result. Inputs made during the request stay; checking and sending wait for
 * a running save.
 *
 * Field errors: the page checks live per the backend's rules (server address,
 * email address, app password, sender name, reply-to address) and shows the
 * text at the field. Saving with an error – or without a field the account
 * needs – shows the error toast "Please check the highlighted fields", jumps
 * to the first card with an error and sends nothing. A 422 of the server
 * shows the same texts at the field until it is changed. The recipient of the
 * test email is checked by "Send".
 *
 * Error texts per reason of `mail_failed`: in the status "No connection" and
 * in the error toast of "Send". "Test connection" only reports "Connection
 * failed"; if only the test email fails after a successful sign-in while
 * sending, the status stays, likewise for 429 `rate_limited`, server errors
 * and without a response (only an error toast).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/system-mail.svelte.ts`)
 * without the server list, sign-in by token, the template preview (the hub's
 * API has none), the check of unsaved credentials and the deferred save with
 * undo (the hub's toasts only inform).
 */
import { lostAccess } from '#lib/access.ts';
import {
  ago,
  api,
  ApiError,
  failText,
  fieldsOf as apiFieldsOf,
  type IconName,
  isApiError,
  retryAfter,
  ui,
  waitText,
} from '@roedy/ui';
import { isEmail } from '#lib/email.ts';
import type { Say } from '#lib/field-errors.svelte.ts';
import { Failure } from '#lib/load.svelte.ts';
import { hostOf, serverOrigin } from '#lib/server-url.ts';
import { m } from '#lib/paraglide/messages.js';
import { session } from '#lib/state/session.svelte.ts';
import { trimWs } from '#lib/trim.ts';

/** Identity of the sending account. */
export interface MailIdentity {
  id: string;
  name: string;
  email: string;
}

/** Response of `GET`/`PUT admin/system-mail`. */
export interface SystemMail {
  /** Origin of the Stalwart server, e.g. `https://mail.example.com`; `null` without an account. */
  server_url: string | null;
  /** Email address of the sending account. */
  user: string;
  has_secret: boolean;
  identity_id: string | null;
  sender_name: string | null;
  reply_to: string | null;
  keep_sent: boolean;
  status: 'none' | 'unchecked' | 'ok' | 'err';
  reason: string | null;
  /** Missing mailbox for `reason` `no_mailbox`; absent for other reasons. */
  role?: 'drafts' | 'sent';
  checked_at: string | null;
  identities: MailIdentity[];
}

/** Draft of the form; the app password only as input (empty = keep the stored one). */
export interface MailDraft {
  /** Server address as typed. */
  url: string;
  user: string;
  pass: string;
  name: string;
  replyTo: string;
  keepSent: boolean;
}

export type MailDraftKey = keyof MailDraft;

const DRAFT_KEYS: readonly MailDraftKey[] = ['url', 'user', 'pass', 'name', 'replyTo', 'keepSent'];

/** Fields that can carry an error. */
export type MailField = 'url' | 'user' | 'pass' | 'name' | 'replyTo';
export type MailFieldError = 'required' | 'invalid' | 'too_long';
export type MailErrors = Partial<Record<MailField, MailFieldError>>;

/** Request fields of the backend per field of the draft. */
const API_FIELD: Record<MailField, string> = {
  url: 'server_url',
  user: 'user',
  pass: 'app_password',
  name: 'sender_name',
  replyTo: 'reply_to',
};

/** Fields in page order for the jump to the first error. */
const FIELD_ORDER: readonly MailField[] = ['url', 'user', 'pass', 'name', 'replyTo'];

/** Status of the card; `unchecked` only while the silent check cannot run. */
export type MailStatusKey = 'busy' | SystemMail['status'];

/** Cards whose fields can carry an error. */
export type MailSection = 'conn' | 'sender';

/**
 * Reasons that concern the connection: if the test email also fails because
 * of them, the check counts as failed. The others concern only the one mail.
 */
const CONNECTION_REASONS: ReadonlySet<string> = new Set([
  'unreachable',
  'auth_failed',
  'auth_locked',
  'forbidden',
  'throttled',
  'foreign_origin',
  'unsupported',
  'no_identity',
  'no_mailbox',
]);

/** Without a sending account: the defaults. */
export const NO_MAIL: SystemMail = {
  server_url: null,
  user: '',
  has_secret: false,
  identity_id: null,
  sender_name: null,
  reply_to: null,
  keep_sent: true,
  status: 'none',
  reason: null,
  checked_at: null,
  identities: [],
};

/**
 * Maximum lengths like the backend: email address, sender name and reply-to in characters, app password in bytes.
 */
export const MAIL_MAX = { user: 254, secret: 1024, name: 100, replyTo: 254 } as const;

/** Control characters like Rust `char::is_control` (category Cc). */
const CONTROL = /\p{Cc}/u;
/** Invisible characters like the backend's `me::is_invisible`. */
const INVISIBLE = /[\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]/u;
const bytes = (value: string): number => new TextEncoder().encode(value).length;
/** Origin of a valid address, otherwise the trimmed input (for comparisons). */
function originOf(raw: string): string {
  const res = serverOrigin(raw);
  return 'origin' in res ? res.origin : trimWs(raw);
}

export function draftOf(mail: SystemMail): MailDraft {
  return {
    url: mail.server_url ?? '',
    user: mail.user,
    pass: '',
    name: mail.sender_name ?? '',
    replyTo: mail.reply_to ?? '',
    keepSent: mail.keep_sent,
  };
}

/** Does the draft name the account `base` does (server and email address)? */
function sameAccount(d: MailDraft, base: MailDraft): boolean {
  return originOf(d.url) === originOf(base.url) && trimWs(d.user) === base.user;
}

/** Only the changed fields for `PUT`; a new app password always with the address the page shows. */
export function changedBody(d: MailDraft, base: MailDraft): Record<string, unknown> {
  const url = originOf(d.url);
  const user = trimWs(d.user);
  const body: Record<string, unknown> = {};
  if (url !== originOf(base.url) || d.pass !== '') body.server_url = url;
  if (user !== base.user) body.user = user;
  if (d.pass !== '') body.app_password = d.pass;
  const name = trimWs(d.name);
  const reply = trimWs(d.replyTo);
  if (name !== base.name) body.sender_name = name || null;
  if (reply !== base.replyTo) body.reply_to = reply || null;
  if (d.keepSent !== base.keepSent) body.keep_sent = d.keepSent;
  return body;
}

/** Fields of the connection; if a `PUT` changes one of them, the backend checks right away. */
const CONNECTION_FIELDS: readonly string[] = ['server_url', 'user', 'app_password'];

function touchesConnection(body: Record<string, unknown>): boolean {
  return CONNECTION_FIELDS.some((k) => k in body);
}

/** Does the stored app password apply to the draft (same server)? */
function storedSecret(d: MailDraft, saved: SystemMail): boolean {
  return saved.has_secret && saved.server_url !== null && originOf(d.url) === saved.server_url;
}

/**
 * Errors of the fields with a value, like the backend checks them one by one (`Body::checked`): server address,
 * email address, app password, sender name and reply-to address.
 */
export function liveErrors(d: MailDraft): MailErrors {
  const out: MailErrors = {};
  if (trimWs(d.url)) {
    const url = serverOrigin(d.url);
    if ('error' in url) out.url = url.error;
  }
  const user = trimWs(d.user);
  if (user && (Array.from(user).length > MAIL_MAX.user || !isEmail(user))) out.user = 'invalid';
  if (d.pass && (bytes(d.pass) > MAIL_MAX.secret || CONTROL.test(d.pass))) out.pass = 'invalid';
  const name = trimWs(d.name);
  if (name)
    if (Array.from(name).length > MAIL_MAX.name) out.name = 'too_long';
    else if (CONTROL.test(name) || INVISIBLE.test(name)) out.name = 'invalid';
  const reply = trimWs(d.replyTo);
  if (reply)
    if (Array.from(reply).length > MAIL_MAX.replyTo) out.replyTo = 'too_long';
    else if (!isEmail(reply) || INVISIBLE.test(reply)) out.replyTo = 'invalid';
  return out;
}

/**
 * What the account needs, like the backend's `apply`: the server address, the email address and an app password –
 * entered or stored for the same server.
 */
export function requiredErrors(d: MailDraft, saved: SystemMail): MailErrors {
  const out: MailErrors = {};
  if (!trimWs(d.url)) out.url = 'required';
  if (!trimWs(d.user)) out.user = 'required';
  if (!d.pass && !storedSecret(d, saved)) out.pass = 'required';
  return out;
}

/** Text of a field error. */
export function mailErrorText(field: MailField, code: MailFieldError): string {
  switch (field) {
    case 'url':
      return code === 'required' ? m.email_err_url_required() : m.email_err_url();
    case 'user':
      return code === 'required' ? m.email_err_user_required() : m.email_err_user();
    case 'pass':
      return code === 'required' ? m.email_err_pass_required() : m.email_err_pass();
    case 'name':
      return code === 'too_long' ? m.email_err_name_long() : m.email_err_name();
    case 'replyTo':
      return code === 'too_long' ? m.email_err_reply_long() : m.email_err_reply();
  }
}

/** Field errors of a 422 `invalid` per field of the draft; other fields (`identity_id`, `to`) do not count. */
export function mailErrorsOf(error: unknown): MailErrors {
  if (!isApiError(error, 422)) return {};
  const fields = apiFieldsOf(error);
  const out: MailErrors = {};
  for (const field of FIELD_ORDER) {
    const code = fields[API_FIELD[field]]?.code;
    if (code === 'required' || code === 'invalid' || code === 'too_long') out[field] = code;
  }
  return out;
}

/** Card of the first field with an error in page order. */
export function firstBadSection(errors: MailErrors): MailSection | null {
  const first = FIELD_ORDER.find((k) => errors[k]);
  if (!first) return null;
  return first === 'name' || first === 'replyTo' ? 'sender' : 'conn';
}

/** Details of the reason. */
export interface ReasonContext {
  /** `retry_after` in seconds (429 `auth_locked`, `throttled`); without: "later" or "in a few minutes". */
  wait?: number;
  /** Missing mailbox for `no_mailbox` (`drafts`, `sent`). */
  role?: string | null;
  /** Name of the app (`throttled`); without it the one from `public/config`. */
  app?: string;
}

/** Text for the reason of a failed check (the status text). */
export function reasonText(reason: string | null, o: ReasonContext = {}): string {
  const wait = o.wait !== undefined && o.wait > 0 ? waitText(o.wait) : null;
  switch (reason) {
    case 'unreachable':
      return m.email_err_reach();
    case 'foreign_origin':
      return m.email_err_foreign();
    case 'auth_failed':
      return m.email_err_auth_password();
    case 'forbidden':
      return m.email_err_forbidden();
    case 'auth_locked':
      return wait ? m.email_err_locked({ wait }) : m.email_err_locked_later();
    case 'throttled': {
      const app = o.app ?? session.appName;
      return wait ? m.email_err_throttled({ app, wait }) : m.email_err_throttled_later({ app });
    }
    case 'no_identity':
      return m.email_err_no_identity();
    case 'no_mailbox':
      return o.role === 'sent' ? m.email_err_no_sent() : m.email_err_no_drafts();
    case 'unsupported':
      return m.email_err_unsupported();
    default:
      return m.error_act();
  }
}

/** Field names of a 422 `invalid`. */
function fieldNames(error: ApiError): string[] {
  return error.code === 'invalid' ? Object.keys(apiFieldsOf(error)) : [];
}

/** Text for a rejected check (`mail_failed` with `reason`, 422 per field). */
function errorText(error: ApiError): string {
  if (error.code === 'mail_failed') {
    const reason = typeof error.body.reason === 'string' ? error.body.reason : null;
    const role = typeof error.body.role === 'string' ? error.body.role : null;
    return reasonText(reason, { wait: retryAfter(error, 0), role });
  }
  const errors = mailErrorsOf(error);
  const first = FIELD_ORDER.find((k) => errors[k]);
  const code = first && errors[first];
  return first && code ? mailErrorText(first, code) : m.error_act();
}

/**
 * Does the rejection say something about the connection (`mail_failed`, 422
 * per field)? Otherwise (429 `rate_limited`, server error, without a response)
 * the status stays, and only an error toast reports it.
 */
const isCheckError = (error: unknown): error is ApiError =>
  error instanceof ApiError && (error.code === 'mail_failed' || fieldNames(error).length > 0);

/** Error toast when the status stays: 429 with wait time, otherwise server error or no connection. */
function toastText(error: unknown): string {
  return isApiError(error, 429) ? m.error_limit({ wait: waitText(retryAfter(error, 60)) }) : failText(error);
}

/** Does the rejection concern the connection (and not only sender, recipient or the one mail)? */
const isConnectionError = (error: unknown): error is ApiError =>
  error instanceof ApiError &&
  (fieldNames(error).some((k) => CONNECTION_FIELDS.includes(k)) ||
    (error.code === 'mail_failed' &&
      typeof error.body.reason === 'string' &&
      CONNECTION_REASONS.has(error.body.reason)));

export class SystemMailPage {
  status = $state<'loading' | 'ready' | 'failed'>('loading');
  readonly #failure = new Failure();
  /** Reason the first load failed (text of the card). */
  readonly failure = $derived(this.#failure.text);
  /** The card's "Try again" is waiting for the response. */
  retrying = $state(false);
  /** Stored state (after `PUT` the response). */
  saved = $state.raw<SystemMail>(NO_MAIL);
  /** Inputs on top of the stored state. */
  edits = $state.raw<Partial<MailDraft>>({});
  base = $derived(draftOf(this.saved));
  draft = $derived<MailDraft>({ ...this.base, ...this.edits });
  dirty = $derived(DRAFT_KEYS.some((k) => this.draft[k] !== this.base[k]));
  /** `PUT` is running ("Saving …" in the bar). */
  saving = $state(false);
  /** Errors from a 422 of the server; a field loses its error with the next input. */
  serverErrors = $state.raw<MailErrors>({});
  /** The eye shows the typed app password; saving and discarding hide it again. */
  showSecret = $state(false);
  /**
   * "Save" found a required field missing: from then on the fields the account needs show their error, derived
   * from the current draft and the stored account (the stored server address typed again brings the stored app
   * password back).
   */
  showRequired = $state(false);
  /** Error per field: the check in the browser, then a missing required field, then the server's. */
  errors = $derived.by((): MailErrors => {
    const d = this.draft;
    const live = liveErrors(d);
    const required = this.showRequired ? requiredErrors(d, this.saved) : {};
    const out: MailErrors = {};
    for (const k of FIELD_ORDER) {
      const code = live[k] ?? required[k] ?? this.serverErrors[k];
      if (code) out[k] = code;
    }
    return out;
  });

  /** Result of the last check of the stored account; `none` without one, `unchecked` = stored but never checked. */
  result = $state<SystemMail['status']>('none');
  /** What says why the last check failed: kept rather than its text, which goes along when the language changes. */
  #why = $state.raw<Say | null>(null);
  readonly errText = $derived(this.#why?.() ?? '');
  /** "Last checked" in ms. */
  checkedAt = $state<number | null>(null);
  /** Identities of the stored account, as its last check found them. */
  identities = $state.raw<MailIdentity[]>([]);
  /** Running checks: "Test connection" and `PUT` with a new connection. */
  checks = $state(0);
  /** Server address a running save checks; `null`: the stored one. */
  checking = $state<string | null>(null);
  /** Check running. */
  busy = $derived(this.checks > 0);
  key = $derived<MailStatusKey>(this.busy ? 'busy' : this.result);

  sending = $state(false);
  /** Recipient of the test email; `null` = the own address. */
  to = $state<string | null>(null);
  /** "Send" found no valid address there; until the next input. */
  toBad = $state(false);

  #scrollTo: (section: MailSection) => void;
  #seq = 0;
  #disposed = false;
  /** The running `PUT`: checking and sending wait for it, its response holds the status from before them. */
  #inflight: Promise<unknown> | null = null;
  /** Counts saves: only the save that is still the latest clears `#inflight`. */
  #saveId = 0;
  /** Counts saves that change the connection: a check that started before one says nothing about the stored one. */
  #credSeq = 0;

  constructor(scrollTo: (section: MailSection) => void = () => {}) {
    this.#scrollTo = scrollTo;
  }

  /** Loads the account; with `unchecked` the page then checks silently. */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      const mail = await api<SystemMail>('GET', 'admin/system-mail');
      if (seq !== this.#seq || this.#disposed || this.saving) return;
      this.#adopt(mail);
      this.status = 'ready';
      if (mail.status === 'unchecked') void this.test(true);
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      // Without a session or role: reload the account, the layout then shows the sign-in or "Access denied".
      lostAccess(error);
      this.#failure.error = error;
      this.status = 'failed';
    }
  }

  /** "Try again" of the card: it stays, its button busy, until the response. */
  async retry(): Promise<void> {
    if (this.retrying || this.#disposed) return;
    this.retrying = true;
    try {
      await this.load();
    } finally {
      this.retrying = false;
    }
  }

  /** Take over the stored state with its status and identities (also none: they describe the stored connection). */
  #adopt(view: SystemMail): void {
    const before = originOf(this.draft.url);
    this.saved = view;
    // The stored account names another server than the draft did (another administrator changed it): an app password
    // entered for the previous one goes (the first load, without a server before, keeps nothing to drop).
    if (before !== '' && originOf(this.draft.url) !== before) this.edits = { ...this.edits, pass: '' };
    this.result = view.status;
    // The stored status knows no wait time; without `role` "Drafts" applies.
    this.#why = view.status === 'err' ? () => reasonText(view.reason, { role: view.role ?? null }) : null;
    this.checkedAt = view.checked_at ? Date.parse(view.checked_at) : null;
    this.identities = view.identities;
  }

  set<K extends MailDraftKey>(key: K, value: MailDraft[K]): void {
    this.edits = { ...this.edits, [key]: value };
    const field = key as MailField;
    if (this.serverErrors[field]) {
      const rest = { ...this.serverErrors };
      delete rest[field];
      this.serverErrors = rest;
    }
  }

  /** Input in the field "Recipient". */
  setTo(value: string): void {
    this.to = value;
    this.toBad = false;
  }

  /** The fields show the stored account again, without errors and with the app password hidden. */
  #reset(): void {
    this.edits = {};
    this.serverErrors = {};
    this.showRequired = false;
    this.showSecret = false;
  }

  /** "Discard" (not while saving: the bar blocks it). */
  discard(): void {
    if (!this.saving) this.#reset();
  }

  /** Waits for a running save. */
  async #settle(): Promise<void> {
    if (this.#inflight) await this.#inflight.catch(() => {});
  }

  /**
   * Check failed: status "No connection" with reason and error toast
   * ("Connection failed", or the reason when sending a test email).
   */
  #fail(why: Say, toast: string = m.email_test_failed()): void {
    this.result = 'err';
    this.#why = why;
    this.checkedAt = Date.now();
    ui.toasts.error(toast);
  }

  /** "Test connection": checks the stored account; `quiet` reports only errors. */
  async test(quiet = false): Promise<void> {
    if (this.busy || this.saved.status === 'none') return;
    await this.#settle();
    if (this.busy || this.#disposed) return;
    const cred = this.#credSeq;
    this.checks++;
    try {
      const res = await api<{ identities: MailIdentity[] }>('POST', 'admin/system-mail/test', {});
      // A save changed the connection meanwhile: its own check applies, this result is older.
      if (this.#disposed || cred !== this.#credSeq) return;
      this.identities = res.identities;
      this.result = 'ok';
      this.#why = null;
      this.checkedAt = Date.now();
      if (!quiet) ui.toasts.show(m.email_test_ok(), 'ti-plug-connected');
    } catch (error) {
      if (this.#disposed) return;
      if (lostAccess(error)) return;
      if (cred !== this.#credSeq) return;
      // Without a response, a server error or 429 nothing is known about the connection: the status stays. The
      // silent check without a connection reports nothing, "Not checked" stays.
      if (!isCheckError(error)) {
        if (!quiet || error instanceof ApiError) ui.toasts.error(toastText(error));
        return;
      }
      this.#fail(() => errorText(error));
    } finally {
      this.checks--;
    }
  }

  /** Recipient of the test email as it goes out. */
  #recipient(): string {
    return trimWs(this.to ?? session.user?.email ?? '');
  }

  /**
   * "Send": the test email from the stored account, as long as it is
   * connected. The backend signs in first for it; if that fails (reasons of
   * the connection), the check counts as failed and the toast names the
   * reason. If only the mail fails afterwards, the status stays ("… wasn’t
   * sent").
   */
  async send(): Promise<void> {
    if (this.key !== 'ok' || this.sending) return;
    const to = this.#recipient();
    this.toBad = !isEmail(to);
    if (this.toBad) return;
    this.sending = true;
    let cred = this.#credSeq;
    try {
      await this.#settle();
      cred = this.#credSeq;
      if (this.key !== 'ok' || this.#disposed) return;
      await api('POST', 'admin/system-mail/test', { to });
      if (!this.#disposed) ui.toasts.show(m.email_sent({ to }), 'ti-send');
    } catch (error) {
      if (this.#disposed) return;
      if (lostAccess(error)) return;
      if (isConnectionError(error)) {
        const text = errorText(error);
        // A save changed the connection meanwhile: its own check sets the status, only the toast stays.
        if (cred !== this.#credSeq) ui.toasts.error(text);
        else this.#fail(() => errorText(error), text);
      } else if (error instanceof ApiError && error.code === 'mail_failed') {
        ui.toasts.error(m.email_send_failed({ to }));
      } else if (error instanceof ApiError && fieldNames(error).includes('to') && this.#recipient() === to) {
        this.toBad = true;
      } else {
        ui.toasts.error(toastText(error));
      }
    } finally {
      this.sending = false;
    }
  }

  /** Field errors at the fields that still show the sent value, and the jump to the first one; otherwise a toast. */
  #showErrors(errors: MailErrors, sent: MailDraft): void {
    const fields: MailErrors = {};
    for (const k of FIELD_ORDER) {
      if (errors[k] && this.draft[k] === sent[k]) fields[k] = errors[k];
    }
    const section = firstBadSection(fields);
    if (!section) {
      ui.toasts.error(m.error_act());
      return;
    }
    this.serverErrors = { ...this.serverErrors, ...fields };
    this.#scrollTo(section);
  }

  /** "Save"; with a field error or a missing required field only toast and jump. */
  async save(): Promise<void> {
    if (!this.dirty || this.saving) return;
    const d = this.draft;
    const required = requiredErrors(d, this.saved);
    const bad = firstBadSection({ ...required, ...this.errors });
    if (bad) {
      if (Object.keys(required).length > 0) this.showRequired = true;
      ui.toasts.error(m.email_check());
      this.#scrollTo(bad);
      return;
    }
    const body = changedBody(d, this.base);
    // Another account might not know the stored identity, and the page has no selection: the first one applies.
    if (this.saved.identity_id !== null && !sameAccount(d, this.base)) body.identity_id = null;
    // Only whitespace changed: nothing to send.
    if (Object.keys(body).length === 0) {
      this.#reset();
      ui.toasts.show(m.email_saved());
      return;
    }
    // A load still running started before this save: its response is older.
    this.#seq++;
    this.saving = true;
    const id = ++this.#saveId;
    const run = this.#put(body, d);
    this.#inflight = run;
    try {
      await run;
    } finally {
      if (this.#saveId === id) this.#inflight = null;
      this.saving = false;
    }
  }

  /** `PUT`; the backend checks a new connection along the way ("Checking …"). */
  async #put(body: Record<string, unknown>, d: MailDraft): Promise<void> {
    const check = touchesConnection(body);
    if (check) {
      this.#credSeq++;
      this.checks++;
      this.checking = typeof body.server_url === 'string' ? body.server_url : null;
    }
    try {
      const view = await api<SystemMail>('PUT', 'admin/system-mail', body);
      if (this.#disposed) return;
      // Inputs made during the request stay; the sent ones are saved now.
      const rest: Partial<MailDraft> = {};
      for (const k of DRAFT_KEYS) {
        const value = this.edits[k];
        if (value !== undefined && value !== d[k]) Object.assign(rest, { [k]: value });
      }
      // An app password typed meanwhile was for the address shown then; if the saved account names another one
      // (another administrator changed it), the app password goes, as with `#adopt`.
      if (rest.url === undefined && originOf(d.url) !== (view.server_url ?? '')) delete rest.pass;
      this.#adopt(view);
      this.#reset();
      this.edits = rest;
      if (check && view.status === 'err') ui.toasts.error(m.email_saved_conn_failed());
      else ui.toasts.show(m.email_saved());
    } catch (error) {
      if (this.#disposed) return;
      if (lostAccess(error)) return;
      const errors = mailErrorsOf(error);
      if (Object.keys(errors).length > 0) this.#showErrors(errors, d);
      else ui.toasts.error(isApiError(error, 429) ? toastText(error) : failText(error, m.error_act()));
    } finally {
      if (check) {
        this.checks--;
        this.checking = null;
      }
    }
  }

  dispose(): void {
    this.#disposed = true;
  }
}

/** Card "Status"; colours per `key` in the page. */
export interface MailStatusCard {
  key: MailStatusKey;
  icon: IconName;
  title: string;
  sub: string;
}

/** A fact of the stored account in the card "Status". */
export interface MailFact {
  id: 'server' | 'account' | 'checked';
  label: string;
  value: string;
}

/** Values of the page. */
export interface SystemMailValues {
  mSt: MailStatusCard;
  /** Server, account and "Last checked" once a check had a result. */
  mailRows: MailFact[];
  /** No account is stored: nothing to test. */
  mailNone: boolean;
  mailBusy: boolean;
  mailTest: () => void;
  mailF: MailDraft;
  mailOn: Record<MailField, (value: string) => void>;
  /** Text of each field's error. */
  mailErr: Record<MailField, string | null>;
  /** The stored app password applies: an empty field keeps it. */
  mailKept: boolean;
  /** The name the mails carry without a sender name. */
  mailNamePh: string;
  /** The preview's From line. */
  mailFrom: string;
  /** The preview's reply-to address, only a valid one. */
  mailReply: string;
  tgMailSent: { on: boolean; onClick: () => void };
  mailToVal: string;
  onMailTo: (value: string) => void;
  mailToErr: string | null;
  /** The account is connected: "Send" is open. */
  mailOk: boolean;
  mailSending: boolean;
  mailSend: () => void;
  mailDirty: boolean;
  mailSaving: boolean;
  mailSave: () => void;
  mailDiscard: () => void;
}

export interface SystemMailInput {
  /** Clock for "Last checked". */
  now?: number | undefined;
}

/** The From line of the preview: name and address, without a valid address only the name. */
function fromLine(name: string, address: string): string {
  if (!isEmail(address)) return name;
  return name ? `${name} <${address}>` : address;
}

/** Host of a server address for the texts. */
function hostText(url: string | null): string {
  const server = serverOrigin(url ?? '');
  return 'origin' in server ? hostOf(server.origin) : m.email_host_fallback();
}

export function systemMailValues(p: SystemMailPage, input: SystemMailInput = {}): SystemMailValues {
  const d = p.draft;
  const key = p.key;
  const host = hostText(p.saved.server_url);
  const card: Record<MailStatusKey, Omit<MailStatusCard, 'key'>> = {
    busy: {
      icon: 'ti-plug',
      title: m.email_st_busy(),
      sub: m.email_st_busy_sub({ host: p.checking === null ? host : hostText(p.checking) }),
    },
    unchecked: { icon: 'ti-plug', title: m.email_st_new(), sub: m.email_st_unchecked_sub() },
    none: { icon: 'ti-mail-off', title: m.email_st_none(), sub: m.email_st_none_sub() },
    ok: { icon: 'ti-plug-connected', title: m.email_st_ok(), sub: m.email_st_ok_sub({ host }) },
    err: { icon: 'ti-plug-connected-x', title: m.email_st_err(), sub: p.errText },
  };
  const rows: MailFact[] =
    key === 'ok' || key === 'err'
      ? [
          { id: 'server', label: m.email_row_server(), value: host },
          { id: 'account', label: m.email_row_account(), value: p.saved.user },
        ]
      : [];
  if (rows.length > 0 && p.checkedAt !== null)
    rows.push({ id: 'checked', label: m.email_row_checked(), value: ago(p.checkedAt, input.now) });
  const errorOf = (k: MailField): string | null => {
    const code = p.errors[k];
    return code ? mailErrorText(k, code) : null;
  };
  // Without a sender name the mails carry the name of the account's identity, known from its last check and only as
  // long as the fields show that account; until then the hub's.
  const id = sameAccount(d, p.base)
    ? (p.identities.find((i) => i.id === p.saved.identity_id) ?? p.identities[0])
    : undefined;
  const defaultName = id ? id.name : session.appName;
  return {
    mSt: { key, ...card[key] },
    mailRows: rows,
    mailNone: p.saved.status === 'none',
    mailBusy: p.busy,
    mailTest: () => void p.test(),
    mailF: d,
    mailOn: {
      url: (v) => p.set('url', v),
      user: (v) => p.set('user', v),
      pass: (v) => p.set('pass', v),
      name: (v) => p.set('name', v),
      replyTo: (v) => p.set('replyTo', v),
    },
    mailErr: {
      url: errorOf('url'),
      user: errorOf('user'),
      pass: errorOf('pass'),
      name: errorOf('name'),
      replyTo: errorOf('replyTo'),
    },
    mailKept: storedSecret(d, p.saved),
    mailNamePh: defaultName,
    mailFrom: fromLine(trimWs(d.name) || defaultName, id?.email ?? trimWs(d.user)),
    mailReply: p.errors.replyTo ? '' : trimWs(d.replyTo),
    tgMailSent: { on: d.keepSent, onClick: () => p.set('keepSent', !p.draft.keepSent) },
    mailToVal: p.to ?? session.user?.email ?? '',
    onMailTo: (v) => p.setTo(v),
    mailToErr: p.toBad ? m.email_err_user() : null,
    mailOk: key === 'ok',
    mailSending: p.sending,
    mailSend: () => void p.send(),
    mailDirty: p.dirty,
    mailSaving: p.saving,
    mailSave: () => void p.save(),
    mailDiscard: () => p.discard(),
  };
}
