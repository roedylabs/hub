/**
 * Dates and times as the frame writes them, and the hub's pages where they show the same (the notifications, the end
 * of maintenance mode). The date in words in the language's own order ("Nov 28, 2026", "28. Nov. 2026"), like
 * `cardDate` in `#lib/datetime-input.ts`; the clock in the account's time format ("21:30", "9:30 PM"), like
 * `formatTime` of `@roedy/ui`. In the device's time zone, in which the administrators set that end as well. Plain
 * TypeScript without dependencies at runtime, like the frame it is part of.
 */
import type { Locale } from './messages.ts';

export type TimeFormat = '12h' | '24h';

/** `localStorage` key of the user's shared settings, which the hub writes for every app (contract § 3.6). */
export const PREFS_KEY = 'roedy.hub.prefs';

/** On `window` when the hub has written them: a tab gets no `storage` event of its own change. */
const PREFS_EVENT = 'roedy-hub-prefs';

/** What the hub has set in this tab while storage refused to keep it: it wins over what storage says. */
let unsaved: TimeFormat | null = null;
/** The stored settings as last read, or as another tab has stored them: for when they can no longer be read. */
let known: string | null = null;

// Another tab stored the settings (or cleared the storage): from then on storage speaks for this page again. Registered
// when the module loads, so it runs before the listeners of `onTimeFormat`.
globalThis.addEventListener?.('storage', (event) => {
  if (event.key !== null && event.key !== PREFS_KEY) return;
  unsaved = null;
  known = event.newValue;
});

function stored(): string | null {
  try {
    known = localStorage.getItem(PREFS_KEY);
  } catch {
    // Blocked: as last known.
  }
  return known;
}

/**
 * The account's time format: what the hub has set in this tab, until another tab stores the settings or clears them;
 * in an app what is stored. Signed out, and with nothing stored, the languages' own: 24 hours in both.
 */
export function timeFormat(): TimeFormat {
  if (unsaved) return unsaved;
  try {
    const prefs = JSON.parse(stored() ?? 'null') as { time_format?: unknown } | null;
    return prefs?.time_format === '12h' ? '12h' : '24h';
  } catch {
    return '24h';
  }
}

/** For the hub, once it has written the settings: their time format, none signed out. Tells the frame in this tab. */
export function setTimeFormat(format: TimeFormat = '24h'): void {
  unsaved = null;
  if (timeFormat() !== format) unsaved = format;
  globalThis.dispatchEvent?.(new Event(PREFS_EVENT));
}

/**
 * Runs `update` whenever the time format may be another one: the hub has written the settings, in this tab or in
 * another one, or all of the storage was cleared (an event without a key). Returns the end of it.
 */
export function onTimeFormat(update: () => void): () => void {
  const stored = (event: StorageEvent) => {
    if (event.key === null || event.key === PREFS_KEY) update();
  };
  addEventListener(PREFS_EVENT, update);
  addEventListener('storage', stored);
  return () => {
    removeEventListener(PREFS_EVENT, update);
    removeEventListener('storage', stored);
  };
}

/** "21:30", or "9:30 PM" in 12 hours, in either language. */
function clock(at: number, format: TimeFormat): string {
  const date = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = date.getHours();
  if (format === '24h') return `${two(hours)}:${two(date.getMinutes())}`;
  return `${hours % 12 || 12}:${two(date.getMinutes())} ${hours < 12 ? 'AM' : 'PM'}`;
}

/** The date, short or with the weekday and all of it in full, and the clock: "Nov 28, 2026, 21:30". */
export function dateTime(
  at: number,
  locale: Locale,
  dateStyle: 'short' | 'full' = 'short',
  format: TimeFormat = timeFormat(),
): string {
  const parts = dateStyle === 'full' ? { dateStyle } : ({ day: 'numeric', month: 'short', year: 'numeric' } as const);
  return `${new Intl.DateTimeFormat(locale, parts).format(at)}, ${clock(at, format)}`;
}

/** The end of maintenance mode: the clock, with the date when it is not today. */
export function endText(at: number, now: number, locale: Locale, format: TimeFormat = timeFormat()): string {
  const today = new Date(at).toDateString() === new Date(now).toDateString();
  return today ? clock(at, format) : dateTime(at, locale, 'short', format);
}
