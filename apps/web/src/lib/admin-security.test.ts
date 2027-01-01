import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { ACCOUNTS, ALL_SET, INVITED, JORDAN, KIM, ME, ROBIN, SAM } from '#lib/test/admin-security.ts';
import { sessionOf } from '#lib/test/session.ts';
import { resetSignedIn, signIn, TEST_USER } from '#lib/test/signed-in.ts';
import {
  AdminSecurity,
  everyoneText,
  namesOf,
  withoutApp,
  type MfaRequired,
  type SecurityAccount,
} from '#lib/admin-security.svelte.ts';

afterEach(() => {
  prefs.set({ lang: 'en' });
  resetSignedIn();
});

const sent = (calls: { method: string; path: string }[]) => calls.map((c) => `${c.method} ${c.path}`);

/** A response that waits until `answer` is called. */
function later() {
  let answer: (reply: { status?: number; body?: unknown }) => void = () => {};
  const reply = () => new Promise<{ status?: number; body?: unknown }>((resolve) => (answer = resolve));
  return { reply, answer: (r: { status?: number; body?: unknown }) => answer(r) };
}

/** A page with the choice loaded as `value`. */
async function loaded(value: MfaRequired = 'admins', users: SecurityAccount[] = ACCOUNTS) {
  signIn('admin');
  mockApi({ 'GET admin/security': [{ body: { mfa_required: value } }], 'GET users': [{ body: { users } }] });
  const p = new AdminSecurity();
  await p.load();
  expect(p.status).toBe('ready');
  return p;
}

describe('withoutApp', () => {
  it('names the accounts a choice covers that have no authenticator app; invitations never count', () => {
    expect(withoutApp(ACCOUNTS, 'none')).toEqual([]);
    expect(withoutApp(ACCOUNTS, 'admins')).toEqual([JORDAN]);
    // A suspended account counts: it sets its app up once it is reactivated.
    expect(withoutApp(ACCOUNTS, 'all')).toEqual([JORDAN, SAM, ROBIN]);
    expect(withoutApp(ALL_SET, 'all')).toEqual([]);
    expect(withoutApp([INVITED], 'admins')).toEqual([]);
  });
});

describe('namesOf and everyoneText', () => {
  it('lists names in the language; an account without a name shows its address', () => {
    expect(namesOf([JORDAN])).toBe('Jordan Hale');
    expect(namesOf([JORDAN, SAM])).toBe('Jordan Hale and Sam Rivera');
    expect(namesOf([JORDAN, SAM, ROBIN])).toBe('Jordan Hale, Sam Rivera and robin@example.com');
    prefs.set({ lang: 'de' });
    expect(namesOf([JORDAN, SAM])).toBe('Jordan Hale und Sam Rivera');
    expect(namesOf([JORDAN, SAM, ROBIN])).toBe('Jordan Hale, Sam Rivera und robin@example.com');
  });

  it('says how many accounts set up an app, and that nobody is signed out', () => {
    expect(everyoneText(0)).toBe('Every account already uses an authenticator app. Nobody is signed out.');
    expect(everyoneText(1)).toBe(
      'One account doesn’t have an authenticator app yet and has to set one up at the next sign-in. Nobody is signed out.',
    );
    expect(everyoneText(3)).toBe(
      '3 accounts don’t have an authenticator app yet and have to set one up at the next sign-in. Nobody is signed out.',
    );
  });
});

describe('AdminSecurity', () => {
  it('loads the choice and the accounts, by name', async () => {
    signIn('admin');
    const api = mockApi({
      'GET admin/security': [{ body: { mfa_required: 'admins' } }],
      'GET users': [{ body: { users: [SAM, KIM, JORDAN, ME] } }],
    });
    const p = new AdminSecurity();
    expect(p.status).toBe('loading');
    expect(p.mfa).toBeNull();
    await p.load();
    expect(sent(api.calls).sort()).toEqual(['GET admin/security', 'GET users']);
    expect(p.mfa).toBe('admins');
    expect(p.users.map((u) => u.id)).toEqual([ME.id, JORDAN.id, KIM.id, SAM.id]);
    expect(p.left).toEqual([JORDAN]);
  });

  it('saves a choice at once and confirms it', async () => {
    const p = await loaded();
    const api = mockApi({ 'PUT admin/security': [{ body: { mfa_required: 'none' } }] });
    p.pick('none');
    expect(p.mfa).toBe('none');
    expect(p.left).toEqual([]);
    expect(ui.confirm).toBeNull();
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Requirement saved', error: false }));
    expect(ui.toast?.icon).toBe('ti-shield-check');
    expect(api.calls).toMatchObject([{ method: 'PUT', path: 'admin/security', body: { mfa_required: 'none' } }]);
    // The same choice again sends nothing.
    p.pick('none');
    expect(api.calls).toHaveLength(1);
  });

  it('asks before requiring it of everyone and waits for the server', async () => {
    const p = await loaded();
    const save = later();
    const api = mockApi({ 'PUT admin/security': [save.reply] });
    p.pick('all');
    expect(p.mfa).toBe('admins');
    expect(api.calls).toEqual([]);
    expect(ui.confirm).toMatchObject({
      title: 'Require it for everyone?',
      text: everyoneText(3),
      icon: 'ti-shield-lock',
      ok: 'Require for everyone',
    });
    expect(ui.confirm?.danger).toBeFalsy();
    ui.confirmOk();
    expect(ui.confirmBusy).toBe(true);
    expect(p.mfa).toBe('all');
    expect(p.left).toEqual([JORDAN, ROBIN, SAM]);
    save.answer({ body: { mfa_required: 'all' } });
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(ui.toast?.text).toBe('Requirement saved');
    expect(api.calls).toMatchObject([{ method: 'PUT', path: 'admin/security', body: { mfa_required: 'all' } }]);
  });

  it('keeps the choice when the question is cancelled', async () => {
    const p = await loaded('none');
    const api = mockApi({});
    p.pick('all');
    ui.confirmCancel();
    expect(ui.confirm).toBeNull();
    expect(p.mfa).toBe('none');
    expect(api.calls).toEqual([]);
  });

  it('closes its question when the page is left before confirming; that question saves nothing', async () => {
    const p = await loaded();
    const api = mockApi({});
    p.pick('all');
    const question = ui.confirm;
    p.dispose();
    expect(ui.confirm).toBeNull();
    // Even run by a confirmation kept elsewhere, the page left starts no save.
    void question?.run();
    expect(api.calls).toEqual([]);
    // A question asked after it stays open.
    const q = await loaded();
    q.pick('all');
    ui.ask({ title: 'Something else', text: '', run: () => {} });
    q.dispose();
    expect(ui.confirm?.title).toBe('Something else');
  });

  it('keeps a confirmed save on its way when the page is left', async () => {
    const p = await loaded();
    const save = later();
    const api = mockApi({ 'PUT admin/security': [save.reply] });
    p.pick('all');
    ui.confirmOk();
    p.dispose();
    expect(ui.confirmBusy).toBe(true);
    save.answer({ body: { mfa_required: 'all' } });
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(api.calls).toMatchObject([{ method: 'PUT', path: 'admin/security', body: { mfa_required: 'all' } }]);
    expect(ui.toast?.text).toBe('Requirement saved');
  });

  it('brings the choice before back with the error when saving fails', async () => {
    const p = await loaded('all');
    mockApi({ 'PUT admin/security': [{ status: 500, body: { error: 'internal' } }] });
    p.pick('none');
    await vi.waitFor(() => expect(ui.toast?.error).toBe(true));
    expect(p.mfa).toBe('all');
  });

  it('saves choices one after another; a failure no longer applies once another was made', async () => {
    const p = await loaded('all');
    const first = later();
    const api = mockApi({ 'PUT admin/security': [first.reply, { body: { mfa_required: 'admins' } }] });
    p.pick('none');
    p.pick('admins');
    // The second waits for the first.
    expect(api.calls).toHaveLength(1);
    first.answer({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(api.calls).toHaveLength(2));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Requirement saved'));
    expect(api.calls.map((c) => c.body)).toEqual([{ mfa_required: 'none' }, { mfa_required: 'admins' }]);
    expect(p.mfa).toBe('admins');
  });

  it('brings back what the server last confirmed when the newest of several saves fails', async () => {
    const p = await loaded('all');
    const api = mockApi({
      'PUT admin/security': [
        { status: 500, body: { error: 'internal' } },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    p.pick('none');
    p.pick('admins');
    await vi.waitFor(() => expect(api.calls).toHaveLength(2));
    await vi.waitFor(() => expect(p.mfa).toBe('all'));
  });

  it('a page opened while a save is on its way reads the choice after it', async () => {
    const p = await loaded('all');
    const save = later();
    const api = mockApi({
      'PUT admin/security': [save.reply],
      'GET admin/security': [{ body: { mfa_required: 'none' } }],
      'GET users': [{ body: { users: ACCOUNTS } }],
    });
    p.pick('none');
    p.dispose();
    const next = new AdminSecurity();
    const loading = next.load();
    expect(sent(api.calls)).toEqual(['PUT admin/security', 'GET users']);
    save.answer({ body: {} });
    await loading;
    expect(sent(api.calls).at(-1)).toBe('GET admin/security');
    expect(next.mfa).toBe('none');
  });

  it('says so when the choice or the accounts cannot be loaded, and tries again', async () => {
    signIn('admin');
    mockApi({
      'GET admin/security': [{ body: { mfa_required: 'admins' } }],
      'GET users': [{ status: 500, body: { error: 'internal' } }],
    });
    const p = new AdminSecurity();
    await p.load();
    expect([p.status, p.failure, p.retrying]).toEqual(['failed', 'That didn’t work. Please try again.', false]);
    // Nothing to save without a loaded choice.
    p.pick('none');
    expect(p.mfa).toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    // The card stays, with the reason there is by now, and its button busy until the answer.
    let trying = p.retry();
    expect([p.status, p.retrying]).toEqual(['failed', true]);
    await trying;
    expect([p.status, p.failure, p.retrying]).toEqual(['failed', 'No connection. Please try again.', false]);

    mockApi({ 'GET admin/security': [{ body: { mfa_required: 'all' } }], 'GET users': [{ body: { users: ALL_SET } }] });
    trying = p.retry();
    expect([p.status, p.retrying]).toEqual(['failed', true]);
    await trying;
    expect([p.status, p.retrying, p.mfa]).toEqual(['ready', false, 'all']);
    expect(p.left).toEqual([]);
  });

  it('reloads the account when the session or the role is gone', async () => {
    signIn('admin');
    const api = mockApi({
      'GET admin/security': [{ status: 403, body: { error: 'forbidden' } }],
      'GET users': [{ status: 403, body: { error: 'forbidden' } }],
      'GET session': [{ body: sessionOf({ ...TEST_USER, role: 'user' }) }],
    });
    const p = new AdminSecurity();
    await p.load();
    await vi.waitFor(() => expect(session.isAdmin).toBe(false));
    expect(sent(api.calls)).toContain('GET session');
  });
});
