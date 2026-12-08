import { describe, expect, it } from 'vitest';
import { settingsGroups, settingsHints } from '#lib/settings-frame.svelte.ts';
import { RESET0, type Settings } from '#lib/state/prefs.svelte.ts';

const NOW = Date.parse('2026-12-07T10:00:00Z');
const values = (over: Partial<Settings> = {}): Settings => ({ ...RESET0, time_zone: 'UTC', ...over });
const base = { values: values(), mfa: true, mfaRequired: false, recoveryUnused: 10, now: NOW };

describe('settings hints', () => {
  it('has none while all is well', () => {
    expect(settingsHints(base)).toEqual({ hints: { security: '', notifications: '' }, warns: { security: false } });
  });

  it('warns on Security when the organization requires a second step and none is set up', () => {
    const { hints, warns } = settingsHints({ ...base, mfa: false, mfaRequired: true, recoveryUnused: null });
    expect(hints.security).toBe('Second step required');
    expect(warns.security).toBe(true);
    // Not yet known: no hint.
    expect(settingsHints({ ...base, mfa: null, mfaRequired: true }).hints.security).toBe('');
  });

  it('warns on Security from two unused recovery codes down', () => {
    const security = (n: number | null, mfa = true) => settingsHints({ ...base, mfa, recoveryUnused: n });
    expect(security(3).hints.security).toBe('');
    expect(security(2).hints.security).toBe('Only 2 recovery codes left');
    expect(security(1).hints.security).toBe('Only 1 recovery code left');
    expect(security(0).hints.security).toBe('No recovery codes left');
    expect(security(0).warns.security).toBe(true);
    // Without an authenticator app recovery codes don't matter.
    expect(security(null, false).hints.security).toBe('');
  });

  it('says on Notifications, quietly, that they are paused or the bell is off', () => {
    const until = new Date(NOW + 3_600_000).toISOString();
    const paused = settingsHints({ ...base, values: values({ pause_until: until, bell: false }) });
    expect(paused.hints.notifications).toMatch(/^Paused until /);
    expect(paused.warns.notifications).toBeUndefined();
    expect(settingsHints({ ...base, values: values({ bell: false }) }).hints.notifications).toBe('Bell off');
    // A pause that has ended no longer counts.
    const over = new Date(NOW - 1).toISOString();
    expect(settingsHints({ ...base, values: values({ pause_until: over }) }).hints.notifications).toBe('');
  });

  it('puts the hints on the rows; a warning takes the place of the phone’s line', () => {
    const groups = settingsGroups({
      path: '/settings/profile',
      list: false,
      subs: { security: 'Multi-factor on', notifications: 'Bell off' },
      hints: settingsHints({ ...base, recoveryUnused: 1, values: values({ bell: false }) }),
      href: (route) => route,
      open: () => {},
    });
    const rows = groups.flatMap((g) => g.rows);
    const security = rows.find((r) => r.id === 'security');
    expect(security).toMatchObject({ hint: 'Only 1 recovery code left', warn: true, sub: 'Only 1 recovery code left' });
    const notifications = rows.find((r) => r.id === 'notifications');
    expect(notifications).toMatchObject({ hint: 'Bell off', warn: false, sub: 'Bell off' });
    expect(rows.find((r) => r.id === 'profile')).toMatchObject({ hint: '', warn: false });
  });
});
