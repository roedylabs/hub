import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import auditLog from '../../../../crates/server/src/db/repo/audit_log.rs?raw';
import { logTime, periodOf, shown, type LogEntry } from '#lib/own-log.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';

const entry = (action: string, details: Record<string, unknown> = {}, bad = false): LogEntry => ({
  id: 1,
  at: '2026-10-26T12:00:00Z',
  action,
  cat: /^auth\.(passkey|token)_/.test(action) ? 'sec' : 'in',
  details,
  device: { key: 'firefox-linux', label: 'Firefox on Linux', kind: 'desktop' },
  place: null,
  ip: null,
  by_admin: false,
  bad,
  unknown: false,
});

describe('Own log', () => {
  it('names the passkeys added and removed', () => {
    expect(shown(entry('auth.passkey_add', { name: 'Pixel' }))).toEqual({
      icon: 'ti-lock-check',
      title: 'Passkey “Pixel” added',
      detail: 'Firefox on Linux',
    });
    expect(shown(entry('auth.passkey_remove', { name: 'Pixel' }))).toMatchObject({
      icon: 'ti-trash',
      title: 'Passkey “Pixel” removed',
    });
  });

  it('names the access tokens created, revoked and removed once expired', () => {
    expect(shown(entry('auth.token_create', { name: 'Grafana' }))).toEqual({
      icon: 'ti-terminal-2',
      title: 'Token “Grafana” created',
      detail: 'Firefox on Linux',
    });
    expect(shown(entry('auth.token_revoke', { name: 'Grafana' }))).toMatchObject({
      icon: 'ti-trash',
      title: 'Token “Grafana” revoked',
    });
    expect(shown(entry('auth.token_revoke', { name: 'Backup script', expired: true }))).toMatchObject({
      icon: 'ti-trash',
      title: 'Token “Backup script” removed',
    });
  });

  it('tells a sign-in with a passkey and a refused passkey apart', () => {
    expect(shown(entry('auth.login', { method: 'passkey', passkey: 'Pixel' }))).toMatchObject({
      icon: 'ti-fingerprint',
      title: 'Sign-in with a passkey',
    });
    expect(shown(entry('auth.reauth', { method: 'passkey' }))).toMatchObject({
      icon: 'ti-fingerprint',
      title: 'Sign-in confirmed with a passkey',
    });
    expect(shown(entry('auth.login', { method: 'password' })).title).toBe('Sign-in');
    expect(shown(entry('auth.login_failed', { reason: 'passkey' }, true)).detail).toBe(
      'Passkey not accepted · Firefox on Linux',
    );
  });

  it('tells a new avatar color from a new name', () => {
    expect(shown(entry('auth.profile_change', { fields: ['avatar_color'] }))).toMatchObject({
      icon: 'ti-palette',
      title: 'Avatar color changed',
    });
    expect(shown(entry('auth.profile_change', { fields: ['display_name'] }))).toMatchObject({
      icon: 'ti-user-edit',
      title: 'Display name changed',
    });
  });

  it('names the first confirmation link of a new address, sent by hand', () => {
    expect(shown(entry('auth.email_change_link', { email: 'alex@example.com' }))).toEqual({
      icon: 'ti-mail-forward',
      title: 'Confirmation link for alex@example.com sent',
      detail: 'Firefox on Linux',
    });
  });

  it('names what happened to the copy of the own data', () => {
    const texts = [
      ['auth.export_request', 'ti-archive', 'Copy of your data requested'],
      ['auth.export_cancel', 'ti-x', 'Request for a copy of your data canceled'],
      ['auth.export_download', 'ti-download', 'Copy of your data downloaded'],
      ['auth.export_delete', 'ti-trash', 'Copy of your data deleted'],
    ] as const;
    for (const [action, icon, title] of texts) expect(shown(entry(action))).toMatchObject({ icon, title });
  });

  it('has a text and a symbol for every action the server sends', () => {
    const actions = ['OWN_ACTIONS', 'DONE_TO_ACTIONS'].flatMap((list) => {
      const body = new RegExp(`const ${list}: &\\[&str\\] = &\\[([^\\]]*)\\]`).exec(auditLog)?.[1] ?? '';
      const found = [...body.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
      expect(found, list).not.toEqual([]);
      return found;
    });
    const raw = actions.filter((action) => {
      const { icon, title } = shown(entry(action, { name: 'Phone', email: 'alex@example.com' }));
      return title === action || icon === 'ti-circle-dashed';
    });
    expect(raw).toEqual([]);
  });

  it('names a device not known in the device’s place', () => {
    const blocked = { ...entry('auth.login_failed', { reason: 'password' }, true), device: null, unknown: true };
    expect(shown({ ...blocked, place: 'Warsaw, Poland' }).detail).toBe(
      'Wrong password · unknown device · Warsaw, Poland',
    );
    // Without a reason the line starts with it.
    expect(shown({ ...blocked, details: {}, ip: '203.0.113.9' }).detail).toBe('Unknown device · IP 203.0.113.9');
  });

  it('shows an administrator’s password link, sent or passed on, without naming anyone', () => {
    for (const sent of [true, false]) {
      const link: LogEntry = {
        ...entry('users.password_link', { name: 'Max Example', email: 'max@example.com', sent }),
        cat: 'sec',
        device: null,
        by_admin: true,
      };
      expect(shown(link)).toEqual({
        icon: 'ti-key',
        title: 'An administrator created a password link for you',
        detail: 'By an administrator',
      });
    }
  });
});

describe('Times of the own log', () => {
  const tz = process.env.TZ;
  const at = (iso: string) => Date.parse(iso);

  beforeEach(() => {
    // The device is in Los Angeles; the account still has Berlin stored, as after a save of the device's zone that failed.
    process.env.TZ = 'America/Los_Angeles';
    prefs.reset();
    prefs.set({ lang: 'en', time_zone: 'Europe/Berlin', time_zone_auto: true, time_format: '12h' });
  });

  afterEach(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
    prefs.reset();
  });

  it('changes the day at midnight in the time zone that applies, the device’s while it is automatic', () => {
    // 2 AM in Los Angeles, 10 AM in Berlin.
    const night = at('2026-10-26T09:00:00Z');
    expect(logTime(at('2026-10-26T06:59:00Z'), night)).toBe('Yesterday, 11:59 PM');
    expect(logTime(at('2026-10-26T07:00:00Z'), night)).toBe('Today, 12:00 AM');
    // 6 PM in Los Angeles; in Berlin already the next day.
    const evening = at('2026-10-27T01:00:00Z');
    expect(logTime(at('2026-10-26T20:00:00Z'), evening)).toBe('Today, 1:00 PM');
    expect(logTime(at('2026-10-24T06:59:00Z'), evening)).toBe('3 days ago, 11:59 PM');
    expect(logTime(at('2026-10-01T06:59:00Z'), evening)).toBe('Sep 30, 11:59 PM');
  });

  it('changes it at midnight in the chosen time zone', () => {
    prefs.set({ time_zone_auto: false });
    const morning = at('2026-10-26T09:00:00Z');
    expect(logTime(at('2026-10-25T22:59:00Z'), morning)).toBe('Yesterday, 11:59 PM');
    expect(logTime(at('2026-10-25T23:00:00Z'), morning)).toBe('Today, 12:00 AM');
  });

  it('writes the date from the fourth day on', () => {
    const now = at('2026-10-27T01:00:00Z');
    expect(logTime(at('2026-10-24T19:00:00Z'), now)).toBe('2 days ago, 12:00 PM');
    expect(logTime(at('2026-10-23T07:00:00Z'), now)).toBe('3 days ago, 12:00 AM');
    expect(logTime(at('2026-10-23T06:59:00Z'), now)).toBe('Oct 22, 11:59 PM');
  });

  it('puts an entry into the month of the same time zone', () => {
    const now = at('2026-10-26T09:00:00Z');
    // Midnight in Los Angeles: 7 AM UTC; in Berlin October began nine hours earlier.
    expect(periodOf(at('2026-10-01T06:59:00Z'), now)).toEqual({ key: 'September 2026', title: 'September 2026' });
    expect(periodOf(at('2026-10-01T07:00:00Z'), now).title).toBe('October 2026');
    expect(periodOf(at('2026-10-20T09:00:00Z'), now)).toEqual({ key: 'w', title: 'Last 7 days' });
    prefs.set({ time_zone_auto: false });
    expect(periodOf(at('2026-10-01T06:59:00Z'), now).title).toBe('October 2026');
  });

  it('counts a time zone it does not know as the device’s', () => {
    prefs.set({ time_zone_auto: false, time_zone: 'Mars/Olympus_Mons' });
    const now = at('2026-10-26T09:00:00Z');
    expect(logTime(at('2026-10-26T06:59:00Z'), now)).toBe('Yesterday, 11:59 PM');
    expect(periodOf(at('2026-10-01T06:59:00Z'), now).title).toBe('September 2026');
  });
});
