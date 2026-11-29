/**
 * Account › Notifications against `GET`/`PUT notifications/settings`: per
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
import { api, loadFailText, Loading, ui } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';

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
      this.sources = sources;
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

  /** Switches `channel` for a topic of `app` (`null`: the hub); locked channels stay. */
  toggle(app: string | null, topic: NotificationTopic, channel: Channel): void {
    if (topic.locked.includes(channel)) return;
    const on = !NotificationSettings.has(topic, channel);
    const others = topic.channels.filter((c) => c !== channel);
    const channels: Channel[] = CHANNELS.filter((c) => (c === channel ? on : others.includes(c)));
    // At once on the page; the answer replaces it.
    topic.channels = channels;
    const seq = ++this.#seq;
    this.#pending += 1;
    this.#queue = this.#queue.then(async () => {
      try {
        const { sources } = await api<{ sources: NotificationSource[] }>('PUT', 'notifications/settings', {
          app,
          topic: topic.id,
          channels,
        });
        if (seq === this.#seq && !this.#disposed) this.sources = sources;
      } catch {
        if (this.#disposed) return;
        ui.toasts.show(m.notif_save_failed());
        this.#failed = true;
      } finally {
        this.#pending -= 1;
        if (this.#pending === 0 && this.#failed && !this.#disposed) {
          this.#failed = false;
          await this.load();
        }
      }
    });
  }

  dispose(): void {
    this.#disposed = true;
  }
}
