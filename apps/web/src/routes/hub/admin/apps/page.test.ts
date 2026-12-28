// Administration › Apps: the hub's row, the list with its switches and buttons, "Add app" and the pairing code in one
// dialog, the empty list and the failed load. `DialogHost` renders `ui.pageDialog` as the layout does.
import { fireEvent, render, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { ASKED, mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { disabledApp, entriesApp, offlineApp, pairedApp, PAIRING, pendingApp } from '#lib/test/apps.ts';
import {
  renderSignedIn,
  resetSignedIn,
  setLargePhone,
  setNarrow,
  setPhone,
  type ApiRoutes,
} from '#lib/test/signed-in.ts';
import { HUB, updatesView } from '#lib/test/updates.ts';
import Page from './+page.svelte';
import DialogHost from './DialogHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const NOW = Date.parse('2026-10-26T12:00:00Z');
/** One app per status, in this order; Webmail with entries and a newer version, the events of Notes wait. */
const WEBMAIL = entriesApp({ update: { latest: '1.5.0', notes_url: null } });
const NOTES = offlineApp();
const FILES = disabledApp({ slug: 'files', name: { en: 'Files', de: 'Dateien' } });
const APPS = [WEBMAIL, pendingApp('2026-10-26T12:10:00Z'), NOTES, FILES];
/** Four people, two of them with Webmail, one with Notes. */
const USERS = [{ apps: { webmail: 'admin', notes: 'user' } }, { apps: { webmail: 'user' } }, { apps: {} }, {}];
const CREATED = pendingApp('2026-10-26T12:15:00Z', { slug: 'chat' });
const failed = { status: 500, body: { error: 'internal' } };
const many = (apps: unknown[]) => Array.from({ length: 5 }, () => ({ body: { apps } }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  resetSignedIn();
});

function renderPage(routes: ApiRoutes = {}) {
  return renderSignedIn(DialogHost, {
    path: '/hub/admin/apps',
    api: {
      'GET admin/apps': many(APPS),
      'GET users': Array.from({ length: 3 }, () => ({ body: { users: USERS } })),
      'GET admin/updates': Array.from({ length: 3 }, () => ({
        body: updatesView({ items: [{ ...HUB, latest: '0.2.0', available: true }] }),
      })),
      ...routes,
    },
  });
}

type View = ReturnType<typeof renderPage>;

/** The row of an app, or the hub's, by its name. */
const rowOf = (view: View, name: string) => view.getByText(name, { selector: '.name' }).closest('.row') as HTMLElement;
const text = (row: HTMLElement, sel: string) => row.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim();
const main = () => document.getElementById('ad-add') as HTMLElement;
const slugs = (view: View) =>
  within(view.getByRole('list', { name: 'Apps in the order of the start page' }))
    .getAllByRole('listitem')
    .map((r) => text(r, '.name'));

async function openAdd(view: View) {
  await fireEvent.click(await view.findByRole('button', { name: 'Add app' }));
  const box = view.getByRole('dialog', { name: 'Add app' });
  const slug = within(box).getByLabelText('Address');
  await vi.waitFor(() => expect(slug).toHaveFocus());
  return { box, slug, internal: within(box).getByLabelText('Internal address') };
}

/** "Add app" filled in and sent: the dialog with the pairing code. */
async function addChat(view: View) {
  const { box, slug, internal } = await openAdd(view);
  await fireEvent.input(slug, { target: { value: 'chat' } });
  await fireEvent.input(internal, { target: { value: 'http://chat.internal:4000' } });
  await fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
  return view.findByRole('dialog', { name: 'Pairing code for chat' });
}

const german = { locale: 'de' } as const;
const germanName = (named: { name: Record<string, string> | null }) => named.name?.de ?? '';
const ENTRY_NAMES = (WEBMAIL.entries ?? []).map(germanName);
const usersInGerman = (n: number) => m.apps_users_many({ n }, german);
/** How long ago in German, as `ago` puts it. */
const agoInGerman = (n: number, unit: 'minute' | 'hour') => new Intl.RelativeTimeFormat('de').format(-n, unit);

/** The page's texts per language: English as it reads, German from its catalogue and the apps' own. */
const TEXTS = {
  en: {
    lead: 'Add, pair, and order apps; who gets access.',
    list: 'Apps in the order of the start page',
    hint: 'This order applies to everyone’s start page.',
    hub: ['Roedy Hub', '/hub · 4 users', 'Built in', 'Always on'],
    rows: [
      ['Webmail', '/webmail · 2 users', 'Online', 'Last contact 2 min ago'],
      ['wiki', '/wiki', 'Waiting for pairing', 'Pairing code valid for 10 min'],
      ['Notes', '/notes · 1 user', 'Offline', 'Last online 3 hours ago'],
      ['Files', '/files · 0 users', 'Switched off', 'Hidden for everyone'],
    ],
    link: 'Webmail, /webmail · 2 users, Entries: Mail, Calendar, Contacts, Online, Update to 1.5.0 available',
    on: 'Webmail switched on',
    add: 'Add app',
    submit: 'Add',
    hints: ['The path of the app in the hub, e.g. /mail.', /^Where the hub reaches the app in your network/],
    errors: ['Enter an address.', 'Enter the app’s internal address.'],
    code: [
      'Pairing code for chat',
      /It works once and is shown only now\.$/,
      'Copy',
      /^Valid until 0?\d{1,2}:15/,
      'Done',
    ],
    off: ['Switch off Webmail?', /^Webmail, with Mail, Calendar, and Contacts, disappears from the start page/],
    empty: ['No apps yet', /It then appears on the start page\.$/],
    failed: ['Couldn’t load apps', 'Try again'],
  },
  de: {
    lead: m.nav_apps_desc({}, german),
    list: m.apps_list_label({}, german),
    hint: m.apps_order_hint({}, german),
    hub: ['Roedy Hub', `/hub · ${usersInGerman(4)}`, m.apps_hub_builtin({}, german), m.apps_hub_always({}, german)],
    rows: [
      [
        'Webmail',
        `/webmail · ${usersInGerman(2)}`,
        m.apps_status_online({}, german),
        m.apps_contacted({ ago: agoInGerman(2, 'minute') }, german),
      ],
      [
        'wiki',
        '/wiki',
        m.apps_status_pending({}, german),
        m.apps_code_valid({ left: m.apps_minutes({ n: 10 }, german) }, german),
      ],
      [
        germanName(NOTES),
        `/notes · ${m.apps_users_one({}, german)}`,
        m.apps_status_offline({}, german),
        m.apps_offline_since({ ago: agoInGerman(3, 'hour') }, german),
      ],
      [
        germanName(FILES),
        `/files · ${usersInGerman(0)}`,
        m.apps_status_disabled({}, german),
        m.apps_hidden({}, german),
      ],
    ],
    link: [
      'Webmail',
      `/webmail · ${usersInGerman(2)}`,
      m.apps_entries({ list: ENTRY_NAMES.join(', ') }, german),
      m.apps_status_online({}, german),
      m.apps_update_label({ version: '1.5.0' }, german),
    ].join(', '),
    on: m.apps_switch_label({ name: 'Webmail' }, german),
    add: m.apps_add({}, german),
    submit: m.apps_add_submit({}, german),
    hints: [m.apps_slug_hint({}, german), m.apps_internal_hint({}, german)],
    errors: [m.apps_err_slug_required({}, german), m.apps_err_url_required({}, german)],
    code: [
      m.apps_code_title({ name: 'chat' }, german),
      m.apps_code_text({}, german),
      m.apps_code_copy({}, german),
      new RegExp(
        `^${m.apps_code_until({ time: m.apps_code_time_24h({ time: String.raw`\d{1,2}:15` }, german) }, german)}$`,
      ),
      m.sec_done({}, german),
    ],
    off: [
      m.apps_disable_title({ name: 'Webmail' }, german),
      m.apps_disable_text(
        { name: m.apps_with_entries({ name: 'Webmail', list: new Intl.ListFormat('de').format(ENTRY_NAMES) }, german) },
        german,
      ),
    ],
    empty: [m.apps_empty_title({}, german), m.apps_empty_text({}, german)],
    failed: [m.apps_load_failed({}, german), m.prof_retry({}, german)],
  },
} as const;

describe.each(['en', 'de'] as const)('Administration › Apps in every state (%s)', (lang) => {
  const t = TEXTS[lang];
  beforeEach(() => prefs.set({ lang }));

  it('lists the hub, then the apps in their order, each with its address, status and entries', async () => {
    const view = renderPage();
    expect(view.getByRole('heading', { level: 1, name: 'Apps' })).toBeInTheDocument();
    expect(view.getByText(t.lead)).toBeInTheDocument();
    const list = await view.findByRole('list', { name: t.list });
    expect(view.getByText(t.hint)).toBeInTheDocument();
    const facts = (r: HTMLElement) => ['.name', '.sub', '.pill', '.detail > :last-child'].map((sel) => text(r, sel));
    await vi.waitFor(() => expect(within(list).getAllByRole('listitem').map(facts)).toEqual(t.rows));
    const hub = view.getByRole('region', { name: 'Roedy Hub' });
    expect(facts(hub)).toEqual(t.hub);
    expect(view.getByRole('link', { name: t.link })).toHaveAttribute('href', '/hub/admin/apps/webmail');
    expect(view.getByRole('switch', { name: t.on })).toBeChecked();
  });

  it('asks for the addresses, names what is wrong with them and then shows the pairing code', async () => {
    const view = renderPage({ 'POST admin/apps': [{ status: 201, body: { app: CREATED, pairing: PAIRING } }] });
    await fireEvent.click(await view.findByRole('button', { name: t.add }));
    const box = view.getByRole('dialog', { name: t.add });
    const [slug, internal] = within(box).getAllByRole('textbox') as [HTMLElement, HTMLElement];
    expect(slug).toHaveAccessibleDescription(t.hints[0]);
    expect(slug).toHaveAccessibleDescription(/ \/mail\.$/);
    expect(internal).toHaveAccessibleDescription(t.hints[1]);
    await fireEvent.click(within(box).getByRole('button', { name: t.submit }));
    expect(slug).toHaveAccessibleDescription(t.errors[0]);
    expect(internal).toHaveAccessibleDescription(t.errors[1]);
    await fireEvent.input(slug, { target: { value: 'chat' } });
    await fireEvent.input(internal, { target: { value: 'http://chat.internal:4000' } });
    await fireEvent.click(within(box).getByRole('button', { name: t.submit }));
    const [title, lead, copy, until, done] = t.code;
    const code = await view.findByRole('dialog', { name: title });
    expect(code).toHaveAccessibleDescription(lead);
    expect(within(code).getByRole('code').textContent).toBe(PAIRING.code);
    expect(within(code).getByRole('button', { name: copy })).toBeInTheDocument();
    expect(within(code).getByText(until)).toBeInTheDocument();
    expect(within(code).getByRole('button', { name: done })).toBeInTheDocument();
  });

  it('asks before it switches an app off', async () => {
    const view = renderPage();
    await fireEvent.click(await view.findByRole('switch', { name: t.on }));
    expect(ui.confirm).toMatchObject({ title: t.off[0], danger: true });
    expect(ui.confirm?.text).toMatch(t.off[1]);
  });

  it('shows the empty list below the hub, and the failed load alone', async () => {
    const empty = renderPage({ 'GET admin/apps': [{ body: { apps: [] } }] });
    const none = (await empty.findByText(t.empty[0])).closest('[role="status"]') as HTMLElement;
    expect(within(none).getByText(t.empty[1])).toBeInTheDocument();
    expect(within(none).getByRole('button', { name: t.add })).toBeInTheDocument();
    expect(empty.getByRole('region', { name: 'Roedy Hub' })).toBeInTheDocument();
    empty.unmount();
    const view = renderPage({ 'GET admin/apps': [failed] });
    expect(await view.findByRole('alert')).toHaveTextContent(t.failed[0]);
    expect(view.getByRole('button', { name: t.failed[1] })).toBeInTheDocument();
    expect(view.queryByRole('list')).toBeNull();
    expect(view.queryByRole('region', { name: 'Roedy Hub' })).toBeNull();
  });
});

describe('Administration › Apps', () => {
  it('shows the hub built in: no switch and no place to move to; its entries, a newer version and its page', async () => {
    const view = renderPage();
    await view.findByText('Built in');
    const hub = rowOf(view, 'Roedy Hub');
    expect(within(hub).queryByRole('switch')).toBeNull();
    expect(within(hub).queryByRole('button')).toBeNull();
    expect([...hub.querySelectorAll('.ent')].map((e) => e.textContent)).toEqual(['Start', 'Account', 'Admin']);
    expect(await within(hub).findByText('Update 0.2.0')).toBeInTheDocument();
    // The whole row leads to its page, as the apps' rows do to theirs.
    const link = within(hub).getByRole('link');
    expect(link).toHaveAccessibleName(
      'Roedy Hub, /hub · 4 users, Entries: Start, Account, Admin, Built in, Update to 0.2.0 available',
    );
    expect(link).toHaveAttribute('href', '/hub/admin/apps/hub');
    expect(hub.querySelector('.chev')).not.toBeNull();
  });

  it('leaves out only what it could not load beside the list', async () => {
    const view = renderPage({ 'GET users': [failed], 'GET admin/updates': [failed] });
    await view.findByText('Built in');
    await vi.waitFor(() => expect(view.calls).toHaveLength(3));
    expect(text(rowOf(view, 'Roedy Hub'), '.sub')).toBe('/hub');
    expect(rowOf(view, 'Roedy Hub').querySelector('.upd')).toBeNull();
    // The apps keep the number they came with.
    expect(text(rowOf(view, 'Webmail'), '.sub')).toBe('/webmail · 3 users');
    expect(ui.toast).toBeNull();
  });

  it('marks the icon of an app that waits, is offline or switched off, and events that wait', async () => {
    const view = renderPage();
    await view.findByText('Webmail', { selector: '.name' });
    const tile = (name: string) => rowOf(view, name).querySelector('.tile') as HTMLElement;
    expect(tile('Webmail')).not.toHaveClass('grey');
    expect(tile('wiki')).toHaveClass('waiting');
    expect(tile('wiki').querySelector('img')).toBeNull();
    expect(tile('Notes')).toHaveClass('grey');
    expect(tile('Files')).toHaveClass('grey');
    const events = /^Events can’t be delivered \(first failure .*, 4 waiting\)\.$/;
    const warn = within(rowOf(view, 'Notes')).getByText(events).closest('.warn') as HTMLElement;
    expect(warn).toBeInTheDocument();
    // Nothing is delivered to an app that is switched off: no warning there.
    expect(view.getAllByText(events)).toHaveLength(1);
    await fireEvent.pointerEnter(warn, { pointerType: 'mouse' });
    await vi.waitFor(() => expect(ui.tip?.text).toMatch(events));
  });

  it('names what an app has not reported yet, a code that expired and one that was never online', async () => {
    const view = renderPage({
      'GET admin/apps': many([
        pairedApp({ health: null, online_at: null, contacted_at: null }),
        pendingApp('2026-10-26T11:00:00Z'),
        offlineApp({ online_at: null }),
      ]),
    });
    await view.findByText('Mail', { selector: '.name' });
    const status = (name: string) => ['.pill', '.detail > :last-child'].map((sel) => text(rowOf(view, name), sel));
    expect(status('Mail')[0]).toBe('Not checked yet');
    expect(status('wiki')).toEqual(['Waiting for pairing', 'Pairing code expired']);
    expect(status('Notes')).toEqual(['Offline', 'Never online yet']);
  });

  it('switches an app off after the question, which waits for the answer, and on again at once', async () => {
    let answer: (reply: { body: unknown }) => void = () => {};
    const view = renderPage({
      'GET admin/apps': many([pairedApp()]),
      'PATCH admin/apps/mail': [() => new Promise((resolve) => (answer = resolve)), { body: { app: pairedApp() } }],
    });
    const toggle = await view.findByRole('switch', { name: 'Mail switched on' });
    await fireEvent.click(toggle);
    ui.confirmOk();
    expect(ui.confirmBusy).toBe(true);
    await vi.waitFor(() => expect(toggle).toHaveAttribute('aria-busy', 'true'));
    expect(toggle).toBeChecked();
    answer({ body: { app: disabledApp() } });
    await vi.waitFor(() => expect(toggle).not.toBeChecked());
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(text(rowOf(view, 'Mail'), '.pill')).toBe('Switched off');
    expect(ui.toast?.text).toBe('Mail switched off');
    await fireEvent.click(toggle);
    expect(ui.confirm).toBeNull();
    await vi.waitFor(() => expect(toggle).toBeChecked());
    expect(ui.toast?.text).toBe('Mail switched on');
  });

  it('moves an app with the buttons: announced, lit up, the focus stays or goes to the other one at the end', async () => {
    const view = renderPage({ 'PATCH admin/apps': Array.from({ length: 2 }, () => ({ body: { apps: APPS } })) });
    const up = await view.findByRole('button', { name: 'Move Notes up' });
    expect(view.getByRole('button', { name: 'Move Webmail up' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('button', { name: 'Move Files down' })).toHaveAttribute('aria-disabled', 'true');
    up.focus();
    await fireEvent.click(up);
    expect(slugs(view)).toEqual(['Webmail', 'Notes', 'wiki', 'Files']);
    const live = view.getByText('Notes moved to position 2 of 4');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(rowOf(view, 'Notes')).toHaveClass('lit');
    expect(view.getByRole('button', { name: 'Move Notes up' })).toHaveFocus();
    await fireEvent.click(view.getByRole('button', { name: 'Move Notes up' }));
    expect(slugs(view)).toEqual(['Notes', 'Webmail', 'wiki', 'Files']);
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Move Notes down' })).toHaveFocus());
    await vi.waitFor(() => expect(view.calls.filter((c) => c.method === 'PATCH')).toHaveLength(2));
    // At the end a press moves nothing.
    await fireEvent.click(view.getByRole('button', { name: 'Move Notes up' }));
    expect(view.calls.filter((c) => c.method === 'PATCH')).toHaveLength(2);
  });

  it('adds an app: the first wrong field takes the focus, Enter sends, the dialog turns into the code', async () => {
    let answer: (reply: { status: number; body: unknown }) => void = () => {};
    const view = renderPage({
      'POST admin/apps': [
        { status: 422, body: { error: 'invalid', fields: { slug: { code: 'taken' } } } },
        () => new Promise((resolve) => (answer = resolve)),
      ],
    });
    const { box, slug, internal } = await openAdd(view);
    expect(box).toHaveAccessibleDescription(/^The hub shows the app under its address/);
    expect(internal).toHaveAttribute('placeholder', 'http://roedy-webmail:8080');
    await fireEvent.input(slug, { target: { value: 'Mail' } });
    expect(slug).toHaveValue('mail');
    await fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    expect(slug).not.toHaveAttribute('aria-invalid');
    expect(internal).toHaveAttribute('aria-invalid', 'true');
    await vi.waitFor(() => expect(internal).toHaveFocus());
    expect(within(box).getByRole('alert')).toHaveTextContent('Enter the app’s internal address.');
    await fireEvent.input(internal, { target: { value: 'http://chat.internal:4000' } });
    expect(within(box).queryByRole('alert')).toBeNull();
    expect(internal).toHaveAccessibleDescription(/^Where the hub reaches the app/);
    // Composing with an input method, Enter belongs to it.
    await fireEvent.keyDown(internal, { key: 'Enter', isComposing: true });
    expect(view.calls.some((c) => c.method === 'POST')).toBe(false);
    await fireEvent.keyDown(internal, { key: 'Enter' });
    expect(await within(box).findByRole('alert')).toHaveTextContent('Another app already uses this address.');
    await vi.waitFor(() => expect(slug).toHaveFocus());
    await fireEvent.input(slug, { target: { value: 'chat' } });
    await fireEvent.keyDown(slug, { key: 'Enter' });
    expect(within(box).getByRole('button', { name: 'Adding …' })).toHaveAttribute('aria-disabled', 'true');
    answer({ status: 201, body: { app: CREATED, pairing: PAIRING } });
    // The same dialog: no second one opens over it.
    await vi.waitFor(() => expect(box).toHaveAccessibleName('Pairing code for chat'));
    expect(view.getByRole('dialog')).toBe(box);
    const copy = within(box).getByRole('button', { name: 'Copy' });
    await vi.waitFor(() => expect(copy).toHaveFocus());
    expect(within(box).queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(ui.toast?.text).toBe('App /chat added');
    await fireEvent.click(within(box).getByRole('button', { name: 'Done' }));
    expect(view.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(main()).toHaveFocus());
  });

  it('shows the code this once: gone with Escape and the backdrop, never announced', async () => {
    const created = { status: 201, body: { app: CREATED, pairing: PAIRING } };
    const view = renderPage({ 'POST admin/apps': [created, created] });
    for (const leave of [
      (box: HTMLElement) => fireEvent.keyDown(box, { key: 'Escape' }),
      () => fireEvent.click(document.querySelector('[data-scrim]') as HTMLElement),
    ]) {
      const box = await addChat(view);
      const code = within(box).getByRole('code');
      expect(code.closest('[aria-live], [role="alert"], [role="status"]')).toBeNull();
      expect(within(box).getByRole('group', { name: 'Pairing code' })).toContainElement(code);
      await leave(box);
      expect(view.queryByRole('dialog')).toBeNull();
      expect(document.body).not.toHaveTextContent(PAIRING.code);
    }
    expect(ui.pageDialog).toBeNull();
  });

  it('closes a code that came after "Cancel" with the form opened since; "Done" goes back to that form', async () => {
    let answer: (reply: { status: number; body: unknown }) => void = () => {};
    const view = renderPage({
      'POST admin/apps': Array.from({ length: 3 }, () => () => new Promise((resolve) => (answer = resolve))),
    });
    const lateCode = async () => {
      const first = await openAdd(view);
      // Nothing of a form that was closed.
      expect(first.slug).toHaveValue('');
      await fireEvent.input(first.slug, { target: { value: 'chat' } });
      await fireEvent.input(first.internal, { target: { value: 'http://chat.internal:4000' } });
      await fireEvent.click(within(first.box).getByRole('button', { name: 'Add' }));
      await fireEvent.click(within(first.box).getByRole('button', { name: 'Cancel' }));
      const since = await openAdd(view);
      await fireEvent.input(since.slug, { target: { value: 'files' } });
      answer({ status: 201, body: { app: CREATED, pairing: PAIRING } });
      await vi.waitFor(() => expect(since.box).toHaveAccessibleName('Pairing code for chat'));
      return since.box;
    };
    await fireEvent.keyDown(await lateCode(), { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();
    await fireEvent.click(within(await lateCode()).getByRole('button', { name: 'Close' }));
    expect(view.queryByRole('dialog')).toBeNull();
    const box = await lateCode();
    await fireEvent.click(within(box).getByRole('button', { name: 'Done' }));
    expect(box).toHaveAccessibleName('Add app');
    expect(document.body).not.toHaveTextContent(PAIRING.code);
    const slug = within(box).getByLabelText('Address');
    expect(slug).toHaveValue('files');
    await vi.waitFor(() => expect(slug).toHaveFocus());
  });

  it('copies the code and says so on the button', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const view = renderPage({ 'POST admin/apps': [{ status: 201, body: { app: CREATED, pairing: PAIRING } }] });
    const box = await addChat(view);
    await fireEvent.click(within(box).getByRole('button', { name: 'Copy' }));
    expect(await within(box).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(PAIRING.code);
    expect(ui.toast?.text).toBe('Pairing code copied');
  });

  it('says how long a new code is valid from the moment it is there, not from the last tick of its clock', async () => {
    const created = pendingApp('2026-10-26T12:16:03Z', { slug: 'chat' });
    const view = renderPage({
      'POST admin/apps': [{ status: 201, body: { app: created, pairing: PAIRING } }],
      'GET admin/apps': [{ body: { apps: APPS } }, ...many([...APPS, created])],
    });
    await view.findByText('Webmail', { selector: '.name' });
    expect(text(rowOf(view, 'Webmail'), '.detail > :last-child')).toBe('Last contact 2 min ago');
    // A minute later, and the server's clock is three seconds ahead.
    vi.setSystemTime(NOW + 60_000);
    await addChat(view);
    expect(text(rowOf(view, 'chat'), '.detail > :last-child')).toBe('Pairing code valid for 15 min');
    expect(text(rowOf(view, 'Webmail'), '.detail > :last-child')).toBe('Last contact 3 min ago');
  });

  it('closes "Add app" with Escape and "Cancel", and starts empty the next time', async () => {
    const view = renderPage();
    const { slug } = await openAdd(view);
    await fireEvent.input(slug, { target: { value: 'chat' } });
    await fireEvent.keyDown(slug, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();
    const again = await openAdd(view);
    expect(again.slug).toHaveValue('');
    await fireEvent.click(within(again.box).getByRole('button', { name: 'Cancel' }));
    expect(view.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(main()).toHaveFocus());
  });

  it('adds the first app from the empty list; the focus comes back to "Add app" beside the title', async () => {
    const view = renderPage({
      'GET admin/apps': [{ body: { apps: [] } }, ...many([CREATED])],
      'POST admin/apps': [{ status: 201, body: { app: CREATED, pairing: PAIRING } }],
    });
    const none = (await view.findByText('No apps yet')).closest('[role="status"]') as HTMLElement;
    const button = within(none).getByRole('button', { name: 'Add app' });
    button.focus();
    await fireEvent.click(button);
    const box = view.getByRole('dialog', { name: 'Add app' });
    await fireEvent.input(within(box).getByLabelText('Address'), { target: { value: 'chat' } });
    await fireEvent.input(within(box).getByLabelText('Internal address'), { target: { value: 'http://chat:4000' } });
    await fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    const code = await view.findByRole('dialog', { name: 'Pairing code for chat' });
    expect(view.queryByText('No apps yet')).toBeNull();
    expect(text(rowOf(view, 'chat'), '.pill')).toBe('Waiting for pairing');
    await fireEvent.click(within(code).getByRole('button', { name: 'Done' }));
    await vi.waitFor(() => expect(main()).toHaveFocus());
  });

  it('in a small window with a large font: the rows as on the phone, the page as on the desktop', async () => {
    prefs.set({ font_size: 'large' });
    setNarrow(true);
    Object.defineProperty(window, 'innerWidth', { value: 680, configurable: true });
    window.dispatchEvent(new Event('resize'));
    const small = renderPage();
    await small.findByText('Webmail', { selector: '.name' });
    expect(rowOf(small, 'Webmail').querySelector('.pill')).toBeNull();
    expect(text(rowOf(small, 'Webmail'), '.sline')).toBe('Online');
    expect(text(rowOf(small, 'Webmail'), '.swtext')).toBe('Switched on');
    expect(small.getByRole('button', { name: 'Add app' })).toBeInTheDocument();
    small.unmount();
    // A larger one has room for the columns.
    setNarrow(true);
    const narrow = renderPage();
    await narrow.findByText('Webmail', { selector: '.name' });
    expect(text(rowOf(narrow, 'Webmail'), '.pill')).toBe('Online');
    expect(rowOf(narrow, 'Webmail').querySelector('.sline, .swtext')).toBeNull();
    expect(rowOf(narrow, 'Webmail').closest('.apps')).toHaveClass('large');
    // Without a large font none of their texts takes two lines.
    prefs.set({ font_size: 'medium' });
    await tick();
    expect(text(rowOf(narrow, 'Webmail'), '.pill')).toBe('Online');
    expect(rowOf(narrow, 'Webmail').closest('.apps')).not.toHaveClass('large');
  });

  it('on the phone: the status in the texts, the switch with its label, "Add app" in the bar', async () => {
    setPhone(true);
    const view = renderPage();
    await view.findByText('Webmail', { selector: '.name' });
    expect(view.queryByRole('button', { name: 'Add app' })).toBeNull();
    expect(ui.pageAction?.()).toMatchObject({ id: 'ad-add', label: 'Add app', icon: 'ti-plus' });
    const webmail = rowOf(view, 'Webmail');
    expect(webmail.querySelector('.pill')).toBeNull();
    expect(text(webmail, '.sline')).toBe('Online');
    expect(text(webmail, '.swtext')).toBe('Switched on');
    // A small phone has no room for more than the version; the link says it in full.
    expect(text(webmail, '.upd')).toBe('1.5.0');
    expect(webmail.querySelector(':scope > .line')).not.toBeNull();
    expect(text(rowOf(view, 'wiki'), '.sline')).toBe('Waiting for pairing');
    expect(text(rowOf(view, 'Files'), '.swtext')).toBe('Switched off');
    expect(within(rowOf(view, 'Notes')).getByText(/^Events can’t be delivered/)).toBeInTheDocument();
    // The hub has nothing to switch or move: no second line.
    expect(rowOf(view, 'Roedy Hub').querySelector(':scope > .line')).toBeNull();
    view.unmount();
    setPhone(false);
    setLargePhone(true);
    const large = renderPage();
    await large.findByText('Webmail', { selector: '.name' });
    expect(text(rowOf(large, 'Webmail'), '.upd')).toBe('Update 1.5.0');
  });

  it('shows the skeleton until the first response, without the list', async () => {
    const view = renderPage({ 'GET admin/apps': [() => new Promise(() => {})] });
    expect(await view.findByText('Loading data …')).toBeInTheDocument();
    expect(view.queryByRole('list')).toBeNull();
    expect(view.queryByText('Roedy Hub')).toBeNull();
  });

  it('shows the card instead of the list when the first load fails, without "Add app", and tries again', async () => {
    let answer: (value: { body: unknown }) => void = () => {};
    const view = renderPage({
      'GET admin/apps': [failed, () => new Promise((resolve) => (answer = resolve))],
    });
    const card = await view.findByRole('alert');
    expect(card).toHaveTextContent('That didn’t work. Please try again.');
    expect(view.queryByRole('button', { name: 'Add app' })).toBeNull();
    expect(ui.pageAction?.()).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('alert')).toHaveTextContent('Couldn’t load apps');
    answer({ body: { apps: APPS } });
    expect(await view.findByText('Webmail', { selector: '.name' })).toBeInTheDocument();
    expect(ui.pageAction?.()).toMatchObject({ label: 'Add app' });
  });

  it('loads again when the connection returns', async () => {
    const view = renderPage({ 'GET admin/apps': [failed, ...many(APPS)] });
    await view.findByRole('alert');
    network.simulate(true);
    network.simulate(false);
    expect(await view.findByText('Webmail', { selector: '.name' })).toBeInTheDocument();
    const loads = () => view.calls.filter((c) => c.method === 'GET' && c.path === 'admin/apps').length;
    expect(loads()).toBe(2);
    network.simulate(true);
    network.simulate(false);
    await vi.waitFor(() => expect(loads()).toBe(3));
  });

  it('shows the list and loads once when only the users get no answer', async () => {
    // The list takes longer than a request that the browser itself stops, and than the other answers.
    const list = () => new Promise<{ body: unknown }>((ok) => setTimeout(() => ok({ body: { apps: APPS } }), 20));
    const view = renderPage({
      'GET admin/apps': Array.from({ length: 50 }, () => list),
      'GET users': Array.from({ length: 50 }, () => () => Promise.reject(new TypeError('Failed to fetch'))),
      'GET admin/updates': Array.from({ length: 50 }, () => ({ body: updatesView({ items: [HUB] }) })),
      [ASKED]: [{ body: {} }],
    });
    expect(await view.findByText('Webmail', { selector: '.name' })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const asked = (path: string) => view.calls.filter((c) => c.path === path).length;
    expect([asked('admin/apps'), asked('users')]).toEqual([1, 2]);
    expect(network.offline).toBe(false);
  });

  it('leaves nothing behind once the page is left', async () => {
    let answer: (value: { body: unknown }) => void = () => {};
    const { calls } = mockApi({ 'GET admin/apps': [() => new Promise((resolve) => (answer = resolve))] });
    const view = render(Page);
    expect(ui.pageAction).not.toBeNull();
    view.unmount();
    expect(ui.pageAction).toBeNull();
    expect(ui.pageDialog).toBeNull();
    answer({ body: { apps: APPS } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ui.toast).toBeNull();
    // A connection returning afterwards loads nothing.
    network.simulate(true);
    network.simulate(false);
    expect(calls.filter((c) => c.path === 'admin/apps')).toHaveLength(1);
  });
});
