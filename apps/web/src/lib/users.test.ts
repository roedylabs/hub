// Taken over from Roedy Mail (`apps/web/src/lib/users.test.ts`) without undo and the kept list; with the details,
// the hub's domain errors and the request-sequencing races.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, type Call } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { connectAccount, ui } from '@roedy/ui';
import { offlineApp, pairedApp, pendingApp } from '#lib/test/apps.ts';
import { sessionOf } from '#lib/test/session.ts';
import { signIn, TEST_USER } from '#lib/test/signed-in.ts';
import { personValues } from './person.ts';
import { UsersPage, rowsValues, usersValues, type ListedUser, type UserRow } from './users.svelte.ts';

const NOW = Date.parse('2026-10-26T12:00:00Z');
const before = (hours: number) => new Date(NOW - hours * 3600_000).toISOString();

const user = (id: string, name: string, extra: Partial<ListedUser> = {}): ListedUser => ({
  id,
  status: 'active',
  name,
  email: `${name.toLowerCase().replace(' ', '.')}@example.com`,
  role: 'user',
  mfa: false,
  last_seen_at: before(2),
  created_at: before(500),
  ...extra,
});
const invite = (id: string, email: string, extra: Partial<ListedUser> = {}): ListedUser => ({
  id,
  status: 'invited',
  name: null,
  email,
  role: 'user',
  created_at: before(1),
  invited_by: { id: TEST_USER.id, name: 'Alex Example' },
  mail_sent_at: before(1),
  expires_at: before(-167),
  expired: false,
  requested_at: null,
  ...extra,
});

const USERS: ListedUser[] = [
  user(TEST_USER.id, 'Alex Example', { email: TEST_USER.email, role: 'admin', last_seen_at: before(0) }),
  user('u1', 'Anna Baker', { role: 'admin', mfa: true, avatar: { color: 'sage' } }),
  user('u2', 'Luke Walker', { mfa: true, last_seen_at: before(26), avatar: { color: null } }),
  user('u3', 'Sophie Hamilton', { status: 'locked', last_seen_at: before(120) }),
  invite('i1', 'jane.smith@example.com', { name: 'Jane Smith' }),
  invite('i2', 'paul.long@example.com', { mail_sent_at: null }),
];

type Reply = Parameters<typeof mockApi>[0][string][number];
/** The same answer many times (lists load again after every action). */
const always = (reply: Reply, n = 30): Reply[] => Array.from({ length: n }, () => reply);
/** An answer that waits for `release`. */
function held() {
  let release: (answer: { status?: number; body?: unknown }) => void = () => {};
  const reply: Reply = () => new Promise((resolve) => (release = resolve));
  return { reply, release: (answer: { status?: number; body?: unknown }) => release(answer) };
}

beforeEach(() => {
  // Dates use the account's time zone, without one the host's: pinned, so "Oct 26, 2026" holds everywhere.
  vi.stubEnv('TZ', 'UTC');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  signIn('admin');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  session.config = null;
  session.user = null;
  prefs.reset();
  ui.reset();
});

type Routes = Parameters<typeof mockApi>[0];

/** The page's values with its rows at `now`. */
const values = (p: UsersPage, now = NOW) => ({ ...usersValues(p), rows: rowsValues(p, now) });
type Values = ReturnType<typeof values>;

/** A page started by `begin` with the test data; `GET users` answers with `server.users` (changeable by the test). */
async function started(begin: (p: UsersPage) => void, routes: Routes, users: ListedUser[], mail: string) {
  const server = { users };
  const api = mockApi({
    'GET users': always(() => ({ body: { users: server.users } })),
    'GET admin/system-mail': [{ body: { status: mail } }],
    ...routes,
  });
  const p = new UsersPage();
  begin(p);
  await vi.waitFor(() => expect(p.status).toBe('ready'));
  await tick();
  return { p, v: () => values(p), server, ...api };
}

/** The list, loaded. */
const loaded = (routes: Routes = {}, users = USERS, mail = 'ok') => started((p) => p.start(), routes, users, mail);

/** A person's page (`show`), loaded; `leave` is its way back to the list. */
async function opened(id: string, routes: Routes = {}, users = USERS, mail = 'ok') {
  const leave = vi.fn();
  return { ...(await started((p) => p.show(id, leave), routes, users, mail)), leave };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const row = (v: Values, name: string): UserRow => {
  const found = v.rows.find((r) => r.name === name);
  if (!found) throw new Error(`no row ${name}`);
  return found;
};
/** The values of a person's page. */
const person = (p: UsersPage, id: string, now = NOW) => {
  const page = personValues(p, id, now);
  if (page.state !== 'ready') throw new Error(`no person ${id}`);
  return page.person;
};
const listed = (p: UsersPage, id: string) => p.rows.find((u) => u.id === id);
const sent = (calls: Call[]) => calls.map((c) => `${c.method} ${c.path}`);
const loads = (calls: Call[]) => sent(calls).filter((c) => c === 'GET users').length;

describe('List', () => {
  it('loads users and invitations, sorted by name', async () => {
    const { v, calls } = await loaded();
    expect(v().rows.map((r) => r.name)).toEqual([
      'Alex Example',
      'Anna Baker',
      'Jane Smith',
      'Luke Walker',
      'paul.long@example.com',
      'Sophie Hamilton',
    ]);
    const { all, chips, value } = v().filter;
    expect([all, ...chips].map((f) => [f.label, f.count, f.icon])).toEqual([
      ['All', 6, 'ti-users'],
      ['Active', 3, 'ti-circle-check'],
      ['Invited', 2, 'ti-mail-forward'],
      ['Suspended', 1, 'ti-lock'],
    ]);
    expect(chips.map((c) => c.value)).toEqual(['active', 'invited', 'locked']);
    expect(value).toEqual([]);
    expect(v()).toMatchObject({ hasRows: true, noMail: false, empty: null, selection: null });
    expect(sent(calls)).toEqual(['GET users', 'GET admin/system-mail', 'GET admin/apps']);
  });

  it('shows the own account as "You", online, and not selectable', async () => {
    const { p, v } = await loaded();
    expect(row(v(), 'Alex Example')).toMatchObject({
      isMe: true,
      online: true,
      last: 'Now',
      lastTone: 'ok',
      ckLabel: 'You can’t select your own account',
      sel: false,
    });
    // Only the own account is known to be online.
    expect(
      v()
        .rows.filter((r) => r.online)
        .map((r) => r.name),
    ).toEqual(['Alex Example']);
    p.toggleSelect(TEST_USER.id);
    expect(p.selected).toEqual([]);
  });

  it('describes rows: role, multi-factor, status and what follows it', async () => {
    const { v } = await loaded();
    expect(row(v(), 'Anna Baker')).toMatchObject({
      initials: 'AB',
      sub: 'anna.baker@example.com',
      photo: null,
      role: 'Administrator',
      roleIcon: 'ti-crown',
      mfa: true,
      state: 'active',
      st: 'Active',
      last: '2 hours ago',
      lastTone: 'quiet',
      extra: '',
      ckLabel: 'Select Anna Baker',
      aria: 'Anna Baker, anna.baker@example.com, Administrator, Multi-factor enabled, Active',
    });
    expect(row(v(), 'Luke Walker').last).toBe('26 hours ago');
    // The initials on the colour the person picked; without one the hub's apricot, as everywhere.
    expect(row(v(), 'Anna Baker')).toMatchObject({ bg: '#94c48d', fg: '#13300f' });
    expect(row(v(), 'Luke Walker')).toMatchObject({ bg: '#f5a06e', fg: '#3a1b06' });
    expect(row(v(), 'Sophie Hamilton')).toMatchObject({ bg: '#f5a06e', fg: '#3a1b06' });
    expect(row(v(), 'Sophie Hamilton')).toMatchObject({
      state: 'locked',
      st: 'Suspended',
      last: 'Last seen 5 days ago',
    });
    expect(row(v(), 'Jane Smith')).toMatchObject({
      bg: '#f5a06e',
      fg: '#3a1b06',
      state: 'invited',
      st: 'Invited',
      last: 'Invited 1 hour ago',
      lastTone: 'quiet',
      extra: '',
    });
    // Not sent: red under the status, and on the phone after role and status.
    expect(row(v(), 'paul.long@example.com')).toMatchObject({
      sub: 'Invitation pending',
      initials: 'P',
      bg: 'var(--sunken)',
      fg: 'var(--mfg)',
      mfa: false,
      state: 'invited',
      last: 'Not sent',
      lastTone: 'err',
      extra: 'Not sent',
    });
  });

  it('shows the hint without system mail; a person’s page explains the invitation', async () => {
    const { p, v } = await loaded({}, USERS, 'none');
    expect(v().noMail).toBe(true);
    expect(person(p, 'i2').invitation?.banner).toMatchObject({
      text: 'Without system emails, no invitation is sent. Copy the link and share it yourself.',
      buttons: [{ label: 'Copy link' }],
    });
  });

  it('assumes a system mail if its state cannot be loaded', async () => {
    const { v } = await loaded({ 'GET admin/system-mail': [{ status: 500, body: { error: 'internal' } }] });
    expect(v().noMail).toBe(false);
  });

  it('marks expired invitations and names the expiry date for valid ones', async () => {
    // `expired` of the API only applies on loading: `expires_at` is what counts.
    const old = invite('i3', 'eve.ross@example.com', { name: 'Eve Ross', expires_at: before(5), expired: false });
    const { p, v } = await loaded({}, [...USERS, old]);
    expect(row(v(), 'Eve Ross')).toMatchObject({ state: 'expired', st: 'Expired', last: 'on Oct 26, 2026' });
    expect(person(p, 'i3').invitation).toMatchObject({
      expired: true,
      valid: 'Expired on Oct 26, 2026',
      banner: {
        text: 'This invitation has expired and the link no longer works. Resend it, or extend it and share the link yourself.',
      },
    });
    expect(person(p, 'i1').invitation).toMatchObject({
      expired: false,
      valid: 'Valid until Nov 2, 2026',
      banner: null,
    });
  });

  it('shows that the invitee asked for a new invitation (`requested_at`)', async () => {
    const asked = invite('i3', 'eve.ross@example.com', {
      expires_at: before(30),
      expired: true,
      requested_at: before(3),
    });
    const { p, v } = await loaded({}, [...USERS, asked]);
    expect(row(v(), 'eve.ross@example.com')).toMatchObject({
      state: 'expired',
      last: 'New invitation requested',
      lastTone: 'deep',
      extra: 'New invitation requested',
    });
    expect(person(p, 'i3').invitation?.banner?.text).toBe(
      'The invitee asked for a new invitation 3 hours ago. Resend it, or extend it and share the link yourself.',
    );
  });

  it('explains requested and expired invitations without system mail without "Resend"', async () => {
    const asked = invite('i3', 'eve.ross@example.com', {
      expires_at: before(30),
      expired: true,
      requested_at: before(3),
    });
    const old = invite('i4', 'tim.ross@example.com', { expires_at: before(5), expired: true, mail_sent_at: null });
    const { p } = await loaded({}, [...USERS, asked, old], 'none');
    expect(person(p, 'i3').invitation?.banner?.text).toBe(
      'The invitee asked for a new invitation 3 hours ago. Extend it and share the link yourself.',
    );
    expect(person(p, 'i4').invitation?.banner).toMatchObject({
      text: 'This invitation has expired and the link no longer works. Extend it and share the link yourself.',
      buttons: [{ label: 'Extend' }],
    });
  });

  it('counts thousands in the number format of the settings', async () => {
    const crowd = Array.from({ length: 1234 }, (_, i) => ({
      ...USERS[1]!,
      id: `c${i}`,
      name: `Person ${i}`,
      email: `person${i}@example.com`,
    }));
    const { p, v } = await loaded({}, crowd);
    expect(v().filter.all).toMatchObject({ count: 1234, countLabel: '1,234 people' });
    p.toggleAll();
    expect(v().selection?.rolesTitle).toBe('Role for 1,234 people');
  });

  it('searches, filters, sorts and resets locally', async () => {
    const { p, v, calls } = await loaded();
    p.setQuery('BAKER');
    expect(v().rows.map((r) => r.name)).toEqual(['Anna Baker']);
    p.setQuery('long@');
    expect(v().rows.map((r) => r.name)).toEqual(['paul.long@example.com']);
    // The counts follow the search.
    const counts = () => [v().filter.all, ...v().filter.chips].map((f) => [f.count, f.countLabel]);
    expect(counts()).toEqual([
      [1, '1 person'],
      [0, '0 people'],
      [1, '1 person'],
      [0, '0 people'],
    ]);
    p.setQuery('xyz');
    expect(v()).toMatchObject({
      hasRows: false,
      empty: {
        query: true,
        title: 'No results for “xyz”',
        text: 'Check the spelling, or search for the email address.',
        canReset: true,
      },
    });
    v().empty?.reset();
    expect(p.q).toBe('');
    v().filter.onchange(['invited']);
    expect(v().filter.value).toEqual(['invited']);
    expect(p.filter).toBe('invited');
    expect(v().rows.map((r) => r.name)).toEqual(['Jane Smith', 'paul.long@example.com']);
    p.resetFilter();
    expect(v().heads.map((h) => [h.label, h.on, h.asc, h.aria])).toEqual([
      ['Name', true, true, 'Sort by Name'],
      ['Role', false, false, 'Sort by Role'],
      ['Status', false, false, 'Sort by Status'],
    ]);
    v().heads[2]?.sort();
    expect(v().rows.map((r) => r.state)).toEqual(['active', 'active', 'active', 'invited', 'invited', 'locked']);
    expect(v().heads[2]).toMatchObject({ on: true, asc: true });
    v().heads[2]?.sort();
    expect(v().heads[2]?.asc).toBe(false);
    expect(v().rows[0]?.state).toBe('locked');
    p.sortBy('role');
    expect(
      v()
        .rows.slice(0, 2)
        .map((r) => r.role),
    ).toEqual(['Administrator', 'Administrator']);
    // Typing and sorting send nothing: the search works on the loaded list.
    expect(loads(calls)).toBe(1);
  });

  it('says when nobody has the status of the filter', async () => {
    const { p, v } = await loaded(
      {},
      USERS.filter((u) => u.status !== 'locked'),
    );
    p.setFilter('locked');
    expect(v()).toMatchObject({
      hasRows: false,
      empty: {
        query: false,
        title: 'No users in this view',
        text: 'Nobody has this status right now.',
        canReset: true,
      },
    });
    v().empty?.reset();
    expect(v()).toMatchObject({ hasRows: true, empty: null });
  });

  it('shows the card if the first load fails, with the reason', async () => {
    mockApi({ 'GET users': [{ status: 500, body: { error: 'internal' } }] });
    const p = new UsersPage();
    await p.load();
    expect(p.status).toBe('failed');
    expect(p.failure).toBe('That didn’t work. Please try again.');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    // The card stays with its busy "Try again" until the response.
    const retry = p.retryList();
    expect(p).toMatchObject({ status: 'failed', retrying: true });
    await retry;
    expect(p).toMatchObject({ status: 'failed', retrying: false, failure: 'No connection. Please try again.' });
  });

  it('loads the page again on a person\'s "Try again" (the frame busy)', async () => {
    mockApi({ 'GET users': [{ status: 500, body: { error: 'internal' } }, { body: { users: USERS } }] });
    const p = new UsersPage();
    await p.load();
    const retry = p.retry();
    expect(p.status).toBe('loading');
    await retry;
    expect(p.status).toBe('ready');
  });

  it('names the wait time if the first load is rate-limited', async () => {
    mockApi({ 'GET users': [{ status: 429, body: { error: 'rate_limited', retry_after: 20 } }] });
    const p = new UsersPage();
    await p.load();
    expect(p.failure).toBe('Too many requests. Try again in 20 seconds.');
  });

  it('keeps the list with an error toast if a reload fails', async () => {
    const { p } = await loaded({ 'GET users': [{ body: { users: USERS } }, { status: 500, body: {} }] });
    await p.load();
    expect(p.status).toBe('ready');
    expect(p.rows).toHaveLength(6);
    expect(ui.toast).toMatchObject({ text: 'Couldn’t update the list.', error: true });
  });

  it('reloads the account without a session', async () => {
    mockApi({
      'GET users': [{ status: 401, body: { error: 'unauthorized' } }],
      'GET session': [{ status: 401, body: { error: 'unauthorized' } }],
    });
    const p = new UsersPage();
    await p.load();
    await vi.waitFor(() => expect(session.authed).toBe(false));
  });

  it('discards an older list that arrives after a newer one', async () => {
    const slow = held();
    mockApi({ 'GET users': [slow.reply, { body: { users: USERS.slice(0, 2) } }] });
    const p = new UsersPage();
    const first = p.load();
    await p.load();
    slow.release({ body: { users: USERS } });
    await first;
    expect(p.rows).toHaveLength(2);
  });

  it('writes nothing after leaving the page', async () => {
    const slow = held();
    const mail = held();
    mockApi({ 'GET users': [slow.reply], 'GET admin/system-mail': [mail.reply] });
    const p = new UsersPage();
    p.start();
    p.dispose();
    slow.release({ body: { users: USERS } });
    mail.release({ body: { status: 'none' } });
    await tick();
    expect(p.rows).toEqual([]);
    expect(p.status).toBe('loading');
    expect(p.hasMail).toBe(true);
    // The connection returning loads nothing any more either.
    p.reload();
    expect(p.status).toBe('loading');
  });

  it('asks for nothing once more after leaving the page, also if the connection returned while it was on its way', async () => {
    const [users, mail, apps] = [held(), held(), held()];
    const { calls } = mockApi({
      'GET users': [users.reply],
      'GET admin/system-mail': [mail.reply],
      'GET admin/apps': [apps.reply],
    });
    const p = new UsersPage();
    p.start();
    p.reload();
    p.dispose();
    for (const request of [users, mail, apps]) request.release({ status: 500, body: { error: 'internal' } });
    await tick();
    expect(sent(calls)).toEqual(['GET users', 'GET admin/system-mail', 'GET admin/apps']);
  });

  it('loads again when the connection returns, after a failure with the card\'s busy "Try again"', async () => {
    const { calls } = mockApi({
      'GET users': [{ status: 500, body: { error: 'internal' } }, { body: { users: USERS } }],
      'GET admin/system-mail': always({ body: { status: 'none' } }, 2),
    });
    const p = new UsersPage();
    await p.load();
    expect(p.status).toBe('failed');
    p.reload();
    expect(p).toMatchObject({ status: 'failed', retrying: true });
    await vi.waitFor(() => expect(p.status).toBe('ready'));
    expect(p.retrying).toBe(false);
    expect(p.rows).toHaveLength(6);
    await vi.waitFor(() => expect(p.hasMail).toBe(false));
    expect(sent(calls)).toEqual(['GET users', 'GET users', 'GET admin/system-mail', 'GET admin/apps']);
  });

  it('loads once more if the connection returns while "Try again" runs and that try fails', async () => {
    const slow = held();
    const { calls } = mockApi({
      'GET users': [{ status: 500, body: { error: 'internal' } }, slow.reply, { body: { users: USERS } }],
      'GET admin/system-mail': always({ body: { status: 'none' } }, 2),
    });
    const p = new UsersPage();
    await p.load();
    const retry = p.retryList();
    p.reload();
    expect(p).toMatchObject({ status: 'failed', retrying: true });
    slow.release({ status: 500, body: { error: 'internal' } });
    await retry;
    expect(p).toMatchObject({ status: 'ready', retrying: false });
    expect(sent(calls).filter((c) => c === 'GET users')).toHaveLength(3);
  });

  it('does not drop the first load when its own answer brings the connection back: only what fails loads again', async () => {
    const [users, mail, apps] = [held(), held(), held()];
    const { calls } = mockApi({
      'GET users': [users.reply],
      'GET admin/system-mail': [mail.reply, { body: { status: 'none' } }],
      'GET admin/apps': [apps.reply],
    });
    const p = new UsersPage();
    p.start();
    p.reload();
    await tick();
    expect(sent(calls)).toEqual(['GET users', 'GET admin/system-mail', 'GET admin/apps']);
    users.release({ body: { users: USERS } });
    apps.release({ body: { apps: [pairedApp()] } });
    mail.release({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(p.hasMail).toBe(false));
    await tick();
    expect([p.status, p.retrying, p.rows.length, p.apps.length]).toEqual(['ready', false, 6, 1]);
    expect(sent(calls).slice(3)).toEqual(['GET admin/system-mail']);
  });

  it('shows the card with its busy "Try again" while a first load that failed is sent once more', async () => {
    const [first, second] = [held(), held()];
    mockApi({ 'GET users': [first.reply, second.reply], 'GET admin/system-mail': always({ body: { status: 'ok' } }) });
    const p = new UsersPage();
    p.start();
    expect(p).toMatchObject({ status: 'loading', retrying: false });
    p.reload();
    first.release({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(p).toMatchObject({ status: 'failed', retrying: true }));
    second.release({ body: { users: USERS } });
    await vi.waitFor(() => expect(p).toMatchObject({ status: 'ready', retrying: false }));
  });

  it('loads no more if the try that ran when the connection returned succeeds', async () => {
    const slow = held();
    const { calls } = mockApi({
      'GET users': [{ status: 500, body: { error: 'internal' } }, slow.reply],
      'GET admin/system-mail': always({ body: { status: 'none' } }, 2),
    });
    const p = new UsersPage();
    await p.load();
    const retry = p.retryList();
    p.reload();
    slow.release({ body: { users: USERS } });
    await retry;
    expect(p).toMatchObject({ status: 'ready', retrying: false });
    expect(sent(calls).filter((c) => c === 'GET users')).toHaveLength(2);
  });
});

describe('A person’s details', () => {
  const details = (sessions: { created_at: string; last_seen_at: string | null }[], codes = null as unknown) => ({
    body: { user: { ...USERS[1], sessions, recovery_codes: codes } },
  });

  it('loads devices and recovery codes on an account’s page, not for an invitation', async () => {
    const { p } = await opened('u1', {
      'GET users/u1': [
        details(
          [
            { created_at: before(50), last_seen_at: before(1) },
            { created_at: before(10), last_seen_at: null },
          ],
          { unused: 8, total: 10 },
        ),
      ],
    });
    await vi.waitFor(() => expect(p.details?.status).toBe('ready'));
    expect(person(p, 'u1').security).toMatchObject({
      loading: false,
      devices: 'Signed in on 2 devices · last active 1 hour ago',
      codes: '8 of 10 recovery codes left',
    });
    const invitation = await opened('i1');
    expect(invitation.p.details).toBeNull();
    expect(sent(invitation.calls)).not.toContain('GET users/i1');
  });

  it('names a single device, none and missing codes', async () => {
    const { p } = await opened('u1', {
      'GET users/u1': [details([{ created_at: before(5), last_seen_at: before(5) }]), details([])],
    });
    await vi.waitFor(() => expect(p.details?.status).toBe('ready'));
    expect(person(p, 'u1').security).toMatchObject({
      devices: 'Signed in on 1 device · active 5 hours ago',
      codes: 'No recovery codes',
    });
    await p.loadDetails('u1');
    expect(person(p, 'u1').security?.devices).toBe('Not signed in on any device');
  });

  it('takes only the latest details request', async () => {
    const first = held();
    const { p } = await opened('u1', { 'GET users/u1': [first.reply, details([])] });
    await p.loadDetails('u1');
    expect(p.details).toMatchObject({ id: 'u1', status: 'ready', data: { sessions: [] } });
    first.release(details([{ created_at: before(1), last_seen_at: before(1) }]));
    await tick();
    expect(p.details).toMatchObject({ data: { sessions: [] } });
  });

  it('keeps the details while the list reloads', async () => {
    const slow = held();
    const { p, server } = await opened('u1', { 'GET users/u1': [details([])] });
    await vi.waitFor(() => expect(p.details?.status).toBe('ready'));
    mockApi({ 'GET users': [slow.reply] });
    const reload = p.load();
    slow.release({ body: { users: server.users } });
    await reload;
    expect(p.details?.status).toBe('ready');
  });

  it('drops the details when a reload no longer has the person', async () => {
    const slow = held();
    const { p, server } = await opened('u1', { 'GET users/u1': [slow.reply] });
    server.users = USERS.filter((u) => u.id !== 'u1');
    await p.load();
    expect(p.details).toBeNull();
    slow.release(details([]));
    await tick();
    expect(p.details).toBeNull();
    expect(personValues(p, 'u1', NOW).state).toBe('gone');
  });

  it('offers "Try again" if the details fail', async () => {
    const { p } = await opened('u1', {
      'GET users/u1': [{ status: 500, body: { error: 'internal' } }, details([])],
    });
    await vi.waitFor(() => expect(p.details?.status).toBe('failed'));
    expect(person(p, 'u1').security).toMatchObject({ failed: true, loading: false });
    person(p, 'u1').security?.retry();
    await vi.waitFor(() => expect(p.details?.status).toBe('ready'));
  });

  it('loads them again once the connection is back if they had failed to, else not', async () => {
    const { p, calls } = await opened('u1', {
      'GET users/u1': [{ status: 500, body: { error: 'internal' } }, details([])],
    });
    const asked = () => sent(calls).filter((c) => c === 'GET users/u1').length;
    await vi.waitFor(() => expect(p.details?.status).toBe('failed'));
    // Not with every list.
    await p.load();
    await tick();
    expect(asked()).toBe(1);
    p.reload();
    await vi.waitFor(() => expect(p.details?.status).toBe('ready'));
    p.reload();
    await tick();
    expect(asked()).toBe(2);
  });

  it('lets "Try again" go on when the connection returns meanwhile, as its own answer may have brought it back', async () => {
    const slow = held();
    const { p, calls } = await opened('u1', {
      'GET users/u1': [{ status: 500, body: { error: 'internal' } }, slow.reply],
    });
    await vi.waitFor(() => expect(p.details?.status).toBe('failed'));
    person(p, 'u1').security?.retry();
    p.reload();
    slow.release(details([]));
    await vi.waitFor(() => expect(p.details?.status).toBe('ready'));
    expect(sent(calls).filter((c) => c === 'GET users/u1')).toHaveLength(2);
  });

  it('reloads the list if the person is gone (`not_found`), without a toast', async () => {
    const gone = held();
    const { p, calls, server } = await opened('u1', { 'GET users/u1': [gone.reply] });
    server.users = USERS.filter((u) => u.id !== 'u1');
    gone.release({ status: 404, body: { error: 'not_found' } });
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
    await vi.waitFor(() => expect(personValues(p, 'u1', NOW).state).toBe('gone'));
    expect(p.details).toBeNull();
    expect(ui.toast).toBeNull();
  });
});

describe('Selection', () => {
  it('selects all except the own account and shows matching actions', async () => {
    const { p, v } = await loaded();
    expect(v().all).toMatchObject({ on: false, icon: 'ti-check', disabled: false });
    p.toggleSelect('u2');
    expect(v().selection).toMatchObject({ count: 1, canLock: true, canUnlock: false, canAccess: false });
    expect(v().all).toMatchObject({ on: 'mixed', icon: 'ti-minus' });
    expect(row(v(), 'Luke Walker')).toMatchObject({ sel: true, ckLabel: 'Deselect Luke Walker' });
    v().all.toggle();
    expect(p.selected).not.toContain(TEST_USER.id);
    expect(v().all.on).toBe(true);
    expect(v().selection).toMatchObject({ count: 5, canLock: true, canUnlock: true });
    v().all.toggle();
    expect(p.selected).toEqual([]);
    expect(v().selection).toBeNull();
    // Nobody to select: only the own account is in view.
    p.setQuery('Alex');
    expect(v().all).toMatchObject({ on: false, disabled: true });
    v().all.toggle();
    expect(p.selected).toEqual([]);
  });

  it('changes the role of the selection from the list above its bar (`users/bulk`) and reloads', async () => {
    const { p, v, calls } = await loaded({ 'POST users/bulk': [{ body: { changed: ['u2', 'u3'] } }] });
    p.toggleSelect('u2');
    p.toggleSelect('u3');
    p.toggleSelect('u1');
    const sel = () => v().selection;
    expect(sel()?.rolesTitle).toBe('Role for 3 people');
    sel()?.toggleRoles();
    expect(sel()?.rolesOpen).toBe(true);
    // The selected people's roles differ: none is chosen.
    expect(sel()?.roles.map((r) => [r.label, r.on])).toEqual([
      ['Administrator', false],
      ['User', false],
    ]);
    sel()?.roles[0]?.pick();
    expect(sel()?.rolesOpen).toBe(false);
    // Shown at once, sent at once.
    expect(listed(p, 'u2')?.role).toBe('admin');
    expect(calls.at(-1)).toMatchObject({
      path: 'users/bulk',
      body: { action: 'role', ids: ['u2', 'u3'], role: 'admin' },
    });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Role changed for 2 people'));
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
  });

  it('names one selected person and closes the list of roles with the search, the filter or the selection', async () => {
    const { p, v, calls } = await loaded({ 'POST users/bulk': [{ body: { changed: ['u2'] } }] });
    p.toggleSelect('u2');
    const sel = () => v().selection;
    expect(sel()?.rolesTitle).toBe('Role for Luke Walker');
    expect(sel()?.roles.map((r) => r.on)).toEqual([false, true]);
    sel()?.toggleRoles();
    p.setQuery('Luke');
    expect(sel()?.rolesOpen).toBe(false);
    sel()?.toggleRoles();
    p.setFilter('active');
    expect(sel()?.rolesOpen).toBe(false);
    sel()?.toggleRoles();
    sel()?.toggleRoles();
    expect(sel()?.rolesOpen).toBe(false);
    // The role the selection has already: nothing to send.
    sel()?.roles[1]?.pick();
    expect(calls.filter((c) => c.path === 'users/bulk')).toEqual([]);
    sel()?.toggleRoles();
    p.toggleSelect('u2');
    expect(p.rolesOpen).toBe(false);
    expect(v().selection).toBeNull();
    // Without a selection the list does not open.
    p.toggleRoles();
    expect(p.rolesOpen).toBe(false);
    p.toggleSelect('u2');
    sel()?.roles[0]?.pick();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Role changed for Luke Walker'));
  });

  it('suspends and removes the selection once the server answers, reactivates at once', async () => {
    const lock = held();
    const { p, v, calls, server } = await loaded({
      'POST users/bulk': [lock.reply, { body: { changed: ['u1'] } }, { body: { changed: ['u1', 'i2'] } }],
    });
    p.toggleSelect('u1');
    p.toggleSelect('u2');
    v().selection?.lock();
    expect(ui.confirm).toMatchObject({
      title: 'Suspend 2 people?',
      text: 'The selected people will be signed out immediately and can’t sign in again until you reactivate their accounts.',
      ok: 'Suspend',
      danger: true,
    });
    ui.confirmOk();
    // The confirmation waits for the server; the rows change with its answer.
    expect(ui.confirmBusy).toBe(true);
    expect(listed(p, 'u1')?.status).toBe('active');
    expect(calls.at(-1)?.body).toEqual({ action: 'lock', ids: ['u1', 'u2'] });
    server.users = USERS.map((u) => (u.id === 'u1' || u.id === 'u2' ? { ...u, status: 'locked' as const } : u));
    lock.release({ body: { changed: ['u1', 'u2'] } });
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(listed(p, 'u1')?.status).toBe('locked');
    expect(ui.toast?.text).toBe('2 people suspended');
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
    p.selected = ['u1'];
    v().selection?.unlock();
    expect(listed(p, 'u1')?.status).toBe('active');
    expect(calls.at(-1)?.body).toEqual({ action: 'unlock', ids: ['u1'] });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Anna Baker reactivated'));
    p.selected = ['u1', 'i2'];
    v().selection?.remove();
    expect(ui.confirm).toMatchObject({
      title: 'Remove 2 people?',
      text: 'The selected people will be signed out and lose access to Roedy Hub immediately. Pending invitations are revoked.',
      ok: 'Remove',
    });
    server.users = server.users.filter((u) => u.id !== 'u1' && u.id !== 'i2');
    ui.confirmOk();
    expect(listed(p, 'u1')).toBeDefined();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(listed(p, 'u1')).toBeUndefined();
    expect(p.selected).toEqual([]);
    expect(calls.filter((c) => c.path === 'users/bulk').at(-1)?.body).toEqual({ action: 'remove', ids: ['u1', 'i2'] });
    expect(ui.toast?.text).toBe('2 people removed');
  });

  it('keeps rows and selection with the error toast when removing the selection fails', async () => {
    const { p, v } = await loaded({ 'POST users/bulk': [{ status: 500, body: { error: 'internal' } }] });
    p.selected = ['u1', 'u2'];
    v().selection?.remove();
    ui.confirmOk();
    await vi.waitFor(() =>
      expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true }),
    );
    expect(ui.confirm).toBeNull();
    expect([listed(p, 'u1')?.id, listed(p, 'u2')?.id]).toEqual(['u1', 'u2']);
    expect(p.selected).toEqual(['u1', 'u2']);
  });

  it('says so when a bulk action changed nothing (e.g. only the last administrator)', async () => {
    const { p, v, calls } = await loaded({ 'POST users/bulk': [{ body: { changed: [] } }] });
    p.selected = ['u1'];
    v().selection?.lock();
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Nothing was changed.', error: true }));
    // The reload shows the server's state.
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
    expect(listed(p, 'u1')?.status).toBe('active');
  });

  it('keeps only what the server changed and names it, even if the reload fails', async () => {
    const { p, v } = await loaded();
    const { calls } = mockApi({
      'POST users/bulk': [{ body: { changed: ['u1'] } }, { body: { changed: ['i2'] } }],
      'GET users': always({ status: 500, body: { error: 'internal' } }),
    });
    const show = vi.spyOn(ui.toasts, 'show');
    p.selected = ['u1', 'u2'];
    v().selection?.lock();
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ error: true }));
    expect(loads(calls)).toBe(1);
    // The server skipped Luke Walker: his row stays as it was.
    expect(show).toHaveBeenCalledWith('Anna Baker suspended');
    expect([listed(p, 'u1')?.status, listed(p, 'u2')?.status]).toEqual(['locked', 'active']);
    // A skipped removal stays, with its selection.
    p.selected = ['u2', 'i2'];
    v().selection?.remove();
    ui.confirmOk();
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
    expect(show).toHaveBeenLastCalledWith('paul.long@example.com removed');
    expect(listed(p, 'i2')).toBeUndefined();
    expect(listed(p, 'u2')?.status).toBe('active');
    expect(p.selected).toEqual(['u2']);
    show.mockRestore();
  });

  it('asks before revoking a single invitation and reports it as removed', async () => {
    const { p, v } = await loaded({ 'POST users/bulk': [{ body: { changed: ['i2'] } }] });
    p.toggleSelect('i2');
    v().selection?.remove();
    expect(ui.confirm).toMatchObject({
      title: 'Revoke invitation?',
      text: 'The link in the invitation to paul.long@example.com will stop working.',
      ok: 'Revoke',
    });
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('paul.long@example.com removed'));
  });
});

describe('Inviting', () => {
  it('turns separators into chips, checks addresses and locks the name with several', async () => {
    const { p, v } = await loaded();
    p.toggleSelect('u2');
    p.openInvite();
    // Inviting keeps the selection.
    expect(p.selected).toEqual(['u2']);
    const f = () => v().invite;
    expect(f()).toMatchObject({
      off: false,
      text: 'Invitees receive an email with a link to set up their account.',
      placeholder: 'name@example.com',
      hint: 'Separate addresses with commas, spaces, or Enter. Invitees receive an email with a link.',
      hintMobile: 'Separate multiple addresses with commas.',
      ok: 'Send invitation',
      okIcon: 'ti-send',
      disabled: true,
      nameOff: false,
      namePlaceholder: 'Last name, first name',
      access: [],
      err: '',
      errs: [],
    });
    expect(f()?.roles.map((r) => [r.role, r.label, r.on])).toEqual([
      ['admin', 'Administrator', false],
      ['user', 'User', true],
    ]);
    f()?.onEmail('eve.ross@example.com');
    expect(f()).toMatchObject({ ok: 'Send invitation', disabled: false });
    f()?.onEmail('eve.ross@example.com, Eve.Ross@example.com;anna.baker@example.com broken@ x');
    expect(p.invite?.list).toEqual(['eve.ross@example.com', 'anna.baker@example.com', 'broken@']);
    expect(f()?.email).toBe('x');
    expect(f()?.chips.map((c) => [c.email, c.bad, c.rmLabel])).toEqual([
      ['eve.ross@example.com', false, 'Remove eve.ross@example.com'],
      ['anna.baker@example.com', true, 'Remove anna.baker@example.com'],
      ['broken@', true, 'Remove broken@'],
    ]);
    expect(f()).toMatchObject({
      errs: ['anna.baker@example.com already belongs to an account.', '“broken@” isn’t a valid email address.'],
      err: '',
      disabled: true,
      name: '',
      nameOff: true,
      namePlaceholder: 'Only for a single address',
      placeholder: '',
    });
    f()?.chips[2]?.remove();
    expect(f()?.errs).toEqual(['anna.baker@example.com already belongs to an account.']);
    f()?.chips[1]?.remove();
    f()?.onEmail('broken');
    f()?.blur();
    expect(f()?.errs).toEqual(['“broken” isn’t a valid email address.']);
    const key = (k: string) => {
      const event = { key: k, preventDefault: vi.fn() };
      f()?.key(event);
      return event;
    };
    expect(key('Backspace').preventDefault).not.toHaveBeenCalled();
    expect(p.invite?.list).toEqual(['eve.ross@example.com']);
    f()?.onEmail('tim.brown@example.com');
    expect(key('Enter').preventDefault).toHaveBeenCalled();
    expect(p.invite?.list).toEqual(['eve.ross@example.com', 'tim.brown@example.com']);
    expect(f()?.ok).toBe('Send 2 invitations');
    f()?.roles[0]?.pick();
    expect(p.invite?.role).toBe('admin');
    f()?.cancel();
    expect(v().invite).toBeNull();
  });

  it('says "create" instead of "send" without system mail', async () => {
    const { p, v } = await loaded({}, USERS, 'none');
    p.openInvite();
    const hint = 'Separate addresses with commas, spaces, or Enter. You can then copy the invitation link.';
    expect(v().invite).toMatchObject({
      off: true,
      text: 'No system email is set up: you share the link yourself afterwards.',
      hint,
      hintMobile: hint,
      okIcon: 'ti-link',
    });
    p.inviteInput('tim.brown@example.com eve.ross@example.com');
    expect(v().invite?.ok).toBe('Create 2 invitations');
    p.removeChip('tim.brown@example.com');
    p.inviteInput('');
    expect(v().invite?.ok).toBe('Create invitation');
  });

  it('sends addresses, role and name and reports success', async () => {
    const { p, v, calls } = await loaded({
      'POST invites': [
        { status: 201, body: { invites: [{ id: 'n1', email: 'jane@example.com', sent: true }], system_mail: true } },
      ],
    });
    p.openInvite();
    p.inviteInput('jane@example.com');
    p.inviteName('  Jane\tSmith ');
    p.inviteRole('admin');
    p.setFilter('locked');
    await p.sendInvites();
    expect(calls.find((c) => c.path === 'invites')?.body).toEqual({
      emails: ['jane@example.com'],
      role: 'admin',
      name: 'Jane Smith',
    });
    expect(v()).toMatchObject({ invite: null, result: null });
    expect(p.filter).toBe('all');
    expect(ui.toast).toMatchObject({ text: 'Invitation sent', error: false });
    expect(sent(calls).at(-1)).toBe('GET users');
  });

  it('shows the result with "Copy link" if a mail did not go out (`sent: false`)', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const nina = invite('n2', 'nina@example.com', { mail_sent_at: null });
    const added = [...USERS, invite('n1', 'eve@example.com'), nina];
    const { p, v, server } = await loaded({
      'POST invites': [
        {
          status: 201,
          body: {
            invites: [
              { id: 'n1', email: 'eve@example.com', sent: true },
              { id: 'n2', email: 'nina@example.com', sent: false },
            ],
            system_mail: true,
          },
        },
      ],
      'GET invites/n2/link': [{ body: { url: 'https://hub.example.com/invite/abc' } }],
      'POST invites/n2/resend': [{ body: { invite: { ...nina, mail_sent_at: before(0) } } }],
    });
    server.users = added;
    p.openInvite();
    p.inviteInput('eve@example.com nina@example.com');
    await p.sendInvites();
    expect(v().invite).toBeNull();
    expect(v().result).toMatchObject({
      off: false,
      icon: 'ti-alert-triangle',
      title: '1 invitation sent, 1 couldn’t be sent',
      text: 'The invitation to this address has been created. Copy the link and share it yourself, or resend the invitation later.',
    });
    expect(v().result?.rows.map((r) => [r.email, r.copied])).toEqual([['nina@example.com', false]]);
    expect(ui.toast).toBeNull();
    v().result?.rows[0]?.copy();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('https://hub.example.com/invite/abc'));
    // The button says so: "Copied".
    await vi.waitFor(() => expect(v().result?.rows[0]?.copied).toBe(true));
    // After a successful resend the row disappears from the result, and with it the result.
    server.users = [...USERS, invite('n1', 'eve@example.com'), { ...nina, mail_sent_at: before(0) }];
    await p.resend(listed(p, 'n2') as ListedUser);
    expect(v().result).toBeNull();
  });

  it('keeps a result that the next form hides until it is closed: the next result joins it', async () => {
    const first = held();
    const eve = invite('n1', 'eve@example.com', { mail_sent_at: null });
    const tim = invite('n2', 'tim@example.com', { mail_sent_at: null });
    const { p, v, server } = await loaded(
      {
        'POST invites': [
          first.reply,
          { status: 201, body: { invites: [{ id: 'n2', email: 'tim@example.com', sent: false }], system_mail: false } },
        ],
      },
      USERS,
      'none',
    );
    p.openInvite();
    p.inviteInput('eve@example.com ');
    const sending = p.sendInvites();
    // Closed while it runs, and the next form opened.
    p.closeInvite();
    p.openInvite();
    p.inviteInput('tim@example.com ');
    server.users = [...USERS, eve];
    first.release({
      status: 201,
      body: { invites: [{ id: 'n1', email: 'eve@example.com', sent: false }], system_mail: false },
    });
    await sending;
    // The form stays as it is; the result waits behind it.
    expect(v().invite).not.toBeNull();
    expect(v().result?.rows.map((r) => r.email)).toEqual(['eve@example.com']);
    server.users = [...USERS, eve, tim];
    await p.sendInvites();
    expect(v().invite).toBeNull();
    expect(v().result?.title).toBe('2 invitations created');
    expect(v().result?.rows.map((r) => r.email)).toEqual(['eve@example.com', 'tim@example.com']);
  });

  it('keeps out of a joined result an invitation a list no longer had, though the reload after it fails', async () => {
    const first = held();
    const eve = invite('n1', 'eve@example.com', { mail_sent_at: null });
    let users = USERS;
    let fail = false;
    const { p, v } = await loaded(
      {
        'GET users': always(() => (fail ? { status: 500, body: { error: 'internal' } } : { body: { users } })),
        'POST invites': [
          first.reply,
          { status: 201, body: { invites: [{ id: 'n2', email: 'tim@example.com', sent: false }], system_mail: false } },
        ],
      },
      USERS,
      'none',
    );
    p.openInvite();
    p.inviteInput('eve@example.com ');
    const sending = p.sendInvites();
    p.closeInvite();
    p.openInvite();
    p.inviteInput('tim@example.com ');
    users = [...USERS, eve];
    first.release({
      status: 201,
      body: { invites: [{ id: 'n1', email: 'eve@example.com', sent: false }], system_mail: false },
    });
    await sending;
    expect(v().result?.rows.map((r) => r.email)).toEqual(['eve@example.com']);
    // Revoked elsewhere: a list loaded since no longer has it, so the waiting result offers no link for it.
    users = USERS;
    await p.load();
    expect(v().result).toBeNull();
    // The next invitation joins the result, and the reload after it fails: Eve's stays out, Tim's is offered.
    fail = true;
    await p.sendInvites();
    expect(v().result?.rows.map((r) => r.email)).toEqual(['tim@example.com']);
  });

  it('names each kind with its count when the next result joins one of the other kind, keeping the warning', async () => {
    const first = held();
    const eve = invite('n1', 'eve@example.com', { mail_sent_at: null });
    const tim = invite('n2', 'tim@example.com', { mail_sent_at: null });
    const { p, v, server } = await loaded({
      'POST invites': [
        first.reply,
        // System mail removed meanwhile: the next one is only created.
        { status: 201, body: { invites: [{ id: 'n2', email: 'tim@example.com', sent: false }], system_mail: false } },
      ],
    });
    p.openInvite();
    p.inviteInput('eve@example.com ');
    const sending = p.sendInvites();
    p.closeInvite();
    p.openInvite();
    p.inviteInput('tim@example.com ');
    server.users = [...USERS, eve];
    first.release({
      status: 201,
      body: { invites: [{ id: 'n1', email: 'eve@example.com', sent: false }], system_mail: true },
    });
    await sending;
    expect(v().result).toMatchObject({ off: false, title: 'Invitation couldn’t be sent' });
    server.users = [...USERS, eve, tim];
    await p.sendInvites();
    // Eve's mail failed, Tim's invitation was only created: the warning stays, its title tells them apart.
    expect(v().result).toMatchObject({
      off: false,
      icon: 'ti-alert-triangle',
      title: '1 invitation created, 1 couldn’t be sent',
      text: 'The invitations to these addresses have been created. Copy the links and share them yourself, or resend the invitations later.',
    });
    expect(v().result?.rows.map((r) => r.email)).toEqual(['eve@example.com', 'tim@example.com']);
  });

  it('names the sent ones first when a result of the other kind joins a partial success', async () => {
    const first = held();
    const eve = invite('n1', 'eve@example.com', { mail_sent_at: null });
    const tim = invite('n3', 'tim@example.com', { mail_sent_at: null });
    const una = invite('n4', 'una@example.com', { mail_sent_at: null });
    const { p, v, server } = await loaded({
      'POST invites': [
        first.reply,
        {
          status: 201,
          body: {
            invites: [
              { id: 'n3', email: 'tim@example.com', sent: false },
              { id: 'n4', email: 'una@example.com', sent: false },
            ],
            system_mail: false,
          },
        },
      ],
    });
    p.openInvite();
    p.inviteInput('eve@example.com nina@example.com ');
    const sending = p.sendInvites();
    p.closeInvite();
    p.openInvite();
    p.inviteInput('tim@example.com una@example.com ');
    server.users = [...USERS, eve, invite('n2', 'nina@example.com')];
    first.release({
      status: 201,
      body: {
        invites: [
          { id: 'n1', email: 'eve@example.com', sent: false },
          { id: 'n2', email: 'nina@example.com', sent: true },
        ],
        system_mail: true,
      },
    });
    await sending;
    expect(v().result?.title).toBe('1 invitation sent, 1 couldn’t be sent');
    server.users = [...USERS, eve, invite('n2', 'nina@example.com'), tim, una];
    await p.sendInvites();
    expect(v().result).toMatchObject({ off: false, title: '1 invitation sent, 2 created, 1 couldn’t be sent' });
    expect(v().result?.rows.map((r) => r.email)).toEqual(['eve@example.com', 'tim@example.com', 'una@example.com']);
  });

  it('shows "created" without system mail and takes over `system_mail`', async () => {
    const { p, v, server } = await loaded({
      'POST invites': [
        { status: 201, body: { invites: [{ id: 'n1', email: 'tim@example.com', sent: false }], system_mail: false } },
      ],
    });
    server.users = [...USERS, invite('n1', 'tim@example.com', { mail_sent_at: null })];
    p.openInvite();
    p.inviteInput('tim@example.com');
    await p.sendInvites();
    expect(v().result).toMatchObject({
      off: true,
      icon: 'ti-mail-off',
      title: 'Invitation created',
      text: 'Without system emails, no invitation is sent. Copy the link and share it yourself.',
    });
    expect(v().noMail).toBe(true);
    v().result?.close();
    expect(v().result).toBeNull();
  });

  it('shows unsent invitations with "Copy link" even if the reload fails', async () => {
    const { p, v } = await loaded();
    mockApi({
      'POST invites': [
        { status: 201, body: { invites: [{ id: 'n1', email: 'tim@example.com', sent: false }], system_mail: true } },
      ],
      'GET users': [{ status: 500, body: { error: 'internal' } }, { body: { users: USERS } }],
    });
    p.openInvite();
    p.inviteInput('tim@example.com');
    await p.sendInvites();
    expect(v().result).toMatchObject({ title: 'Invitation couldn’t be sent' });
    expect(v().result?.rows.map((r) => [r.id, r.email])).toEqual([['n1', 'tim@example.com']]);
    // A list loaded since no longer has it (revoked in the meantime): the result ends.
    await p.load();
    expect(v().result).toBeNull();
  });

  it('keeps `system_mail` of an invitation over an older mail state arriving later', async () => {
    const mail = held();
    const { p, server } = await loaded({
      'GET admin/system-mail': [mail.reply],
      'POST invites': [
        { status: 201, body: { invites: [{ id: 'n1', email: 'tim@example.com', sent: false }], system_mail: false } },
      ],
    });
    server.users = [...USERS, invite('n1', 'tim@example.com', { mail_sent_at: null })];
    p.openInvite();
    p.inviteInput('tim@example.com');
    await p.sendInvites();
    expect(p.hasMail).toBe(false);
    mail.release({ body: { status: 'ok' } });
    await tick();
    expect(p.hasMail).toBe(false);
    expect(person(p, 'n1').invitation?.banner?.buttons.map((b) => b.label)).toEqual(['Copy link']);
  });

  it('names several failed invitations', async () => {
    const { p, v, server } = await loaded({
      'POST invites': [
        {
          status: 201,
          body: {
            invites: [
              { id: 'n1', email: 'a@example.com', sent: false },
              { id: 'n2', email: 'b@example.com', sent: false },
            ],
            system_mail: true,
          },
        },
      ],
    });
    server.users = [
      ...USERS,
      invite('n1', 'a@example.com', { mail_sent_at: null }),
      invite('n2', 'b@example.com', { mail_sent_at: null }),
    ];
    p.openInvite();
    p.inviteInput('a@example.com b@example.com');
    await p.sendInvites();
    expect(v().result).toMatchObject({
      title: '2 invitations couldn’t be sent',
      text: 'The invitations to these addresses have been created. Copy the links and share them yourself, or resend the invitations later.',
    });
  });

  it('marks addresses reported by the server as taken or invalid (`invalid` with `fields`)', async () => {
    const { p, v } = await loaded({
      'POST invites': [
        {
          status: 422,
          body: { error: 'invalid', fields: { 'emails.1': { code: 'taken' }, 'emails.2': { code: 'invalid' } } },
        },
      ],
    });
    p.openInvite();
    p.inviteInput('eve@example.com new@example.com x@example.com');
    await p.sendInvites();
    expect(v().invite?.chips.map((c) => c.bad)).toEqual([false, true, true]);
    expect(v().invite).toMatchObject({
      errs: ['new@example.com already belongs to an account.', '“x@example.com” isn’t a valid email address.'],
      disabled: true,
    });
    expect(ui.toast).toBeNull();
    // A new form forgets them.
    p.closeInvite();
    p.openInvite();
    p.inviteInput('new@example.com ');
    expect(v().invite?.chips[0]?.bad).toBe(false);
  });

  it('reports more than 50 addresses in the form and locks the button without sending', async () => {
    const { p, v, calls } = await loaded();
    p.openInvite();
    p.inviteInput(Array.from({ length: 51 }, (_, i) => `a${String(i)}@example.com`).join(' ') + ' ');
    expect(v().invite).toMatchObject({ err: 'Up to 50 addresses at a time.', disabled: true });
    await p.sendInvites();
    expect(sent(calls)).not.toContain('POST invites');
    p.removeChip('a50@example.com');
    expect(v().invite).toMatchObject({ err: '', disabled: false });
  });

  it('reports `emails: too_many` of the server with an error toast without reloading', async () => {
    const { p, v, calls } = await loaded({
      'POST invites': [{ status: 422, body: { error: 'invalid', fields: { emails: { code: 'too_many' } } } }],
    });
    p.openInvite();
    p.inviteInput(Array.from({ length: 50 }, (_, i) => `a${String(i)}@example.com`).join(' '));
    await p.sendInvites();
    expect(ui.toast).toMatchObject({ text: 'Up to 50 addresses at a time.', error: true });
    expect(v().invite).toMatchObject({ busy: false });
    expect(loads(calls)).toBe(1);
  });

  it('leaves a newly opened form alone when the response of the old one arrives', async () => {
    const first = held();
    const { p, v } = await loaded({
      'POST invites': [
        first.reply,
        { status: 422, body: { error: 'invalid', fields: { 'emails.0': { code: 'taken' } } } },
      ],
    });
    p.openInvite();
    p.inviteInput('eve@example.com');
    const sending = p.sendInvites();
    p.closeInvite();
    p.openInvite();
    p.inviteInput('tim@example.com');
    first.release({
      status: 201,
      body: { invites: [{ id: 'n1', email: 'eve@example.com', sent: true }], system_mail: true },
    });
    await sending;
    expect(v().invite).toMatchObject({ email: 'tim@example.com' });
    expect(ui.toast?.text).toBe('Invitation sent');
    // If the old form fails, a toast reports it instead of marks in the new one.
    const second = p.sendInvites();
    p.closeInvite();
    p.openInvite();
    await second;
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
    expect(v().invite?.chips).toEqual([]);
  });

  it('reports a lock (`rate_limited`) in the form with a running wait time', async () => {
    const { p, v, calls } = await loaded({
      'POST invites': [{ status: 429, body: { error: 'rate_limited', retry_after: 70 } }],
    });
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    p.openInvite();
    p.inviteInput('eve@example.com');
    await p.sendInvites();
    expect(v().invite).toMatchObject({ err: 'Too many requests. Try again in 2 minutes.', disabled: true });
    vi.advanceTimersByTime(30_000);
    expect(v().invite?.err).toBe('Too many requests. Try again in 40 seconds.');
    await p.sendInvites();
    expect(sent(calls).filter((c) => c === 'POST invites')).toHaveLength(1);
    vi.advanceTimersByTime(40_000);
    expect(v().invite).toMatchObject({ err: '', disabled: false });
    p.dispose();
  });

  it('reports other errors with an error toast and leaves the form open', async () => {
    const { p, v } = await loaded({ 'POST invites': [{ status: 500, body: { error: 'internal' } }] });
    p.openInvite();
    p.inviteInput('eve@example.com');
    await p.sendInvites();
    expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true });
    expect(v().invite).toMatchObject({ busy: false });
  });

  it('checks the name only with one address and shows the server’s name errors until it changes', async () => {
    const { p, v, calls } = await loaded({
      'POST invites': [{ status: 422, body: { error: 'invalid', fields: { name: { code: 'invalid' } } } }],
    });
    p.openInvite();
    p.inviteInput('eve@example.com');
    p.inviteName('E'.repeat(101));
    expect(v().invite).toMatchObject({ err: 'The name is too long.', disabled: true });
    await p.sendInvites();
    expect(sent(calls)).not.toContain('POST invites');
    p.inviteName('Eve Ross');
    await p.sendInvites();
    expect(v().invite).toMatchObject({ err: 'The name contains invalid characters.' });
    p.inviteName('Eve Rossi');
    expect(v().invite?.err).toBe('');
  });
});

describe('A person’s actions', () => {
  it('changes the role at once (`PATCH users/:id`, `invites/:id`)', async () => {
    const { p, calls } = await loaded({
      'PATCH users/u2': [{ body: { user: { ...USERS[2], role: 'admin' } } }],
      'PATCH invites/i1': [{ body: { invite: { ...USERS[4], role: 'admin' } } }],
    });
    p.setRole(listed(p, 'i1') as ListedUser, 'admin');
    expect(listed(p, 'i1')?.role).toBe('admin');
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', path: 'invites/i1', body: { role: 'admin' } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Role changed'));
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', path: 'users/u2', body: { role: 'admin' } });
    // The same role or the own account: nothing.
    const before = calls.length;
    p.setRole(listed(p, TEST_USER.id) as ListedUser, 'user');
    p.setRole(listed(p, 'u1') as ListedUser, 'admin');
    expect(calls).toHaveLength(before);
  });

  it('keeps a change on its way when an older list arrives in the meantime', async () => {
    const patch = held();
    const slow = held();
    const { p, server } = await loaded({ 'PATCH users/u2': [patch.reply] });
    mockApi({
      'GET users': [slow.reply, ...always(() => ({ body: { users: server.users } }))],
      'PATCH users/u2': [patch.reply],
    });
    const reload = p.load();
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    // The list the server sent before the change.
    slow.release({ body: { users: USERS } });
    await reload;
    expect(listed(p, 'u2')?.role).toBe('admin');
    server.users = USERS.map((u) => (u.id === 'u2' ? { ...u, role: 'admin' as const } : u));
    patch.release({ body: { user: server.users[2] } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Role changed'));
    await tick();
    expect(listed(p, 'u2')?.role).toBe('admin');
  });

  it('does not let a list loaded before a confirmed change overwrite it', async () => {
    const slow = held();
    const { p, server } = await loaded({ 'PATCH users/u2': [{ body: { user: null } }] });
    mockApi({
      'GET users': [slow.reply, ...always(() => ({ body: { users: server.users } }))],
      'PATCH users/u2': [{ body: { user: null } }],
    });
    const reload = p.load();
    server.users = USERS.map((u) => (u.id === 'u2' ? { ...u, role: 'admin' as const } : u));
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Role changed'));
    // The reload after the change is newer: the old list arriving now is dropped.
    slow.release({ body: { users: USERS } });
    await reload;
    await tick();
    expect(listed(p, 'u2')?.role).toBe('admin');
  });

  it('reverts a failed change, names it and reloads', async () => {
    const { p, calls } = await loaded({ 'PATCH users/u2': [{ status: 500, body: { error: 'internal' } }] });
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    await vi.waitFor(() =>
      expect(ui.toast).toMatchObject({ text: 'The role wasn’t changed. Please try again.', error: true }),
    );
    expect(listed(p, 'u2')?.role).toBe('user');
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
  });

  it('returns to the confirmed role, not a pending one, when overlapping role changes fail', async () => {
    const first = held();
    const second = held();
    const { p } = await loaded();
    mockApi({
      'PATCH users/u2': [first.reply, second.reply],
      'GET users': always({ status: 500, body: { error: 'internal' } }),
    });
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    p.setRole(listed(p, 'u2') as ListedUser, 'user');
    expect(listed(p, 'u2')?.role).toBe('user');
    first.release({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ error: true }));
    // The newer change is still on its way.
    expect(listed(p, 'u2')?.role).toBe('user');
    second.release({ status: 500, body: { error: 'internal' } });
    await tick();
    await tick();
    expect(listed(p, 'u2')?.role).toBe('user');
  });

  it('takes a settled role change as the baseline of a later one', async () => {
    const first = held();
    const second = held();
    const { p } = await loaded();
    const { calls } = mockApi({
      'PATCH users/u2': [first.reply, second.reply],
      'GET users': always({ status: 500, body: { error: 'internal' } }),
    });
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    p.setRole(listed(p, 'u2') as ListedUser, 'user');
    first.release({ body: { user: null } });
    // Settled: its reload (failing here) follows.
    await vi.waitFor(() => expect(loads(calls)).toBe(1));
    second.release({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
    expect(listed(p, 'u2')?.role).toBe('admin');
  });

  it('keeps the baseline of a later confirmed change when an earlier one is confirmed late', async () => {
    const first = held();
    const second = held();
    const third = held();
    const { p } = await loaded();
    const { calls } = mockApi({
      'PATCH users/u2': [first.reply, second.reply, third.reply],
      'GET users': always({ status: 500, body: { error: 'internal' } }),
    });
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    p.setRole(listed(p, 'u2') as ListedUser, 'user');
    // The later change is confirmed first: the server has "user" (it applied "admin" before).
    second.release({ body: { user: null } });
    await vi.waitFor(() => expect(loads(calls)).toBe(1));
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    // The earlier change's late confirmation is older than "user".
    first.release({ body: { user: null } });
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
    // Rejected with 429 (no reload): back to what the server has.
    third.release({ status: 429, body: { error: 'rate_limited', retry_after: 30 } });
    await vi.waitFor(() => expect(ui.toast?.text).toContain('30 seconds'));
    expect(listed(p, 'u2')?.role).toBe('user');
    expect(loads(calls)).toBe(2);
  });

  it('takes a field changed by someone else from a newer list when the server skips the row', async () => {
    const bulk = held();
    const { p, v, server } = await loaded();
    const { calls } = mockApi({
      'POST users/bulk': [bulk.reply],
      'GET users': [() => ({ body: { users: server.users } }), ...always({ status: 500, body: { error: 'internal' } })],
    });
    p.selected = ['u1', 'u2'];
    v().selection?.lock();
    ui.confirmOk();
    // Another administrator locked Luke Walker meanwhile; a list loaded now says so.
    server.users = USERS.map((u) => (u.id === 'u2' ? { ...u, status: 'locked' as const } : u));
    await p.load();
    expect(listed(p, 'u2')?.status).toBe('locked');
    bulk.release({ body: { changed: ['u1'] } });
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
    expect([listed(p, 'u1')?.status, listed(p, 'u2')?.status]).toEqual(['locked', 'locked']);
  });

  it('removes only what the server removed, without a change rejected meanwhile', async () => {
    const role = held();
    const bulk = held();
    const { p, v } = await loaded();
    const { calls } = mockApi({
      'PATCH users/u2': [role.reply],
      'POST users/bulk': [bulk.reply],
      'GET users': always({ status: 500, body: { error: 'internal' } }),
    });
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    p.selected = ['u2', 'u3'];
    v().selection?.remove();
    ui.confirmOk();
    // Nothing goes before the server answers.
    expect(listed(p, 'u2')).toBeDefined();
    role.release({ status: 429, body: { error: 'rate_limited', retry_after: 30 } });
    await vi.waitFor(() => expect(ui.toast?.text).toContain('30 seconds'));
    expect(listed(p, 'u2')?.role).toBe('user');
    bulk.release({ body: { changed: ['u3'] } });
    await vi.waitFor(() => expect(loads(calls)).toBe(1));
    expect(listed(p, 'u3')).toBeUndefined();
    expect(listed(p, 'u2')?.role).toBe('user');
    expect(p.selected).toEqual(['u2']);
  });

  it('names the last administrator (`last_admin`)', async () => {
    const { p } = await loaded({ 'PATCH users/u1': [{ status: 409, body: { error: 'last_admin' } }] });
    p.setRole(listed(p, 'u1') as ListedUser, 'user');
    await vi.waitFor(() =>
      expect(ui.toast).toMatchObject({ text: 'At least one active administrator must remain.', error: true }),
    );
    expect(listed(p, 'u1')?.role).toBe('admin');
  });

  it('names "No connection" instead of the action text without a connection', async () => {
    const { p } = await loaded();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    p.unlock(listed(p, 'u3') as ListedUser);
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'No connection. Please try again.', error: true }));
  });

  it('suspends once the server answers, reactivates at once, and loads the details again', async () => {
    const { p, calls, server } = await opened('u2', {
      'POST users/u2/lock': [{ body: { user: { ...USERS[2], status: 'locked' } } }],
      'POST users/u3/unlock': [{ status: 500, body: { error: 'internal' } }],
      'GET users/u2': always({ body: { user: { ...USERS[2], sessions: [], recovery_codes: null } } }, 3),
    });
    await vi.waitFor(() => expect(p.details?.status).toBe('ready'));
    p.lock(listed(p, 'u2') as ListedUser);
    expect(ui.confirm).toMatchObject({
      title: 'Suspend Luke Walker?',
      text: 'Luke Walker will be signed out immediately and can’t sign in until you reactivate the account.',
      danger: true,
    });
    server.users = USERS.map((u) => (u.id === 'u2' ? { ...u, status: 'locked' as const } : u));
    ui.confirmOk();
    expect(listed(p, 'u2')?.status).toBe('active');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Luke Walker suspended'));
    expect(listed(p, 'u2')?.status).toBe('locked');
    await vi.waitFor(() => expect(sent(calls).filter((c) => c === 'GET users/u2')).toHaveLength(2));
    p.unlock(listed(p, 'u3') as ListedUser);
    expect(listed(p, 'u3')?.status).toBe('active');
    await vi.waitFor(() =>
      expect(ui.toast).toMatchObject({ text: 'The account wasn’t reactivated. Please try again.', error: true }),
    );
    expect(listed(p, 'u3')?.status).toBe('locked');
  });

  it('removes once the server answers and goes back to the list, or stays on an error', async () => {
    const { p, leave, calls } = await opened('u2', {
      'DELETE users/u2': [{ status: 500, body: { error: 'internal' } }, { status: 204 }],
      'GET users/u2': always({ body: { user: { ...USERS[2], sessions: [], recovery_codes: null } } }, 3),
    });
    p.remove(listed(p, 'u2') as ListedUser);
    expect(ui.confirm).toMatchObject({
      title: 'Remove Luke Walker?',
      text: 'Luke Walker will be signed out and lose access to Roedy Hub immediately.',
      icon: 'ti-user-minus',
      ok: 'Remove',
    });
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ error: true }));
    expect(listed(p, 'u2')).toBeDefined();
    expect(leave).not.toHaveBeenCalled();
    p.remove(listed(p, 'u2') as ListedUser);
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Luke Walker removed'));
    expect(leave).toHaveBeenCalled();
    expect(sent(calls).filter((c) => c === 'DELETE users/u2')).toHaveLength(2);
  });

  it('counts a removal of someone already gone (`not_found`) as done', async () => {
    const { p, leave } = await opened('i1', { 'DELETE invites/i1': [{ status: 404, body: { error: 'not_found' } }] });
    p.remove(listed(p, 'i1') as ListedUser);
    expect(ui.confirm).toMatchObject({ title: 'Revoke invitation?', icon: 'ti-link-off', ok: 'Revoke' });
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Invitation revoked', error: false }));
    expect(leave).toHaveBeenCalled();
  });

  it('resets multi-factor once the server answers and names `mfa_disabled`', async () => {
    const { p, calls } = await opened('u1', {
      'POST users/u1/reset-mfa': [
        { body: { user: { ...USERS[1], mfa: false } } },
        { status: 409, body: { error: 'mfa_disabled' } },
      ],
      'GET users/u1': always({ body: { user: { ...USERS[1], sessions: [], recovery_codes: null } } }, 4),
    });
    p.resetMfa(listed(p, 'u1') as ListedUser);
    expect(ui.confirm).toMatchObject({ title: 'Reset multi-factor for Anna Baker?', ok: 'Reset', danger: true });
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Multi-factor reset for Anna Baker'));
    expect(sent(calls)).toContain('POST users/u1/reset-mfa');
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
    p.resetMfa(listed(p, 'u1') as ListedUser);
    ui.confirmOk();
    await vi.waitFor(() =>
      expect(ui.toast).toMatchObject({ text: 'Multi-factor is no longer set up for Anna Baker.', error: true }),
    );
  });

  it('resends an invitation and shows a failed mail (`mail_failed`) on its page', async () => {
    const { p } = await loaded({
      'POST invites/i2/resend': [
        { status: 502, body: { error: 'mail_failed' } },
        { body: { invite: { ...USERS[5], mail_sent_at: before(0) } } },
      ],
    });
    await p.resend(listed(p, 'i2') as ListedUser);
    expect(person(p, 'i2').invitation?.banner).toMatchObject({
      tone: 'err',
      text: 'The invitation couldn’t be resent. Copy the link and share it yourself, or try again later.',
      buttons: [{ label: 'Copy link' }, { label: 'Resend' }],
    });
    expect(ui.toast).toBeNull();
    await p.resend(listed(p, 'i2') as ListedUser);
    expect(ui.toast?.text).toBe('Invitation resent');
    expect(person(p, 'i2').invitation?.banner).toBeNull();
  });

  it('points to "Extend" instead of "Copy link" when resending an expired invitation fails', async () => {
    const old = invite('i3', 'eve.ross@example.com', { expires_at: before(5), expired: true });
    const { p } = await loaded({ 'POST invites/i3/resend': [{ status: 502, body: { error: 'mail_failed' } }] }, [
      ...USERS,
      old,
    ]);
    await p.resend(listed(p, 'i3') as ListedUser);
    expect(person(p, 'i3').invitation?.banner).toMatchObject({
      text: 'The invitation couldn’t be resent, and its link no longer works. Extend it and share the link yourself, or try again later.',
      buttons: [{ label: 'Extend' }, { label: 'Resend' }],
    });
  });

  it('names the wait time of a rate-limited "Resend" and a gone invitation', async () => {
    const { p, calls } = await loaded({
      'POST invites/i2/resend': [
        { status: 429, body: { error: 'rate_limited', retry_after: 72 } },
        { status: 404, body: { error: 'not_found' } },
      ],
    });
    await p.resend(listed(p, 'i2') as ListedUser);
    expect(ui.toast).toMatchObject({ text: 'Too many requests. Try again in 2 minutes.', error: true });
    expect(loads(calls)).toBe(1);
    await p.resend(listed(p, 'i2') as ListedUser);
    expect(ui.toast).toMatchObject({ text: 'This entry no longer exists. The list has been updated.', error: true });
    await vi.waitFor(() => expect(loads(calls)).toBe(2));
  });

  it('extends an expired invitation and shows the new row', async () => {
    const old = invite('i3', 'eve.ross@example.com', { expires_at: before(5), expired: true });
    const { p, v } = await loaded(
      {
        'POST invites/i3/renew': [
          { body: { invite: { ...old, expires_at: before(-168), expired: false, mail_sent_at: old.mail_sent_at } } },
        ],
      },
      [...USERS, old],
    );
    p.sendFail = 'i3';
    await p.extend(listed(p, 'i3') as ListedUser);
    expect(ui.toast?.text).toBe('Invitation extended until Nov 2, 2026');
    expect(p.sendFail).toBeNull();
    expect(row(v(), 'eve.ross@example.com').state).toBe('invited');
    expect(person(p, 'i3').invitation).toMatchObject({ expired: false, banner: null });
  });

  it('shows an invitation as expired as soon as its time is up, without reloading', async () => {
    const soon = invite('i3', 'eve.ross@example.com', { expires_at: before(-1) });
    const { p } = await loaded({}, [...USERS, soon]);
    expect(row(values(p), 'eve.ross@example.com').state).toBe('invited');
    const later = NOW + 2 * 3600_000;
    expect(row(values(p, later), 'eve.ross@example.com')).toMatchObject({ state: 'expired', st: 'Expired' });
    expect(person(p, 'i3', later).invitation?.expired).toBe(true);
  });

  it('reports "Couldn’t copy" if the clipboard refuses', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn(() => Promise.reject(new Error('no'))) },
    });
    const { p } = await loaded({ 'GET invites/i1/link': [{ body: { url: 'https://hub.example.com/invite/x' } }] });
    await p.copyLink({ id: 'i1' });
    expect(ui.toast).toMatchObject({ text: 'Couldn’t copy.', error: true });
  });

  it('reloads the account without a session or role instead of the list', async () => {
    const { p, calls } = await loaded({
      'POST users/u3/unlock': [{ status: 403, body: { error: 'forbidden' } }],
      'GET session': [{ status: 401, body: { error: 'unauthorized' } }],
    });
    p.unlock(listed(p, 'u3') as ListedUser);
    await vi.waitFor(() => expect(sent(calls)).toContain('GET session'));
    expect(loads(calls)).toBe(1);
  });

  it('after leaving the page only reports a failed action, without writing state', async () => {
    const patch = held();
    const { p, calls } = await loaded({ 'PATCH users/u2': [patch.reply] });
    p.setRole(listed(p, 'u2') as ListedUser, 'admin');
    p.dispose();
    patch.release({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ error: true }));
    expect(loads(calls)).toBe(1);
  });

  it('rows derive without the dialogs or the selection’s bar', async () => {
    const { p } = await loaded();
    expect(rowsValues(p, NOW)).toHaveLength(6);
  });
});

describe('App access', () => {
  const APPS_ROUTE = (apps = [pairedApp(), pendingApp(), offlineApp()]) => always({ body: { apps } }, 5);
  const withApps = (u: ListedUser, apps: Record<string, string>): ListedUser => ({ ...u, apps });
  const ACCESS_USERS = USERS.map((u) =>
    u.id === 'u2' ? withApps(u, { mail: 'user' }) : u.id === 'i1' ? withApps(u, { notes: 'user' }) : u,
  );

  async function withAccess(routes: Parameters<typeof mockApi>[0] = {}) {
    const ready = await loaded({ 'GET admin/apps': APPS_ROUTE(), ...routes }, ACCESS_USERS);
    await vi.waitFor(() => expect(ready.p.paired.map((a) => a.slug)).toEqual(['mail', 'notes']));
    return ready;
  }

  it('offers "No access" or a role per paired app, the default marked', async () => {
    const { p, v } = await withAccess();
    p.openInvite();
    expect(v().invite?.access.map((a) => [a.slug, a.name, a.value, a.muted, a.up])).toEqual([
      ['mail', 'Mail', 'user', false, false],
      ['notes', 'Notes', '', false, false],
    ]);
    expect(v().invite?.access[0]?.options).toEqual([
      { value: '', label: 'No access' },
      { value: 'user', label: 'User (default)', sub: 'Reads and sends email' },
      { value: 'admin', label: 'Administrator', sub: 'Also manages mail servers' },
    ]);
    // The last of more than two apps opens upwards.
    p.apps = [pairedApp(), pairedApp({ slug: 'notes' }), pairedApp({ slug: 'tasks' })];
    expect(v().invite?.access.map((a) => a.up)).toEqual([false, false, true]);
  });

  it('changes a user’s role and access at once, and keeps the choice over a list loaded meanwhile', async () => {
    const put = held();
    const { p, calls, server } = await withAccess({
      'PUT users/u2/apps/mail': [put.reply],
      'DELETE users/u2/apps/notes': [{ body: { user: withApps(USERS[2] as ListedUser, { mail: 'admin' }) } }],
    });
    p.setAccess(listed(p, 'u2') as ListedUser, 'mail', 'admin');
    expect(listed(p, 'u2')?.apps).toEqual({ mail: 'admin' });
    // A list from before the response does not take it back.
    await p.load();
    expect(listed(p, 'u2')?.apps).toEqual({ mail: 'admin' });
    put.release({ body: { user: withApps(USERS[2] as ListedUser, { mail: 'admin' }) } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Access to Mail changed'));
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({
      path: 'users/u2/apps/mail',
      body: { app_role: 'admin' },
    });
    // Nothing to do for the same value.
    p.setAccess(listed(p, 'u2') as ListedUser, 'mail', 'admin');
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    server.users = ACCESS_USERS;
    p.setAccess(listed(p, 'u2') as ListedUser, 'notes', 'user');
    p.setAccess(listed(p, 'u2') as ListedUser, 'notes', null);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: 'users/u2/apps/notes' });
  });

  it('changes an invitation’s access through the invitation', async () => {
    const { p, calls } = await withAccess({
      'PATCH invites/i1': [{ body: { invite: withApps(USERS[4] as ListedUser, {}) } }],
    });
    p.setAccess(listed(p, 'i1') as ListedUser, 'notes', null);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Access to Notes removed'));
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', path: 'invites/i1', body: { apps: { notes: null } } });
    expect(listed(p, 'i1')?.apps).toEqual({});
  });

  it('goes back and reloads the apps when the app is pending, the role gone, or the request failed', async () => {
    const { p, calls } = await withAccess({
      'PUT users/u1/apps/mail': [
        { status: 409, body: { error: 'app_pending' } },
        { status: 422, body: { error: 'invalid', fields: { app_role: { code: 'invalid' } } } },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    const appsLoads = () => calls.filter((c) => c.path === 'admin/apps').length;
    const anna = () => listed(p, 'u1') as ListedUser;
    p.setAccess(anna(), 'mail', 'user');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('This app isn’t paired yet. The list was updated.'));
    expect(anna().apps ?? {}).toEqual({});
    expect(appsLoads()).toBe(2);
    p.setAccess(anna(), 'mail', 'admin');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('This role no longer exists in the app. The list was updated.'));
    p.setAccess(anna(), 'mail', 'admin');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Access wasn’t changed. Please try again.'));
    expect(anna().apps ?? {}).toEqual({});
  });

  it('a later change of the same app wins over an earlier response', async () => {
    const first = held();
    const { p } = await withAccess({
      'PUT users/u1/apps/mail': [first.reply, { body: { user: withApps(USERS[1] as ListedUser, { mail: 'admin' }) } }],
    });
    p.setAccess(listed(p, 'u1') as ListedUser, 'mail', 'user');
    p.setAccess(listed(p, 'u1') as ListedUser, 'mail', 'admin');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Access to Mail changed'));
    first.release({ status: 500, body: { error: 'internal' } });
    await tick();
    expect(listed(p, 'u1')?.apps).toEqual({ mail: 'admin' });
    // The earlier failure reports nothing: the later change decided.
    expect(ui.toast?.text).toBe('Access to Mail changed');
  });

  it('presets the invitation form from each app’s default and sends only the changed apps', async () => {
    const { p, v, calls } = await withAccess({
      'POST invites': [
        {
          status: 422,
          body: { error: 'invalid', fields: { 'apps.notes': { code: 'invalid' } } },
        },
        { status: 201, body: { invites: [{ id: 'i9', email: 'tim@example.com', sent: true }], system_mail: true } },
      ],
    });
    p.openInvite();
    expect(v().invite?.access.map((a) => [a.slug, a.value])).toEqual([
      ['mail', 'user'],
      ['notes', ''],
    ]);
    p.inviteInput('tim@example.com ');
    await p.sendInvites();
    expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).not.toHaveProperty('apps');
    // The first send failed on the role in Notes: shown at the app, sending locked until it changes.
    expect(v().invite?.access[1]?.err).toBe('This role no longer exists in the app. Choose another one.');
    expect(v().invite).toMatchObject({ err: 'Please check the app access.', disabled: true });
    v().invite?.access[1]?.pick('admin');
    expect(v().invite?.access[1]?.err).toBe('');
    v().invite?.access[0]?.pick('');
    await p.sendInvites();
    expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toMatchObject({
      emails: ['tim@example.com'],
      apps: { mail: null, notes: 'admin' },
    });
  });

  it('gives access to the selection per app, leaving unchanged apps alone', async () => {
    const { p, v, calls } = await withAccess({
      'POST users/bulk': [{ body: { changed: ['u2', 'u3'] } }, { body: { changed: ['u3'] } }],
    });
    p.toggleSelect('u2');
    p.toggleSelect('u3');
    expect(v().selection?.canAccess).toBe(true);
    v().selection?.access();
    const b = () => v().bulkAccess;
    expect(b()?.title).toBe('App access for 2 people');
    // "Unchanged" first, muted while chosen.
    expect(b()?.access.map((a) => [a.value, a.muted])).toEqual([
      ['*', true],
      ['*', true],
    ]);
    expect(b()?.access[0]?.options.map((o) => o.label)).toEqual([
      'Unchanged',
      'No access',
      'User (default)',
      'Administrator',
    ]);
    expect(b()?.canApply).toBe(false);
    b()?.access[0]?.pick('admin');
    b()?.access[1]?.pick('');
    expect(b()?.access.map((a) => [a.value, a.muted])).toEqual([
      ['admin', false],
      ['', false],
    ]);
    expect(b()?.canApply).toBe(true);
    b()?.access[1]?.pick('*');
    expect(b()?.access[1]?.muted).toBe(true);
    b()?.access[1]?.pick('');
    b()?.apply();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('App access changed for 2 people'));
    expect(calls.filter((c) => c.path === 'users/bulk').map((c) => c.body)).toEqual([
      { action: 'access', ids: ['u2', 'u3'], slug: 'mail', access: true, app_role: 'admin' },
      { action: 'access', ids: ['u2', 'u3'], slug: 'notes', access: false },
    ]);
    expect(v().bulkAccess).toBeNull();
  });

  it('names the one who applied it for every app, also once someone else is signed in', async () => {
    connectAccount({ id: () => session.user?.id, refused: () => {} });
    const first = held();
    const { p, v, calls } = await withAccess({
      'POST users/bulk': [first.reply, { status: 409, body: { error: 'account_mismatch' } }],
    });
    p.toggleSelect('u2');
    v().selection?.access();
    const b = () => v().bulkAccess;
    b()?.access[0]?.pick('admin');
    b()?.access[1]?.pick('user');
    b()?.apply();
    session.user = sessionOf({ id: '02K', email: 'jordan@example.com', name: 'Jordan Example', role: 'admin' }).user;
    first.release({ body: { changed: ['u2'] } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Access wasn’t changed. Please try again.'));
    const bulk = calls.filter((c) => c.path === 'users/bulk');
    expect(bulk.map((c) => [c.account, (c.body as { slug: string }).slug])).toEqual([
      [TEST_USER.id, 'mail'],
      [TEST_USER.id, 'notes'],
    ]);
    connectAccount(null);
  });

  it('keeps the accounts "App access" was opened for, whatever a reload brings', async () => {
    const { p, v, server, calls } = await withAccess({ 'POST users/bulk': [{ body: { changed: ['u2'] } }] });
    p.toggleSelect('u2');
    p.toggleSelect('u3');
    // Suspended, Sophie Hamilton is hidden by the filter: the selection acts on Luke Walker alone.
    p.setFilter('active');
    expect(p.chosen.map((u) => u.id)).toEqual(['u2']);
    v().selection?.access();
    const b = () => v().bulkAccess;
    expect(b()?.title).toBe('App access for Luke Walker');
    // A reload shows her reactivated elsewhere: visible and chosen now, but not in the open dialog.
    server.users = ACCESS_USERS.map((u) => (u.id === 'u3' ? { ...u, status: 'active' as const } : u));
    await p.load();
    expect(p.chosen.map((u) => u.id)).toEqual(['u2', 'u3']);
    expect(b()?.title).toBe('App access for Luke Walker');
    b()?.access[0]?.pick('admin');
    b()?.apply();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('App access changed for Luke Walker'));
    expect(calls.filter((c) => c.path === 'users/bulk').map((c) => c.body)).toEqual([
      { action: 'access', ids: ['u2'], slug: 'mail', access: true, app_role: 'admin' },
    ]);
  });

  it('closes "App access" once its accounts are gone, though the selection holds others', async () => {
    const { p, v, server } = await withAccess();
    p.toggleSelect('u2');
    p.toggleSelect('u3');
    p.setFilter('active');
    p.openBulkAccess();
    server.users = ACCESS_USERS.filter((u) => u.id !== 'u2').map((u) =>
      u.id === 'u3' ? { ...u, status: 'active' as const } : u,
    );
    await p.load();
    expect(p.chosen.map((u) => u.id)).toEqual(['u3']);
    expect(p.bulkAccess).toBeNull();
    expect(v().bulkAccess).toBeNull();
    expect(ui.toast).toMatchObject({ text: 'This person or app no longer exists. The list was updated.', error: true });
  });

  it('closes "App access" once one of its accounts is gone, to be opened again for the others', async () => {
    const { p, v, server, calls } = await withAccess();
    p.toggleSelect('u2');
    p.toggleSelect('u3');
    v().selection?.access();
    const b = () => v().bulkAccess;
    expect(b()?.title).toBe('App access for 2 people');
    b()?.access[0]?.pick('admin');
    // Sophie Hamilton is removed meanwhile: rather than apply to Luke Walker alone, the dialog closes and says so.
    server.users = ACCESS_USERS.filter((u) => u.id !== 'u3');
    await p.load();
    expect(b()).toBeNull();
    expect(ui.toast).toMatchObject({ text: 'This person or app no longer exists. The list was updated.', error: true });
    expect(calls.some((c) => c.path === 'users/bulk')).toBe(false);
    // Opened again, it is for those left, every app "Unchanged".
    expect(p.chosen.map((u) => u.id)).toEqual(['u2']);
    v().selection?.access();
    expect(b()?.title).toBe('App access for Luke Walker');
    expect(b()?.canApply).toBe(false);
  });

  it('closes "App access" rather than offer a retry for the others when one of its accounts went while it applied', async () => {
    const bulk = held();
    let users = ACCESS_USERS;
    let hang = false;
    const { p, v, calls } = await withAccess({
      // The list as the server has it; once `hang` is set, the reload after the error takes its time.
      'GET users': always(() => (hang ? new Promise<never>(() => {}) : { body: { users } })),
      'POST users/bulk': [bulk.reply, { body: { changed: ['u2'] } }],
    });
    p.toggleSelect('u2');
    p.toggleSelect('u3');
    v().selection?.access();
    const b = () => v().bulkAccess;
    b()?.access[0]?.pick('admin');
    b()?.apply();
    // Sophie Hamilton is removed while it runs: the dialog stays busy until the answer.
    users = ACCESS_USERS.filter((u) => u.id !== 'u3');
    await p.load();
    expect(p.bulkAccess?.busy).toBe(true);
    // The request fails. Rather than offer "Apply" again for Luke Walker alone until the reload, it closes and says so.
    hang = true;
    bulk.release({ status: 500, body: { error: 'internal' } });
    await vi.waitFor(() => expect(p.bulkAccess?.busy).not.toBe(true));
    expect(b()).toBeNull();
    expect(ui.toast).toMatchObject({ text: 'This person or app no longer exists. The list was updated.', error: true });
    b()?.apply();
    expect(calls.filter((c) => c.path === 'users/bulk')).toHaveLength(1);
  });

  it('says so when a chosen role leaves its app, and applies only after another choice', async () => {
    const { p, v, calls } = await withAccess();
    p.toggleSelect('u2');
    p.openBulkAccess();
    const b = () => v().bulkAccess;
    b()?.access[0]?.pick('admin');
    expect(b()?.canApply).toBe(true);
    // The apps load again: Mail has no "admin" any more. The menu says so, nothing goes out.
    p.apps = p.apps.map((a) =>
      a.slug === 'mail' ? { ...a, roles: (a.roles ?? []).filter((r) => r.id !== 'admin') } : a,
    );
    expect(b()?.access[0]).toMatchObject({
      value: 'admin',
      err: 'This role no longer exists in the app. Choose another one.',
    });
    expect(b()?.canApply).toBe(false);
    b()?.apply();
    expect(calls.some((c) => c.path === 'users/bulk')).toBe(false);
    // "Unchanged" replaces it, and nothing is left to apply; a role of the app does.
    b()?.access[0]?.pick('*');
    expect(b()?.access[0]).toMatchObject({ value: '*', err: '' });
    expect(b()?.canApply).toBe(false);
    b()?.access[0]?.pick('user');
    expect(b()?.canApply).toBe(true);
  });

  it('closes the bulk action with the selection and offers it only with paired apps', async () => {
    const { p, v } = await withAccess();
    p.toggleSelect('u2');
    p.openBulkAccess();
    expect(v().bulkAccess).not.toBeNull();
    p.toggleSelect('u2');
    expect(p.bulkAccess).toBeNull();
    p.toggleSelect('u2');
    p.apps = [pendingApp()];
    expect(v().selection?.canAccess).toBe(false);
  });
});
