// Administration › Apps › an app in every state: paired, offline, switched off, waiting for pairing, the new pairing
// code, the questions before switching off and removing, not found and the failed load. `DialogHost` renders the dialog
// and the questions as the layout does.
import { cleanup, fireEvent, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { APP_USERS, disabledApp, entriesApp, offlineApp, pairedApp, PAIRING, pendingApp } from '#lib/test/apps.ts';
import { page } from '#lib/test/page.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import { app as updateOf, HUB, updatesView } from '#lib/test/updates.ts';
import DialogHost from './DialogHost.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const NOW = Date.parse('2026-10-26T12:00:00Z');
const DOWN = { status: 500, body: { error: 'internal' } };
const GONE = { status: 404, body: { error: 'not_found' } };
/** Webmail at 1.2.0 with 1.3.0 out. */
const NOTES_URL = 'https://github.com/roedylabs/webmail/releases/tag/v1.3.0';
const BEHIND = updateOf('webmail', { latest: '1.3.0', available: true, notes_url: NOTES_URL });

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
        body: updatesView({ items: [HUB, BEHIND, updateOf('mail')] }),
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

/** The page's texts per language. */
const TEXTS = {
  en: {
    cards: ['Status', 'Version', 'Connection', 'Pairing', 'Entries', 'Access', 'Roles', 'Who has access', 'Remove'],
    facts: ['Online', '/webmail/', '4 users', 'Version 1.2.0'],
    on: ['Switched on', 'People with access see the app on the start page and in the app switcher.'],
    online: ['Status', 'Online', 'Last contact 2 min ago'],
    version: [
      ['Version', 'Update to 1.3.0', '1.2.0'],
      ['Newest version', '1.3.0'],
    ],
    connection: [
      ['Address', '/webmail/'],
      ['Internal address', 'http://webmail.internal:8080'],
      ['App ID', 'roedy.webmail'],
      ['Paired', '1 October 2026'],
    ],
    pairing: [['Pair again', 'To pair the app again, e.g. after a reinstall.']],
    entries: [
      ['Mail', 'Search', 'Mail for the team', '/webmail/mail/'],
      ['Calendar', 'Search', 'Calendar for the team', '/webmail/calendar/'],
      ['Contacts', 'Contacts for the team', '/webmail/contacts/'],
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
    remove: [['Remove app', 'Ends the pairing and everyone’s access.']],
    offline: ['Status', 'Offline', 'Last online 3 hours ago'],
    events: ['Events are waiting', 'Events can’t be delivered (first failure 2 hours ago, 4 waiting).'],
    off: /^Hidden for everyone, and its address answers “Switched off”\./,
    disabled: ['Status', 'Switched off', 'Hidden for everyone'],
    lead: 'Waiting for pairing: give the app a pairing code.',
    waiting: ['Waiting for pairing', '/wiki/', 'Pairing code valid for 10 min'],
    waitingCards: ['Status', 'Connection', 'Pairing', 'Remove'],
    pending: ['Status', 'Waiting for pairing', 'Pairing code valid for 10 min'],
    added: ['Added', '1 October 2026'],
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
  },
  de: {
    cards: [
      'Status',
      'Version',
      'Verbindung',
      'Kopplung',
      'Einträge',
      'Zugriff',
      'Rollen',
      'Wer Zugriff hat',
      'Entfernen',
    ],
    facts: ['Online', '/webmail/', '4 Benutzer', 'Version 1.2.0'],
    on: ['Eingeschaltet', 'Personen mit Zugriff sehen die App auf der Startseite und im App-Menü.'],
    online: ['Status', 'Online', 'Letzter Kontakt vor 2 Minuten'],
    version: [
      ['Version', 'Update auf 1.3.0', '1.2.0'],
      ['Neueste Version', '1.3.0'],
    ],
    connection: [
      ['Adresse', '/webmail/'],
      ['Interne Adresse', 'http://webmail.internal:8080'],
      ['App-ID', 'roedy.webmail'],
      ['Gekoppelt', '1. Oktober 2026'],
    ],
    pairing: [['Erneut koppeln', 'Um die App erneut zu koppeln, z. B. nach einer Neuinstallation.']],
    entries: [
      ['Mail', 'Suche', 'Mail für das Team', '/webmail/mail/'],
      ['Kalender', 'Suche', 'Calendar für das Team', '/webmail/calendar/'],
      ['Kontakte', 'Contacts für das Team', '/webmail/contacts/'],
    ],
    access: [
      ['Alle', 'Neue Benutzer bekommen Zugriff als Benutzer.'],
      ['Nur ausgewählte Personen', 'Neue Benutzer bekommen keinen Zugriff, bis Sie ihn geben.'],
    ],
    roles: [
      ['Benutzer', 'Standard', 'Liest und sendet E-Mails'],
      ['Administrator', 'Volle Kontrolle', 'Verwaltet auch die Mailserver'],
    ],
    count: '4 von 5 mit Zugriff, einschließlich offener Einladungen.',
    people: [
      ['Alex Example', 'Sie', 'alex@example.com', 'Administrator'],
      ['Casey Lane', 'Abgelaufen', 'casey@example.com', 'Benutzer'],
      ['kim@example.com', 'Eingeladen', 'Einladung ausstehend', 'Benutzer'],
      ['Sam Rivera', 'Gesperrt', 'sam@example.com', 'Benutzer'],
      ['Ohne Zugriff (1)', 'Robin Park'],
    ],
    remove: [['App entfernen', 'Beendet die Kopplung und den Zugriff aller.']],
    offline: ['Status', 'Offline', 'Zuletzt online vor 3 Stunden'],
    events: [
      'Ereignisse warten',
      'Ereignisse können nicht zugestellt werden (erster Fehler vor 2 Stunden, 4 ausstehend).',
    ],
    off: /^Für alle ausgeblendet, ihre Adresse meldet „Ausgeschaltet“\./,
    disabled: ['Status', 'Ausgeschaltet', 'Für alle ausgeblendet'],
    lead: 'Wartet auf die Kopplung: Geben Sie der App einen Kopplungscode.',
    waiting: ['Wartet auf Kopplung', '/wiki/', 'Kopplungscode noch 10 Min. gültig'],
    waitingCards: ['Status', 'Verbindung', 'Kopplung', 'Entfernen'],
    pending: ['Status', 'Wartet auf Kopplung', 'Kopplungscode noch 10 Min. gültig'],
    added: ['Hinzugefügt', '1. Oktober 2026'],
    open: /er ist noch 10 Min\. gültig\. Code verloren\? Ein neuer ersetzt den offenen\.$/,
    newCode: 'Neuer Kopplungscode',
    code: [
      'Kopplungscode für wiki',
      /Er gilt einmal und wird nur jetzt angezeigt\.$/,
      'Kopieren',
      /^Gültig bis \d{1,2}:15/,
      'Fertig',
    ],
    question: ['Mail ausschalten?', /^Mail verschwindet von der Startseite und aus dem App-Menü/, 'Ausschalten'],
    removal: ['Webmail entfernen?', /^Webmail mit Mail, Kalender und Kontakte verschwindet/, 'App entfernen'],
    gone: ['App nicht gefunden', 'Sie wurde möglicherweise inzwischen entfernt.', 'Zu den Apps'],
    failed: ['Die App konnte nicht geladen werden', 'Erneut versuchen'],
    unknown: ['Konnte nicht laden, wer Zugriff hat.', 'Erneut versuchen'],
  },
} as const;

describe.each(['en', 'de'] as const)('Administration › Apps › an app in every state (%s)', (lang) => {
  const t = TEXTS[lang];
  const [status, version, connection, pairing, entries, access, roles, people, remove] = t.cards;
  beforeEach(() => prefs.set({ lang }));

  it('paired: its status, version, connection, pairing and entries, its access, roles and who has access', async () => {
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
    expect(rowsOf(view, remove)).toEqual(t.remove);
    expect(view.queryByRole('alert')).toBeNull();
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
    expect(within(box).getByText(PAIRING.display)).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: copy })).toBeInTheDocument();
    expect(within(box).getByText(until)).toBeInTheDocument();
    await fireEvent.click(within(box).getByRole('button', { name: done }));
    expect(view.queryByRole('dialog')).toBeNull();
    expect(document.body).not.toHaveTextContent(PAIRING.display);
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
    expect(link('How to update')).toHaveAttribute('href', '/hub/admin/updates');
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
    const failed = updateOf('mail', { reason: 'unreachable' });
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'GET admin/updates': [{ body: updatesView({ items: [HUB, failed] }) }],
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
    expect(rowsOf(view, 'Entries')).toEqual([['Mail', 'Email for the team', '/mail/']]);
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

  it('applies the access of new users at once, by mouse and by arrow key', async () => {
    const view = open('mail', {
      'GET admin/apps/mail': [{ body: { app: pairedApp() } }],
      'PATCH admin/apps/mail': [
        { body: { app: pairedApp({ access_default: 'selected' }) } },
        { body: { app: pairedApp() } },
      ],
    });
    const group = await view.findByRole('radiogroup', { name: 'Access' });
    const all = within(group).getByRole('radio', { name: 'Everyone' });
    const selected = within(group).getByRole('radio', { name: 'Selected people only' });
    expect(all).toBeChecked();
    expect(all).toHaveAccessibleDescription('New users get access as User.');
    await fireEvent.click(selected);
    expect(selected).toBeChecked();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Default for new users saved'));
    selected.focus();
    await fireEvent.keyDown(selected, { key: 'ArrowUp' });
    await vi.waitFor(() => expect(all).toBeChecked());
    expect(all).toHaveFocus();
    await vi.waitFor(() => expect(patches(view)).toEqual([{ access_default: 'selected' }, { access_default: 'all' }]));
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
    const code = within(box).getByText(PAIRING.display);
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
    expect(view.container.querySelector('.page')).toHaveAttribute('aria-busy', 'true');
    expect(view.queryByText('Loading data …')).toBeNull();
    expect(await view.findByText('Loading data …')).toBeInTheDocument();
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
