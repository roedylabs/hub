import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { session } from '#lib/state/session.svelte.ts';
import { ApiError, ui } from '@roedy/ui';
import { resetSignedIn, signIn, TEST_USER } from '#lib/test/signed-in.ts';
import { sessionOf } from '#lib/test/session.ts';
import { serverOrigin } from '#lib/server-url.ts';
import {
  changedBody,
  draftOf,
  firstBadSection,
  liveErrors,
  mailErrorsOf,
  mailErrorText,
  NO_MAIL,
  reasonText,
  requiredErrors,
  SystemMailPage,
  systemMailValues,
  type SystemMail,
} from './system-mail.svelte.ts';

const IDS = [{ id: 'i1', name: 'Example Org', email: 'noreply@example.com' }];
/** A stored, checked account. */
const STORED: SystemMail = {
  server_url: 'https://mail.example.com',
  user: 'noreply@example.com',
  has_secret: true,
  identity_id: 'i1',
  sender_name: null,
  reply_to: null,
  keep_sent: true,
  status: 'ok',
  reason: null,
  checked_at: '2026-11-26T10:00:00Z',
  identities: IDS,
};

const scrollTo = vi.fn();

beforeEach(() => {
  signIn('admin');
});

afterEach(() => {
  scrollTo.mockClear();
  resetSignedIn();
});

const sent = (calls: { method: string; path: string }[]) => calls.map((c) => `${c.method} ${c.path}`);
type Reply = { status?: number; body?: unknown };

/** A response that waits until `answer` is called. */
function later() {
  let answer: (reply: Reply) => void = () => {};
  const reply = () => new Promise<Reply>((resolve) => (answer = resolve));
  return { reply, answer: (r: Reply) => answer(r) };
}

async function loaded(mail: SystemMail = STORED, routes: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({ 'GET admin/system-mail': [{ body: mail }], ...routes });
  const p = new SystemMailPage(scrollTo);
  await p.load();
  return { p, api };
}

const values = (p: SystemMailPage, now?: number) => systemMailValues(p, { now });

const OTHER = 'https://other.example.com:8443';

describe('draft and body', () => {
  it('draft from the stored account without secrets', () => {
    expect(draftOf(STORED)).toEqual({
      url: 'https://mail.example.com',
      user: 'noreply@example.com',
      pass: '',
      name: '',
      replyTo: '',
      keepSent: true,
    });
    expect(draftOf(NO_MAIL).url).toBe('');
  });
  it('server addresses like the backend: https, http only for this machine, nothing but the origin', () => {
    expect(serverOrigin(' https://Mail.Example.com/ ')).toEqual({ origin: 'https://mail.example.com' });
    expect(serverOrigin('https://mail.example.com:443')).toEqual({ origin: 'https://mail.example.com' });
    expect(serverOrigin('https://mail.example.com:8443')).toEqual({ origin: 'https://mail.example.com:8443' });
    expect(serverOrigin('http://localhost:8080')).toEqual({ origin: 'http://localhost:8080' });
    expect(serverOrigin('http://127.0.0.1:8080')).toEqual({ origin: 'http://127.0.0.1:8080' });
    expect(serverOrigin('https://192.0.2.1')).toEqual({ origin: 'https://192.0.2.1' });
    expect(serverOrigin('  ')).toEqual({ error: 'required' });
    for (const bad of [
      'mail.example.com',
      'http://mail.example.com',
      'http://127.0.0.2',
      'https://mail.example.com/jmap',
      'https://mail.example.com?x=1',
      'https://mail.example.com#top',
      'https://user:pw@mail.example.com',
      'https://[::1]',
      'https://mail_box.example.com',
      'ftp://mail.example.com',
    ])
      expect(serverOrigin(bad), bad).toEqual({ error: 'invalid' });
  });
  it('PUT sends only what changed; a new app password always with the address the page shows', () => {
    const base = draftOf(STORED);
    expect(changedBody({ ...base, user: ' noreply@example.com ', url: 'https://mail.example.com/' }, base)).toEqual({});
    expect(changedBody({ ...base, name: ' Example ', replyTo: '', keepSent: false }, base)).toEqual({
      sender_name: 'Example',
      keep_sent: false,
    });
    expect(changedBody({ ...base, url: `${OTHER}/`, pass: ' pw ' }, base)).toEqual({
      server_url: OTHER,
      app_password: ' pw ',
    });
    expect(changedBody({ ...base, pass: 'pw' }, base)).toEqual({
      server_url: 'https://mail.example.com',
      app_password: 'pw',
    });
    expect(changedBody({ ...base, user: 'other@example.com' }, base)).toEqual({ user: 'other@example.com' });
  });
  it('the server address has its own error texts', () => {
    expect(mailErrorText('url', 'required')).toBe('Enter the server’s address.');
    expect(mailErrorText('url', 'invalid')).toBe(
      'Enter the address with https://, for example https://mail.example.com.',
    );
    expect(mailErrorText('user', 'invalid')).toBe('Please enter a valid email address.');
  });
  it('checks fields live like the backend', () => {
    const d = draftOf(STORED);
    expect(liveErrors(d)).toEqual({});
    expect(
      liveErrors({ ...d, url: 'http://mail.example.com', user: 'no reply', name: 'x'.repeat(101), replyTo: 'no-at' }),
    ).toEqual({
      url: 'invalid',
      user: 'invalid',
      name: 'too_long',
      replyTo: 'invalid',
    });
    expect(liveErrors({ ...d, user: `${'a'.repeat(250)}@example.org` }).user).toBe('invalid');
    expect(liveErrors({ ...d, name: `Ex${String.fromCharCode(0x200b)}ample` }).name).toBe('invalid');
    expect(liveErrors({ ...d, pass: 'x'.repeat(1025) }).pass).toBe('invalid');
    expect(liveErrors({ ...d, pass: `a${String.fromCharCode(7)}b` }).pass).toBe('invalid');
    expect(liveErrors({ ...d, replyTo: `${'a'.repeat(250)}@example.org` }).replyTo).toBe('too_long');
    // Empty fields are not a live error (only on saving).
    expect(liveErrors({ ...d, url: '', user: '' })).toEqual({});
  });
  it('required: server address, email address, an app password – a stored one for the same server counts', () => {
    const d = draftOf(STORED);
    expect(requiredErrors(d, STORED)).toEqual({});
    expect(requiredErrors({ ...d, url: 'https://MAIL.example.com/' }, STORED)).toEqual({});
    expect(requiredErrors({ ...d, url: OTHER }, STORED)).toEqual({ pass: 'required' });
    expect(requiredErrors(draftOf(NO_MAIL), NO_MAIL)).toEqual({
      url: 'required',
      user: 'required',
      pass: 'required',
    });
    expect(firstBadSection({ replyTo: 'invalid' })).toBe('sender');
    expect(firstBadSection({ replyTo: 'invalid', url: 'required' })).toBe('conn');
    expect(firstBadSection({})).toBeNull();
  });
  it('texts per reason', () => {
    expect(reasonText('unreachable')).toBe('Can’t reach the server. Check the address.');
    expect(reasonText('auth_failed')).toBe('Sign-in failed. The email address or app password is incorrect.');
    expect(reasonText('auth_locked', { wait: 900 })).toBe('Too many failed attempts. Try again in 15 minutes.');
    expect(reasonText('auth_locked')).toBe('Too many failed attempts. Try again later.');
    expect(reasonText('throttled')).toBe(
      'The mail server is throttling requests from Roedy Hub. Test again in a few minutes.',
    );
    expect(reasonText('no_mailbox', { role: 'sent' })).toMatch(/“Sent” mailbox/);
    expect(reasonText('no_mailbox')).toMatch(/“Drafts” mailbox/);
    expect(reasonText('foreign_origin')).toMatch(/different address/);
    expect(reasonText('something_new')).toBe('That didn’t work. Please try again.');
  });

  it('reads field errors of a 422 per field of the draft', () => {
    const err = new ApiError(422, {
      error: 'invalid',
      fields: {
        server_url: { code: 'invalid' },
        app_password: { code: 'required' },
        reply_to: { code: 'too_long' },
        to: { code: 'invalid' },
      },
    });
    expect(mailErrorsOf(err)).toEqual({ url: 'invalid', pass: 'required', replyTo: 'too_long' });
    expect(mailErrorsOf(new ApiError(400, { error: 'bad_request' }))).toEqual({});
  });
});

describe('loading and status', () => {
  it('connected: status, the stored account, sender', async () => {
    const { p, api } = await loaded();
    expect(sent(api.calls)).toEqual(['GET admin/system-mail']);
    expect(p.status).toBe('ready');
    const v = values(p, Date.parse('2026-11-26T12:00:00Z'));
    expect(v.mSt).toEqual({
      key: 'ok',
      icon: 'ti-plug-connected',
      title: 'Connected',
      sub: 'JMAP session with mail.example.com is active.',
    });
    expect(v.mailRows).toEqual([
      { id: 'server', label: 'Server', value: 'mail.example.com' },
      { id: 'account', label: 'Account', value: 'noreply@example.com' },
      { id: 'checked', label: 'Last checked', value: '2 hours ago' },
    ]);
    expect(v).toMatchObject({ mailNone: false, mailBusy: false, mailOk: true, mailKept: true, mailDirty: false });
    expect(v.mailF.url).toBe('https://mail.example.com');
  });

  it('without an account "Not set up", nothing to test, and it stays so while an account is typed', async () => {
    const { p, api } = await loaded(NO_MAIL);
    expect(values(p).mSt).toMatchObject({ key: 'none', icon: 'ti-mail-off', title: 'Not set up' });
    expect(values(p)).toMatchObject({ mailNone: true, mailOk: false, mailKept: false, mailRows: [] });
    p.set('url', 'https://mail.example.com');
    p.set('user', 'noreply@example.com');
    p.set('pass', 'pw');
    expect(values(p).mSt.key).toBe('none');
    expect(values(p).mailRows).toEqual([]);
    await p.test();
    expect(sent(api.calls)).toEqual(['GET admin/system-mail']);
    expect(ui.toast).toBeNull();
  });

  it('typed credentials leave the status with the stored account; another server drops the stored password', async () => {
    const { p } = await loaded(STORED);
    p.set('url', OTHER);
    p.set('user', 'other@example.com');
    p.set('pass', 'pw');
    const v = values(p);
    expect(v.mSt).toMatchObject({ key: 'ok', sub: 'JMAP session with mail.example.com is active.' });
    expect(v.mailRows.slice(0, 2).map((r) => r.value)).toEqual(['mail.example.com', 'noreply@example.com']);
    expect(v).toMatchObject({ mailOk: true, mailKept: false, mailDirty: true });
    p.set('url', 'https://mail.example.com/');
    expect(values(p).mailKept).toBe(true);
  });

  it('an invalid address: marked live, saving sends nothing', async () => {
    const { p, api } = await loaded(NO_MAIL);
    p.set('url', 'http://mail.example.com');
    p.set('user', 'noreply@example.com');
    p.set('pass', 'pw');
    expect(values(p).mailErr.url).toBe('Enter the address with https://, for example https://mail.example.com.');
    expect(values(p).mailErr.user).toBeNull();
    await p.save();
    expect(scrollTo).toHaveBeenCalledWith('conn');
    expect(sent(api.calls)).toEqual(['GET admin/system-mail']);
  });

  it('a stored error shows the reason and names `role`', async () => {
    const { p } = await loaded({ ...STORED, status: 'err', reason: 'no_mailbox', role: 'sent' });
    expect(values(p).mSt).toMatchObject({ key: 'err', icon: 'ti-plug-connected-x', title: 'No connection' });
    expect(values(p).mSt.sub).toMatch(/“Sent” mailbox/);
    expect(values(p).mailRows.map((r) => r.id)).toEqual(['server', 'account', 'checked']);
    expect(values(p).mailOk).toBe(false);
  });

  it('unchecked checks silently with the stored account after loading', async () => {
    const { p, api } = await loaded(
      { ...STORED, status: 'unchecked', checked_at: null, identities: [] },
      { 'POST admin/system-mail/test': [{ body: { identities: IDS, sent: false } }] },
    );
    expect(values(p).mSt).toMatchObject({
      key: 'busy',
      icon: 'ti-plug',
      title: 'Checking …',
      sub: 'Connecting to mail.example.com.',
    });
    expect(values(p)).toMatchObject({ mailBusy: true, mailRows: [] });
    await vi.waitFor(() => expect(p.key).toBe('ok'));
    expect(api.calls[1]).toMatchObject({ method: 'POST', path: 'admin/system-mail/test', body: {} });
    expect(p.identities).toEqual(IDS);
    expect(ui.toast).toBeNull();
  });

  it('unchecked without a response stays "Not checked" with its own text, without a toast', async () => {
    const { p } = await loaded({ ...STORED, status: 'unchecked', checked_at: null });
    await vi.waitFor(() => expect(p.busy).toBe(false));
    expect(values(p).mSt).toMatchObject({
      key: 'unchecked',
      title: 'Not checked',
      sub: 'The sending account is saved but not checked yet. Test the connection.',
    });
    expect(values(p).mailRows).toEqual([]);
    expect(ui.toast).toBeNull();
  });

  it('an error while loading shows the card; 403 reloads the account', async () => {
    const api = mockApi({
      'GET admin/system-mail': [{ status: 403, body: { error: 'forbidden' } }],
      'GET session': [{ body: sessionOf({ ...TEST_USER, role: 'user' }) }],
    });
    const p = new SystemMailPage(scrollTo);
    await p.load();
    expect(p.status).toBe('failed');
    expect(p.failure).toBe('That didn’t work. Please try again.');
    await vi.waitFor(() => expect(session.isAdmin).toBe(false));
    expect(sent(api.calls)).toEqual(['GET admin/system-mail', 'GET session']);
  });

  it('"Try again" keeps the card until the response, a second one does nothing meanwhile', async () => {
    const again = later();
    const api = mockApi({
      'GET admin/system-mail': [{ status: 500, body: { error: 'internal' } }, again.reply],
    });
    const p = new SystemMailPage(scrollTo);
    await p.load();
    expect(p.status).toBe('failed');
    const run = p.retry();
    await p.retry();
    expect(p.status).toBe('failed');
    expect(p.retrying).toBe(true);
    expect(api.calls).toHaveLength(2);
    again.answer({ body: STORED });
    await run;
    expect(p.status).toBe('ready');
    expect(p.retrying).toBe(false);
  });

  it('only the latest of two overlapping loads applies; nothing after leaving', async () => {
    const first = later();
    mockApi({
      'GET admin/system-mail': [first.reply, { body: { ...STORED, sender_name: 'Newer' } }],
    });
    const p = new SystemMailPage(scrollTo);
    const a = p.load();
    await p.load();
    first.answer({ body: { ...STORED, sender_name: 'Older' } });
    await a;
    expect(p.draft.name).toBe('Newer');

    const late = later();
    mockApi({ 'GET admin/system-mail': [late.reply] });
    const q = new SystemMailPage(scrollTo);
    const run = q.load();
    q.dispose();
    late.answer({ body: STORED });
    await run;
    expect(q.status).toBe('loading');
  });
});

describe('test connection', () => {
  it('checks the stored account, whatever is typed', async () => {
    const { p, api } = await loaded(
      { ...STORED, status: 'err', reason: 'unreachable', identities: [] },
      { 'POST admin/system-mail/test': [{ body: { identities: IDS, sent: false } }] },
    );
    p.set('url', OTHER);
    p.set('pass', 'pw');
    await p.test();
    expect(api.calls[1]).toMatchObject({ method: 'POST', path: 'admin/system-mail/test', body: {} });
    expect(p.key).toBe('ok');
    expect(p.identities).toEqual(IDS);
    expect(values(p).mailRows[2]).toMatchObject({ label: 'Last checked' });
    expect(ui.toast).toMatchObject({ text: 'Connection established', icon: 'ti-plug-connected', error: false });
    expect(p.draft).toMatchObject({ url: OTHER, pass: 'pw' });
  });

  it('rejected sign-in and lock with wait time: "No connection" with the reason', async () => {
    const { p } = await loaded(STORED, {
      'POST admin/system-mail/test': [
        { status: 422, body: { error: 'mail_failed', reason: 'auth_failed' } },
        { status: 429, body: { error: 'mail_failed', reason: 'auth_locked', retry_after: 600 } },
      ],
    });
    await p.test();
    expect(values(p).mSt).toMatchObject({
      key: 'err',
      sub: 'Sign-in failed. The email address or app password is incorrect.',
    });
    expect(ui.toast).toMatchObject({ text: 'Connection failed', error: true });
    await p.test();
    expect(values(p).mSt.sub).toBe('Too many failed attempts. Try again in 10 minutes.');
  });

  it('server error, 429 and no response keep the status, only an error toast', async () => {
    const { p } = await loaded(STORED, {
      'POST admin/system-mail/test': [
        { status: 500, body: { error: 'internal' } },
        { status: 429, body: { error: 'rate_limited', retry_after: 120 } },
        () => Promise.reject(new TypeError('Failed to fetch')),
      ],
    });
    await p.test();
    expect(p.key).toBe('ok');
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
    await p.test();
    expect(p.key).toBe('ok');
    expect(ui.toast).toMatchObject({ text: 'Too many requests. Try again in 2 minutes.', error: true });
    await p.test();
    expect(p.key).toBe('ok');
    expect(ui.toast).toMatchObject({ text: 'No connection. Please try again.', error: true });
  });

  it('a 422 per field names the field in the status', async () => {
    const { p } = await loaded(STORED, {
      'POST admin/system-mail/test': [
        { status: 422, body: { error: 'invalid', fields: { server_url: { code: 'invalid' } } } },
      ],
    });
    await p.test();
    expect(values(p).mSt.sub).toBe('Enter the address with https://, for example https://mail.example.com.');
  });

  it('a second test while one runs does nothing; a result after leaving writes nothing', async () => {
    const res = later();
    const { p, api } = await loaded(STORED, { 'POST admin/system-mail/test': [res.reply] });
    const run = p.test();
    await vi.waitFor(() => expect(p.busy).toBe(true));
    await p.test();
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    p.dispose();
    res.answer({ status: 422, body: { error: 'mail_failed', reason: 'auth_failed' } });
    await run;
    expect(p.result).toBe('ok');
    expect(ui.toast).toBeNull();
  });
});

describe('saving', () => {
  it('sends only what changed, shows "Checking" for a new connection and takes over the status', async () => {
    const put = later();
    const { p, api } = await loaded(STORED, { 'PUT admin/system-mail': [put.reply] });
    p.set('pass', 'new-pw');
    p.set('name', ' Example ');
    p.showSecret = true;
    const run = p.save();
    expect(p.saving).toBe(true);
    expect(p.key).toBe('busy');
    expect(api.calls[1]).toMatchObject({
      method: 'PUT',
      path: 'admin/system-mail',
      body: { app_password: 'new-pw', sender_name: 'Example' },
    });
    put.answer({ body: { ...STORED, sender_name: 'Example', checked_at: '2026-11-26T12:00:00Z' } });
    await run;
    expect(p.saving).toBe(false);
    expect(p.dirty).toBe(false);
    expect(p.draft.pass).toBe('');
    // The next app password typed is hidden again.
    expect(p.showSecret).toBe(false);
    expect(p.key).toBe('ok');
    expect(ui.toast).toMatchObject({ text: 'Changes saved', error: false });
  });

  it('names the new server while a save checks it; another account goes with its first identity', async () => {
    const put = later();
    const { p, api } = await loaded(STORED, { 'PUT admin/system-mail': [put.reply] });
    p.set('url', OTHER);
    p.set('user', 'other@example.com');
    p.set('pass', 'pw');
    const run = p.save();
    expect(values(p).mSt).toMatchObject({ key: 'busy', sub: 'Connecting to other.example.com:8443.' });
    // What is typed meanwhile is not checked yet.
    p.set('url', 'https://third.example.com');
    expect(values(p).mSt.sub).toBe('Connecting to other.example.com:8443.');
    expect(api.calls[1]?.body).toEqual({
      server_url: OTHER,
      user: 'other@example.com',
      app_password: 'pw',
      identity_id: null,
    });
    put.answer({ body: { ...STORED, server_url: OTHER, user: 'other@example.com', identity_id: null } });
    await run;
    expect(values(p).mailRows[0]?.value).toBe('other.example.com:8443');
  });

  it('the first account: "Checking …" names the server, then it is connected', async () => {
    const put = later();
    const { p } = await loaded(NO_MAIL, { 'PUT admin/system-mail': [put.reply] });
    p.set('url', 'https://mail.example.com');
    p.set('user', 'noreply@example.com');
    p.set('pass', 'pw');
    const run = p.save();
    expect(values(p)).toMatchObject({ mailNone: true, mailBusy: true });
    expect(values(p).mSt.sub).toBe('Connecting to mail.example.com.');
    put.answer({ body: STORED });
    await run;
    expect(values(p)).toMatchObject({ mailNone: false, mailOk: true });
  });

  it('a new connection that fails: saved, status with the reason, error toast', async () => {
    const { p } = await loaded(STORED, {
      'PUT admin/system-mail': [{ body: { ...STORED, server_url: OTHER, status: 'err', reason: 'unreachable' } }],
    });
    p.set('url', OTHER);
    p.set('pass', 'pw');
    await p.save();
    expect(values(p).mSt).toMatchObject({ key: 'err', sub: 'Can’t reach the server. Check the address.' });
    expect(ui.toast).toMatchObject({ text: 'Changes saved, but the connection failed', error: true });
  });

  it('with a missing secret or a field error: error toast, jump, fields marked, nothing sent', async () => {
    const { p, api } = await loaded(STORED);
    p.set('url', OTHER);
    await p.save();
    expect(ui.toast).toMatchObject({ text: 'Please check the highlighted fields', error: true });
    expect(scrollTo).toHaveBeenCalledWith('conn');
    expect(p.errors).toEqual({ pass: 'required' });
    expect(values(p).mailErr.pass).toBe('Enter the app password.');
    p.set('pass', 'pw');
    expect(p.errors).toEqual({});
    p.set('replyTo', 'no-at');
    await p.save();
    expect(scrollTo).toHaveBeenLastCalledWith('sender');
    expect(values(p).mailErr.replyTo).toBe('Please enter a valid email address.');
    expect(sent(api.calls)).toEqual(['GET admin/system-mail']);
  });

  it('required errors follow the draft: the stored server chosen again brings the stored secret back', async () => {
    const { p, api } = await loaded(STORED, {
      'PUT admin/system-mail': [{ body: { ...STORED, sender_name: 'Example' } }],
    });
    p.set('url', OTHER);
    await p.save();
    expect(p.errors).toEqual({ pass: 'required' });
    // Back to the stored server: the stored password applies again.
    p.set('url', 'https://mail.example.com');
    p.set('name', 'Example');
    expect(p.errors).toEqual({});
    await p.save();
    expect(sent(api.calls)).toEqual(['GET admin/system-mail', 'PUT admin/system-mail']);
    expect(api.calls[1]?.body).toEqual({ sender_name: 'Example' });
  });

  it('a 422 of the app password is marked at the field until it changes', async () => {
    const { p, api } = await loaded(STORED, {
      'PUT admin/system-mail': [
        { status: 422, body: { error: 'invalid', fields: { app_password: { code: 'invalid' } } } },
        { body: STORED },
      ],
    });
    p.set('pass', 'pw');
    await p.save();
    expect(p.errors).toEqual({ pass: 'invalid' });
    expect(values(p).mailErr.pass).toBe('The app password is too long or contains invalid characters.');
    p.set('pass', 'pw2');
    expect(p.errors).toEqual({});
    await p.save();
    expect(sent(api.calls)).toEqual(['GET admin/system-mail', 'PUT admin/system-mail', 'PUT admin/system-mail']);
    expect(api.calls[2]?.body).toEqual({ server_url: 'https://mail.example.com', app_password: 'pw2' });
  });
  it('a saved connection change that fails its check clears the identities of the previous account', async () => {
    const { p } = await loaded(STORED, {
      'PUT admin/system-mail': [
        {
          body: {
            ...STORED,
            server_url: OTHER,
            user: 'sender@example.com',
            status: 'err',
            reason: 'auth_failed',
            identities: [],
          },
        },
      ],
    });
    expect(values(p).mailFrom).toBe('Example Org <noreply@example.com>');
    p.set('url', OTHER);
    p.set('user', 'sender@example.com');
    p.set('pass', 'pw');
    await p.save();
    expect(p.identities).toEqual([]);
    expect(values(p).mailFrom).toBe('Roedy Hub <sender@example.com>');
  });

  it('a check that started before a save changed the connection is ignored', async () => {
    const post = later();
    const { p, api } = await loaded(
      { ...STORED, status: 'err', reason: 'unreachable' },
      {
        'POST admin/system-mail/test': [post.reply],
        'PUT admin/system-mail': [{ body: { ...STORED, status: 'err', reason: 'auth_failed' } }],
      },
    );
    const testing = p.test();
    await vi.waitFor(() => expect(sent(api.calls)).toContain('POST admin/system-mail/test'));
    // While the check of the stored password runs, a wrong new one is saved and fails its check.
    p.set('pass', 'wrong');
    await p.save();
    expect(p.result).toBe('err');
    post.answer({ body: { identities: IDS, sent: false } });
    await testing;
    expect(p.key).toBe('err');
    expect(values(p).mailOk).toBe(false);
    expect(p.busy).toBe(false);
  });

  it('a send that fails after a save changed the connection keeps the saved status', async () => {
    const post = later();
    const { p, api } = await loaded(STORED, {
      'POST admin/system-mail/test': [post.reply],
      'PUT admin/system-mail': [{ body: { ...STORED, checked_at: '2026-11-26T12:00:00Z' } }],
    });
    const sending = p.send();
    await vi.waitFor(() => expect(sent(api.calls)).toContain('POST admin/system-mail/test'));
    p.set('pass', 'new-pw');
    await p.save();
    expect(p.key).toBe('ok');
    post.answer({ status: 502, body: { error: 'mail_failed', reason: 'auth_failed' } });
    await sending;
    expect(p.key).toBe('ok');
    expect(ui.toast).toMatchObject({
      text: 'Sign-in failed. The email address or app password is incorrect.',
      error: true,
    });
  });

  it('a 422 shows the text at the field while it shows the sent value', async () => {
    const put = later();
    const { p } = await loaded(STORED, { 'PUT admin/system-mail': [put.reply] });
    p.set('name', 'Example');
    p.set('replyTo', 'help@example.com');
    const run = p.save();
    p.set('name', 'Changed');
    put.answer({
      status: 422,
      body: { error: 'invalid', fields: { sender_name: { code: 'invalid' }, reply_to: { code: 'too_long' } } },
    });
    await run;
    expect(p.errors).toEqual({ replyTo: 'too_long' });
    expect(scrollTo).toHaveBeenCalledWith('sender');
    expect(p.dirty).toBe(true);
    expect(ui.toast).toBeNull();
  });

  it('a 422 on a field changed meanwhile shows the error toast', async () => {
    const put = later();
    const { p } = await loaded(STORED, { 'PUT admin/system-mail': [put.reply] });
    p.set('pass', 'pw');
    const run = p.save();
    p.set('pass', 'pw2');
    put.answer({ status: 422, body: { error: 'invalid', fields: { app_password: { code: 'invalid' } } } });
    await run;
    expect(p.serverErrors).toEqual({});
    expect(scrollTo).not.toHaveBeenCalled();
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
  });

  it('an app password typed while another administrator changed the server goes', async () => {
    const put = later();
    const { p } = await loaded(STORED, { 'PUT admin/system-mail': [put.reply] });
    p.set('name', 'Example');
    const run = p.save();
    p.set('pass', 'pw');
    put.answer({ body: { ...STORED, server_url: OTHER, sender_name: 'Example', has_secret: false } });
    await run;
    expect(p.draft.url).toBe(OTHER);
    expect(p.draft.pass).toBe('');
  });
  it('a server error keeps the inputs with the secret and the bar', async () => {
    const { p } = await loaded(STORED, { 'PUT admin/system-mail': [{ status: 500, body: { error: 'internal' } }] });
    p.set('pass', 'pw');
    await p.save();
    expect(p.draft.pass).toBe('pw');
    expect(p.dirty).toBe(true);
    expect(p.busy).toBe(false);
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
  });

  it('inputs made while saving stay; a second save does nothing meanwhile; discard is blocked', async () => {
    const put = later();
    const { p, api } = await loaded(STORED, { 'PUT admin/system-mail': [put.reply] });
    p.set('name', 'Example');
    const run = p.save();
    p.set('replyTo', 'help@example.com');
    await p.save();
    p.discard();
    expect(api.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    put.answer({ body: { ...STORED, sender_name: 'Example' } });
    await run;
    expect(p.edits).toEqual({ replyTo: 'help@example.com' });
    expect(p.dirty).toBe(true);
  });

  it('a test waits for a running save and then uses the stored secret', async () => {
    const put = later();
    const { p, api } = await loaded(STORED, {
      'PUT admin/system-mail': [put.reply],
      'POST admin/system-mail/test': [{ body: { identities: IDS, sent: false } }],
    });
    p.set('name', 'Example');
    const saving = p.save();
    const testing = p.test();
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    put.answer({ body: { ...STORED, sender_name: 'Example' } });
    await Promise.all([saving, testing]);
    expect(sent(api.calls)).toEqual(['GET admin/system-mail', 'PUT admin/system-mail', 'POST admin/system-mail/test']);
    expect(api.calls[2]?.body).not.toHaveProperty('app_password');
  });

  it('a load that started before a save does not overwrite its result', async () => {
    const get = later();
    const { p } = await loaded(STORED, {
      'PUT admin/system-mail': [{ body: { ...STORED, sender_name: 'Example' } }],
    });
    mockApi({
      'GET admin/system-mail': [get.reply],
      'PUT admin/system-mail': [{ body: { ...STORED, sender_name: 'Example' } }],
    });
    const loading = p.load();
    p.set('name', 'Example');
    await p.save();
    get.answer({ body: STORED });
    await loading;
    expect(p.saved.sender_name).toBe('Example');
  });

  it('only whitespace changed: toast without a request', async () => {
    const { p, api } = await loaded({ ...STORED, sender_name: 'Example' });
    p.set('name', 'Example ');
    p.showSecret = true;
    expect(p.dirty).toBe(true);
    await p.save();
    expect(ui.toast?.text).toBe('Changes saved');
    expect(p.dirty).toBe(false);
    expect(p.showSecret).toBe(false);
    expect(sent(api.calls)).toEqual(['GET admin/system-mail']);
  });

  it('401 when saving reloads the account', async () => {
    const { p, api } = await loaded(STORED, {
      'PUT admin/system-mail': [{ status: 401, body: { error: 'unauthorized' } }],
      'GET session': [{ status: 401, body: { error: 'unauthorized' } }],
    });
    p.set('name', 'Example');
    await p.save();
    await vi.waitFor(() => expect(session.user).toBeNull());
    expect(sent(api.calls)).toContain('GET session');
  });
});

describe('test email', () => {
  it('goes out from the stored account to the own address, whatever is typed', async () => {
    const { p, api } = await loaded(STORED, {
      'POST admin/system-mail/test': [{ body: { identities: IDS, sent: true } }],
    });
    p.set('name', 'Example');
    p.set('pass', 'new');
    expect(values(p)).toMatchObject({ mailToVal: 'alex@example.com', mailOk: true });
    await p.send();
    expect(api.calls[1]?.body).toEqual({ to: 'alex@example.com' });
    expect(ui.toast).toMatchObject({ text: 'Test email sent to alex@example.com', icon: 'ti-send', error: false });
  });

  it('an invalid recipient is marked at the field until the next input, nothing is sent', async () => {
    const { p, api } = await loaded(STORED);
    values(p).onMailTo('nobody');
    expect(values(p).mailToErr).toBeNull();
    await p.send();
    expect(values(p).mailToErr).toBe('Please enter a valid email address.');
    expect(ui.toast).toBeNull();
    values(p).onMailTo('nobody@example.com');
    expect(values(p).mailToErr).toBeNull();
    expect(sent(api.calls)).toEqual(['GET admin/system-mail']);
  });

  it('the limit is an error toast; without a connection nothing is sent', async () => {
    const { p, api } = await loaded(STORED, {
      'POST admin/system-mail/test': [{ status: 429, body: { error: 'rate_limited', retry_after: 300 } }],
    });
    await p.send();
    expect(ui.toast).toMatchObject({ text: 'Too many requests. Try again in 5 minutes.', error: true });
    expect(p.key).toBe('ok');
    const off = await loaded({ ...STORED, status: 'err', reason: 'unreachable' });
    await off.p.send();
    expect(sent(off.api.calls)).toEqual(['GET admin/system-mail']);
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('waits for a running save of the sender', async () => {
    const put = later();
    const { p, api } = await loaded(STORED, {
      'PUT admin/system-mail': [put.reply],
      'POST admin/system-mail/test': [{ body: { identities: IDS, sent: true } }],
    });
    p.set('name', 'Example');
    const saving = p.save();
    const sending = p.send();
    expect(values(p).mailSending).toBe(true);
    expect(sent(api.calls)).not.toContain('POST admin/system-mail/test');
    put.answer({ body: { ...STORED, sender_name: 'Example' } });
    await Promise.all([saving, sending]);
    expect(sent(api.calls).at(-1)).toBe('POST admin/system-mail/test');
    expect(values(p).mailSending).toBe(false);
  });

  it('if only the mail fails, the connection stays good; a sign-in failure ends it', async () => {
    const { p } = await loaded(STORED, {
      'POST admin/system-mail/test': [
        { status: 502, body: { error: 'mail_failed', reason: 'not_created' } },
        { status: 502, body: { error: 'mail_failed', reason: 'no_mailbox', role: 'sent' } },
      ],
    });
    await p.send();
    expect(ui.toast).toMatchObject({
      text: 'The test email to alex@example.com wasn’t sent. Please try again.',
      error: true,
    });
    expect(p.key).toBe('ok');
    await p.send();
    expect(p.key).toBe('err');
    expect(ui.toast?.text).toMatch(/“Sent” mailbox/);
  });

  it('a recipient the server rejects is marked at the field while it shows the sent address', async () => {
    const post = later();
    const { p, api } = await loaded(STORED, {
      'POST admin/system-mail/test': [
        { status: 422, body: { error: 'invalid', fields: { to: { code: 'invalid' } } } },
        post.reply,
      ],
    });
    await p.send();
    expect(values(p).mailToErr).toBe('Please enter a valid email address.');
    expect(p.key).toBe('ok');
    expect(ui.toast).toBeNull();
    values(p).onMailTo('help@example.com');
    const sending = p.send();
    await vi.waitFor(() => expect(api.calls).toHaveLength(3));
    values(p).onMailTo('other@example.com');
    post.answer({ status: 422, body: { error: 'invalid', fields: { to: { code: 'invalid' } } } });
    await sending;
    expect(values(p).mailToErr).toBeNull();
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
  });
});

describe('values', () => {
  it('inputs set the draft, "Discard" drops them and hides the app password again', async () => {
    const { p } = await loaded(STORED);
    const v = values(p);
    v.mailOn.url(OTHER);
    v.mailOn.user('other@example.com');
    v.mailOn.pass('pw');
    expect(p.draft).toMatchObject({ url: OTHER, user: 'other@example.com', pass: 'pw' });
    v.tgMailSent.onClick();
    expect(values(p).tgMailSent.on).toBe(false);
    p.showSecret = true;
    v.mailDiscard();
    expect(p.dirty).toBe(false);
    expect(p.showSecret).toBe(false);
    expect(values(p).tgMailSent.on).toBe(true);
  });

  it('the preview carries the name of the account’s identity, a sender name in its place', async () => {
    const { p } = await loaded(STORED);
    expect(values(p)).toMatchObject({ mailNamePh: 'Example Org', mailFrom: 'Example Org <noreply@example.com>' });
    p.set('name', ' Example Support ');
    expect(values(p).mailFrom).toBe('Example Support <noreply@example.com>');
    // The identity belongs to the stored account: another one typed has the hub's name until it is checked.
    p.set('name', '');
    p.set('user', 'other@example.com');
    expect(values(p)).toMatchObject({ mailNamePh: 'Roedy Hub', mailFrom: 'Roedy Hub <other@example.com>' });
    p.set('user', 'other@');
    expect(values(p).mailFrom).toBe('Roedy Hub');
  });

  it('the preview without an account is the hub’s name; an identity without a name shows the address alone', async () => {
    const none = await loaded(NO_MAIL);
    expect(values(none.p)).toMatchObject({ mailNamePh: 'Roedy Hub', mailFrom: 'Roedy Hub' });
    const { p } = await loaded({ ...STORED, identities: [{ id: 'i1', name: '', email: 'noreply@example.com' }] });
    expect(values(p)).toMatchObject({ mailNamePh: '', mailFrom: 'noreply@example.com' });
  });

  it('the preview names a valid reply-to address only', async () => {
    const { p } = await loaded(STORED);
    expect(values(p).mailReply).toBe('');
    p.set('replyTo', 'help@');
    expect(values(p).mailReply).toBe('');
    p.set('replyTo', ' help@example.com ');
    expect(values(p).mailReply).toBe('help@example.com');
  });
});
