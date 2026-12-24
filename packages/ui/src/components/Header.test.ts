// Taken over from Roedy Mail (`apps/web/src/lib/components/Header.test.ts`), trimmed to the hub's header.
import { fireEvent, render, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Header from './Header.svelte';
import { connectSettings } from '../settings.svelte.ts';
import type { HeaderValues } from '../shell.ts';

afterEach(() => connectSettings({}));

function values(patch: Partial<HeaderValues> = {}): HeaderValues {
  return {
    isMobile: false,
    appName: 'Roedy Hub',
    accountOpen: false,
    userName: 'Doe, Jane',
    initials: 'DJ',
    accountHref: '/hub/account/profile',
    adminHref: '/hub/admin/users',
    ...patch,
  };
}

describe('header', () => {
  it('shows Start’s plate, toolbar and avatar on the desktop', async () => {
    const goHome = vi.fn();
    const { getByRole, getByText, queryByRole } = render(Header, { ...values(), goHome });
    const start = getByRole('button', { name: 'Roedy Start' });
    // Start: its logo on its plate, tilted as every plate, which is decoration – the name names the button.
    const logo = start.querySelector<HTMLElement>('.plate .app-icon')!;
    expect(logo).toHaveAttribute('data-app', 'start');
    expect(logo).toHaveClass('framed');
    expect(logo).toHaveAttribute('aria-hidden', 'true');
    expect(logo.style.getPropertyValue('--plate')).toBe('var(--honey)');
    await fireEvent.click(start);
    expect(goHome).toHaveBeenCalled();
    // The product's name stays with the pages where no entry is open.
    expect(queryByRole('button', { name: 'Roedy Hub' })).toBeNull();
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

  it('puts ≡ of the sidebar before the entry: named by what it does, "[" as its shortcut', async () => {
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
    // Before Start's plate, in the header's start.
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
    const goHome = vi.fn();
    const entry = { entry: 'account' } as const;
    const view = render(Header, {
      ...values({ ...entry, sidebarExpanded: false, avatarSoft: 'rgb(1, 2, 3)', avatarSoftFg: 'rgb(4, 5, 6)' }),
      toggleSidebar: vi.fn(),
      openAccount,
      goHome,
    });
    expect(view.queryByRole('button', { name: /^Roedy / })).toBeNull();
    // After ≡; the plate is decoration, the link is named by the entry alone (the avatar names the user).
    const plate = view.getByRole('link', { name: 'Roedy Account' });
    expect(plate).toHaveAttribute('href', '/hub/account/profile');
    expect(view.getByRole('button', { name: 'Expand sidebar' }).nextElementSibling).toBe(plate);
    // Account's logo on orchid fills the plate; the avatar's colour and the initials are the avatar's alone.
    const tile = plate.querySelector<HTMLElement>('.plate')!;
    const logo = tile.querySelector<HTMLElement>('.app-icon')!;
    expect(logo).toHaveAttribute('data-app', 'account');
    expect(logo).toHaveClass('framed');
    expect(logo).toHaveAttribute('aria-hidden', 'true');
    expect(logo.style.getPropertyValue('--plate')).toBe('var(--orchid)');
    expect(tile.style.background).toBe('');
    expect(within(plate).queryByText('DJ')).toBeNull();
    // A plain click is the app's, a click with a modifier the browser's (a new tab).
    await fireEvent.click(plate);
    expect(openAccount).toHaveBeenCalledOnce();
    await fireEvent.click(plate, { ctrlKey: true });
    expect(openAccount).toHaveBeenCalledOnce();
    expect(goHome).not.toHaveBeenCalled();
    // With a picture: still the logo, the picture is the avatar's.
    await view.rerender({ ...values({ ...entry, avatarPhoto: '/api/v1/users/1/avatar?v=2' }), openAccount });
    expect(plate.querySelector('img')).toBeNull();
    expect(plate.querySelector('.app-icon')).toHaveAttribute('data-app', 'account');
    expect(plate).toHaveAccessibleName('Roedy Account');
  });

  it('shows Administration’s plate: its logo and "Roedy Admin", in German too, to its first page', async () => {
    connectSettings({ lang: () => 'de' });
    const openAdmin = vi.fn();
    const view = render(Header, { ...values({ entry: 'admin' }), openAdmin });
    expect(view.queryByRole('button', { name: /^Roedy / })).toBeNull();
    const plate = view.getByRole('link', { name: 'Roedy Admin' });
    expect(plate).toHaveAttribute('href', '/hub/admin/users');
    const logo = plate.querySelector<HTMLElement>('.plate .app-icon')!;
    expect(logo).toHaveAttribute('data-app', 'admin');
    expect(logo).toHaveAttribute('aria-hidden', 'true');
    expect(logo.style.getPropertyValue('--plate')).toBe('var(--lavender)');
    // The shield icon of the toolbar's days is gone.
    expect(plate.querySelector('.tabler-icon')).toBeNull();
    await fireEvent.click(plate);
    expect(openAdmin).toHaveBeenCalledOnce();
    // On the phone the frame shows its own bar for these two: the header keeps the brand.
    view.unmount();
    const phone = render(Header, { ...values({ isMobile: true, entry: 'account' }) });
    expect(phone.queryByRole('link', { name: /^Roedy / })).toBeNull();
    expect(phone.getByRole('button', { name: 'Roedy Hub' })).toBeInTheDocument();
  });

  it('names Start in German too, on the desktop and on the phone', () => {
    connectSettings({ lang: () => 'de' });
    for (const isMobile of [false, true]) {
      const view = render(Header, values({ isMobile, entry: 'home' }));
      const start = view.getByRole('button', { name: 'Roedy Start' });
      expect(start.querySelector('.app-icon')).toHaveAttribute('data-app', 'start');
      view.unmount();
    }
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
      ...values({ accountOpen: menu === 'account', apps: [], appsOpen: menu === 'apps' }),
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

  it('keeps the brand where the administration is not the user’s', () => {
    const { getByRole, queryByRole } = render(Header, values({ entry: 'admin', adminHref: null }));
    const logo = getByRole('button', { name: 'Roedy Hub' }).querySelector<HTMLElement>('.plate .app-icon')!;
    expect(logo).toHaveAttribute('data-app', 'hub');
    expect(logo.style.getPropertyValue('--plate')).toBe('var(--apricot)');
    expect(queryByRole('link', { name: 'Roedy Admin' })).toBeNull();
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

  it('shows only Start’s plate and the avatar on mobile, which opens the account sheet', async () => {
    const openAccountSheet = vi.fn();
    const goHome = vi.fn();
    const { getByRole, queryByRole } = render(Header, {
      ...values({ isMobile: true, settingsHref: '/mail/settings' }),
      openAccountSheet,
      goHome,
      toggleSidebar: vi.fn(),
    });
    // No gear.
    expect(queryByRole('link')).toBeNull();
    // The phone has no sidebar: no ≡.
    expect(queryByRole('button', { name: /sidebar/ })).toBeNull();
    const start = getByRole('button', { name: 'Roedy Start' });
    expect(start.querySelector('.plate .app-icon')).toHaveAttribute('data-app', 'start');
    await fireEvent.click(start);
    expect(goHome).toHaveBeenCalled();
    const avatar = getByRole('button', { name: 'Doe, Jane' });
    expect(avatar).toHaveAttribute('aria-haspopup', 'dialog');
    await fireEvent.click(avatar);
    expect(openAccountSheet).toHaveBeenCalled();
  });

  it('opens the apps menu: the hub’s entries, a line, then the apps; arrow keys move', async () => {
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
    const actions = { toggleApps, goHome, openAccount };
    const { getByRole, getAllByRole, getByText, rerender } = render(Header, { ...values({ apps }), ...actions });
    const button = getByRole('button', { name: 'Apps' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(button);
    expect(toggleApps).toHaveBeenCalledTimes(1);
    await rerender({ ...values({ apps, appsOpen: true }), ...actions });
    const menu = getByRole('menu', { name: 'Apps' });
    const items = getAllByRole('menuitem');
    // The hub's entries by their short names, without "Roedy".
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
    // Without `homeHref` the hub's own home page.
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
    // The hub's entries with their logos, each filling a tile like the apps' – no initials, no shield icon.
    for (const [index, name] of ['start', 'account', 'admin'].entries()) {
      const logo = items[index]!.querySelector('.tile .app-icon');
      expect(logo).toHaveAttribute('data-app', name);
      expect(logo).toHaveClass('framed');
    }
    expect(items[1]!.querySelector('.tile')).not.toHaveTextContent('DJ');
    expect(items[1]!.querySelector('.tile')).not.toHaveClass('me');
    expect(items[2]!.querySelector('.tabler-icon')).toBeNull();
    for (const item of items) expect(item.querySelector('.tile')).toHaveAttribute('aria-hidden', 'true');
    // The line between the hub's entries and the apps.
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

  it('marks the open entry, leaves Administration out for users and the line without apps', async () => {
    const goHome = vi.fn();
    const toggleApps = vi.fn();
    const { getAllByRole, queryByRole, queryByText } = render(Header, {
      ...values({ apps: [], appsOpen: true, entry: 'account', adminHref: null }),
      goHome,
      toggleApps,
    });
    const items = getAllByRole('menuitem');
    expect(items.map((i) => i.querySelector('.name')?.textContent)).toEqual(['Start', 'Account']);
    expect(items[1]).toHaveAccessibleName('Account');
    expect(items[1]).toHaveAttribute('aria-current', 'page');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(queryByRole('separator')).toBeNull();
    expect(queryByText('Offline')).toBeNull();
    await fireEvent.click(items[0]!);
    expect(goHome).toHaveBeenCalled();
    expect(toggleApps).toHaveBeenCalled();
  });

  it('names the hub’s entries Start, Account and Admin in German too', () => {
    connectSettings({ lang: () => 'de' });
    const { getAllByRole } = render(Header, { ...values({ apps: [], appsOpen: true }), toggleApps: vi.fn() });
    expect(getAllByRole('menuitem').map((i) => i.querySelector('.name')?.textContent)).toEqual([
      'Start',
      'Account',
      'Admin',
    ]);
  });

  it('marks no entry where none is open: the brand stands there, and Start leads home', async () => {
    const goHome = vi.fn();
    const toggleApps = vi.fn();
    const { getByRole, getAllByRole, queryByRole } = render(Header, {
      ...values({ apps: [], appsOpen: true, entry: null, adminHref: null }),
      goHome,
      toggleApps,
    });
    const brand = getByRole('button', { name: 'Roedy Hub' });
    expect(brand.querySelector('.plate .app-icon')).toHaveAttribute('data-app', 'hub');
    expect(queryByRole('link', { name: /^Roedy / })).toBeNull();
    const items = getAllByRole('menuitem');
    expect(items.map((i) => i.querySelector('.name')?.textContent)).toEqual(['Start', 'Account']);
    for (const item of items) expect(item).not.toHaveAttribute('aria-current');
    await fireEvent.click(items[0]!);
    expect(goHome).toHaveBeenCalledTimes(1);
    expect(toggleApps).toHaveBeenCalledTimes(1);
  });

  it('leaves Start to the browser without goHome', async () => {
    const apps = [
      { key: 'mail', slug: 'mail', name: 'Mail', url: '/mail/', icon: '/api/v1/apps/mail/icon.svg', offline: false },
    ];
    const { getAllByRole } = render(Header, {
      ...values({ apps, appsOpen: true, entry: 'admin' }),
      homeHref: '/hub/start',
      toggleApps: vi.fn(),
    });
    const start = getAllByRole('menuitem')[0]!;
    expect(start).toHaveAttribute('href', '/hub/start');
    // Not prevented: the link opens the home page itself.
    expect(await fireEvent.click(start)).toBe(true);
  });

  it('puts the search between brand and toolbar', () => {
    const search = createRawSnippet(() => ({ render: () => '<input aria-label="Search" />' }));
    const { getByRole } = render(Header, { ...values(), search });
    expect(getByRole('textbox', { name: 'Search' }).closest('.middle')).not.toBeNull();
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
