/**
 * The copy of the account's data (Settings › Profile, "Your data") against
 * `auth/me/export` (`api::data_export`):
 *
 * - "Request a copy" (`POST`) has the server build a ZIP file in the
 *   background. Until it is ready the copy is "being prepared"; there is no
 *   state for a failure, the server tries again by itself.
 * - "Cancel" and "Delete copy" are the same request (`DELETE`).
 * - "Download" fetches the file (`auth/me/export/download`) as long as the
 *   copy is there. One that expired or was deleted on another device gets a
 *   message of its own, and then the state as it is now.
 *
 * State and toast follow the server's answer, never the click. One instance
 * per account, in whose name every request goes out: once someone else is
 * signed in, the hub refuses it (409 `account_mismatch`), the tab catches up
 * (`#lib/state/account.ts`), and nothing is said here. After `dispose` whatever
 * still arrives writes nothing and says nothing.
 *
 * A change without an answer may have arrived all the same, so the state is
 * read once more: here when only the answer got lost, by the page once a lost
 * connection is back.
 */
import { api, apiBlob, isApiError, isOffline, loadFailText, network, ui } from '@roedy/ui';
import { downloadBlob } from '#lib/download.ts';
import { m } from '#lib/paraglide/messages.js';
import { READ_TIMEOUT_MS } from '#lib/profile.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';

/** The copy as the server names it. */
export type DataCopy =
  | { state: 'preparing'; requested_at: string }
  | {
      state: 'ready';
      requested_at: string;
      ready_at: string;
      /** From then on the server has it no more. */
      expires_at: string;
      /** Name of the file to download. */
      file: string;
      /** Its size in bytes. */
      size: number;
    };

interface Answer {
  export: DataCopy | null;
}

const EXPORT = 'auth/me/export';

export class DataExport {
  /** ID of the account whose copy this is. */
  readonly owner: string;
  /** The copy; `null` without one, `undefined` while that is unknown. */
  copy = $state.raw<DataCopy | null | undefined>(undefined);
  /** Reading failed, and nothing is known yet. */
  failed = $state(false);
  /** A read is on its way. */
  reading = $state(false);
  /** The click that is on its way to the server. */
  busy = $state<'request' | 'remove' | 'download' | null>(null);

  #disposed = false;
  /** Counts the clicks that changed the copy: a read that began before one no longer counts. */
  #changes = 0;
  /** The state has to be read (again) as soon as no click is on its way anymore. */
  #due = false;

  constructor(owner: string) {
    this.owner = owner;
  }

  /** The page is left, or shows another account. */
  dispose(): void {
    this.#disposed = true;
  }

  /**
   * Asks the server for the state, at first and again and again while a copy is being prepared. While a click is on its
   * way it waits, and follows unless the answer to that has named the state by then. A failure shows only while nothing
   * is known.
   */
  async read(): Promise<void> {
    if (this.reading || this.#disposed) return;
    if (this.busy) {
      this.#due = true;
      return;
    }
    this.reading = true;
    this.#due = false;
    const changes = this.#changes;
    const { returns } = network;
    try {
      // With a deadline: a read that stalls must not keep the card loading without "Try again".
      const { export: copy } = await api<Answer>('GET', EXPORT, undefined, {
        account: this.owner,
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
      // A click since then decides: this answer may be older than what it did.
      if (this.#disposed || this.#changes !== changes) return;
      if (this.busy) {
        this.#due = true;
        return;
      }
      const done = this.copy?.state === 'preparing' && copy?.state === 'ready';
      this.copy = copy;
      this.failed = false;
      if (done) ui.toasts.show(m.prof_export_done(), 'ti-circle-check');
    } catch (error) {
      if (this.#disposed) return;
      // The connection came back while it hung: once more, before it shows as failed.
      if (isOffline(error) && !network.offline && network.returns !== returns) this.#due = true;
      else this.failed = this.copy === undefined;
      this.#sessionEnded(error);
    } finally {
      this.reading = false;
      if (this.#due) await this.read();
    }
  }

  /** "Request a copy": only once the server said that there is none, as a new one replaces it at once. */
  async request(): Promise<void> {
    if (this.copy !== null) return;
    await this.#send('request', 'POST', () => ui.toasts.show(m.prof_export_requested(), 'ti-hourglass'));
  }

  /**
   * "Cancel" while the copy is being prepared, "Delete copy" once it is ready. The toast names what was clicked, also
   * when the copy got ready just then: either way there is none anymore.
   */
  async remove(): Promise<void> {
    if (!this.copy) return;
    const { state } = this.copy;
    await this.#send('remove', 'DELETE', () => {
      if (state === 'ready') ui.toasts.show(m.prof_export_deleted(), 'ti-trash');
      else ui.toasts.show(m.prof_export_canceled());
    });
  }

  async download(): Promise<void> {
    const { copy } = this;
    if (copy?.state !== 'ready' || this.busy || this.#disposed) return;
    this.busy = 'download';
    try {
      const blob = await apiBlob('GET', `${EXPORT}/download`, { account: this.owner });
      // After leaving the page neither file nor toast: they would land on the next page.
      if (this.#disposed) return;
      if (downloadBlob(copy.file, blob)) ui.toasts.show(m.sec_codes_downloaded({ file: copy.file }), 'ti-download');
      else ui.toasts.error(m.error_act());
    } catch (error) {
      if (!isApiError(error, 404)) this.#failed(error);
      else if (!this.#disposed) {
        // A read that is still on its way may be from before: one more follows it.
        this.#due = true;
        ui.toasts.error(m.prof_export_gone());
      }
    } finally {
      this.busy = null;
      if (this.#due) await this.read();
    }
  }

  /** Sends a click that changes the copy; its answer is the new state. */
  async #send(busy: 'request' | 'remove', method: 'POST' | 'DELETE', done: () => void): Promise<void> {
    if (this.busy || this.#disposed) return;
    this.busy = busy;
    try {
      const { export: copy } = await api<Answer>(method, EXPORT, undefined, { account: this.owner });
      if (this.#disposed) return;
      this.copy = copy;
      this.#changes++;
      this.#due = false;
      done();
    } catch (error) {
      // The hub may have done it all the same, and only its answer got lost. A lost connection reads on its return.
      if (isOffline(error) && !network.offline) this.#due = true;
      this.#failed(error);
    } finally {
      this.busy = null;
      if (this.#due) await this.read();
    }
  }

  /** A click failed: the toast says so, unless the session has ended or is another account's. */
  #failed(error: unknown): void {
    if (this.#disposed || this.#sessionEnded(error) || isApiError(error, 409, 'account_mismatch')) return;
    ui.toasts.error(loadFailText(error));
  }

  /** Nobody is signed in any more: the session is read again, and the layout shows the sign-in. */
  #sessionEnded(error: unknown): boolean {
    if (!isApiError(error, 401)) return false;
    void session.refreshUser().catch(() => {});
    return true;
  }
}
