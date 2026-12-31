import { measureLang } from '@roedy/ui';
import { describe, expect, it } from 'vitest';
import { prefs } from '#lib/state/prefs.svelte.ts';
import {
  cardDate,
  cardTime,
  fromLocalInput,
  INVALID,
  timeError,
  timeErrorText,
  toLocalInput,
} from '#lib/datetime-input.ts';

describe('datetime-input', () => {
  it('turns RFC 3339 into the local field value and back', () => {
    const iso = new Date(2026, 10, 28, 21, 30).toISOString();
    expect(toLocalInput(iso)).toBe('2026-11-28T21:30');
    expect(fromLocalInput('2026-11-28T21:30')).toBe(iso);
    expect(toLocalInput(null)).toBe('');
    expect(toLocalInput('soon')).toBe('');
  });

  it('reads only the field format', () => {
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('  ')).toBeNull();
    expect(fromLocalInput('tomorrow')).toBe('invalid');
    expect(fromLocalInput('2026-13-40T99:99')).toBe('invalid');
    // The exact instant, seconds included, in the machine's own time zone.
    expect(fromLocalInput('2026-11-28T21:30:15')).toBe(new Date(2026, 10, 28, 21, 30, 15).toISOString());
  });

  it('checks like the server: readable and in the future', () => {
    const now = new Date(2026, 10, 28, 18, 0).getTime();
    expect(timeError('', now)).toBeNull();
    expect(timeError('2026-11-28T18:01', now)).toBeNull();
    expect(timeError('2026-11-28T18:00', now)).toBe('past');
    expect(timeError('noon', now)).toBe('invalid');
    expect(timeErrorText('past')).toBe('Choose a time in the future.');
    expect(timeErrorText('invalid')).toBe('Please enter a valid date and time.');
  });

  it('writes a time as the cards do: the date in words, the clock and the zone of the account', () => {
    try {
      prefs.set({ lang: 'en', time_zone: 'Europe/Berlin', time_format: '12h' });
      expect(cardTime('2026-12-06T02:00:00Z')).toBe('Dec 6, 2026, 3:00 AM');
      prefs.set({ lang: 'de', time_format: '24h' });
      expect(cardTime('2026-12-06T02:00:00Z')).toBe('6. Dez. 2026, 03:00');
    } finally {
      prefs.reset();
    }
  });

  it('writes a date as the cards do: in words, with the year, in the zone of the account', () => {
    try {
      prefs.set({ lang: 'en', time_zone: 'Europe/Berlin', time_zone_auto: false });
      expect(cardDate('2026-12-12T23:30:00Z')).toBe('Dec 13, 2026');
      prefs.set({ lang: 'de' });
      expect(cardDate(Date.parse('2026-12-12T23:30:00Z'))).toBe('13. Dez. 2026');
      prefs.set({ time_zone: 'America/Los_Angeles' });
      expect(cardDate('2026-12-12T23:30:00Z')).toBe('12. Dez. 2026');
    } finally {
      prefs.reset();
    }
  });

  it('writes the month in full or the weekday the same way: English month first, in the zone of the account', () => {
    try {
      prefs.set({ lang: 'en', time_zone: 'Europe/Berlin', time_zone_auto: false });
      // New Year's Eve in UTC is New Year's Day in Berlin.
      const at = '2026-12-31T23:30:00Z';
      expect([cardDate(at), cardDate(at, 'long'), cardDate(at, 'weekday')]).toEqual([
        'Jan 1, 2027',
        'January 1, 2027',
        'Fri, January 1',
      ]);
      prefs.set({ time_zone: 'America/Los_Angeles' });
      expect(cardDate(at, 'long')).toBe('December 31, 2026');
      prefs.set({ lang: 'de', time_zone: 'Europe/Berlin' });
      expect([cardDate(at, 'long'), cardDate(at, 'weekday')]).toEqual(['1. Januar 2027', 'Fr., 1. Januar']);
    } finally {
      prefs.reset();
    }
  });

  it('writes a date in the language the texts around it are in while a page is measured in the other one', () => {
    try {
      prefs.set({ lang: 'en', time_zone: 'Europe/Berlin', time_zone_auto: false });
      measureLang('de');
      expect(cardDate('2026-12-31T23:30:00Z', 'weekday')).toBe('Fr., 1. Januar');
      measureLang(null);
      expect(cardDate('2026-12-31T23:30:00Z', 'weekday')).toBe('Fri, January 1');
    } finally {
      measureLang(null);
      prefs.reset();
    }
  });

  it('takes the date and the clock from the same zone: the chosen one, while automatic the device’s', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      prefs.set({ lang: 'en', time_zone: 'Europe/Berlin', time_zone_auto: false, time_format: '12h' });
      expect(cardTime('2026-12-06T02:00:00Z')).toBe('Dec 6, 2026, 3:00 AM');
      // Automatic with another zone still stored, as after a save of the device's zone that failed.
      prefs.set({ time_zone_auto: true });
      expect(cardTime('2026-12-06T02:00:00Z')).toBe('Dec 5, 2026, 6:00 PM');
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
      prefs.reset();
    }
  });

  it('refuses a local time that does not exist (a change to daylight saving time)', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'Europe/Berlin';
    try {
      // 2027-03-28: clocks jump from 02:00 to 03:00.
      expect(fromLocalInput('2027-03-28T02:30')).toBe(INVALID);
      expect(fromLocalInput('2027-03-28T03:30')).toBe('2027-03-28T01:30:00.000Z');
      expect(timeError('2027-03-28T02:30', 0)).toBe('invalid');
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });
});
