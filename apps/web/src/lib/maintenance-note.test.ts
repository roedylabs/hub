import { describe, expect, it } from 'vitest';
import { endText, maintenanceNote } from '#lib/maintenance-note.ts';

const NOW = Date.parse('2026-11-28T18:00:00Z');

describe('maintenance note', () => {
  it('is empty without notice and end', () => {
    expect(maintenanceNote(null, 'en', NOW)).toBeNull();
    expect(maintenanceNote({ message: null, until: null, manage: null }, 'en', NOW)).toBeNull();
  });

  it('has the notice in the language and the expected end on its own line', () => {
    const until = '2026-11-28T19:30:00Z';
    const info = { message: { en: 'New disks.', de: 'Neue Platten.' }, until, manage: null };
    expect(maintenanceNote(info, 'de', NOW)).toBe(
      `Neue Platten.\nVoraussichtlich zurück gegen ${endText(Date.parse(until), NOW, 'de')}.`,
    );
    expect(maintenanceNote({ ...info, message: null }, 'en', NOW)).toBe(
      `Expected back at about ${endText(Date.parse(until), NOW, 'en')}.`,
    );
    // An end that has passed is left out.
    expect(maintenanceNote({ ...info, until: '2026-11-28T17:00:00Z' }, 'en', NOW)).toBe('New disks.');
  });

  it('adds the date to an end on another day', () => {
    const tomorrow = Date.parse('2026-11-29T19:30:00Z');
    expect(endText(tomorrow, NOW, 'en')).toBe(
      new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(tomorrow),
    );
  });
});
