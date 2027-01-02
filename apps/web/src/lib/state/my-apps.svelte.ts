/**
 * The signed-in user's apps (`GET apps`) for the header's apps menu and the
 * search across apps: loaded when first needed and again when they are older
 * than {@link STALE_MS}; the home page hands over what it loaded itself
 * (`set`). A failed load keeps what there was. Discarded with the account:
 * an answer to a request from before `reset` (or older than a `set`) is dropped.
 * Names and descriptions are in the user's language: once the hub writes in
 * another one, the apps load again (`renew`).
 */
import { api } from '@roedy/ui';
import type { HomeApp } from '#lib/apps.ts';

/** Apps older than this are loaded again when needed. */
export const STALE_MS = 30_000;

class MyApps {
  apps = $state<HomeApp[]>([]);
  #at = 0;
  #pending: Promise<void> | null = null;
  /** Counts `set`, `reset` and `renew`: a request answers only the generation it started in. */
  #gen = 0;
  /** How the home page loads them, while it is open. */
  #home: (() => void) | null = null;

  /** Loads the apps unless they are fresh; one request at a time. */
  load(): Promise<void> {
    if (this.#at && Date.now() - this.#at < STALE_MS) return Promise.resolve();
    if (this.#pending) return this.#pending;
    const gen = this.#gen;
    const pending: Promise<void> = api<{ apps: HomeApp[] }>('GET', 'apps')
      .then(({ apps }) => {
        if (gen === this.#gen) this.set(apps);
      })
      .catch(() => {})
      .finally(() => {
        if (this.#pending === pending) this.#pending = null;
      });
    this.#pending = pending;
    return pending;
  }

  /** The hub writes in another language by now: loads them again, if there are any or they are on their way. */
  renew(): void {
    const some = this.apps.length > 0 || this.#pending !== null;
    this.#gen++;
    this.#pending = null;
    this.#at = 0;
    if (this.#home) this.#home();
    else if (some) void this.load();
  }

  /** The home page is open: it loads them itself, with `load` for `renew` too, and hands them over. Returns its end. */
  loadedBy(load: () => void): () => void {
    this.#home = load;
    return () => {
      if (this.#home === load) this.#home = null;
    };
  }

  set(apps: HomeApp[]): void {
    this.#gen++;
    this.#pending = null;
    this.apps = apps;
    this.#at = Date.now();
  }

  reset(): void {
    this.#gen++;
    this.#pending = null;
    this.apps = [];
    this.#at = 0;
  }
}

export const myApps = new MyApps();
