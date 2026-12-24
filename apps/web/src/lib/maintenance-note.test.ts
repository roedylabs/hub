import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '@roedy/ui';
import { maintenanceNote } from '#lib/maintenance-note.ts';
import { m } from '#lib/paraglide/messages.js';
import { writeSharedPrefs } from '#lib/shared-prefs.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';

// In local time, so that the day does not depend on the time zone of the machine.
const NOW = new Date(2026, 10, 28, 9, 0).getTime();

afterEach(() => {
  prefs.reset();
  localStorage.clear();
});

describe('maintenance note', () => {
  it('is empty without notice and end', () => {
    expect(maintenanceNote(null, 'en', NOW)).toBeNull();
    expect(maintenanceNote({ message: null, until: null, manage: null }, 'en', NOW)).toBeNull();
  });

  it('has the notice in the language and the expected end on its own line', () => {
    const until = new Date(2026, 10, 28, 19, 30).toISOString();
    const info = { message: { en: 'New disks.', de: 'Neue Platten.' }, until, manage: null };
    expect(maintenanceNote(info, 'de', NOW)).toBe(
      ['Neue Platten.', m.maintenance_back({ time: '19:30' }, { locale: 'de' })].join('\n'),
    );
    expect(maintenanceNote({ ...info, message: null }, 'en', NOW)).toBe('Expected back at about 19:30.');
    // An end that has passed is left out.
    expect(maintenanceNote({ ...info, until: new Date(2026, 10, 28, 8, 0).toISOString() }, 'en', NOW)).toBe(
      'New disks.',
    );
  });

  it('adds the date to an end on another day, in the account’s time format', () => {
    const info = { message: null, until: new Date(2026, 10, 29, 19, 30).toISOString(), manage: null };
    expect(maintenanceNote(info, 'en', NOW)).toBe('Expected back at about Nov 29, 2026, 19:30.');
    writeSharedPrefs({ ...DEFAULT_PREFS, time_format: '12h' });
    expect(maintenanceNote(info, 'en', NOW)).toBe('Expected back at about Nov 29, 2026, 7:30 PM.');
    expect(maintenanceNote(info, 'de', NOW)).toBe(
      m.maintenance_back({ time: '29. Nov. 2026, 7:30 PM' }, { locale: 'de' }),
    );
    // The account's settings are there: they count, not the copy of whoever used this browser before.
    prefs.remote = true;
    expect(maintenanceNote(info, 'en', NOW)).toBe('Expected back at about Nov 29, 2026, 19:30.');
    prefs.values.time_format = '12h';
    localStorage.clear();
    expect(maintenanceNote(info, 'en', NOW)).toBe('Expected back at about Nov 29, 2026, 7:30 PM.');
  });
});
