// Administration › Apps › an app in every state: paired, offline, switched off, waiting for pairing, the new pairing
// code, the licenses of what it ships, the questions before switching off and removing, not found and the failed load.
// `DialogHost` renders the dialogs and the questions as the layout does; what is in the list of licenses is tested in
// `@roedy/ui`.
import { cleanup, fireEvent, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import { ASIDE_WAIT_MS } from '#lib/load.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { APP_USERS, disabledApp, entriesApp, offlineApp, pairedApp, PAIRING, pendingApp } from '#lib/test/apps.ts';
import { LICENSES } from '#lib/test/licenses.ts';
import { page } from '#lib/test/page.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, setWidth, type ApiRoutes } from '#lib/test/signed-in.ts';
import { app as updateOf, HUB, updatesView } from '#lib/test/updates.ts';
import DialogHost from './DialogHost.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const NOW = Date.parse('2026-10-26T12:00:00Z');
const DOWN = { status: 500, body: { error: 'internal' } };
const GONE = { status: 404, body: { error: 'not_found' } };
/** Webmail at 1.2.0 with 1.3.0 out; Mail at 1.2.0, the newest. */
const NOTES_URL = 'https://github.com/roedylabs/webmail/releases/tag/v1.3.0';
const BEHIND = updateOf('webmail', { version: '1.2.0', latest: '1.3.0', available: true, notes_url: NOTES_URL });
const NEWEST = updateOf('mail', { version: '1.2.0', latest: '1.2.0' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  // Before the reset: without its address the page would ask for another app.
  cleanup();
  resetSignedIn();
  nav.goto.mockClear();
});

/** The page of `slug`; beside the app, who has access and the versions answer as often as asked. */
function open(slug: string, api: ApiRoutes) {
  page.params = { slug };
  return renderSignedIn(DialogHost, {
    path: `/hub/admin/apps/${slug}`,
    api: {
      [`GET admin/apps/${slug}/users`]: Array.from({ length: 4 }, () => ({ body: APP_USERS })),
      'GET admin/updates': Array.from({ length: 4 }, () => ({
        body: updatesView({ items: [HUB, BEHIND, NEWEST] }),
      })),
      ...api,
    },
  });
}

type View = ReturnType<typeof open>;

interface Answer {
  status?: number;
  body?: unknown;
}

/** An answer given by hand. */
function later() {
  let answer: (reply: Answer) => void = () => {};
  const reply = new Promise<Answer>((resolve) => (answer = resolve));
  return { reply: () => reply, answer: (r: Answer) => answer(r) };
}

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
/** A card by its title. */
const card = (view: View, name: string) => view.getByRole('region', { name });
/** A card's rows: the label with its chips, the description and the value. */
const rowsOf = (view: View, name: string) =>
  [...card(view, name).querySelectorAll('.row')].map((row) =>
    [...row.querySelectorAll('.text :is(.lbl, .chip, .desc, .val2), .val')].map(words),
  );
/** The titles of the cards below the hero, as they follow each other. */
const titles = (view: View) => view.getAllByRole('heading', { level: 2 }).map(words);
const facts = (view: View) => [...view.container.querySelectorAll('.fact')].map(words);
const loads = (view: View, path: string) => view.calls.filter((c) => c.method === 'GET' && c.path === path).length;
const patches = (view: View) => view.calls.filter((c) => c.method === 'PATCH').map((c) => c.body);

const german = { locale: 'de' } as const;
const WEBMAIL = entriesApp();
const [USER_ROLE, ADMIN_ROLE] = (WEBMAIL.roles ?? []).map((r) => r.name.de ?? '') as [string, string];
const ENTRY_NAMES = new Intl.ListFormat('de').format((WEBMAIL.entries ?? []).map((e) => e.name.de ?? ''));
const FIRST_DAY = new Intl.DateTimeFormat('de', { dateStyle: 'long' }).format(Date.parse('2026-10-01T10:00:00Z'));
const TEN_MINUTES = m.apps_minutes({ n: 10 }, german);
/** How long ago in German, as `ago` puts it. */
const agoInGerman = (n: number, unit: 'minute' | 'hour') => new Intl.RelativeTimeFormat('de').format(-n, unit);

/** The page's texts per language: English as it reads, German from its catalogue and the app's own. */
const TEXTS = {
  en: {
    cards: [
      'Status',
      'Version',
      'Connection',
      'Pairing',
      'Entries',
      'Access',
      'Roles',
      'Who has access',
      'Source code and licenses',
      'Remove',
    ],
    facts: ['Online', '/webmail', '4 users', 'Version 1.2.0'],
    on: ['Switched on', 'People with access see the app on the start page and in the app switcher.'],
    online: ['Status', 'Online', 'Last contact 2 min ago'],
    version: [
      ['Version', 'Update to 1.3.0', '1.2.0'],
      ['Newest version', '1.3.0'],
    ],
    connection: [
      ['Address', '/webmail'],
      ['Internal address', 'http://webmail.internal:8080'],
      ['App ID', 'roedy.webmail'],
      ['Paired', 'October 1, 2026'],
    ],
    pairing: [['Pair again', 'To pair the app again, e.g. after a reinstall.']],
    entries: [
      ['Mail', 'Search', 'Mail for the team', '/webmail/mail'],
      ['Calendar', 'Search', 'Calendar for the team', '/webmail/calendar'],
      ['Contacts', 'Contacts for the team', '/webmail/contacts'],
    ],
    access: [
      ['Everyone', 'New users get access as User.'],
      ['Selected people only', 'New users get no access until you give it.'],
    ],
    roles: [
      ['User', 'Default', 'Reads and sends email'],
      ['Administrator', 'Full control', 'Also manages mail servers'],
    ],
    count: '4 of 5 with access, including open invitations.',
    people: [
      ['Alex Example', 'You', 'alex@example.com', 'Administrator'],
      ['Casey Lane', 'Expired', 'casey@example.com', 'User'],
      ['kim@example.com', 'Invited', 'Invitation pending', 'User'],
      ['Sam Rivera', 'Suspended', 'sam@example.com', 'User'],
      ['Without access (1)', 'Robin Park'],
    ],
    source: {
      both: 'Where its source code is, and what it is built on.',
      code: ['Source code', 'Where its source code is.', 'Under the AGPL-3.0 license, on GitHub.'],
      licenses: ['Licenses', 'What it is built on.', 'All packages that Webmail ships, with their license texts.'],
      links: ['Source code of Webmail', 'Licenses of all packages'],
    },
    list: ['All licenses', 'The app isn’t answering. Please try again.', 'Try again', '2 packages that Mail ships'],
    remove: [['Remove app', 'Ends the pairing and everyone’s access.']],
    offline: ['Status', 'Offline', 'Last online 3 hours ago'],
    events: ['Events are waiting', 'Events can’t be delivered (first failure 2 hours ago, 4 waiting).'],
    off: /^Hidden for everyone, and its address answers “Switched off”\./,
    disabled: ['Status', 'Switched off', 'Hidden for everyone'],
    lead: 'Waiting for pairing: give the app a pairing code.',
    waiting: ['Waiting for pairing', '/wiki', 'Pairing code valid for 10 min'],
    waitingCards: ['Status', 'Connection', 'Pairing', 'Remove'],
    pending: ['Status', 'Waiting for pairing', 'Pairing code valid for 10 min'],
    added: ['Added', 'October 1, 2026'],
    open: /it’s valid for 10 min more\. Lost the code\? A new one replaces the open one\.$/,
    newCode: 'New pairing code',
    code: [
      'Pairing code for wiki',
      /It works once and is shown only now\.$/,
      'Copy',
      /^Valid until 0?\d{1,2}:15/,
      'Done',
    ],
    question: ['Switch off Mail?', /^Mail disappears from the start page and the app switcher/, 'Switch off'],
    removal: ['Remove Webmail?', /^Webmail, with Mail, Calendar, and Contacts, disappears/, 'Remove app'],
    gone: ['App not found', 'It may have been removed in the meantime.', 'Back to apps'],
    failed: ['Couldn’t load the app', 'Try again'],
    unknown: ['Couldn’t load who has access.', 'Try again'],
    loading: 'Loading data …',
  },
  de: {
    cards: [
      m.apps_sec_status({}, german),
      m.apps_fact_version({}, german),
      m.apps_sec_connection({}, german),
      m.apps_pairing({}, german),
      m.apps_sec_entries({}, german),
      m.apps_sec_access({}, german),
      m.apps_roles({}, german),
      m.apps_sec_users({}, german),
      m.apps_sec_source({}, german),
      m.apps_sec_remove({}, german),
    ],
    facts: [
      m.apps_status_online({}, german),
      '/webmail',
      m.apps_users_many({ n: 4 }, german),
      m.apps_version({ version: '1.2.0' }, german),
    ],
    on: [m.apps_switch({}, german), m.apps_switch_on_desc({}, german)],
    online: [
      m.apps_fact_status({}, german),
      m.apps_status_online({}, german),
      m.apps_contacted({ ago: agoInGerman(2, 'minute') }, german),
    ],
    version: [
      [m.apps_fact_version({}, german), m.up_item_avail({ version: '1.3.0' }, german), '1.2.0'],
      [m.apps_fact_latest({}, german), '1.3.0'],
    ],
    connection: [
      [m.apps_fact_address({}, german), '/webmail'],
      [m.apps_fact_internal({}, german), 'http://webmail.internal:8080'],
      [m.apps_fact_id({}, german), 'roedy.webmail'],
      [m.apps_fact_paired({}, german), FIRST_DAY],
    ],
    pairing: [[m.apps_pair_again({}, german), m.apps_pairing_paired_desc({}, german)]],
    entries: WEBMAIL.entries?.map((e) => [
      e.name.de,
      ...(e.search ? [m.apps_entry_search({}, german)] : []),
      e.description.de,
      e.url,
    ]),
    access: [
      [m.apps_default_all({}, german), m.apps_default_all_desc({ role: USER_ROLE }, german)],
      [m.apps_default_selected({}, german), m.apps_default_selected_desc({}, german)],
    ],
    roles: WEBMAIL.roles?.map((r) => [
      r.name.de,
      r.admin ? m.apps_role_admin({}, german) : m.apps_role_default({}, german),
      r.description.de,
    ]),
    count: m.apps_users_count({ n: 4, total: 5 }, german),
    people: [
      ['Alex Example', m.users_me({}, german), 'alex@example.com', ADMIN_ROLE],
      ['Casey Lane', m.users_expired({}, german), 'casey@example.com', USER_ROLE],
      ['kim@example.com', m.users_status_invited({}, german), m.users_pending({}, german), USER_ROLE],
      ['Sam Rivera', m.users_status_locked({}, german), 'sam@example.com', USER_ROLE],
      [m.apps_without({ n: 1 }, german), 'Robin Park'],
    ],
    source: {
      both: m.apps_sec_source_desc({}, german),
      code: [
        m.apps_source({}, german),
        m.apps_sec_code_desc({}, german),
        m.apps_source_desc({ license: 'AGPL-3.0', host: 'GitHub' }, german),
      ],
      licenses: [
        m.apps_licenses({}, german),
        m.apps_sec_licenses_desc({}, german),
        m.apps_licenses_desc({ name: 'Webmail' }, german),
      ],
      links: [m.apps_source_open({ name: 'Webmail' }, german), m.apps_licenses_open({}, german)],
    },
    // The dialog's own texts, from `@roedy/ui`.
    list: [
      'Alle Lizenzen',
      'Die App antwortet nicht. Bitte versuchen Sie es erneut.',
      m.prof_retry({}, german),
      '2 Pakete, die Mail mitliefert',
    ],
    remove: [[m.apps_remove({}, german), m.apps_remove_desc({}, german)]],
    offline: [
      m.apps_fact_status({}, german),
      m.apps_status_offline({}, german),
      m.apps_offline_since({ ago: agoInGerman(3, 'hour') }, german),
    ],
    events: [m.apps_events_title({}, german), m.apps_events_failing({ ago: agoInGerman(2, 'hour'), n: 4 }, german)],
    off: m.apps_switch_off_desc({}, german),
    disabled: [m.apps_fact_status({}, german), m.apps_status_disabled({}, german), m.apps_hidden({}, german)],
    lead: m.apps_pending_lead({}, german),
    waiting: [m.apps_status_pending({}, german), '/wiki', m.apps_code_valid({ left: TEN_MINUTES }, german)],
    waitingCards: [
      m.apps_sec_status({}, german),
      m.apps_sec_connection({}, german),
      m.apps_pairing({}, german),
      m.apps_sec_remove({}, german),
    ],
    pending: [
      m.apps_fact_status({}, german),
      m.apps_status_pending({}, german),
      m.apps_code_valid({ left: TEN_MINUTES }, german),
    ],
    added: [m.apps_fact_added({}, german), FIRST_DAY],
    open: m.apps_pairing_waiting_text({ left: TEN_MINUTES }, german),
    newCode: m.apps_new_code({}, german),
    code: [
      m.apps_code_title({ name: 'wiki' }, german),
      m.apps_code_text({}, german),
      m.apps_code_copy({}, german),
      new RegExp(
        `^${m.apps_code_until({ time: m.apps_code_time_24h({ time: String.raw`\d{1,2}:15` }, german) }, german)}$`,
      ),
      m.sec_done({}, german),
    ],
    question: [
      m.apps_disable_title({ name: 'Mail' }, german),
      m.apps_disable_text({ name: 'Mail' }, german),
      m.apps_disable_ok({}, german),
    ],
    removal: [
      m.apps_remove_title({ name: 'Webmail' }, german),
      m.apps_remove_text({ name: m.apps_with_entries({ name: 'Webmail', list: ENTRY_NAMES }, german) }, german),
      m.apps_remove({}, german),
    ],
    gone: [m.apps_gone_title({}, german), m.apps_gone_text({}, german), m.apps_gone_back({}, german)],
    failed: [m.apps_app_failed({}, german), m.prof_retry({}, german)],
    unknown: [m.apps_users_failed({}, german), m.prof_retry({}, german)],
    loading: m.loading_data({}, german),
  },
} as const;

describe.each(['en', 'de'] as const)('Administration › Apps › an app in every state (%s)', (lang) => {
  const t = TEXTS[lang];
  const [status, version, connection, pairing, entries, access, roles, people, source, remove] = t.cards;
  beforeEach(() => prefs.set({ lang }));

  it('paired: its status, version, connection, pairing and entries, access, roles, people and source code', async () => {
    const view = open('webmail', { 'GET admin/apps/webmail': [{ body: { app: entriesApp() } }] });
    expect(await view.findByRole('heading', { level: 1, name: 'Webmail' })).toBeInTheDocument();
    expect(titles(view)).toEqual(t.cards);
    expect(facts(view)).toEqual(t.facts);
    expect(rowsOf(view, status)).toEqual([t.on, t.online]);
    expect(rowsOf(view, version)).toEqual(t.version);
    expect(rowsOf(view, connection)).toEqual(t.connection);
    expect(rowsOf(view, pairing)).toEqual(t.pairing);
    expect(rowsOf(view, entries)).toEqual(t.entries);
    expect(rowsOf(view, access)).toEqual(t.access);
    expect(rowsOf(view, roles)).toEqual(t.roles);
    expect(card(view, people)).toHaveTextContent(t.count);
    expect(rowsOf(view, people)).toEqual(t.people);
    expect(card(view, source)).toHaveTextContent(t.source.both);
    expect(rowsOf(view, source)).toEqual([
      [t.source.code[0], t.source.code[2]],
      [t.source.licenses[0], t.source.licenses[2]],
    ]);
    const [code, licenses] = t.source.links;
    expect(view.getByRole('link', { name: new RegExp(`^${code}`) })).toHaveAttribute(
      'href',
      'https://github.com/example/webmail',
    );
    expect(within(card(view, source)).getByRole('link', { name: licenses })).toBeVisible();
    expect(rowsOf(view, remove)).toEqual(t.remove);
    expect(view.queryByRole('alert')).toBeNull();
  });

  it.each(['code', 'licenses'] as const)('names only its %s: the card is about that', async (only) => {
    const app = entriesApp(only === 'code' ? { licenses: false } : { source: null });
    const view = open('webmail', { 'GET admin/apps/webmail': [{ body: { app } }] });
    await view.findByRole('heading', { level: 1, name: 'Webmail' });
    const [title, lead, text] = t.source[only];
    expect(titles(view)).toEqual([...t.cards.slice(0, -2), title, remove]);
    expect(card(view, title)).toHaveTextContent(lead);
    expect(card(view, title)).not.toHaveTextContent(t.source.both);
    expect(rowsOf(view, title)).toEqual([[title, text]]);
  });

  it('names neither: no card about it', async () => {
    const app = entriesApp({ source: null, licenses: false });
    const view = open('webmail', { 'GET admin/apps/webmail': [{ body: { app } }] });
    await view.findByRole('heading', { level: 1, name: 'Webmail' });
    expect(titles(view)).toEqual([...t.cards.slice(0, -2), remove]);
  });

  it('the licenses of an app that does not answer: says so, and tries again on request', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: offlineApp({ slug: 'mail', name: { en: 'Mail', de: 'Mail' } }) } }],
      'GET admin/apps/mail/licenses': [{ status: 503, body: { error: 'app_unavailable' } }, { body: LICENSES }],
    });
    const [title, silent, again, count] = t.list;
    await fireEvent.click(await view.findByRole('link', { name: t.source.links[1] }));
    const dialog = view.getByRole('dialog', { name: title });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(silent);
    await fireEvent.click(within(dialog).getByRole('button', { name: again }));
    expect(await within(dialog).findByText(count)).toBeInTheDocument();
  });

  it('offline: the icon in grey, since when, and that its events wait', async () => {
    const view = open('notes', { 'GET admin/apps/notes': [{ body: { app: offlineApp() } }] });
    const alert = await view.findByRole('alert');
    expect(t.events.map((text) => within(alert).getByText(text))).toHaveLength(2);
    expect(card(view, status)).toContainElement(alert);
    expect(rowsOf(view, status)).toEqual([t.on, t.offline]);
    expect(view.container.querySelector('.plate')).toHaveClass('grey');
  });

  it('switched off: hidden for everyone; that its events wait is no problem', async () => {
    const view = open('mail', { 'GET admin/apps/mail': [{ body: { app: disabledApp() } }] });
    const toggle = await view.findByRole('switch', { name: t.on[0] });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(t.off);
    expect(rowsOf(view, status)[1]).toEqual(t.disabled);
    expect(view.container.querySelector('.plate')).toHaveClass('grey');
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('waiting for pairing: how long the code is valid and the way to a new one, nothing the app would bring', async () => {
    const view = open('wiki', { 'GET admin/apps/wiki': [{ body: { app: pendingApp('2026-10-26T12:09:30Z') } }] });
    expect(await view.findByRole('heading', { level: 1, name: 'wiki' })).toBeInTheDocument();
    expect(titles(view)).toEqual(t.waitingCards);
    expect(view.getByText(t.lead)).toBeInTheDocument();
    expect(facts(view)).toEqual(t.waiting);
    expect(rowsOf(view, status)[1]).toEqual(t.pending);
    expect(rowsOf(view, connection).at(-1)).toEqual(t.added);
    expect(within(card(view, pairing)).getByText(t.open)).toBeInTheDocument();
    expect(within(card(view, pairing)).getByRole('button', { name: t.newCode })).toBeInTheDocument();
  });

  it('a new pairing code: shown in a dialog, with until when it is valid', async () => {
    const view = open('wiki', {
      'GET admin/apps/wiki': [{ body: { app: pendingApp() } }],
      'POST admin/apps/wiki/pairing-code': [{ body: { app: pendingApp(PAIRING.expires_at), pairing: PAIRING } }],
    });
    await fireEvent.click(await view.findByRole('button', { name: t.newCode }));
    const [title, lead, copy, until, done] = t.code;
    const box = await view.findByRole('dialog', { name: title });
    expect(box).toHaveAccessibleDescription(lead);
    expect(within(box).getByRole('code').textContent).toBe(PAIRING.code);
    expect(within(box).getByRole('button', { name: copy })).toBeInTheDocument();
    expect(within(box).getByText(until)).toBeInTheDocument();
    await fireEvent.click(within(box).getByRole('button', { name: done }));
    expect(view.queryByRole('dialog')).toBeNull();
    expect(document.body).not.toHaveTextContent(PAIRING.code);
  });

  it('asks before it switches the app off', async () => {
    const view = open('mail', { 'GET admin/apps/mail': [{ body: { app: pairedApp() } }] });
    await fireEvent.click(await view.findByRole('switch', { name: t.on[0] }));
    const [title, text, ok] = t.question;
    const box = view.getByRole('alertdialog', { name: title });
    expect(box).toHaveAccessibleDescription(text);
    expect(within(box).getByRole('button', { name: ok })).toBeInTheDocument();
    expect(patches(view)).toEqual([]);
  });

  it('asks before it removes the app, naming its entries', async () => {
    const view = open('webmail', { 'GET admin/apps/webmail': [{ body: { app: entriesApp() } }] });
    await view.findByRole('heading', { level: 1, name: 'Webmail' });
    const [title, text, ok] = t.removal;
    await fireEvent.click(within(card(view, remove)).getByRole('button', { name: ok }));
    const box = view.getByRole('alertdialog', { name: title });
    expect(box).toHaveAccessibleDescription(text);
    expect(within(box).getByRole('button', { name: ok })).toBeInTheDocument();
    expect(view.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('not found: says so, with the way back to the list', async () => {
    const view = open('nope', { 'GET admin/apps/nope': [GONE] });
    const [title, text, back] = t.gone;
    expect(await view.findByText(text)).toBeInTheDocument();
    expect(view.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(view.getByRole('link', { name: back })).toHaveAttribute('href', '/hub/admin/apps');
    expect(view.queryAllByRole('switch')).toEqual([]);
  });

  it('failed: says so alone, with "Try again"', async () => {
    const view = open('mail', { 'GET admin/apps/mail': [DOWN] });
    const [title, again] = t.failed;
    expect(await view.findByRole('alert')).toHaveTextContent(title);
    expect(view.getByRole('button', { name: again })).toBeInTheDocument();
    expect(view.queryAllByRole('switch')).toEqual([]);
  });

  it('leaves out only who has access when that cannot be loaded, and tries it again', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [DOWN, { body: APP_USERS }],
    });
    const [text, again] = t.unknown;
    const alert = await view.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(titles(view)).toEqual(t.cards);
    expect(rowsOf(view, people)).toEqual([]);
    await fireEvent.click(within(alert).getByRole('button', { name: again }));
    await vi.waitFor(() => expect(rowsOf(view, people)).toEqual(t.people));
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('shows without who has access when that takes too long, and adds it when it comes', async () => {
    vi.useFakeTimers({ now: NOW });
    const users = later();
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [users.reply],
    });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    expect(titles(view)).toEqual(t.cards);
    // Nothing has failed, so there is nothing to try again.
    expect(rowsOf(view, people)).toEqual([[t.loading]]);
    expect(view.queryByRole('alert')).toBeNull();
    expect(within(card(view, people)).queryByRole('button')).toBeNull();
    users.answer({ body: APP_USERS });
    await vi.advanceTimersByTimeAsync(0);
    expect(rowsOf(view, people)).toEqual(t.people);
    expect(card(view, people)).toHaveTextContent(t.count);
  });
});

describe('Administration › Apps › an app', () => {
  it('leads to the app, its releases, the users and each person, and back to the list', async () => {
    const view = open('webmail', { 'GET admin/apps/webmail': [{ body: { app: entriesApp() } }] });
    // Opens in the same tab, as from the start page.
    const app = await view.findByRole('link', { name: 'Open Webmail' });
    expect(app).toHaveAttribute('href', '/webmail/');
    expect(app).not.toHaveAttribute('target');
    const link = (name: string) => view.getByRole('link', { name });
    expect(link('Release notes of Webmail 1.3.0')).toHaveAttribute('href', NOTES_URL);
    expect(link('Release notes of Webmail 1.3.0')).toHaveAttribute('target', '_blank');
    expect(link('How to update')).toHaveAttribute('href', '/hub/admin/updates#how-to-update');
    expect(link('Manage access')).toHaveAttribute('href', '/hub/admin/users');
    expect(link('Sam Rivera, User: change access')).toHaveAttribute('href', '/hub/admin/users/u2');
    // Everyone without access is named, not linked.
    expect(view.queryByRole('link', { name: /Robin Park/ })).toBeNull();
    expect(link('Apps')).toHaveAttribute('href', '/hub/admin/apps');
    const src = (img: Element | null | undefined) => img?.getAttribute('src');
    expect(src(view.container.querySelector('.plate img'))).toBe('/api/v1/apps/webmail/icon.svg?v=0123456789abcdef');
    expect(src(card(view, 'Entries').querySelectorAll('img')[1])).toBe(
      '/api/v1/apps/webmail/entries/calendar/icon.svg?v=0123456789abcdef',
    );
  });

  it('leads to the releases while there is nothing newer, and says why a check failed', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/updates': [{ body: updatesView({ items: [HUB, { ...NEWEST, reason: 'unreachable' }] }) }],
    });
    const releases = await view.findByRole('link', { name: 'Releases of Mail' });
    expect(releases).toHaveAttribute('href', 'https://github.com/roedylabs/mail/releases');
    expect(rowsOf(view, 'Version')).toEqual([
      ['Version', 'Check failed', 'The source is not reachable right now.', '1.2.0'],
    ]);
  });

  it('shows an app without entries as its one entry', async () => {
    const view = open('mail', { 'GET admin/apps/mail': [{ body: { app: pairedApp() } }] });
    await view.findByRole('heading', { level: 1, name: 'Mail' });
    expect(rowsOf(view, 'Entries')).toEqual([['Mail', 'Email for the team', '/mail']]);
    expect(card(view, 'Entries')).toHaveTextContent('Mail names no entries of its own, so it appears as one tile.');
  });

  it('switches the app off once the question is answered, and on again at once', async () => {
    const off = later();
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'PATCH admin/apps/mail': [off.reply, { body: { app: pairedApp() } }],
    });
    const toggle = await view.findByRole('switch', { name: 'Switched on' });
    expect(view.getByRole('link', { name: 'Open Mail' })).toBeInTheDocument();
    await fireEvent.click(toggle);
    await fireEvent.click(within(view.getByRole('alertdialog')).getByRole('button', { name: 'Switch off' }));
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAttribute('aria-busy', 'true');
    expect(ui.confirmBusy).toBe(true);
    off.answer({ body: { app: disabledApp() } });
    await vi.waitFor(() => expect(toggle).not.toBeChecked());
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(ui.toast?.text).toBe('Mail switched off');
    expect(rowsOf(view, 'Status')[1]).toEqual(['Status', 'Switched off', 'Hidden for everyone']);
    // Its address answers "Switched off": nothing to open.
    expect(view.queryByRole('link', { name: 'Open Mail' })).toBeNull();
    await fireEvent.click(toggle);
    expect(view.queryByRole('alertdialog')).toBeNull();
    await vi.waitFor(() => expect(toggle).toBeChecked());
    expect(patches(view)).toEqual([{ enabled: false }, { enabled: true }]);
  });

  it('applies the access of new users at once, by mouse and by arrow key; who has access follows', async () => {
    const invited = { body: APP_USERS };
    const uninvited = { body: { ...APP_USERS, invites: APP_USERS.invites.map((u) => ({ ...u, app_role: null })) } };
    const everyone = { body: { app: pairedApp() } };
    const chosen = { body: { app: pairedApp({ access_default: 'selected' }) } };
    const view = open('mail', {
      'GET admin/apps/mail': [everyone, chosen, everyone],
      'GET admin/apps/mail/users': [invited, uninvited, invited],
      'PATCH admin/apps/mail': [chosen, everyone],
    });
    const group = await view.findByRole('radiogroup', { name: 'Access' });
    const all = within(group).getByRole('radio', { name: 'Everyone' });
    const selected = within(group).getByRole('radio', { name: 'Selected people only' });
    expect(all).toBeChecked();
    expect(all).toHaveAccessibleDescription('New users get access as User.');
    const who = card(view, 'Who has access');
    expect(who).toHaveTextContent('4 of 5 with access');
    await fireEvent.click(selected);
    expect(selected).toBeChecked();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    await vi.waitFor(() => expect(who).toHaveTextContent('2 of 5 with access'));
    selected.focus();
    await fireEvent.keyDown(selected, { key: 'ArrowUp' });
    await vi.waitFor(() => expect(all).toBeChecked());
    await vi.waitFor(() => expect(who).toHaveTextContent('4 of 5 with access'));
    expect(all).toHaveFocus();
    expect(patches(view)).toEqual([{ access_default: 'selected' }, { access_default: 'all' }]);
    expect(view.getByText(/^Applies to new users only/)).toBeInTheDocument();
  });

  it('makes a new pairing code: busy until it is there, copied on request, gone with Escape and the backdrop', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const first = later();
    const made = { body: { app: pairedApp({ pairing: { expires_at: PAIRING.expires_at } }), pairing: PAIRING } };
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'POST admin/apps/mail/pairing-code': [first.reply, made],
    });
    const button = await view.findByRole('button', { name: 'New pairing code' });
    button.focus();
    await fireEvent.click(button);
    expect(button).toHaveAccessibleName('One moment …');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    first.answer(made);
    const box = await view.findByRole('dialog', { name: 'Pairing code for Mail' });
    // Read when someone goes there, not announced to the room.
    const code = within(box).getByRole('code');
    expect(code.closest('[aria-live], [role="alert"], [role="status"]')).toBeNull();
    const copy = within(box).getByRole('button', { name: 'Copy' });
    await vi.waitFor(() => expect(copy).toHaveFocus());
    await fireEvent.click(copy);
    expect(await within(box).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(PAIRING.code);
    await fireEvent.keyDown(box, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(button).toHaveFocus());
    await fireEvent.click(button);
    // Another code: not copied yet.
    expect(await view.findByRole('button', { name: 'Copy' })).toBeInTheDocument();
    await fireEvent.click(document.querySelector('[data-scrim]') as HTMLElement);
    expect(view.queryByRole('dialog')).toBeNull();
    expect(ui.pageDialog).toBeNull();
  });

  it.each([
    ['2026-10-26T12:15:00Z', '14 min'],
    // The server's clock is three seconds ahead: never more than a new code is valid.
    ['2026-10-26T12:16:03Z', '15 min'],
  ])('counts from when a new code is there, not from the last tick of its clock (%s: %s)', async (expires_at, left) => {
    const view = open('wiki', {
      'GET admin/apps/wiki': [{ body: { app: pendingApp() } }],
      'POST admin/apps/wiki/pairing-code': [
        { body: { app: pendingApp(expires_at), pairing: { ...PAIRING, expires_at } } },
      ],
    });
    const button = await view.findByRole('button', { name: 'New pairing code' });
    expect(facts(view).at(-1)).toBe('Pairing code valid for 10 min');
    vi.setSystemTime(NOW + 60_000);
    await fireEvent.click(button);
    await view.findByRole('dialog', { name: 'Pairing code for wiki' });
    await vi.waitFor(() => expect(facts(view).at(-1)).toBe(`Pairing code valid for ${left}`));
    expect(rowsOf(view, 'Status')[1]?.at(-1)).toBe(`Pairing code valid for ${left}`);
    expect(card(view, 'Pairing')).toHaveTextContent(`it’s valid for ${left} more.`);
  });

  it('says when the code has expired', async () => {
    const view = open('wiki', { 'GET admin/apps/wiki': [{ body: { app: pendingApp('2026-10-26T11:00:00Z') } }] });
    await view.findByRole('heading', { level: 1, name: 'wiki' });
    expect(within(card(view, 'Pairing')).getByText('Pairing code expired')).toBeInTheDocument();
    expect(facts(view).at(-1)).toBe('Pairing code expired');
  });

  it('removes the app once the question is answered, and goes back to the list', async () => {
    const removed = later();
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'DELETE admin/apps/mail': [removed.reply],
    });
    await fireEvent.click(await view.findByRole('button', { name: 'Remove app' }));
    const box = view.getByRole('alertdialog', { name: 'Remove Mail?' });
    await fireEvent.click(within(box).getByRole('button', { name: 'Remove app' }));
    expect(ui.confirmBusy).toBe(true);
    expect(nav.goto).not.toHaveBeenCalled();
    removed.answer({ status: 204 });
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hub/admin/apps'));
    expect(ui.toast?.text).toBe('Mail removed');
  });

  it('keeps the card of the failed load, busy, until "Try again" has its answer', async () => {
    const again = later();
    const view = open('mail', { 'GET admin/apps/mail': [DOWN, again.reply] });
    await view.findByRole('alert');
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('alert')).toHaveTextContent('Couldn’t load the app');
    again.answer({ body: { app: pairedApp() } });
    expect(await view.findByRole('heading', { level: 1, name: 'Mail' })).toBeInTheDocument();
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('shows the skeleton while a slow first load lasts', async () => {
    const view = open('mail', { 'GET admin/apps/mail': [later().reply] });
    expect(view.queryByText('Loading data …')).toBeNull();
    const hint = await view.findByText('Loading data …');
    // Nothing around it is busy, so that screen readers say it.
    expect(hint.closest('[aria-busy]')).toBeNull();
  });

  it('says that who has access could not be loaded once that has failed, however late', async () => {
    vi.useFakeTimers({ now: NOW });
    const users = later();
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/mail/users': [users.reply],
    });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    expect(view.queryByRole('alert')).toBeNull();
    users.answer(DOWN);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.getByRole('alert')).toHaveTextContent('Couldn’t load who has access.');
    expect(rowsOf(view, 'Who has access')).toEqual([]);
  });

  it('loads again when the connection returns', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [DOWN, { body: { app: pairedApp() } }, { body: { app: disabledApp() } }],
    });
    await view.findByRole('alert');
    network.simulate(true);
    network.simulate(false);
    expect(await view.findByRole('switch', { name: 'Switched on' })).toBeChecked();
    network.simulate(true);
    network.simulate(false);
    await vi.waitFor(() => expect(view.getByRole('switch', { name: 'Switched on' })).not.toBeChecked());
    expect(loads(view, 'admin/apps/mail')).toBe(3);
  });

  it('starts afresh with another app’s address', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/apps/notes': [{ body: { app: offlineApp() } }],
      'GET admin/apps/notes/users': [{ body: { users: [], invites: [] } }],
    });
    await view.findByRole('heading', { level: 1, name: 'Mail' });
    page.params = { slug: 'notes' };
    expect(await view.findByRole('heading', { level: 1, name: 'Notes' })).toBeInTheDocument();
    expect(rowsOf(view, 'Who has access')).toEqual([]);
    expect(card(view, 'Who has access')).toHaveTextContent('0 of 0 with access');
  });

  it('on the phone: the bar shows the app’s name and leads back, the values stand below their labels', async () => {
    setPhone(true);
    const users = later();
    const view = open('webmail', {
      'GET admin/apps/webmail': [{ body: { app: entriesApp() } }],
      'GET admin/apps/webmail/users': [users.reply],
    });
    // "Apps" stays until the name is there.
    expect(ui.pageName?.()).toBe('');
    users.answer({ body: APP_USERS });
    await view.findByText('Who has access');
    expect(ui.pageName?.()).toBe('Webmail');
    expect(view.queryByRole('link', { name: 'Apps' })).toBeNull();
    expect(rowsOf(view, 'Connection')[1]).toEqual(['Internal address', 'http://webmail.internal:8080']);
    expect(card(view, 'Connection').querySelector('.val')).toBeNull();
    view.unmount();
    expect(ui.pageName).toBeNull();
  });

  it.each([
    ['gone', GONE, 'App not found'],
    ['failed', DOWN, 'Couldn’t load the app'],
  ])('names what went wrong in the phone’s bar: %s', async (_state, answer, name) => {
    setPhone(true);
    open('mail', { 'GET admin/apps/mail': [answer] });
    await vi.waitFor(() => expect(ui.pageName?.()).toBe(name));
  });

  it('leaves nothing behind once the page is left', async () => {
    const code = later();
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'POST admin/apps/mail/pairing-code': [code.reply],
    });
    await fireEvent.click(await view.findByRole('button', { name: 'New pairing code' }));
    view.unmount();
    code.answer({ body: { app: pairedApp(), pairing: PAIRING } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([ui.pageDialog, ui.pageName, ui.toast]).toEqual([null, null, null]);
    network.simulate(true);
    network.simulate(false);
    expect(loads(view, 'admin/apps/mail')).toBe(1);
  });
});

describe('Administration › Apps › an app: the licenses of what it ships', () => {
  const MAIL = { body: { app: pairedApp() } };
  const LIST = 'admin/apps/mail/licenses';
  const row = (view: View) => view.findByRole('link', { name: 'Licenses of all packages' });
  /** The dialog opened from its row, which has the focus as after Enter or a click. */
  async function openLicenses(view: View) {
    const link = await row(view);
    link.focus();
    await fireEvent.click(link);
    return view.findByRole('dialog', { name: 'All licenses' });
  }

  it('asks for them only once the dialog opens, and once; closed, the row has the focus again', async () => {
    const view = open('mail', { 'GET admin/apps/mail': [MAIL], [`GET ${LIST}`]: [{ body: LICENSES }] });
    await row(view);
    expect(loads(view, LIST)).toBe(0);
    const dialog = await openLicenses(view);
    expect(await within(dialog).findByText('2 packages that Mail ships')).toBeInTheDocument();
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(view.queryByRole('dialog')).toBeNull();
    expect(await row(view)).toHaveFocus();
    expect(await openLicenses(view)).toHaveTextContent('2 packages that Mail ships');
    expect(loads(view, LIST)).toBe(1);
  });

  it('closes them with another app’s address, whose own are asked for', async () => {
    const [helper] = LICENSES.packages;
    const view = open('mail', {
      'GET admin/apps/mail': [MAIL],
      [`GET ${LIST}`]: [{ body: LICENSES }],
      'GET admin/apps/notes': [{ body: { app: offlineApp() } }],
      'GET admin/apps/notes/users': [{ body: APP_USERS }],
      'GET admin/apps/notes/licenses': [{ body: { ...LICENSES, packages: [helper] } }],
    });
    await within(await openLicenses(view)).findByText('2 packages that Mail ships');
    // Back or forward in the history, over the open dialog.
    page.params = { slug: 'notes' };
    await view.findByRole('heading', { level: 1, name: 'Notes' });
    expect(view.queryByRole('dialog')).toBeNull();
    expect(ui.pageDialog).toBeNull();
    expect(loads(view, 'admin/apps/notes/licenses')).toBe(0);
    expect(await within(await openLicenses(view)).findByText('1 package that Notes ships')).toBeInTheDocument();
  });

  it('gives way to a new pairing code that comes meanwhile, and opens again after it', async () => {
    const code = later();
    const view = open('mail', {
      'GET admin/apps/mail': [MAIL],
      [`GET ${LIST}`]: [{ body: LICENSES }],
      'POST admin/apps/mail/pairing-code': [code.reply],
    });
    await fireEvent.click(await view.findByRole('button', { name: 'New pairing code' }));
    await openLicenses(view);
    code.answer({ body: { app: pairedApp({ pairing: { expires_at: PAIRING.expires_at } }), pairing: PAIRING } });
    const box = await view.findByRole('dialog', { name: 'Pairing code for Mail' });
    expect(view.getAllByRole('dialog')).toEqual([box]);
    await fireEvent.click(within(box).getByRole('button', { name: 'Done' }));
    expect(view.queryByRole('dialog')).toBeNull();
    expect(await openLicenses(view)).toHaveTextContent('2 packages that Mail ships');
  });

  it('closes them when the app is not there any more', async () => {
    const view = open('mail', { 'GET admin/apps/mail': [MAIL, GONE], [`GET ${LIST}`]: [{ body: LICENSES }] });
    await openLicenses(view);
    network.simulate(true);
    network.simulate(false);
    expect(await view.findByText('It may have been removed in the meantime.')).toBeInTheDocument();
    expect(view.queryByRole('dialog')).toBeNull();
  });

  it('stays as it is when the window gets wide enough for two columns', async () => {
    setWidth(1200);
    const view = open('mail', { 'GET admin/apps/mail': [MAIL], [`GET ${LIST}`]: [{ body: LICENSES }] });
    const dialog = await openLicenses(view);
    const link = await row(view);
    setWidth(1600);
    // The cards are mounted anew, beside each other.
    await vi.waitFor(() => expect(link).not.toBeInTheDocument());
    expect(view.getByRole('dialog')).toBe(dialog);
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(await row(view)).toHaveFocus();
  });

  it('on the phone in a sheet that keeps its height; the dialog goes with the page', async () => {
    setPhone(true);
    const view = open('mail', { 'GET admin/apps/mail': [MAIL], [`GET ${LIST}`]: [{ body: LICENSES }] });
    expect(await openLicenses(view)).toHaveClass('sheet', 'tall');
    view.unmount();
    expect(ui.pageDialog).toBeNull();
  });
});
