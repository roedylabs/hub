/**
 * State module `push`: web push on this device for Settings › Notifications
 * – the states of the device's switch (`ask|busy|denied|none|ios|active`),
 * the hub's service worker at the root of the origin and the subscription
 * of this session.
 *
 * - **Turning on** (`request`): `Notification.requestPermission()` →
 *   registering `/service-worker.js` (scope `/`) → `GET push/vapid-public-key`
 *   → `pushManager.subscribe` → `POST push/subscriptions`. The browser
 *   remembers which account subscribed it (`roedy.hub.push`).
 * - **Active** means: permission granted and the hub knows this browser for
 *   this session (`current`). Which topics arrive by push the user chooses
 *   per topic.
 * - **Silent registration** (`resume` after the start with a session and
 *   after every sign-in, `refresh` on opening the page): subscriptions end
 *   with the session, so a browser with permission and a subscription of the
 *   same account registers again. Another account's subscription is
 *   unsubscribed instead: nobody gets someone else's push after signing in on
 *   a shared browser. If the key no longer matches (a new instance), a new
 *   subscription replaces it. Without permission nothing is registered.
 * - **Turning off** (`off`): `DELETE push/subscriptions/:id`, then
 *   `unsubscribe()` – on this device; the user's other browsers keep theirs.
 * - **Test** (`test`): `POST push/test`; 409 `no_subscription` registers the
 *   browser again and tries once more.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/push.svelte.ts`) without the
 * channel setting `nCh.push` (the hub has channels per topic) and the
 * messages from the service worker, plus the account check.
 */
import { AppWorker, api, failText, isApiError, ui } from '@roedy/ui';
import { dev } from '$app/env';
import { m } from '#lib/paraglide/messages.js';
import { browserSubscription } from '#lib/push-keys.ts';

/** States of the device's push switch. */
export type PushStatus = 'ask' | 'busy' | 'denied' | 'none' | 'ios' | 'active';

/** Support in the browser: yes, not at all, or iPhone/iPad without the home screen. */
export type PushSupport = 'yes' | 'none' | 'ios';

/** Entry from `GET/POST push/subscriptions`. */
export interface PushSubscriptionEntry {
  id: string;
  endpoint: string;
  device: string;
  created_at: string;
  expires_at: string | null;
  current: boolean;
}

/** The account that subscribed this browser (`localStorage`, in the hub's namespace). */
export const OWNER_KEY = 'roedy.hub.push';

/** The hub's service worker and its scope, the root of the origin. */
export const WORKER_SCRIPT = '/service-worker.js';
export const WORKER_SCOPE = '/';

/** What the module needs from the browser; replaceable in tests. */
export interface PushEnv {
  support(): PushSupport;
  permission(): NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  /** The hub's registration, registered on the first call. */
  register(): Promise<ServiceWorkerRegistration>;
  /** The hub's registration if there is one, without registering. */
  existing(): Promise<ServiceWorkerRegistration | null>;
  storage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

/** iPhone or iPad (iPadOS reports itself as a Mac with touch). */
export function isAppleMobile(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): boolean {
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

/**
 * Support for web push: service worker, `PushManager` and `Notification`.
 * On iPhone and iPad push exists only for the app on the home screen
 * (`navigator.standalone === false` in the browser).
 */
export function pushSupport(win: Window & typeof globalThis): PushSupport {
  const nav = win.navigator as Navigator & { standalone?: boolean };
  const supported = 'serviceWorker' in nav && 'PushManager' in win && 'Notification' in win;
  if (supported && nav.standalone !== false) return 'yes';
  return isAppleMobile(nav) ? 'ios' : supported ? 'yes' : 'none';
}

const worker = new AppWorker({
  dev,
  script: WORKER_SCRIPT,
  scope: WORKER_SCOPE,
  // The hub's worker keeps no app shell: no new-build detection.
  updated: { current: false, check: () => Promise.resolve(false) },
});

const browserEnv: PushEnv = {
  support: () => (typeof window === 'undefined' ? 'none' : pushSupport(window)),
  permission: () => (typeof Notification === 'undefined' ? 'default' : Notification.permission),
  requestPermission: () => Notification.requestPermission(),
  register: () => worker.register(),
  existing: async () => {
    const registration = await navigator.serviceWorker?.getRegistration(WORKER_SCOPE);
    // `getRegistration` also finds a registration whose scope only contains the path; only the hub's counts.
    return registration && new URL(registration.scope).pathname === WORKER_SCOPE ? registration : null;
  },
  storage: () => (typeof localStorage === 'undefined' ? null : localStorage),
};

export class Push {
  env: PushEnv = browserEnv;
  support = $state<PushSupport>('none');
  permission = $state<NotificationPermission>('default');
  busy = $state(false);
  /** This browser's subscription as the hub knows it for this session. */
  current = $state<PushSubscriptionEntry | null>(null);

  status: PushStatus = $derived.by(() => {
    if (this.busy) return 'busy';
    if (this.support !== 'yes') return this.support;
    if (this.permission === 'denied') return 'denied';
    return this.permission === 'granted' && this.current ? 'active' : 'ask';
  });

  /** Counts `reset()`; answers from an earlier session expire. */
  #generation = 0;
  /** The signed-in account. */
  #user: string | null = null;
  /** A running silent registration; turning off waits for it, so that it cannot subscribe again afterwards. */
  #silentRun: Promise<void> = Promise.resolve();

  /** Reads support and permission again (without the server). */
  readEnv(): void {
    this.support = this.env.support();
    this.permission = this.support === 'yes' ? this.env.permission() : 'default';
  }

  /** After the start with a session and after every sign-in: registers this browser again for `user`. */
  resume(user: string): Promise<void> {
    this.#user = user;
    return this.refresh();
  }

  /** Settings › Notifications opened: registers this browser silently (200 for a known endpoint). */
  async refresh(): Promise<void> {
    this.readEnv();
    if (this.support !== 'yes' || this.permission !== 'granted') {
      this.current = null;
      return;
    }
    const run = this.#silentRun.then(() => this.#silent());
    this.#silentRun = run;
    await run;
  }

  /** "Turn on": asks for permission and subscribes this browser. */
  async request(): Promise<void> {
    if (this.busy) return;
    this.readEnv();
    if (this.support !== 'yes') return;
    const generation = this.#generation;
    this.busy = true;
    try {
      const permission = this.permission === 'granted' ? 'granted' : await this.env.requestPermission();
      if (generation !== this.#generation) return;
      this.permission = permission;
      if (permission === 'granted') {
        await this.#subscribe(await this.env.register(), generation);
        if (generation === this.#generation) ui.toasts.show(m.push_toast_on(), 'ti-device-mobile-message');
      } else if (permission === 'default') {
        ui.toasts.show(m.push_toast_no_decision());
      }
    } catch (error) {
      if (generation === this.#generation) ui.toasts.error(failText(error, m.push_failed()));
    } finally {
      if (generation === this.#generation) this.busy = false;
    }
  }

  /** "Check again" while the browser blocks notifications. */
  retry(): void {
    this.readEnv();
    if (this.permission === 'denied') ui.toasts.show(m.push_toast_still_blocked(), 'ti-ban');
    else void this.refresh();
  }

  /** "Send a test". */
  async test(): Promise<void> {
    const generation = this.#generation;
    try {
      try {
        await api('POST', 'push/test');
      } catch (error) {
        // The subscription ended with an earlier session: register again, then once more.
        if (!isApiError(error, 409, 'no_subscription')) throw error;
        await this.#subscribe(await this.env.register(), generation);
        if (generation !== this.#generation) return;
        await api('POST', 'push/test');
      }
      ui.toasts.show(m.push_toast_test(), 'ti-send');
    } catch (error) {
      ui.toasts.error(failText(error, m.push_failed()));
    }
  }

  /** "Turn off": removes this browser's subscription at the hub and in the browser. */
  async off(): Promise<void> {
    const generation = this.#generation;
    this.busy = true;
    try {
      await this.#silentRun;
      // Signed out while waiting: `current` may be the next account's by now.
      if (generation !== this.#generation) return;
      const current = this.current;
      if (current) {
        try {
          await api('DELETE', `push/subscriptions/${encodeURIComponent(current.id)}`);
        } catch (error) {
          if (!isApiError(error, 404)) throw error;
        }
      }
      const registration = await this.env.existing().catch(() => null);
      const subscription = await registration?.pushManager.getSubscription().catch(() => null);
      // Signed out meanwhile: the browser may belong to the next account by now; leave it alone.
      if (generation !== this.#generation) return;
      await subscription?.unsubscribe().catch(() => false);
      this.env.storage()?.removeItem(OWNER_KEY);
      if (generation !== this.#generation) return;
      this.current = null;
      ui.toasts.show(m.push_toast_off(), 'ti-bell-off');
    } catch (error) {
      if (generation === this.#generation) ui.toasts.error(failText(error));
    } finally {
      if (generation === this.#generation) this.busy = false;
    }
  }

  /** Signed out: forgets the account (the browser's subscription stays for the next sign-in of the same account). */
  reset(): void {
    this.#generation++;
    this.#user = null;
    this.busy = false;
    this.current = null;
  }

  /**
   * Registers an existing subscription of this account again; another account's goes. Errors stay silent: without a
   * registration the page offers to turn push on.
   */
  async #silent(): Promise<void> {
    const generation = this.#generation;
    try {
      const registration = await this.env.existing();
      const subscription = await registration?.pushManager.getSubscription();
      if (generation !== this.#generation) return;
      if (!registration || !subscription) {
        this.current = null;
        return;
      }
      // Signed out: the subscription stays for the next sign-in of its account.
      if (this.#user === null) {
        this.current = null;
        return;
      }
      const owner = this.env.storage()?.getItem(OWNER_KEY) ?? null;
      if (owner !== this.#user) {
        await subscription.unsubscribe().catch(() => false);
        this.env.storage()?.removeItem(OWNER_KEY);
        if (generation === this.#generation) this.current = null;
        return;
      }
      await this.#subscribe(registration, generation);
    } catch {
      if (generation === this.#generation) this.current = null;
    }
  }

  /**
   * A subscription posted for a session that has ended meanwhile must not stay for whichever session the request
   * went with. A newer session that has adopted the browser (its account in `OWNER_KEY`) owns the entry now – the
   * hub keeps the ID when an endpoint moves –, so it stays. Otherwise the entry goes; if that fails (offline, or the
   * entry is another account's: 404), the browser's subscription ends, so that its push service answers 410 and the
   * hub drops the entry with the next message.
   */
  async #dropStale(id: string, subscription: PushSubscription): Promise<void> {
    const adopted = () => this.#user !== null && this.env.storage()?.getItem(OWNER_KEY) === this.#user;
    if (adopted()) return;
    const deleted = await api('DELETE', `push/subscriptions/${encodeURIComponent(id)}`).then(
      () => true,
      () => false,
    );
    if (adopted()) {
      // Adopted while the DELETE was on its way: register the newer session's entry again – queued behind the
      // running registration, so not awaited here (that would wait for itself).
      void this.refresh().catch(() => undefined);
      return;
    }
    if (!deleted) await subscription.unsubscribe().catch(() => false);
  }

  /**
   * Subscribes the browser (the existing subscription, otherwise a new one) for the account of `generation` and
   * remembers the entry. Once that account has signed out nothing more goes out: whoever is signed in by then has not
   * asked for push.
   */
  async #subscribe(registration: ServiceWorkerRegistration, generation: number): Promise<void> {
    if (generation !== this.#generation) return;
    const { key } = await api<{ key: string }>('GET', 'push/vapid-public-key');
    if (generation !== this.#generation) return;
    const subscription = await browserSubscription(registration.pushManager, key);
    if (generation !== this.#generation) return;
    const entry = await api<PushSubscriptionEntry>('POST', 'push/subscriptions', subscription.toJSON());
    if (generation !== this.#generation) {
      await this.#dropStale(entry.id, subscription);
      return;
    }
    if (this.#user) this.env.storage()?.setItem(OWNER_KEY, this.#user);
    this.current = entry;
  }
}

export const push = new Push();
