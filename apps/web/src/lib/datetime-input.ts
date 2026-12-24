/**
 * Points in time on the administration pages Maintenance and Banner (expected end, end of the banner): a native
 * `datetime-local` field holds local time without a zone (`2026-11-28T21:30`); the server takes and returns RFC 3339
 * in UTC. Plus the checks the server applies (in the future, readable), and how every page writes a date in words
 * (`cardDate`) and a time (`cardTime`).
 */
import { formatTime } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';
import { prefs } from '#lib/state/prefs.svelte.ts';

/** Reasons of a time field like the server's `past` and `invalid`. */
export type TimeError = 'past' | 'invalid';

const pad = (n: number): string => String(n).padStart(2, '0');

/** The value of a `datetime-local` field for an RFC 3339 time in the browser's time zone; `''` without one. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** Value of `fromLocalInput` for an unreadable field. */
export const INVALID = 'invalid';

/** RFC 3339 in UTC for the value of a `datetime-local` field; `null` when empty, `INVALID` when unreadable. */
export function fromLocalInput(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  // Only the field's own format: `Date` would read other strings in other ways.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v)) return INVALID;
  const at = new Date(v);
  if (Number.isNaN(at.getTime())) return INVALID;
  // A time that does not exist locally (the gap of a change to daylight saving time) is moved by `Date`: refused.
  if (toLocalInput(at.toISOString()) !== v.slice(0, 16)) return INVALID;
  return at.toISOString();
}

/** Error of a time field at `now`, like the server: unreadable or not in the future. Empty is never an error. */
export function timeError(value: string, now = Date.now()): TimeError | null {
  const iso = fromLocalInput(value);
  if (iso === null) return null;
  if (iso === INVALID) return 'invalid';
  return Date.parse(iso) <= now ? 'past' : null;
}

export function timeErrorText(code: TimeError): string {
  return code === 'past' ? m.time_err_past() : m.time_err_invalid();
}

/** The parts of a date in words. */
const DATES = {
  /** "Dec 6, 2026" */
  short: { day: 'numeric', month: 'short', year: 'numeric' },
  /** "December 6, 2026" */
  long: { day: 'numeric', month: 'long', year: 'numeric' },
  /** "Sun, December 6" */
  weekday: { weekday: 'short', day: 'numeric', month: 'long' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

/**
 * A date in words ("Dec 6, 2026", "6. Dez. 2026"), also with the month in full (`long`) or, for a day of the next
 * weeks, with its weekday (`weekday`): in the words and the order of the texts' language (`getLocale()`, also while a
 * page is measured in the other one), and in the time zone that applies (`prefs.timeZone`; while it is automatic,
 * another one may still be stored).
 */
export function cardDate(at: string | number, form: keyof typeof DATES = 'short'): string {
  const t = new Date(at).getTime();
  const lang = getLocale();
  const options = DATES[form];
  try {
    return new Intl.DateTimeFormat(lang, { ...options, timeZone: prefs.timeZone || undefined }).format(t);
  } catch {
    // An unknown time zone: the browser's, as `formatTime` does.
    return new Intl.DateTimeFormat(lang, options).format(t);
  }
}

/**
 * A time as the settings' cards write it ("Dec 6, 2026, 3:00 AM", "6. Dez. 2026, 03:00"): the date as `cardDate`, the
 * clock in the account's time format.
 */
export function cardTime(at: string | number): string {
  const t = new Date(at).getTime();
  return `${cardDate(t)}, ${formatTime(t)}`;
}
