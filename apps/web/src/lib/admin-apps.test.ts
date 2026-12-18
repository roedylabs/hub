import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppPage, AppsPage, internalUrlError, slugError, slugErrorText } from '#lib/admin-apps.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { mockApi, type Call } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { ui } from '@roedy/ui';
import { disabledApp, entriesApp, offlineApp, pairedApp, PAIRING, pendingApp } from '#lib/test/apps.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { HUB, updatesView } from '#lib/test/updates.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const APPS = [pairedApp(), pendingApp(), offlineApp()];

beforeEach(() => {
  signIn('admin');
});

afterEach(() => {
  resetSignedIn();
});

/** What the list shows beside the apps: three people, two of them with Mail; a newer version of the hub. */
const ASIDE = () => ({
  'GET users': Array.from({ length: 3 }, () => ({
    body: { users: [{ apps: { mail: 'admin', notes: 'user' } }, { apps: { mail: 'user' } }, {}] },
  })),
  'GET admin/updates': Array.from({ length: 3 }, () => ({
    body: updatesView({ items: [{ ...HUB, latest: '0.2.0', available: true }] }),
  })),
});

/** The loads of the list among the calls. */
const loads = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && c.path === 'admin/apps').length;

async function list(routes: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET admin/apps': Array.from({ length: 5 }, () => ({ body: { apps: APPS } })),
    ...ASIDE(),
    ...routes,
  });
  const p = new AppsPage();
  p.start();
  await vi.waitFor(() => expect(p.status).toBe('ready'));
  return { p, ...api };
}

describe('slug and internal address', () => {
  it('checks the slug like the server', () => {
    expect(slugError('')).toBe('required');
    expect(slugError('mail')).toBeNull();
    expect(slugError('my-app2')).toBeNull();
    expect(slugError('m')).toBe('invalid');
    expect(slugError('2mail')).toBe('invalid');
    expect(slugError('mail-')).toBe('invalid');
    expect(slugError('Mail')).toBe('invalid');
    expect(slugError('a'.repeat(33))).toBe('invalid');
    expect(slugError('admin')).toBe('reserved');
    expect(slugError('settings')).toBe('reserved');
    expect(slugErrorText('taken')).toBe('Another app already uses this address.');
  });

  it('accepts only scheme, host and port as the internal address', () => {
    expect(internalUrlError('')).toBe('required');
    expect(internalUrlError('http://roedy-mail:8080')).toBeNull();
    expect(internalUrlError('https://10.0.0.5/')).toBeNull();
    expect(internalUrlError('roedy-mail:8080')).toBe('invalid');
    expect(internalUrlError('ftp://roedy-mail')).toBe('invalid');
    expect(internalUrlError('http://roedy-mail:8080/mail')).toBe('invalid');
    expect(internalUrlError('http://user:pw@roedy-mail')).toBe('invalid');
    expect(internalUrlError('http://roedy-mail/?')).toBe('invalid');
    expect(internalUrlError('http://roedy-mail#x')).toBe('invalid');
  });
});

describe('Administration › Apps list', () => {
  it('loads the apps; a failed first load shows the card, a later one a toast', async () => {
    mockApi({
      'GET admin/apps': [
        { status: 500, body: { error: 'internal' } },
        { body: { apps: APPS } },
        { status: 500, body: { error: 'internal' } },
      ],
      ...ASIDE(),
    });
    const p = new AppsPage();
    p.start();
    await vi.waitFor(() => expect(p.status).toBe('failed'));
    expect(p.failure).toBe('That didn’t work. Please try again.');
    // The card stays until the answer, its button busy.
    const again = p.retry();
    expect(p.status).toBe('failed');
    expect(p.retrying).toBe(true);
    await again;
    expect(p.retrying).toBe(false);
    expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'wiki', 'notes']);
    await p.load();
    expect(ui.toast).toMatchObject({ error: true, text: 'The list couldn’t be updated.' });
    expect(p.rows).toHaveLength(3);
  });

  it('counts the people of the user list, open invitations included, and shows the hub’s update', async () => {
    const { p } = await list();
    await vi.waitFor(() => expect(p.peopleCount).toBe(3));
    expect(p.rows.map((a) => p.usersOf(a))).toEqual([2, 0, 1]);
    await vi.waitFor(() => expect(p.hubUpdate).toBe('0.2.0'));
  });

  it('leaves out only what it could not load beside the list', async () => {
    const { p, calls } = await list({
      'GET users': [{ status: 500, body: { error: 'internal' } }],
      'GET admin/updates': [{ status: 500, body: { error: 'internal' } }],
    });
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    await tick();
    expect(p.status).toBe('ready');
    expect(p.peopleCount).toBeNull();
    // The accounts the app came with.
    expect(p.rows.map((a) => p.usersOf(a))).toEqual([3, 0, 1]);
    expect(p.hubUpdate).toBeNull();
    expect(ui.toast).toBeNull();
  });

  it('forgets what a later load beside the list did not bring, but not for a failure older than the answer', async () => {
    const failed = { status: 500, body: { error: 'internal' } };
    const late: ((reply: typeof failed) => void)[] = [];
    const slow = () => new Promise<typeof failed>((resolve) => late.push(resolve));
    const { 'GET users': [users] = [], 'GET admin/updates': [updates] = [] } = ASIDE();
    const { p } = await list({
      'GET users': [users!, failed, slow, users!],
      'GET admin/updates': [updates!, failed, slow, updates!],
    });
    const aside = () => [p.peopleCount, p.hubUpdate, ...p.rows.map((a) => p.usersOf(a))];
    await vi.waitFor(() => expect(aside()).toEqual([3, '0.2.0', 2, 0, 1]));
    p.reload();
    // The accounts the apps came with, as after a first load that failed.
    await vi.waitFor(() => expect(aside()).toEqual([null, null, 3, 0, 1]));
    p.reload();
    p.reload();
    await vi.waitFor(() => expect(aside()).toEqual([3, '0.2.0', 2, 0, 1]));
    expect(late).toHaveLength(2);
    for (const answer of late) answer(failed);
    await tick();
    expect(aside()).toEqual([3, '0.2.0', 2, 0, 1]);
  });

  it('shows no update of the hub while it is up to date', async () => {
    const { p, calls } = await list({ 'GET admin/updates': [{ body: updatesView({ items: [HUB] }) }] });
    await vi.waitFor(() => expect(calls.map((c) => c.path)).toContain('admin/updates'));
    await tick();
    expect(p.hubUpdate).toBeNull();
  });

  it('loads again when the connection returns, a failed list with its card', async () => {
    const failed = { status: 500, body: { error: 'internal' } };
    const { calls } = mockApi({
      'GET admin/apps': [failed, { body: { apps: APPS } }, { body: { apps: APPS.slice(1) } }],
      ...ASIDE(),
    });
    const p = new AppsPage();
    p.start();
    await vi.waitFor(() => expect(p.status).toBe('failed'));
    p.reload();
    expect(p.retrying).toBe(true);
    await vi.waitFor(() => expect(p.status).toBe('ready'));
    expect(p.retrying).toBe(false);
    p.reload();
    await vi.waitFor(() => expect(p.rows.map((a) => a.slug)).toEqual(['wiki', 'notes']));
    expect(calls.filter((c) => c.path === 'users')).toHaveLength(3);
    // Gone: nothing more.
    p.dispose();
    p.reload();
    void p.retry();
    expect(loads(calls)).toBe(3);
  });

  it('tries once more when the connection returns during “Try again” and that try fails', async () => {
    let answer: (reply: { status: number; body: unknown }) => void = () => {};
    const failed = { status: 500, body: { error: 'internal' } };
    const { calls } = mockApi({
      'GET admin/apps': [failed, () => new Promise((r) => (answer = r)), { body: { apps: APPS } }],
      ...ASIDE(),
    });
    const p = new AppsPage();
    p.start();
    await vi.waitFor(() => expect(p.status).toBe('failed'));
    const again = p.retry();
    void p.retry();
    p.reload();
    await tick();
    expect(loads(calls)).toBe(2);
    answer(failed);
    await again;
    expect(p.status).toBe('ready');
    expect(loads(calls)).toBe(3);
  });

  it('moves an app and sends the whole order, announcing the new position', async () => {
    const { p, calls } = await list({ 'PATCH admin/apps': [{ body: { apps: APPS } }, { body: { apps: APPS } }] });
    p.move('notes', -1);
    expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'notes', 'wiki']);
    expect(p.moved).toBe('Notes moved to position 2 of 3');
    p.move('notes', -1);
    // Beyond the ends nothing happens.
    p.move('notes', -1);
    p.move('wiki', 1);
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2));
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([
      { order: ['mail', 'notes', 'wiki'] },
      { order: ['notes', 'mail', 'wiki'] },
    ]);
    expect(calls.map((c) => c.method)).not.toContain('POST');
  });

  it('lights up the moved app for a moment', async () => {
    const { p } = await list({ 'PATCH admin/apps': [{ body: { apps: APPS } }, { body: { apps: APPS } }] });
    vi.useFakeTimers();
    try {
      p.move('notes', -1);
      expect(p.lit).toBe('notes');
      vi.advanceTimersByTime(1000);
      // The next move lights up its own app, for its own time.
      p.move('mail', 1);
      vi.advanceTimersByTime(1399);
      expect(p.lit).toBe('mail');
      vi.advanceTimersByTime(1);
      expect(p.lit).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reloads the list when the apps changed meanwhile (422) or the order failed', async () => {
    const { p, calls } = await list({
      'PATCH admin/apps': [
        { status: 422, body: { error: 'invalid', fields: { order: { code: 'invalid' } } } },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    p.move('wiki', -1);
    expect(p.moved).toBe('wiki moved to position 1 of 3');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The apps changed in the meantime. The list was updated.'));
    // It did not stay there: nothing to announce any more.
    expect(p.moved).toBe('');
    await vi.waitFor(() => expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'wiki', 'notes']));
    p.move('wiki', -1);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The order wasn’t saved. Please try again.'));
    await vi.waitFor(() => expect(loads(calls)).toBe(3));
  });

  it('reconciles a failed order only after the queued writes settled', async () => {
    let fail: (a: { status: number; body: unknown }) => void = () => {};
    let pass: (a: { body: unknown }) => void = () => {};
    const final = [APPS[2], APPS[0], APPS[1]].filter((a) => a !== undefined);
    const { p, calls } = await list({
      'PATCH admin/apps': [() => new Promise((r) => (fail = r)), () => new Promise((r) => (pass = r))],
      'GET admin/apps': [{ body: { apps: APPS } }, { body: { apps: final } }],
    });
    p.move('notes', -1);
    p.move('notes', -1);
    fail({ status: 500, body: { error: 'internal' } });
    await tick();
    // The second write is still queued: no reload yet, nor when the connection returns.
    p.reload();
    expect(loads(calls)).toBe(1);
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2));
    pass({ body: { apps: final } });
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
    await vi.waitFor(() => expect(p.rows.map((a) => a.slug)).toEqual(['notes', 'mail', 'wiki']));
  });

  it('checks the form before sending and adds the app with its pairing code', async () => {
    const created = pendingApp('2026-10-26T12:15:00Z', { slug: 'chat' });
    const { p, calls } = await list({ 'POST admin/apps': [{ status: 201, body: { app: created, pairing: PAIRING } }] });
    p.openAdd();
    await p.submitAdd();
    expect(p.add).toMatchObject({ slugErr: 'required', urlErr: 'required' });
    p.setSlug('Chat');
    expect(p.add).toMatchObject({ slug: 'chat', slugErr: null, urlErr: 'required' });
    p.setInternal(' http://chat.internal:4000 ');
    // Typed like the path in the hint.
    p.setSlug(' /chat/ ');
    await p.submitAdd();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      slug: 'chat',
      internal_url: 'http://chat.internal:4000',
    });
    expect(p.add).toBeNull();
    expect(p.shown).toEqual({ slug: 'chat', name: 'chat', pairing: PAIRING, copied: false });
    expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'wiki', 'notes', 'chat']);
    expect(ui.toast).toMatchObject({ text: 'App /chat/ added', icon: 'ti-plus' });
    // Nothing of the code in what is announced or stays.
    expect(ui.toast?.text).not.toContain(PAIRING.code);
    p.closeShown();
    expect(p.shown).toBeNull();
  });

  it('takes no address with a slash inside, however many there are', async () => {
    const { p, calls } = await list();
    p.openAdd();
    p.setInternal('http://chat.internal:4000');
    for (const slug of ['chat/app', '/chat//app/', `a${'/'.repeat(200_000)}a`]) {
      p.setSlug(slug);
      await p.submitAdd();
      expect(p.add).toMatchObject({ slug, busy: false, slugErr: 'invalid', urlErr: null });
    }
    p.setSlug('//');
    await p.submitAdd();
    expect(p.add).toMatchObject({ slugErr: 'required' });
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('names a taken address beside an error that keeps the form from being sent', async () => {
    const { p, calls } = await list();
    p.openAdd();
    p.setSlug('mail');
    p.setInternal('chat.internal:4000');
    await p.submitAdd();
    expect(p.add).toMatchObject({ busy: false, slugErr: 'taken', urlErr: 'invalid' });
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('shows the code of a form closed meanwhile, before one opened since', async () => {
    let answer: (reply: { status: number; body: unknown }) => void = () => {};
    const { p } = await list({ 'POST admin/apps': [() => new Promise((r) => (answer = r))] });
    p.openAdd();
    p.setSlug('chat');
    p.setInternal('http://chat.internal:4000');
    const sent = p.submitAdd();
    expect(p.add?.busy).toBe(true);
    // Sent once.
    await p.submitAdd();
    p.closeAdd();
    p.openAdd();
    p.setSlug('files');
    answer({
      status: 201,
      body: { app: pendingApp('2026-10-26T12:15:00Z', { slug: 'chat' }), pairing: PAIRING },
    });
    await sent;
    expect(p.shown?.slug).toBe('chat');
    expect(p.add).toMatchObject({ slug: 'files', busy: false });
    // Leaving the page forgets the code.
    p.dispose();
    expect(p.shown).toBeNull();
  });

  it('shows the server’s field errors at the fields', async () => {
    const { p } = await list({
      'POST admin/apps': [
        { status: 422, body: { error: 'invalid', fields: { slug: { code: 'taken' } } } },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    p.openAdd();
    p.setSlug('mail2');
    p.setInternal('http://mail2.internal');
    await p.submitAdd();
    expect(p.add).toMatchObject({ busy: false, slugErr: 'taken', urlErr: null });
    p.setSlug('mail3');
    await p.submitAdd();
    expect(p.add).toMatchObject({ busy: false, slugErr: null });
    expect(ui.toast).toMatchObject({ error: true, text: 'That didn’t work. Please try again.' });
  });

  it('copies the pairing code', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { p } = await list();
    p.shown = { slug: 'wiki', name: 'wiki', pairing: PAIRING, copied: false };
    await p.copyShown();
    expect(ui.toast).toMatchObject({ text: 'Pairing code copied', icon: 'ti-copy' });
    expect(writeText).toHaveBeenCalledWith(PAIRING.code);
    expect(p.shown.copied).toBe(true);
  });

  it('does not claim to have copied the pairing code when it did not', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    const { p } = await list();
    p.shown = { slug: 'wiki', name: 'wiki', pairing: PAIRING, copied: false };
    await p.copyShown();
    expect(ui.toast?.error).toBe(true);
    expect(p.shown.copied).toBe(false);
  });

  it('switches an app off after confirmation and on at once', async () => {
    const { p, calls } = await list({
      'PATCH admin/apps/mail': [{ body: { app: disabledApp() } }, { body: { app: pairedApp() } }],
    });
    p.setEnabled('mail', false);
    expect(ui.confirm).toMatchObject({
      title: 'Switch off Mail?',
      ok: 'Switch off',
      icon: 'ti-eye-off',
      danger: true,
    });
    expect(ui.confirm?.text).toMatch(/^Mail disappears from the start page/);
    expect(p.switching).toEqual([]);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
    // Cancelling changes nothing.
    ui.confirmCancel();
    expect(p.rows[0]?.enabled).toBe(true);
    p.setEnabled('mail', false);
    ui.confirmOk();
    expect(p.switching).toEqual(['mail']);
    // The question stays, busy, until the answer.
    expect(ui.confirm).not.toBeNull();
    expect(ui.confirmBusy).toBe(true);
    await vi.waitFor(() => expect(p.rows[0]?.enabled).toBe(false));
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(p.switching).toEqual([]);
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', path: 'admin/apps/mail', body: { enabled: false } });
    expect(ui.toast).toMatchObject({ text: 'Mail switched off', icon: 'ti-eye-off' });
    // On: no question.
    p.setEnabled('mail', true);
    expect(ui.confirm).toBeNull();
    await vi.waitFor(() => expect(p.rows[0]?.enabled).toBe(true));
    expect(calls.at(-1)).toMatchObject({ body: { enabled: true } });
    expect(ui.toast).toMatchObject({ text: 'Mail switched on', icon: 'ti-eye' });
    expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'wiki', 'notes']);
  });

  it('names the entries that disappear with an app, in both languages', async () => {
    const { p } = await list({ 'GET admin/apps': [{ body: { apps: [entriesApp()] } }] });
    p.setEnabled('webmail', false);
    expect(ui.confirm?.text).toMatch(/^Webmail, with Mail, Calendar, and Contacts, disappears from the start page/);
    ui.confirmCancel();
    prefs.set({ lang: 'de' });
    p.setEnabled('webmail', false);
    expect(ui.confirm?.text).toMatch(/^Webmail mit Mail, Kalender und Kontakte verschwindet von der Startseite/);
  });

  it('keeps a switch against a list load that predates it, with the delivery it returns', async () => {
    let answer: (reply: { body: unknown }) => void = () => {};
    const late = new Promise<{ body: unknown }>((resolve) => (answer = resolve));
    const { p, calls } = await list({
      'GET admin/apps': [
        { body: { apps: APPS } },
        () => late,
        { body: { apps: [pairedApp(), pendingApp(), offlineApp({ enabled: false })] } },
      ],
      'PATCH admin/apps/notes': [
        { body: { app: offlineApp({ enabled: false, disabled_at: '2026-10-26T11:00:00Z' }) } },
      ],
      'PATCH admin/apps/mail': [{ body: { app: pairedApp() } }],
    });
    void p.load();
    p.setEnabled('notes', false);
    ui.confirmOk();
    await vi.waitFor(() => expect(p.rows.find((a) => a.slug === 'notes')?.enabled).toBe(false));
    answer({ body: { apps: APPS } });
    await tick();
    await tick();
    expect(p.rows.find((a) => a.slug === 'notes')?.enabled).toBe(false);
    // The discarded load is replaced by one after the switch.
    expect(loads(calls)).toBe(3);
    // Switching on returns the reset delivery: no stale warning in the row.
    p.rows = p.rows.map((a) => (a.slug === 'mail' ? disabledApp() : a));
    p.setEnabled('mail', true);
    await vi.waitFor(() => expect(p.rows[0]?.enabled).toBe(true));
    expect(p.rows[0]?.events.failing_since).toBeNull();
  });

  it('replaces a load a switch discarded only once the queued order writes settled', async () => {
    let answerLoad: (reply: { body: unknown }) => void = () => {};
    const late = new Promise<{ body: unknown }>((resolve) => (answerLoad = resolve));
    let answerOrder: (reply: { body: unknown }) => void = () => {};
    const order = new Promise<{ body: unknown }>((resolve) => (answerOrder = resolve));
    const moved = [pairedApp(), offlineApp({ enabled: false }), pendingApp()];
    const { p, calls } = await list({
      'GET admin/apps': [{ body: { apps: APPS } }, () => late, { body: { apps: moved } }],
      'PATCH admin/apps': [() => order],
      'PATCH admin/apps/notes': [{ body: { app: offlineApp({ enabled: false }) } }],
    });
    void p.load();
    p.move('notes', -1);
    p.setEnabled('notes', false);
    ui.confirmOk();
    await vi.waitFor(() => expect(p.rows.find((a) => a.slug === 'notes')?.enabled).toBe(false));
    answerLoad({ body: { apps: APPS } });
    await tick();
    expect(loads(calls)).toBe(2);
    expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'notes', 'wiki']);
    answerOrder({ body: { apps: moved } });
    await vi.waitFor(() => expect(loads(calls)).toBe(3));
    await vi.waitFor(() => expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'notes', 'wiki']));
    expect(p.rows.find((a) => a.slug === 'notes')?.enabled).toBe(false);
  });

  it('reloads after a failed switch only once the queued order writes settled', async () => {
    let answer: (reply: { body: unknown }) => void = () => {};
    const order = new Promise<{ body: unknown }>((resolve) => (answer = resolve));
    const { p, calls } = await list({
      'PATCH admin/apps': [() => order],
      'PATCH admin/apps/mail': [{ status: 500, body: { error: 'internal' } }],
    });
    p.move('notes', -1);
    p.setEnabled('mail', false);
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The app wasn’t switched. Please try again.'));
    expect(loads(calls)).toBe(1);
    answer({ body: { apps: APPS } });
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
  });

  it('reloads the list when switching fails', async () => {
    const { p, calls } = await list({ 'PATCH admin/apps/notes': [{ status: 500, body: { error: 'internal' } }] });
    p.setEnabled('notes', false);
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The app wasn’t switched. Please try again.'));
    await vi.waitFor(() => expect(calls.at(-1)).toMatchObject({ method: 'GET', path: 'admin/apps' }));
    expect(p.rows.find((a) => a.slug === 'notes')?.enabled).toBe(true);
  });

  it('reloads the account when the role was lost', async () => {
    const refresh = vi.spyOn(session, 'refreshUser').mockResolvedValue();
    mockApi({ 'GET admin/apps': [{ status: 403, body: { error: 'forbidden' } }], ...ASIDE() });
    const p = new AppsPage();
    p.start();
    await vi.waitFor(() => expect(p.status).toBe('failed'));
    expect(refresh).toHaveBeenCalled();
  });
});

describe('Administration › Apps › an app', () => {
  const leave = vi.fn();

  afterEach(() => leave.mockClear());

  async function app(routes: Parameters<typeof mockApi>[0], slug = 'mail') {
    const api = mockApi(routes);
    const p = new AppPage(slug, { leave });
    p.start();
    await vi.waitFor(() => expect(p.status).not.toBe('loading'));
    await tick();
    return { p, ...api };
  }

  const USERS = {
    users: [
      { id: 'u1', status: 'active', name: 'Alex Example', email: 'alex@example.com', role: 'admin', app_role: 'admin' },
      { id: 'u2', status: 'locked', name: null, email: 'sam@example.com', role: 'user', app_role: null },
    ],
    invites: [{ id: 'i1', status: 'invited', name: null, email: 'kim@example.com', role: 'user', app_role: 'user' }],
  };

  it('loads a paired app with who has access; a pending one without', async () => {
    const { p, calls } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
    });
    expect(p.app?.slug).toBe('mail');
    expect(p.users.map((u) => u.id)).toEqual(['u1', 'u2', 'i1']);
    expect(p.usersStatus).toBe('ready');
    const pending = await app({ 'GET admin/apps/wiki': [{ body: { app: pendingApp() } }] }, 'wiki');
    expect(pending.p.status).toBe('ready');
    expect(pending.calls.map((c) => c.path)).toEqual(['admin/apps/wiki']);
    expect(calls.map((c) => c.path)).toEqual(['admin/apps/mail', 'admin/apps/mail/users']);
  });

  it('says "not found" for an unknown app and keeps a failed users list retryable', async () => {
    const gone = await app({ 'GET admin/apps/nope': [{ status: 404, body: { error: 'not_found' } }] }, 'nope');
    expect(gone.p.status).toBe('gone');
    const { p } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ status: 500, body: { error: 'internal' } }, { body: USERS }],
    });
    expect(p.usersStatus).toBe('failed');
    await p.loadUsers();
    expect(p.usersStatus).toBe('ready');
  });

  it('makes a new pairing code and shows it once', async () => {
    const { p, calls } = await app(
      {
        'GET admin/apps/wiki': [{ body: { app: pendingApp() } }],
        'POST admin/apps/wiki/pairing-code': [{ body: { app: pendingApp('2026-10-26T12:15:00Z'), pairing: PAIRING } }],
      },
      'wiki',
    );
    await p.newCode();
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: 'admin/apps/wiki/pairing-code' });
    expect(p.pairing).toEqual(PAIRING);
    expect(p.app?.pairing?.expires_at).toBe('2026-10-26T12:15:00Z');
    p.closeCode();
    expect(p.pairing).toBeNull();
  });

  it('saves the access default at once and goes back on an error', async () => {
    const { p, calls } = await app({
      // After the failure the page loads the app again: the server still has "selected".
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
      'GET admin/apps/mail/users': [{ body: USERS }, { body: USERS }],
      'PATCH admin/apps/mail': [
        { body: { app: pairedApp({ access_default: 'selected' }) } },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    p.setDefault('selected');
    expect(p.app?.access_default).toBe('selected');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ access_default: 'selected' });
    p.setDefault('all');
    expect(p.app?.access_default).toBe('all');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The default wasn’t saved. Please try again.'));
    await vi.waitFor(() => expect(calls.filter((c) => c.path === 'admin/apps/mail')).toHaveLength(4));
    expect(p.app?.access_default).toBe('selected');
  });

  it('shows the latest default even when an earlier save of it fails', async () => {
    let first: (a: { status: number; body: unknown }) => void = () => {};
    const { p } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
      'GET admin/apps/mail/users': [{ body: USERS }, { body: USERS }],
      'PATCH admin/apps/mail': [
        () => new Promise((r) => (first = r)),
        { body: { app: pairedApp({ access_default: 'all' }) } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
    });
    p.setDefault('selected');
    p.setDefault('all');
    p.setDefault('selected');
    first({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    await tick();
    expect(p.app?.access_default).toBe('selected');
  });

  it('reloads after a failed default save only once the queued saves settled', async () => {
    let first: (a: { status: number; body: unknown }) => void = () => {};
    let last: (a: { body: unknown }) => void = () => {};
    const { p, calls } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
      'GET admin/apps/mail/users': [{ body: USERS }, { body: USERS }],
      'PATCH admin/apps/mail': [
        () => new Promise((r) => (first = r)),
        { body: { app: pairedApp({ access_default: 'all' }) } },
        () => new Promise((r) => (last = r)),
      ],
    });
    const gets = () => calls.filter((c) => c.method === 'GET' && c.path === 'admin/apps/mail').length;
    p.setDefault('selected');
    p.setDefault('all');
    p.setDefault('selected');
    first({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(3));
    // The last save is still on its way: no reload yet.
    expect(gets()).toBe(1);
    last({ body: { app: pairedApp({ access_default: 'selected' }) } });
    await vi.waitFor(() => expect(gets()).toBe(2));
    await tick();
    expect(p.app?.access_default).toBe('selected');
  });

  it('waits for a pending default save before reloading after a failed new code', async () => {
    let save: (a: { body: unknown }) => void = () => {};
    const { p, calls } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
      'GET admin/apps/mail/users': [{ body: USERS }, { body: USERS }],
      'PATCH admin/apps/mail': [() => new Promise((r) => (save = r))],
      'POST admin/apps/mail/pairing-code': [{ status: 500, body: { error: 'internal' } }],
    });
    const gets = () => calls.filter((c) => c.method === 'GET' && c.path === 'admin/apps/mail').length;
    p.setDefault('selected');
    await p.newCode();
    expect(ui.toast).toMatchObject({ error: true });
    // The save is still on its way: a reload now could read the old default and overwrite the saved one.
    expect(gets()).toBe(1);
    save({ body: { app: pairedApp({ access_default: 'selected' }) } });
    await vi.waitFor(() => expect(gets()).toBe(2));
    await tick();
    expect(p.app?.access_default).toBe('selected');
  });

  it('keeps a default chosen while a new pairing code was on its way', async () => {
    let code: (a: { body: unknown }) => void = () => {};
    const { p } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
      'POST admin/apps/mail/pairing-code': [() => new Promise((r) => (code = r))],
      'PATCH admin/apps/mail': [{ body: { app: pairedApp({ access_default: 'selected' }) } }],
    });
    const asked = p.newCode();
    p.setDefault('selected');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    // The code's response was made before the save: it still names the old default.
    code({ body: { app: pairedApp({ pairing: { expires_at: PAIRING.expires_at } }), pairing: PAIRING } });
    await asked;
    expect(p.pairing).toEqual(PAIRING);
    expect(p.app?.pairing?.expires_at).toBe(PAIRING.expires_at);
    expect(p.app?.access_default).toBe('selected');
  });

  it('keeps a default saved before a slower new pairing code answers', async () => {
    let code: (a: { body: unknown }) => void = () => {};
    const { p } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
      'PATCH admin/apps/mail': [{ body: { app: pairedApp({ access_default: 'selected' }) } }],
      'POST admin/apps/mail/pairing-code': [() => new Promise((r) => (code = r))],
    });
    p.setDefault('selected');
    const asked = p.newCode();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    code({ body: { app: pairedApp(), pairing: PAIRING } });
    await asked;
    expect(p.app?.access_default).toBe('selected');
  });

  it('drops a load that started before a default change', async () => {
    let late: (a: { body: unknown }) => void = () => {};
    const { p } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }, () => new Promise((r) => (late = r))],
      'GET admin/apps/mail/users': [{ body: USERS }, { body: USERS }],
      'PATCH admin/apps/mail': [{ body: { app: pairedApp({ access_default: 'selected' }) } }],
    });
    void p.load();
    p.setDefault('selected');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    late({ body: { app: pairedApp() } });
    await tick();
    expect(p.app?.access_default).toBe('selected');
  });

  it('switches the app off after confirmation and on again', async () => {
    const { p, calls } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }, { body: { app: disabledApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }, { body: USERS }],
      'PATCH admin/apps/mail': [
        { body: { app: disabledApp() } },
        { status: 500, body: { error: 'internal' } },
        { body: { app: pairedApp() } },
      ],
    });
    p.setEnabled(false);
    expect(p.busy).toBe(false);
    expect(ui.confirm).toMatchObject({ title: 'Switch off Mail?' });
    ui.confirmOk();
    expect(p.busy).toBe(true);
    await vi.waitFor(() => expect(p.app?.enabled).toBe(false));
    expect(p.busy).toBe(false);
    expect(p.app?.disabled_at).toBe('2026-10-26T11:00:00Z');
    expect(p.app?.events.pending).toBe(2);
    // A failure says so and loads the app again.
    p.setEnabled(true);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The app wasn’t switched. Please try again.'));
    await vi.waitFor(() => expect(calls.at(-1)?.path).toBe('admin/apps/mail/users'));
    expect(p.app?.enabled).toBe(false);
    p.setEnabled(true);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Mail switched on'));
    expect(p.app?.enabled).toBe(true);
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([
      { enabled: false },
      { enabled: true },
      { enabled: true },
    ]);
  });

  it('keeps the switch against a default save and a load that predate it', async () => {
    let answerSave: (reply: { body: unknown }) => void = () => {};
    const save = new Promise<{ body: unknown }>((resolve) => (answerSave = resolve));
    let answerLoad: (reply: { body: unknown }) => void = () => {};
    const load = new Promise<{ body: unknown }>((resolve) => (answerLoad = resolve));
    const { p, calls } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        () => load,
        { body: { app: disabledApp({ access_default: 'selected' }) } },
      ],
      'GET admin/apps/mail/users': [{ body: USERS }, { body: USERS }],
      'PATCH admin/apps/mail': [() => save, { body: { app: disabledApp({ access_default: 'selected' }) } }],
    });
    p.setDefault('selected');
    void p.load();
    p.setEnabled(false);
    ui.confirmOk();
    // The switch has its own request: it answers first, then the default save and the load that predate it.
    await vi.waitFor(() => expect(p.app?.enabled).toBe(false));
    answerSave({ body: { app: pairedApp({ access_default: 'selected' }) } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    answerLoad({ body: { app: pairedApp() } });
    await tick();
    await tick();
    expect(p.app?.enabled).toBe(false);
    expect(p.app?.access_default).toBe('selected');
    // The discarded load is replaced once the default save has settled.
    await vi.waitFor(() =>
      expect(calls.filter((c) => c.path === 'admin/apps/mail' && c.method === 'GET')).toHaveLength(3),
    );
    expect(p.app?.enabled).toBe(false);
  });

  it('removes the app after confirmation and leaves the page', async () => {
    const { p, calls } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
      'DELETE admin/apps/mail': [{ status: 204 }],
    });
    p.remove();
    expect(ui.confirm).toMatchObject({ title: 'Remove Mail?', ok: 'Remove app', danger: true });
    ui.confirmOk();
    await vi.waitFor(() => expect(leave).toHaveBeenCalled());
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: 'admin/apps/mail' });
    expect(ui.toast?.text).toBe('Mail removed');
  });

  it('treats an app removed meanwhile as removed, and a failure as not', async () => {
    const gone = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }],
      'DELETE admin/apps/mail': [{ status: 404, body: { error: 'not_found' } }],
    });
    gone.p.remove();
    ui.confirmOk();
    await vi.waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
    const { p } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }, { body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [{ body: USERS }, { body: USERS }],
      'DELETE admin/apps/mail': [{ status: 500, body: { error: 'internal' } }],
    });
    p.remove();
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The app wasn’t removed. Please try again.'));
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('shows "not found" when the app goes while acting on it', async () => {
    const { p } = await app(
      {
        'GET admin/apps/wiki': [{ body: { app: pendingApp() } }],
        'POST admin/apps/wiki/pairing-code': [{ status: 404, body: { error: 'not_found' } }],
      },
      'wiki',
    );
    await p.newCode();
    expect(p.status).toBe('gone');
    expect(ui.toast?.text).toBe('This app no longer exists.');
  });
});
