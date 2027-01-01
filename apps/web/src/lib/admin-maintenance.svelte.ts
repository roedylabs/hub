/**
 * Administration › Maintenance against `GET/PUT admin/maintenance`, `admin/backups` and `GET admin/storage`, `POST
 * admin/storage/compact`: maintenance mode with its notice in English and German and the expected end, the backups
 * of the hub's database with their schedule, and the database's storage with "Compact".
 *
 * The switch applies at once: on after a confirmation (with the unsaved notice and end, which then go along), off
 * without one. Notice and end are saved with the "Unsaved changes" bar. While the mode is off the server keeps no
 * expected end (it belongs to one period of maintenance): an end entered then stays in the field and goes out when
 * the mode is turned on; the bar only counts the notice.
 *
 * Field errors are checked live like the server (`api::maintenance`): at most 500 characters per notice, no control
 * characters but line breaks, an end in the future; a 422 from the server shows at the field until it changes. Saving
 * with one jumps to the card of the fields.
 * Requests run one after another; a response of the first load never overwrites a newer state.
 *
 * Backups (`api::backups`): "Back up now" and a restore exclude each other (the button shows "Running …"); the
 * server's `backup_running` says the same about a backup the job started. Restoring needs maintenance mode and a
 * confirmation with a typed word; afterwards the account, the notices and the page load again, since everything
 * the server holds may have changed. Deleting waits for the toast's "Undo". The schedule's switch and choices
 * apply at once.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/maintenance.svelte.ts`) without the logo's share of the storage, the
 * older backups without authenticity value and the deferred saving of the notice (the hub saves with the bar), with
 * the notice per language and the expected end.
 */
import { SvelteSet } from 'svelte/reactivity';
import { api, API_BASE, ApiError, byteText, failText, fieldsOf, isApiError, Loading, ui } from '@roedy/ui';
import { refreshNotices } from '#lib/notices.ts';
import { lostAccess } from '#lib/access.ts';
import { session } from '#lib/state/session.svelte.ts';
import { fromLocalInput, INVALID, timeError, toLocalInput, type TimeError } from '#lib/datetime-input.ts';
import { Failure } from '#lib/load.svelte.ts';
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
  /** All backups together. */
  backups?: { size: number; count: number };
  /**
   * Only in the answer of "Compact": the bytes it gave back, measured around it on the server; `null` while the
   * server could not give them back yet (SQLite's checkpoint was blocked).
   */
  freed?: number | null;
}

export type BkEvery = 'daily' | 'weekly';
export type BkKeep = 7 | 30 | 90;
export const BK_EVERY: readonly BkEvery[] = ['daily', 'weekly'];
export const BK_KEEP: readonly BkKeep[] = [7, 30, 90];

/** A backup in `admin/backups`, size in bytes. */
export interface BackupRow {
  id: string;
  at: string;
  size: number;
  auto: boolean;
}

/** Response of `admin/backups`, of `schedule` and `restore`. */
export interface BackupsView {
  backups: BackupRow[];
  auto: boolean;
  every: BkEvery;
  keep: BkKeep;
  /** `null` while none is scheduled. */
  next_at: string | null;
}

export type ScheduleChange = Partial<Pick<BackupsView, 'auto' | 'every' | 'keep'>>;

const BACKUPS = 'admin/backups';

/** Download of a backup: a link, the browser downloads with the session's cookie. */
export function downloadHref(id: string): string {
  return `${API_BASE}/${BACKUPS}/${id}/download`;
}

/** The server's reasons why a backup action did not happen. */
const BACKUP_ERRORS: readonly [number, string, () => string][] = [
  [409, 'backup_running', () => m.mt_bk_running()],
  [422, 'backup_invalid', () => m.mt_bk_invalid()],
  [409, 'backup_newer', () => m.mt_bk_newer()],
  [409, 'backup_other_key', () => m.mt_bk_other_key()],
  [422, 'backup_unverified', () => m.mt_bk_unverified()],
  [409, 'maintenance_required', () => m.mt_bk_maint_required()],
];

/** Text of a failed backup action: the server's reason, otherwise the general text. */
export function backupErrorText(error: unknown): string {
  for (const [status, code, text] of BACKUP_ERRORS) {
    if (isApiError(error, status, code)) return text();
  }
  return failText(error, m.error_act());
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
  readonly #failure = new Failure();
  readonly failure = $derived(this.#failure.text);
  readonly loading = new Loading();
  /** "Try again" after a failed load is under way; its card stays, with the button busy. */
  retrying = $state(false);
  saved = $state.raw<MaintenanceMode>(MODE0);
  storage = $state.raw<StorageView | null>(null);
  edits = $state.raw<Partial<MtDraft>>({});
  draft = $derived<MtDraft>({ ...draftOf(this.saved), ...this.edits });
  /** The date field holds an incomplete entry (`validity.badInput`), which its value shows as empty. */
  untilBad = $state(false);
  /** Unsaved changes for the bar: the notice, and the end (also an incomplete one) only while the mode is on. */
  dirty = $derived(
    trimWs(this.draft.en) !== this.saved.message.en ||
      trimWs(this.draft.de) !== this.saved.message.de ||
      (this.saved.on && (this.untilBad || this.draft.until !== toLocalInput(this.saved.until))),
  );
  saving = $state(false);
  switching = $state(false);
  compacting = $state(false);
  backupsView = $state.raw<BackupsView | null>(null);
  /** Backups deleted while their toast's "Undo" still waits. */
  readonly #hidden = new SvelteSet<string>();
  backups = $derived((this.backupsView?.backups ?? []).filter((b) => !this.#hidden.has(b.id)));
  /** A backup or restore of this page runs; its button shows "Running …". */
  backingUp = $state(false);
  /** The backup being restored. */
  restoringId = $state<string | null>(null);
  restoring = $derived(this.restoringId !== null);
  scheduling = $state(false);
  /** The schedule's state on the server is not known (a change and the reload after it failed). */
  scheduleUnknown = $state(false);
  serverErrors = $state.raw<MtErrors>({});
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
  readonly #toFields: () => void;

  /** `toFields` shows the card with the fields, after saving found an error in one. */
  constructor(toFields: () => void = () => {}) {
    this.#toFields = toFields;
  }

  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      const [mode, backups, storage] = await this.loading.run(
        // Behind the writes of an earlier visit of the page, so that it never shows a state older than they set.
        queue(() =>
          Promise.all([
            api<MaintenanceMode>('GET', 'admin/maintenance'),
            api<BackupsView>('GET', BACKUPS),
            api<StorageView>('GET', 'admin/storage'),
          ]),
        ),
      );
      if (seq !== this.#seq || this.#disposed) return;
      this.saved = mode;
      this.backupsView = backups;
      this.scheduleUnknown = false;
      this.storage = storage;
      this.status = 'ready';
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      lostAccess(error);
      this.#failure.error = error;
      this.status = 'failed';
    }
  }

  async retry(): Promise<void> {
    if (this.retrying || this.#disposed) return;
    this.retrying = true;
    try {
      await this.load();
    } finally {
      this.retrying = false;
    }
  }

  /** The connection is back (`network.onReturn`): what could not be loaded loads by itself, the page or the schedule. */
  reload(): void {
    if (this.status === 'failed') void this.retry();
    else if (this.scheduleUnknown) void this.retrySchedule();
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
      this.#toFields();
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
      ui.toasts.error(m.mt_check());
      this.#toFields();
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
      ui.toasts.error(m.mt_check());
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
      ui.toasts.show(on ? m.mt_on_done() : m.mt_off_done(), 'ti-tool');
    } catch (error) {
      this.#failed(error, sent);
    } finally {
      this.switching = false;
    }
  }

  /** "Compact" after a confirmation, while there is free space; the toast names what was freed. */
  compact(): void {
    if (this.compacting || !this.storage?.free) return;
    ui.ask({
      title: m.mt_st_compact_title(),
      text: m.mt_st_compact_text(),
      icon: 'ti-wand',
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
        'ti-wand',
      );
    } catch (error) {
      if (!lostAccess(error)) ui.toasts.error(failText(error, m.error_act()));
    } finally {
      this.compacting = false;
    }
  }

  /** The storage again, quietly: the backups' share changed. */
  async #refreshStorage(): Promise<void> {
    try {
      const storage = await queue(() => api<StorageView>('GET', 'admin/storage'));
      if (!this.#disposed) this.storage = storage;
    } catch {
      // The numbers stay as they were; the next visit reads them anew.
    }
  }

  /** "Back up now"; the new backup goes to the top of the list. */
  async backUp(): Promise<void> {
    if (this.backingUp || this.restoring) return;
    this.backingUp = true;
    try {
      const row = await queue(() => api<BackupRow>('POST', BACKUPS));
      if (this.#disposed) return;
      const view = this.backupsView;
      if (view) this.backupsView = { ...view, backups: [row, ...view.backups.filter((b) => b.id !== row.id)] };
      ui.toasts.show(m.mt_bk_created(), 'ti-database');
      void this.#refreshStorage();
    } catch (error) {
      if (lostAccess(error)) return;
      ui.toasts.error(error instanceof ApiError && error.status >= 500 ? m.mt_bk_now_fail() : backupErrorText(error));
    } finally {
      this.backingUp = false;
    }
  }

  /**
   * The schedule's switch and choices: shown at once, one change at a time (another one waits until it is answered).
   * After a failure the page reads the server's schedule; if that fails too, it shows that the schedule is unknown,
   * with "Try again", instead of a state that may not be saved.
   */
  async setSchedule(change: ScheduleChange): Promise<void> {
    const view = this.backupsView;
    if (this.scheduling || !view) return;
    if ((Object.keys(change) as (keyof ScheduleChange)[]).every((k) => change[k] === view[k])) return;
    this.backupsView = { ...view, ...change };
    this.scheduling = true;
    try {
      const next = await queue(() => api<BackupsView>('PUT', `${BACKUPS}/schedule`, change));
      if (!this.#disposed) this.backupsView = next;
      ui.toasts.show(m.mt_bk_sched_saved(), 'ti-calendar-time');
    } catch (error) {
      if (!lostAccess(error)) ui.toasts.error(failText(error, m.error_act()));
      await this.reloadSchedule();
    } finally {
      this.scheduling = false;
    }
  }

  /** The list and the schedule from the server; `scheduleUnknown` while that fails. */
  async reloadSchedule(): Promise<void> {
    try {
      const view = await queue(() => api<BackupsView>('GET', BACKUPS));
      if (this.#disposed) return;
      this.backupsView = view;
      this.scheduleUnknown = false;
    } catch {
      if (!this.#disposed) this.scheduleUnknown = true;
    }
  }

  /** "Try again" while the schedule is unknown. */
  async retrySchedule(): Promise<void> {
    if (this.scheduling) return;
    this.scheduling = true;
    try {
      await this.reloadSchedule();
    } finally {
      this.scheduling = false;
    }
  }

  /** "Restore": only in maintenance mode, always after a confirmation with the typed word. */
  restore(row: BackupRow, title: string): void {
    if (!this.saved.on || this.restoring || this.backingUp) return;
    ui.ask({
      title: m.mt_bk_restore_title(),
      text: `${m.mt_bk_restore_text({ at: title })} ${m.mt_bk_restore_note()}`,
      icon: 'ti-restore',
      ok: m.mt_bk_restore_ok(),
      danger: true,
      word: m.mt_bk_restore_word(),
      run: () => void this.#restore(row.id),
    });
  }

  async #restore(id: string): Promise<void> {
    if (this.restoring || this.backingUp) return;
    this.restoringId = id;
    this.#seq++;
    try {
      const view = await queue(() => api<BackupsView>('POST', `${BACKUPS}/${id}/restore`));
      if (!this.#disposed) this.backupsView = view;
      ui.toasts.show(m.mt_bk_restored(), 'ti-restore');
      await this.#reloadAll();
    } catch (error) {
      if (lostAccess(error)) return;
      // Turned off elsewhere meanwhile: the page shows the server's state.
      if (isApiError(error, 409, 'maintenance_required')) void this.load();
      ui.toasts.error(backupErrorText(error));
    } finally {
      this.restoringId = null;
    }
  }

  /**
   * The server is at another state: the account (it may be gone or no longer an administrator; the layout then
   * shows the sign-in or "Access denied"), the notices and this page load again.
   */
  async #reloadAll(): Promise<void> {
    await session.load();
    refreshNotices();
    if (session.user && !this.#disposed) await this.load();
  }

  /** Trash can: with "Undo", `DELETE` only once the toast is gone. */
  remove(id: string): void {
    this.#hidden.add(id);
    const show = () => this.#hidden.delete(id);
    ui.toasts.defer({
      text: m.mt_bk_deleted(),
      icon: 'ti-trash',
      revert: show,
      commit: async (keepalive) => {
        try {
          await queue(() => api('DELETE', `${BACKUPS}/${id}`, undefined, { keepalive }));
        } catch (error) {
          // Already gone (retention): what was wanted.
          if (!isApiError(error, 404)) throw error;
        }
        const view = this.backupsView;
        if (view) this.backupsView = { ...view, backups: view.backups.filter((b) => b.id !== id) };
        show();
        void this.#refreshStorage();
      },
      onError: (error) => {
        if (!lostAccess(error)) ui.toasts.error(backupErrorText(error));
      },
    });
  }

  dispose(): void {
    this.#disposed = true;
  }
}
