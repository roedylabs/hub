// Taken over from Roedy Mail (`apps/web/src/lib/components/Header.test.ts`), trimmed to the hub's header.
import { fireEvent, render, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Header from './Header.svelte';
import { BOARD, TASKS } from '../logos.test.data.ts';
import { connectSettings } from '../settings.svelte.ts';
import type { AppsMenuEntry, HeaderValues } from '../shell.ts';

afterEach(() => connectSettings({}));

function values(patch: Partial<HeaderValues> = {}): HeaderValues {
  return {
    isMobile: false,
    brand: { logo: BOARD, name: 'Roedy Start' },
    accountOpen: false,
    userName: 'Doe, Jane',
    initials: 'DJ',
    ...patch,
  };
}

/** The entries of an app in the apps menu, such as the hub's; `current` is the one that is open. */
const entries = (current?: string, open: Record<string, () => void> = {}): AppsMenuEntry[] =>
  [
    { key: 'home', name: 'Start', logo: BOARD, href: '/hub/start' },
    { key: 'account', name: 'Account', logo: TASKS, href: '/hub/account/profile' },
    { key: 'admin', name: 'Admin', logo: BOARD, href: '/hub/admin/users' },
  ].map((entry) => ({ ...entry, current: entry.key === current, open: open[entry.key] }));

describe('header', () => {
  it('shows the brand’s plate, toolbar and avatar on the desktop', async () => {
    const goHome = vi.fn();
    const brand = { logo: BOARD, name: 'Roedy Start', open: goHome };
    const { getByRole, getByText, queryByRole } = render(Header, values({ brand }));
    // Without an address the brand is a button.
    const start = getByRole('button', { name: 'Roedy Start' });
    // Its logo on its plate, tilted as every plate, which is decoration – the name names the button.
    const logo = start.querySelector<HTMLElement>('.plate .app-icon')!;
    expect(logo).toHaveAttribute('data-app', 'board');
    expect(logo).toHaveClass('framed');
    expect(logo).toHaveAttribute('aria-hidden', 'true');
    expect(logo.style.getPropertyValue('--plate')).toBe(BOARD.plate.base);
    await fireEvent.click(start);
    expect(goHome).toHaveBeenCalled();
    // The home page has no settings of its own, and administrators reach the administration through the menus.
    expect(queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(queryByRole('link', { name: 'Administration' })).toBeNull();
    // Initials as decoration, the name only for screen readers (WCAG 2.5.3).
    const avatar = getByRole('button', { name: 'Doe, Jane' });
    expect(avatar).not.toHaveAttribute('aria-label');
    expect(getByText('DJ')).toHaveAttribute('aria-hidden', 'true');
    // The online dot is decoration.
    expect(avatar.querySelector('.online')).toHaveAttribute('aria-hidden', 'true');
    // Without apps no apps menu, without a search snippet no search, without a sidebar no ≡.
    expect(document.querySelector('[aria-haspopup="menu"]')).toBeNull();
    expect(document.querySelector('.middle')).toBeNull();
    expect(document.querySelector('[data-sb-toggle]')).toBeNull();
  });

  it('puts ≡ of the sidebar before the brand: named by what it does, "[" as its shortcut', async () => {
    const toggleSidebar = vi.fn();
    const view = render(Header, {
      ...values({ sidebarExpanded: true, sidebarId: 'settings-sidebar' }),
      toggleSidebar,
    });
    const toggle = view.getByRole('button', { name: 'Collapse sidebar' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', 'settings-sidebar');
    expect(toggle).toHaveAttribute('aria-keyshortcuts', '[');
    expect(toggle).toHaveAttribute('data-sb-toggle');
    // Before the brand, in the header's start.
    const start = toggle.parentElement!;
    expect(start).toHaveClass('start');
    expect(start.firstElementChild).toBe(toggle);
    expect(toggle.nextElementSibling).toBe(view.getByRole('button', { name: 'Roedy Start' }));
    await fireEvent.click(toggle);
    expect(toggleSidebar).toHaveBeenCalledOnce();
    // Folded (or the rail closed): "Expand sidebar".
    await view.rerender({ ...values({ sidebarExpanded: false, sidebarId: 'settings-sidebar' }), toggleSidebar });
    expect(toggle).toHaveAccessibleName('Expand sidebar');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('names ≡ in German', async () => {
    connectSettings({ lang: () => 'de' });
    const view = render(Header, { ...values({ sidebarExpanded: false }), toggleSidebar: vi.fn() });
    expect(view.getByRole('button', { name: 'Seitenleiste ausklappen' })).toBeInTheDocument();
    await view.rerender({ ...values({ sidebarExpanded: true }), toggleSidebar: vi.fn() });
    expect(view.getByRole('button', { name: 'Seitenleiste einklappen' })).toBeInTheDocument();
  });

  it('shows Account’s plate: its logo and "Roedy Account", to its address', async () => {
    const openAccount = vi.fn();
    const brand = { logo: TASKS, name: 'Roedy Account', href: '/hub/account/profile', open: openAccount };
    const view = render(Header, {
      ...values({ brand, sidebarExpanded: false, avatarSoft: 'rgb(1, 2, 3)', avatarSoftFg: 'rgb(4, 5, 6)' }),
      toggleSidebar: vi.fn(),
    });
    expect(view.queryByRole('button', { name: /^Roedy / })).toBeNull();
    // After ≡; the plate is decoration, the link is named by the entry alone (the avatar names the user).
    const plate = view.getByRole('link', { name: 'Roedy Account' });
    expect(plate).toHaveAttribute('href', '/hub/account/profile');
    expect(view.getByRole('button', { name: 'Expand sidebar' }).nextElementSibling).toBe(plate);
    // The logo in its own colour fills the plate; the avatar's colour and the initials are the avatar's alone.
    const tile = plate.querySelector<HTMLElement>('.plate')!;
    const logo = tile.querySelector<HTMLElement>('.app-icon')!;
    expect(logo).toHaveAttribute('data-app', 'tasks');
    expect(logo).toHaveClass('framed');
    expect(logo).toHaveAttribute('aria-hidden', 'true');
    expect(logo.style.getPropertyValue('--plate')).toBe(TASKS.plate.base);
    expect(tile.style.background).toBe('');
    expect(within(plate).queryByText('DJ')).toBeNull();
    // A plain click is the app's, a click with a modifier the browser's (a new tab).
    await fireEvent.click(plate);
    expect(openAccount).toHaveBeenCalledOnce();
    await fireEvent.click(plate, { ctrlKey: true });
    expect(openAccount).toHaveBeenCalledOnce();
    // With a picture: still the logo, the picture is the avatar's.
    await view.rerender(values({ brand, avatarPhoto: '/api/v1/users/1/avatar?v=2' }));
    expect(plate.querySelector('img')).toBeNull();
    expect(plate.querySelector('.app-icon')).toHaveAttribute('data-app', 'tasks');
    expect(plate).toHaveAccessibleName('Roedy Account');
  });

  it('shows Administration’s plate, a link to its address on the phone too, the browser’s without `open`', async () => {
    const brand = { logo: TASKS, name: 'Roedy Admin', href: '/hub/admin/users' };
    for (const isMobile of [false, true]) {
      const view = render(Header, values({ isMobile, brand }));
      expect(view.queryByRole('button', { name: /^Roedy / })).toBeNull();
      const plate = view.getByRole('link', { name: 'Roedy Admin' });
      expect(plate).toHaveAttribute('href', '/hub/admin/users');
      expect(plate.querySelector('.plate .app-icon')).toHaveAttribute('data-app', 'tasks');
      // Not prevented: the link opens the page itself.
      expect(await fireEvent.click(plate)).toBe(true);
      view.unmount();
    }
  });

  it('follows the page: another logo and name, a link with an address and a button without one', async () => {
    const view = render(Header, values());
    expect(view.getByRole('button', { name: 'Roedy Start' })).toBeInTheDocument();
    await view.rerender(values({ brand: { logo: TASKS, name: 'Roedy Account', href: '/hub/account/profile' } }));
    expect(view.queryByRole('button', { name: /^Roedy / })).toBeNull();
    const logo = view.getByRole('link', { name: 'Roedy Account' }).querySelector<HTMLElement>('.app-icon')!;
    expect(logo).toHaveAttribute('data-app', 'tasks');
    // None of the entries is open: the app's own brand.
    await view.rerender(values({ brand: { logo: BOARD, name: 'Roedy Hub' } }));
    expect(view.queryByRole('link', { name: /^Roedy / })).toBeNull();
    const hub = view.getByRole('button', { name: 'Roedy Hub' }).querySelector<HTMLElement>('.app-icon')!;
    expect(hub).toHaveAttribute('data-app', 'board');
    expect(hub.style.getPropertyValue('--plate')).toBe(BOARD.plate.base);
  });

  it('connects the avatar with its popup (disclosure pattern)', async () => {
    const accountPop = createRawSnippet((id: () => string) => ({
      render: () => `<div id="${id()}"><button>Manage account</button></div>`,
    }));
    const toggleAccount = vi.fn();
    const { getByRole, queryByRole, rerender } = render(Header, { ...values(), accountPop, toggleAccount });
    const avatar = getByRole('button', { name: 'Doe, Jane' });
    expect(avatar).toHaveAttribute('aria-expanded', 'false');
    expect(avatar).not.toHaveAttribute('aria-controls');
    expect(queryByRole('button', { name: 'Manage account' })).toBeNull();
    await fireEvent.click(avatar);
    expect(toggleAccount).toHaveBeenCalled();
    await rerender({ ...values({ accountOpen: true }), accountPop, toggleAccount });
    expect(avatar).toHaveAttribute('aria-expanded', 'true');
    expect(avatar).toHaveClass('ring');
    const manage = getByRole('button', { name: 'Manage account' });
    expect(document.getElementById(avatar.getAttribute('aria-controls') ?? '')).toContainElement(manage);
  });

  it('puts focus back on its toggle with Escape in the popup', async () => {
    const accountPop = createRawSnippet(() => ({ render: () => '<div><button>Manage account</button></div>' }));
    const onWindow = vi.fn();
    window.addEventListener('keydown', onWindow);
    try {
      const { getByRole } = render(Header, { ...values({ accountOpen: true }), accountPop });
      const manage = getByRole('button', { name: 'Manage account' });
      manage.focus();
      await fireEvent.keyDown(manage, { key: 'Tab' });
      expect(manage).toHaveFocus();
      await fireEvent.keyDown(manage, { key: 'Escape' });
      expect(getByRole('button', { name: 'Doe, Jane' })).toHaveFocus();
      // Closing stays with the layout: the key goes on.
      expect(onWindow).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener('keydown', onWindow);
    }
  });

  it.each(['account', 'apps'] as const)('closes the open %s menu once the focus goes on from it', async (menu) => {
    const accountPop = createRawSnippet(() => ({ render: () => '<div><button>Manage account</button></div>' }));
    const toggles = { account: vi.fn(), apps: vi.fn() };
    const { getByRole, rerender } = render(Header, {
      ...values({ accountOpen: menu === 'account', entries: entries(), apps: [], appsOpen: menu === 'apps' }),
      accountPop,
      toggleAccount: toggles.account,
      toggleApps: toggles.apps,
    });
    const own = getByRole('button', { name: menu === 'account' ? 'Doe, Jane' : 'Apps' });
    const other = getByRole('button', { name: menu === 'account' ? 'Apps' : 'Doe, Jane' });
    const inside =
      menu === 'account' ? getByRole('button', { name: 'Manage account' }) : getByRole('menuitem', { name: 'Admin' });
    const over = document.body.appendChild(document.createElement('div'));
    over.setAttribute('aria-modal', 'true');
    const retry = over.appendChild(document.createElement('button'));
    try {
      // Around in the menu and its toggle; nowhere (another window); into a dialog laid over the page and back.
      for (const el of [own, inside, own, inside]) el.focus();
      inside.blur();
      inside.focus();
      retry.focus();
      inside.focus();
      expect(toggles[menu]).not.toHaveBeenCalled();
      other.focus();
      expect(toggles[menu]).toHaveBeenCalledOnce();
      // From its toggle too (Shift+Tab).
      own.focus();
      other.focus();
      expect(toggles[menu]).toHaveBeenCalledTimes(2);
      // Closed there is nothing to close.
      await rerender({ accountOpen: false, appsOpen: false });
      own.focus();
      other.focus();
      expect(toggles[menu]).toHaveBeenCalledTimes(2);
      expect(toggles[menu === 'account' ? 'apps' : 'account']).not.toHaveBeenCalled();
    } finally {
      over.remove();
    }
  });

  it('offers the gear only for an app with settings of its own', async () => {
    const openSettingsBtn = vi.fn();
    const { getByRole, rerender } = render(Header, {
      ...values({ settingsHref: '/mail/settings' }),
      openSettingsBtn,
    });
    const settings = getByRole('link', { name: 'Settings' });
    expect(settings).toHaveAttribute('href', '/mail/settings');
    expect(settings).toHaveAttribute('aria-keyshortcuts', ',');
    expect(settings).not.toHaveAttribute('aria-current');
    await fireEvent.click(settings);
    expect(openSettingsBtn).toHaveBeenCalled();
    await rerender({ ...values({ settingsHref: '/mail/settings', settingsOn: true }), openSettingsBtn });
    expect(getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows only the brand and the avatar on mobile, which opens the account sheet', async () => {
    const openAccountSheet = vi.fn();
    const goHome = vi.fn();
    const brand = { logo: BOARD, name: 'Roedy Start', open: goHome };
    const { getByRole, queryByRole } = render(Header, {
      ...values({ isMobile: true, brand, settingsHref: '/mail/settings' }),
      openAccountSheet,
      toggleSidebar: vi.fn(),
    });
    // No gear.
    expect(queryByRole('link')).toBeNull();
    // The phone has no sidebar: no ≡.
    expect(queryByRole('button', { name: /sidebar/ })).toBeNull();
    const start = getByRole('button', { name: 'Roedy Start' });
    expect(start.querySelector('.plate .app-icon')).toHaveAttribute('data-app', 'board');
    await fireEvent.click(start);
    expect(goHome).toHaveBeenCalled();
    const avatar = getByRole('button', { name: 'Doe, Jane' });
    expect(avatar).toHaveAttribute('aria-haspopup', 'dialog');
    await fireEvent.click(avatar);
    expect(openAccountSheet).toHaveBeenCalled();
  });

  it('opens the apps menu: the app’s entries, a line, then the apps; arrow keys move', async () => {
    const toggleApps = vi.fn();
    const goHome = vi.fn();
    const openAccount = vi.fn();
    const apps = [
      { key: 'mail', slug: 'mail', name: 'Mail', url: '/mail/', icon: '/api/v1/apps/mail/icon.svg', offline: false },
      {
        key: 'webmail/calendar',
        slug: 'webmail',
        name: 'Calendar',
        url: '/webmail/calendar',
        icon: '/api/v1/apps/webmail/entries/calendar/icon.svg',
        offline: true,
      },
    ];
    const lists = { entries: entries('home', { home: goHome, account: openAccount }), apps };
    const { getByRole, getAllByRole, getByText, rerender } = render(Header, { ...values(lists), toggleApps });
    const button = getByRole('button', { name: 'Apps' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(button);
    expect(toggleApps).toHaveBeenCalledTimes(1);
    await rerender({ ...values({ ...lists, appsOpen: true }), toggleApps });
    const menu = getByRole('menu', { name: 'Apps' });
    const items = getAllByRole('menuitem');
    // The entries by their short names, without "Roedy".
    expect(items.map((i) => i.querySelector('.name')?.textContent)).toEqual([
      'Start',
      'Account',
      'Admin',
      'Mail',
      'Calendar',
    ]);
    for (const [index, name] of ['Start', 'Account', 'Admin'].entries())
      expect(items[index]).toHaveAccessibleName(name);
    // The home page is open: its entry is marked.
    expect(items[0]).toHaveAttribute('aria-current', 'page');
    expect(items[1]).not.toHaveAttribute('aria-current');
    expect(items[0]).toHaveAttribute('href', '/hub/start');
    expect(items[1]).toHaveAttribute('href', '/hub/account/profile');
    expect(items[2]).toHaveAttribute('href', '/hub/admin/users');
    expect(items[3]).toHaveAttribute('href', '/mail/');
    expect(items[4]).toHaveAttribute('href', '/webmail/calendar');
    // An app that is offline: its tile is pale, and its description says why; the word itself does not show.
    expect(items[4]).toHaveAccessibleName('Calendar');
    expect(items[4]).toHaveAccessibleDescription('Offline');
    expect(getByText('Offline')).not.toBeVisible();
    expect(items[3]).not.toHaveAttribute('aria-describedby');
    // The entries with their logos, each filling a tile like the apps'.
    for (const [index, key] of ['board', 'tasks', 'board'].entries()) {
      const logo = items[index]!.querySelector('.tile .app-icon');
      expect(logo).toHaveAttribute('data-app', key);
      expect(logo).toHaveClass('framed');
    }
    for (const item of items) expect(item.querySelector('.tile')).toHaveAttribute('aria-hidden', 'true');
    // The line between the entries and the apps.
    expect(getByRole('separator')).toBeInTheDocument();
    expect(menu).toContainElement(getByRole('separator'));
    expect(document.getElementById(button.getAttribute('aria-controls') ?? '')).toContainElement(items[0]!);
    expect(items[0]).toHaveFocus();
    await fireEvent.keyDown(items[0]!, { key: 'ArrowRight' });
    expect(items[1]).toHaveFocus();
    // A row down, across the line: under Account the second app.
    await fireEvent.keyDown(items[1]!, { key: 'ArrowDown' });
    expect(items[4]).toHaveFocus();
    await fireEvent.keyDown(items[4]!, { key: 'ArrowUp' });
    expect(items[1]).toHaveFocus();
    await fireEvent.keyDown(items[1]!, { key: 'End' });
    expect(items[4]).toHaveFocus();
    await fireEvent.keyDown(items[4]!, { key: 'Home' });
    expect(items[0]).toHaveFocus();
    // Tab closes the menu and leaves the focus to the browser.
    await fireEvent.keyDown(items[0]!, { key: 'Tab' });
    expect(toggleApps).toHaveBeenCalledTimes(2);
    expect(items[0]).toHaveFocus();
    // The open entry only closes the menu: the focus goes back to the button, it would be lost with the item.
    await fireEvent.click(items[0]!);
    expect(goHome).not.toHaveBeenCalled();
    expect(toggleApps).toHaveBeenCalledTimes(3);
    expect(button).toHaveFocus();
    // Another entry closes it and opens its page; the focus is the navigation's.
    items[1]!.focus();
    await fireEvent.click(items[1]!);
    expect(openAccount).toHaveBeenCalled();
    expect(toggleApps).toHaveBeenCalledTimes(4);
    expect(button).not.toHaveFocus();
    // Escape: focus back on the button (the layout closes).
    items[3]!.focus();
    await fireEvent.keyDown(items[3]!, { key: 'Escape' });
    expect(button).toHaveFocus();
  });

  it('marks the open entry and leaves out the line without apps', async () => {
    const goHome = vi.fn();
    const toggleApps = vi.fn();
    const { getAllByRole, queryByRole, queryByText } = render(Header, {
      ...values({ entries: entries('account', { home: goHome }), apps: [], appsOpen: true }),
      toggleApps,
    });
    const items = getAllByRole('menuitem');
    expect(items.map((i) => i.querySelector('.name')?.textContent)).toEqual(['Start', 'Account', 'Admin']);
    expect(items[1]).toHaveAccessibleName('Account');
    expect(items[1]).toHaveAttribute('aria-current', 'page');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(queryByRole('separator')).toBeNull();
    expect(queryByText('Offline')).toBeNull();
    await fireEvent.click(items[0]!);
    expect(goHome).toHaveBeenCalled();
    expect(toggleApps).toHaveBeenCalled();
  });

  it('marks no entry where none is open: each one navigates, Start leads home', async () => {
    const goHome = vi.fn();
    const toggleApps = vi.fn();
    const { getAllByRole } = render(Header, {
      ...values({ entries: entries(undefined, { home: goHome }), apps: [], appsOpen: true }),
      toggleApps,
    });
    const items = getAllByRole('menuitem');
    for (const item of items) expect(item).not.toHaveAttribute('aria-current');
    await fireEvent.click(items[0]!);
    expect(goHome).toHaveBeenCalledTimes(1);
    expect(toggleApps).toHaveBeenCalledTimes(1);
  });

  it('leaves an entry to the browser without `open`', async () => {
    const { getAllByRole } = render(Header, values({ entries: entries('admin'), apps: [], appsOpen: true }));
    const start = getAllByRole('menuitem')[0]!;
    expect(start).toHaveAttribute('href', '/hub/start');
    // Not prevented: the link opens the home page itself.
    expect(await fireEvent.click(start)).toBe(true);
  });

  it('lists the apps alone for an app without entries', () => {
    const apps = [
      { key: 'mail', slug: 'mail', name: 'Mail', url: '/mail/', icon: '/api/v1/apps/mail/icon.svg', offline: false },
    ];
    const { getByRole, queryByRole } = render(Header, values({ apps, appsOpen: true }));
    expect(getByRole('menuitem', { name: 'Mail' })).toHaveFocus();
    expect(queryByRole('separator')).toBeNull();
  });

  it('puts the search between brand and toolbar', () => {
    const search = createRawSnippet(() => ({ render: () => '<input aria-label="Search" />' }));
    const { getByRole } = render(Header, { ...values(), search });
    expect(getByRole('textbox', { name: 'Search' }).closest('.middle')).not.toBeNull();
  });
});

describe('the header in a low window', () => {
  /** The window's height, with the header (76 px) above a page that ends 16 px above its edge. */
  let height: number;
  /** The height of the field that is typed into, unless it says so itself (`data-height`). */
  let field: number;
  const scrolled: [Element, unknown][] = [];

  const resize = (to: number) => {
    height = to;
    window.dispatchEvent(new Event('resize'));
  };

  beforeEach(() => {
    height = 390;
    field = 50;
    scrolled.length = 0;
    Element.prototype.scrollIntoView = function (this: Element, how) {
      scrolled.push([this, how]);
    };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const header = document.querySelector('header')?.hasAttribute('data-away') ? 0 : 76;
      const page = Math.max(0, height - 16 - header);
      const typed = Number(this.getAttribute('data-height') ?? field);
      return new DOMRect(0, 0, 100, this.matches('header') ? header : this.matches('main') ? page : typed);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    document.body.replaceChildren();
  });

  /** The header above a page with `markup` in it, the focus on the first that takes it. */
  function open(markup = '<input />', patch: Partial<HeaderValues> = {}) {
    // An app's search may have a strip around it that scrolls by itself, as for what it searches in.
    const field = '<input aria-label="Search" style="scroll-margin-bottom: 8px" />';
    const search = createRawSnippet(() => ({ render: () => `<div style="overflow-y: auto">${field}</div>` }));
    const view = render(Header, { ...values(patch), search });
    const page = document.body.appendChild(document.createElement('main'));
    page.style.overflowY = 'auto';
    page.innerHTML = `${markup}<button>Save</button>`;
    const typed = page.querySelector<HTMLElement>('input, textarea, [contenteditable], button')!;
    typed.focus();
    const header = view.container.querySelector('header')!;
    return { ...view, header, page, typed, save: page.querySelector('button')!, away: () => 'away' in header.dataset };
  }

  it('makes way for the field that is typed into, which comes into view, until there is room for both', () => {
    const { typed, away } = open();
    expect(away()).toBe(false);
    // The keyboard opens: 18 px below the header. Without it 94.
    resize(110);
    expect(away()).toBe(true);
    expect(scrolled).toEqual([[typed, { block: 'nearest' }]]);
    resize(141);
    expect(away()).toBe(true);
    resize(142);
    expect(away()).toBe(false);
    resize(141);
    expect(away()).toBe(true);
    expect(scrolled).toHaveLength(2);
  });

  it('counts the strip that is kept free around the field', () => {
    const { typed, away } = open();
    typed.style.scrollMarginBottom = '8px';
    resize(149);
    expect(away()).toBe(true);
    resize(150);
    expect(away()).toBe(false);
  });

  it('stays away when a button of the page is pressed, which takes the focus from the field', () => {
    const { save, away } = open();
    resize(110);
    save.focus();
    expect(away()).toBe(true);
    // The keyboard has closed.
    resize(390);
    expect(away()).toBe(false);
    // Nothing is typed anymore: it is as it was in a window of any height.
    resize(110);
    expect(away()).toBe(false);
  });

  it('does not come and go from field to field: it is back once there is room for the tallest of them', () => {
    const { page, away } = open('<textarea data-height="100"></textarea><input data-height="50" />');
    resize(190);
    expect(away()).toBe(true);
    // There would be room for this one below it, but the field would move from under the finger that presses it.
    page.querySelector('input')!.focus();
    expect(away()).toBe(true);
    // Nor does it come as the keyboard changes its height with the field.
    resize(191);
    expect(away()).toBe(true);
    resize(192);
    expect(away()).toBe(false);
    // From then on only what is typed into counts.
    resize(190);
    expect(away()).toBe(false);
    resize(141);
    expect(away()).toBe(true);
  });

  it('is back once something in it gets the focus, and stays for its own search', () => {
    const { getByRole, typed, away } = open();
    resize(110);
    getByRole('button', { name: 'Doe, Jane' }).focus();
    expect(away()).toBe(false);
    getByRole('textbox', { name: 'Search' }).focus();
    resize(100);
    expect(away()).toBe(false);
    // From there into the field, in a window as low as before.
    typed.focus();
    expect(away()).toBe(true);
  });

  it('is back before what gets the focus in it looks where it stands, as its tooltip does', () => {
    const { getByRole, away } = open();
    resize(110);
    const avatar = getByRole('button', { name: 'Doe, Jane' });
    const seen: boolean[] = [];
    avatar.addEventListener('focus', () => seen.push(away()));
    avatar.focus();
    expect(seen).toEqual([false]);
  });

  it.each([
    ['a button', ''],
    ['a check box', '<input type="checkbox" />'],
    ['a field in a dialog in front of the page', '<div aria-modal="true" style="overflow-y: auto"><input /></div>'],
    ['a field in a popover', '<div popover="manual" style="display: block"><input /></div>'],
  ])('stays for %s', (_, markup) => {
    const { typed, away } = open(markup);
    expect(typed).toHaveFocus();
    resize(110);
    expect(away()).toBe(false);
    expect(scrolled).toEqual([]);
  });

  it.each(['<textarea></textarea>', '<div contenteditable="true" tabindex="0"></div>'])(
    'gives a high field room for some lines, not for all of it: %s',
    (markup) => {
      field = 600;
      const { typed, away } = open(markup);
      resize(300);
      expect(away()).toBe(false);
      resize(212);
      expect(away()).toBe(false);
      resize(211);
      expect(away()).toBe(true);
      // Higher than the page: in the middle, its first lines or its last could go out of sight.
      expect(scrolled).toEqual([[typed, { block: 'nearest' }]]);
    },
  );

  it('measures the page, not a list in it that scrolls by itself', () => {
    const { away } = open('<div style="overflow-y: auto"><input /></div>');
    resize(110);
    expect(away()).toBe(true);
  });

  it('is not the phone’s, whose header stays', () => {
    const { header, away } = open('<input />', { isMobile: true });
    expect(header).toHaveClass('mobile');
    resize(110);
    expect(away()).toBe(false);
  });
});

describe('look of the header', () => {
  const source = readFileSync(join(import.meta.dirname, 'Header.svelte'), 'utf8');
  const css = source.slice(source.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');

  it('tints and grows only under a pointer, so that nothing sticks after a tap; pressed, for a finger too', () => {
    const touch = css.replace(/@media \(hover: hover\) \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
    // What is left only takes the links' underline off.
    expect(touch.match(/[^{}]*:hover[^{}]*\{[^}]*\}/g)?.map((rule) => rule.replace(/\s+/g, ' ').trim())).toEqual([
      'a.brand, a.brand:hover { color: inherit; text-decoration: none; }',
    ]);
    for (const control of ['.sb-toggle', '.brand.desk', '.tool'])
      expect(css).toContain(`${control}:active {\n    background: var(--hov);\n  }`);
  });

  it('keeps the phone’s bell as it is while its sheet is open', () => {
    const rule = /\.m-tools :global\(roedy-notification-bell::part\(button\)\) \{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toContain('background: var(--surface);');
    expect(rule).toContain('color: var(--mfg);');
  });
});
