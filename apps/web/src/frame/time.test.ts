import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS, formatTime, PREFS_KEY as SHARED_KEY } from '@roedy/ui';
import { dateTime, endText, onTimeFormat, PREFS_KEY, setTimeFormat, timeFormat } from './time.ts';

// In local time, so that the day does not depend on the time zone of the machine.
const at = (day: number, hours: number, minutes: number, month = 11, year = 2026) =>
  new Date(year, month - 1, day, hours, minutes).getTime();
const MORNING = at(28, 9, 0);
const EVENING = at(28, 21, 30);

const store = (prefs: unknown) => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
/** What the browser tells this tab once another one has stored `prefs`, or cleared the storage. */
const heard = (prefs?: unknown) =>
  dispatchEvent(new StorageEvent('storage', prefs ? { key: PREFS_KEY, newValue: JSON.stringify(prefs) } : {}));
const block = () =>
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  setTimeFormat();
});

describe('the time format', () => {
  it('is the account’s, from the shared settings', () => {
    expect(PREFS_KEY).toBe(SHARED_KEY);
    store({ ...DEFAULT_PREFS, time_format: '12h' });
    expect(timeFormat()).toBe('12h');
    store({ ...DEFAULT_PREFS, time_format: '24h' });
    expect(timeFormat()).toBe('24h');
  });

  it('is 24 hours signed out, with broken settings and without storage', () => {
    expect(timeFormat()).toBe('24h');
    // What is left after signing out.
    store({ theme: 'dark', language: 'en', font_size: 'normal', animations: true });
    expect(timeFormat()).toBe('24h');
    for (const broken of ['{', 'null', '7', '"12h"', '{"time_format":"noon"}']) {
      localStorage.setItem(PREFS_KEY, broken);
      expect(timeFormat(), broken).toBe('24h');
    }
    block();
    expect(timeFormat()).toBe('24h');
  });

  it('is the one the hub has set in this tab, also where storage refuses it', () => {
    // Full: what was stored before is still there.
    store({ ...DEFAULT_PREFS, time_format: '12h' });
    setTimeFormat('24h');
    expect(timeFormat()).toBe('24h');
    block();
    setTimeFormat('12h');
    expect(timeFormat()).toBe('12h');
    // Signed out.
    setTimeFormat();
    expect(timeFormat()).toBe('24h');
  });

  it('is another tab’s once that has stored the settings, or cleared the storage', () => {
    const prefs = { ...DEFAULT_PREFS, time_format: '24h' };
    store(prefs);
    setTimeFormat('12h');
    dispatchEvent(new StorageEvent('storage', { key: 'roedy.mail.view', newValue: '1' }));
    expect(timeFormat()).toBe('12h');
    // Also when that is what was stored before.
    heard(prefs);
    expect(timeFormat()).toBe('24h');
    setTimeFormat('12h');
    localStorage.clear();
    heard();
    expect(timeFormat()).toBe('24h');
    // Also when nothing was stored before: storage had refused this tab's.
    setTimeFormat('12h');
    heard();
    expect(timeFormat()).toBe('24h');
  });

  it('stays the last one known once storage can no longer be read, and follows another tab all the same', () => {
    store({ ...DEFAULT_PREFS, time_format: '12h' });
    expect(timeFormat()).toBe('12h');
    block();
    expect(timeFormat()).toBe('12h');
    // Set by the hub before; another tab then changes something else, the time format, and clears everything.
    setTimeFormat('12h');
    heard({ ...DEFAULT_PREFS, theme: 'dark', time_format: '12h' });
    expect(timeFormat()).toBe('12h');
    heard({ ...DEFAULT_PREFS, theme: 'dark', time_format: '24h' });
    expect(timeFormat()).toBe('24h');
    heard({ ...DEFAULT_PREFS, time_format: '12h' });
    heard();
    expect(timeFormat()).toBe('24h');
  });
});

describe('a change of the time format', () => {
  it('is there by the time it is told, for whoever listens', () => {
    const seen: string[] = [];
    const leave = onTimeFormat(() => seen.push(timeFormat()));
    setTimeFormat('12h');
    heard();
    setTimeFormat('12h');
    store({ time_format: '24h' });
    heard({ time_format: '24h' });
    leave();
    expect(seen).toEqual(['12h', '24h', '12h', '24h']);
  });

  it('is told whenever the settings are written, here or in another tab, or cleared, until it ends', () => {
    const update = vi.fn();
    const leave = onTimeFormat(update);
    setTimeFormat('12h');
    expect(update).toHaveBeenCalledTimes(1);
    dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY }));
    expect(update).toHaveBeenCalledTimes(2);
    dispatchEvent(new StorageEvent('storage', { key: 'roedy.mail.view' }));
    expect(update).toHaveBeenCalledTimes(2);
    dispatchEvent(new StorageEvent('storage'));
    expect(update).toHaveBeenCalledTimes(3);
    leave();
    setTimeFormat('24h');
    dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY }));
    expect(update).toHaveBeenCalledTimes(3);
  });
});

describe('a date with its time', () => {
  it('has the order of the language and the clock of the account', () => {
    expect(dateTime(EVENING, 'en')).toBe('Nov 28, 2026, 21:30');
    expect(dateTime(EVENING, 'de')).toBe('28. Nov. 2026, 21:30');
    expect(dateTime(EVENING, 'en', 'full')).toBe('Saturday, November 28, 2026, 21:30');
    expect(dateTime(EVENING, 'de', 'full')).toBe('Samstag, 28. November 2026, 21:30');
    store({ time_format: '12h' });
    expect(dateTime(EVENING, 'en')).toBe('Nov 28, 2026, 9:30 PM');
    // 12 hours are written alike in both languages, without a leading zero.
    expect(dateTime(EVENING, 'de')).toBe('28. Nov. 2026, 9:30 PM');
    expect(dateTime(EVENING, 'de', 'full')).toBe('Samstag, 28. November 2026, 9:30 PM');
  });

  it('writes the clock as the rest of the hub', () => {
    for (const hours of [0, 1, 9, 11, 12, 13, 23]) {
      const time = at(28, hours, 5);
      expect(endText(time, MORNING, 'en', '24h')).toBe(formatTime(time, '24h', ''));
      expect(endText(time, MORNING, 'de', '12h')).toBe(formatTime(time, '12h', ''));
    }
  });
});

describe('the end of maintenance mode', () => {
  it('is a time, with the date when it is not today', () => {
    expect(endText(EVENING, MORNING, 'en')).toBe('21:30');
    expect(endText(EVENING, MORNING, 'de')).toBe('21:30');
    expect(endText(at(29, 9, 5), MORNING, 'en')).toBe('Nov 29, 2026, 09:05');
    expect(endText(at(29, 9, 5), MORNING, 'de')).toBe('29. Nov. 2026, 09:05');
    store({ time_format: '12h' });
    expect(endText(EVENING, MORNING, 'en')).toBe('9:30 PM');
    expect(endText(at(29, 9, 5), MORNING, 'en')).toBe('Nov 29, 2026, 9:05 AM');
  });

  it('names the new year right after midnight', () => {
    const eve = at(31, 23, 50, 12);
    const start = at(1, 0, 5, 1, 2027);
    expect(endText(start, eve, 'en')).toBe('Jan 1, 2027, 00:05');
    expect(endText(start, eve, 'de')).toBe('1. Jan. 2027, 00:05');
    expect(endText(start, eve, 'en', '12h')).toBe('Jan 1, 2027, 12:05 AM');
    // The same day and month a year on is another day.
    expect(endText(at(1, 0, 5, 1, 2028), start, 'en')).toBe('Jan 1, 2028, 00:05');
  });
});
