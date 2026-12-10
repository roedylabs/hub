// Taken over from Roedy Mail (`apps/web/src/lib/components/Header.test.ts`), trimmed to the hub's header.
import { fireEvent, render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import Header from './Header.svelte';
import type { HeaderValues } from '../shell.ts';

function values(patch: Partial<HeaderValues> = {}): HeaderValues {
  return {
    isMobile: false,
    appName: 'Example Org',
    logo: { isMark: true },
    accountOpen: false,
    userName: 'Doe, Jane',
    initials: 'DJ',
    accountHref: '/settings',
    adminHref: '/admin/users',
    ...patch,
  };
}

describe('header', () => {
  it('shows brand, toolbar and avatar on the desktop', async () => {
    const goHome = vi.fn();
    const { getByRole, getByText, queryByRole } = render(Header, { ...values(), goHome });
    await fireEvent.click(getByRole('button', { name: 'Example Org' }));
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
    // Without apps no apps menu, without a search snippet no search.
    expect(document.querySelector('[aria-haspopup="menu"]')).toBeNull();
    expect(document.querySelector('.middle')).toBeNull();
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

  it('shows Account’s plate with its name in place of the brand, a link to its overview', async () => {
    const openAccount = vi.fn();
    const { getByRole, queryByRole, rerender } = render(Header, { ...values({ entry: 'account' }), openAccount });
    expect(queryByRole('button', { name: 'Example Org' })).toBeNull();
    const account = getByRole('link', { name: 'Account' });
    expect(account).toHaveAttribute('href', '/settings');
    // The initials on the plate are decoration; the name says where it leads.
    const plate = account.querySelector('.plate');
    expect(plate).toHaveTextContent('DJ');
    expect(plate?.querySelector('[aria-hidden="true"]')).toHaveTextContent('DJ');
    // A modifier click is the browser's, a plain one the app's.
    await fireEvent.click(account, { ctrlKey: true });
    expect(openAccount).not.toHaveBeenCalled();
    await fireEvent.click(account);
    expect(openAccount).toHaveBeenCalled();
    // With a picture, the picture.
    await rerender({ ...values({ entry: 'account', avatarPhoto: '/api/v1/users/1/avatar?v=2' }), openAccount });
    expect(getByRole('link', { name: 'Account' }).querySelector('img')).toHaveAttribute(
      'src',
      '/api/v1/users/1/avatar?v=2',
    );
  });

  it('shows Administration’s plate, the shield, as a link to its first page', async () => {
    const openAdmin = vi.fn();
    const { getByRole, queryByRole } = render(Header, { ...values({ entry: 'admin' }), openAdmin });
    expect(queryByRole('button', { name: 'Example Org' })).toBeNull();
    const admin = getByRole('link', { name: 'Administration' });
    expect(admin).toHaveAttribute('href', '/admin/users');
    expect(admin.querySelector('.plate.admin svg')).not.toBeNull();
    await fireEvent.click(admin);
    expect(openAdmin).toHaveBeenCalled();
  });

  it('keeps the brand where the administration is not the user’s', () => {
    const { getByRole, queryByRole } = render(Header, values({ entry: 'admin', adminHref: null }));
    expect(getByRole('button', { name: 'Example Org' })).toBeInTheDocument();
    expect(queryByRole('link', { name: 'Administration' })).toBeNull();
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
    const { getByRole, queryByRole } = render(Header, {
      ...values({ isMobile: true, entry: 'account' }),
      openAccountSheet,
      goHome,
    });
    expect(queryByRole('link', { name: 'Account' })).toBeNull();
    expect(queryByRole('link', { name: 'Administration' })).toBeNull();
    await fireEvent.click(getByRole('button', { name: 'Example Org' }));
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
        url: '/webmail/calendar/',
        icon: '/api/v1/apps/webmail/entries/calendar/icon.svg',
        offline: true,
      },
    ];
    const actions = { toggleApps, goHome, openAccount };
    const { getByRole, getAllByRole, rerender } = render(Header, { ...values({ apps }), ...actions });
    const button = getByRole('button', { name: 'Apps' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(button);
    expect(toggleApps).toHaveBeenCalledTimes(1);
    await rerender({ ...values({ apps, appsOpen: true }), ...actions });
    const menu = getByRole('menu', { name: 'Apps' });
    const items = getAllByRole('menuitem');
    // Their names: Account's initials are decoration.
    expect(items.map((i) => i.querySelector('.name')?.textContent)).toEqual([
      'Example Org',
      'Account',
      'Administration',
      'Mail',
      'Calendar',
    ]);
    // The home page is open: its entry is marked.
    expect(items[0]).toHaveAttribute('aria-current', 'page');
    expect(items[1]).not.toHaveAttribute('aria-current');
    expect(items[1]).toHaveAttribute('href', '/settings');
    expect(items[2]).toHaveAttribute('href', '/admin/users');
    expect(items[3]).toHaveAttribute('href', '/mail/');
    expect(items[4]).toHaveAttribute('href', '/webmail/calendar/');
    expect(items[4]).toHaveAccessibleDescription('Offline');
    // Account: the initials on its round plate; the line between the hub's entries and the apps.
    expect(items[1]!.querySelector('.tile.me')).toHaveTextContent('DJ');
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
    // The open entry only closes the menu.
    await fireEvent.click(items[0]!);
    expect(goHome).not.toHaveBeenCalled();
    expect(toggleApps).toHaveBeenCalledTimes(2);
    // Another entry closes it and opens its page.
    await fireEvent.click(items[1]!);
    expect(openAccount).toHaveBeenCalled();
    expect(toggleApps).toHaveBeenCalledTimes(3);
    // Escape: focus back on the button (the layout closes).
    items[3]!.focus();
    await fireEvent.keyDown(items[3]!, { key: 'Escape' });
    expect(button).toHaveFocus();
  });

  it('marks the open entry, leaves Administration out for users and the line without apps', async () => {
    const goHome = vi.fn();
    const toggleApps = vi.fn();
    const { getAllByRole, queryByRole } = render(Header, {
      ...values({ apps: [], appsOpen: true, entry: 'account', adminHref: null }),
      goHome,
      toggleApps,
    });
    const items = getAllByRole('menuitem');
    expect(items.map((i) => i.querySelector('.name')?.textContent)).toEqual(['Example Org', 'Account']);
    expect(items[1]).toHaveAccessibleName('Account');
    expect(items[1]).toHaveAttribute('aria-current', 'page');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(queryByRole('separator')).toBeNull();
    await fireEvent.click(items[0]!);
    expect(goHome).toHaveBeenCalled();
    expect(toggleApps).toHaveBeenCalled();
  });

  it('leaves the hub’s item to the browser without goHome', async () => {
    const apps = [
      { key: 'mail', slug: 'mail', name: 'Mail', url: '/mail/', icon: '/api/v1/apps/mail/icon.svg', offline: false },
    ];
    const { getAllByRole } = render(Header, {
      ...values({ apps, appsOpen: true, entry: 'admin' }),
      homeHref: '/',
      toggleApps: vi.fn(),
    });
    const hub = getAllByRole('menuitem')[0]!;
    expect(hub).toHaveAttribute('href', '/');
    // Not prevented: the link opens the home page itself.
    expect(await fireEvent.click(hub)).toBe(true);
  });

  it('puts the search between brand and toolbar', () => {
    const search = createRawSnippet(() => ({ render: () => '<input aria-label="Search" />' }));
    const { getByRole } = render(Header, { ...values(), search });
    expect(getByRole('textbox', { name: 'Search' }).closest('.middle')).not.toBeNull();
  });
});
