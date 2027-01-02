/**
 * Account › Notifications against `GET`/`PUT notifications/settings`: per
 * source (the hub, then the user's apps with topics) the topics with the
 * user's channels – the bell (`app`), email and push, each switched on its
 * own. Locked channels (the hub's security topic: bell and email) cannot be
 * switched.
 *
 * What shows is what the server last confirmed, with the changes on their way
 * over it: a switch changes at once, and one that fails goes back by itself.
 * Every answer has the whole settings. Changes go out one after the other, so
 * the newest answer to one counts, over any read that began before it, which
 * may be older. A change that failed may have arrived all the same (its answer
 * got lost): once none is on its way, the settings are read again, and so they
 * are when the tab shows again (`follow`), as another one may have changed
 * them. A read that fails, one of these or the first, is due when the
 * connection is back (`reload`).
 */
import { api, failText, isApiError, ui } from '@roedy/ui';
import { Failure } from '#lib/load.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { session } from '#lib/state/session.svelte.ts';

export type Channel = 'app' | 'email' | 'push';

/** The channels in the order the page shows them. */
export const CHANNELS: readonly Channel[] = ['app', 'email', 'push'];

export interface NotificationTopic {
  id: string;
  name: string;
  description: string | null;
  channels: Channel[];
  defaults: Channel[];
  locked: Channel[];
}

export interface NotificationSource {
  /** `null`: the hub's own topics. */
  app: { slug: string; name: string; icon: string | null } | null;
  topics: NotificationTopic[];
}

export type SettingsStatus = 'loading' | 'ready' | 'failed';

/** How long the page waits for an answer: one that stalls neither hides "Try again" nor holds up the next change. */
export const ANSWER_MS = 15_000;

/** Answer to reading and to every change. */
interface Answer {
  sources: NotificationSource[];
}

/** A topic's channels to save; `null`: its defaults. */
interface Change {
  /** The app's slug; `null`: the hub. */
  app: string | null;
  topic: string;
  channels: Channel[] | null;
}

/** What "Recommended settings" gives a topic: its defaults and what is locked. */
const recommended = ({ defaults, locked }: NotificationTopic): Channel[] =>
  CHANNELS.filter((c) => defaults.includes(c) || locked.includes(c));

export class NotificationSettings {
  sources = $state<NotificationSource[]>([]);
  status = $state<SettingsStatus>('loading');
  readonly #failure = new Failure();
  /** Text of the failed first load. */
  readonly failure = $derived(this.#failure.text);
  /** The failed first load runs again: its card stays until the answer, the button busy. */
  retrying = $state(false);
  /** "Recommended settings" is on its way. */
  recommending = $state(false);

  /** The settings as the server last confirmed them. */
  #confirmed: NotificationSource[] = [];
  /** The changes on their way or waiting, oldest first. */
  #open: Change[] = [];
  /** Settles with the newest of them. */
  #queue: Promise<unknown> = Promise.resolve();
  /**
   * The read on its way that counts: the newest one, until a change is answered. `again`: the connection came back
   * meanwhile.
   */
  #read: { again: boolean } | null = null;
  /**
   * What shows may not be what the server has, and nothing was read since: a change failed, the tab showed again, or the
   * hub writes in another language.
   */
  #due = false;
  #disposed = false;

  /** Reads the settings. */
  async load(): Promise<void> {
    if (this.#disposed) return;
    const read = (this.#read = { again: false });
    const counts = () => read === this.#read && !this.#disposed;
    try {
      const { sources } = await api<Answer>('GET', 'notifications/settings', undefined, {
        signal: AbortSignal.timeout(ANSWER_MS),
      });
      if (!counts()) return;
      this.#confirm(sources);
      this.status = 'ready';
    } catch (error) {
      if (!counts()) return;
      if (read.again) return this.load();
      this.#read = null;
      // Without a session the account reloads, the layout then shows the sign-in.
      if (isApiError(error, 401)) void session.refreshUser().catch(() => {});
      // Read again in the background: the page keeps what it shows.
      if (this.status === 'ready') return;
      this.#failure.error = error;
      this.status = 'failed';
    }
  }

  /** "Try again" of the failed first load. */
  async retry(): Promise<void> {
    if (this.retrying || this.#disposed) return;
    this.retrying = true;
    await this.load();
    this.retrying = false;
  }

  /**
   * The connection is back (`network.onReturn`): what could not be read is read again. A read on its way is not dropped
   * for a new one, as often its own answer is what brought the connection back; it is sent once more if it fails.
   */
  reload(): void {
    if (this.#read) this.#read.again = true;
    else if (this.status === 'failed') void this.retry();
    else if (this.#due) void this.load();
  }

  /** The tab shows again: read again, unless the answer to a read or a change on its way has the settings anyway. */
  follow(): void {
    if (!this.#open.length) this.#due = true;
    this.reload();
  }

  /**
   * The hub writes in another language by now: reads the topics once more, in place of a read on its way. After the
   * changes on their way, as the answer to one of them may still have the names from before.
   */
  async renew(): Promise<void> {
    await this.#queue;
    this.#due = true;
    await this.load();
  }

  /**
   * Switches `channel` for a topic of `app` (`null`: the hub); locked channels stay. Resolves `true` once the
   * server saved it.
   */
  toggle(app: string | null, topic: NotificationTopic, channel: Channel): Promise<boolean> {
    if (topic.locked.includes(channel)) return Promise.resolve(false);
    const channels = CHANNELS.filter((c) => topic.channels.includes(c) !== (c === channel));
    const saved = this.#send({ app, topic: topic.id, channels });
    this.#show();
    return saved;
  }

  /** "Recommended settings": every topic back to its defaults. Resolves `true` once the server saved every one. */
  async recommend(): Promise<boolean> {
    this.recommending = true;
    const sent = this.sources.flatMap(({ app, topics }) =>
      topics
        .filter((topic) => CHANNELS.some((c) => recommended(topic).includes(c) !== topic.channels.includes(c)))
        .map((topic) => this.#send({ app: app?.slug ?? null, topic: topic.id, channels: null })),
    );
    this.#show();
    const saved = await Promise.all(sent);
    this.recommending = false;
    return saved.every(Boolean);
  }

  /**
   * Sends a change after those before it; `true` once the server saved it, for a session that is still there. It is for
   * the session it was made in: one still waiting when that ends (signed out, another account or a new sign-in) goes
   * nowhere – here, and on the server, which checks it against the cookie's session. The page may be left meanwhile.
   */
  #send(change: Change): Promise<boolean> {
    const owner = session.current?.id;
    const signedIn = () => !!owner && session.current?.id === owner;
    this.#open.push(change);
    const saved = this.#queue.then(async () => {
      let sources: NotificationSource[] | null = null;
      try {
        if (signedIn()) {
          const body = { ...change, session: owner };
          const signal = AbortSignal.timeout(ANSWER_MS);
          ({ sources } = await api<Answer>('PUT', 'notifications/settings', body, { signal }));
        }
      } catch (error) {
        // As for every other setting (the layout's `prefs.error`). Refused for the ended session: nothing was changed, and
        // there is nothing to report.
        if (signedIn() && !isApiError(error, 409, 'session_mismatch')) ui.toasts.error(failText(error, m.error_pref()));
      }
      this.#open = this.#open.filter((c) => c !== change);
      if (sources) this.#confirm(sources);
      else {
        this.#due = true;
        this.#show();
        // The answer to a change still waiting has the whole settings, too.
        if (!this.#open.length) void this.load();
      }
      return !!sources && signedIn();
    });
    this.#queue = saved;
    return saved;
  }

  /** The server has `sources`. A read still on its way began before this answer. */
  #confirm(sources: NotificationSource[]): void {
    this.#confirmed = sources;
    this.#read = null;
    this.#due = false;
    this.#show();
  }

  /** Shows what the server has, with the changes on their way over it. */
  #show(): void {
    if (this.#disposed) return;
    const sources = structuredClone(this.#confirmed);
    for (const { app, topic: id, channels } of this.#open) {
      const source = sources.find((s) => (s.app?.slug ?? null) === app);
      const topic = source?.topics.find((t) => t.id === id);
      if (topic) topic.channels = channels ?? recommended(topic);
    }
    this.sources = sources;
  }

  /** The page is gone: late answers change nothing on it anymore. */
  dispose(): void {
    this.#disposed = true;
  }
}
