import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import { mockApi, type Call } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { ProfilePage, daysSince, type ProfileAnswer, type ProfileApp, type ProfileMe } from '#lib/profile.svelte.ts';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));

const ME: ProfileMe = {
  id: '01JUSER',
  email: 'alex@example.com',
  display_name: 'Alex Example',
  role: 'user',
  mfa_enabled: false,
  password_changed_at: '2026-07-24T10:00:00Z',
  email_change: null,
  sole_admin: false,
  avatar: { photo: null, color: null },
  created_at: '2026-01-10T10:00:00Z',
};
const MFA_ME: ProfileMe = { ...ME, mfa_enabled: true };
const USER = { id: ME.id, email: ME.email, display_name: ME.display_name, role: 'user' };
const OPEN = { email: 'new@example.com', expires_at: '2026-10-27T12:00:00Z' };
const PENDING: ProfileMe = { ...ME, email_change: OPEN };
/** The new address kept without a link, as there was no system mail. */
const KEPT = { email: 'new@example.com', expires_at: null };
const APPS: ProfileApp[] = [
  { id: 't1', name: 'iPhone', created_at: '2026-09-01T10:00:00Z', last_used_at: '2026-10-20T10:00:00Z' },
  { id: 't2', name: 'Laptop', created_at: '2026-09-02T10:00:00Z', last_used_at: null },
];

type Routes = Parameters<typeof mockApi>[0];
type Reply = { status?: number; body?: unknown };
/** An account as `GET auth/me` answers it; with a system mail unless it says otherwise. */
type Account = ProfileMe & Partial<ProfileAnswer>;

beforeEach(() => {
  signIn('user');
  nav.goto.mockClear();
});

afterEach(() => {
  resetSignedIn();
  network.forget();
});

/** A loaded page: `GET auth/me` answers `me` first, then the reads in `routes`. */
async function loaded(routes: Routes = {}, me: Account = ME, apps: ProfileApp[] = []) {
  const { 'GET auth/me': reads = [], ...rest } = routes;
  const api = mockApi({
    'GET auth/totp/devices': [{ body: { devices: apps, recovery: apps.length ? { unused: 7 } : null } }],
    'GET auth/sessions': [{ body: { sessions: [{}, {}] } }],
    ...rest,
    'GET auth/me': [{ body: { system_mail_configured: true, ...me } }, ...reads],
  });
  const p = new ProfilePage();
  await p.load();
  return { p, ...api };
}

/** A reply that waits until `release` is called. */
function held() {
  let release: (reply: Reply) => void = () => {};
  const reply = () => new Promise<Reply>((resolve) => (release = resolve));
  return { reply, release: (r: Reply) => release(r) };
}

/** The answer to a change of an account that is not the session's any more. */
const MISMATCH: Reply = { status: 409, body: { error: 'account_mismatch' } };

/** What was sent as `method`, and in whose name. */
const changes = (calls: Call[], method: string) =>
  calls.filter((c) => c.method === method).map((c) => [c.account, c.body]);

/** An answer that gets lost: the request may have arrived all the same. */
const lost = () => Promise.reject(new TypeError('Failed to fetch'));

/** The page's requests, without the side reads of the first load and the session reload of the header. */
const sent = (calls: Call[]) =>
  calls
    .filter((c) => !['session', 'auth/totp/devices', 'auth/sessions'].includes(c.path))
    .map((c) => `${c.method} ${c.path}`);

describe('loading', () => {
  it('loads the account, the apps, the recovery codes and the devices', async () => {
    const { p, calls } = await loaded({}, MFA_ME, APPS);
    expect(calls.map((c) => c.path)).toEqual(['auth/me', 'auth/totp/devices', 'auth/sessions']);
    expect([p.status, p.me, p.apps, p.codesLeft, p.devices, p.mfa]).toEqual(['ready', MFA_ME, APPS, 7, 2, true]);
  });

  it('shows the account even if the apps or the devices cannot be read', async () => {
    mockApi({ 'GET auth/me': [{ body: ME }], 'GET auth/totp/devices': [{ status: 500, body: {} }] });
    const p = new ProfilePage();
    await p.load();
    expect([p.status, p.apps, p.codesLeft, p.devices]).toEqual(['ready', null, null, null]);
  });

  it('shows the failure and loads again with "Try again"', async () => {
    mockApi({
      'GET auth/me': [{ status: 429, body: { error: 'rate_limited', retry_after: 120 } }, { body: ME }],
    });
    const p = new ProfilePage();
    await p.load();
    expect([p.status, p.loadError]).toEqual(['failed', 'Too many requests. Try again in 2 minutes.']);
    const retry = p.retry();
    // The card stays until the answer. A second click while it runs sends nothing.
    expect([p.retrying, p.status]).toEqual([true, 'failed']);
    void p.retry();
    await retry;
    expect(p.status).toBe('ready');
    expect([p.retrying, vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/v1/auth/me')]).toEqual([
      false,
      [expect.anything(), expect.anything()],
    ]);
  });

  it('keeps what it shows when a reload fails, and reloads the session after 401', async () => {
    const { p, calls } = await loaded({
      'GET auth/me': [{ status: 401, body: { error: 'unauthorized' } }],
      'GET session': [{ status: 401, body: { error: 'unauthorized' } }],
    });
    await p.load();
    expect([p.status, p.me]).toEqual(['ready', ME]);
    await vi.waitFor(() => expect(session.user).toBeNull());
    expect(calls.map((c) => c.path)).toContain('session');
  });

  it('applies only the latest of two overlapping loads', async () => {
    const first = held();
    mockApi({ 'GET auth/me': [first.reply, { body: { ...ME, display_name: 'Newer Name' } }] });
    const p = new ProfilePage();
    const a = p.load();
    await p.load();
    first.release({ body: { ...ME, display_name: 'Older Name' } });
    await a;
    expect(p.me?.display_name).toBe('Newer Name');
  });

  it('a load that started before a saved change does not overwrite it, but brings the devices', async () => {
    const late = held();
    const { p } = await loaded({
      'GET auth/me': [late.reply],
      'GET auth/sessions': [{ status: 500, body: {} }, { body: { sessions: [{}, {}, {}] } }],
      'PATCH auth/me': [{ body: { status: 'ok', user: { ...USER, display_name: 'Alex Rivera' } } }],
    });
    const reloading = p.load();
    p.editName();
    p.setName('Alex Rivera');
    await p.saveName();
    late.release({ body: ME });
    await reloading;
    expect([p.me?.display_name, p.devices]).toEqual(['Alex Rivera', 3]);
  });

  it('writes nothing after the page was left', async () => {
    const late = held();
    mockApi({ 'GET auth/me': [late.reply] });
    const p = new ProfilePage();
    const loading = p.load();
    p.dispose();
    late.release({ body: ME });
    await loading;
    expect([p.me, p.status]).toEqual([null, 'loading']);
  });

  it('shows "Try again" when a read stalls past its deadline', async () => {
    // Every read hangs until its deadline ends it.
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    vi.stubGlobal(
      'fetch',
      (_: string, init: RequestInit = {}) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation timed out.', 'TimeoutError')),
          ),
        ),
    );
    const p = new ProfilePage();
    const loading = p.load();
    expect(p.status).toBe('loading');
    deadline.abort();
    await loading;
    expect([p.status, p.me]).toEqual(['failed', null]);
    vi.restoreAllMocks();
  });

  it('shows "Try again" when an answer stalls after its headers', async () => {
    // The headers arrive, the body never ends – until the deadline ends the read.
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    vi.stubGlobal('fetch', (_: string, init: RequestInit = {}) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(body) {
              init.signal?.addEventListener('abort', () =>
                body.error(new DOMException('The operation timed out.', 'TimeoutError')),
              );
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const p = new ProfilePage();
    const loading = p.load();
    await Promise.resolve();
    expect(p.status).toBe('loading');
    deadline.abort();
    await loading;
    expect([p.status, p.me]).toEqual(['failed', null]);
    vi.restoreAllMocks();
  });

  it('shows the side reads as unknown when they fail on "Try again"', async () => {
    mockApi({
      'GET auth/me': [{ status: 500, body: {} }, { body: MFA_ME }],
      'GET auth/totp/devices': [{ body: { devices: APPS, recovery: { unused: 7 } } }, { status: 500, body: {} }],
      'GET auth/sessions': [{ body: { sessions: [{}, {}] } }, { status: 500, body: {} }],
    });
    const p = new ProfilePage();
    await p.load();
    expect(p.status).toBe('failed');
    await p.load();
    expect([p.status, p.apps, p.codesLeft, p.devices]).toEqual(['ready', null, null, null]);
  });

  describe('once the connection is back', () => {
    /** What the page asks for from now on, load by load. */
    const LOAD = ['auth/me', 'auth/totp/devices', 'auth/sessions'];

    it('loads the page that failed, its card there until the answer', async () => {
      const { calls } = mockApi({
        'GET auth/me': [{ status: 500, body: {} }, { body: ME }],
        'GET auth/totp/devices': [{ body: { devices: [], recovery: null } }, { body: { devices: [], recovery: null } }],
        'GET auth/sessions': [{ body: { sessions: [{}] } }, { body: { sessions: [{}] } }],
      });
      const p = new ProfilePage();
      await p.load();
      p.reload();
      expect([p.retrying, p.status]).toEqual([true, 'failed']);
      await vi.waitFor(() => expect(p.retrying).toBe(false));
      expect([p.status, calls.map((c) => c.path)]).toEqual(['ready', [...LOAD, ...LOAD]]);
    });

    it('loads a value that is not available, and nothing when all are there', async () => {
      const failed = { status: 500, body: {} };
      const apps = { body: { devices: APPS, recovery: { unused: 7 } } };
      const sessions = { body: { sessions: [{}, {}] } };
      for (const [routes, me, loads] of [
        [{}, MFA_ME, 1],
        [{ 'GET auth/totp/devices': [failed, apps], 'GET auth/sessions': [sessions, sessions] }, MFA_ME, 2],
        [{ 'GET auth/totp/devices': [apps, apps], 'GET auth/sessions': [failed, sessions] }, MFA_ME, 2],
        // Without multi-factor the page shows neither apps nor codes.
        [{ 'GET auth/totp/devices': [failed] }, ME, 1],
      ] as const) {
        const { p, calls } = await loaded({ ...routes, 'GET auth/me': [{ body: me }] } as Routes, me, APPS);
        p.reload();
        await vi.waitFor(() => expect(p.occupied).toBe(false));
        expect(calls).toHaveLength(loads * LOAD.length);
        expect([p.status, p.devices]).toEqual(['ready', 2]);
        if (me === MFA_ME) expect([p.apps, p.codesLeft]).toEqual([APPS, 7]);
      }
    });

    it('leaves a load on its way alone, and loads once more only if something in it failed', async () => {
      for (const [status, loads] of [
        [200, 1],
        [500, 2],
      ] as const) {
        const first = held();
        const side = { body: { devices: [], recovery: null } };
        const { calls } = mockApi({
          'GET auth/me': [first.reply, { body: ME }],
          'GET auth/totp/devices': [side, side],
          'GET auth/sessions': [{ body: { sessions: [{}] } }, { body: { sessions: [{}] } }],
        });
        const p = new ProfilePage();
        const loading = p.load();
        p.reload();
        p.reload();
        expect(calls).toHaveLength(LOAD.length);
        first.release(status === 200 ? { body: ME } : { status, body: {} });
        await loading;
        // Not failed in between: the page would show the card for a moment.
        expect([p.status, p.me?.id, calls.length]).toEqual(['ready', ME.id, loads * LOAD.length]);
      }
    });

    it('asks for nothing after the page was left', async () => {
      const { p, calls } = await loaded({ 'GET auth/sessions': [{ status: 500, body: {} }] });
      p.dispose();
      p.reload();
      expect(calls).toHaveLength(LOAD.length);
    });
  });

  it('follows another account signed in by another tab and closes what was open', async () => {
    const other = { ...ME, id: '01JOTHER', display_name: 'Jordan Example', email: 'jordan@example.com' };
    const { p } = await loaded({ 'GET auth/me': [{ body: other }] });
    p.follow(ME.id);
    expect(p.me).toEqual(ME);
    p.askDelete();
    p.editName();
    p.openEmail();
    p.follow(other.id);
    expect([p.me, p.deleteOpen, p.nameDraft, p.em]).toEqual([null, false, null, null]);
    // Nothing of the previous account's security either.
    expect([p.apps, p.codesLeft, p.devices, p.codeApp]).toEqual([null, null, null, null]);
    await vi.waitFor(() => expect(p.me?.id).toBe(other.id));
  });

  it('expects the code from the app used last, unless another one is chosen', async () => {
    const { p } = await loaded({}, MFA_ME, APPS);
    expect(p.codeAppId).toBe('t1');
    p.codeApp = 't2';
    expect(p.codeAppId).toBe('t2');
  });

  it('counts the days since a point in time', () => {
    expect(daysSince('2026-10-20T12:00:00Z', Date.parse('2026-10-26T13:00:00Z'))).toBe(6);
    expect(daysSince('2026-10-27T12:00:00Z', Date.parse('2026-10-26T13:00:00Z'))).toBe(0);
  });
});

describe('display name', () => {
  it('saves the name, shows a toast and reloads the session’s account', async () => {
    const { p, calls } = await loaded({
      'PATCH auth/me': [{ body: { status: 'ok', user: { ...USER, display_name: 'Alex Rivera' } } }],
      'GET session': [{ status: 401, body: {} }],
    });
    p.editName();
    expect(p.nameDraft).toBe('Alex Example');
    p.setName('  Alex   Rivera ');
    await p.saveName();
    expect(changes(calls, 'PATCH')).toEqual([[ME.id, { display_name: 'Alex Rivera' }]]);
    expect([p.me?.display_name, p.nameDraft, ui.toast?.text]).toEqual(['Alex Rivera', null, 'Saved']);
    expect(calls.map((c) => c.path)).toContain('session');
  });

  it('checks before saving; an unchanged name closes without a request', async () => {
    const { p, calls } = await loaded();
    p.editName();
    p.setName('   ');
    await p.saveName();
    expect(p.nameErr).toBe('Enter a name.');
    p.setName('Alex <Example>');
    await p.saveName();
    expect(p.nameErr).toBe('The name contains invalid characters.');
    p.setName('Alex Example');
    await p.saveName();
    expect([p.nameDraft, p.nameErr]).toEqual([null, null]);
    expect(sent(calls)).toEqual(['GET auth/me']);
  });

  it('shows the server’s check at the field and unknown errors as a toast', async () => {
    const { p } = await loaded({
      'PATCH auth/me': [
        { status: 422, body: { error: 'invalid', fields: { display_name: { code: 'too_long' } } } },
        { status: 500, body: {} },
      ],
    });
    p.editName();
    p.setName('Alex Rivera');
    await p.saveName();
    expect(p.nameErr).toBe('The name is too long.');
    await p.saveName();
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
    expect(p.nameDraft).toBe('Alex Rivera');
  });

  it('leads to a fresh sign-in when the server asks for one', async () => {
    const { p } = await loaded({ 'PATCH auth/me': [{ status: 403, body: { error: 'reauth_required' } }] });
    p.editName();
    p.setName('Alex Rivera');
    await p.saveName();
    expect(nav.goto).toHaveBeenCalledWith('/login?reauth=1&next=%2Fhub%2Faccount%2Fprofile');
  });

  it('an answer for the previous account changes nothing on the new one', async () => {
    const late = held();
    const other = { ...ME, id: '01JOTHER', display_name: 'Jordan Example' };
    const { p } = await loaded({ 'PATCH auth/me': [late.reply], 'GET auth/me': [{ body: other }] });
    p.editName();
    p.setName('Alex Rivera');
    const saving = p.saveName();
    p.follow(other.id);
    await vi.waitFor(() => expect(p.me?.id).toBe(other.id));
    p.editName();
    late.release({ status: 422, body: { error: 'invalid', fields: { display_name: { code: 'too_long' } } } });
    await saving;
    expect([p.me?.display_name, p.nameDraft, p.nameErr]).toEqual(['Jordan Example', 'Jordan Example', null]);
  });

  it.each<[string, Reply]>([
    ['saved', { body: { status: 'ok', user: { ...USER, display_name: 'Alex Rivera' } } }],
    ['not saved', { status: 500, body: { error: 'internal' } }],
  ])('says nothing to the next account before the page shows that one either: %s', async (_, reply) => {
    const late = held();
    const { p } = await loaded({ 'PATCH auth/me': [late.reply] });
    p.editName();
    p.setName('Alex Rivera');
    const saving = p.saveName();
    session.user = { ...session.user!, id: '01JOTHER', name: 'Jordan Example' };
    late.release(reply);
    await saving;
    expect([p.me?.display_name, p.nameDraft, p.saving, ui.toast]).toEqual(['Alex Example', 'Alex Rivera', false, null]);
  });

  it('stays in its field without a word when someone else is signed in by now, and the session is read', async () => {
    const { p, calls } = await loaded({ 'PATCH auth/me': [MISMATCH] });
    p.editName();
    p.setName('Alex Rivera');
    await p.saveName();
    expect([p.nameDraft, p.nameErr, p.saving, ui.toast]).toEqual(['Alex Rivera', null, false, null]);
    expect(calls.filter((c) => c.path === 'session')).toHaveLength(1);
  });

  it('leads to their profile when the session is theirs already and only the page is not', async () => {
    // It read the profile while they signed in.
    const other = { ...ME, id: '01JOTHER', display_name: 'Jordan Example' };
    const { p, calls } = await loaded({ 'PATCH auth/me': [MISMATCH], 'GET auth/me': [{ body: other }] });
    session.user = { ...session.user!, id: other.id };
    p.editName();
    p.setName('Alex Rivera');
    await p.saveName();
    await vi.waitFor(() => expect(p.me?.id).toBe(other.id));
    expect([p.nameDraft, ui.toast]).toEqual([null, null]);
    // It may be yet another one by now: then the hub refuses this read, too, and the tab catches up after all.
    expect(calls.filter((c) => c.path === 'auth/me').map((c) => c.account)).toEqual([ME.id, ME.id, other.id]);
    expect(calls.filter((c) => c.path === 'session')).toEqual([]);
  });
});

describe('email address', () => {
  async function filled(routes: Routes, me: Account = MFA_ME, apps = APPS) {
    const page = await loaded(routes, me, apps);
    page.p.openEmail();
    page.p.setEm('email', ' new@example.com ');
    page.p.setEm('email2', 'NEW@example.com');
    page.p.setEm('pw', 'Secret-123');
    if (me.mfa_enabled) page.p.setEm('code', '123 456');
    return page;
  }

  it('checks the form before sending', async () => {
    const { p, calls } = await loaded({}, MFA_ME, APPS);
    p.openEmail();
    p.setEm('email', 'not-an-address');
    await p.sendLink();
    expect(p.emErr).toEqual({
      addr: 'Enter a valid email address.',
      pw: 'Enter your password.',
      code: 'Enter the 6-digit code.',
    });
    p.setEm('email', 'ALEX@example.com');
    expect(p.emErr.addr).toBeUndefined();
    await p.sendLink();
    expect(p.emErr.addr).toBe('That’s already your address.');
    p.setEm('email', 'new@example.com');
    p.setEm('email2', 'other@example.com');
    await p.sendLink();
    expect(p.emErr.addr2).toBe('The email addresses don’t match.');
    expect(sent(calls)).toEqual(['GET auth/me']);
  });

  it('sends with password and the code of the expected app, then shows the pending change', async () => {
    const { p, calls } = await filled({
      'PATCH auth/me': [{ body: { status: 'email_sent', user: USER, email_change: OPEN } }],
    });
    await p.sendLink();
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      email: 'new@example.com',
      password: 'Secret-123',
      code: '123456',
      code_app: 't1',
    });
    expect([p.em, p.me?.email_change, p.sending, ui.toast?.text]).toEqual([
      null,
      OPEN,
      false,
      'Confirmation link sent',
    ]);
  });

  it('what the server did decides, not what the page knew about the system mail', async () => {
    for (const [configured, status, email_change, toast] of [
      [false, 'email_unconfirmed', KEPT, 'New address saved'],
      [true, 'email_unconfirmed', KEPT, 'New address saved'],
      [false, 'email_sent', OPEN, 'Confirmation link sent'],
    ] as const) {
      const { p } = await filled(
        { 'PATCH auth/me': [{ body: { status, user: USER, email_change } }] },
        { ...MFA_ME, system_mail_configured: configured },
      );
      expect(session.systemMail).toBe(configured);
      await p.sendLink();
      // Either way the account keeps its address until the new one is confirmed.
      expect([p.em, p.me, ui.toast?.text]).toEqual([null, { ...MFA_ME, email_change }, toast]);
      expect(session.systemMail).toBe(status === 'email_sent');
    }
  });

  it('sends no code without multi-factor', async () => {
    const { p, calls } = await filled(
      { 'PATCH auth/me': [{ body: { status: 'email_sent', user: USER, email_change: OPEN } }] },
      ME,
      [],
    );
    await p.sendLink();
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ email: 'new@example.com', password: 'Secret-123' });
  });

  it('reports password, code, mail and address errors at their fields', async () => {
    const { p } = await filled({
      'PATCH auth/me': [
        { status: 422, body: { error: 'invalid_password' } },
        { status: 422, body: { error: 'invalid_code' } },
        { status: 502, body: { error: 'mail_failed' } },
        { status: 422, body: { error: 'email_taken' } },
        { status: 429, body: { error: 'rate_limited', retry_after: 900 } },
      ],
    });
    await p.sendLink();
    expect([p.emErr, p.em?.pw, p.em?.code]).toEqual([{ pw: 'The password is incorrect.' }, '', '123456']);
    p.setEm('pw', 'Secret-123');
    await p.sendLink();
    expect([p.emErr, p.em?.code]).toEqual([
      { code: 'That code isn’t right. Enter the current code from “iPhone”.' },
      '',
    ]);
    p.setEm('code', '654321');
    await p.sendLink();
    expect([p.emErr.addr, p.em?.pw, p.em?.code]).toEqual([
      'The email couldn’t be sent. Your email address wasn’t changed. Try again later with a new code.',
      'Secret-123',
      '',
    ]);
    p.setEm('code', '654321');
    await p.sendLink();
    expect(p.emErr).toEqual({ addr: 'This email address is already used by another account.' });
    await p.sendLink();
    expect(p.emErr).toEqual({ code: 'Too many failed attempts. Try again in 15 minutes.' });
    expect(ui.toast).toBeNull();
  });

  it('reloads the account when the server asks for a code the page did not ask for', async () => {
    const { p, calls } = await filled(
      {
        'PATCH auth/me': [{ status: 422, body: { error: 'invalid', fields: { code: { code: 'required' } } } }],
        'GET auth/me': [{ body: MFA_ME }],
      },
      ME,
      [],
    );
    await p.sendLink();
    expect(p.emErr).toEqual({ code: 'The code must be 6 digits.' });
    await vi.waitFor(() => expect(p.mfa).toBe(true));
    expect(sent(calls)).toEqual(['GET auth/me', 'PATCH auth/me', 'GET auth/me']);
  });

  it('reloads the account if the address already applies in the meantime', async () => {
    const changed = { ...USER, email: 'new@example.com' };
    const { p } = await filled({
      'PATCH auth/me': [{ body: { status: 'ok', user: changed } }],
      'GET auth/me': [{ body: { ...MFA_ME, email: 'new@example.com' } }],
    });
    await p.sendLink();
    expect([p.me?.email, p.em, ui.toast]).toEqual(['new@example.com', null, null]);
  });

  describe('with the account read while the link is being sent', () => {
    // Asked for elsewhere after this one.
    const two = { ...OPEN, email: 'two@example.com' };
    const account = (email_change: ProfileMe['email_change']) => ({ body: { ...MFA_ME, email_change } });
    const linked = (email_change: ProfileMe['email_change']) => ({
      body: { status: 'email_sent', user: USER, email_change },
    });

    /** Both on their way at once: the link and a load that `began` before or after it; `answer` ends them. */
    async function overlapping(began: 'link' | 'read', more: Routes) {
      const [link, read] = [held(), held()];
      const page = await filled({
        'GET auth/totp/devices': Array.from({ length: 3 }, () => ({
          body: { devices: APPS, recovery: { unused: 7 } },
        })),
        'GET auth/sessions': Array.from({ length: 3 }, () => ({ body: { sessions: [{}, {}] } })),
        'PATCH auth/me': [link.reply, ...(more['PATCH auth/me'] ?? [])],
        'GET auth/me': [read.reply, ...(more['GET auth/me'] ?? [])],
      });
      const loading = began === 'read' ? page.p.load() : null;
      const sending = page.p.sendLink();
      const reading = loading ?? page.p.load();
      const answer = {
        link: () => (link.release(linked(OPEN)), sending),
        read: (found: ProfileMe['email_change']) => (read.release(account(found)), reading),
      };
      return {
        ...page,
        answer,
        reads: () => page.calls.filter((c) => `${c.method} ${c.path}` === 'GET auth/me').length,
      };
    }

    it('asks for it once more, whichever began and was answered first', async () => {
      for (const [began, first, found, change] of [
        ['link', 'read', two, two],
        ['link', 'link', two, two],
        ['read', 'read', two, two],
        ['read', 'link', two, two],
        ['link', 'read', null, OPEN],
        ['read', 'read', null, OPEN],
      ] as const) {
        const again = held();
        const { p, answer, reads } = await overlapping(began, { 'GET auth/me': [again.reply] });
        if (first === 'read') await answer.read(found);
        await answer.link();
        if (first === 'link') await answer.read(found);
        // Shows at once: mostly that read is the older one, as the server sends two mails first.
        expect([p.me?.email_change, reads()]).toEqual([OPEN, 3]);
        again.release(account(change));
        await vi.waitFor(() => expect(p.me?.email_change).toEqual(change));
      }
    });

    it('asks once the connection is back if that failed, and only then', async () => {
      for (const first of ['read', 'link'] as const) {
        const { p, answer, reads } = await overlapping('link', { 'GET auth/me': [{ status: 500 }, account(two)] });
        if (first === 'read') await answer.read(two);
        await answer.link();
        if (first === 'link') await answer.read(two);
        await vi.waitFor(() => expect(reads()).toBe(3));
        expect([p.me?.email_change, p.devices]).toEqual([OPEN, 2]);
        p.reload();
        await vi.waitFor(() => expect(p.me?.email_change).toEqual(two));
        p.reload();
        await p.catchUp();
        expect(reads()).toBe(4);
      }
    });

    it('asks again if another link was sent before that answer', async () => {
      const again = held();
      const { p, answer, reads } = await overlapping('link', {
        'PATCH auth/me': [linked({ ...OPEN, email: 'one@example.com' })],
        'GET auth/me': [again.reply, account(two)],
      });
      await answer.read(null);
      await answer.link();
      p.openEmail();
      for (const field of ['email', 'email2'] as const) p.setEm(field, 'one@example.com');
      p.setEm('pw', 'Secret-123');
      p.setEm('code', '123 456');
      await p.sendLink();
      expect([p.me?.email_change?.email, reads()]).toEqual(['one@example.com', 3]);
      again.release(account(two));
      await vi.waitFor(() => expect(p.me?.email_change).toEqual(two));
    });
  });

  it('shows a link that was sent although the answer got lost, once the connection is back', async () => {
    const { p } = await filled({
      'PATCH auth/me': [lost],
      'GET auth/me': [lost, { body: { ...MFA_ME, email_change: OPEN } }],
      'GET auth/totp/devices': Array.from({ length: 2 }, () => ({ body: { devices: APPS, recovery: { unused: 7 } } })),
      'GET auth/sessions': Array.from({ length: 2 }, () => ({ body: { sessions: [{}, {}] } })),
    });
    await p.sendLink();
    expect([p.me?.email_change, p.em?.pw]).toEqual([null, 'Secret-123']);
    p.reload();
    await vi.waitFor(() => expect(p.me?.email_change).toEqual(OPEN));
    expect(p.em?.pw).toBe('Secret-123');
  });

  it('shows it as well if a load from before that ends only then', async () => {
    const devices = { body: { sessions: [{}, {}] } };
    // The connection is back while that load is on its way, or only when the next look has failed as well.
    for (const failing of [[lost], [lost, lost]]) {
      const late = held();
      const { p, calls } = await filled({
        'PATCH auth/me': [lost],
        'GET auth/me': [{ body: MFA_ME }, ...failing, { body: { ...MFA_ME, email_change: OPEN } }],
        'GET auth/totp/devices': Array.from({ length: 3 }, () => ({
          body: { devices: APPS, recovery: { unused: 7 } },
        })),
        'GET auth/sessions': [devices, late.reply, devices],
      });
      const loading = p.load();
      await new Promise((resolve) => setTimeout(resolve, 0));
      // Known to be lost, or `network` would wait for the load first.
      network.record(location.origin, false);
      await p.sendLink();
      // The look that follows has failed by then, too, or it would go out anew by itself.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (failing.length === 1) p.reload();
      late.release(devices);
      await loading;
      expect(p.me?.email_change).toBeNull();
      if (failing.length === 2) {
        await vi.waitFor(() => expect(calls.filter((c) => c.path === 'auth/me' && c.method === 'GET')).toHaveLength(4));
        p.reload();
      }
      await vi.waitFor(() => expect(p.me?.email_change).toEqual(OPEN));
    }
  });

  it('a late answer keeps a form opened again with its inputs', async () => {
    const late = held();
    const { p } = await filled({ 'PATCH auth/me': [late.reply] });
    const sending = p.sendLink();
    p.closeEmail();
    p.openEmail();
    p.setEm('email', 'two@example.com');
    late.release({ status: 422, body: { error: 'invalid_password' } });
    await sending;
    expect([p.em?.email, p.emErr]).toEqual(['two@example.com', {}]);
  });
});

describe('change not confirmed yet', () => {
  it('resends the link with a new expiry', async () => {
    const renewed = { ...OPEN, expires_at: '2026-10-28T12:00:00Z' };
    const { p } = await loaded({ 'POST auth/me/email/resend': [{ body: renewed }] }, PENDING);
    await p.resend();
    expect([p.me?.email_change, p.resending, ui.toast?.text]).toEqual([renewed, false, 'Link sent again']);
  });

  it('sends the first link of an address kept without one', async () => {
    const { p, calls } = await loaded({ 'POST auth/me/email/resend': [{ body: OPEN }] }, { ...ME, email_change: KEPT });
    await p.resend();
    expect(sent(calls)).toEqual(['GET auth/me', 'POST auth/me/email/resend']);
    expect([p.me, ui.toast?.text]).toEqual([PENDING, 'Confirmation link sent']);
  });

  it('a link that was sent shows that there is a system mail', async () => {
    const late = held();
    const { p } = await loaded({ 'POST auth/me/email/resend': [late.reply] }, { ...ME, email_change: KEPT });
    const before = session.askSystemMail();
    const sending = p.resend();
    session.setSystemMail(false, before);
    late.release({ body: OPEN });
    await sending;
    expect([p.me, session.systemMail]).toEqual([PENDING, true]);
  });

  it('a failed sending shows whether there is still a system mail', async () => {
    for (const [email_change, valid, error] of [
      [OPEN, true, 'The email couldn’t be sent. The previous link is still valid. Try again later.'],
      [KEPT, false, 'The email couldn’t be sent. Try again later.'],
    ] as const) {
      const { p } = await loaded(
        {
          'POST auth/me/email/resend': [{ status: 502, body: { error: 'mail_failed', previous_link_valid: valid } }],
          'GET auth/me': [{ body: { ...ME, email_change, system_mail_configured: false } }],
        },
        { ...ME, email_change },
      );
      await p.resend();
      expect([p.pendErr, p.resending, ui.toast, session.systemMail]).toEqual([error, false, null, true]);
      await vi.waitFor(() => expect(session.systemMail).toBe(false));
      expect(p.me).toEqual({ ...ME, email_change });
    }
  });

  it('an older read that answers late changes nothing anymore', async () => {
    const failed = { status: 502, body: { error: 'mail_failed', previous_link_valid: true } };
    const newer = { ...PENDING, mfa_enabled: true };
    // Overtaken by the read of the next failed sending, or by a reload.
    for (const next of ['resend', 'load'] as const) {
      const late = held();
      const { p } = await loaded(
        {
          'POST auth/me/email/resend': [failed, failed],
          'GET auth/me': [late.reply, { body: { ...newer, system_mail_configured: false } }],
          'GET auth/totp/devices': Array.from({ length: 2 }, () => ({ body: { devices: [], recovery: null } })),
          'GET auth/sessions': Array.from({ length: 2 }, () => ({ body: { sessions: [{}, {}] } })),
        },
        PENDING,
      );
      await p.resend();
      await p[next]();
      await vi.waitFor(() => expect([next, p.me, session.systemMail]).toEqual([next, newer, false]));
      late.release({ body: { ...PENDING, system_mail_configured: true } });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect([next, p.me, session.systemMail]).toEqual([next, newer, false]);
    }
  });

  it('leaves the system mail to a configuration asked for later that answers first, and applies the rest', async () => {
    const renewed = { ...OPEN, expires_at: '2026-10-28T12:00:00Z' };
    const renamed = { ...PENDING, display_name: 'Alex Renamed' };
    for (const [request, route, body, expected] of [
      ['load', 'GET auth/me', { ...renamed, system_mail_configured: true }, renamed],
      ['resend', 'POST auth/me/email/resend', renewed, { ...PENDING, email_change: renewed }],
      ['sendLink', 'PATCH auth/me', { status: 'email_sent', user: USER, email_change: OPEN }, PENDING],
    ] as const) {
      const late = held();
      const off = { body: { setup_required: false, system_mail_configured: false } };
      const { p } = await loaded(
        { [route]: [late.reply], 'GET public/config': [off] },
        request === 'sendLink' ? ME : PENDING,
      );
      if (request === 'sendLink') {
        p.openEmail();
        p.setEm('email', OPEN.email);
        p.setEm('email2', OPEN.email);
        p.setEm('pw', 'Secret-123');
      }
      const running = p[request]();
      await session.refreshConfig();
      late.release({ body });
      await running;
      expect([request, p.me, session.systemMail]).toEqual([request, expected, false]);
    }
  });

  it('discards an address kept without a link', async () => {
    const kept = { ...ME, email_change: KEPT };
    const answer = { ...kept, system_mail_configured: false };
    const { p, calls } = await loaded(
      { 'GET auth/me': [{ body: answer }], 'DELETE auth/me/email': [{ status: 204 }] },
      answer,
    );
    await p.discardChange();
    expect(sent(calls)).toEqual(['GET auth/me', 'GET auth/me', 'DELETE auth/me/email']);
    expect([p.me, session.systemMail, ui.toast?.text]).toEqual([ME, false, 'Change discarded']);
  });

  it('reports a failed sending above the buttons, with the previous link only if it applies', async () => {
    const { p } = await loaded(
      {
        'POST auth/me/email/resend': [
          { status: 502, body: { error: 'mail_failed', previous_link_valid: true } },
          { status: 502, body: { error: 'mail_failed', previous_link_valid: false } },
          { status: 422, body: { error: 'email_taken' } },
          { status: 429, body: { error: 'rate_limited', retry_after: 600 } },
        ],
      },
      PENDING,
    );
    const errors = [];
    for (let i = 0; i < 4; i++) {
      await p.resend();
      errors.push(p.pendErr);
    }
    expect(errors).toEqual([
      'The email couldn’t be sent. The previous link is still valid. Try again later.',
      'The email couldn’t be sent. Try again later.',
      'This email address is already used by another account.',
      'Too many requests. Try again in 10 minutes.',
    ]);
    expect([ui.toast, p.me?.email_change]).toEqual([null, OPEN]);
  });

  it('"Resend link" after the change was discarded elsewhere drops it with a toast', async () => {
    const { p, calls } = await loaded(
      { 'POST auth/me/email/resend': [{ status: 404, body: { error: 'not_found' } }], 'GET auth/me': [{ body: ME }] },
      PENDING,
    );
    await p.resend();
    expect(sent(calls)).toEqual(['GET auth/me', 'POST auth/me/email/resend', 'GET auth/me']);
    expect(p.me?.email_change).toBeNull();
    expect(ui.toast).toMatchObject({ text: 'The email address change has since been discarded.', error: false });
  });

  it('"Resend link" after the change was confirmed elsewhere shows the new address without a toast', async () => {
    const { p } = await loaded(
      {
        'POST auth/me/email/resend': [{ status: 404, body: { error: 'not_found' } }],
        'GET auth/me': [{ body: { ...ME, email: OPEN.email } }],
      },
      PENDING,
    );
    await p.resend();
    expect([p.me?.email, p.me?.email_change, ui.toast]).toEqual([OPEN.email, null, null]);
  });

  it('drops a late "Resend link" answer after the change was replaced', async () => {
    const late = held();
    const newer = { ...OPEN, email: 'two@example.com' };
    const { p } = await loaded({ 'POST auth/me/email/resend': [late.reply] }, PENDING);
    const resending = p.resend();
    p.me = { ...PENDING, email_change: newer };
    late.release({ status: 502, body: { error: 'mail_failed', previous_link_valid: true } });
    await resending;
    expect([p.me?.email_change, p.pendErr, ui.toast]).toEqual([newer, null, null]);
  });

  it('asks the account once more if it was read while "Resend link" was on its way', async () => {
    // Replaced elsewhere meanwhile, and then the link of that address was sent again: a day from then on.
    const replaced = { ...PENDING, email_change: { ...OPEN, email: 'two@example.com' } };
    const now = { ...PENDING, email_change: { email: 'two@example.com', expires_at: '2026-10-28T12:00:00Z' } };
    for (const first of ['read', 'link'] as const) {
      const [link, read] = [held(), held()];
      const { p } = await loaded(
        { 'POST auth/me/email/resend': [link.reply], 'GET auth/me': [read.reply, { body: now }] },
        PENDING,
      );
      const resending = p.resend();
      const loading = p.load();
      const answer = {
        link: () => (link.release({ body: now.email_change }), resending),
        read: () => (read.release({ body: replaced }), loading),
      };
      await answer[first]();
      await answer[first === 'read' ? 'link' : 'read']();
      await vi.waitFor(() => expect(p.me).toEqual(now));
    }
  });

  it('a "Resend link" answer after the page was left shows nothing', async () => {
    const late = held();
    const { p } = await loaded({ 'POST auth/me/email/resend': [late.reply] }, PENDING);
    const resending = p.resend();
    p.dispose();
    late.release({ body: { ...OPEN, expires_at: '2026-10-28T12:00:00Z' } });
    await resending;
    expect([ui.toast, p.me?.email_change]).toEqual([null, OPEN]);
  });

  it('"Discard change" reads `auth/me` first, then discards', async () => {
    const { p, calls } = await loaded(
      { 'GET auth/me': [{ body: PENDING }], 'DELETE auth/me/email': [{ status: 204 }] },
      PENDING,
    );
    const discarding = p.discardChange();
    expect(p.checking).toBe(true);
    await discarding;
    expect(sent(calls)).toEqual(['GET auth/me', 'GET auth/me', 'DELETE auth/me/email']);
    expect([p.me?.email_change, p.checking, ui.toast?.text]).toEqual([null, false, 'Change discarded']);
  });

  it('asks the account once more if it was read while "Discard change" was on its way', async () => {
    // Replaced elsewhere just before that, so what the server discarded is the new one.
    const replaced = { ...PENDING, email_change: { ...OPEN, email: 'two@example.com' } };
    const discard = held();
    const { p, calls } = await loaded(
      { 'DELETE auth/me/email': [discard.reply], 'GET auth/me': [{ body: PENDING }, { body: replaced }, { body: ME }] },
      PENDING,
    );
    const discarding = p.discardChange();
    await vi.waitFor(() => expect(sent(calls)).toContain('DELETE auth/me/email'));
    await p.load();
    expect(p.me).toEqual(replaced);
    discard.release({ status: 204 });
    await discarding;
    await vi.waitFor(() => expect(p.me).toEqual(ME));
  });

  it('drops a change discarded although the answer got lost, once the connection is back', async () => {
    const { p } = await loaded(
      {
        'GET auth/me': [{ body: PENDING }, lost, { body: ME }],
        'DELETE auth/me/email': [lost],
        'GET auth/totp/devices': Array.from({ length: 3 }, () => ({ body: { devices: [], recovery: null } })),
        'GET auth/sessions': Array.from({ length: 3 }, () => ({ body: { sessions: [{}, {}] } })),
      },
      PENDING,
    );
    await p.discardChange();
    // Only the account is missing then: the rest of that load got through.
    await vi.waitFor(() => expect([p.occupied, p.devices, p.me]).toEqual([false, 2, PENDING]));
    p.reload();
    await vi.waitFor(() => expect(p.me).toEqual(ME));
  });

  it('"Discard change" counts 404 as done', async () => {
    const { p } = await loaded(
      { 'GET auth/me': [{ body: PENDING }], 'DELETE auth/me/email': [{ status: 404, body: { error: 'not_found' } }] },
      PENDING,
    );
    await p.discardChange();
    expect([p.me?.email_change, ui.toast?.text]).toEqual([null, 'Change discarded']);
  });

  it('"Discard change" discards nothing that was discarded or replaced elsewhere', async () => {
    const newer = { ...OPEN, email: 'two@example.com' };
    const { p, calls } = await loaded(
      { 'GET auth/me': [{ body: ME }, { body: { ...ME, email_change: newer } }] },
      PENDING,
    );
    await p.discardChange();
    expect(p.me?.email_change).toBeNull();
    expect(ui.toast?.text).toBe('The email address change has since been discarded.');
    p.me = PENDING;
    await p.discardChange();
    expect(p.me?.email_change).toEqual(newer);
    expect(sent(calls)).not.toContain('DELETE auth/me/email');
  });

  it('"Discard change" goes on when a reload overtakes its read', async () => {
    const late = held();
    const { p, calls } = await loaded(
      { 'GET auth/me': [late.reply, { body: PENDING }], 'DELETE auth/me/email': [{ status: 204 }] },
      PENDING,
    );
    const discarding = p.discardChange();
    await p.load();
    late.release({ body: PENDING });
    await discarding;
    expect(sent(calls)).toEqual(['GET auth/me', 'GET auth/me', 'GET auth/me', 'DELETE auth/me/email']);
    expect([p.me?.email_change, ui.toast?.text]).toEqual([null, 'Change discarded']);
  });

  it('"Discard change" keeps a change sent while `auth/me` loads', async () => {
    const late = held();
    const newer = { ...OPEN, email: 'two@example.com' };
    const { p, calls } = await loaded({ 'GET auth/me': [late.reply] }, PENDING);
    const discarding = p.discardChange();
    p.me = { ...PENDING, email_change: newer };
    late.release({ body: PENDING });
    await discarding;
    expect([p.me?.email_change, ui.toast]).toEqual([newer, null]);
    expect(sent(calls)).not.toContain('DELETE auth/me/email');
  });

  it('keeps the change if `auth/me` cannot be read, and reloads if the server rejects the discard', async () => {
    const { p, calls } = await loaded(
      {
        'GET auth/me': [{ status: 500, body: {} }, { body: PENDING }, { body: PENDING }],
        'DELETE auth/me/email': [{ status: 500, body: {} }],
      },
      PENDING,
    );
    await p.discardChange();
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
    expect(p.me?.email_change).toEqual(OPEN);
    ui.reset();
    await p.discardChange();
    expect(ui.toast).toMatchObject({ error: true });
    expect(p.me?.email_change).toEqual(OPEN);
    await vi.waitFor(() =>
      expect(sent(calls)).toEqual(['GET auth/me', 'GET auth/me', 'GET auth/me', 'DELETE auth/me/email', 'GET auth/me']),
    );
  });

  it('"Resend link", "Discard change" and a new link wait for each other', async () => {
    const late = held();
    const { p, calls } = await loaded({ 'POST auth/me/email/resend': [late.reply] }, PENDING);
    const resending = p.resend();
    await p.discardChange();
    p.openEmail();
    p.setEm('email', 'two@example.com');
    p.setEm('email2', 'two@example.com');
    p.setEm('pw', 'Secret-123');
    await p.sendLink();
    expect(sent(calls)).toEqual(['GET auth/me', 'POST auth/me/email/resend']);
    late.release({ body: OPEN });
    await resending;
  });
});

describe('avatar', () => {
  /** jsdom draws nothing: a bitmap and a canvas that hand back a fixed data URL. */
  function fakeCanvas() {
    const drawImage = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(() => Promise.resolve({ width: 800, height: 600, close: vi.fn() })),
    );
    const context = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    const data = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,AAAA');
    onTestFinished(() => {
      context.mockRestore();
      data.mockRestore();
    });
    return drawImage;
  }

  const file = (type: string, size = 1000) => new File([new Uint8Array(size)], 'photo', { type });

  it('refuses other types and too large photos without a request', async () => {
    const { p, calls } = await loaded();
    await p.setPhoto(file('image/gif'));
    expect(p.photoErr).toBe('type');
    await p.setPhoto(file('image/png', 10 * 1024 * 1024 + 1));
    expect(p.photoErr).toBe('size');
    expect(sent(calls)).toEqual(['GET auth/me']);
  });

  it('uploads the middle square of the photo and shows it at once in the session', async () => {
    const drawImage = fakeCanvas();
    const avatar = { photo: '/api/v1/avatars/01JUSER?v=1', color: null };
    const { p, calls } = await loaded({ 'PUT auth/me/avatar': [{ body: { avatar } }] });
    const announce = vi.spyOn(session, 'announce');
    onTestFinished(() => announce.mockRestore());
    p.photoErr = 'type';
    await p.setPhoto(file('image/jpeg'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 100, 0, 600, 600, 0, 0, 512, 512);
    expect(changes(calls, 'PUT')).toEqual([[ME.id, { image: 'data:image/webp;base64,AAAA' }]]);
    expect([p.photoErr, p.photoBusy, p.me?.avatar, session.avatar, ui.toast?.text]).toEqual([
      null,
      false,
      avatar,
      avatar,
      'Profile picture updated',
    ]);
  });

  it('shows the server’s refusal of a photo under the row', async () => {
    fakeCanvas();
    const { p } = await loaded({
      'PUT auth/me/avatar': [{ status: 422, body: { error: 'invalid', fields: { image: { code: 'too_large' } } } }],
    });
    await p.setPhoto(file('image/png'));
    expect([p.photoErr, ui.toast]).toEqual(['size', null]);
  });

  it('removes the photo', async () => {
    const { p } = await loaded(
      { 'DELETE auth/me/avatar': [{ body: { avatar: { photo: null, color: 'sage' } } }] },
      { ...ME, avatar: { photo: '/api/v1/avatars/01JUSER?v=1', color: 'sage' } },
    );
    await p.removePhoto();
    expect([p.me?.avatar, ui.toast?.text]).toEqual([{ photo: null, color: 'sage' }, 'Profile picture removed']);
  });

  it('shows a colour at once and takes it back if the server refuses', async () => {
    const late = held();
    const { p, calls } = await loaded({ 'PUT auth/me/avatar/color': [late.reply] });
    const setting = p.setColor('sky');
    expect([p.me?.avatar.color, session.avatar.color]).toEqual(['sky', 'sky']);
    late.release({ status: 500, body: {} });
    await setting;
    expect([p.me?.avatar.color, session.avatar.color]).toEqual([null, null]);
    expect(ui.toast).toMatchObject({ error: true });
    expect(changes(calls, 'PUT')).toEqual([[ME.id, { color: 'sky' }]]);
  });

  it('drops a waiting colour of an account that is no longer signed in', async () => {
    const late = held();
    const other = { ...ME, id: '01JOTHER', display_name: 'Jordan Example', email: 'jordan@example.com' };
    const ok = (color: string) => ({ body: { avatar: { photo: null, color } } });
    const { p, calls } = await loaded({
      'PUT auth/me/avatar/color': [late.reply, ok('rose')],
      'GET auth/me': [{ body: other }],
    });
    const first = p.setColor('sky');
    void p.setColor('lavender');
    // Another tab signs in someone else: the server would refuse the waiting colour now.
    session.user = { ...session.user!, id: other.id };
    p.follow(other.id);
    await vi.waitFor(() => expect(p.me?.id).toBe(other.id));
    void p.setColor('rose');
    late.release(ok('sky'));
    await first;
    expect(changes(calls, 'PUT')).toEqual([
      [ME.id, { color: 'sky' }],
      [other.id, { color: 'rose' }],
    ]);
    expect(p.me?.avatar.color).toBe('rose');
  });

  it('forgets the confirmed colour of an account whose waiting colour was dropped', async () => {
    const late = held();
    const other = { ...ME, id: '01JOTHER', display_name: 'Jordan Example', email: 'jordan@example.com' };
    const { p } = await loaded({
      'PUT auth/me/avatar/color': [late.reply, { status: 500, body: {} }],
      'GET auth/me': [{ body: other }, { body: ME }, { body: { ...other, avatar: { photo: null, color: 'rose' } } }],
    });
    const switchTo = async (id: string) => {
      session.user = { ...session.user!, id };
      p.follow(id);
      await vi.waitFor(() => expect(p.me?.id).toBe(id));
    };
    const first = p.setColor('sky');
    await switchTo(other.id);
    void p.setColor('lavender');
    // Back to the first account: the other one's waiting colour goes, and with it what it had confirmed.
    await switchTo(ME.id);
    late.release({ body: { avatar: { photo: null, color: 'sky' } } });
    await first;
    // The other account's colour was changed elsewhere meanwhile; a refused choice goes back to that one.
    await switchTo(other.id);
    await p.setColor('honey');
    expect(p.me?.avatar.color).toBe('rose');
  });

  it('takes a refused colour back to the account’s colour of now, not an earlier confirmed one', async () => {
    const { p } = await loaded({
      'PUT auth/me/avatar/color': [{ body: { avatar: { photo: null, color: 'sage' } } }, { status: 500, body: {} }],
    });
    await p.setColor('sage');
    // Changed elsewhere and loaded again.
    p.me = { ...p.me!, avatar: { photo: null, color: 'sky' } };
    await p.setColor('rose');
    expect(p.me?.avatar.color).toBe('sky');
  });

  it('takes back only the colour when it is refused, not a photo uploaded meanwhile', async () => {
    const late = held();
    const { p } = await loaded({ 'PUT auth/me/avatar/color': [late.reply] });
    const setting = p.setColor('sky');
    const photo = '/api/v1/users/01JUSER/avatar?v=2';
    p.me = { ...p.me!, avatar: { photo, color: 'sky' } };
    late.release({ status: 500, body: {} });
    await setting;
    expect(p.me?.avatar).toEqual({ photo, color: null });
  });

  it.each<[string, string, (p: ProfilePage) => Promise<void>]>([
    ['a photo', 'PUT auth/me/avatar', (p) => p.setPhoto(file('image/jpeg'))],
    ['its removal', 'DELETE auth/me/avatar', (p) => p.removePhoto()],
    ['a colour', 'PUT auth/me/avatar/color', (p) => p.setColor('sky')],
  ])(
    'changes %s of the account the page shows only, and reads who is signed in otherwise',
    async (_, route, change) => {
      fakeCanvas();
      const avatar = { photo: '/api/v1/users/01JUSER/avatar?v=1', color: 'sage' };
      const { p, calls } = await loaded({ [route]: [MISMATCH] }, { ...ME, avatar });
      await change(p);
      expect(calls.find((c) => `${c.method} ${c.path}` === route)?.account).toBe(ME.id);
      expect([p.me?.avatar, p.photoErr, p.occupied, ui.toast]).toEqual([avatar, null, false, null]);
      expect(calls.filter((c) => c.path === 'session')).toHaveLength(1);
    },
  );

  it('keeps another account’s colour queue apart from the previous one’s', async () => {
    const late = held();
    const other = { ...ME, id: '01JOTHER', display_name: 'Jordan Example', email: 'jordan@example.com' };
    const { p, calls } = await loaded({
      'PUT auth/me/avatar/color': [late.reply, { body: { avatar: { photo: null, color: 'rose' } } }],
      'GET auth/me': [{ body: other }],
    });
    const first = p.setColor('sky');
    // Another tab signs in someone else while the first colour is on its way.
    session.user = { ...session.user!, id: other.id };
    p.follow(other.id);
    await vi.waitFor(() => expect(p.me?.id).toBe(other.id));
    const second = p.setColor('rose');
    late.release({ body: { avatar: { photo: null, color: 'sky' } } });
    await Promise.all([first, second]);
    expect(changes(calls, 'PUT')).toEqual([
      [ME.id, { color: 'sky' }],
      [other.id, { color: 'rose' }],
    ]);
    expect(p.me?.avatar.color).toBe('rose');
  });
});

describe('other tabs of the browser', () => {
  /** The session as it is read again: `over` is what changed in the other tab. */
  const announced = (over: Partial<NonNullable<typeof session.user>>) => (session.user = { ...session.user!, ...over });
  const SKY = { photo: null, color: 'sky' };
  const ROSE = { photo: null, color: 'rose' };
  const reads = (calls: Call[]) => calls.filter((c) => c.path === 'auth/me' && c.method === 'GET').length;

  it('hear of every name, photo and colour the server saved, and of none it refused', async () => {
    const announce = vi.spyOn(session, 'announce');
    onTestFinished(() => announce.mockRestore());
    const failed = { status: 500, body: {} };
    const avatar = { body: { avatar: SKY } };
    const { p } = await loaded(
      {
        'PATCH auth/me': [failed, { body: { status: 'ok', user: { ...USER, display_name: 'Alex Rivera' } } }],
        'DELETE auth/me/avatar': [failed, avatar],
        'PUT auth/me/avatar/color': [failed, avatar, avatar],
      },
      { ...ME, avatar: { photo: '/api/v1/users/01JUSER/avatar?v=1', color: null } },
    );
    p.editName();
    p.setName('Alex Rivera');
    for (const [change, times] of [
      [() => p.saveName(), 0],
      [() => p.saveName(), 1],
      [() => p.removePhoto(), 1],
      [() => p.removePhoto(), 2],
      [() => p.setColor('rose'), 2],
      // Two chosen quickly go out one after the other, each saved.
      [() => Promise.all([p.setColor('sage'), p.setColor('rose')]), 4],
    ] as const) {
      await change();
      expect(announce).toHaveBeenCalledTimes(times);
    }
  });

  it('change name, photo and colour here, and nothing else', async () => {
    const announce = vi.spyOn(session, 'announce');
    onTestFinished(() => announce.mockRestore());
    const { p, calls } = await loaded({
      'GET auth/me': [{ body: { ...ME, display_name: 'Alex Rivera', avatar: SKY, email_change: OPEN } }],
    });
    p.openEmail();
    announced({ name: 'Alex Rivera', avatar: SKY });
    await p.catchUp();
    expect(p.me).toEqual({ ...ME, display_name: 'Alex Rivera', avatar: SKY });
    expect(p.em).not.toBeNull();
    // Read again with the same, or for a new sign-in: nothing to ask.
    announced({});
    await p.catchUp();
    expect([reads(calls), announce.mock.calls.length, ui.toast]).toEqual([2, 0, null]);
  });

  it('change nothing here when the account cannot be read, or belongs to someone else', async () => {
    const { p, calls } = await loaded({ 'GET auth/me': [{ status: 500, body: {} }] });
    announced({ name: 'Alex Rivera' });
    await p.catchUp();
    // Asked once for each change.
    await p.catchUp();
    announced({ id: '01JOTHER', name: 'Jordan Example' });
    await p.catchUp();
    expect([p.me, reads(calls), ui.toast]).toEqual([ME, 2, null]);
  });

  it('are read again once the connection is back if that failed before, and only then', async () => {
    const now = { ...ME, display_name: 'Alex Rivera', avatar: SKY };
    const { p, calls } = await loaded({ 'GET auth/me': [{ status: 500, body: {} }, { body: now }] });
    announced({ name: 'Alex Rivera', avatar: SKY });
    await p.catchUp();
    expect([p.me, reads(calls)]).toEqual([ME, 2]);
    p.reload();
    await vi.waitFor(() => expect(p.me).toEqual(now));
    p.reload();
    await p.catchUp();
    expect(reads(calls)).toBe(3);
  });

  it('wait for a change on its way here, and do not undo it', async () => {
    const [first, second, reading] = [held(), held(), held()];
    const HONEY = { photo: null, color: 'honey' };
    const { p, calls } = await loaded({
      'PUT auth/me/avatar/color': [first.reply, second.reply],
      'GET auth/me': [reading.reply, { body: { ...ME, display_name: 'Alex Rivera', avatar: HONEY } }],
    });
    // The session was read before the colour chosen here, and has the name changed there.
    const sky = p.setColor('sky');
    announced({ name: 'Alex Rivera', avatar: ME.avatar });
    await p.catchUp();
    expect(reads(calls)).toBe(1);
    first.release({ body: { avatar: SKY } });
    await sky;
    const catching = p.catchUp();
    expect(reads(calls)).toBe(2);
    // Another one is chosen while the account is read: the answer is older than that.
    const honey = p.setColor('honey');
    reading.release({ body: { ...ME, display_name: 'Alex Rivera', avatar: SKY } });
    await catching;
    expect(p.me).toMatchObject({ display_name: 'Alex Example', avatar: HONEY });
    second.release({ body: { avatar: HONEY } });
    await honey;
    await p.catchUp();
    expect(p.me).toMatchObject({ display_name: 'Alex Rivera', avatar: HONEY });
    expect([reads(calls), session.avatar]).toEqual([3, HONEY]);
  });

  it('are read again when something was saved here meanwhile', async () => {
    const reading = held();
    const { p, calls } = await loaded({
      'PUT auth/me/avatar/color': [{ body: { avatar: SKY } }],
      'GET auth/me': [reading.reply, { body: { ...ME, display_name: 'Alex Rivera', avatar: SKY } }],
    });
    announced({ name: 'Alex Rivera' });
    const catching = p.catchUp();
    await p.setColor('sky');
    reading.release({ body: { ...ME, display_name: 'Alex Rivera' } });
    await catching;
    expect(p.me).toMatchObject({ display_name: 'Alex Rivera', avatar: SKY });
    expect(reads(calls)).toBe(3);
  });

  it('show with the last of two changes, whichever answer comes first', async () => {
    for (const lastFirst of [false, true]) {
      const [one, two] = [held(), held()];
      const { p, calls } = await loaded({ 'GET auth/me': [one.reply, two.reply] });
      announced({ avatar: SKY });
      const first = p.catchUp();
      announced({ avatar: ROSE });
      const last = p.catchUp();
      const arrives = async (answer: typeof one, avatar: typeof SKY, look: Promise<void>) => {
        answer.release({ body: { ...ME, avatar } });
        await look;
      };
      if (lastFirst) await arrives(two, ROSE, last);
      await arrives(one, SKY, first);
      if (!lastFirst) await arrives(two, ROSE, last);
      // As the page does each time the session has changed.
      await p.catchUp();
      expect([p.me?.avatar, session.avatar, reads(calls)]).toEqual([ROSE, ROSE, 3]);
    }
  });

  it('change nothing here once they have changed it back, however late the answer from before comes', async () => {
    const late = held();
    const { p, calls } = await loaded({ 'GET auth/me': [late.reply] });
    announced({ avatar: SKY });
    const catching = p.catchUp();
    announced({ avatar: ME.avatar });
    await p.catchUp();
    late.release({ body: { ...ME, avatar: SKY } });
    await catching;
    expect([p.me, session.avatar, reads(calls)]).toEqual([ME, ME.avatar, 2]);
  });

  it('are read again when the session has their next change before the page has looked at it', async () => {
    const late = held();
    const { p, calls } = await loaded({ 'GET auth/me': [late.reply, { body: { ...ME, avatar: ROSE } }] });
    announced({ avatar: SKY });
    const catching = p.catchUp();
    announced({ avatar: ROSE });
    late.release({ body: { ...ME, avatar: SKY } });
    await catching;
    expect([p.me?.avatar, session.avatar, reads(calls)]).toEqual([ROSE, ROSE, 3]);
  });

  it('leave the header with the colour chosen here when the session’s answer was older', async () => {
    const { p } = await loaded({
      'PUT auth/me/avatar/color': [{ body: { avatar: SKY } }],
      'GET auth/me': [{ body: { ...ME, avatar: SKY } }],
    });
    await p.setColor('sky');
    announced({ avatar: { photo: null, color: null } });
    await p.catchUp();
    expect([p.me?.avatar, session.avatar]).toEqual([SKY, SKY]);
  });
});

describe('user ID', () => {
  it('copies the ID and shows the check for a moment', async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { p } = await loaded();
    await p.copyId();
    expect(writeText).toHaveBeenCalledWith(ME.id);
    expect([p.idCopied, ui.toast?.text]).toEqual([true, 'User ID copied']);
    vi.advanceTimersByTime(1600);
    expect(p.idCopied).toBe(false);
  });

  it('reports a failed copy', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    const { p } = await loaded();
    await p.copyId();
    expect([p.idCopied, ui.toast]).toEqual([false, expect.objectContaining({ text: 'Couldn’t copy the user ID' })]);
  });
});

describe('delete account', () => {
  it('deletes the account the confirmation names, then opens the sign-in', async () => {
    const { p, calls } = await loaded({ 'DELETE auth/me': [{ status: 204 }] });
    p.askDelete();
    expect(p.deleteOpen).toBe(true);
    await p.deleteAccount();
    expect(changes(calls, 'DELETE')).toEqual([[ME.id, { confirm: 'delete' }]]);
    expect(nav.goto).toHaveBeenCalledWith('/login', { replace: true });
    expect([p.deleteOpen, p.deleting, session.user, ui.toast?.text]).toEqual([false, false, null, 'Account deleted']);
  });

  it('is locked for the only administrator', async () => {
    const { p } = await loaded({}, { ...ME, role: 'admin', sole_admin: true });
    p.askDelete();
    expect(p.deleteOpen).toBe(false);
  });

  it('deletes nothing once the session belongs to another account', async () => {
    const { p, calls } = await loaded();
    session.user = { ...session.user!, id: '01JOTHER' };
    await p.deleteAccount();
    expect(sent(calls)).toEqual(['GET auth/me']);
  });

  it('reports `account_mismatch` and `last_admin`', async () => {
    const { p, calls } = await loaded({
      'DELETE auth/me': [
        { status: 409, body: { error: 'account_mismatch' } },
        { status: 409, body: { error: 'last_admin' } },
      ],
    });
    p.askDelete();
    await p.deleteAccount();
    expect(ui.toast).toMatchObject({ text: 'Account not deleted. Another account has since signed in.', error: true });
    expect([p.deleteOpen, p.deleting]).toEqual([false, false]);
    expect(calls.map((c) => c.path)).toContain('session');
    await p.deleteAccount();
    expect(ui.toast?.text).toBe('Account not deleted. You’re now the only administrator.');
    expect(p.me?.sole_admin).toBe(true);
    expect(nav.goto).not.toHaveBeenCalled();
  });

  it('leads to a fresh sign-in after `reauth_required`', async () => {
    const { p } = await loaded({ 'DELETE auth/me': [{ status: 403, body: { error: 'reauth_required' } }] });
    await p.deleteAccount();
    expect(nav.goto).toHaveBeenCalledWith('/login?reauth=1&next=%2Fhub%2Faccount%2Fprofile');
    expect([session.user?.id, p.deleting]).toEqual([ME.id, false]);
  });
});
