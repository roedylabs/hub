// The passkeys of Settings › Security: list, add and remove against the API, with a stand-in for the browser's WebAuthn.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { CREDENTIAL, stubWebAuthn, unstubWebAuthn } from '#lib/test/webauthn.ts';
import { ADD_ID, CREATE_ID, passkeyWhere, type Passkey, type PasskeyList } from '#lib/passkeys.svelte.ts';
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
    'GET auth/tokens': thrice({ tokens: [] }),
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
    const { pk, calls, focus } = await loaded({
      'POST auth/passkeys/options': [{ body: OPTIONS }],
      'POST auth/passkeys': [{ body: { passkeys: [PIXEL, added], id: 'k3' } }],
    });
    fill(pk);
    await pk.add();
    expect(focus.mock.calls).toEqual([[ADD_ID, true]]);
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
    expect(focus.mock.calls).toEqual([[CREATE_ID]]);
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

  it('counts the kept options’ time from the request, not from its answer', async () => {
    stubWebAuthn({ error: 'NotAllowedError' });
    let answer: (() => void) | undefined;
    const { pk, calls } = await loaded({
      'POST auth/passkeys/options': [
        () => new Promise((resolve) => (answer = () => resolve({ body: OPTIONS }))),
        { body: OPTIONS },
      ],
    });
    fill(pk);
    const first = pk.add();
    await vi.waitFor(() => expect(answer).toBeDefined());
    // A slow answer: two minutes of the challenge's five are gone.
    vi.setSystemTime(NOW + 2 * 60_000);
    answer?.();
    await first;
    vi.setSystemTime(NOW + 4 * 60_000 + 1);
    await pk.add();
    expect(sent(calls).map((c) => c.call)).toEqual(Array(2).fill('POST auth/passkeys/options'));
  });

  it('keeps no options from an answer to a form closed or inputs changed in the meantime', async () => {
    stubWebAuthn({ error: 'NotAllowedError' });
    const answers: (() => void)[] = [];
    const { pk, calls } = await loaded({
      'POST auth/passkeys/options': [
        () => new Promise((resolve) => answers.push(() => resolve({ body: OPTIONS }))),
        { body: OPTIONS },
        () => new Promise((resolve) => answers.push(() => resolve({ body: OPTIONS }))),
        { body: OPTIONS },
      ],
    });
    // Closed and opened again: the next try checks the new password.
    fill(pk);
    const closed = pk.add();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    pk.cancelAdd();
    fill(pk);
    pk.setPw('Other-123');
    answers[0]?.();
    await closed;
    await pk.add();
    // The password changed while the request ran: the options are not kept for it.
    pk.setPw('Third-123');
    const changed = pk.add();
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    pk.setPw('Fourth-123');
    answers[1]?.();
    await changed;
    await pk.add();
    expect(sent(calls).map((c) => (c.body as { password: string }).password)).toEqual([
      'Secret-123',
      'Other-123',
      'Third-123',
      'Fourth-123',
    ]);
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
    expect(await pk.remove()).toBe(false);
    expect(pk.rmErr).toEqual({ pw: 'Enter your password.', code: 'Enter the 6-digit code.' });
    pk.setRmPw('Secret-123');
    pk.setRmCode('123 456');
    // Closed by its answer: the page gives the focus of its buttons to "Add passkey".
    expect(await pk.remove()).toBe(true);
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
    expect(await pk.remove()).toBe(false);
    expect([pk.rmPw, pk.rmErr]).toEqual(['', { pw: 'The password is incorrect.' }]);
    pk.setRmPw('Secret-123');
    expect(await pk.remove()).toBe(true);
    expect(pk.rm).toBeNull();
    await vi.waitFor(() => expect(pk.list).toEqual([]));
    expect(sent(calls)[1]).toEqual({ call: 'DELETE auth/passkeys/k1', body: { password: 'Secret-123' } });
  });

  // A removes k1 and is sent first, B removes k2; the server may handle them in either order, so either answer may
  // still list the other passkey.
  it.each([
    ['B answers first', [1, 0]],
    ['A answers first', [0, 1]],
  ])('loads the list again after removals that overlapped (%s)', async (_, order) => {
    const answers: (() => void)[] = [];
    const later = (passkeys: Passkey[]) => () =>
      new Promise<{ body: PasskeyList }>((resolve) => answers.push(() => resolve({ body: { passkeys } })));
    const { pk, calls } = await loaded(
      {
        // B handled first: its list still has k1; A's list is empty.
        'DELETE auth/passkeys/k1': [later([])],
        'DELETE auth/passkeys/k2': [later([PIXEL])],
        'GET auth/passkeys': [{ body: { passkeys: [PIXEL, LAPTOP] } }, ...thrice({ passkeys: [] })],
      },
      NO_MFA,
      [PIXEL, LAPTOP],
    );
    pk.askRemove('k1');
    pk.setRmPw('Secret-123');
    const a = pk.remove();
    // The form is closed, its request still runs; then the other passkey is removed.
    pk.cancelRemove();
    pk.askRemove('k2');
    pk.setRmPw('Secret-123');
    const b = pk.remove();
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    const gets = () => calls.filter((c) => c.path === 'auth/passkeys' && c.method === 'GET').length;
    // Neither answer sets the list: each loads the page again, also the one arriving after that load.
    answers[order[0] ?? 0]?.();
    await vi.waitFor(() => expect(gets()).toBe(2));
    await vi.waitFor(() => expect(pk.list).toEqual([]));
    answers[order[1] ?? 1]?.();
    // Only the form still open is closed by its answer.
    expect(await Promise.all([a, b])).toEqual([false, true]);
    await vi.waitFor(() => expect(gets()).toBe(3));
    await vi.waitFor(() => expect(pk.list).toEqual([]));
    // Only the passkeys are read again, apart from the page's other reads.
    expect(calls.filter((c) => c.path === 'auth/me')).toHaveLength(1);
  });

  it('keeps a list set after its own read started', async () => {
    const answers: (() => void)[] = [];
    const later = (passkeys: Passkey[]) => () =>
      new Promise<{ body: PasskeyList }>((resolve) => answers.push(() => resolve({ body: { passkeys } })));
    const { pk } = await loaded(
      {
        'DELETE auth/passkeys/k1': [later([LAPTOP])],
        'DELETE auth/passkeys/k2': [later([PIXEL])],
        'DELETE auth/passkeys/k3': [{ body: { passkeys: [] } }],
        // The read after the overlapping removals answers late, with what was there before the third removal.
        'GET auth/passkeys': [
          { body: { passkeys: [PIXEL, LAPTOP, key('k3')] } },
          later([key('k3')]),
          later([key('k3')]),
        ],
      },
      NO_MFA,
      [PIXEL, LAPTOP, key('k3')],
    );
    for (const id of ['k1', 'k2']) {
      pk.cancelRemove();
      pk.askRemove(id);
      pk.setRmPw('Secret-123');
      void pk.remove();
    }
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[0]?.();
    answers[1]?.();
    await vi.waitFor(() => expect(answers).toHaveLength(4));
    // Both reads still run; a removal that overlapped none sets the list meanwhile.
    pk.askRemove('k3');
    pk.setRmPw('Secret-123');
    await pk.remove();
    expect(pk.list).toEqual([]);
    answers[2]?.();
    answers[3]?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pk.list).toEqual([]);
  });

  it('keeps the list read after a removal over a page load that read before it', async () => {
    let answer: (() => void) | undefined;
    const { p, pk } = await loaded(
      {
        'DELETE auth/passkeys/k1': [{ status: 404, body: { error: 'not_found' } }],
        // The page loads again: the passkeys answer at once, the account late.
        'GET auth/me': [
          { body: { password_changed_at: null } },
          () => new Promise((resolve) => (answer = () => resolve({ body: { password_changed_at: null } }))),
        ],
        'GET auth/passkeys': [
          { body: { passkeys: [PIXEL] } },
          { body: { passkeys: [PIXEL] } },
          { body: { passkeys: [] } },
        ],
      },
      NO_MFA,
    );
    const pending = p.load();
    await vi.waitFor(() => expect(answer).toBeDefined());
    pk.askRemove('k1');
    pk.setRmPw('Secret-123');
    await pk.remove();
    await vi.waitFor(() => expect(pk.list).toEqual([]));
    answer?.();
    await pending;
    expect(pk.list).toEqual([]);
  });

  it('keeps the list of a page load over an own read that started before it', async () => {
    let answer: (() => void) | undefined;
    const { p, pk } = await loaded(
      {
        'DELETE auth/passkeys/k1': [{ status: 404, body: { error: 'not_found' } }],
        // The own read after the 404 answers late, with a list older than the page load's.
        'GET auth/passkeys': [
          { body: { passkeys: [PIXEL, LAPTOP] } },
          () => new Promise((resolve) => (answer = () => resolve({ body: { passkeys: [PIXEL, LAPTOP] } }))),
          { body: { passkeys: [LAPTOP] } },
        ],
      },
      NO_MFA,
      [PIXEL, LAPTOP],
    );
    pk.askRemove('k1');
    pk.setRmPw('Secret-123');
    await pk.remove();
    await vi.waitFor(() => expect(answer).toBeDefined());
    await p.load();
    expect(pk.list).toEqual([LAPTOP]);
    answer?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pk.list).toEqual([LAPTOP]);
  });

  it('says so when reading the list again fails', async () => {
    const { pk } = await loaded(
      {
        'DELETE auth/passkeys/k1': [{ status: 404, body: { error: 'not_found' } }],
        'GET auth/passkeys': [{ body: { passkeys: [PIXEL] } }, { status: 500, body: { error: 'internal' } }],
      },
      NO_MFA,
    );
    pk.askRemove('k1');
    pk.setRmPw('Secret-123');
    await pk.remove();
    await vi.waitFor(() => expect(ui.toast?.error).toBe(true));
    expect(pk.list).toEqual([PIXEL]);
  });

  it('sets the list from the answer of a change that overlapped none', async () => {
    const { pk, calls } = await loaded({ 'DELETE auth/passkeys/k1': [{ body: { passkeys: [] } }] }, NO_MFA);
    pk.askRemove('k1');
    pk.setRmPw('Secret-123');
    await pk.remove();
    expect(pk.list).toEqual([]);
    expect(calls.filter((c) => c.path === 'auth/passkeys' && c.method === 'GET')).toHaveLength(1);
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
