// Account › General on the frame's cards: Behavior and Developer as rows, every choice saved through `PUT settings`,
// "Saved" once the server saved it; and where the source code of the hub and the user's apps is.
import { fireEvent, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { network, ui } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes, type Role } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const german = { locale: 'de' } as const;

const STORED: { version: number; settings: Partial<Settings> } = { version: 3, settings: { lang: 'en', mode: null } };
const saved = (version: number, settings: Partial<Settings>) => ({
  body: { version, settings: { ...STORED.settings, ...settings } },
});
const FAILS = { status: 500, body: { error: 'internal' } };

/** An answer that waits until `answer()`. */
function waiting<T>(value: T) {
  let resolve = (): void => {};
  const route = () => new Promise<T>((done) => (resolve = () => done(value)));
  return { route, answer: () => resolve() };
}

/** The page with the account's stored settings loaded, as after sign-in. */
async function loaded(api: ApiRoutes = {}, settings: Partial<Settings> = {}, role: Role = 'user') {
  const body = { ...STORED, settings: { ...STORED.settings, ...settings } };
  const view = renderSignedIn(Page, { role, api: { 'GET settings': [{ body }], ...api } });
  await prefs.load();
  await tick();
  return view;
}

const puts = (view: { calls: { method: string; body?: unknown }[] }) =>
  view.calls.filter((c) => c.method === 'PUT').map((c) => c.body);

const toggle = (name: string) => screen.getByRole('switch', { name });
const on = (name: string) => toggle(name).getAttribute('aria-checked') === 'true';
const periods = (name = 'Undo period') => within(screen.getByRole('radiogroup', { name })).getAllByRole('radio');
const undo = (name: string) =>
  within(screen.getByRole('radiogroup', { name: 'Undo period' })).getByRole('radio', { name });
const chosen = () => periods().filter((r) => r.getAttribute('aria-checked') === 'true');

/** What the page shows, from top to bottom. */
const shown = () => ({
  confirm: on('Ask before deleting'),
  undo: chosen()
    .map((r) => r.textContent.trim())
    .join(),
  keys: on('Keyboard shortcuts'),
  developer: on('Developer mode'),
});
const DEFAULTS = { confirm: true, undo: '5 s', keys: true, developer: false };

async function saysSaved() {
  await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Saved', error: false }));
  // Without its own symbol: the toast's check.
  expect(ui.toast?.icon).toBeUndefined();
  ui.toasts.dismiss();
}
/** Everything is sent and answered, and the page has said what it had to say. */
async function quiet() {
  await prefs.settled();
  await new Promise((resolve) => setTimeout(resolve));
}

afterEach(() => {
  resetSignedIn();
  myApps.reset();
});

describe('General page', () => {
  it('shows its heading and three cards: behavior, developer and the source code', async () => {
    const view = await loaded();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('General');
    expect(view.getByText('Behavior in the hub and all apps.')).toBeInTheDocument();
    expect(view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Behavior',
      'Developer',
      'Source code',
    ]);
    const behavior = view.getByRole('region', { name: 'Behavior' });
    expect(behavior).toHaveTextContent('Confirmations and notices while you work.');
    expect(within(behavior).getAllByRole('switch')).toEqual([
      toggle('Ask before deleting'),
      toggle('Keyboard shortcuts'),
    ]);
    expect(within(behavior).getByRole('radiogroup', { name: 'Undo period' })).toBeInTheDocument();
    const developer = view.getByRole('region', { name: 'Developer' });
    expect(developer).toHaveTextContent('Tools for finding faults.');
    expect(within(developer).getAllByRole('switch')).toEqual([toggle('Developer mode')]);
    // Nothing of the earlier page: no tabs to jump, no column of its own.
    expect(view.queryByRole('button', { name: 'Developer' })).toBeNull();
    expect(view.container.querySelector('[data-sec]')).toBeNull();
  });

  it.each(['user', 'admin'] as const)('starts with the defaults, the same for every role (%s)', async (role) => {
    const view = await loaded({}, {}, role);
    expect(shown()).toEqual(DEFAULTS);
    expect(periods().map((r) => r.textContent.trim())).toEqual(['3 s', '5 s', '10 s']);
    // One tab stop: the chosen period.
    expect(periods().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    expect(view.getByText('How long you can undo an action')).toBeInTheDocument();
    expect(toggle('Ask before deleting')).toHaveAccessibleDescription('Confirm before anything is deleted in the apps');
    expect(toggle('Keyboard shortcuts')).toHaveAccessibleDescription(
      'Keys like / or Ctrl K trigger commands in the apps',
    );
    expect(toggle('Developer mode')).toHaveAccessibleDescription(
      'Shows the apps’ developer tools and technical details',
    );
    expect(puts(view)).toEqual([]);
  });

  it('shows the stored choices of the account', async () => {
    await loaded({}, { confirm_delete: false, undo_delay: 10, shortcuts: false, developer: true });
    expect(shown()).toEqual({ confirm: false, undo: '10 s', keys: false, developer: true });
  });

  it('switches the settings; `@roedy/ui` follows at once', async () => {
    renderSignedIn(Page);
    expect([ui.confirmDelete, ui.undoMs, ui.shortcuts, ui.developer]).toEqual([true, 5_000, true, false]);
    await fireEvent.click(toggle('Ask before deleting'));
    expect(ui.confirmDelete).toBe(false);
    await fireEvent.click(undo('10 s'));
    expect(ui.undoMs).toBe(10_000);
    await fireEvent.click(toggle('Keyboard shortcuts'));
    expect(ui.shortcuts).toBe(false);
    await fireEvent.click(toggle('Developer mode'));
    expect(ui.developer).toBe(true);
    expect(shown()).toEqual({ confirm: false, undo: '10 s', keys: false, developer: true });
    // And back.
    await fireEvent.click(toggle('Developer mode'));
    expect(ui.developer).toBe(false);
  });

  it('saves every choice on its own and says "Saved" each time', async () => {
    const view = await loaded({
      'PUT settings': [
        saved(4, { confirm_delete: false }),
        saved(5, { confirm_delete: false, undo_delay: 10 }),
        saved(6, { confirm_delete: false, undo_delay: 10, shortcuts: false }),
        saved(7, { confirm_delete: false, undo_delay: 10, shortcuts: false, developer: true }),
      ],
    });
    await fireEvent.click(toggle('Ask before deleting'));
    await saysSaved();
    await fireEvent.click(undo('10 s'));
    await saysSaved();
    await fireEvent.click(toggle('Keyboard shortcuts'));
    await saysSaved();
    await fireEvent.click(toggle('Developer mode'));
    await saysSaved();
    // The period as a number, as the server takes it.
    expect(puts(view)).toEqual([
      { version: 3, settings: { confirm_delete: false } },
      { version: 4, settings: { undo_delay: 10 } },
      { version: 5, settings: { shortcuts: false } },
      { version: 6, settings: { developer: true } },
    ]);
    expect(shown()).toEqual({ confirm: false, undo: '10 s', keys: false, developer: true });
  });

  it('sends nothing when the chosen undo period is clicked again', async () => {
    const view = await loaded();
    await fireEvent.click(undo('5 s'));
    await quiet();
    expect(puts(view)).toEqual([]);
    expect(ui.toast).toBeNull();
  });

  it('says "Saved" only once the server answered', async () => {
    const put = waiting(saved(4, { developer: true }));
    await loaded({ 'PUT settings': [put.route] });
    await fireEvent.click(toggle('Developer mode'));
    expect(on('Developer mode')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ui.toast).toBeNull();
    put.answer();
    await saysSaved();
  });

  it('keeps the last choice when it changes again while the first is being saved', async () => {
    const first = waiting(saved(4, { undo_delay: 3 }));
    const second = waiting(saved(5, { undo_delay: 10 }));
    const view = await loaded({ 'PUT settings': [first.route, second.route] });
    await fireEvent.click(undo('3 s'));
    await fireEvent.click(undo('10 s'));
    expect(shown().undo).toBe('10 s');
    first.answer();
    // The first answer is taken over once the second change goes out: it does not bring the earlier choice back, not
    // even until the second answer, and nothing is "Saved" yet.
    await vi.waitFor(() => expect(puts(view)).toHaveLength(2));
    await tick();
    expect(shown().undo).toBe('10 s');
    expect(ui.toast).toBeNull();
    second.answer();
    await saysSaved();
    expect(shown().undo).toBe('10 s');
    expect(puts(view)).toEqual([
      { version: 3, settings: { undo_delay: 3 } },
      { version: 4, settings: { undo_delay: 10 } },
    ]);
  });

  it('takes a newer state over on a version conflict and sends the own choice on top of it', async () => {
    const view = await loaded({
      'PUT settings': [
        {
          status: 409,
          body: { error: 'version_conflict', version: 7, settings: { ...STORED.settings, developer: true } },
        },
        saved(8, { developer: true, undo_delay: 3 }),
      ],
    });
    await fireEvent.click(undo('3 s'));
    await prefs.settled();
    expect(puts(view)).toEqual([
      { version: 3, settings: { undo_delay: 3 } },
      { version: 7, settings: { undo_delay: 3 } },
    ]);
    await saysSaved();
    // The other device's developer mode shows up too.
    expect(shown()).toEqual({ ...DEFAULTS, undo: '3 s', developer: true });
  });

  it('goes back to the saved choices when saving fails, without "Saved"', async () => {
    await loaded({ 'PUT settings': [FAILS, FAILS] }, { undo_delay: 10 });
    await fireEvent.click(toggle('Ask before deleting'));
    expect(on('Ask before deleting')).toBe(false);
    await quiet();
    // The layout shows the error for `prefs.error`.
    expect(prefs.error).not.toBeNull();
    expect(on('Ask before deleting')).toBe(true);
    await fireEvent.click(undo('3 s'));
    expect(shown().undo).toBe('3 s');
    await quiet();
    expect(shown().undo).toBe('10 s');
    expect(ui.toast).toBeNull();
  });

  it('does not say "Saved" when a choice failed and one waiting behind it was saved', async () => {
    const put = waiting(FAILS);
    const view = await loaded({ 'PUT settings': [put.route, saved(4, { developer: true })] });
    await fireEvent.click(toggle('Keyboard shortcuts'));
    await fireEvent.click(toggle('Developer mode'));
    put.answer();
    await quiet();
    expect(puts(view)).toEqual([
      { version: 3, settings: { shortcuts: false } },
      { version: 3, settings: { developer: true } },
    ]);
    expect(shown()).toEqual({ ...DEFAULTS, developer: true });
    // The saved one cleared the error; the shortcuts went back all the same.
    expect(prefs.error).toBeNull();
    expect(ui.toast).toBeNull();
  });

  it('says "Saved" when a choice failed that had changed again and the newer one was saved', async () => {
    const put = waiting(FAILS);
    const view = await loaded({ 'PUT settings': [put.route, saved(4, { undo_delay: 10 })] });
    await fireEvent.click(undo('3 s'));
    await fireEvent.click(undo('10 s'));
    put.answer();
    await saysSaved();
    expect(puts(view)).toEqual([
      { version: 3, settings: { undo_delay: 3 } },
      { version: 3, settings: { undo_delay: 10 } },
    ]);
    // Nothing went back: the server stores what the page shows.
    expect(shown().undo).toBe('10 s');
    expect(prefs.error).toBeNull();
  });

  it('keeps a choice made while the account’s settings still load, and says "Saved" once it is stored', async () => {
    const get = waiting(saved(3, { confirm_delete: false }));
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET settings': [get.route], 'PUT settings': [saved(4, { confirm_delete: false, undo_delay: 3 })] },
    });
    const loading = prefs.load();
    // Usable meanwhile, with the defaults.
    expect(shown()).toEqual(DEFAULTS);
    await fireEvent.click(undo('3 s'));
    expect(ui.toast).toBeNull();
    get.answer();
    await loading;
    await saysSaved();
    expect(shown()).toEqual({ ...DEFAULTS, confirm: false, undo: '3 s' });
    expect(puts(view)).toEqual([{ version: 3, settings: { undo_delay: 3 } }]);
  });

  it('does not say "Saved" when the account’s settings did not load: the choice stays in this browser', async () => {
    const view = renderSignedIn(Page, { role: 'user', api: { 'GET settings': [FAILS] } });
    await expect(prefs.load()).rejects.toThrow();
    expect(shown()).toEqual(DEFAULTS);
    await fireEvent.click(toggle('Developer mode'));
    expect(on('Developer mode')).toBe(true);
    await quiet();
    expect(puts(view)).toEqual([]);
    expect(ui.toast).toBeNull();
  });

  it('does not say "Saved" after a sign-out while it was being saved', async () => {
    const put = waiting(saved(4, { developer: true }));
    await loaded({ 'PUT settings': [put.route] });
    await fireEvent.click(toggle('Developer mode'));
    prefs.reset();
    put.answer();
    await quiet();
    expect(ui.toast).toBeNull();
  });

  it('has the same rows on the phone: the undo periods across theirs, the switches beside their words', async () => {
    setPhone(true);
    const view = await loaded();
    // The bar above names the page: the heading is for screen readers.
    expect(view.getByRole('heading', { level: 1 })).toHaveClass('sr-only');
    // With the keyboard shortcuts: a narrow window has a keyboard too.
    expect(shown()).toEqual(DEFAULTS);
    const group = view.getByRole('radiogroup', { name: 'Undo period' });
    expect(group).toHaveClass('wide');
    expect(group.closest('.row')).toHaveClass('stack');
    for (const name of ['Ask before deleting', 'Keyboard shortcuts', 'Developer mode']) {
      expect(toggle(name).closest('.row')).not.toHaveClass('stack');
    }
  });

  it('says it in German', async () => {
    const view = await loaded({ 'PUT settings': [saved(4, { lang: 'de', undo_delay: 3 })] }, { lang: 'de' });
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent(m.nav_general({}, german));
    expect(view.getByText(m.nav_general_desc({}, german))).toBeInTheDocument();
    expect(view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      m.general_tab_behavior({}, german),
      m.general_tab_developer({}, german),
      m.general_source({}, german),
    ]);
    expect(view.getByText(m.general_behavior_desc({}, german))).toBeInTheDocument();
    expect(view.getByText(m.general_developer_desc({}, german))).toBeInTheDocument();
    for (const [name, desc] of [
      [m.general_confirm({}, german), m.general_confirm_desc({}, german)],
      [m.general_keys({}, german), m.general_keys_desc({}, german)],
      [m.general_developer({}, german), m.general_developer_row_desc({}, german)],
    ] as const) {
      expect(toggle(name)).toHaveAccessibleDescription(desc);
    }
    expect(view.getByText(m.general_undo_desc({}, german))).toBeInTheDocument();
    const [three] = periods(m.general_undo({}, german));
    expect(three).toHaveTextContent('3 s');
    await fireEvent.click(three!);
    await vi.waitFor(() => expect(ui.toast?.text).toBe(m.general_saved({}, german)));
  });
});

describe('General page: where the source code is', () => {
  const HUB = ['Roedy Hub', 'Under the AGPL-3.0 license, on GitHub.', 'https://github.com/roedylabs/hub'];
  const MAIL = ['Mail', 'Under the AGPL-3.0 license, on GitHub.', 'https://github.com/example/mail'];
  const WEBMAIL = ['Webmail', 'Under the MIT license, on git.example.com.', 'https://git.example.com/webmail'];
  const words = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  /** The rows of the card: whose source code it is, what it says about it and where it leads. */
  const rows = (view: Awaited<ReturnType<typeof loaded>>, title = 'Source code') =>
    [...view.getByRole('region', { name: title }).querySelectorAll('.row')].map((row) => [
      words(row.querySelector('.lbl')),
      words(row.querySelector('.desc')),
      row.querySelector('a')?.getAttribute('href'),
    ]);
  const lists = (...apps: ReturnType<typeof homeApp>[]) => ({ body: { apps } });

  it.each(['user', 'admin'] as const)('names the hub, then each app as a whole, for every role (%s)', async (role) => {
    const view = await loaded(
      { 'GET apps': [lists(homeEntriesApp(), homeApp({ slug: 'wiki', name: 'Wiki', source: null }), homeApp())] },
      {},
      role,
    );
    // In the order of the user's apps, without the one that does not say.
    await vi.waitFor(() => expect(rows(view)).toEqual([HUB, WEBMAIL, MAIL]));
    const card = view.getByRole('region', { name: 'Source code' });
    expect(card).toHaveTextContent('Where the source code of Roedy Hub and your apps is.');
    // The hub's logo, then the icons of the apps, not those of their entries.
    expect([...card.querySelectorAll('.row')].map((r) => r.querySelector('img')?.getAttribute('src') ?? null)).toEqual([
      null,
      '/api/v1/apps/webmail/icon.svg?v=0123456789abcdef',
      '/api/v1/apps/mail/icon.svg?v=0123456789abcdef',
    ]);
    const links = within(card).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('target'))).toEqual(['_blank', '_blank', '_blank']);
    expect(links[1]).toHaveAccessibleName(/^Source code of Webmail/);
  });

  it('shows the hub at once and adds the apps when they come', async () => {
    const apps = waiting(lists(homeApp()));
    const view = await loaded({ 'GET apps': [apps.route] });
    expect(rows(view)).toEqual([HUB]);
    apps.answer();
    await vi.waitFor(() => expect(rows(view)).toEqual([HUB, MAIL]));
  });

  it('leads to the source code that the operator of a changed hub names', () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      config: { source: { url: 'https://git.example.com/hub', license: 'AGPL-3.0' } },
    });
    expect(rows(view)).toEqual([
      ['Roedy Hub', 'Under the AGPL-3.0 license, on git.example.com.', 'https://git.example.com/hub'],
    ]);
  });

  it('keeps what there is when the apps do not load, and loads them once the connection is back', async () => {
    const view = await loaded({ 'GET apps': [FAILS, lists(homeApp())] });
    const asked = () => view.calls.filter((c) => c.path === 'apps').length;
    await vi.waitFor(() => expect(asked()).toBe(1));
    await quiet();
    expect(rows(view)).toEqual([HUB]);
    expect(view.queryByRole('alert')).toBeNull();
    expect(ui.toast).toBeNull();
    network.simulate(true);
    network.simulate(false);
    await vi.waitFor(() => expect(rows(view)).toEqual([HUB, MAIL]));
    expect(asked()).toBe(2);
    // The page is gone: nothing asks any more.
    view.unmount();
    myApps.reset();
    network.simulate(true);
    network.simulate(false);
    await quiet();
    expect(asked()).toBe(2);
  });

  it('says it in German', async () => {
    const view = await loaded({ 'GET apps': [lists(homeEntriesApp())] }, { lang: 'de' });
    const title = m.general_source({}, german);
    await vi.waitFor(() =>
      expect(rows(view, title)).toEqual([
        ['Roedy Hub', m.apps_source_desc({ license: 'AGPL-3.0', host: 'GitHub' }, german), HUB[2]],
        ['Webmail', m.apps_source_desc({ license: 'MIT', host: 'git.example.com' }, german), WEBMAIL[2]],
      ]),
    );
    expect(view.getByRole('region', { name: title })).toHaveTextContent(m.general_source_desc({}, german));
    expect(
      view.getByRole('link', { name: new RegExp(`^${m.apps_source_open({ name: 'Webmail' }, german)}`) }),
    ).toBeVisible();
  });
});
