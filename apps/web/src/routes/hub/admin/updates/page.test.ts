// Administration › Updates, state by state; what counts as an update, the requests and their races are in
// `#lib/admin-updates.test.ts`. `DialogHost` renders the dialog of the licenses as the layout does; what is in it is
// tested in `@roedy/ui`.
import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import { updatesBadge, type UpdatesView } from '#lib/admin-updates.svelte.ts';
import { licenses } from '#lib/licenses.ts';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { page } from '#lib/test/page.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import { app, HUB, HUB_BEHIND, LICENSES, MAIL_BEHIND, updatesView } from '#lib/test/updates.ts';
import DialogHost from './DialogHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({ page }));

const NOW = Date.parse('2026-11-28T10:00:00Z');
const NOTES_BEHIND = app('notes', { latest: '2.0.0', available: true });
const DOWN = { status: 500, body: { error: 'internal' } };
const german = { locale: 'de' } as const;

/** jsdom has no `scrollIntoView`: the titles the page jumped to. */
const jumps: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  jumps.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    jumps.push(this.textContent.trim());
  };
});

afterEach(() => {
  for (const answer of pending.splice(0)) answer();
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  resetSignedIn();
  updatesBadge.count = 0;
  licenses.reset();
});

function open(view: UpdatesView = updatesView(), routes: ApiRoutes = {}, path = '/hub/admin/updates') {
  return renderSignedIn(DialogHost, { path, api: { 'GET admin/updates': [{ body: view }], ...routes } });
}

/** Given at the end of the test, if not before: the requests for the updates wait for one another. */
const pending: (() => void)[] = [];

/** An answer given later. */
function later() {
  let answer: (reply: { status?: number; body?: unknown }) => void = () => {};
  const reply = () => new Promise<{ status?: number; body?: unknown }>((resolve) => (answer = resolve));
  pending.push(() => answer(DOWN));
  return { reply, answer: (r: { status?: number; body?: unknown }) => answer(r) };
}

const status = () => screen.findByRole('region', { name: 'Status' });
const how = () => screen.queryByRole('region', { name: 'How to update' });
const text = (el: Element | null | undefined) => el?.textContent.replace(/\s+/g, ' ').trim() ?? '';
/** The rows of a card: label, description or value. */
const rowsOf = (card: HTMLElement | null) =>
  [...(card?.querySelectorAll('.row') ?? [])].map((row) =>
    [row.querySelector('.lbl'), row.querySelector('.desc'), row.querySelector('.val, .val2')].map(text).filter(Boolean),
  );
const TIMES = [
  ['Last checked', '2 hours ago'],
  ['Next check', 'Nov 29, 2026, 09:00'],
  ['Interval', 'Every day'],
];
const button = () => screen.queryByRole('button', { name: 'Check now' });

describe('Administration › Updates', () => {
  it('updates of the hub and of apps: names them, and how to update the hub and then the apps', async () => {
    const view = open(updatesView({ items: [HUB_BEHIND, MAIL_BEHIND, NOTES_BEHIND, app('files')] }));
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Updates');
    expect(view.getByText('Versions of the hub and its apps.')).toBeInTheDocument();
    const card = await status();
    expect(within(card).getByText('What the last check found.')).toBeInTheDocument();
    expect(rowsOf(card)).toEqual([
      ['3 updates are available', 'Pull the new images and restart the containers.'],
      ...TIMES,
      ['Apps with an update', 'Roedy Hub 0.2.0, Mail 1.1.0, and Notes 2.0.0'],
    ]);
    expect(within(card).getByRole('link', { name: 'Open Apps' })).toHaveAttribute('href', '/hub/admin/apps');
    expect(button()).not.toHaveAttribute('aria-disabled');

    expect(how()).toHaveTextContent(/On the server, in the folder with the hub’s compose file:/);
    expect(rowsOf(how())).toEqual([
      ['Back up first', '“Back up now” under Maintenance, and download the backup.'],
      ['Read the release notes', 'Raise ROEDY_IMAGE_TAG in .env if needed.'],
      ['Pull the new images', 'docker compose pull'],
      ['Recreate the containers', 'docker compose up -d'],
      [
        'Then the apps',
        'Mail and Notes: for each app back up its data, read its release notes and raise the image’s version if needed, ' +
          'then the same two commands in the folder with its compose file.',
      ],
    ]);
    expect([...how()!.querySelectorAll('.tile')].map(text)).toEqual(['1', '2', '3', '4', '5']);
    expect(view.getByRole('link', { name: 'To Maintenance' })).toHaveAttribute('href', '/hub/admin/maintenance');
    expect(how()).toHaveTextContent(/The hub applies pending migrations by itself when it starts/);
    expect(updatesBadge.count).toBe(3);
  });

  it('an update of the hub alone: its four steps', async () => {
    open(updatesView({ items: [HUB_BEHIND, app('mail')] }));
    expect(rowsOf(await status())[0]).toEqual([
      'An update is available',
      'Pull the new images and restart the containers.',
    ]);
    expect(rowsOf(how()).map(([label]) => label)).toEqual([
      'Back up first',
      'Read the release notes',
      'Pull the new images',
      'Recreate the containers',
    ]);
  });

  it('an update of an app alone: the steps in its folder, nothing of the hub’s', async () => {
    const view = open(updatesView({ items: [HUB, MAIL_BEHIND] }));
    expect(rowsOf(await status()).at(-1)).toEqual(['Apps with an update', 'Mail 1.1.0']);
    expect(how()).toHaveTextContent(/On the server, in the folder with the app’s compose file:/);
    expect(rowsOf(how())).toEqual([
      ['Back up first', 'The app’s data, as its documentation describes.'],
      ['Read the release notes', 'Raise the image’s version if needed.'],
      ['Pull the new images', 'docker compose pull'],
      ['Recreate the containers', 'docker compose up -d'],
    ]);
    expect(view.queryByRole('link', { name: 'To Maintenance' })).toBeNull();
    expect(how()).not.toHaveTextContent(/migrations/);
  });

  it('up to date: leads to the versions on the pages of the apps, nothing to do', async () => {
    open();
    const card = await status();
    expect(rowsOf(card)).toEqual([
      ['Everything up to date', 'The hub and its apps run the newest versions.'],
      ...TIMES,
      ['Installed versions', 'On each app’s page, under “Version”.'],
    ]);
    expect(within(card).getByRole('link', { name: 'Open Apps' })).toHaveAttribute('href', '/hub/admin/apps');
    expect(how()).toBeNull();
  });

  it('switched off: says how to turn it back on, without times, updates and "Check now"', async () => {
    updatesBadge.count = 2;
    // Found before the check was switched off.
    open(updatesView({ enabled: false, next_at: null, items: [HUB_BEHIND, MAIL_BEHIND] }));
    const card = await status();
    expect(rowsOf(card)).toEqual([
      [
        'Update check switched off',
        'ROEDY_UPDATE_CHECK=off is set: the hub sends no requests. The installed versions still show on each app’s page.',
      ],
      ['Installed versions', 'On each app’s page, under “Version”.'],
    ]);
    const note = within(card).getByRole('note');
    expect(note).toHaveTextContent('Turning it back on');
    expect(note).toHaveTextContent('Remove ROEDY_UPDATE_CHECK=off from .env, then run docker compose up -d.');
    expect(how()).toBeNull();
    expect(button()).toBeNull();
    expect(ui.pageAction?.()).toBeNull();
    expect(updatesBadge.count).toBe(0);
  });

  it('not checked yet: the first check is close, and can be asked for', async () => {
    const pending = { checked_at: null, latest: null };
    open(
      updatesView({
        checked_at: null,
        next_at: '2026-11-28T10:00:00Z',
        interval_hours: 12,
        items: [{ ...HUB, ...pending }, app('mail', pending)],
      }),
    );
    expect(rowsOf(await status())).toEqual([
      ['Not checked yet', 'The first check runs a few minutes after the start.'],
      ['Last checked', 'Never'],
      ['Next check', 'In a few minutes'],
      ['Interval', 'Every 12 hours'],
      ['Installed versions', 'On each app’s page, under “Version”.'],
    ]);
    expect(button()).toBeInTheDocument();
    expect(how()).toBeNull();
  });

  it('a source without an answer: a red row names the app and leads to its page, several to the list', async () => {
    const silent = app('mail', { reason: 'unreachable' });
    const view = open(updatesView({ items: [HUB, silent] }), {
      'POST admin/updates/check': [
        { body: updatesView({ items: [HUB, silent, app('notes', { reason: 'not_found' })] }) },
        { body: updatesView({ items: [{ ...HUB, reason: 'rate_limited' }, app('mail')] }) },
        { body: updatesView({ items: [HUB_BEHIND, silent] }) },
      ],
    });
    const card = await status();
    expect(rowsOf(card)).toEqual([
      ['Last check incomplete', 'Not every source answered. The next check tries again.'],
      ...TIMES,
      ['Installed versions', 'On each app’s page, under “Version”.'],
      ['Check failed', 'Mail'],
    ]);
    expect(view.getByRole('link', { name: 'Check failed: Mail' })).toHaveAttribute('href', '/hub/admin/apps/mail');

    await fireEvent.click(button()!);
    const both = await view.findByRole('link', { name: 'Check failed: Mail and Notes' });
    expect(both).toHaveAttribute('href', '/hub/admin/apps');
    expect(ui.toast).toMatchObject({ text: 'Last check incomplete', error: true });
    await fireEvent.click(button()!);
    const hub = await view.findByRole('link', { name: 'Check failed: Roedy Hub' });
    expect(hub).toHaveAttribute('href', '/hub/admin/apps/hub');

    // Beside an update the status names that; the row stays.
    await fireEvent.click(button()!);
    await view.findByText('An update is available');
    expect(rowsOf(card).slice(-2)).toEqual([
      ['Apps with an update', 'Roedy Hub 0.2.0'],
      ['Check failed', 'Mail'],
    ]);
  });

  it('checking: says so until the answer, then what it found', async () => {
    const check = later();
    const view = open(updatesView(), { 'POST admin/updates/check': [check.reply] });
    const card = await status();
    await fireEvent.click(button()!);
    expect(rowsOf(card)).toEqual([
      ['Checking …', 'Looking for new versions'],
      ...TIMES,
      ['Installed versions', 'On each app’s page, under “Version”.'],
    ]);
    const busy = view.getByRole('button', { name: 'Checking' });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    await fireEvent.click(busy);
    check.answer({ body: updatesView({ checked_at: '2026-11-28T10:00:00Z', items: [HUB, MAIL_BEHIND] }) });
    expect(await view.findByText('An update is available')).toBeInTheDocument();
    expect(rowsOf(card)[1]).toEqual(['Last checked', 'just now']);
    expect(how()).not.toBeNull();
    expect(ui.toast).toMatchObject({ text: '1 update available', icon: 'ti-cloud-download' });
    expect(view.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('"Check now" failed: says so, everything stays', async () => {
    const body = updatesView({ items: [HUB, MAIL_BEHIND] });
    const view = open(body, { 'POST admin/updates/check': [DOWN], 'GET admin/updates': [{ body }, { body }] });
    const before = rowsOf(await status());
    await fireEvent.click(button()!);
    await vi.waitFor(() =>
      expect(ui.toast).toMatchObject({ text: 'That didn’t work. Please try again.', error: true }),
    );
    expect(rowsOf(await status())).toEqual(before);
    expect(how()).not.toBeNull();
    expect(view.getByRole('button', { name: 'Check now' })).not.toHaveAttribute('aria-disabled');
  });

  it('a slow first load: the skeleton, without "Check now"', async () => {
    const view = open(undefined, { 'GET admin/updates': [later().reply] });
    expect(view.queryByText('Loading data …')).toBeNull();
    const hint = await view.findByText('Loading data …');
    // Nothing around it is busy, so that screen readers say it.
    expect(hint.closest('[aria-busy]')).toBeNull();
    expect(view.queryByRole('heading', { level: 2 })).toBeNull();
    expect(button()).toBeNull();
  });

  it('a failed first load: its card, busy until "Try again" has its answer', async () => {
    const again = later();
    const view = open(undefined, { 'GET admin/updates': [DOWN, again.reply] });
    const card = await view.findByRole('alert');
    expect(card).toHaveTextContent('The updates could not be loaded');
    expect(card).toHaveTextContent('That didn’t work. Please try again.');
    expect(button()).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByRole('alert')).toBeInTheDocument();
    again.answer({ body: updatesView() });
    expect(await status()).toBeInTheDocument();
    expect(view.queryByRole('alert')).toBeNull();
    expect(button()).toBeInTheDocument();
  });
});

describe('Administration › Updates: what its controls do', () => {
  it('copies the commands', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const view = open(updatesView({ items: [HUB_BEHIND] }));
    await status();
    await fireEvent.click(view.getByRole('button', { name: 'Copy “docker compose pull”' }));
    expect(writeText).toHaveBeenLastCalledWith('docker compose pull');
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Copied', icon: 'ti-copy' }));
    await fireEvent.click(view.getByRole('button', { name: 'Copy “docker compose up -d”' }));
    expect(writeText).toHaveBeenLastCalledWith('docker compose up -d');
  });

  it('says when a command could not be copied', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    const view = open(updatesView({ items: [HUB_BEHIND] }));
    await status();
    await fireEvent.click(view.getByRole('button', { name: 'Copy “docker compose pull”' }));
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Couldn’t copy.', error: true }));
  });

  it('jumps to "How to update" when an app’s page leads there, its title in focus', async () => {
    const items = [HUB, MAIL_BEHIND];
    open(updatesView({ items }), {}, '/hub/admin/updates#how-to-update');
    await status();
    const title = screen.getByRole('heading', { level: 2, name: 'How to update' });
    await vi.waitFor(() => expect(title).toHaveFocus());
    expect(jumps).toEqual(['How to update']);
  });

  it('stays at the top without the address of the card, and without an update', async () => {
    const plain = open(updatesView({ items: [HUB, MAIL_BEHIND] }));
    await status();
    plain.unmount();
    open(updatesView(), {}, '/hub/admin/updates#how-to-update');
    await status();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(jumps).toEqual([]);
    expect(document.body).toHaveFocus();
  });

  it('offers "Check now" as the phone’s main action, the commands under their steps', async () => {
    setPhone(true);
    const view = open(updatesView({ items: [HUB_BEHIND] }), { 'POST admin/updates/check': [later().reply] });
    await status();
    // The bar above the page draws it.
    expect(button()).toBeNull();
    expect(ui.pageAction?.()).toMatchObject({ label: 'Check now', icon: 'ti-refresh', busy: false });
    const command = view.getByText('docker compose pull');
    expect(command).toHaveClass('val2', 'code');
    expect(command.closest('.text')).not.toBeNull();
    ui.pageAction?.()?.onclick(new MouseEvent('click'));
    await vi.waitFor(() => expect(ui.pageAction?.()).toMatchObject({ busy: true, busyLabel: 'Checking' }));
  });

  it('loads again when the connection returns, and leaves nothing behind', async () => {
    const view = open(undefined, {
      'GET admin/updates': [DOWN, { body: updatesView() }, { body: updatesView({ items: [HUB, MAIL_BEHIND] }) }],
    });
    await view.findByRole('alert');
    network.simulate(true);
    network.simulate(false);
    await view.findByText('Everything up to date');
    network.simulate(true);
    network.simulate(false);
    await view.findByText('An update is available');
    view.unmount();
    expect(ui.pageAction).toBeNull();
    network.simulate(true);
    network.simulate(false);
    expect(view.calls).toHaveLength(3);
  });

  it('speaks German', async () => {
    prefs.set({ lang: 'de' });
    const view = open(updatesView({ items: [HUB_BEHIND, MAIL_BEHIND, app('notes', { reason: 'invalid' })] }));
    const card = await view.findByRole('region', { name: m.up_status_title({}, german) });
    const rows = rowsOf(card);
    expect(rows[0]).toEqual([m.up_st_avail_many({ n: 2 }, german), m.up_st_avail_sub({}, german)]);
    expect(rows[2]).toEqual([m.up_row_next({}, german), '29. Nov. 2026, 09:00']);
    expect(rows.slice(-2)).toEqual([
      [m.up_apps_with({}, german), 'Roedy Hub 0.2.0 und Mail 1.1.0'],
      [m.up_item_failed({}, german), 'Notizen'],
    ]);
    const steps = rowsOf(view.getByRole('region', { name: m.up_how_title({}, german) }));
    expect(steps.at(-1)).toEqual([m.up_how_then({}, german), m.up_how_then_one({ names: 'Mail' }, german)]);
  });
});

describe('Administration › Updates: about the hub', () => {
  const about = () => screen.findByRole('region', { name: 'About Roedy Hub' });
  const cards = () => screen.getAllByRole('region').map((card) => within(card).queryByRole('heading')?.textContent);
  const LIST = 'GET /_hub/licenses.json';
  const row = () => screen.findByRole('link', { name: 'Licenses of all packages' });
  /** The dialog opened from its row, which has the focus as after Enter or a click. */
  async function openLicenses() {
    const link = await row();
    link.focus();
    // The row leads nowhere: its address must not change the page's.
    expect(await fireEvent.click(link)).toBe(false);
    return screen.findByRole('dialog', { name: 'All licenses' });
  }

  it('at the end: its source code, and the licenses of what it ships', async () => {
    open(updatesView({ items: [HUB_BEHIND] }));
    const card = await about();
    expect(cards()).toEqual(['Status', 'How to update', 'About Roedy Hub']);
    expect(rowsOf(card)).toEqual([
      ['Source code', 'Under the AGPL-3.0 license, on GitHub.'],
      ['Licenses', 'All packages that Roedy Hub ships, with their license texts.'],
    ]);
    const source = within(card).getByRole('link', { name: /^Source code of Roedy Hub/ });
    expect(source).toHaveAttribute('href', 'https://github.com/roedylabs/hub');
    expect(source).toHaveAttribute('target', '_blank');
    expect(source).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('is there although the versions could not be loaded', async () => {
    open(undefined, { 'GET admin/updates': [DOWN], [LIST]: [{ body: LICENSES }] });
    await screen.findByRole('alert');
    expect(cards().at(-1)).toBe('About Roedy Hub');
    await within(await openLicenses()).findByText('2 packages that Roedy Hub ships');
  });

  it('opens the licenses in a dialog, loaded only then and once; closed, the row has the focus again', async () => {
    const view = open(undefined, { [LIST]: [{ body: LICENSES }] });
    await row();
    const asked = () => view.calls.filter((c) => c.path === '/_hub/licenses.json').length;
    expect(asked()).toBe(0);
    const dialog = await openLicenses();
    await within(dialog).findByText('2 packages that Roedy Hub ships');
    expect([...dialog.querySelectorAll('.name')].map(text)).toEqual(['little-helper', 'net-core']);
    await fireEvent.click(within(dialog).getByRole('button', { name: /^net-core/ }));
    expect(within(dialog).getByRole('region', { name: 'License text of net-core' })).toHaveTextContent(
      'Apache License',
    );
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await row()).toHaveFocus();
    // Opened again: from the start, without asking for the list once more.
    const again = await openLicenses();
    expect(within(again).queryByRole('region')).toBeNull();
    expect(again).toHaveTextContent('2 packages that Roedy Hub ships');
    expect(asked()).toBe(1);
  });

  it('on the phone in a sheet that keeps its height; the dialog goes with the page', async () => {
    setPhone(true);
    const view = open(undefined, { [LIST]: [{ body: LICENSES }] });
    const sheet = await openLicenses();
    expect(sheet).toHaveClass('sheet', 'tall');
    expect(ui.pageDialog?.()).toMatchObject({ title: 'All licenses', tall: true });
    view.unmount();
    expect(ui.pageDialog).toBeNull();
  });

  it('speaks German', async () => {
    prefs.set({ lang: 'de' });
    open();
    const card = await screen.findByRole('region', { name: m.up_about_title({}, german) });
    expect(rowsOf(card)).toEqual([
      [m.up_about_source({}, german), m.up_about_source_desc({}, german)],
      [m.up_about_licenses({}, german), m.up_about_licenses_desc({}, german)],
    ]);
    const names = [m.up_about_source_open({}, german), m.up_about_licenses_open({}, german)];
    for (const name of names) expect(within(card).getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
  });
});
