/**
 * Three parts of how a page loads: the load it has nothing to show without – the first one, and "Try again" on the card
 * of one that failed (`Retry`) –, why it failed (`Failure`), and what it shows beside its main contents, loaded on its
 * own (`Aside`).
 *
 * If the connection returns while one of them is on its way with nothing to show yet, it is not dropped for a new one:
 * it goes on and is sent once more only if it fails. A page that has nothing to load again but what failed listens with
 * `retryOnReturn`.
 */
import { loadFailText, network } from '@roedy/ui';

/** The first load and "Try again": the card of a failed one stays, its button busy (`running`), until the answer. */
export class Retry {
  running = $state(false);
  #again = false;

  /** Runs `load`; a second click while it runs does nothing. `failed`: whether it brought nothing to show. */
  async run(load: () => Promise<void>, failed: () => boolean): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      do {
        this.#again = false;
        await load();
      } while (this.#again && failed());
    } finally {
      this.running = false;
      this.#again = false;
    }
  }

  /** The connection is back while it runs. */
  again(): void {
    this.#again = true;
  }
}

/**
 * Why a load failed, for its card. The error is kept rather than its text: the language may come only after it, with the
 * account's settings, and the card says "No connection" only while there is none.
 */
export class Failure {
  /** What the load failed with; `null` while nothing has. */
  error = $state.raw<unknown>(null);
  /** Empty while nothing has failed. */
  readonly text = $derived(this.error === null ? '' : loadFailText(this.error));
}

/**
 * A page that could not load does so by itself once the connection is back, as with "Try again" on its card. One that
 * has loaded stays as it is: it may be edited just now. Nor does one that is loading need anything: a request from
 * before that fails goes out anew by itself (`appFetch`). Returns how to stop.
 */
export function retryOnReturn(page: { readonly status: string; retry(): unknown }): () => void {
  return network.onReturn(() => {
    if (page.status === 'failed') void page.retry();
  });
}

/** The longest a page waits for something beside its main contents. */
export const ASIDE_WAIT_MS = 5_000;

/**
 * Something a page shows beside its main contents. The newest load decides; one that fails leaves `value` unknown
 * again (`null`), not as it was: by then it may have changed. Nothing is written after `dispose`.
 */
export class Aside<T> {
  value = $state.raw<T | null>(null);
  /** The last value that came; a load that fails leaves it: for what is better taken as it was than as unknown. */
  last = $state.raw<T | null>(null);
  /** How the newest load that has settled ended; `loading` while none has. */
  status = $state<'loading' | 'ready' | 'failed'>('loading');
  /** A load is on its way. */
  busy = $state(false);

  readonly #request: () => Promise<T>;
  #seq = 0;
  /** The newest load, with its repetition if there is one. */
  #newest = Promise.resolve();
  /** The newest load is sent once more if it fails. */
  #again = false;
  #disposed = false;

  constructor(request: () => Promise<T>) {
    this.#request = request;
  }

  /**
   * Loads it (again), `busy` until the answer; never rejects. Who waits for it goes on after `ASIDE_WAIT_MS` without
   * one (`settled`).
   *
   * `keep`: a request on its way with nothing to show yet – the first one, "Try again" – goes on instead of a new one
   * and is sent once more if it fails, however late that is.
   */
  async load(keep = false): Promise<void> {
    if (keep && this.busy && this.value === null) this.#again = true;
    else this.#newest = this.#load();
    await this.settled();
  }

  /**
   * Waits for the newest load, at most `limit` ms from now. Only the wait ends, not the request: a late answer still
   * counts.
   */
  async settled(limit = ASIDE_WAIT_MS): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLate = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, limit);
    });
    await Promise.race([this.#newest, tooLate]);
    clearTimeout(timer);
  }

  /**
   * The connection is back while its page still loads for the first time: what is there has just come and is not asked
   * for again. `keep`: a load on its way that refreshes a value goes on as well, instead of a new one, and is sent once
   * more if it fails.
   */
  again(keep = false): void {
    if (keep && this.busy) this.#again = true;
    else if (this.busy || this.status === 'failed') void this.load(true);
  }

  /** What it shows may have changed: an answer still on its way no longer counts, and the next load asks anew. */
  drop(): void {
    this.#seq++;
    this.busy = false;
  }

  /** What it showed no longer holds, `last` as well: unknown until an answer comes, also the one on its way. */
  forget(): void {
    this.value = this.last = null;
  }

  async #load(): Promise<void> {
    if (this.#disposed) return;
    const seq = ++this.#seq;
    const current = () => seq === this.#seq && !this.#disposed;
    this.#again = false;
    this.busy = true;
    try {
      const value = await this.#request();
      if (!current()) return;
      this.value = this.last = value;
      this.status = 'ready';
    } catch {
      if (!current()) return;
      if (this.#again) {
        await this.#load();
        return;
      }
      this.value = null;
      this.status = 'failed';
    } finally {
      if (current()) this.busy = false;
    }
  }

  dispose(): void {
    this.#disposed = true;
  }
}
