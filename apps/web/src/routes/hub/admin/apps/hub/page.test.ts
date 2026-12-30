// Administration › Apps › the hub itself: its entries, address and version and who has access, and what it shows of
// them when the users or the versions cannot be loaded.
import { fireEvent, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import type { HubUser } from '#lib/hub-page.svelte.ts';
import { ASIDE_WAIT_MS } from '#lib/load.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import { HUB, updatesView } from '#lib/test/updates.ts';
import Page from './+page.svelte';

const DOWN = { status: 500, body: { error: 'internal' } };
const NOTES_URL = 'https://github.com/roedylabs/hub/releases/tag/v0.2.0';
const BEHIND = { ...HUB, latest: '0.2.0', available: true, notes_url: NOTES_URL };
/** Two administrators and two people, one of them still invited. */
const USERS: HubUser[] = [
  { id: 'u1', name: 'Jordan Example', email: 'jordan@example.com', role: 'admin' },
  { id: 'u2', name: 'Alex Example', email: 'alex@example.com', role: 'admin' },
  { id: 'u3', name: 'Sam Rivera', email: 'sam@example.com', role: 'user' },
  { id: 'i1', name: null, email: 'kim@example.com', role: 'user' },
];

afterEach(() => {
  vi.useRealTimers();
  resetSignedIn();
  session.version = '';
});

function open(api: ApiRoutes = {}) {
  return renderSignedIn(Page, {
    path: '/hub/admin/apps/hub',
    api: {
      'GET users': Array.from({ length: 3 }, () => ({ body: { users: USERS } })),
      'GET admin/updates': Array.from({ length: 3 }, () => ({ body: updatesView({ items: [BEHIND] }) })),
      ...api,
    },
  });
}

type View = ReturnType<typeof open>;

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
/** A card by its title. */
const card = (view: View, name: string) => view.getByRole('region', { name });
/** A card's rows: the label with its chips, the description and the value. */
const rowsOf = (view: View, name: string) =>
  [...card(view, name).querySelectorAll('.row')].map((row) =>
    [...row.querySelectorAll('.text :is(.lbl, .chip, .desc, .val2), .val')].map(words),
  );
const facts = (view: View) => [...view.container.querySelectorAll('.fact')].map(words);

const german = { locale: 'de' } as const;
const ADMINS_IN_GERMAN = new Intl.ListFormat('de').format(['Alex Example', 'Jordan Example']);

/** The page's texts per language: English as it reads, German from its catalogue. */
const TEXTS = {
  en: {
    lead: 'Start page, account, and administration',
    facts: ['Built in', '/hub', '4 users', 'Version 0.1.0'],
    cards: ['Entries', 'Address and version', 'Who has access'],
    entries: [
      ['Start', 'Roedy Start · Start page with the apps', '/hub/start'],
      ['Account', 'Roedy Account · Profile, security, and settings', '/hub/account'],
      ['Admin', 'Administrators', 'Roedy Admin · Users, apps, and system', '/hub/admin'],
    ],
    note: 'Built in: the hub and its entries can’t be switched off, moved, or removed.',
    address: [
      ['Address', '/hub'],
      ['Version', 'Update to 0.2.0', '0.1.0'],
      ['Newest version', '0.2.0'],
    ],
    everyone: 'Everyone with an account or an open invitation, by their role under Users.',
    people: [
      ['User', 'Start and Account', '2 users'],
      ['Administrator', 'Start, Account, and Admin: Alex Example and Jordan Example', '2 users'],
    ],
    links: ['Open Roedy Hub', 'Release notes of Roedy Hub 0.2.0', 'How to update', 'Manage access'],
    unknown: ['Couldn’t load who has access.', 'Try again'],
    loading: 'Loading data …',
  },
  de: {
    lead: m.apps_hub_desc({}, german),
    facts: [
      m.apps_hub_builtin({}, german),
      '/hub',
      m.apps_users_many({ n: 4 }, german),
      m.apps_version({ version: '0.1.0' }, german),
    ],
    cards: [m.apps_sec_entries({}, german), m.apps_hub_address({}, german), m.apps_sec_users({}, german)],
    entries: [
      [m.switcher_hub({}, german), `Roedy Start · ${m.search_hub_desc({}, german)}`, '/hub/start'],
      [m.switcher_account({}, german), `Roedy Account · ${m.search_account_desc({}, german)}`, '/hub/account'],
      [
        m.switcher_admin({}, german),
        m.apps_hub_admin({}, german),
        `Roedy Admin · ${m.search_admin_desc({}, german)}`,
        '/hub/admin',
      ],
    ],
    note: m.apps_hub_entries_note({}, german),
    address: [
      [m.apps_fact_address({}, german), '/hub'],
      [m.apps_fact_version({}, german), m.up_item_avail({ version: '0.2.0' }, german), '0.1.0'],
      [m.apps_fact_latest({}, german), '0.2.0'],
    ],
    everyone: m.apps_hub_users_desc({}, german),
    people: [
      [m.users_role_user({}, german), m.apps_hub_user_desc({}, german), m.apps_users_many({ n: 2 }, german)],
      [
        m.users_role_admin({}, german),
        m.apps_hub_admin_desc({ names: ADMINS_IN_GERMAN }, german),
        m.apps_users_many({ n: 2 }, german),
      ],
    ],
    links: [
      m.apps_open({ name: 'Roedy Hub' }, german),
      m.up_notes_label({ name: 'Roedy Hub', version: '0.2.0' }, german),
      m.apps_update_how({}, german),
      m.apps_manage_access({}, german),
    ],
    unknown: [m.apps_users_failed({}, german), m.prof_retry({}, german)],
    loading: m.loading_data({}, german),
  },
} as const;

describe.each(['en', 'de'] as const)('Administration › Apps › the hub (%s)', (lang) => {
  const t = TEXTS[lang];
  const [entries, address, people] = t.cards;
  beforeEach(() => prefs.set({ lang }));

  it('shows its entries, its address and version, and who has access by role', async () => {
    const view = open();
    expect(await view.findByText(t.lead)).toBeInTheDocument();
    expect(view.getByRole('heading', { level: 1, name: 'Roedy Hub' })).toBeInTheDocument();
    expect(facts(view)).toEqual(t.facts);
    expect(view.getAllByRole('heading', { level: 2 }).map(words)).toEqual(t.cards);
    expect(rowsOf(view, entries)).toEqual(t.entries);
    expect(card(view, entries)).toHaveTextContent(t.note);
    expect(rowsOf(view, address)).toEqual(t.address);
    // The open invitation counts, too.
    expect(card(view, people)).toHaveTextContent(t.everyone);
    expect(rowsOf(view, people)).toEqual(t.people);
    const hrefs = t.links.map((name) => view.getByRole('link', { name }).getAttribute('href'));
    expect(hrefs).toEqual(['/hub/start', NOTES_URL, '/hub/admin/updates#how-to-update', '/hub/admin/users']);
  });

  it('leaves out only who has access when the users cannot be loaded, and tries them again', async () => {
    const view = open({ 'GET users': [DOWN, { body: { users: USERS } }] });
    const alert = await view.findByRole('alert');
    expect(card(view, people)).toContainElement(alert);
    expect(alert).toHaveTextContent(t.unknown[0]);
    expect(rowsOf(view, people)).toEqual([]);
    expect(rowsOf(view, entries)).toEqual(t.entries);
    await fireEvent.click(within(alert).getByRole('button', { name: t.unknown[1] }));
    await vi.waitFor(() => expect(rowsOf(view, people)).toEqual(t.people));
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('shows without who has access when that takes too long, and adds it when it comes', async () => {
    vi.useFakeTimers();
    let answer: (reply: { body: unknown }) => void = () => {};
    const view = open({ 'GET users': [() => new Promise((resolve) => (answer = resolve))] });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    // Nothing has failed, so there is nothing to try again.
    expect(rowsOf(view, people)).toEqual([[t.loading]]);
    expect(view.queryByRole('alert')).toBeNull();
    expect(within(card(view, people)).queryByRole('button')).toBeNull();
    expect(rowsOf(view, entries)).toEqual(t.entries);
    answer({ body: { users: USERS } });
    await vi.advanceTimersByTimeAsync(0);
    expect(rowsOf(view, people)).toEqual(t.people);
  });
});

describe('Administration › Apps › the hub', () => {
  it('has nothing to switch, pair or remove, and leads back to the list', async () => {
    const view = open();
    await view.findByText('Built in');
    expect(view.queryAllByRole('switch')).toEqual([]);
    expect(view.queryAllByRole('button')).toEqual([]);
    expect(view.queryAllByRole('radio')).toEqual([]);
    expect(view.getByRole('link', { name: 'Apps' })).toHaveAttribute('href', '/hub/admin/apps');
    // The hub is no paired app: there is none to ask for.
    expect(view.calls.map((c) => c.path).sort()).toEqual(['admin/updates', 'users']);
  });

  it('leads to its releases while it is up to date, and keeps its version while nothing is known of it', async () => {
    const view = open({ 'GET admin/updates': [{ body: updatesView({ items: [HUB] }) }] });
    const releases = await view.findByRole('link', { name: 'Releases of Roedy Hub' });
    expect(releases).toHaveAttribute('href', 'https://github.com/roedylabs/hub/releases');
    expect(releases).toHaveAttribute('target', '_blank');
    expect(rowsOf(view, 'Address and version')[1]).toEqual(['Version', 'Up to date', '0.1.0']);
    view.unmount();
    session.version = '0.1.0';
    const unknown = open({ 'GET admin/updates': [DOWN] });
    await unknown.findByText('Built in');
    expect(rowsOf(unknown, 'Address and version')).toEqual([
      ['Address', '/hub'],
      ['Version', '0.1.0'],
    ]);
    expect(unknown.queryByRole('alert')).toBeNull();
  });

  it('shows the skeleton while a slow first load lasts', async () => {
    const view = open({ 'GET users': [() => new Promise(() => {})] });
    const hint = await view.findByText('Loading data …');
    // Nothing around it is busy, so that screen readers say it.
    expect(hint.closest('[aria-busy]')).toBeNull();
    expect(view.queryByRole('region')).toBeNull();
  });

  it('says that who has access could not be loaded once that has failed, however late', async () => {
    vi.useFakeTimers();
    let answer: (reply: { status: number; body: unknown }) => void = () => {};
    const view = open({ 'GET users': [() => new Promise((resolve) => (answer = resolve))] });
    await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
    expect(view.queryByRole('alert')).toBeNull();
    answer(DOWN);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.getByRole('alert')).toHaveTextContent('Couldn’t load who has access.');
    expect(rowsOf(view, 'Who has access')).toEqual([]);
  });

  it('loads again when the connection returns', async () => {
    const view = open({ 'GET users': [DOWN, { body: { users: USERS } }] });
    await view.findByRole('alert');
    network.simulate(true);
    network.simulate(false);
    await vi.waitFor(() => expect(view.queryByRole('alert')).toBeNull());
    expect(facts(view)).toContain('4 users');
  });

  it('on the phone: the bar shows the hub’s name and leads back, the values stand below their labels', async () => {
    setPhone(true);
    const view = open();
    await view.findByText('Built in');
    expect(ui.pageName?.()).toBe('Roedy Hub');
    expect(view.queryByRole('link', { name: 'Apps' })).toBeNull();
    expect(rowsOf(view, 'Entries')).toEqual(TEXTS.en.entries);
    expect(card(view, 'Entries').querySelector('.val')).toBeNull();
    view.unmount();
    expect(ui.pageName).toBeNull();
  });
});
