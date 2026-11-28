/**
 * Administration › Maintenance against `GET/PUT admin/maintenance`, `GET admin/storage` and `POST
 * admin/storage/compact`: maintenance mode with its notice in English and German and the expected end, and the
 * database's storage with "Compact".
 *
 * The switch applies at once: on after a confirmation (with the unsaved notice and end, which then go along), off
 * without one. Notice and end are saved with the "Unsaved changes" bar. While the mode is off the server keeps no
 * expected end (it belongs to one period of maintenance): an end entered then stays in the field and goes out when
 * the mode is turned on; the bar only counts the notice.
 *
 * Field errors are checked live like the server (`api::maintenance`): at most 500 characters per notice, no control
 * characters but line breaks, an end in the future; a 422 from the server shows at the field until it changes.
 * Requests run one after another; a response of the first load never overwrites a newer state.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/maintenance.svelte.ts`) without backups, the logo's share of the
 * storage and the deferred saving of the notice (the hub saves with the bar), with the notice per language and the
 * expected end.
 */
import { api, byteText, failText, fieldsOf, isApiError, loadFailText, Loading, ui } from '@roedy/ui';
import { refreshNotices } from '#lib/notices.ts';
import { lostAccess } from '#lib/access.ts';
import { fromLocalInput, INVALID, timeError, toLocalInput, type TimeError } from '#lib/datetime-input.ts';
import { intlLocale } from '#lib/locale.ts';
import { m } from '#lib/paraglide/messages.js';
import { serial } from '#lib/serial.ts';
import { trimWs } from '#lib/trim.ts';

/** The server's limit per notice (`MAX_MESSAGE`). */
export const MSG_MAX = 500;

export type MtLang = 'en' | 'de';
export const MT_LANGS: readonly MtLang[] = ['en', 'de'];

export interface Texts {
  en: string;
  de: string;
}

/** Response of `admin/maintenance`. */
export interface MaintenanceMode {
  on: boolean;
  message: Texts;
  until: string | null;
  since: string | null;
}

/** Response of `admin/storage` and `admin/storage/compact`, sizes in bytes. */
export interface StorageView {
  database: number;
  free: number;
  compacted_at: string | null;
  /**
   * Only in the answer of "Compact": the bytes it gave back, measured around it on the server; `null` while the
   * server could not give them back yet (SQLite's checkpoint was blocked).
   */
  freed?: number | null;
}

/** Inputs: the notice per language and the expected end as a `datetime-local` value. */
export interface MtDraft {
  en: string;
  de: string;
  until: string;
}
export type MtKey = keyof MtDraft;
const KEYS: readonly MtKey[] = ['en', 'de', 'until'];

export type MsgError = 'too_long' | 'invalid';
export interface MtErrors {
  en?: MsgError;
  de?: MsgError;
  until?: TimeError;
}

export const MODE0: MaintenanceMode = { on: false, message: { en: '', de: '' }, until: null, since: null };

/** Control characters like Rust `char::is_control`. */
const CONTROL = /\p{Cc}/u;

/** Error of a notice like the server: trimmed, line breaks allowed, at most 500 characters. */
export function messageError(value: string): MsgError | null {
  const t = trimWs(value).replaceAll('\n', ' ');
  if (Array.from(t).length > MSG_MAX) return 'too_long';
  return CONTROL.test(t) ? 'invalid' : null;
}

export function messageErrorText(code: MsgError): string {
  return code === 'too_long' ? m.mt_err_long() : m.mt_err_invalid();
}

export function draftOf(mode: MaintenanceMode): MtDraft {
  return { en: mode.message.en, de: mode.message.de, until: toLocalInput(mode.until) };
}

/** Field errors of a 422; unknown fields do not count. */
export function errorsOf(error: unknown): MtErrors {
  if (!isApiError(error, 422)) return {};
  const fields = fieldsOf(error);
  const out: MtErrors = {};
  for (const lang of MT_LANGS) {
    const code = fields[`message.${lang}`]?.code;
    if (code === 'too_long' || code === 'invalid') out[lang] = code;
  }
  const until = fields.until?.code;
  if (until === 'past' || until === 'invalid') out.until = until;
  return out;
}

/** Bytes as text in the interface language. */
export function sizeText(bytes: number): string {
  return byteText(bytes, intlLocale());
}

/** Requests across page instances, in order. */
const queue = serial();

export class MaintenancePage {
  status = $state<'loading' | 'ready' | 'failed'>('loading');
  failure = $state('');
  readonly loading = new Loading();
  saved = $state.raw<MaintenanceMode>(MODE0);
  storage = $state.raw<StorageView | null>(null);
  edits = $state.raw<Partial<MtDraft>>({});
  draft = $derived<MtDraft>({ ...draftOf(this.saved), ...this.edits });
  /** Unsaved changes for the bar: the notice, and the end only while the mode is on. */
  dirty = $derived(
    trimWs(this.draft.en) !== this.saved.message.en ||
      trimWs(this.draft.de) !== this.saved.message.de ||
      (this.saved.on && this.draft.until !== toLocalInput(this.saved.until)),
  );
  saving = $state(false);
  switching = $state(false);
  compacting = $state(false);
  serverErrors = $state.raw<MtErrors>({});
  /** The date field holds an incomplete entry (`validity.badInput`), which its value shows as empty. */
  untilBad = $state(false);
  /** Clock for the check of the end; set by the page. */
  now = $state(Date.now());
  errors = $derived.by((): MtErrors => {
    const out: MtErrors = {};
    for (const lang of MT_LANGS) {
      const code = messageError(this.draft[lang]) ?? this.serverErrors[lang];
      if (code) out[lang] = code;
    }
    const until =
      this.draft.until === toLocalInput(this.saved.until) && this.saved.on
        ? this.serverErrors.until
        : (timeError(this.draft.until, this.now) ?? this.serverErrors.until);
    if (this.untilBad) out.until = 'invalid';
    else if (until) out.until = until;
    return out;
  });

  #seq = 0;
  #disposed = false;

  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      const [mode, storage] = await this.loading.run(
        // Behind the writes of an earlier visit of the page, so that it never shows a state older than they set.
        queue(() =>
          Promise.all([api<MaintenanceMode>('GET', 'admin/maintenance'), api<StorageView>('GET', 'admin/storage')]),
        ),
      );
      if (seq !== this.#seq || this.#disposed) return;
      this.saved = mode;
      this.storage = storage;
      this.status = 'ready';
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      lostAccess(error);
      this.failure = loadFailText(error);
      this.status = 'failed';
    }
  }

  retry(): Promise<void> {
    this.status = 'loading';
    return this.load();
  }

  /** An input; `bad` for the date field while its entry is incomplete (its value is empty then). */
  set(key: MtKey, value: string, bad = false): void {
    if (key === 'until') this.untilBad = bad;
    this.edits = { ...this.edits, [key]: value };
    if (this.serverErrors[key]) {
      const rest = { ...this.serverErrors };
      delete rest[key];
      this.serverErrors = rest;
    }
  }

  discard(): void {
    if (this.saving) return;
    this.untilBad = false;
    this.edits = {};
    this.serverErrors = {};
  }

  /** The changed fields for `PUT`; the end only when it goes along (`withUntil`). */
  #body(withUntil: boolean): { body: Record<string, unknown>; sent: Partial<MtDraft> } {
    const d = this.draft;
    const body: Record<string, unknown> = {};
    const sent: Partial<MtDraft> = {};
    const message = { en: trimWs(d.en), de: trimWs(d.de) };
    if (message.en !== this.saved.message.en || message.de !== this.saved.message.de) {
      body.message = message;
      sent.en = d.en;
      sent.de = d.de;
    }
    if (withUntil && d.until !== toLocalInput(this.saved.until)) {
      const until = fromLocalInput(d.until);
      body.until = until === INVALID ? d.until : until;
      sent.until = d.until;
    }
    return { body, sent };
  }

  /** Errors that block sending: of the notice, and of the end when it goes along. */
  #blocked(withUntil: boolean): boolean {
    const e = this.errors;
    return !!(e.en || e.de || (withUntil && e.until));
  }

  /** Takes a response; inputs made while it ran stay, the sent ones are saved now. */
  #adopt(mode: MaintenanceMode, sent: Partial<MtDraft>): void {
    this.saved = mode;
    const rest: Partial<MtDraft> = {};
    for (const k of KEYS) {
      const value = this.edits[k];
      if (value !== undefined && value !== sent[k]) rest[k] = value;
    }
    this.edits = rest;
  }

  #failed(error: unknown, sent: Partial<MtDraft>): void {
    if (lostAccess(error)) return;
    const found = errorsOf(error);
    const fields: MtErrors = {};
    for (const k of KEYS) {
      if (found[k] && sent[k] !== undefined && this.draft[k] === sent[k]) Object.assign(fields, { [k]: found[k] });
    }
    if (Object.keys(fields).length && !this.#disposed) {
      this.serverErrors = { ...this.serverErrors, ...fields };
      return;
    }
    ui.toasts.error(failText(error, m.error_act()));
  }

  /** "Save" in the bar. */
  async save(): Promise<void> {
    // Not while the switch runs: switched off meanwhile, the server would drop the end without a word.
    if (!this.dirty || this.saving || this.switching) return;
    const withUntil = this.saved.on;
    if (this.#blocked(withUntil)) {
      ui.toasts.show(m.mt_check());
      return;
    }
    this.serverErrors = {};
    const { body, sent } = this.#body(withUntil);
    this.saving = true;
    this.#seq++;
    try {
      const mode = await queue(() => api<MaintenanceMode>('PUT', 'admin/maintenance', body));
      refreshNotices();
      this.#adopt(mode, sent);
      ui.toasts.show(m.mt_saved());
    } catch (error) {
      this.#failed(error, sent);
    } finally {
      this.saving = false;
    }
  }

  /** The switch: off at once, on after a confirmation with the unsaved notice and end. */
  toggle(): void {
    // Not while a save runs: the confirmation compares the inputs with what is saved, which the save still changes.
    if (this.switching || this.saving) return;
    if (this.saved.on) {
      void this.#switch(false);
      return;
    }
    if (this.#blocked(true)) {
      ui.toasts.show(m.mt_check());
      return;
    }
    const { body } = this.#body(true);
    ui.ask({
      title: m.mt_on_title(),
      text: Object.keys(body).length ? m.mt_on_text_save() : m.mt_on_text(),
      icon: 'ti-tool',
      ok: m.mt_on_ok(),
      run: () => {
        if (!this.saving && !this.switching) void this.#switch(true);
      },
    });
  }

  async #switch(on: boolean): Promise<void> {
    const { body, sent } = on ? this.#body(true) : { body: {}, sent: {} };
    this.switching = true;
    this.#seq++;
    try {
      const mode = await queue(() => api<MaintenanceMode>('PUT', 'admin/maintenance', { ...body, on }));
      refreshNotices();
      this.#adopt(mode, sent);
      ui.toasts.show(on ? m.mt_on_done() : m.mt_off_done());
    } catch (error) {
      this.#failed(error, sent);
    } finally {
      this.switching = false;
    }
  }

  /** "Compact" after a confirmation; the toast names what was freed. */
  compact(): void {
    if (this.compacting) return;
    ui.ask({
      title: m.mt_st_compact_title(),
      text: m.mt_st_compact_text(),
      icon: 'ti-arrows-minimize',
      ok: m.mt_st_compact(),
      run: () => void this.#compact(),
    });
  }

  async #compact(): Promise<void> {
    this.compacting = true;
    try {
      const storage = await queue(() => api<StorageView>('POST', 'admin/storage/compact'));
      if (this.#disposed) return;
      this.storage = storage;
      const freed = storage.freed;
      ui.toasts.show(
        typeof freed === 'number' ? m.mt_st_compacted({ size: sizeText(freed) }) : m.mt_st_compacted_later(),
      );
    } catch (error) {
      if (!lostAccess(error)) ui.toasts.error(failText(error, m.error_act()));
    } finally {
      this.compacting = false;
    }
  }

  dispose(): void {
    this.#disposed = true;
  }
}
