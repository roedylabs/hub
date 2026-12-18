import { afterEach, describe, expect, it } from 'vitest';
import { SettingsFrameData, settingsGroups, settingsHints } from '#lib/settings-frame.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { RESET0, type Settings } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';

const NOW = Date.parse('2026-12-07T10:00:00Z');
const values = (over: Partial<Settings> = {}): Settings => ({ ...RESET0, time_zone: 'UTC', ...over });
const base = { values: values(), mfa: true, mfaRequired: false, recoveryUnused: 10, now: NOW };

afterEach(resetSignedIn);

describe('the account’s answer', () => {
  const ME = { mfa_enabled: true, mfa_required: false, recovery_unused: 8 };

  it('tells the multi-factor lines and, for the pages, whether the system mail is set up', async () => {
    signIn('user', { system_mail_configured: false });
    mockApi({
      'GET auth/me': [
        { body: { ...ME, system_mail_configured: true } },
        { status: 500, body: { error: 'internal' } },
        { body: { ...ME, system_mail_configured: false } },
      ],
    });
    const frame = new SettingsFrameData();
    await frame.load();
    expect([frame.mfa, frame.recoveryUnused, session.systemMail]).toEqual([true, 8, true]);
    // No answer says nothing about it.
    await frame.load();
    expect([frame.mfa, session.systemMail]).toEqual([null, true]);
    await frame.load();
    expect(session.systemMail).toBe(false);
  });

  it('leaves the system mail to a configuration asked for later that answers first', async () => {
    signIn('user', { system_mail_configured: false });
    const late = Promise.withResolvers<{ body: unknown }>();
    mockApi({
      'GET auth/me': [() => late.promise],
      'GET public/config': [{ body: { setup_required: false, system_mail_configured: true } }],
    });
    const frame = new SettingsFrameData();
    const loading = frame.load();
    await session.refreshConfig();
    late.resolve({ body: { ...ME, system_mail_configured: false } });
    await loading;
    expect([frame.mfa, session.systemMail]).toEqual([true, true]);
  });
});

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

  it('says "tomorrow" by the time zone that applies, shortly before and after midnight', () => {
    // The pause ends at 08:00 in the device's zone (the tests': Europe/Berlin), which applies, not the stored one.
    const hint = (time_zone: string, now: string) =>
      settingsHints({
        ...base,
        values: values({ pause_until: '2026-12-08T07:00:00Z', time_zone }),
        now: Date.parse(now),
      }).hints.notifications;
    for (const zone of ['Asia/Tokyo', 'America/New_York']) {
      expect(hint(zone, '2026-12-07T22:59:00Z')).toBe('Paused until tomorrow, 08:00');
      expect(hint(zone, '2026-12-07T23:01:00Z')).toBe('Paused until 08:00');
    }
  });

  it('puts the hints on the rows; a warning takes the place of the phone’s line', () => {
    const groups = settingsGroups({
      path: '/hub/account/profile',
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

  it('marks the open setting and opens the others; the phone’s list marks none', () => {
    const open: string[] = [];
    const args = { subs: {}, href: (route: string) => route, open: (route: string) => void open.push(route) };
    const groups = settingsGroups({ path: '/hub/account/appearance', list: false, ...args });
    expect(groups.map((g) => g.label)).toEqual(['Personal', 'Display & language']);
    const rows = groups.flatMap((g) => g.rows);
    expect(rows.filter((r) => r.current).map((r) => r.id)).toEqual(['appearance']);
    expect(rows.find((r) => r.id === 'security')).toMatchObject({ href: '/hub/account/security' });
    const click = (init: MouseEventInit = {}) => {
      const event = new MouseEvent('click', { cancelable: true, ...init });
      rows.find((r) => r.id === 'security')?.onclick?.(event);
      return event.defaultPrevented;
    };
    expect(click()).toBe(true);
    expect(open).toEqual(['/hub/account/security']);
    // With a modifier the link opens by itself (a new tab).
    expect(click({ ctrlKey: true })).toBe(false);
    expect(open).toHaveLength(1);
    expect(
      settingsGroups({ path: '/hub/account/appearance', list: true, ...args })
        .flatMap((g) => g.rows)
        .some((r) => r.current),
    ).toBe(false);
  });
});

describe('the administration’s groups', () => {
  const args = { section: 'admin' as const, list: false, href: (route: string) => route, open: () => {} };

  it('come in the canvas’s two groups, "Directory" and "System", each page with what it is for', () => {
    const groups = settingsGroups({ ...args, path: '/hub/admin/users' });
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([
      ['Directory', ['users', 'apps']],
      ['System', ['security', 'email', 'maintenance', 'updates', 'banner', 'audit-log']],
    ]);
    // "Directory" close under the top, left out in the rail.
    expect(groups.map((g) => g.tight ?? false)).toEqual([true, false]);
    const rows = groups.flatMap((g) => g.rows);
    expect(rows.find((r) => r.id === 'apps')).toMatchObject({
      icon: 'ti-grid-dots',
      href: '/hub/admin/apps',
      sub: 'Add, pair, and order apps; who gets access.',
      hint: '',
      warn: false,
    });
    expect(rows.filter((r) => r.current).map((r) => r.id)).toEqual(['users']);
  });

  it('mark the page a sub-page belongs to', () => {
    const rows = settingsGroups({ ...args, path: '/hub/admin/apps/mail' }).flatMap((g) => g.rows);
    expect(rows.filter((r) => r.current).map((r) => r.id)).toEqual(['apps']);
  });

  it('carry the count of updates as a badge, and none without updates', () => {
    const badge = { count: 2, label: '2 updates available' };
    const rows = settingsGroups({ ...args, path: '/hub/admin/users', badges: { updates: badge } }).flatMap(
      (g) => g.rows,
    );
    expect(rows.find((r) => r.id === 'updates')?.badge).toEqual(badge);
    expect(rows.filter((r) => r.badge).map((r) => r.id)).toEqual(['updates']);
    const none = settingsGroups({ ...args, path: '/hub/admin/users', badges: { updates: undefined } });
    expect(none.flatMap((g) => g.rows).some((r) => 'badge' in r)).toBe(false);
  });
});
