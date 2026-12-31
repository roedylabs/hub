import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppPage, type AppUser } from '#lib/admin-apps.svelte.ts';
import type { UpdateItem, UpdatesView } from '#lib/admin-updates.svelte.ts';
import { appValues, hubEntries, hubValues, type AppValues } from '#lib/app-page.ts';
import type { AdminApp } from '#lib/apps.ts';
import { HubPage, type HubUser } from '#lib/hub-page.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { adminEntry, APP_USERS, disabledApp, entriesApp, offlineApp, pairedApp, pendingApp } from '#lib/test/apps.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';
import { avatarFor } from '#lib/users.svelte.ts';
import { app as updateOf, HUB, updatesView } from '#lib/test/updates.ts';

const NOW = Date.parse('2026-10-26T12:00:00Z');
const DOWN = { status: 500, body: { error: 'internal' } };

beforeEach(() => {
  signIn('admin');
});

afterEach(() => {
  resetSignedIn();
  session.version = '';
});

/** The page of `app` with who has access and the versions; `null` for what could not be loaded. */
async function values(
  app: AdminApp,
  people: { users: AppUser[]; invites: AppUser[] } | null = APP_USERS,
  updates: UpdatesView | null = updatesView(),
): Promise<AppValues> {
  mockApi({
    [`GET admin/apps/${app.slug}`]: [{ body: { app } }],
    [`GET admin/apps/${app.slug}/users`]: [people ? { body: people } : DOWN],
    'GET admin/updates': [updates ? { body: updates } : DOWN],
  });
  const p = new AppPage(app.slug, { leave: () => {} });
  p.start();
  await vi.waitFor(() => expect(p.status).toBe('ready'));
  await vi.waitFor(() => expect(p.updates.busy || p.people.busy).toBe(false));
  const v = appValues(p, NOW);
  p.dispose();
  if (!v) throw new Error('no app to show');
  return v;
}

describe('the page of an app', () => {
  it('has nothing to show without an app', () => {
    expect(appValues(new AppPage('mail', { leave: () => {} }), NOW)).toBeNull();
  });

  it('introduces a paired app with its description, status, address, users and version', async () => {
    const v = await values(pairedApp());
    expect([v.name, v.path, v.eyebrow, v.text]).toEqual(['Mail', '/mail', 'App', 'Email for the team']);
    expect(v.facts.map((f) => f.label)).toEqual(['Online', '/mail', '4 users', 'Version 1.2.0']);
    expect([v.paired, v.on, v.grey, v.open, v.events]).toEqual([true, true, false, '/mail/', '']);
    expect(v.status).toMatchObject({ label: 'Online', detail: 'Last contact 2 min ago', chip: { tone: 'ok' } });
    expect(v.connection.map((f) => [f.label, f.value, f.mono])).toEqual([
      ['Address', '/mail', false],
      ['Internal address', 'http://mail.internal:8080', true],
      ['App ID', 'roedy.mail', true],
      ['Paired', 'October 1, 2026', false],
    ]);
  });

  it('shows the icon of an app that is offline or switched off in grey; only one that is switched on opens', async () => {
    const offline = await values(offlineApp());
    expect([offline.grey, offline.open, offline.status.chip.tone]).toEqual([true, '/notes/', 'err']);
    expect(offline.events).toBe('Events can’t be delivered (first failure 2 hours ago, 4 waiting).');
    const off = await values(disabledApp());
    expect([off.grey, off.open, off.on, off.status.chip.tone]).toEqual([true, null, false, 'quiet']);
    expect(off.status).toMatchObject({ label: 'Switched off', detail: 'Hidden for everyone' });
    expect(off.events).toBe('');
  });

  it('tells for an app that waits for pairing how long its code is valid, and what is known so far', async () => {
    const v = await values(pendingApp('2026-10-26T12:09:30Z'));
    expect([v.name, v.eyebrow, v.paired, v.grey, v.open]).toEqual(['wiki', 'New app', false, false, null]);
    expect(v.text).toBe('Waiting for pairing: give the app a pairing code.');
    expect(v.facts.map((f) => f.label)).toEqual(['Waiting for pairing', '/wiki', 'Pairing code valid for 10 min']);
    expect(v.waiting).toContain('10 min');
    expect(v.connection.map((f) => f.label)).toEqual(['Address', 'Internal address', 'Added']);
    const expired = await values(pendingApp('2026-10-26T11:00:00Z'));
    expect(expired.facts.at(-1)?.label).toBe('Pairing code expired');
    expect(expired.waiting).toContain('expired');
  });

  it('lists the entries with their search; an app without any is its own', async () => {
    const v = await values(entriesApp());
    expect(v.entries.map((e) => [e.key, e.name, e.desc, e.path, e.chips.map((c) => c.label)])).toEqual([
      ['mail', 'Mail', 'Mail for the team', '/webmail/mail', ['Search']],
      ['calendar', 'Calendar', 'Calendar for the team', '/webmail/calendar', ['Search']],
      ['contacts', 'Contacts', 'Contacts for the team', '/webmail/contacts', []],
    ]);
    expect(v.entriesNote).toBe('The entries share the app’s access, roles, and status.');
    const own = await values(pairedApp({ search: true }));
    expect(own.entries).toMatchObject([
      { key: '', name: 'Mail', desc: 'Email for the team', path: '/mail', chips: [{ label: 'Search' }] },
    ]);
    expect(own.entriesNote).toContain('Mail');
    expect((await values(pairedApp())).entries[0]?.chips).toEqual([]);
  });

  it('shows no address with a slash at its end; the start of an app keeps it in its link', async () => {
    const entries = [
      adminEntry('webmail', 'start', 'Start', { home: '/', url: '/webmail/' }),
      adminEntry('webmail', 'mail', 'Mail'),
    ];
    const paths = async (app: AdminApp) => {
      const v = await values(app);
      return [v.path, v.entries.map((e) => e.path), v.open];
    };
    expect(await paths(entriesApp({ entries }))).toEqual(['/webmail', ['/webmail', '/webmail/mail'], '/webmail/']);
    expect(await paths(offlineApp())).toEqual(['/notes', ['/notes'], '/notes/']);
    const inbox = pairedApp({ home: '/inbox', url: '/mail/inbox' });
    expect(await paths(inbox)).toEqual(['/mail', ['/mail/inbox'], '/mail/inbox']);
    expect(await paths(pendingApp())).toEqual(['/wiki', ['/wiki'], null]);
  });

  it('takes the slash off the path of an address alone, never off its query', async () => {
    const entries = [
      adminEntry('webmail', 'start', 'Start', { home: '/?view=unread', url: '/webmail/?view=unread' }),
      adminEntry('webmail', 'mail', 'Mail', { home: '/mail?next=/inbox/', url: '/webmail/mail?next=/inbox/' }),
    ];
    const shown = async (app: AdminApp) => (await values(app)).entries.map((e) => e.path);
    expect(await shown(entriesApp({ entries }))).toEqual(['/webmail?view=unread', '/webmail/mail?next=/inbox/']);
    const own = pairedApp({ home: '/inbox?next=/a/', url: '/mail/inbox?next=/a/' });
    expect(await shown(own)).toEqual(['/mail/inbox?next=/a/']);
  });

  it('marks the default role and the administrator’s, and names the role new users get', async () => {
    const v = await values(pairedApp());
    expect(v.roles.map((r) => [r.name, r.desc, r.icon, r.chips.map((c) => c.label)])).toEqual([
      ['User', 'Reads and sends email', 'ti-user', ['Default']],
      ['Administrator', 'Also manages mail servers', 'ti-crown', ['Full control']],
    ]);
    expect(v.defaults.map((d) => [d.value, d.desc, d.checked])).toEqual([
      ['all', 'New users get access as User.', true],
      ['selected', 'New users get no access until you give it.', false],
    ]);
    expect((await values(offlineApp())).defaults.map((d) => d.checked)).toEqual([false, true]);
  });

  it('sorts who has access by name, marks the invitations and the suspended, and names everyone without', async () => {
    const { people } = await values(pairedApp());
    expect(people?.count).toBe('4 of 5 with access, including open invitations.');
    expect(people?.rows.map((r) => [r.name, r.sub, r.role, r.chips.map((c) => [c.label, c.tone])])).toEqual([
      ['Alex Example', 'alex@example.com', 'Administrator', [['You', 'acc']]],
      ['Casey Lane', 'casey@example.com', 'User', [['Expired', 'err']]],
      ['kim@example.com', 'Invitation pending', 'User', [['Invited', 'acc']]],
      ['Sam Rivera', 'sam@example.com', 'User', [['Suspended', 'quiet']]],
    ]);
    // Everyone in their own colour, as in the list of users.
    expect(people?.rows.at(-1)?.avatar).toEqual({ ...avatarFor(APP_USERS.users[1]!, false), initials: 'SR' });
    expect(people?.rows[0]?.avatar.bg).not.toBe(people?.rows.at(-1)?.avatar.bg);
    expect(people?.without).toEqual({ label: 'Without access (1)', names: 'Robin Park' });
  });

  it('says how many have access even while it is unknown who', async () => {
    const v = await values(pairedApp({ user_count: 1 }), null);
    expect(v.people).toBeNull();
    expect(v.facts[2]?.label).toBe('1 user');
    const everyone = await values(pairedApp(), { users: [APP_USERS.users[0]!], invites: [] });
    expect(everyone.people?.without).toBeNull();
  });

  it('names its source code and licenses, or only the one there is', async () => {
    const code = { url: 'https://github.com/example/mail', license: 'AGPL-3.0' };
    expect((await values(pairedApp())).source).toEqual({
      title: 'Source code and licenses',
      desc: 'Where its source code is, and what it is built on.',
      code,
      licenses: true,
    });
    expect((await values(pairedApp({ licenses: false }))).source).toEqual({
      title: 'Source code',
      desc: 'Where its source code is.',
      code,
      licenses: false,
    });
    expect((await values(pairedApp({ source: null }))).source).toEqual({
      title: 'Licenses',
      desc: 'What it is built on.',
      code: null,
      licenses: true,
    });
    expect((await values(pairedApp({ source: null, licenses: false }))).source).toBeNull();
    expect((await values(pendingApp())).source).toBeNull();
  });

  it('writes the day it was paired in the account’s time zone', async () => {
    // Paired at 10:00 UTC: on the easternmost islands it is the next day by then.
    prefs.set({ time_zone: 'Pacific/Kiritimati', time_zone_auto: false });
    expect((await values(pairedApp())).connection.at(-1)?.value).toBe('October 2, 2026');
  });

  it('speaks the interface’s language', async () => {
    prefs.set({ lang: 'de' });
    const app = entriesApp();
    const v = await values(app);
    expect(v.entries.map((e) => e.name)).toEqual(app.entries?.map((e) => e.name.de));
    expect(v.roles.map((r) => r.name)).toEqual(app.roles?.map((r) => r.name.de));
    const paired = new Intl.DateTimeFormat('de', { dateStyle: 'long' }).format(Date.parse(app.paired_at ?? ''));
    expect(v.connection.at(-1)?.value).toBe(paired);
  });
});

describe('the version of an app', () => {
  const RELEASES = 'https://github.com/roedylabs/mail/releases';

  /** What the page says about Mail at 1.2.0 for `patch` of what the last check knows: nothing newer. */
  const version = async (patch: Partial<UpdateItem> = {}, app = pairedApp(), view: Partial<UpdatesView> = {}) => {
    const mail = updateOf('mail', { version: '1.2.0', latest: '1.2.0', ...patch });
    return (await values(app, APP_USERS, updatesView({ ...view, items: [HUB, mail] }))).version;
  };

  it('says when it is up to date, and leads to the releases', async () => {
    expect(await version()).toEqual({
      name: 'Mail',
      version: '1.2.0',
      chip: { label: 'Up to date', tone: 'ok', icon: 'ti-circle-check' },
      desc: '',
      releases: RELEASES,
      newer: null,
    });
  });

  it('names a newer one with its release notes, in place of the way to the releases', async () => {
    const notes = 'https://github.com/roedylabs/mail/releases/tag/v1.3.0';
    expect(await version({ latest: '1.3.0', available: true, notes_url: notes })).toMatchObject({
      chip: { label: 'Update to 1.3.0', tone: 'acc' },
      releases: null,
      newer: { version: '1.3.0', notes },
    });
  });

  it('says why a check failed, and keeps a newer one it already found', async () => {
    const failed = { reason: 'rate_limited', available: false } as const;
    expect(await version(failed)).toMatchObject({
      chip: { label: 'Check failed', tone: 'err', icon: 'ti-alert-circle' },
      releases: RELEASES,
      newer: null,
    });
    expect((await version(failed)).desc).not.toBe('');
    expect(await version({ ...failed, available: true, latest: '1.3.0' })).toMatchObject({
      chip: { label: 'Update to 1.3.0', tone: 'acc' },
      newer: { version: '1.3.0', notes: null },
    });
  });

  it('says when there is no source or no release to compare with', async () => {
    expect(await version({ source: null, source_url: null, latest: null })).toMatchObject({
      chip: { label: 'No source', tone: 'quiet', icon: 'ti-link-off' },
      releases: null,
    });
    expect(await version({ latest: null })).toMatchObject({
      chip: { label: 'No release yet', tone: 'quiet', icon: 'ti-tag-off' },
      releases: RELEASES,
    });
    expect(await version({ latest: null, checked_at: null })).toMatchObject({
      chip: { tone: 'quiet', icon: 'ti-clock' },
    });
  });

  it('has no page to lead to for a feed', async () => {
    const url = 'https://example.com/releases.json';
    expect((await version({ source: { url }, source_url: url })).releases).toBeNull();
  });

  it('does not check while the app is switched off, nor names a version it knew before', async () => {
    const behind = { latest: '1.3.0', available: true, enabled: false };
    expect(await version(behind, disabledApp())).toMatchObject({ chip: { tone: 'quiet' }, newer: null });
    const known = disabledApp({ update: { latest: '1.3.0', notes_url: null } });
    expect((await values(known, APP_USERS, null)).version).toMatchObject({ chip: null, newer: null });
  });

  it('no longer calls an app switched off that was so only when the versions were loaded', async () => {
    expect(await version({ enabled: false })).toMatchObject({ chip: { label: 'Up to date', tone: 'ok' }, desc: '' });
  });

  it('has no chip while the check for updates is off', async () => {
    expect(await version({ latest: '1.3.0', available: true }, pairedApp(), { enabled: false })).toMatchObject({
      chip: null,
      desc: 'The update check is switched off.',
      releases: RELEASES,
      newer: null,
    });
  });

  it('goes by what the app itself came with when the versions cannot be loaded', async () => {
    const known = pairedApp({ update: { latest: '1.3.0', notes_url: 'https://example.com/notes' } });
    expect((await values(known, APP_USERS, null)).version).toMatchObject({
      version: '1.2.0',
      chip: { label: 'Update to 1.3.0' },
      newer: { version: '1.3.0', notes: 'https://example.com/notes' },
    });
    expect((await values(pairedApp(), APP_USERS, null)).version).toMatchObject({ chip: null, desc: '', newer: null });
  });

  it('names nothing newer once the check is off, also when the versions cannot be loaded again', async () => {
    const app = pairedApp({ update: { latest: '1.3.0', notes_url: null } });
    mockApi({
      'GET admin/apps/mail': [{ body: { app } }, { body: { app } }],
      'GET admin/apps/mail/users': [{ body: APP_USERS }, { body: APP_USERS }],
      'GET admin/updates': [{ body: updatesView({ enabled: false }) }, DOWN],
    });
    const p = new AppPage('mail', { leave: () => {} });
    p.start();
    await vi.waitFor(() => expect(p.status).toBe('ready'));
    expect(appValues(p, NOW)?.version).toMatchObject({ chip: null, desc: 'The update check is switched off.' });
    p.reload();
    await vi.waitFor(() => expect(p.updates.status).toBe('failed'));
    expect(appValues(p, NOW)?.version).toMatchObject({ version: '1.2.0', chip: null, desc: '', newer: null });
    p.dispose();
  });

  it('does not go by what the check knows about another version of the app', async () => {
    // Updated from 1.1.0 to 1.2.0 between the two answers: what was newer then is what runs now.
    const before = { version: '1.1.0', latest: '1.2.0', available: true };
    expect(await version(before)).toMatchObject({ version: '1.2.0', chip: null, newer: null });
    const known = pairedApp({ update: { latest: '1.3.0', notes_url: null } });
    expect(await version(before, known)).toMatchObject({
      chip: { label: 'Update to 1.3.0' },
      newer: { version: '1.3.0', notes: null },
    });
    expect(await version(before, known, { enabled: false })).toMatchObject({
      chip: null,
      desc: 'The update check is switched off.',
      newer: null,
    });
  });
});

describe('the page of the hub', () => {
  const USERS: HubUser[] = [
    { id: 'u1', name: 'Jordan Example', email: 'jordan@example.com', role: 'admin' },
    { id: 'u2', name: 'Alex Example', email: 'alex@example.com', role: 'admin' },
    { id: 'u3', name: null, email: 'kim@example.com', role: 'user' },
  ];

  async function hub(users: HubUser[] | null, updates: UpdatesView | null) {
    mockApi({
      'GET users': [users ? { body: { users } } : DOWN],
      'GET admin/updates': [updates ? { body: updates } : DOWN],
    });
    const p = new HubPage();
    await p.start();
    const v = hubValues(p);
    p.dispose();
    return v;
  }

  it('tells its address, people and version', async () => {
    const v = await hub(USERS, updatesView());
    expect(v.facts.map((f) => f.label)).toEqual(['Built in', '/hub', '3 users', 'Version 0.1.0']);
    expect(v.people).toEqual({
      users: '1 user',
      admins: '2 users',
      adminsDesc: expect.stringContaining('Alex Example and Jordan Example') as string,
    });
    expect(v.version).toMatchObject({ name: 'Roedy Hub', version: '0.1.0', chip: { label: 'Up to date' } });
    expect(v.version.releases).toBe('https://github.com/roedylabs/hub/releases');
  });

  it('keeps its version, without what is unknown, when nothing beside it can be loaded', async () => {
    session.version = '0.1.0';
    const v = await hub(null, null);
    expect(v.people).toBeNull();
    expect(v.facts.map((f) => f.label)).toEqual(['Built in', '/hub', 'Version 0.1.0']);
    expect(v.version).toMatchObject({ version: '0.1.0', chip: null, releases: null, newer: null });
  });

  it('appears as its three entries, the administration marked', () => {
    expect(hubEntries().map((e) => [e.app, e.name, e.path, e.chips.map((c) => c.label)])).toEqual([
      ['start', 'Start', '/hub/start', []],
      ['account', 'Account', '/hub/account', []],
      ['admin', 'Admin', '/hub/admin', ['Administrators']],
    ]);
    // Each by its full name, as its header has it, before what it holds.
    expect(hubEntries().map((e) => e.desc.split(' · ')[0])).toEqual(['Roedy Start', 'Roedy Account', 'Roedy Admin']);
  });
});
