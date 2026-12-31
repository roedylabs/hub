import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppPage, AppsPage, internalUrlError, slugError, slugErrorText } from '#lib/admin-apps.svelte.ts';
import { updatesBadge } from '#lib/admin-updates.svelte.ts';
import { ASIDE_WAIT_MS } from '#lib/load.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { ASKED, mockApi, type Call } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { network, ui } from '@roedy/ui';
import { APP_USERS, disabledApp, entriesApp, offlineApp, pairedApp, PAIRING, pendingApp } from '#lib/test/apps.ts';
import { LICENSES } from '#lib/test/licenses.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { HUB, MAIL_BEHIND, updatesView } from '#lib/test/updates.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const FAILED = { status: 500, body: { error: 'internal' } };
/** An answer that waits for `answer`. */
function later() {
  let answer: (reply: { status?: number; body?: unknown }) => void = () => {};
  const reply = new Promise<{ status?: number; body?: unknown }>((resolve) => (answer = resolve));
  return { reply: () => reply, answer: (r: { status?: number; body?: unknown }) => answer(r) };
}
const APPS = [pairedApp(), pendingApp(), offlineApp()];

beforeEach(() => {
  signIn('admin');
});

afterEach(() => {
  resetSignedIn();
  updatesBadge.count = 0;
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

/** The latest switch among the calls. */
const switched = (calls: Call[]) => calls.findLast((c) => c.method === 'PATCH');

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

  it('shows no update found before the check or the app was switched off', async () => {
    const update = { latest: '1.5.0', notes_url: null };
    const apps = [pairedApp({ update }), disabledApp({ update })];
    const hub = [{ ...HUB, latest: '0.2.0', available: true }];
    const failed = { status: 500, body: { error: 'internal' } };
    const { p, calls } = await list({
      'GET admin/apps': Array.from({ length: 4 }, () => ({ body: { apps } })),
      'GET admin/updates': [
        failed,
        { body: updatesView({ items: hub, enabled: false, next_at: null }) },
        failed,
        { body: updatesView({ items: hub }) },
      ],
    });
    const updates = () => [p.hubUpdate, ...p.rows.map((a) => p.updateOf(a))];
    // While it is unknown whether the check is on, what the list says about its apps counts.
    expect(updates()).toEqual([null, '1.5.0', null]);
    p.reload();
    await vi.waitFor(() => expect(updates()).toEqual([null, null, null]));
    // As far as is known, it stays off until an answer says otherwise.
    p.reload();
    await vi.waitFor(() => expect(calls.filter((c) => c.path === 'admin/updates')).toHaveLength(3));
    await tick();
    expect(updates()).toEqual([null, null, null]);
    p.reload();
    await vi.waitFor(() => expect(updates()).toEqual(['0.2.0', '1.5.0', null]));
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

  it('does not drop the first load when its own answer brings the connection back: only what fails loads again', async () => {
    const [apps, users, updates] = [later(), later(), later()];
    const { 'GET users': [people] = [], 'GET admin/updates': [versions] = [] } = ASIDE();
    const { calls } = mockApi({
      'GET admin/apps': [apps.reply],
      'GET users': [users.reply, people!],
      'GET admin/updates': [updates.reply],
    });
    const p = new AppsPage();
    p.start();
    p.reload();
    await tick();
    const paths = () => calls.map((c) => c.path).sort();
    expect(paths()).toEqual(['admin/apps', 'admin/updates', 'users']);
    apps.answer({ body: { apps: APPS } });
    updates.answer(versions as { body: unknown });
    users.answer(FAILED);
    await vi.waitFor(() => expect([p.status, p.peopleCount, p.hubUpdate]).toEqual(['ready', 3, '0.2.0']));
    await tick();
    expect(paths()).toEqual(['admin/apps', 'admin/updates', 'users', 'users']);
  });

  it('shows the card with its busy “Try again” while a first load that failed is sent once more', async () => {
    const [first, second] = [later(), later()];
    mockApi({ 'GET admin/apps': [first.reply, second.reply], ...ASIDE() });
    const p = new AppsPage();
    p.start();
    expect([p.status, p.retrying]).toEqual(['loading', false]);
    p.reload();
    first.answer(FAILED);
    await vi.waitFor(() => expect([p.status, p.retrying]).toEqual(['failed', true]));
    second.answer({ body: { apps: APPS } });
    await vi.waitFor(() => expect([p.status, p.retrying]).toEqual(['ready', false]));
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
    // Typed as a path, with slashes around it.
    p.setSlug(' /chat/ ');
    await p.submitAdd();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      slug: 'chat',
      internal_url: 'http://chat.internal:4000',
    });
    expect(p.add).toBeNull();
    expect(p.shown).toEqual({ slug: 'chat', name: 'chat', pairing: PAIRING, copied: false });
    expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'wiki', 'notes', 'chat']);
    expect(ui.toast).toMatchObject({ text: 'App /chat added', icon: 'ti-plus' });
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

  it('shows an app that was added although only the answer got lost; the form stays as it is, or closed', async () => {
    const added = [...APPS, pendingApp('2026-10-26T12:15:00Z', { slug: 'chat' })];
    for (const closed of [false, true]) {
      const { p, calls } = await list({
        'GET admin/apps': [{ body: { apps: APPS } }, { body: { apps: added } }],
        'POST admin/apps': [() => Promise.reject(new TypeError('Failed to fetch'))],
        [ASKED]: [{ body: {} }],
      });
      p.openAdd();
      p.setSlug('chat');
      p.setInternal('http://chat.internal:4000');
      const form = { ...p.add };
      const sent = p.submitAdd();
      if (closed) p.closeAdd();
      await sent;
      expect(ui.toast).toMatchObject({ error: true, text: 'That didn’t work. Please try again.' });
      await vi.waitFor(() => expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'wiki', 'notes', 'chat']));
      expect(p.add).toEqual(closed ? null : form);
      await tick();
      expect(loads(calls)).toBe(2);
    }
  });

  it('loads nothing more for that once the page is left', async () => {
    const { p, calls } = await list({
      'POST admin/apps': [() => Promise.reject(new TypeError('Failed to fetch'))],
      [ASKED]: [{ body: {} }],
    });
    p.openAdd();
    p.setSlug('chat');
    p.setInternal('http://chat.internal:4000');
    const sent = p.submitAdd();
    p.dispose();
    await sent;
    await tick();
    expect(loads(calls)).toBe(1);
  });

  it('leaves that to the return of a lost connection, and says so once', async () => {
    const { p, calls } = await list({ 'POST admin/apps': [() => Promise.reject(new TypeError('Failed to fetch'))] });
    p.openAdd();
    p.setSlug('chat');
    p.setInternal('http://chat.internal:4000');
    await p.submitAdd();
    const said = ui.toast;
    expect(said).toMatchObject({ error: true, text: 'No connection. Please try again.' });
    await tick();
    expect(ui.toast).toBe(said);
    expect(p.add).toMatchObject({ slug: 'chat', busy: false });
    expect(loads(calls)).toBe(1);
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
    expect(switched(calls)).toMatchObject({ path: 'admin/apps/mail', body: { enabled: false } });
    expect(ui.toast).toMatchObject({ text: 'Mail switched off', icon: 'ti-eye-off' });
    // On: no question.
    p.setEnabled('mail', true);
    expect(ui.confirm).toBeNull();
    await vi.waitFor(() => expect(p.rows[0]?.enabled).toBe(true));
    expect(switched(calls)).toMatchObject({ body: { enabled: true } });
    expect(ui.toast).toMatchObject({ text: 'Mail switched on', icon: 'ti-eye' });
    expect(p.rows.map((a) => a.slug)).toEqual(['mail', 'wiki', 'notes']);
  });

  it('has the number next to "Updates" follow a switch, unless it failed', async () => {
    let enabled = true;
    const answer = (on: boolean) => () => {
      enabled = on;
      return { body: { app: on ? pairedApp() : disabledApp() } };
    };
    const { p } = await list({
      'GET admin/apps': Array.from({ length: 3 }, () => () => ({
        body: { apps: [enabled ? pairedApp() : disabledApp()] },
      })),
      'GET admin/updates': Array.from({ length: 5 }, () => () => ({
        body: updatesView({ items: [HUB, { ...MAIL_BEHIND, enabled }] }),
      })),
      'PATCH admin/apps/mail': [answer(false), { status: 500, body: { error: 'internal' } }, answer(true)],
    });
    updatesBadge.count = 1;
    p.setEnabled('mail', false);
    ui.confirmOk();
    await vi.waitFor(() => expect(updatesBadge.count).toBe(0));
    // Not asked for after a failure: a number that no answer brings stays.
    updatesBadge.count = 7;
    p.setEnabled('mail', true);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The app wasn’t switched. Please try again.'));
    await tick();
    expect(updatesBadge.count).toBe(7);
    p.setEnabled('mail', true);
    await vi.waitFor(() => expect(updatesBadge.count).toBe(1));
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

describe.each([
  ['the list', 'GET admin/apps', () => new AppsPage()],
  ['an app', 'GET admin/apps/mail', () => new AppPage('mail', { leave: () => {} })],
])('Administration › Apps, a failed load: %s', (_page, route, open) => {
  afterEach(() => network.simulate(false));

  it('says why as it is by now: in another language, and with the connection back', async () => {
    mockApi({ [route]: [FAILED], ...ASIDE() });
    const p = open();
    expect(p.failure).toBe('');
    network.simulate(true);
    p.start();
    await vi.waitFor(() => expect(p.status).toBe('failed'));
    expect(p.failure).toBe('No connection. Please try again.');
    prefs.set({ lang: 'de' });
    expect(p.failure).toBe('Keine Verbindung. Bitte versuchen Sie es erneut.');
    // The hub is there again, but this page has not loaded yet.
    network.simulate(false);
    expect(p.failure).toBe('Das hat nicht geklappt. Bitte versuchen Sie es erneut.');
    prefs.set({ lang: 'en' });
    expect(p.failure).toBe('That didn’t work. Please try again.');
    p.dispose();
  });
});

describe('Administration › Apps › an app', () => {
  const leave = vi.fn();

  afterEach(() => {
    vi.useRealTimers();
    leave.mockClear();
  });

  /** What the page loads beside the app: who has access, and the versions with a newer one of Mail. */
  const BESIDE = (slug: string) => ({
    [`GET admin/apps/${slug}/users`]: Array.from({ length: 5 }, () => ({ body: APP_USERS })),
    'GET admin/updates': Array.from({ length: 5 }, () => ({ body: updatesView({ items: [HUB, MAIL_BEHIND] }) })),
  });

  function start(routes: Parameters<typeof mockApi>[0], slug = 'mail') {
    const api = mockApi({ ...BESIDE(slug), ...routes });
    const p = new AppPage(slug, { leave });
    p.start();
    const count = (path: string) => api.calls.filter((c) => c.method === 'GET' && c.path === path).length;
    /** The loads of the app among the calls. */
    const loads = () => count(`admin/apps/${slug}`);
    /** How often the page has asked who has access. */
    const asked = () => count(`admin/apps/${slug}/users`);
    return { p, loads, asked, ...api };
  }

  async function app(routes: Parameters<typeof mockApi>[0], slug = 'mail') {
    const started = start(routes, slug);
    await vi.waitFor(() => expect(started.p.status).not.toBe('loading'));
    await tick();
    return started;
  }

  /** An answer given by hand. */
  it('shows a paired app together with the versions and who has access, asked for after the app', async () => {
    const paired = later();
    const users = later();
    const { p, asked, calls } = start({
      'GET admin/apps/mail': [paired.reply],
      'GET admin/apps/mail/users': [users.reply],
    });
    await vi.waitFor(() => expect(p.updates.status).toBe('ready'));
    expect(asked()).toBe(0);
    paired.answer({ body: { app: pairedApp() } });
    await vi.waitFor(() => expect(asked()).toBe(1));
    await tick();
    expect(p.status).toBe('loading');
    users.answer({ body: APP_USERS });
    await vi.waitFor(() => expect(p.status).toBe('ready'));
    expect(p.app?.slug).toBe('mail');
    expect(p.people.value?.map((u) => u.id)).toEqual(['01JUSER', 'u2', 'u3', 'i1', 'i2']);
    expect(p.updates.value?.items).toHaveLength(2);
    expect(calls.map((c) => c.path).sort()).toEqual(['admin/apps/mail', 'admin/apps/mail/users', 'admin/updates']);
  });

  it('shows an app that waits for pairing at once, as well as one that is not there', async () => {
    const pending = start(
      { 'GET admin/apps/wiki': [{ body: { app: pendingApp() } }], 'GET admin/updates': [later().reply] },
      'wiki',
    );
    await vi.waitFor(() => expect(pending.p.status).toBe('ready'));
    const gone = start(
      {
        'GET admin/apps/nope': [{ status: 404, body: { error: 'not_found' } }],
        'GET admin/updates': [later().reply],
      },
      'nope',
    );
    await vi.waitFor(() => expect(gone.p.status).toBe('gone'));
    // No one has access to either yet.
    expect([pending.asked(), gone.asked()]).toEqual([0, 0]);
  });

  it('waits for who has access only so long; its answer still shows when it comes', async () => {
    vi.useFakeTimers();
    const users = later();
    const { p } = start({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [users.reply],
    });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS - 1);
    expect(p.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(1);
    expect([p.status, p.people.value, p.people.busy]).toEqual(['ready', null, true]);
    users.answer({ body: APP_USERS });
    await vi.advanceTimersByTimeAsync(0);
    expect(p.people.value).toHaveLength(5);
  });

  it('leaves out what fails beside the app, and tries it again', async () => {
    const { p } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [FAILED, { body: APP_USERS }],
      'GET admin/updates': [FAILED],
    });
    expect(p.status).toBe('ready');
    expect([p.people.status, p.people.value]).toEqual(['failed', null]);
    expect([p.updates.status, p.updates.value]).toEqual(['failed', null]);
    await p.people.load();
    expect(p.people.status).toBe('ready');
  });

  it('keeps the card of a failed load busy until "Try again" has its answer', async () => {
    const again = later();
    const { p, loads } = await app({ 'GET admin/apps/mail': [FAILED, again.reply] });
    expect(p.status).toBe('failed');
    expect(p.failure).toBe('That didn’t work. Please try again.');
    void p.retry();
    void p.retry();
    expect([p.status, p.retrying]).toEqual(['failed', true]);
    again.answer({ body: { app: pairedApp() } });
    await vi.waitFor(() => expect(p.status).toBe('ready'));
    await vi.waitFor(() => expect(p.retrying).toBe(false));
    expect(p.people.value).toHaveLength(5);
    expect(loads()).toBe(2);
  });

  it('loads everything again once the connection is back', async () => {
    const { p, loads, asked, calls } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }, { body: { app: offlineApp({ slug: 'mail' }) } }],
    });
    p.reload();
    await vi.waitFor(() => expect(p.app?.health).toBe('offline'));
    expect([loads(), asked()]).toEqual([2, 2]);
    expect(calls.filter((c) => c.path === 'admin/updates')).toHaveLength(2);
    p.dispose();
    p.reload();
    expect(loads()).toBe(2);
  });

  it('shows an app that was paired meanwhile together with who has access, too', async () => {
    const users = later();
    const { p, asked } = await app(
      {
        'GET admin/apps/wiki': [{ body: { app: pendingApp() } }, { body: { app: pairedApp({ slug: 'wiki' }) } }],
        'GET admin/apps/wiki/users': [users.reply],
      },
      'wiki',
    );
    p.reload();
    await vi.waitFor(() => expect(asked()).toBe(1));
    await tick();
    expect([p.status, p.app?.state]).toEqual(['ready', 'pending']);
    users.answer({ body: APP_USERS });
    await vi.waitFor(() => expect(p.app?.state).toBe('paired'));
    expect(p.people.value).toHaveLength(5);
  });

  it('tries a failed page again by itself, without dropping a try already on its way', async () => {
    const first = later();
    const { p, loads } = await app({
      'GET admin/apps/mail': [FAILED, first.reply, { body: { app: pairedApp() } }],
    });
    p.reload();
    expect(p.retrying).toBe(true);
    // Back once more while that try runs: it is not sent anew, only repeated if it fails.
    p.reload();
    expect(loads()).toBe(2);
    first.answer(FAILED);
    await vi.waitFor(() => expect(p.status).toBe('ready'));
    expect(loads()).toBe(3);
  });

  it('does not drop the first load when the connection returns meanwhile: it repeats what failed', async () => {
    const users = later();
    const { p, loads, asked, calls } = start({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [users.reply, { body: APP_USERS }],
    });
    await tick();
    // The app's answer showed that the hub is there again; who has access is still on its way.
    p.reload();
    expect([loads(), p.status]).toEqual([1, 'loading']);
    users.answer(FAILED);
    await vi.waitFor(() => expect(p.status).toBe('ready'));
    expect(p.people.value).toHaveLength(5);
    expect([loads(), asked()]).toEqual([1, 2]);
    // Everything there: nothing is sent again.
    const sent = calls.length;
    await tick();
    expect(calls).toHaveLength(sent);
  });

  it('repeats what fails beside the app only after the page has shown, too', async () => {
    vi.useFakeTimers();
    const [users, updates] = [later(), later()];
    const { p, loads, asked } = start({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [users.reply, { body: APP_USERS }],
      'GET admin/updates': [updates.reply, { body: updatesView({ items: [HUB, MAIL_BEHIND] }) }],
    });
    await vi.advanceTimersByTimeAsync(1);
    p.reload();
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    expect([p.status, p.people.status, p.updates.status]).toEqual(['ready', 'loading', 'loading']);
    users.answer(FAILED);
    updates.answer(FAILED);
    await vi.advanceTimersByTimeAsync(1);
    expect([p.people.status, p.updates.status]).toEqual(['ready', 'ready']);
    expect([loads(), asked()]).toEqual([1, 2]);
  });

  it('does not drop who has access while it waits for its first answer, unless an action changed it', async () => {
    vi.useFakeTimers();
    const [users, newer] = [later(), later()];
    const { p, loads, asked } = start({
      'GET admin/apps/mail': Array.from({ length: 3 }, () => ({ body: { app: pairedApp() } })),
      'GET admin/apps/mail/users': [users.reply, newer.reply],
      'PATCH admin/apps/mail': [{ body: { app: pairedApp({ access_default: 'selected' }) } }],
    });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    expect([p.status, p.people.status, asked()]).toEqual(['ready', 'loading', 1]);
    // The connection is back: the app loads again, the request on its way goes on.
    p.reload();
    await vi.advanceTimersByTimeAsync(1);
    expect([loads(), asked()]).toEqual([2, 1]);
    // The list depends on the default: what was asked before the change no longer counts.
    p.setDefault('selected');
    await vi.advanceTimersByTimeAsync(1);
    expect([loads(), asked()]).toEqual([3, 2]);
    users.answer({ body: { ...APP_USERS, invites: [] } });
    await vi.advanceTimersByTimeAsync(1);
    expect([p.people.status, p.people.value]).toEqual(['loading', null]);
    newer.answer({ body: APP_USERS });
    await vi.advanceTimersByTimeAsync(1);
    expect(p.people.value).toHaveLength(5);
  });

  it('asks anew who has access after a change, even if the connection returns before it has', async () => {
    vi.useFakeTimers();
    const [users, newer, updates, loading] = [later(), later(), later(), later()];
    const changed = { body: { app: pairedApp({ access_default: 'selected' }) } };
    const { p, loads, asked, calls } = start({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }, loading.reply, changed],
      'GET admin/apps/mail/users': [users.reply, newer.reply],
      'GET admin/updates': [updates.reply],
      'PATCH admin/apps/mail': [changed],
    });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    p.setDefault('selected');
    await vi.advanceTimersByTimeAsync(1);
    expect([loads(), asked()]).toEqual([2, 1]);
    // The app is on its way, who has access would be next: the load for the connection takes over.
    p.reload();
    await vi.advanceTimersByTimeAsync(1);
    expect([loads(), asked()]).toEqual([3, 2]);
    users.answer({ body: { ...APP_USERS, invites: [] } });
    await vi.advanceTimersByTimeAsync(1);
    expect([p.people.status, p.people.value]).toEqual(['loading', null]);
    newer.answer({ body: APP_USERS });
    // The versions do not depend on the change: the first request for them still counts.
    updates.answer({ body: updatesView({ items: [HUB, MAIL_BEHIND] }) });
    await vi.advanceTimersByTimeAsync(1);
    expect([p.people.value?.length, p.updates.status]).toEqual([5, 'ready']);
    expect(calls.filter((c) => c.path === 'admin/updates')).toHaveLength(1);
  });

  it('keeps the versions on their way when the app is tried again, by itself or with "Try again"', async () => {
    const updates = later();
    const { p, loads, calls } = start({
      'GET admin/apps/mail': [FAILED, FAILED, { body: { app: pairedApp() } }],
      'GET admin/updates': [updates.reply],
    });
    // Back while the first load runs: the app fails and is sent once more.
    p.reload();
    await vi.waitFor(() => expect(p.status).toBe('failed'));
    await vi.waitFor(() => expect(p.retrying).toBe(false));
    expect(loads()).toBe(2);
    const tried = p.retry();
    updates.answer({ body: updatesView({ items: [HUB, MAIL_BEHIND] }) });
    await tried;
    expect([p.status, p.updates.status, loads()]).toEqual(['ready', 'ready', 3]);
    expect(calls.filter((c) => c.path === 'admin/updates')).toHaveLength(1);
  });

  it('shows who has access when its first answer comes late, also after the connection returned', async () => {
    vi.useFakeTimers();
    const users = later();
    const { p, asked } = start({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }, FAILED],
      'GET admin/apps/mail/users': [users.reply, FAILED],
    });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    p.reload();
    await vi.advanceTimersByTimeAsync(1);
    users.answer({ body: APP_USERS });
    await vi.advanceTimersByTimeAsync(1);
    expect([p.people.status, p.people.value?.length, asked()]).toEqual(['ready', 5, 1]);
  });

  it('keeps showing the app when a later load fails, and says so', async () => {
    const { p } = await app({ 'GET admin/apps/mail': [{ body: { app: pairedApp() } }, FAILED] });
    await p.load();
    expect(p.status).toBe('ready');
    expect(ui.toast).toMatchObject({ error: true });
  });

  it('asks who has access even if the app fails to load again: the list is the newest or unknown', async () => {
    const { p, asked } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }, FAILED, FAILED],
      'GET admin/apps/mail/users': [{ body: APP_USERS }, { body: { ...APP_USERS, invites: [] } }, FAILED],
    });
    expect(p.people.value).toHaveLength(5);
    await p.load();
    await vi.waitFor(() => expect(p.people.value).toHaveLength(3));
    await p.load();
    await vi.waitFor(() => expect(p.people.status).toBe('failed'));
    expect([p.status, p.people.value, asked()]).toEqual(['ready', null, 3]);
    // No one has access to an app that waits for pairing.
    const pending = await app({ 'GET admin/apps/wiki': [{ body: { app: pendingApp() } }, FAILED] }, 'wiki');
    await pending.p.load();
    expect([pending.p.status, pending.asked()]).toEqual(['ready', 0]);
  });

  it('makes a new pairing code and shows it once', async () => {
    const code = later();
    const { p, calls } = await app(
      {
        'GET admin/apps/wiki': [{ body: { app: pendingApp() } }],
        'POST admin/apps/wiki/pairing-code': [code.reply],
      },
      'wiki',
    );
    const asked = p.newCode();
    void p.newCode();
    expect(p.coding).toBe(true);
    code.answer({ body: { app: pendingApp('2026-10-26T12:15:00Z'), pairing: PAIRING } });
    await asked;
    expect(calls.filter((c) => c.method === 'POST')).toMatchObject([{ path: 'admin/apps/wiki/pairing-code' }]);
    expect(p.coding).toBe(false);
    expect(p.shown).toEqual({ slug: 'wiki', name: 'wiki', pairing: PAIRING, copied: false });
    expect(p.app?.pairing?.expires_at).toBe('2026-10-26T12:15:00Z');
    p.closeShown();
    expect(p.shown).toBeNull();
  });

  it('loads an app again that turns out to be paired with the new code', async () => {
    const paired = pairedApp({ slug: 'wiki', pairing: { expires_at: PAIRING.expires_at } });
    const { p, loads } = await app(
      {
        'GET admin/apps/wiki': [{ body: { app: pendingApp() } }, { body: { app: paired } }],
        'POST admin/apps/wiki/pairing-code': [{ body: { app: paired, pairing: PAIRING } }],
      },
      'wiki',
    );
    await p.newCode();
    expect(p.shown?.pairing).toEqual(PAIRING);
    await vi.waitFor(() => expect(p.app?.state).toBe('paired'));
    expect([loads(), p.people.value?.length]).toEqual([2, 5]);
  });

  it('copies the code and says so, or that the browser refused', async () => {
    const { p } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'POST admin/apps/mail/pairing-code': [{ body: { app: pairedApp(), pairing: PAIRING } }],
    });
    await p.newCode();
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.reject(new Error('denied')));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await p.copyShown();
    expect(p.shown?.copied).toBe(false);
    expect(ui.toast).toMatchObject({ error: true });
    writeText.mockResolvedValueOnce();
    await p.copyShown();
    expect(writeText).toHaveBeenLastCalledWith(PAIRING.code);
    expect(p.shown?.copied).toBe(true);
    expect(ui.toast?.text).toBe('Pairing code copied');
  });

  it('sends a load again that a new code discarded', async () => {
    const late = later();
    const { p, loads } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        late.reply,
        { body: { app: pairedApp({ version: '1.3.0' }) } },
      ],
      'POST admin/apps/mail/pairing-code': [
        { body: { app: pairedApp({ pairing: { expires_at: PAIRING.expires_at } }), pairing: PAIRING } },
      ],
    });
    void p.load();
    await p.newCode();
    late.answer({ body: { app: pairedApp() } });
    await vi.waitFor(() => expect(p.app?.version).toBe('1.3.0'));
    expect(loads()).toBe(3);
  });

  it('saves the access default at once and goes back on an error', async () => {
    const { p, calls, loads } = await app({
      // The page loads again after both: the server has "selected" from the first on.
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        ...Array.from({ length: 2 }, () => ({ body: { app: pairedApp({ access_default: 'selected' }) } })),
      ],
      'PATCH admin/apps/mail': [{ body: { app: pairedApp({ access_default: 'selected' }) } }, FAILED],
    });
    p.setDefault('selected');
    expect(p.app?.access_default).toBe('selected');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ access_default: 'selected' });
    await vi.waitFor(() => expect(loads()).toBe(2));
    p.setDefault('all');
    expect(p.app?.access_default).toBe('all');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The default wasn’t saved. Please try again.'));
    await vi.waitFor(() => expect(loads()).toBe(3));
    expect(p.app?.access_default).toBe('selected');
  });

  it.each([
    ['', false],
    [', not before, when the connection returns meanwhile', true],
  ])('reads who has access again once a default is saved%s', async (_when, back) => {
    const save = later();
    // An open invitation without a choice of its own gets what the default gives.
    const invites = APP_USERS.invites.map((u) => ({ ...u, app_role: null }));
    const { p, loads, asked } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
      'GET admin/apps/mail/users': [{ body: APP_USERS }, { body: { ...APP_USERS, invites } }],
      'PATCH admin/apps/mail': [save.reply],
    });
    const withAccess = () => p.people.value?.filter((u) => u.app_role !== null).map((u) => u.id);
    expect(withAccess()).toEqual(['01JUSER', 'u2', 'i1', 'i2']);
    p.setDefault('selected');
    if (back) p.reload();
    await tick();
    expect([loads(), asked()]).toEqual([1, 1]);
    save.answer({ body: { app: pairedApp({ access_default: 'selected' }) } });
    await vi.waitFor(() => expect(withAccess()).toEqual(['01JUSER', 'u2']));
    expect([loads(), asked()]).toEqual([2, 2]);
  });

  it('shows the latest default even when an earlier save of it fails', async () => {
    const first = later();
    const { p } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
      'PATCH admin/apps/mail': [
        first.reply,
        { body: { app: pairedApp({ access_default: 'all' }) } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
    });
    p.setDefault('selected');
    p.setDefault('all');
    p.setDefault('selected');
    first.answer(FAILED);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    await tick();
    expect(p.app?.access_default).toBe('selected');
  });

  it('reloads after a failed default save only once the queued saves settled', async () => {
    const first = later();
    const last = later();
    const { p, calls, loads } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
      'PATCH admin/apps/mail': [first.reply, { body: { app: pairedApp({ access_default: 'all' }) } }, last.reply],
    });
    p.setDefault('selected');
    p.setDefault('all');
    p.setDefault('selected');
    first.answer(FAILED);
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(3));
    // The last save is still on its way: no reload yet.
    expect(loads()).toBe(1);
    last.answer({ body: { app: pairedApp({ access_default: 'selected' }) } });
    await vi.waitFor(() => expect(loads()).toBe(2));
    await tick();
    expect(p.app?.access_default).toBe('selected');
  });

  it('waits for a pending default save before reloading after a failed new code', async () => {
    const save = later();
    const { p, loads } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
      'PATCH admin/apps/mail': [save.reply],
      'POST admin/apps/mail/pairing-code': [FAILED],
    });
    p.setDefault('selected');
    await p.newCode();
    expect(ui.toast).toMatchObject({ error: true });
    expect([p.coding, p.shown]).toEqual([false, null]);
    // The save is still on its way: a reload now could read the old default and overwrite the saved one.
    expect(loads()).toBe(1);
    save.answer({ body: { app: pairedApp({ access_default: 'selected' }) } });
    await vi.waitFor(() => expect(loads()).toBe(2));
    await tick();
    expect(p.app?.access_default).toBe('selected');
  });

  it('keeps a default chosen while a new pairing code was on its way', async () => {
    const code = later();
    const { p, loads } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        { body: { app: pairedApp({ access_default: 'selected' }) } },
      ],
      'POST admin/apps/mail/pairing-code': [code.reply],
      'PATCH admin/apps/mail': [{ body: { app: pairedApp({ access_default: 'selected' }) } }],
    });
    const made = p.newCode();
    p.setDefault('selected');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    await vi.waitFor(() => expect(loads()).toBe(2));
    await tick();
    // The code's response was made before the save: it still names the old default.
    code.answer({ body: { app: pairedApp({ pairing: { expires_at: PAIRING.expires_at } }), pairing: PAIRING } });
    await made;
    expect(p.shown?.pairing).toEqual(PAIRING);
    expect(p.app?.pairing?.expires_at).toBe(PAIRING.expires_at);
    expect(p.app?.access_default).toBe('selected');
  });

  it('drops a load that started before a default change, and sends it again after it', async () => {
    const late = later();
    const { p, loads } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        late.reply,
        { body: { app: pairedApp({ access_default: 'selected', version: '1.3.0' }) } },
      ],
      'PATCH admin/apps/mail': [{ body: { app: pairedApp({ access_default: 'selected' }) } }],
    });
    void p.load();
    p.setDefault('selected');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    late.answer({ body: { app: pairedApp() } });
    await vi.waitFor(() => expect(p.app?.version).toBe('1.3.0'));
    expect([p.app?.access_default, loads()]).toEqual(['selected', 3]);
  });

  it('switches the app off after confirmation and on again', async () => {
    const { p, calls, loads } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }, { body: { app: disabledApp() } }],
      'PATCH admin/apps/mail': [{ body: { app: disabledApp() } }, FAILED, { body: { app: pairedApp() } }],
    });
    p.setEnabled(false);
    expect(p.switching).toBe(false);
    expect(ui.confirm).toMatchObject({ title: 'Switch off Mail?' });
    ui.confirmOk();
    expect(p.switching).toBe(true);
    await vi.waitFor(() => expect(p.app?.enabled).toBe(false));
    expect(p.switching).toBe(false);
    expect(p.app?.disabled_at).toBe('2026-10-26T11:00:00Z');
    expect(p.app?.events.pending).toBe(2);
    // A failure says so and loads the app again.
    p.setEnabled(true);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The app wasn’t switched. Please try again.'));
    await vi.waitFor(() => expect(loads()).toBe(2));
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
    const save = later();
    const load = later();
    const { p, loads } = await app({
      'GET admin/apps/mail': [
        { body: { app: pairedApp() } },
        load.reply,
        { body: { app: disabledApp({ access_default: 'selected' }) } },
      ],
      'PATCH admin/apps/mail': [save.reply, { body: { app: disabledApp({ access_default: 'selected' }) } }],
    });
    p.setDefault('selected');
    void p.load();
    p.setEnabled(false);
    ui.confirmOk();
    // The switch has its own request: it answers first, then the default save and the load that predate it.
    await vi.waitFor(() => expect(p.app?.enabled).toBe(false));
    save.answer({ body: { app: pairedApp({ access_default: 'selected' }) } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    load.answer({ body: { app: pairedApp() } });
    await tick();
    await tick();
    expect(p.app?.enabled).toBe(false);
    expect(p.app?.access_default).toBe('selected');
    // The discarded load is replaced once the default save has settled.
    await vi.waitFor(() => expect(loads()).toBe(3));
    expect(p.app?.enabled).toBe(false);
  });

  it('removes the app after a confirmation that names its entries and stays open until the answer', async () => {
    const removed = later();
    const { p, calls } = await app(
      {
        'GET admin/apps/webmail': [{ body: { app: entriesApp() } }],
        'DELETE admin/apps/webmail': [removed.reply],
      },
      'webmail',
    );
    p.remove();
    expect(ui.confirm).toMatchObject({ title: 'Remove Webmail?', ok: 'Remove app', danger: true });
    expect(ui.confirm?.text).toContain('Webmail, with Mail, Calendar, and Contacts, disappears from the start page');
    ui.confirmOk();
    await tick();
    expect([ui.confirmBusy, leave.mock.calls.length]).toEqual([true, 0]);
    removed.answer({ status: 204 });
    await vi.waitFor(() => expect(leave).toHaveBeenCalled());
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual(['admin/apps/webmail']);
    expect(ui.toast?.text).toBe('Webmail removed');
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
  });

  it('treats an app removed meanwhile as removed, and a failure as not', async () => {
    const gone = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'DELETE admin/apps/mail': [{ status: 404, body: { error: 'not_found' } }],
    });
    gone.p.remove();
    ui.confirmOk();
    await vi.waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    const { p } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }, { body: { app: pairedApp() } }],
      'DELETE admin/apps/mail': [FAILED],
    });
    p.remove();
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The app wasn’t removed. Please try again.'));
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(leave).toHaveBeenCalledTimes(1);
    expect(p.status).toBe('ready');
  });

  it('has the number next to "Updates" follow the switch and the removal, unless they failed', async () => {
    let items = [HUB, { ...MAIL_BEHIND, enabled: false }];
    const { p } = await app({
      'GET admin/apps/mail': Array.from({ length: 3 }, () => () => ({
        body: { app: items[1]?.enabled ? pairedApp() : disabledApp() },
      })),
      'GET admin/updates': Array.from({ length: 5 }, () => () => ({ body: updatesView({ items }) })),
      'PATCH admin/apps/mail': [
        FAILED,
        () => {
          items = [HUB, MAIL_BEHIND];
          return { body: { app: pairedApp() } };
        },
      ],
      'DELETE admin/apps/mail': [
        FAILED,
        () => {
          items = [HUB];
          return { status: 204 };
        },
      ],
    });
    // Not asked for after a failure: a number that no answer brings stays.
    updatesBadge.count = 7;
    p.setEnabled(true);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The app wasn’t switched. Please try again.'));
    await tick();
    expect(updatesBadge.count).toBe(7);
    p.setEnabled(true);
    await vi.waitFor(() => expect(updatesBadge.count).toBe(1));
    updatesBadge.count = 7;
    p.remove();
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The app wasn’t removed. Please try again.'));
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(updatesBadge.count).toBe(7);
    p.remove();
    ui.confirmOk();
    await vi.waitFor(() => expect(updatesBadge.count).toBe(0));
    expect(leave).toHaveBeenCalledTimes(1);
  });

  describe('the licenses of what it ships', () => {
    const LIST = 'admin/apps/mail/licenses';
    const MAIL = { body: { app: pairedApp() } };
    const asks = (calls: Call[]) => calls.filter((c) => c.path === LIST).length;

    it('load once they are opened, and again only for another version of the app', async () => {
      const { p, calls } = await app({
        'GET admin/apps/mail': [MAIL, MAIL, { body: { app: pairedApp({ version: '1.3.0' }) } }],
        [`GET ${LIST}`]: [{ body: LICENSES }, { body: LICENSES }],
      });
      expect(asks(calls)).toBe(0);
      const opened = async () => {
        p.showLicenses();
        await vi.waitFor(() => expect(p.licenses.store.status).toBe('ok'));
        p.licenses.close();
        return asks(calls);
      };
      expect(await opened()).toBe(1);
      p.reload();
      await vi.waitFor(() => expect(calls.filter((c) => c.path === 'admin/apps/mail')).toHaveLength(2));
      await tick();
      expect(await opened()).toBe(1);
      p.reload();
      await vi.waitFor(() => expect(p.app?.version).toBe('1.3.0'));
      expect(await opened()).toBe(2);
    });

    it('stay as they are while they are open, also when another version of the app comes meanwhile', async () => {
      const { p, calls } = await app({
        'GET admin/apps/mail': [MAIL, { body: { app: pairedApp({ version: '1.3.0' }) } }],
        [`GET ${LIST}`]: [{ body: LICENSES }, { body: LICENSES }],
      });
      p.showLicenses();
      await vi.waitFor(() => expect(p.licenses.store.status).toBe('ok'));
      p.reload();
      await vi.waitFor(() => expect(p.app?.version).toBe('1.3.0'));
      expect([p.licenses.open, p.licenses.store.status, asks(calls)]).toEqual([true, 'ok', 1]);
      p.licenses.close();
      p.showLicenses();
      expect(asks(calls)).toBe(2);
    });

    // In both the version stays the same.
    it.each([
      ['another app is under this address', { id: 'app-other' }],
      ['the app was paired again, maybe with another one', { paired_at: '2026-10-26T11:59:30.000Z' }],
    ])('close once %s, and load anew', async (_, other) => {
      const { p, calls } = await app({
        'GET admin/apps/mail': [MAIL, { body: { app: pairedApp(other) } }],
        [`GET ${LIST}`]: [{ body: LICENSES }, { body: LICENSES }],
      });
      p.showLicenses();
      await vi.waitFor(() => expect(p.licenses.store.status).toBe('ok'));
      p.reload();
      await vi.waitFor(() => expect(p.app).toMatchObject(other));
      expect(p.licenses.open).toBe(false);
      p.showLicenses();
      expect(asks(calls)).toBe(2);
    });

    it('reload the account when the role was lost, not for an app that does not answer', async () => {
      const refresh = vi.spyOn(session, 'refreshUser').mockResolvedValue();
      refresh.mockClear();
      const { p } = await app({
        'GET admin/apps/mail': [MAIL],
        [`GET ${LIST}`]: [
          { status: 503, body: { error: 'app_unavailable' } },
          { status: 403, body: { error: 'forbidden' } },
        ],
      });
      p.showLicenses();
      await vi.waitFor(() => expect(p.licenses.store.status).toBe('unavailable'));
      expect(refresh).not.toHaveBeenCalled();
      p.showLicenses();
      await vi.waitFor(() => expect(p.licenses.store.status).toBe('fail'));
      expect(refresh).toHaveBeenCalledOnce();
    });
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

  it('shows nothing of an action whose page is gone', async () => {
    const code = later();
    const { p } = await app({
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'POST admin/apps/mail/pairing-code': [code.reply],
    });
    const asked = p.newCode();
    p.dispose();
    code.answer({ body: { app: pairedApp({ pairing: { expires_at: PAIRING.expires_at } }), pairing: PAIRING } });
    await asked;
    expect([p.shown, p.app?.pairing]).toEqual([null, null]);
  });
});
