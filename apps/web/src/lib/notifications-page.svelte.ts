/**
 * Settings › Notifications: what the banner says, the pause, the test email,
 * and what the page loads for an account (`NotificationsPage`). The topics'
 * channels are in `#lib/notification-settings.svelte.ts`, push on this device
 * in `#lib/push.svelte.ts`, the account's settings (bell, digest, quiet hours,
 * pause) in `prefs`.
 */
import { api, failText, formatTime, isApiError, loadFailText, ui } from '@roedy/ui';
import { parseList } from '../frame/notifications.ts';
import { Aside } from '#lib/load.svelte.ts';
import {
  ANSWER_MS,
  NotificationSettings,
  type NotificationSource,
  type NotificationTopic,
} from '#lib/notification-settings.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { push } from '#lib/push.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';

/** What the banner shows: all fine, paused, the bell off, or only the security notices left. */
export type BannerTone = 'ok' | 'pause' | 'off' | 'min';

export interface Counts {
  /** Kinds of notice (topics) in all. */
  total: number;
  /** Topics on at least one channel. */
  on: number;
  bell: number;
  email: number;
  push: number;
  /** Topics that can be turned off: all but security, which is always on at the bell and by email. */
  others: number;
  /** There are others, and none of them is on. */
  min: boolean;
  /** "Recommended settings" has some of them on. An app can also leave its topics off until the user turns them on. */
  restorable: boolean;
}

export function topicsOf(sources: NotificationSource[]): NotificationTopic[] {
  return sources.flatMap((s) => s.topics);
}

/** How many kinds of notice reach the user, and where; with the bell off none counts there. */
export function countsOf(sources: NotificationSource[], bell: boolean): Counts {
  const topics = topicsOf(sources);
  const others = topics.filter((t) => !t.locked.length);
  return {
    total: topics.length,
    on: topics.filter((t) => t.channels.length > 0).length,
    bell: bell ? topics.filter((t) => t.channels.includes('app')).length : 0,
    email: topics.filter((t) => t.channels.includes('email')).length,
    push: topics.filter((t) => t.channels.includes('push')).length,
    others: others.length,
    min: others.length > 0 && others.every((t) => !t.channels.length),
    restorable: others.some((t) => t.defaults.length > 0),
  };
}

export function toneOf(paused: boolean, bell: boolean, counts: Counts): BannerTone {
  if (paused) return 'pause';
  if (!bell) return 'off';
  return counts.min ? 'min' : 'ok';
}

/** Date and time of `t` in the time zone `tz`. */
function partsIn(t: number, tz: string): { y: number; mo: number; d: number; h: number; mi: number } {
  let zone = tz;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(t);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: n('year'), mo: n('month'), d: n('day'), h: n('hour') % 24, mi: n('minute') };
}

/** The moment it is `h`:00 on the day after `now`, in the time zone `tz`. */
export function tomorrowAt(now: number, h: number, tz: string): number {
  const today = partsIn(now, tz);
  const want = Date.UTC(today.y, today.mo - 1, today.d + 1, h);
  let t = want;
  // The zone's offset at that moment (twice: a change of daylight saving time in between).
  for (let i = 0; i < 2; i++) {
    const p = partsIn(t, tz);
    t += want - Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
  }
  return t;
}

/** How long to pause: one hour, three hours, until tomorrow at 08:00. */
export type PauseFor = '1' | '3' | 'tom';
export const PAUSE_HOUR = 8;

export function pauseEnd(k: PauseFor, now: number, tz: string): number {
  return k === 'tom' ? tomorrowAt(now, PAUSE_HOUR, tz) : now + Number(k) * 3_600_000;
}

/** Until when, as the page says it: "tomorrow, 08:00" for the next morning, else the time. */
export function pauseText(until: number, now: number, tz: string): string {
  return until === tomorrowAt(now, PAUSE_HOUR, tz) ? m.nt_tomorrow({ t: formatTime(until) }) : formatTime(until);
}

/** The end of a running pause, or `null`. */
export function pausedUntil(pause: string | null, now: number): number | null {
  const t = pause ? Date.parse(pause) : NaN;
  return t > now ? t : null;
}

/** "Send test email": the mail to the own address. */
export class TestEmail {
  busy = $state(false);
  sent = $state(false);

  async send(address: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    // The address is not for whoever is signed in by the time of the answer.
    const owner = session.current?.id;
    const signedIn = () => session.current?.id === owner;
    try {
      await api('POST', 'notifications/test-email');
      this.sent = true;
      if (signedIn()) ui.toasts.show(m.nt_test_done({ addr: address }), 'ti-send');
    } catch (error) {
      const text = isApiError(error, 429) ? loadFailText(error) : failText(error, m.nt_test_failed());
      if (signedIn()) ui.toasts.error(text);
    } finally {
      this.busy = false;
    }
  }
}

/** How many of the newest notices the page shows. */
const RECENT = 4;

const read = <T>(path: string) => api<T>('GET', path, undefined, { signal: AbortSignal.timeout(ANSWER_MS) });

/**
 * What the page loads for the account that is signed in. Another account gets an instance of its own: late answers for
 * this one change nothing then.
 */
export class NotificationsPage {
  readonly topics = new NotificationSettings();
  /** The newest notices at the bell and the number of unread ones. */
  readonly recent = new Aside(async () => {
    const list = parseList(await read<unknown>('notifications'));
    if (!list) throw new Error('no list of notifications');
    return { items: list.items.slice(0, RECENT), unread: list.unread };
  });
  /** The number of the account's devices with push, this one or others: the server sends to every one. */
  readonly devices = new Aside(async () => {
    const { subscriptions } = await read<{ subscriptions: unknown[] }>('push/subscriptions');
    return subscriptions.length;
  });
  readonly test = new TestEmail();

  start(): void {
    void this.topics.load();
    void this.recent.load();
    void this.devices.load();
    this.#resumePush();
  }

  /** The connection is back (`network.onReturn`): what is missing comes by itself. */
  reload(): void {
    this.topics.reload();
    // A list there is loads again with the count of the bell's stream, often the very answer that brought it back.
    if (this.recent.status !== 'ready') this.recent.again();
    this.devices.again();
    // Without the hub this browser could not register, and its switch says "off" although it allows push.
    if (push.permission === 'granted' && !push.current && !push.busy) this.#resumePush();
  }

  /** Is this browser subscribed for this session? A failure stays silent: the switch offers to turn push on. */
  #resumePush(): void {
    const user = session.user?.id;
    if (user) push.resume(user).catch(() => {});
  }

  dispose(): void {
    this.topics.dispose();
    this.recent.dispose();
    this.devices.dispose();
  }
}
