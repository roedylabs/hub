/**
 * State module `session`: the public configuration (`GET public/config`: setup
 * and maintenance) and who is signed in (`GET session`, docs/app-contract.md ›
 * Browser API of the hub). Loads both at start; 401 from `session` means "not
 * signed in".
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/state/session.svelte.ts`)
 * without the banner (the frame's notice bar shows it), update hint, start copy, mail stores
 * and the polling of the configuration; the account comes from `GET session`
 * instead of `GET auth/me`.
 */
import {
  api,
  ApiError,
  isUnanswered,
  knownPrefs,
  type ApiOptions,
  type AvatarValues,
  type FontSize,
  type HubPrefs,
} from '@roedy/ui';
import type { SourceCode } from '#lib/apps.ts';
import { initialsOf } from '#lib/initials.ts';
import type { MaintenanceInfo } from '#lib/maintenance-note.ts';
import { m } from '#lib/paraglide/messages.js';

/**
 * The public configuration as far as the pages use it. Their brand is always the hub's, its logo and "Roedy Hub".
 */
export interface PublicConfig {
  setup_required: boolean;
  /** The system mail is set up (Administration › Email): the hub can send emails. */
  system_mail_configured?: boolean;
  /** Maintenance mode; `null` (or missing) while it is off. */
  maintenance?: MaintenanceInfo | null;
  /** Where the source code of this hub is: the operator of a changed one names its own (`ROEDY_SOURCE_URL`). */
  source?: SourceCode;
}

/** Response of `GET session` (docs/app-contract.md › `GET /api/v1/session`). */
export interface SessionInfo {
  user: {
    id: string;
    email: string;
    name: string;
    role: 'admin' | 'user';
    locale: 'en' | 'de';
    /** Photo and colour of the avatar (Account › Profile). */
    avatar: AvatarValues;
  };
  /** The shared settings for the apps; the hub's own pages use `GET settings` (`prefs`). */
  prefs: HubPrefs;
  session: { id: string; auth_time: number };
  hub: { start: string; account: string; admin: string | null; version: string };
}

/** The signed-in account as the pages use it. */
export type Me = SessionInfo['user'];

// Initials: first and last word (`#lib/initials.ts`, which the frame shares).
export { initialsOf };

/**
 * `BroadcastChannel` between the tabs: sign-in, sign-out, saved settings and a new name, photo or colour of the account.
 * A message is only the account's id.
 */
export const TAB_CHANNEL = 'roedy.hub.session';

/** Longest wait of the gateway's error page for the configuration (`loadConfig`); then it shows without it. */
export const CONFIG_WAIT_MS = 5_000;

export type SessionStatus = 'idle' | 'loading' | 'ready' | 'error';

export class Session {
  config = $state<PublicConfig | null>(null);
  user = $state<Me | null>(null);
  /** Session ID and time of the last sign-in (seconds) of `GET session`. */
  current = $state<SessionInfo['session'] | null>(null);
  /** The hub's version (the phone's list of settings shows it). */
  version = $state('');
  /** The account's font size, which `GET session` names a request before the settings are there (`prefs`). */
  fontSize = $state<FontSize | null>(null);
  status = $state<SessionStatus>('idle');
  /** Loading failed (`status` `error`): "offline" without a server response, otherwise "500". */
  failure = $state<'offline' | '500' | null>(null);

  /** The product's name, "Roedy Hub" in every language: the brand's beside the hub's logo, in titles and texts. */
  get appName(): string {
    return m.app_name();
  }
  authed = $derived(this.user !== null);
  isAdmin = $derived(this.user?.role === 'admin');
  setupRequired = $derived(this.config?.setup_required ?? false);
  /** Maintenance mode is on: everyone but administrators sees the maintenance page. */
  maintenance = $derived(this.config?.maintenance ?? null);
  /** The hub can send emails (Administration › Email); until known: yes, so that no page denies it by mistake. */
  systemMail = $derived(this.config?.system_mail_configured ?? true);
  userName = $derived(this.user?.name ?? '');
  initials = $derived(initialsOf(this.userName));
  /** The avatar: a photo or the initials on a colour; changed on Account › Profile (`setAvatar`). */
  avatar = $derived<AvatarValues>(this.user?.avatar ?? { photo: null, color: null });

  /** Counts `load()`: only the most recent one writes its result (an older one may finish later). */
  #loadSeq = 0;
  /** Counts requests and commits of the configuration: a response applies only if nothing newer started or landed. */
  #configSeq = 0;
  /** Numbers the requests that report the system mail (`askSystemMail`) and keeps the latest one answered. */
  #mailAsked = 0;
  #mailAnswered = 0;
  #meSeq = 0;
  /** Counts the avatars set here (`setAvatar`): the answer to a request from before one may still name the one before. */
  #avatars = 0;
  #ended: ((next: Me | null) => void) | null = null;
  #announced: (() => void) | null = null;
  /** `onEnd` is running: then this tab announces nothing; the others find out themselves or already know. */
  #ending = false;
  /** Channel of `watchTabs`; when sending over it, this tab does not receive its own announcement. */
  #channel: BroadcastChannel | null = null;

  /**
   * Loads configuration and account. Without an administrator (`setup_required`) it does not query `session`. The
   * setup calls it again after finishing. `signal` ends the requests early: with a deadline it counts as offline, but a
   * caller who no longer waits, as another attempt takes its place, leaves everything as it was.
   */
  async load(signal?: AbortSignal): Promise<void> {
    // Reloading (after the setup or "Try again") leaves the page in place until the response is there.
    if (this.status === 'idle') this.status = 'loading';
    const options: ApiOptions = signal ? { signal } : {};
    const load = ++this.#loadSeq;
    const asked = this.askSystemMail();
    try {
      const config = await api<PublicConfig>('GET', 'public/config', undefined, options);
      if (load !== this.#loadSeq) return;
      const seq = ++this.#meSeq;
      const info = config.setup_required ? null : await this.#fetch(options);
      if (load !== this.#loadSeq) return;
      // Both at once, otherwise the layout would redirect in between after half the state.
      this.#setConfig(config, asked);
      this.#configSeq++;
      if (seq === this.#meSeq) this.#settle(info);
      this.status = 'ready';
      this.failure = null;
    } catch (error) {
      // A newer load has started in the meantime: its result applies.
      if (load !== this.#loadSeq) return;
      if (signal?.aborted && !isUnanswered(signal.reason)) return;
      this.failure = error instanceof ApiError ? '500' : 'offline';
      this.status = 'error';
    }
  }

  /**
   * Reloads the public configuration only (maintenance mode began or ended); a failure keeps the one there is. Its
   * answer applies only if no newer refresh started and no `load()` started or landed meanwhile. `false` if it failed.
   */
  async refreshConfig(): Promise<boolean> {
    const load = this.#loadSeq;
    const own = ++this.#configSeq;
    const asked = this.askSystemMail();
    try {
      const config = await api<PublicConfig>('GET', 'public/config');
      if (load === this.#loadSeq && own === this.#configSeq && this.status === 'ready') this.#setConfig(config, asked);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Loads the public configuration alone, for the gateway's error page, which shows without the session (the layout
   * loads nothing there): the maintenance notice. One that is there already stays; without an answer within
   * `CONFIG_WAIT_MS` the page shows without it.
   */
  async loadConfig(): Promise<void> {
    if (this.config) return;
    try {
      const config = await api<PublicConfig>('GET', 'public/config', undefined, {
        signal: AbortSignal.timeout(CONFIG_WAIT_MS),
      });
      this.config ??= config;
    } catch {
      // The page shows without it.
    }
  }

  /** A request whose answer reports the system mail starts: its number, for `setSystemMail`. */
  askSystemMail(): number {
    return ++this.#mailAsked;
  }

  /**
   * What another answer than the configuration's says about the system mail (`GET auth/me`, a link sent or not), for
   * every page. `asked` is the number of its request: the answer to a later one stays, whichever arrives first.
   */
  setSystemMail(configured: boolean, asked = this.askSystemMail()): void {
    if (!this.config || asked < this.#mailAnswered) return;
    this.#mailAnswered = asked;
    if (this.config.system_mail_configured !== configured)
      this.config = { ...this.config, system_mail_configured: configured };
  }

  /** Applies the configuration of request `asked`; what a later request said about the system mail stays. */
  #setConfig(config: PublicConfig, asked: number): void {
    if (this.config && asked < this.#mailAnswered) {
      this.config = { ...config, system_mail_configured: this.systemMail };
      return;
    }
    this.#mailAnswered = asked;
    this.config = config;
  }

  /**
   * Reloads the account this tab shows. Where it shows nobody there is nothing to reload: the late answer to a request
   * from before a sign-out would bring up whoever has signed in elsewhere since, without their settings.
   */
  async refreshUser(): Promise<void> {
    if (this.user) await this.loadUser();
  }

  /** Loads whoever is signed in now, after a sign-in here: for `loadSession` (`account.ts`), with the settings. */
  async loadUser(): Promise<void> {
    // Only the most recent query counts: an older response (e.g. "signed out" from before sign-in) would otherwise discard the new session.
    const seq = ++this.#meSeq;
    const avatars = this.#avatars;
    const info = await this.#fetch();
    if (seq !== this.#meSeq) return;
    if (info && this.user?.id === info.user.id && avatars !== this.#avatars) {
      // One was set here meanwhile. An answer with another one is older than that, or newer, from another tab: once more.
      const { photo, color } = info.user.avatar;
      if (photo !== this.user.avatar.photo || color !== this.user.avatar.color) return this.loadUser();
    }
    this.#settle(info);
  }

  /** The avatar after a change on Account › Profile, at once in header, account menu and settings. */
  setAvatar(avatar: AvatarValues): void {
    this.#avatars++;
    if (this.user) this.user = { ...this.user, avatar };
  }

  /** Signed out in this tab: a `session` request that is still running must not bring the account back. */
  forget(): void {
    this.#meSeq++;
    this.user = null;
    this.current = null;
    this.fontSize = null;
  }

  /**
   * Callback when the server reports no account or a different one instead of the signed-in account: the session
   * ended without signing out in this tab (expiry, sign-out in another tab, ended by the administration) or another
   * tab signed in a different account. Runs before `next` applies.
   */
  onEnd(handler: (next: Me | null) => void): void {
    this.#ended = handler;
  }

  /**
   * Callback when another tab announces this tab's account: it saved settings or the account's name, photo or colour, or
   * signed in with it again.
   */
  onAnnounced(handler: () => void): void {
    this.#announced = handler;
  }

  #settle(info: SessionInfo | null): void {
    const user = info?.user ?? null;
    this.current = info?.session ?? null;
    this.fontSize = knownPrefs(info?.prefs).font_size ?? null;
    if (info) this.version = info.hub.version;
    const before = this.user?.id;
    if (before === undefined || before === user?.id) {
      this.user = user;
      return;
    }
    this.#ending = true;
    try {
      this.#ended?.(user);
    } finally {
      // Even if discarding fails, the server's state applies.
      this.#ending = false;
      this.user = user;
    }
  }

  /**
   * Tells the other tabs of this browser which account is signed in now: after sign-in, sign-out, saved settings and a
   * new name, photo or colour.
   */
  announce(): void {
    if (this.#ending || typeof BroadcastChannel === 'undefined') return;
    const own = this.#channel;
    const channel = own ?? new BroadcastChannel(TAB_CHANNEL);
    channel.postMessage(this.user?.id ?? null);
    if (!own) channel.close();
  }

  /**
   * Listens to `announce` of the other tabs: if one names an account other than this tab's, it reloads `session`
   * (then `onEnd` takes effect), otherwise `onAnnounced` does. The content of the message decides nothing else; the
   * server stays authoritative. Returns the cleanup.
   */
  watchTabs(): () => void {
    if (typeof BroadcastChannel === 'undefined') return () => {};
    const channel = new BroadcastChannel(TAB_CHANNEL);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (this.status !== 'ready' || !this.user) return;
      if (event.data === this.user.id) this.#announced?.();
      else void this.refreshUser().catch(() => {});
    };
    this.#channel = channel;
    return () => {
      if (this.#channel === channel) this.#channel = null;
      channel.close();
    };
  }

  async #fetch(options: ApiOptions = {}): Promise<SessionInfo | null> {
    try {
      return await api<SessionInfo>('GET', 'session', undefined, options);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  }
}

export const session = new Session();
