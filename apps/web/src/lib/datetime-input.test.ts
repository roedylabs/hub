import { describe, expect, it } from 'vitest';
import { fromLocalInput, timeError, timeErrorText, toLocalInput, whenText } from '#lib/datetime-input.ts';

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
    expect(fromLocalInput('2026-11-28T21:30:15')).not.toBe('invalid');
  });

  it('checks like the server: readable and in the future', () => {
    const now = new Date(2026, 10, 28, 18, 0).getTime();
    expect(timeError('', now)).toBeNull();
    expect(timeError('2026-11-28T18:01', now)).toBeNull();
    expect(timeError('2026-11-28T18:00', now)).toBe('past');
    expect(timeError('noon', now)).toBe('invalid');
    expect(timeErrorText('past')).toBe('Choose a time in the future.');
    expect(timeErrorText('invalid')).toBe('Please enter a valid date and time.');
    expect(whenText(now)).toMatch(/2026/);
  });
});
