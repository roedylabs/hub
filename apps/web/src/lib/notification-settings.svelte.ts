/**
 * Settings › Notifications against `GET`/`PUT notifications/settings`: per
 * source (the hub, then the user's apps with topics) the topics with the
 * user's channels – the bell (`app`), email and push, each switched on its
 * own. Locked channels (the hub's security topic: bell and email) cannot be
 * switched.
 *
 * A switch changes at once; the server answers with the whole settings,
 * which replace the shown ones. Changes go out one after the other, so that
 * a later answer never shows an earlier state; a failure toasts, and once
 * the last queued change is through the settings load again – not before,
 * or the load could show a state from before a change still on its way.
 */
import { api, isApiError, loadFailText, Loading, ui } from '@roedy/ui';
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

export class NotificationSettings {
  sources = $state<NotificationSource[]>([]);
  status = $state<SettingsStatus>('loading');
  failure = $state('');
  readonly loading = new Loading();

  #queue: Promise<void> = Promise.resolve();
  /** Changes sent or waiting. */
  #pending = 0;
  /** A change failed: load once the queue is empty. */
  #failed = false;
  #seq = 0;
  #disposed = false;
  /** The sources as the server last confirmed them: what shows again if a failed change cannot be read back. */
  #confirmed: NotificationSource[] = [];
  /** Counts the loads that succeeded. */
  #loads = 0;
  /** Counts the changes sent: a fallback after a failure must not undo a newer one. */
  #sends = 0;

  start(): void {
    void this.load();
  }

  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      const { sources } = await this.loading.run(
        api<{ sources: NotificationSource[] }>('GET', 'notifications/settings'),
      );
      if (seq !== this.#seq || this.#disposed) return;
      this.#confirm(sources);
      this.#loads += 1;
      this.status = 'ready';
    } catch (error) {
      if (seq !== this.#seq || this.#disposed || this.status === 'ready') return;
      this.failure = loadFailText(error);
      this.status = 'failed';
    }
  }

  retry(): void {
    this.status = 'loading';
    void this.load();
  }

  /** Whether the user gets the topic on `channel`. */
  static has(topic: NotificationTopic, channel: Channel): boolean {
    return topic.channels.includes(channel);
  }

  /**
   * Switches `channel` for a topic of `app` (`null`: the hub); locked channels stay. Resolves `true` once the
   * server saved it.
   */
  toggle(app: string | null, topic: NotificationTopic, channel: Channel): Promise<boolean> {
    if (topic.locked.includes(channel)) return Promise.resolve(false);
    const on = !NotificationSettings.has(topic, channel);
    const others = topic.channels.filter((c) => c !== channel);
    const channels: Channel[] = CHANNELS.filter((c) => (c === channel ? on : others.includes(c)));
    // At once on the page; the answer replaces it.
    topic.channels = channels;
    return this.#send(app, topic.id, channels);
  }

  /** "Recommended settings": every topic back to its defaults. Resolves `true` once the server saved every one. */
  async recommend(): Promise<boolean> {
    const sent: Promise<boolean>[] = [];
    for (const source of this.sources) {
      for (const topic of source.topics) {
        const target = CHANNELS.filter((c) => topic.defaults.includes(c) || topic.locked.includes(c));
        if (target.length === topic.channels.length && target.every((c) => topic.channels.includes(c))) continue;
        topic.channels = target;
        sent.push(this.#send(source.app?.slug ?? null, topic.id, null));
      }
    }
    return (await Promise.all(sent)).every(Boolean);
  }

  /** Sends one topic's channels (`null`: its defaults), after the changes before it; `true` once it is saved. */
  #send(app: string | null, topic: string, channels: Channel[] | null): Promise<boolean> {
    const seq = ++this.#seq;
    this.#sends += 1;
    this.#pending += 1;
    // The session the change was made in: a change still waiting when it ends (signed out, another account or a new
    // sign-in) goes nowhere – here, and on the server, which checks it against the cookie's session.
    const owner = session.current?.id;
    const done = this.#queue.then(async () => {
      let saved = false;
      try {
        if (!owner || session.current?.id !== owner) {
          // Not sent: what shows is read again from the server once the queue is through.
          this.#failed = true;
          return false;
        }
        const { sources } = await api<{ sources: NotificationSource[] }>('PUT', 'notifications/settings', {
          app,
          topic,
          channels,
          session: owner,
        });
        saved = true;
        if (!this.#disposed) {
          // The newest answer shows; every answer is what the server has now.
          this.#confirmed = structuredClone(sources);
          if (seq === this.#seq) this.sources = sources;
        }
      } catch (error) {
        if (this.#disposed) return false;
        // Made in a session that has ended meanwhile: nothing was changed and nothing to report, but what shows is
        // read again from the server.
        if (isApiError(error, 409, 'session_mismatch')) {
          this.#failed = true;
          return false;
        }
        ui.toasts.error(m.nt_save_failed());
        this.#failed = true;
      } finally {
        this.#pending -= 1;
        if (this.#pending === 0 && this.#failed && !this.#disposed) {
          this.#failed = false;
          const loads = this.#loads;
          const sends = this.#sends;
          await this.load();
          // Not read back either: what the server last confirmed shows again, not the unsaved change – unless a
          // newer change came meanwhile, which shows and reconciles itself.
          if (loads === this.#loads && sends === this.#sends && !this.#disposed) {
            this.sources = structuredClone(this.#confirmed);
          }
        }
      }
      return saved;
    });
    this.#queue = done.then(() => undefined);
    return done;
  }

  /** Shows `sources` as the server confirmed them and keeps a copy of them. */
  #confirm(sources: NotificationSource[]): void {
    this.#confirmed = structuredClone(sources);
    this.sources = sources;
  }

  dispose(): void {
    this.#disposed = true;
  }
}
