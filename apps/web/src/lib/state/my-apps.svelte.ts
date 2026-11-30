/**
 * The signed-in user's apps (`GET apps`) for the header's apps menu and the
 * search across apps: loaded when first needed and again when they are older
 * than {@link STALE_MS}; the home page hands over what it loaded itself
 * (`set`). A failed load keeps what there was. Discarded with the account.
 */
import { api } from '@roedy/ui';
import type { HomeApp } from '#lib/apps.ts';

/** Apps older than this are loaded again when needed. */
export const STALE_MS = 30_000;

class MyApps {
  apps = $state<HomeApp[]>([]);
  #at = 0;
  #pending: Promise<void> | null = null;

  /** Loads the apps unless they are fresh; one request at a time. */
  load(): Promise<void> {
    if (this.#at && Date.now() - this.#at < STALE_MS) return Promise.resolve();
    this.#pending ??= api<{ apps: HomeApp[] }>('GET', 'apps')
      .then(({ apps }) => this.set(apps))
      .catch(() => {})
      .finally(() => {
        this.#pending = null;
      });
    return this.#pending;
  }

  set(apps: HomeApp[]): void {
    this.apps = apps;
    this.#at = Date.now();
  }

  reset(): void {
    this.apps = [];
    this.#at = 0;
  }
}

export const myApps = new MyApps();
