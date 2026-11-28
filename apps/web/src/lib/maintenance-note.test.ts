import { describe, expect, it } from 'vitest';
import { endText, maintenanceNote } from '#lib/maintenance-note.ts';

// In local time, so that the day does not depend on the time zone of the machine.
const NOW = new Date(2026, 10, 28, 9, 0).getTime();

describe('maintenance note', () => {
  it('is empty without notice and end', () => {
    expect(maintenanceNote(null, 'en', NOW)).toBeNull();
    expect(maintenanceNote({ message: null, until: null, manage: null }, 'en', NOW)).toBeNull();
  });

  it('has the notice in the language and the expected end on its own line', () => {
    const until = new Date(2026, 10, 28, 19, 30).toISOString();
    const info = { message: { en: 'New disks.', de: 'Neue Platten.' }, until, manage: null };
    expect(maintenanceNote(info, 'de', NOW)).toBe(
      `Neue Platten.\nVoraussichtlich zurück gegen ${endText(Date.parse(until), NOW, 'de')}.`,
    );
    expect(maintenanceNote({ ...info, message: null }, 'en', NOW)).toBe(
      `Expected back at about ${endText(Date.parse(until), NOW, 'en')}.`,
    );
    // An end that has passed is left out.
    expect(maintenanceNote({ ...info, until: new Date(2026, 10, 28, 8, 0).toISOString() }, 'en', NOW)).toBe(
      'New disks.',
    );
  });

  it('adds the date to an end on another day', () => {
    const tomorrow = new Date(2026, 10, 29, 19, 30).getTime();
    expect(endText(tomorrow, NOW, 'en')).toBe(
      new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(tomorrow),
    );
  });
});
