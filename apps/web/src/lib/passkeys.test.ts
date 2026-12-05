// The passkeys of Settings › Security: list, add and remove against the API, with a stand-in for the browser's WebAuthn.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { CREDENTIAL, stubWebAuthn, unstubWebAuthn } from '#lib/test/webauthn.ts';
import { CREATE_ID, passkeyWhere, type Passkey } from '#lib/passkeys.svelte.ts';
import { SecurityPage, type MfaOverview } from '#lib/security.svelte.ts';

const NOW = Date.parse('2026-10-26T12:00:00Z');

const MFA: MfaOverview = {
  devices: [{ id: 't1', name: 'iPhone', created_at: '2026-10-01T09:00:00Z', last_used_at: '2026-10-25T09:00:00Z' }],
  recovery: { total: 10, unused: 9, created_at: '2026-10-01T09:00:00Z' },
};
const NO_MFA: MfaOverview = { devices: [], recovery: null };
const key = (id: string, extra: Partial<Passkey> = {}): Passkey => ({
  id,
  name: 'Pixel 10 Pro',
  provider: 'Google Password Manager',
  synced: true,
  created_at: '2026-10-20T09:00:00Z',
  last_used_at: null,
  ...extra,
});
const PIXEL = key('k1');
const LAPTOP = key('k2', { name: 'Laptop', provider: null, synced: false });
const OPTIONS = {
  publicKey: {
    rp: { id: 'hub.example.com', name: 'Roedy' },
    user: { id: 'dTE', name: 'ada@example.com', displayName: 'Ada' },
    challenge: 'AAEC',
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    timeout: 300_000,
  },
};

type Routes = Parameters<typeof mockApi>[0];
const thrice = <T>(body: T) => [{ body }, { body }, { body }];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  signIn('user');
});

afterEach(() => {
  vi.useRealTimers();
  unstubWebAuthn();
  resetSignedIn();
});

async function loaded(extra: Routes = {}, mfa = MFA, passkeys: Passkey[] = [PIXEL], supported = true) {
  const api = mockApi({
    'GET auth/totp/devices': thrice(mfa),
    'GET auth/sessions': thrice({ sessions: [] }),
    'GET auth/me': thrice({ password_changed_at: null }),
    'GET auth/log': thrice({ days: 90, more: false, entries: [] }),
    'GET auth/passkeys': thrice({ passkeys }),
    ...extra,
  });
  const focus = vi.fn();
  const p = new SecurityPage({ focus }, supported);
  await p.load();
  return { p, pk: p.passkeys, focus, ...api };
}

const sent = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.filter((c) => c.method !== 'GET').map((c) => ({ call: `${c.method} ${c.path}`, body: c.body }));

/** Opens "Add passkey" and fills it in. */
function fill(pk: SecurityPage['passkeys'], code = '123456') {
  pk.openAdd();
  pk.setName('  Laptop ');
  pk.setPw('Secret-123');
  if (code) pk.setCode(code);
}

describe('List', () => {
  it('loads the passkeys with the page', async () => {
    const { pk, calls } = await loaded({ 'GET auth/passkeys': [{ body: { passkeys: [PIXEL, LAPTOP] } }] });
    expect(calls.some((c) => c.path === 'auth/passkeys')).toBe(true);
    expect(pk.list.map((k) => k.id)).toEqual(['k1', 'k2']);
  });

  it('says where a passkey lives', () => {
    expect(passkeyWhere(PIXEL)).toBe('Google Password Manager');
    expect(passkeyWhere(key('x', { provider: null, synced: true }))).toBe('Synced');
    expect(passkeyWhere(LAPTOP)).toBe('Only on one device');
  });
});

describe('Adding', () => {
  it('checks name, password and code before anything is sent', async () => {
    stubWebAuthn();
    const { pk, calls } = await loaded();
    pk.openAdd();
    await pk.add();
    expect(pk.err).toEqual({ name: 'Enter a name.', pw: 'Enter your password.', code: 'Enter the 6-digit code.' });
    pk.setName('Bad​name');
    await pk.add();
    expect(pk.err.name).toBe('The name contains invalid characters.');
    expect(sent(calls)).toEqual([]);
  });

  it('confirms with password and code, asks the browser and stores the answer', async () => {
    const { create } = stubWebAuthn();
    const added = key('k3', { name: 'Laptop', provider: null });
    const { pk, calls } = await loaded({
      'POST auth/passkeys/options': [{ body: OPTIONS }],
      'POST auth/passkeys': [{ body: { passkeys: [PIXEL, added], id: 'k3' } }],
    });
    fill(pk);
    await pk.add();
    expect(sent(calls)).toEqual([
      { call: 'POST auth/passkeys/options', body: { password: 'Secret-123', code: '123456', code_app: 't1' } },
      { call: 'POST auth/passkeys', body: { credential: CREDENTIAL, name: 'Laptop' } },
    ]);
    expect(create).toHaveBeenCalledOnce();
    expect(pk.list.map((k) => k.id)).toEqual(['k1', 'k3']);
    expect(pk.fresh.has('k3')).toBe(true);
    expect([pk.open, pk.busy, pk.name, pk.pw, pk.code]).toEqual([false, false, '', '', '']);
    expect(ui.toast?.text).toBe('Passkey “Laptop” added');
    // The activity shows the change.
    await vi.waitFor(() => expect(calls.filter((c) => c.path === 'auth/log')).toHaveLength(2));
  });

  it('asks for no code without an authenticator app', async () => {
    stubWebAuthn();
    const { pk, calls } = await loaded(
      {
        'POST auth/passkeys/options': [{ body: OPTIONS }],
        'POST auth/passkeys': [{ body: { passkeys: [key('k3')], id: 'k3' } }],
      },
      NO_MFA,
      [],
    );
    fill(pk, '');
    await pk.add();
    expect(sent(calls)[0]).toEqual({ call: 'POST auth/passkeys/options', body: { password: 'Secret-123' } });
    expect(ui.toast?.text).toBe('Passkey “Pixel 10 Pro” added');
  });

  it('says nothing when the browser’s dialog is closed, and tries again with the same options', async () => {
    const { create } = stubWebAuthn({ error: 'NotAllowedError' }, CREDENTIAL);
    const { pk, calls, focus } = await loaded({
      'POST auth/passkeys/options': [{ body: OPTIONS }],
      'POST auth/passkeys': [{ body: { passkeys: [PIXEL, key('k3')], id: 'k3' } }],
    });
    fill(pk);
    await pk.add();
    expect([pk.open, pk.busy, pk.msg, pk.err]).toEqual([true, false, null, {}]);
    expect(focus).toHaveBeenCalledWith(CREATE_ID);
    // The code was used up by the check: the options are kept.
    await pk.add();
    expect(create).toHaveBeenCalledTimes(2);
    expect(sent(calls).map((c) => c.call)).toEqual(['POST auth/passkeys/options', 'POST auth/passkeys']);
    expect(pk.open).toBe(false);
  });

  it('asks the server again once the kept options are about to expire or the inputs change', async () => {
    stubWebAuthn({ error: 'NotAllowedError' });
    const { pk, calls } = await loaded({
      'POST auth/passkeys/options': [{ body: OPTIONS }, { body: OPTIONS }, { body: OPTIONS }],
    });
    fill(pk);
    await pk.add();
    vi.setSystemTime(NOW + 4 * 60_000 + 1);
    await pk.add();
    pk.setCode('654321');
    await pk.add();
    expect(sent(calls).map((c) => c.call)).toEqual(Array(3).fill('POST auth/passkeys/options'));
  });

  it('says so when the authenticator holds one of the account’s passkeys already', async () => {
    stubWebAuthn({ error: 'InvalidStateError' });
    const { pk } = await loaded({ 'POST auth/passkeys/options': [{ body: OPTIONS }] });
    fill(pk);
    await pk.add();
    expect(pk.msg).toBe('This passkey has already been added.');
    pk.setName('Other');
    expect(pk.msg).toBeNull();
  });

  it('shows the server’s refusals under the fields', async () => {
    stubWebAuthn();
    const { pk } = await loaded({
      'POST auth/passkeys/options': [{ body: OPTIONS }, { body: OPTIONS }, { body: OPTIONS }, { body: OPTIONS }],
      'POST auth/passkeys': [
        { status: 409, body: { error: 'passkey_exists' } },
        { status: 422, body: { error: 'passkey_invalid' } },
        { status: 422, body: { error: 'invalid', fields: { name: { code: 'too_long' } } } },
        { status: 500, body: {} },
      ],
    });
    fill(pk);
    await pk.add();
    expect(pk.msg).toBe('This passkey has already been added.');
    await pk.add();
    expect(pk.msg).toBe('The passkey couldn’t be added. Try again.');
    await pk.add();
    expect(pk.err.name).toBe('The name is too long.');
    await pk.add();
    expect(ui.toast).toMatchObject({ error: true });
    expect([pk.open, pk.busy]).toEqual([true, false]);
  });

  it('clears a wrong password or code and names the app the code was checked against', async () => {
    stubWebAuthn();
    const { pk } = await loaded({
      'POST auth/passkeys/options': [
        { status: 422, body: { error: 'invalid_password' } },
        { status: 422, body: { error: 'invalid_code' } },
      ],
    });
    fill(pk);
    await pk.add();
    expect([pk.pw, pk.code, pk.err]).toEqual(['', '123456', { pw: 'The password is incorrect.' }]);
    pk.setPw('Secret-123');
    await pk.add();
    expect([pk.pw, pk.code, pk.err]).toEqual([
      'Secret-123',
      '',
      { code: 'That code isn’t right. Enter the current code from “iPhone”.' },
    ]);
  });

  it('loads again when an app was set up elsewhere and asks for its code', async () => {
    stubWebAuthn();
    const { pk, p, calls } = await loaded(
      {
        'POST auth/passkeys/options': [
          { status: 422, body: { error: 'invalid', fields: { code: { code: 'required' } } } },
        ],
        'GET auth/totp/devices': [{ body: NO_MFA }, { body: MFA }],
      },
      NO_MFA,
    );
    fill(pk, '');
    await pk.add();
    expect(pk.err).toEqual({ code: 'Enter the 6-digit code.' });
    await vi.waitFor(() => expect(p.mfa).toBe(true));
    expect(calls.filter((c) => c.path === 'auth/totp/devices')).toHaveLength(2);
  });

  it('ends the browser’s dialog when the form closes; late answers change nothing', async () => {
    let signal: AbortSignal | undefined;
    const { create } = stubWebAuthn(() => new Promise(() => {}));
    create.mockImplementation((options: CredentialCreationOptions) => {
      signal = options.signal ?? undefined;
      return new Promise(() => {});
    });
    const { pk } = await loaded({ 'POST auth/passkeys/options': [{ body: OPTIONS }] });
    fill(pk);
    const pending = pk.add();
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(pk.busy).toBe(true);
    pk.cancelAdd();
    expect(signal?.aborted).toBe(true);
    expect([pk.open, pk.busy]).toEqual([false, false]);
    void pending;
  });

  it('greys out "Add passkey" without WebAuthn in the browser', async () => {
    const { pk } = await loaded({}, MFA, [PIXEL], false);
    expect(pk.supported).toBe(false);
    pk.openAdd();
    expect(pk.open).toBe(false);
  });
});

describe('Removing', () => {
  it('confirms with password and code', async () => {
    const { pk, calls } = await loaded({ 'DELETE auth/passkeys/k1': [{ body: { passkeys: [LAPTOP] } }] }, MFA, [
      PIXEL,
      LAPTOP,
    ]);
    pk.askRemove('k1');
    await pk.remove();
    expect(pk.rmErr).toEqual({ pw: 'Enter your password.', code: 'Enter the 6-digit code.' });
    pk.setRmPw('Secret-123');
    pk.setRmCode('123 456');
    await pk.remove();
    expect(sent(calls)).toEqual([
      { call: 'DELETE auth/passkeys/k1', body: { password: 'Secret-123', code: '123456', code_app: 't1' } },
    ]);
    expect(pk.list.map((k) => k.id)).toEqual(['k2']);
    expect([pk.rm, pk.rmPw, pk.rmCode]).toEqual([null, '', '']);
    expect(ui.toast?.text).toBe('Passkey “Pixel 10 Pro” removed');
  });

  it('shows a wrong password at its field and loads again when the passkey is gone', async () => {
    const { pk, calls } = await loaded(
      {
        'DELETE auth/passkeys/k1': [
          { status: 422, body: { error: 'invalid_password' } },
          { status: 404, body: { error: 'not_found' } },
        ],
        'GET auth/passkeys': [{ body: { passkeys: [PIXEL] } }, { body: { passkeys: [] } }],
      },
      NO_MFA,
    );
    pk.askRemove('k1');
    pk.setRmPw('Wrong-123');
    await pk.remove();
    expect([pk.rmPw, pk.rmErr]).toEqual(['', { pw: 'The password is incorrect.' }]);
    pk.setRmPw('Secret-123');
    await pk.remove();
    expect(pk.rm).toBeNull();
    await vi.waitFor(() => expect(pk.list).toEqual([]));
    expect(sent(calls)[1]).toEqual({ call: 'DELETE auth/passkeys/k1', body: { password: 'Secret-123' } });
  });

  it('closes the other form', async () => {
    stubWebAuthn();
    const { pk } = await loaded();
    pk.openAdd();
    pk.askRemove('k1');
    expect([pk.open, pk.rm]).toEqual([false, 'k1']);
    pk.openAdd();
    expect([pk.open, pk.rm]).toEqual([true, null]);
  });
});
