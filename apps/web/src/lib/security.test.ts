import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ui } from '@roedy/ui';
import type { LogEntry } from '#lib/own-log.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { settingsFrame } from '#lib/settings-frame.svelte.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { APP_ADD_ID, SecurityPage, type ListedSession, type MfaOverview } from '#lib/security.svelte.ts';

const NOW = Date.parse('2026-10-26T12:00:00Z');
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();
const ch = (code: number) => String.fromCodePoint(code);

const NO_MFA: MfaOverview = { devices: [], recovery: null };
const IPHONE = { id: 't1', name: 'iPhone', created_at: '2026-10-01T09:00:00Z', last_used_at: minutesAgo(120) };
const LAPTOP = { id: 't2', name: 'Laptop', created_at: '2026-10-20T09:00:00Z', last_used_at: null };
const MFA: MfaOverview = {
  devices: [IPHONE, LAPTOP],
  recovery: { total: 10, unused: 8, created_at: minutesAgo(3 * 24 * 60) },
};
const FRESH = { total: 10, unused: 10, created_at: minutesAgo(0) };
const CODES = Array.from({ length: 10 }, (_, i) => `ABCD-EF${String(10 + i)}`);
const ME = { password_changed_at: minutesAgo(94 * 24 * 60) };

const listed = (id: string, extra: Partial<ListedSession> = {}): ListedSession => ({
  id,
  current: false,
  device: 'Firefox on Linux',
  device_type: 'desktop',
  place: null,
  ip: null,
  created_at: minutesAgo(600),
  last_seen_at: minutesAgo(600),
  ...extra,
});
const SESSIONS = [
  listed('s0', { current: true, ip: '198.51.x.x', last_seen_at: minutesAgo(0) }),
  listed('s1', { device: 'Safari on iPhone', device_type: 'mobile' }),
  listed('s2', { device: 'Chrome on iPad', device_type: 'tablet' }),
];
const ENROLL = {
  id: 't3',
  secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  uri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP',
};

const entry = (id: number, cat: string): LogEntry =>
  ({
    id,
    at: minutesAgo(id),
    action: 'auth.login',
    cat,
    details: {},
    device: null,
    place: null,
    ip: null,
    by_admin: false,
    bad: false,
    unknown: false,
  }) as LogEntry;

type Routes = Parameters<typeof mockApi>[0];
type Reply = Routes[string][number];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  signIn('user');
});

afterEach(() => {
  vi.useRealTimers();
  resetSignedIn();
});

/** An answer that waits until `release` is called. */
function later() {
  let release: (reply: { status?: number; body?: unknown }) => void = () => {};
  const reply: Reply = () => new Promise((resolve) => (release = resolve));
  return { reply, release: (r: { status?: number; body?: unknown }) => release(r) };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const thrice = <T>(body: T) => [{ body }, { body }, { body }];

function routes(extra: Routes = {}, mfa = MFA, sessions = SESSIONS): Routes {
  return {
    'GET auth/totp/devices': thrice(mfa),
    'GET auth/sessions': thrice({ sessions }),
    'GET auth/me': thrice(ME),
    'GET auth/log': thrice({ days: 90, more: false, entries: [] }),
    'GET auth/passkeys': thrice({ passkeys: [] }),
    'GET auth/tokens': thrice({ tokens: [] }),
    ...extra,
  };
}

async function loaded(extra: Routes = {}, mfa = MFA, sessions = SESSIONS, hooks = {}) {
  const api = mockApi(routes(extra, mfa, sessions));
  const p = new SecurityPage(hooks);
  await p.load();
  return { p, ...api };
}

const count = (calls: { path: string }[], path: string) => calls.filter((c) => c.path === path).length;
const last = (calls: { method: string; path: string; body: unknown }[]) => {
  const call = calls.filter((c) => c.method !== 'GET').at(-1);
  return call && { call: `${call.method} ${call.path}`, body: call.body };
};

describe('Loading', () => {
  it('loads apps, codes, devices, the last password change and the recent activity', async () => {
    const entries = [entry(1, 'in'), entry(2, 'app'), entry(3, 'sec'), entry(4, 'in'), entry(5, 'in'), entry(6, 'in')];
    const source = { name: 'DB-IP', url: 'https://db-ip.com' };
    const { p, calls } = await loaded({
      'GET auth/sessions': [{ body: { sessions: SESSIONS, place_sources: [source] } }],
      'GET auth/log': [{ body: { days: 90, more: false, entries } }],
    });
    expect(calls.map((c) => c.path).slice(0, 3)).toEqual(['auth/totp/devices', 'auth/sessions', 'auth/me']);
    expect([p.status, p.mfa, p.recovery, p.changedAt]).toEqual(['ready', true, MFA.recovery, ME.password_changed_at]);
    expect(p.sessions.map((s) => s.id)).toEqual(['s0', 's1', 's2']);
    expect(p.placeSources).toEqual([source]);
    // Only sign-ins and security changes, the newest four.
    await vi.waitFor(() => expect(p.activity?.map((e) => e.id)).toEqual([1, 3, 4, 5]));
  });

  it('expects the code from the app used last, unless another one is chosen', async () => {
    const { p } = await loaded();
    expect(p.codeAppId).toBe('t1');
    p.codeApp = 't2';
    expect(p.codeAppId).toBe('t2');
    p.codeApp = 'gone';
    expect(p.codeAppId).toBe('t1');
  });

  it('shows the failure if the first load fails, and keeps it busy until "Try again" has its answer', async () => {
    const { p } = await loaded({ 'GET auth/totp/devices': [{ status: 500, body: {} }, { body: MFA }] });
    expect([p.status, p.failure, p.retrying]).toEqual(['failed', 'That didn’t work. Please try again.', false]);
    const again = p.retry();
    expect([p.status, p.retrying]).toEqual(['failed', true]);
    await again;
    expect([p.status, p.retrying]).toEqual(['ready', false]);
  });

  it('loads what failed once the connection is back, the activity alone if it was only that', async () => {
    const failed = { status: 500, body: {} };
    const log = { body: { days: 90, more: false, entries: [entry(1, 'in')] } };
    const { p, calls } = await loaded({
      'GET auth/totp/devices': [failed, { body: MFA }],
      'GET auth/log': [failed, log],
    });
    expect(p.status).toBe('failed');
    p.reload();
    await vi.waitFor(() => expect(p.status).toBe('ready'));
    await vi.waitFor(() => expect(count(calls, 'auth/log')).toBe(1));
    await tick();
    expect([p.activity, count(calls, 'auth/totp/devices')]).toEqual([null, 2]);
    p.reload();
    await vi.waitFor(() => expect(p.activity).toHaveLength(1));
    // Everything there: nothing is asked for again.
    p.reload();
    await tick();
    expect([count(calls, 'auth/totp/devices'), count(calls, 'auth/log')]).toEqual([2, 2]);
  });

  it('keeps the activity it has when a later read of it fails', async () => {
    const log = { body: { days: 90, more: false, entries: [entry(1, 'in')] } };
    const { p, calls } = await loaded({ 'GET auth/log': [log, { status: 500, body: {} }] });
    await vi.waitFor(() => expect(p.activity).toHaveLength(1));
    await p.load();
    await vi.waitFor(() => expect(count(calls, 'auth/log')).toBe(2));
    await tick();
    expect(p.activity).toHaveLength(1);
  });

  it('reports a failed reload with an error toast and keeps the list', async () => {
    const { p } = await loaded({ 'GET auth/totp/devices': [{ body: MFA }, { status: 500, body: {} }] });
    await p.load();
    expect(p.status).toBe('ready');
    expect(ui.toast).toMatchObject({ text: 'Couldn’t update the list.', error: true });
    expect(p.devices).toEqual(MFA.devices);
  });

  it('an ended session reloads the account instead of a toast', async () => {
    const { p, calls } = await loaded({
      'GET auth/totp/devices': [{ body: MFA }, { status: 401, body: { error: 'unauthorized' } }],
      'GET session': [{ status: 401, body: { error: 'unauthorized' } }],
    });
    await p.load();
    expect(ui.toast).toBeNull();
    await vi.waitFor(() => expect(session.user).toBeNull());
    expect(count(calls, 'session')).toBe(1);
  });

  it('only the latest of two overlapping loads applies', async () => {
    const first = later();
    mockApi(routes({ 'GET auth/totp/devices': [first.reply, { body: NO_MFA }] }));
    const p = new SecurityPage();
    const older = p.load();
    await p.load();
    first.release({ body: MFA });
    await older;
    expect([p.status, p.devices]).toEqual(['ready', []]);
  });

  it('a load that started before a change confirmed by the server loads again', async () => {
    const { p } = await loaded();
    const stale = later();
    const { calls } = mockApi(
      routes({
        'GET auth/sessions': [stale.reply, { body: { sessions: [SESSIONS[0], SESSIONS[2]] } }],
        'DELETE auth/sessions/s1': [{ status: 204 }],
      }),
    );
    const load = p.load();
    await p.revoke('s1');
    stale.release({ body: { sessions: SESSIONS } });
    await load;
    await vi.waitFor(() => expect(count(calls, 'auth/sessions')).toBe(2));
    await vi.waitFor(() => expect(p.sessions.map((s) => s.id)).toEqual(['s0', 's2']));
  });

  it('a reload without apps drops the codes shown, the open form and the password’s code', async () => {
    const { p } = await loaded({ 'GET auth/totp/devices': [{ body: MFA }, { body: NO_MFA }] });
    p.openRegen();
    p.setRcPw('Secret-123');
    p.codes = CODES;
    p.setPwOtp('123456');
    await p.load();
    expect([p.mfa, p.codes, p.rcForm, p.rcPw, p.pwOtp]).toEqual([false, null, false, '', '']);
  });

  it('writes nothing once the page is left', async () => {
    const stale = later();
    mockApi(routes({ 'GET auth/totp/devices': [stale.reply] }));
    const p = new SecurityPage();
    const load = p.load();
    p.dispose();
    stale.release({ body: MFA });
    await load;
    expect([p.status, p.devices, p.sessions]).toEqual(['loading', [], []]);
  });
});

describe('Change password', () => {
  async function filled(extra: Routes, mfa = MFA, hooks = {}) {
    const page = await loaded(extra, mfa, SESSIONS, hooks);
    page.p.openPassword();
    page.p.setPw('pwCur', 'Old-Password1');
    if (mfa.devices.length) page.p.setPwOtp('123 456');
    page.p.setPw('pwNew', 'New-Password1');
    page.p.setPw('pwConf', 'New-Password1');
    return page;
  }

  it('checks rules, repetition, password and code before sending', async () => {
    const { p, calls } = await loaded();
    p.openPassword();
    p.setPw('pwNew', 'short');
    await p.changePassword();
    expect(p.pwErr).toEqual({
      nw: 'The new password doesn’t meet every rule yet.',
      cur: 'Enter your password.',
      code: 'Enter the 6-digit code.',
    });
    p.setPw('pwNew', 'New-Password1');
    expect(p.pwErr.nw).toBeUndefined();
    p.setPw('pwConf', 'New-Password2');
    p.setPw('pwCur', 'Old-Password1');
    p.setPwOtp('123456');
    await p.changePassword();
    expect(p.pwErr).toEqual({ nw2: 'The passwords don’t match.' });
    p.setPw('pwNew', `New-Password1${'x'.repeat(1100)}`);
    await p.changePassword();
    expect(p.pwErr).toEqual({ nw: 'The password is too long.' });
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('keeps a late answer out of a form opened again', async () => {
    let release: (reply: { status?: number; body?: unknown }) => void = () => {};
    const { p } = await filled({
      'PUT auth/password': [() => new Promise((resolve) => (release = resolve))],
    });
    const changing = p.changePassword();
    p.cancelPassword();
    p.openPassword();
    p.setPw('pwCur', 'Other-Password1');
    release({ status: 422, body: { error: 'invalid_password' } });
    await changing;
    expect([p.pwOpen, p.pwCur, p.pwErr]).toEqual([true, 'Other-Password1', {}]);
  });

  it('still notices a lost session in a late answer for a form closed since', async () => {
    let release: (reply: { status?: number; body?: unknown }) => void = () => {};
    const { p, calls } = await filled({
      'PUT auth/password': [() => new Promise((resolve) => (release = resolve))],
      'GET session': [{ status: 401, body: {} }],
    });
    const changing = p.changePassword();
    p.cancelPassword();
    release({ status: 401, body: {} });
    await changing;
    await vi.waitFor(() => expect(calls.some((c) => c.path === 'session')).toBe(true));
  });

  it('changes the password with the code of the expected app and keeps only its own device', async () => {
    const { p, calls } = await filled({
      'PUT auth/password': [{ body: { password_changed_at: minutesAgo(0), sessions_ended: 2 } }],
    });
    await p.changePassword();
    expect(last(calls)).toEqual({
      call: 'PUT auth/password',
      body: { current_password: 'Old-Password1', new_password: 'New-Password1', code: '123456', code_app: 't1' },
    });
    expect(ui.toast?.text).toBe('Password changed');
    expect(p.sessions.map((s) => s.id)).toEqual(['s0']);
    expect([p.changedAt, p.pwNow, p.pwOpen, p.pwCur, p.pwNew, p.pwConf, p.pwOtp]).toEqual([
      minutesAgo(0),
      true,
      false,
      '',
      '',
      '',
      '',
    ]);
  });

  it('sends no code without an app', async () => {
    const { p, calls } = await filled(
      { 'PUT auth/password': [{ body: { password_changed_at: minutesAgo(0), sessions_ended: 0 } }] },
      NO_MFA,
    );
    await p.changePassword();
    expect(last(calls)?.body).toEqual({ current_password: 'Old-Password1', new_password: 'New-Password1' });
  });

  it('reports server responses and clears only the affected field', async () => {
    const { p } = await filled({
      'PUT auth/password': [
        { status: 422, body: { error: 'invalid_password' } },
        { status: 422, body: { error: 'invalid', fields: { new_password: { code: 'policy', rules: ['num'] } } } },
        { status: 422, body: { error: 'invalid', fields: { new_password: { code: 'too_long' } } } },
        { status: 422, body: { error: 'invalid_code' } },
        { status: 422, body: { error: 'code_used' } },
        { status: 429, body: { error: 'rate_limited', retry_after: 900 } },
      ],
    });
    await p.changePassword();
    expect([p.pwErr, p.pwCur, p.pwOtp]).toEqual([{ cur: 'The password is incorrect.' }, '', '123456']);
    p.setPw('pwCur', 'Old-Password1');
    await p.changePassword();
    expect(p.pwErr).toEqual({ nw: 'The new password doesn’t meet every rule yet.' });
    await p.changePassword();
    expect(p.pwErr).toEqual({ nw: 'The password is too long.' });
    await p.changePassword();
    // A wrong code names the app it was checked against.
    expect([p.pwErr, p.pwCur, p.pwOtp]).toEqual([
      { code: 'That code isn’t right. Enter the current code from “iPhone”.' },
      'Old-Password1',
      '',
    ]);
    p.setPwOtp('654321');
    await p.changePassword();
    expect([p.pwErr, p.pwOtp]).toEqual([
      { code: 'This code has already been used. Wait for the next code in your app.' },
      '',
    ]);
    p.setPwOtp('654321');
    await p.changePassword();
    expect([p.pwErr, p.pwCur, p.pwOtp]).toEqual([
      { code: 'Too many failed attempts. Try again in 15 minutes.' },
      'Old-Password1',
      '654321',
    ]);
    expect(ui.toast).toBeNull();
  });

  it('reloads when the server asks for a code the page did not ask for', async () => {
    const { p, calls } = await filled(
      { 'PUT auth/password': [{ status: 422, body: { error: 'invalid', fields: { code: { code: 'required' } } } }] },
      NO_MFA,
    );
    await p.changePassword();
    expect(p.pwErr).toEqual({ code: 'The code must be 6 digits.' });
    await vi.waitFor(() => expect(count(calls, 'auth/totp/devices')).toBe(2));
  });

  it('a fresh sign-in asked for by the server leads to the sign-in', async () => {
    const reauth = vi.fn();
    const { p } = await filled({ 'PUT auth/password': [{ status: 403, body: { error: 'reauth_required' } }] }, MFA, {
      reauth,
    });
    await p.changePassword();
    expect(reauth).toHaveBeenCalledOnce();
    expect(ui.toast).toBeNull();
  });

  it('unexpected errors show the error toast and keep the inputs', async () => {
    const { p } = await filled({ 'PUT auth/password': [{ status: 503, body: { error: 'busy' } }] });
    await p.changePassword();
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
    expect([p.pwCur, p.pwOtp, p.pwBusy, p.pwOpen]).toEqual(['Old-Password1', '123456', false, true]);
  });

  it('cancel closes the form and clears it', async () => {
    const { p } = await filled({});
    p.cancelPassword();
    expect([p.pwOpen, p.pwCur, p.pwNew, p.pwConf, p.pwOtp]).toEqual([false, '', '', '', '']);
  });
});

describe('Authenticator apps', () => {
  it('adds the first app: QR code, then the recovery codes', async () => {
    const after: MfaOverview = {
      devices: [{ id: 't3', name: 'Phone', created_at: minutesAgo(0), last_used_at: null }],
      recovery: FRESH,
      recovery_codes: CODES,
    };
    const { p, calls } = await loaded(
      { 'POST auth/totp/devices/enroll': [{ body: ENROLL }], 'POST auth/totp/devices/confirm': [{ body: after }] },
      NO_MFA,
    );
    const adding = p.addApp();
    expect([p.totpMode, p.enrollment, p.qr]).toEqual(['setup', null, null]);
    await adding;
    expect(p.enrollment).toEqual(ENROLL);
    expect(p.qr?.size).toBeGreaterThan(20);
    p.setTName(' Phone ');
    p.setTPw('Secret-123');
    p.setTCode('123 456');
    await p.confirmTotp();
    expect(last(calls)).toEqual({
      call: 'POST auth/totp/devices/confirm',
      body: { id: 't3', name: 'Phone', password: 'Secret-123', code: '123456' },
    });
    expect(ui.toast?.text).toBe('“Phone” added');
    expect([p.mfa, p.totpMode, p.enrollment, p.codes, p.fresh.has('t3')]).toEqual([true, null, null, CODES, true]);
  });

  it('checks the name before password and code, without a request', async () => {
    const { p, calls } = await loaded({ 'POST auth/totp/devices/enroll': [{ body: ENROLL }] });
    await p.addApp();
    await p.confirmTotp();
    expect(p.tErr).toEqual({ name: 'Enter a name.', pw: 'Enter your password.', code: 'Enter the 6-digit code.' });
    p.setTName('Laptop');
    expect(p.tErr.name).toBeUndefined();
    expect(count(calls, 'auth/totp/devices/confirm')).toBe(0);
  });

  it.each([
    ['a control character', `Lap${ch(7)}top`],
    ['a tab at the end', 'Laptop\t'],
    ['a soft hyphen', `Lap${ch(0xad)}top`],
    ['a zero-width space', `Lap${ch(0x200b)}top`],
    ['a direction override', `Lap${ch(0x202e)}top`],
    ['a byte order mark', `${ch(0xfeff)}Laptop`],
  ])('rejects an app name with %s before sending', async (_, name) => {
    const { p, calls } = await loaded({ 'POST auth/totp/devices/enroll': [{ body: ENROLL }] });
    await p.addApp();
    p.setTName(name);
    p.setTPw('Secret-123');
    p.setTCode('123456');
    await p.confirmTotp();
    expect(p.tErr).toEqual({ name: 'The name contains invalid characters.' });
    expect(count(calls, 'auth/totp/devices/confirm')).toBe(0);
  });

  it('keeps the server check of the name as a fallback', async () => {
    const { p } = await loaded({
      'POST auth/totp/devices/enroll': [{ body: ENROLL }],
      'POST auth/totp/devices/confirm': [
        { status: 422, body: { error: 'invalid', fields: { name: { code: 'invalid' } } } },
        { status: 422, body: { error: 'invalid', fields: { name: { code: 'too_long' } } } },
      ],
    });
    await p.addApp();
    p.setTName(`Lap${ch(0xfff9)}top`);
    p.setTPw('Secret-123');
    p.setTCode('123456');
    await p.confirmTotp();
    expect(p.tErr).toEqual({ name: 'The name contains invalid characters.' });
    await p.confirmTotp();
    expect(p.tErr).toEqual({ name: 'The name is too long.' });
    expect(ui.toast).toBeNull();
  });

  it('reports a wrong password or code of the new app and clears only that field', async () => {
    const { p } = await loaded({
      'POST auth/totp/devices/enroll': [{ body: ENROLL }],
      'POST auth/totp/devices/confirm': [
        { status: 422, body: { error: 'invalid_password' } },
        { status: 422, body: { error: 'invalid_code' } },
      ],
    });
    await p.addApp();
    p.setTName('Laptop');
    p.setTPw('Secret-123');
    p.setTCode('123456');
    await p.confirmTotp();
    expect([p.tErr, p.tPw, p.tCode]).toEqual([{ pw: 'The password is incorrect.' }, '', '123456']);
    p.setTPw('Secret-123');
    await p.confirmTotp();
    expect([p.tErr, p.tPw, p.tCode]).toEqual([
      { code: 'That code isn’t right. Enter the current code from the new app.' },
      'Secret-123',
      '',
    ]);
    p.cancelTotp();
    expect([p.totpMode, p.enrollment, p.tPw, p.tName]).toEqual([null, null, '', '']);
  });

  it('offers "Start over" if the enrolment was replaced, keeping name and password', async () => {
    const NEXT = { ...ENROLL, id: 't4', secret: 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU' };
    const { p, calls } = await loaded({
      'POST auth/totp/devices/enroll': [{ body: ENROLL }, { body: NEXT }],
      'POST auth/totp/devices/confirm': [{ status: 404, body: { error: 'not_found' } }],
    });
    await p.addApp();
    p.setTName('Laptop');
    p.setTPw('Secret-123');
    p.setTCode('123456');
    await p.confirmTotp();
    expect([p.tStale, p.tCode, p.tName, p.tPw]).toEqual([true, '', 'Laptop', 'Secret-123']);
    // Stale: "Add" sends nothing.
    p.setTCode('123456');
    await p.confirmTotp();
    expect(count(calls, 'auth/totp/devices/confirm')).toBe(1);
    p.restartApp();
    expect([p.tStale, p.tName, p.tPw, p.tCode]).toEqual([false, 'Laptop', 'Secret-123', '']);
    await vi.waitFor(() => expect(p.enrollment?.id).toBe('t4'));
  });

  it('a failed enrolment closes the setup with the error toast, the focus back at the button', async () => {
    const focus = vi.fn();
    const enroll = { 'POST auth/totp/devices/enroll': [{ status: 500, body: {} }] };
    const { p } = await loaded(enroll, MFA, SESSIONS, { focus });
    await p.addApp();
    expect(p.totpMode).toBeNull();
    expect(ui.toast).toMatchObject({ error: true });
    expect(focus.mock.calls).toEqual([[APP_ADD_ID, true]]);
  });

  it('removes an app with password and the code of the expected app', async () => {
    const after: MfaOverview = { devices: [LAPTOP], recovery: MFA.recovery };
    const { p, calls } = await loaded({ 'DELETE auth/totp/devices/t1': [{ body: after }] });
    p.askRemove('t1');
    expect([p.totpMode, p.totpTarget]).toEqual(['off', 't1']);
    p.codeApp = 't2';
    p.setTPw('Secret-123');
    p.setTCode('654321');
    await p.confirmTotp();
    expect(last(calls)).toEqual({
      call: 'DELETE auth/totp/devices/t1',
      body: { password: 'Secret-123', code: '654321', code_app: 't2' },
    });
    expect(ui.toast?.text).toBe('“iPhone” removed');
    expect([p.devices, p.totpMode]).toEqual([[LAPTOP], null]);
  });

  it('removing the last app switches off multi-factor and drops the codes shown', async () => {
    const { p } = await loaded({ 'DELETE auth/totp/devices/t1': [{ body: NO_MFA }] }, { ...MFA, devices: [IPHONE] });
    p.codes = CODES;
    p.askRemove('t1');
    p.setTPw('Secret-123');
    p.setTCode('123456');
    await p.confirmTotp();
    expect([p.mfa, p.recovery, p.codes]).toEqual([false, null, null]);
  });

  it('reports an already used code and a lockout; reloads when the app is gone', async () => {
    const { p, calls } = await loaded({
      'DELETE auth/totp/devices/t1': [
        { status: 422, body: { error: 'invalid_code' } },
        { status: 429, body: { error: 'rate_limited', retry_after: 61 } },
        { status: 404, body: { error: 'not_found' } },
      ],
    });
    p.askRemove('t1');
    p.setTPw('Secret-123');
    p.setTCode('123456');
    await p.confirmTotp();
    expect([p.tErr, p.tCode]).toEqual([{ code: 'That code isn’t right. Enter the current code from “iPhone”.' }, '']);
    p.setTCode('654321');
    await p.confirmTotp();
    expect([p.tErr, p.tPw, p.tCode]).toEqual([
      { code: 'Too many failed attempts. Try again in 2 minutes.' },
      'Secret-123',
      '654321',
    ]);
    await p.confirmTotp();
    expect(p.totpMode).toBeNull();
    await vi.waitFor(() => expect(count(calls, 'auth/totp/devices')).toBe(2));
  });

  it('reads whether the organization requires multi-factor', async () => {
    const { p } = await loaded();
    expect(p.mfaRequired).toBe(false);
    const { p: required } = await loaded({ 'GET auth/me': thrice({ ...ME, mfa_required: true }) });
    expect(required.mfaRequired).toBe(true);
  });

  it('keeps the last app when the organization requires multi-factor meanwhile (409)', async () => {
    const { p, calls } = await loaded(
      {
        'DELETE auth/totp/devices/t1': [{ status: 409, body: { error: 'mfa_required' } }],
        'GET auth/me': [{ body: ME }, { body: { ...ME, mfa_required: true } }],
      },
      { ...MFA, devices: [IPHONE] },
    );
    expect(p.mfaRequired).toBe(false);
    p.askRemove('t1');
    p.setTPw('Secret-123');
    p.setTCode('123456');
    await p.confirmTotp();
    // The prompt closes with the reason; the page loads again and keeps the app.
    expect([p.totpMode, p.tPw, p.tCode]).toEqual([null, '', '']);
    expect(p.mfaRequired).toBe(true);
    expect(ui.toast).toMatchObject({ text: 'The last app can’t be removed: multi-factor is required', error: true });
    await vi.waitFor(() => expect(count(calls, 'auth/totp/devices')).toBe(2));
    expect(p.devices).toEqual([IPHONE]);
    expect(p.mfaRequired).toBe(true);
  });

  it('closes the last app’s removal when the organization requires multi-factor meanwhile; another app’s stays', async () => {
    const required = { body: { ...ME, mfa_required: true } };
    const { p } = await loaded({ 'GET auth/me': [{ body: ME }, required] }, { ...MFA, devices: [IPHONE] });
    p.askRemove('t1');
    p.setTPw('Secret-123');
    await p.load();
    expect([p.mfaRequired, p.totpMode, p.totpTarget, p.tPw]).toEqual([true, null, null, '']);

    const { p: two } = await loaded({ 'GET auth/me': [{ body: ME }, required] });
    two.askRemove('t1');
    await two.load();
    expect([two.mfaRequired, two.totpMode, two.totpTarget]).toEqual([true, 'off', 't1']);
  });

  it('a late answer neither closes nor locks the prompt opened in the meantime', async () => {
    const answer = later();
    const after: MfaOverview = {
      devices: [...MFA.devices, { ...LAPTOP, id: 't3', name: 'Tablet' }],
      recovery: MFA.recovery,
    };
    const { p } = await loaded({
      'POST auth/totp/devices/enroll': [{ body: ENROLL }],
      'POST auth/totp/devices/confirm': [answer.reply],
    });
    await p.addApp();
    p.setTName('Tablet');
    p.setTPw('Secret-123');
    p.setTCode('123456');
    const confirming = p.confirmTotp();
    p.askRemove('t1');
    expect(p.tBusy).toBe(false);
    p.setTPw('Other-1');
    answer.release({ body: after });
    await confirming;
    expect([p.totpMode, p.totpTarget, p.tPw, p.tBusy]).toEqual(['off', 't1', 'Other-1', false]);
    expect(p.devices.map((d) => d.name)).toContain('Tablet');
    expect(ui.toast?.text).toBe('“Tablet” added');
  });

  it('copies the key without spaces', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { p } = await loaded({ 'POST auth/totp/devices/enroll': [{ body: ENROLL }] });
    await p.addApp();
    await p.copySecret();
    expect(writeText).toHaveBeenCalledWith(ENROLL.secret);
    expect(ui.toast?.text).toBe('Key copied');
  });
});

describe('Recovery codes', () => {
  const NEW_SET: MfaOverview = { ...MFA, recovery: FRESH, recovery_codes: CODES };

  async function opened(extra: Routes, mfa = MFA) {
    const page = await loaded(extra, mfa);
    page.p.openRegen();
    page.p.setRcPw('Secret-123');
    page.p.setRcCode('123456');
    return page;
  }

  it('checks password and code, then generates and shows the new codes once', async () => {
    const { p, calls } = await loaded({ 'POST auth/recovery-codes': [{ body: NEW_SET }] });
    p.openRegen();
    await p.regenerate();
    expect(p.rcErr).toEqual({ pw: 'Enter your password.', code: 'Enter the 6-digit code.' });
    p.setRcPw('Secret-123');
    p.setRcCode('123456');
    expect(p.rcErr).toEqual({ pw: undefined, code: undefined });
    await p.regenerate();
    expect(last(calls)).toEqual({
      call: 'POST auth/recovery-codes',
      body: { password: 'Secret-123', code: '123456', code_app: 't1' },
    });
    expect(ui.toast?.text).toBe('New recovery codes generated');
    expect([p.codes, p.recovery, p.rcForm, p.rcPw, p.codesNow]).toEqual([CODES, FRESH, false, '', true]);
    p.doneCodes();
    expect(p.codes).toBeNull();
  });

  it('has the settings sidebar load its hints again after new codes', async () => {
    const { p } = await opened({ 'POST auth/recovery-codes': [{ body: NEW_SET }] });
    const reload = vi.spyOn(settingsFrame, 'load').mockResolvedValue();
    onTestFinished(() => reload.mockRestore());
    await p.regenerate();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('has the sidebar load its hints again also when the page was left before the answer', async () => {
    let answer: (body: MfaOverview) => void = () => {};
    const pending = new Promise<{ body: MfaOverview }>((resolve) => (answer = (body) => resolve({ body })));
    const { p } = await opened({ 'POST auth/recovery-codes': [() => pending] });
    const reload = vi.spyOn(settingsFrame, 'load').mockResolvedValue();
    onTestFinished(() => reload.mockRestore());
    const going = p.regenerate();
    p.dispose();
    answer(NEW_SET);
    await going;
    expect(reload).toHaveBeenCalledOnce();
    expect(p.codes).toBeNull();
  });

  it('locks "Generate" after too many wrong codes and keeps the inputs', async () => {
    const { p, calls } = await opened({
      'POST auth/recovery-codes': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
    });
    await p.regenerate();
    expect([p.rcLocked, p.rcPw, p.rcCode, p.rcForm]).toEqual([
      'Too many failed attempts. Try again in 15 minutes.',
      'Secret-123',
      '123456',
      true,
    ]);
    await p.regenerate();
    expect(count(calls, 'auth/recovery-codes')).toBe(1);
  });

  it('unlocks "Generate" when the wait is over', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { p } = await opened({
        'POST auth/recovery-codes': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
      });
      await p.regenerate();
      vi.advanceTimersByTime(899_000);
      expect(p.rcLocked).not.toBeNull();
      vi.advanceTimersByTime(1_000);
      expect(p.rcLocked).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a wrong password and a wrong code', async () => {
    const { p } = await opened({
      'POST auth/recovery-codes': [
        { status: 422, body: { error: 'invalid_password' } },
        { status: 422, body: { error: 'invalid_code' } },
      ],
    });
    await p.regenerate();
    expect([p.rcErr, p.rcPw]).toEqual([{ pw: 'The password is incorrect.' }, '']);
    p.setRcPw('Secret-123');
    await p.regenerate();
    expect([p.rcErr, p.rcCode]).toEqual([{ code: 'That code isn’t right. Enter the current code from “iPhone”.' }, '']);
  });

  it('reloads when the last app was removed in the meantime', async () => {
    const { p, calls } = await opened({
      'POST auth/recovery-codes': [{ status: 409, body: { error: 'mfa_disabled' } }],
      'GET auth/totp/devices': [{ body: MFA }, { body: NO_MFA }],
    });
    await p.regenerate();
    expect(p.rcForm).toBe(false);
    await vi.waitFor(() => expect(p.devices).toEqual([]));
    expect(count(calls, 'auth/totp/devices')).toBe(2);
  });

  it('sends one regeneration at a time; a form opened meanwhile gets the codes of the first', async () => {
    const first = later();
    const { p, calls } = await opened({ 'POST auth/recovery-codes': [first.reply] });
    const going = p.regenerate();
    p.cancelRegen();
    expect(p.rcBusy).toBe(true);
    p.openRegen();
    p.setRcPw('Secret-123');
    p.setRcCode('654321');
    await p.regenerate();
    expect(count(calls, 'auth/recovery-codes')).toBe(1);
    first.release({ body: NEW_SET });
    await going;
    expect([p.codes, p.rcForm, p.rcPw, p.rcBusy]).toEqual([CODES, false, '', false]);
  });

  it('a regeneration answering after a reload found multi-factor off restores nothing', async () => {
    const answer = later();
    const { p } = await opened({
      'POST auth/recovery-codes': [answer.reply],
      'GET auth/totp/devices': [{ body: MFA }, { body: NO_MFA }],
    });
    const going = p.regenerate();
    await p.load();
    answer.release({ body: NEW_SET });
    await going;
    expect([p.codes, p.devices, p.recovery]).toEqual([null, [], null]);
    expect(ui.toast).toBeNull();
  });

  it('copies and downloads the codes', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    // jsdom knows no blob URLs and would navigate when clicking the link.
    const keys = ['createObjectURL', 'revokeObjectURL'] as const;
    const before = keys.map((k) => Object.getOwnPropertyDescriptor(URL, k));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    onTestFinished(() => {
      click.mockRestore();
      keys.forEach((k, i) => {
        const d = before[i];
        if (d) Object.defineProperty(URL, k, d);
        else Reflect.deleteProperty(URL, k);
      });
    });
    for (const k of keys) Object.defineProperty(URL, k, { value: vi.fn(() => 'blob:codes'), configurable: true });
    const { p } = await loaded();
    p.codes = CODES;
    await p.copyCodes();
    expect(writeText).toHaveBeenCalledWith(CODES.join('\n'));
    expect(ui.toast?.text).toBe('Codes copied');
    p.downloadCodes();
    expect(ui.toast?.text).toBe('recovery-codes.txt downloaded');
    expect(click).toHaveBeenCalled();
  });
});

describe('Signed-in devices', () => {
  it('signs out a device: hidden at once, gone after the answer', async () => {
    const answer = later();
    const { p, calls } = await loaded({ 'DELETE auth/sessions/s1': [answer.reply] });
    const revoking = p.revoke('s1');
    expect(p.hidden.has('s1')).toBe(true);
    answer.release({ status: 204 });
    await revoking;
    expect(ui.toast?.text).toBe('Safari on iPhone signed out');
    expect([p.sessions.map((s) => s.id), p.hidden.size]).toEqual([['s0', 's2'], 0]);
    expect(last(calls)).toEqual({ call: 'DELETE auth/sessions/s1', body: undefined });
  });

  it('an already ended device counts as signed out; its own session is not signed out here', async () => {
    const { p, calls } = await loaded({ 'DELETE auth/sessions/s1': [{ status: 404, body: { error: 'not_found' } }] });
    await p.revoke('s1');
    expect(p.sessions.map((s) => s.id)).toEqual(['s0', 's2']);
    await p.revoke('s0');
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });

  it('brings the device back if the server rejects it, and reloads', async () => {
    const { p, calls } = await loaded({ 'DELETE auth/sessions/s1': [{ status: 500, body: {} }] });
    await p.revoke('s1');
    expect(ui.toast).toMatchObject({ text: 'The device wasn’t signed out. Please try again.', error: true });
    expect(p.hidden.has('s1')).toBe(false);
    await vi.waitFor(() => expect(count(calls, 'auth/sessions')).toBe(2));
  });

  it('asks before signing out all others, then keeps only its own', async () => {
    const { p, calls } = await loaded({ 'POST auth/sessions/revoke-others': [{ body: { sessions_ended: 2 } }] });
    p.askRevokeOthers();
    expect(p.outAsk).toBe(true);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    await p.revokeOthers();
    expect([p.sessions.map((s) => s.id), p.outAsk, p.outBusy]).toEqual([['s0'], false, false]);
    expect(ui.toast?.text).toBe('Other devices signed out');
  });

  it('brings the others back if the server rejects "Sign out all others"', async () => {
    const { p, calls } = await loaded({ 'POST auth/sessions/revoke-others': [{ status: 500, body: {} }] });
    p.askRevokeOthers();
    await p.revokeOthers();
    expect(ui.toast).toMatchObject({ text: 'Couldn’t sign out the other devices', error: true });
    expect([p.hidden.size, p.outAsk]).toEqual([0, false]);
    await vi.waitFor(() => expect(count(calls, 'auth/sessions')).toBe(2));
  });

  it('without other devices there is nothing to ask', async () => {
    const { p } = await loaded({}, MFA, [SESSIONS[0] as ListedSession]);
    p.askRevokeOthers();
    expect(p.outAsk).toBe(false);
  });
});
