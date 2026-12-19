// Administration › Apps › the hub itself: its entries, address and version and who has access, and what it shows of
// them when the users or the versions cannot be loaded.
import { fireEvent, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import type { HubUser } from '#lib/hub-page.svelte.ts';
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

/** The page's texts per language. */
const TEXTS = {
  en: {
    lead: 'Start page, account, and administration',
    facts: ['Built in', '/hub/', '4 users', 'Version 0.1.0'],
    cards: ['Entries', 'Address and version', 'Who has access'],
    entries: [
      ['Hub', 'Roedy Hub · Start page with the apps', '/hub/'],
      ['Account', 'Roedy Account · Profile, security, and settings', '/hub/account'],
      ['Admin', 'Administrators', 'Roedy Admin · Users, apps, and system', '/hub/admin'],
    ],
    note: 'Built in: the hub and its entries can’t be switched off, moved, or removed.',
    address: [
      ['Address', '/hub/'],
      ['Version', 'Update to 0.2.0', '0.1.0'],
      ['Newest version', '0.2.0'],
    ],
    people: [
      ['User', 'Hub and Account', '2 users'],
      ['Administrator', 'Hub, Account, and Admin: Alex Example and Jordan Example', '2 users'],
    ],
    links: ['Open Roedy Hub', 'Release notes of Roedy Hub 0.2.0', 'How to update', 'Manage access'],
    unknown: ['Couldn’t load who has access.', 'Try again'],
  },
  de: {
    lead: 'Startseite, Konto und Verwaltung',
    facts: ['Integriert', '/hub/', '4 Benutzer', 'Version 0.1.0'],
    cards: ['Einträge', 'Adresse und Version', 'Wer Zugriff hat'],
    entries: [
      ['Hub', 'Roedy Hub · Startseite mit den Apps', '/hub/'],
      ['Account', 'Roedy Account · Profil, Sicherheit und Einstellungen', '/hub/account'],
      ['Admin', 'Administratoren', 'Roedy Admin · Benutzer, Apps und System', '/hub/admin'],
    ],
    note: 'Fest integriert: Der Hub und seine Einträge lassen sich nicht ausschalten, verschieben oder entfernen.',
    address: [
      ['Adresse', '/hub/'],
      ['Version', 'Update auf 0.2.0', '0.1.0'],
      ['Neueste Version', '0.2.0'],
    ],
    people: [
      ['Benutzer', 'Hub und Account', '2 Benutzer'],
      ['Administrator', 'Hub, Account und Admin: Alex Example und Jordan Example', '2 Benutzer'],
    ],
    links: ['Roedy Hub öffnen', 'Versionshinweise zu Roedy Hub 0.2.0', 'So aktualisieren', 'Zugriff verwalten'],
    unknown: ['Konnte nicht laden, wer Zugriff hat.', 'Erneut versuchen'],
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
    expect(rowsOf(view, people)).toEqual(t.people);
    const hrefs = t.links.map((name) => view.getByRole('link', { name }).getAttribute('href'));
    expect(hrefs).toEqual(['/hub/', NOTES_URL, '/hub/admin/updates', '/hub/admin/users']);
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
      ['Address', '/hub/'],
      ['Version', '0.1.0'],
    ]);
    expect(unknown.queryByRole('alert')).toBeNull();
  });

  it('shows the skeleton while a slow first load lasts', async () => {
    const view = open({ 'GET users': [() => new Promise(() => {})] });
    expect(view.container.querySelector('.page')).toHaveAttribute('aria-busy', 'true');
    expect(await view.findByText('Loading data …')).toBeInTheDocument();
    expect(view.queryByRole('region')).toBeNull();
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
