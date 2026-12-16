/**
 * Settings › Notifications (canvas "Settings › Account", artboard
 * "Notifications"): what the banner says, the pause, the test email and the
 * newest notices at the bell. The topics' channels are in
 * `#lib/notification-settings.svelte.ts`, push on this device in
 * `#lib/push.svelte.ts`, the account's settings (bell, digest, quiet hours,
 * pause) in `prefs`.
 */
import { api, failText, formatTime, isApiError, loadFailText, ui } from '@roedy/ui';
import { parseList, type NotificationItem } from '../frame/notifications.ts';
import { CHANNELS, type NotificationSource, type NotificationTopic } from '#lib/notification-settings.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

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
  /** Every channel that can be switched off is off. */
  min: boolean;
}

export function topicsOf(sources: NotificationSource[]): NotificationTopic[] {
  return sources.flatMap((s) => s.topics);
}

/** How many kinds of notice reach the user, and where; with the bell off none counts there. */
export function countsOf(sources: NotificationSource[], bell: boolean): Counts {
  const topics = topicsOf(sources);
  // Topics with a channel they don't lock (security locks the bell and email, not push).
  const free = topics.filter((t) => CHANNELS.some((c) => !t.locked.includes(c)));
  return {
    total: topics.length,
    on: topics.filter((t) => t.channels.length > 0).length,
    bell: bell ? topics.filter((t) => t.channels.includes('app')).length : 0,
    email: topics.filter((t) => t.channels.includes('email')).length,
    push: topics.filter((t) => t.channels.includes('push')).length,
    min: free.length > 0 && free.every((t) => t.channels.every((c) => t.locked.includes(c))),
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
    try {
      await api('POST', 'notifications/test-email');
      this.sent = true;
      ui.toasts.show(m.nt_test_done({ addr: address }), 'ti-send');
    } catch (error) {
      ui.toasts.error(isApiError(error, 429) ? loadFailText(error) : failText(error, m.nt_test_failed()));
    } finally {
      this.busy = false;
    }
  }
}

/** The newest notices at the bell (`GET notifications`), again whenever the bell's count changes. */
export class RecentNotices {
  items = $state<NotificationItem[]>([]);
  unread = $state(0);
  loaded = $state(false);
  /** The list could not be read (and none was read before). */
  failed = $state(false);
  #seq = 0;

  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      const list = parseList(await api<unknown>('GET', 'notifications'));
      if (seq !== this.#seq || !list) return;
      this.items = list.items.slice(0, 4);
      this.unread = list.unread;
      this.loaded = true;
      this.failed = false;
    } catch {
      // A list read before stays: the card is a glance, the bell itself has the list.
      if (seq === this.#seq && !this.loaded) this.failed = true;
    }
  }
}
