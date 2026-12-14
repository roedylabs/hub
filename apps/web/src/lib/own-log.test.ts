import { describe, expect, it } from 'vitest';
import { shown, type LogEntry } from '#lib/own-log.svelte.ts';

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
