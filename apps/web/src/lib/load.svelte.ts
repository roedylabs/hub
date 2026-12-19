/**
 * Two parts of how a page loads: the load it has nothing to show without – the first one, and "Try again" on the card
 * of one that failed (`Retry`) –, and what it shows beside its main contents, loaded on its own (`Aside`).
 */

/**
 * The first load and "Try again": the card of a failed one stays, its button busy (`running`), until the answer. If
 * the connection returns meanwhile (`again`), the load is not dropped for a new one: it is sent once more only if it
 * fails.
 */
export class Retry {
  running = $state(false);
  #again = false;

  /** Runs `load`; a second click while it runs does nothing. `failed`: whether something is still missing. */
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

  again(): void {
    this.#again = true;
  }
}

/** The longest a page waits for something beside its main contents. */
export const ASIDE_WAIT_MS = 5_000;

/**
 * Something a page shows beside its main contents. The newest load decides; one that fails leaves `value` unknown
 * again (`null`), not as it was: by then it may have changed. Nothing is written after `dispose`.
 */
export class Aside<T> {
  value = $state.raw<T | null>(null);
  status = $state<'loading' | 'ready' | 'failed'>('loading');
  /** A load is on its way. */
  busy = $state(false);

  readonly #request: () => Promise<T>;
  #seq = 0;
  #disposed = false;

  constructor(request: () => Promise<T>) {
    this.#request = request;
  }

  /**
   * Loads it (again), `busy` until the answer; never rejects. Who waits for it goes on after `ASIDE_WAIT_MS` without
   * one. Only the wait ends, not the request: a late answer still counts, and a request that ran out of time would
   * count as a lost connection, although the hub did answer.
   */
  async load(): Promise<void> {
    let limit: ReturnType<typeof setTimeout> | undefined;
    const tooLate = new Promise<void>((resolve) => {
      limit = setTimeout(resolve, ASIDE_WAIT_MS);
    });
    await Promise.race([this.#load(), tooLate]);
    clearTimeout(limit);
  }

  async #load(): Promise<void> {
    if (this.#disposed) return;
    const seq = ++this.#seq;
    const current = () => seq === this.#seq && !this.#disposed;
    this.busy = true;
    try {
      const value = await this.#request();
      if (!current()) return;
      this.value = value;
      this.status = 'ready';
    } catch {
      if (!current()) return;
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
