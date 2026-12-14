// The access tokens of Settings › Security: list, create, revoke and remove against the API.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { tokenCopyId, type AccessToken, type TokenList } from '#lib/access-tokens.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { SecurityPage, type MfaOverview } from '#lib/security.svelte.ts';

const NOW = Date.parse('2026-12-01T12:00:00Z');

const MFA: MfaOverview = {
  devices: [{ id: 't1', name: 'iPhone', created_at: '2026-10-01T09:00:00Z', last_used_at: '2026-11-30T09:00:00Z' }],
  recovery: { total: 10, unused: 9, created_at: '2026-10-01T09:00:00Z' },
};
const NO_MFA: MfaOverview = { devices: [], recovery: null };
const token = (id: string, extra: Partial<AccessToken> = {}): AccessToken => ({
  id,
  name: 'Grafana',
  created_at: '2026-11-03T09:00:00Z',
  expires_at: '2027-02-01T09:00:00Z',
  last_used_at: '2026-12-01T10:00:00Z',
  expired: false,
  ...extra,
});
const GRAFANA = token('a1');
const BACKUP = token('a0', {
  name: 'Backup script',
  created_at: '2026-08-31T09:00:00Z',
  expires_at: '2026-11-29T09:00:00Z',
  expired: true,
});
const SECRET = `rh_pat_${'x'.repeat(43)}`;

type Routes = Parameters<typeof mockApi>[0];
const thrice = <T>(body: T) => [{ body }, { body }, { body }];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  signIn('user');
});

afterEach(() => {
  vi.useRealTimers();
  resetSignedIn();
});

async function loaded(extra: Routes = {}, mfa = MFA, tokens: AccessToken[] = [GRAFANA]) {
  const api = mockApi({
    'GET auth/totp/devices': thrice(mfa),
    'GET auth/sessions': thrice({ sessions: [] }),
    'GET auth/me': thrice({ password_changed_at: null }),
    'GET auth/log': thrice({ days: 90, more: false, entries: [] }),
    'GET auth/passkeys': thrice({ passkeys: [] }),
    'GET auth/tokens': thrice({ tokens }),
    ...extra,
  });
  const focus = vi.fn();
  const p = new SecurityPage({ focus });
  await p.load();
  return { p, tk: p.tokens, focus, ...api };
}

const sent = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.filter((c) => c.method !== 'GET').map((c) => ({ call: `${c.method} ${c.path}`, body: c.body }));

/** Opens "Create token" and fills it in. */
function fill(tk: SecurityPage['tokens'], code = '123456') {
  tk.openAdd();
  tk.setName('  Home Assistant ');
  tk.setPw('Secret-123');
  if (code) tk.setCode(code);
}

/** The answer of `POST auth/tokens` with the new token `a2`. */
const created = (tokens: AccessToken[] = [GRAFANA]): TokenList => ({
  tokens: [...tokens, token('a2', { name: 'Home Assistant', last_used_at: null })],
  id: 'a2',
  token: SECRET,
});

describe('List', () => {
  it('loads the tokens with the page, the expired ones too', async () => {
    const { tk, calls } = await loaded({}, MFA, [BACKUP, GRAFANA]);
    expect(calls.some((c) => c.path === 'auth/tokens')).toBe(true);
    expect(tk.list.map((t) => [t.id, t.expired])).toEqual([
      ['a0', true],
      ['a1', false],
    ]);
  });
});

describe('Creating', () => {
  it('checks name, password and code before anything is sent', async () => {
    const { tk, calls } = await loaded();
    tk.openAdd();
    await tk.add();
    expect(tk.err).toEqual({ name: 'Enter a name.', pw: 'Enter your password.', code: 'Enter the 6-digit code.' });
    tk.setName('Bad​name');
    await tk.add();
    expect(tk.err.name).toBe('The name contains invalid characters.');
    expect(sent(calls)).toEqual([]);
  });

  it('confirms with password and code, then shows the new token once', async () => {
    const { tk, calls, focus } = await loaded({ 'POST auth/tokens': [{ status: 201, body: created() }] });
    fill(tk);
    await tk.add();
    expect(sent(calls)).toEqual([
      {
        call: 'POST auth/tokens',
        body: { name: 'Home Assistant', password: 'Secret-123', code: '123456', code_app: 't1' },
      },
    ]);
    expect(tk.list.map((t) => t.id)).toEqual(['a1', 'a2']);
    expect(tk.shown.get('a2')?.token).toBe(SECRET);
    expect(tk.fresh.has('a2')).toBe(true);
    expect([tk.open, tk.busy, tk.name, tk.pw, tk.code]).toEqual([false, false, '', '', '']);
    expect(focus).toHaveBeenCalledWith(tokenCopyId('a2'));
    expect(ui.toast?.text).toBe('Token “Home Assistant” created');
    // The activity shows the change.
    await vi.waitFor(() => expect(calls.filter((c) => c.path === 'auth/log')).toHaveLength(2));
    tk.done('a2');
    expect(tk.shown.size).toBe(0);
    expect(tk.fresh.has('a2')).toBe(true);
  });

  it('asks for no code without an authenticator app', async () => {
    const { tk, calls } = await loaded({ 'POST auth/tokens': [{ status: 201, body: created([]) }] }, NO_MFA, []);
    fill(tk, '');
    await tk.add();
    expect(sent(calls)).toEqual([
      { call: 'POST auth/tokens', body: { name: 'Home Assistant', password: 'Secret-123' } },
    ]);
    expect([...tk.shown.keys()]).toEqual(['a2']);
  });

  it('shows the new token even when its form was closed while it was created', async () => {
    let answer: (reply: { status: number; body: TokenList }) => void = () => {};
    const { tk, focus } = await loaded({
      'POST auth/tokens': [() => new Promise((resolve) => (answer = resolve))],
    });
    fill(tk);
    const pending = tk.add();
    await vi.waitFor(() => expect(tk.busy).toBe(true));
    tk.cancelAdd();
    answer({ status: 201, body: created() });
    await pending;
    expect(tk.shown.get('a2')?.token).toBe(SECRET);
    expect(tk.list.map((t) => t.id)).toEqual(['a1', 'a2']);
    // The user moved on: the focus stays where it is.
    expect(focus).not.toHaveBeenCalledWith(tokenCopyId('a2'));
  });

  it('keeps showing a new token while another one is created', async () => {
    const second = token('a3', { name: 'Grafana 2', last_used_at: null });
    const { tk } = await loaded({
      'POST auth/tokens': [
        { status: 201, body: created() },
        { status: 201, body: { tokens: [...created().tokens, second], id: 'a3', token: `${SECRET}2` } },
      ],
    });
    fill(tk);
    await tk.add();
    // The first one is not done yet when the next one is created.
    fill(tk);
    await tk.add();
    expect([...tk.shown.entries()].map(([id, s]) => [id, s.token])).toEqual([
      ['a2', SECRET],
      ['a3', `${SECRET}2`],
    ]);
    tk.done('a2');
    expect([...tk.shown.keys()]).toEqual(['a3']);
  });

  it('shows a new token while the list lacks it, its reads having failed', async () => {
    const answers: (() => void)[] = [];
    const later =
      <T>(reply: { status?: number; body: T }) =>
      () =>
        new Promise<{ status?: number; body: T }>((resolve) => answers.push(() => resolve(reply)));
    const { tk, calls } = await loaded({
      'DELETE auth/tokens/a1': [later({ body: { tokens: [] } })],
      'POST auth/tokens': [later({ status: 201, body: created() })],
      'GET auth/tokens': [{ body: { tokens: [GRAFANA] } }, { status: 500, body: {} }, { status: 500, body: {} }],
    });
    // A revocation still runs when the token is created: both answers read the list again instead of setting it.
    tk.askRemove('a1');
    const revoke = tk.remove();
    fill(tk);
    const create = tk.add();
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]?.();
    await create;
    answers[0]?.();
    await revoke;
    await vi.waitFor(() => expect(calls.filter((c) => c.path === 'auth/tokens' && c.method === 'GET')).toHaveLength(3));
    expect(tk.list.map((t) => t.id)).toEqual(['a1']);
    expect(tk.rows.map((t) => t.id)).toEqual(['a1', 'a2']);
    expect(tk.shown.get('a2')?.token).toBe(SECRET);
    tk.done('a2');
    expect(tk.rows.map((t) => t.id)).toEqual(['a1']);
  });

  it('copies the new token', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { tk } = await loaded({ 'POST auth/tokens': [{ status: 201, body: created() }] });
    fill(tk);
    await tk.add();
    await tk.copy('a2');
    expect(writeText).toHaveBeenCalledWith(SECRET);
    expect(ui.toast?.text).toBe('Token copied');
  });

  it('shows the server’s refusals under the fields', async () => {
    const invalid = (code: string) => ({ status: 422, body: { error: 'invalid', fields: { name: { code } } } });
    const { tk } = await loaded({
      'POST auth/tokens': [
        { status: 409, body: { error: 'too_many_tokens' } },
        invalid('taken'),
        invalid('too_long'),
        invalid('invalid'),
        invalid('required'),
        { status: 500, body: {} },
      ],
    });
    fill(tk);
    await tk.add();
    expect(tk.msg).toBe('You have 20 tokens, the most allowed. Revoke one to create another.');
    // A new password keeps the message, a new name drops it.
    tk.setPw('Secret-123');
    expect(tk.msg).not.toBeNull();
    tk.setName('Home Assistant');
    expect(tk.msg).toBeNull();
    await tk.add();
    expect(tk.err).toEqual({ name: 'You already have a token with this name.' });
    await tk.add();
    expect(tk.err.name).toBe('The name is too long.');
    await tk.add();
    expect(tk.err.name).toBe('The name contains invalid characters.');
    await tk.add();
    expect(tk.err.name).toBe('Enter a name.');
    // Password and code stay for the next try.
    expect([tk.pw, tk.code]).toEqual(['Secret-123', '123456']);
    await tk.add();
    expect(ui.toast).toMatchObject({ error: true });
    expect([tk.open, tk.busy, tk.shown.size]).toEqual([true, false, 0]);
  });

  it('clears a wrong password or code and names the app the code was checked against', async () => {
    const { tk } = await loaded({
      'POST auth/tokens': [
        { status: 422, body: { error: 'invalid_password' } },
        { status: 422, body: { error: 'invalid_code' } },
        { status: 422, body: { error: 'code_used' } },
        { status: 429, body: { error: 'rate_limited', retry_after: 900 } },
      ],
    });
    fill(tk);
    await tk.add();
    expect([tk.pw, tk.code, tk.err]).toEqual(['', '123456', { pw: 'The password is incorrect.' }]);
    tk.setPw('Secret-123');
    await tk.add();
    expect([tk.pw, tk.code, tk.err]).toEqual([
      'Secret-123',
      '',
      { code: 'That code isn’t right. Enter the current code from “iPhone”.' },
    ]);
    tk.setCode('123456');
    await tk.add();
    expect([tk.code, tk.err]).toEqual([
      '',
      { code: 'This code has already been used. Wait for the next code in your app.' },
    ]);
    tk.setCode('654321');
    await tk.add();
    // Locked: under the code, the inputs stay.
    expect([tk.pw, tk.code, tk.err]).toEqual([
      'Secret-123',
      '654321',
      { code: 'Too many failed attempts. Try again in 15 minutes.' },
    ]);
  });

  it('shows a lockout under the password without an authenticator app', async () => {
    const { tk } = await loaded(
      { 'POST auth/tokens': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }] },
      NO_MFA,
    );
    fill(tk, '');
    await tk.add();
    expect(tk.err).toEqual({ pw: 'Too many failed attempts. Try again in 15 minutes.' });
  });

  it('loads again when an app was set up elsewhere and asks for its code', async () => {
    const { tk, p, calls } = await loaded(
      {
        'POST auth/tokens': [{ status: 422, body: { error: 'invalid', fields: { code: { code: 'required' } } } }],
        'GET auth/totp/devices': [{ body: NO_MFA }, { body: MFA }],
      },
      NO_MFA,
    );
    fill(tk, '');
    await tk.add();
    expect(tk.err).toEqual({ code: 'Enter the 6-digit code.' });
    await vi.waitFor(() => expect(p.mfa).toBe(true));
    expect(calls.filter((c) => c.path === 'auth/totp/devices')).toHaveLength(2);
  });

  it('changes nothing after the page was left', async () => {
    let answer: (reply: { status: number; body: TokenList }) => void = () => {};
    const { p, tk } = await loaded({ 'POST auth/tokens': [() => new Promise((resolve) => (answer = resolve))] });
    fill(tk);
    const pending = tk.add();
    await vi.waitFor(() => expect(tk.busy).toBe(true));
    p.dispose();
    answer({ status: 201, body: created() });
    await pending;
    expect([tk.shown.size, tk.list.length]).toEqual([0, 1]);
    expect(ui.toast).toBeNull();
  });
});

describe('Revoking and removing', () => {
  it('revokes a valid token after the confirmation in its tile', async () => {
    const { tk, calls } = await loaded({ 'DELETE auth/tokens/a1': [{ body: { tokens: [BACKUP] } }] }, MFA, [
      BACKUP,
      GRAFANA,
    ]);
    tk.askRemove('a1');
    expect(tk.rm).toBe('a1');
    // Its answer closed the confirmation: the page moves the focus its buttons had.
    expect(await tk.remove()).toBe(true);
    expect(sent(calls)).toEqual([{ call: 'DELETE auth/tokens/a1', body: undefined }]);
    expect(tk.list.map((t) => t.id)).toEqual(['a0']);
    expect([tk.rm, tk.rmBusy]).toEqual([null, false]);
    expect(ui.toast?.text).toBe('Token “Grafana” revoked');
  });

  it('removes an expired token', async () => {
    const { tk } = await loaded({ 'DELETE auth/tokens/a0': [{ body: { tokens: [GRAFANA] } }] }, MFA, [BACKUP, GRAFANA]);
    tk.askRemove('a0');
    await tk.remove();
    expect(tk.list.map((t) => t.id)).toEqual(['a1']);
    expect(ui.toast?.text).toBe('Token “Backup script” removed');
  });

  it('reads the list again when the token is gone already', async () => {
    const { tk, calls } = await loaded({
      'DELETE auth/tokens/a1': [{ status: 404, body: { error: 'not_found' } }],
      'GET auth/tokens': [{ body: { tokens: [GRAFANA] } }, { body: { tokens: [] } }],
    });
    tk.askRemove('a1');
    expect(await tk.remove()).toBe(true);
    expect(tk.rm).toBeNull();
    await vi.waitFor(() => expect(tk.list).toEqual([]));
    expect(calls.filter((c) => c.path === 'auth/tokens' && c.method === 'GET')).toHaveLength(2);
    // Only the tokens are read again, apart from the page's other reads.
    expect(calls.filter((c) => c.path === 'auth/me')).toHaveLength(1);
  });

  it('keeps the confirmation open on another error', async () => {
    const { tk } = await loaded({ 'DELETE auth/tokens/a1': [{ status: 500, body: {} }] });
    tk.askRemove('a1');
    expect(await tk.remove()).toBe(false);
    expect(ui.toast).toMatchObject({ error: true });
    expect([tk.rm, tk.rmBusy, tk.list.length]).toEqual(['a1', false, 1]);
  });

  it('keeps the form open beside a confirmation, and opening the form closes the confirmation', async () => {
    const { tk } = await loaded();
    tk.openAdd();
    tk.setName('Home Assistant');
    tk.askRemove('a1');
    expect([tk.open, tk.name, tk.rm]).toEqual([true, 'Home Assistant', 'a1']);
    tk.openAdd();
    expect([tk.open, tk.name, tk.rm]).toEqual([true, '', null]);
  });

  // A revokes a1 and is sent first, B revokes a3; the server may handle them in either order, so either answer may
  // still list the other token.
  it('reads the list again after changes that overlapped', async () => {
    const answers: (() => void)[] = [];
    const later = (tokens: AccessToken[]) => () =>
      new Promise<{ body: TokenList }>((resolve) => answers.push(() => resolve({ body: { tokens } })));
    const other = token('a3', { name: 'Script' });
    const { tk, calls } = await loaded(
      {
        'DELETE auth/tokens/a1': [later([])],
        'DELETE auth/tokens/a3': [later([GRAFANA])],
        'GET auth/tokens': [{ body: { tokens: [GRAFANA, other] } }, ...thrice({ tokens: [] })],
      },
      MFA,
      [GRAFANA, other],
    );
    tk.askRemove('a1');
    const a = tk.remove();
    // The confirmation is closed, its request still runs; then the other token is revoked.
    tk.cancelRemove();
    tk.askRemove('a3');
    const b = tk.remove();
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    const gets = () => calls.filter((c) => c.path === 'auth/tokens' && c.method === 'GET').length;
    answers[1]?.();
    await vi.waitFor(() => expect(gets()).toBe(2));
    await vi.waitFor(() => expect(tk.list).toEqual([]));
    answers[0]?.();
    // Only the confirmation still open was closed by its answer.
    expect(await Promise.all([a, b])).toEqual([false, true]);
    await vi.waitFor(() => expect(gets()).toBe(3));
    expect(tk.list).toEqual([]);
  });

  it('keeps a list set after the page’s load started', async () => {
    let answer: (reply: { body: { tokens: AccessToken[] } }) => void = () => {};
    const { p, tk } = await loaded({
      'GET auth/tokens': [
        { body: { tokens: [GRAFANA] } },
        () => new Promise<{ body: { tokens: AccessToken[] } }>((resolve) => (answer = resolve)),
        // The page loads again after the change.
        { body: { tokens: [] } },
      ],
      'DELETE auth/tokens/a1': [{ body: { tokens: [] } }],
    });
    const reload = p.load();
    tk.askRemove('a1');
    await tk.remove();
    expect(tk.list).toEqual([]);
    // The load read before the revocation: its list is older.
    answer({ body: { tokens: [GRAFANA] } });
    await reload;
    expect(tk.list).toEqual([]);
  });
});
