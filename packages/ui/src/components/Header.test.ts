// Taken over from Roedy Mail (`apps/web/src/lib/components/Header.test.ts`), trimmed to the hub's header.
import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Header from './Header.svelte';
import { connectSettings } from '../settings.svelte.ts';
import type { HeaderValues } from '../shell.ts';

afterEach(() => connectSettings({}));

function values(patch: Partial<HeaderValues> = {}): HeaderValues {
  return {
    isMobile: false,
    appName: 'Example Org',
    logo: { isMark: true },
    accountOpen: false,
    userName: 'Doe, Jane',
    initials: 'DJ',
    showAdmin: true,
    adminOn: false,
    settingsOn: false,
    adminHref: '/admin/users',
    settingsHref: '/settings/profile',
    ...patch,
  };
}

describe('header', () => {
  it('shows brand, toolbar and avatar on the desktop', async () => {
    const goHome = vi.fn();
    const openAdmin = vi.fn();
    const openSettingsBtn = vi.fn();
    const { getByRole, getByText } = render(Header, { ...values(), goHome, openAdmin, openSettingsBtn });
    await fireEvent.click(getByRole('button', { name: 'Example Org' }));
    expect(goHome).toHaveBeenCalled();
    // Administration and settings are links the app opens itself.
    const admin = getByRole('link', { name: 'Administration' });
    expect(admin).toHaveAttribute('href', '/admin/users');
    await fireEvent.click(admin);
    expect(openAdmin).toHaveBeenCalled();
    const settings = getByRole('link', { name: 'Settings' });
    expect(settings).toHaveAttribute('aria-keyshortcuts', ',');
    await fireEvent.click(settings);
    expect(openSettingsBtn).toHaveBeenCalled();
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
    expect(toggle.nextElementSibling).toBe(view.getByRole('button', { name: 'Example Org' }));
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

  it('shows the area’s plate in place of the brand: the user’s initials and "Roedy Account", to its address', async () => {
    const openArea = vi.fn();
    const goHome = vi.fn();
    const area = { area: 'account', areaHref: '/settings/profile' } as const;
    const view = render(Header, {
      ...values({ ...area, sidebarExpanded: false, avatarSoft: 'rgb(1, 2, 3)', avatarSoftFg: 'rgb(4, 5, 6)' }),
      toggleSidebar: vi.fn(),
      openArea,
      goHome,
    });
    expect(view.queryByRole('button', { name: 'Example Org' })).toBeNull();
    // After ≡; the plate is decoration, the link is named by the area alone (the avatar names the user).
    const plate = view.getByRole('link', { name: 'Roedy Account' });
    expect(plate).toHaveAttribute('href', '/settings/profile');
    expect(view.getByRole('button', { name: 'Expand sidebar' }).nextElementSibling).toBe(plate);
    const tile = plate.querySelector<HTMLElement>('.plate')!;
    expect(tile.style.background).toBe('rgb(1, 2, 3)');
    expect(tile.style.color).toBe('rgb(4, 5, 6)');
    expect(within(tile).getByText('DJ')).toHaveAttribute('aria-hidden', 'true');
    // A plain click is the app's, a click with a modifier the browser's (a new tab).
    await fireEvent.click(plate);
    expect(openArea).toHaveBeenCalledOnce();
    await fireEvent.click(plate, { ctrlKey: true });
    expect(openArea).toHaveBeenCalledOnce();
    expect(goHome).not.toHaveBeenCalled();
    // With a picture: the picture, without words of its own.
    await view.rerender({ ...values({ ...area, avatarPhoto: '/me.png' }), openArea });
    expect(plate.querySelector('img')).toHaveAttribute('alt', '');
    expect(plate).toHaveAccessibleName('Roedy Account');
  });

  it('shows the administration’s plate: the shield and "Roedy Admin", in German too', () => {
    connectSettings({ lang: () => 'de' });
    const view = render(Header, { ...values({ area: 'admin', areaHref: '/admin/users' }), openArea: vi.fn() });
    const plate = view.getByRole('link', { name: 'Roedy Admin' });
    expect(plate).toHaveAttribute('href', '/admin/users');
    const tile = plate.querySelector('.plate');
    expect(tile).toHaveClass('admin');
    expect(tile?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    // On the phone the frame shows its own bar: the header keeps the brand.
    view.unmount();
    const phone = render(Header, { ...values({ isMobile: true, area: 'account', areaHref: '/settings/profile' }) });
    expect(phone.queryByRole('link', { name: /^Roedy / })).toBeNull();
    expect(phone.getByRole('button', { name: 'Example Org' })).toBeInTheDocument();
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

  it('hides the administration for users without administrator rights', () => {
    const { queryByRole } = render(Header, values({ showAdmin: false }));
    expect(queryByRole('link', { name: 'Administration' })).toBeNull();
  });

  it('marks the open area', async () => {
    const { getByRole, rerender } = render(Header, values({ settingsOn: true }));
    expect(getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    expect(getByRole('link', { name: 'Administration' })).not.toHaveAttribute('aria-current');
    await rerender(values({ adminOn: true }));
    expect(getByRole('link', { name: 'Administration' })).toHaveAttribute('aria-current', 'page');
    expect(getByRole('link', { name: 'Settings' })).not.toHaveAttribute('aria-current');
  });

  it('shows only the brand and the avatar on mobile, which opens the account sheet', async () => {
    const openAccountSheet = vi.fn();
    const goHome = vi.fn();
    const { getByRole, queryByRole } = render(Header, {
      ...values({ isMobile: true }),
      openAccountSheet,
      goHome,
      toggleSidebar: vi.fn(),
    });
    expect(queryByRole('link', { name: 'Administration' })).toBeNull();
    expect(queryByRole('link', { name: 'Settings' })).toBeNull();
    // The phone has no sidebar: no ≡.
    expect(queryByRole('button', { name: /sidebar/ })).toBeNull();
    await fireEvent.click(getByRole('button', { name: 'Example Org' }));
    expect(goHome).toHaveBeenCalled();
    const avatar = getByRole('button', { name: 'Doe, Jane' });
    expect(avatar).toHaveAttribute('aria-haspopup', 'dialog');
    await fireEvent.click(avatar);
    expect(openAccountSheet).toHaveBeenCalled();
  });

  it('opens the apps menu: Roedy Hub first and current, then the apps; arrow keys move', async () => {
    const toggleApps = vi.fn();
    const goHome = vi.fn();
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
    const { getByRole, getAllByRole, rerender } = render(Header, { ...values({ apps }), toggleApps, goHome });
    const button = getByRole('button', { name: 'Apps' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(button);
    expect(toggleApps).toHaveBeenCalledTimes(1);
    await rerender({ ...values({ apps, appsOpen: true }), toggleApps, goHome });
    const items = getAllByRole('menuitem');
    expect(items.map((i) => i.textContent?.trim())).toEqual(['Example Org', 'Mail', 'Calendar']);
    expect(items[0]).toHaveAttribute('aria-current', 'true');
    expect(items[1]).toHaveAttribute('href', '/mail/');
    expect(items[2]).toHaveAttribute('href', '/webmail/calendar/');
    expect(items[2]).toHaveAccessibleDescription('Offline');
    expect(document.getElementById(button.getAttribute('aria-controls') ?? '')).toContainElement(items[0]!);
    expect(items[0]).toHaveFocus();
    await fireEvent.keyDown(items[0]!, { key: 'ArrowRight' });
    expect(items[1]).toHaveFocus();
    await fireEvent.keyDown(items[1]!, { key: 'End' });
    expect(items[2]).toHaveFocus();
    await fireEvent.keyDown(items[2]!, { key: 'Home' });
    expect(items[0]).toHaveFocus();
    // Roedy Hub: home, and the menu closes.
    await fireEvent.click(items[0]!);
    expect(goHome).toHaveBeenCalled();
    expect(toggleApps).toHaveBeenCalledTimes(2);
    // Escape: focus back on the button (the layout closes).
    items[1]!.focus();
    await fireEvent.keyDown(items[1]!, { key: 'Escape' });
    expect(button).toHaveFocus();
  });

  it('leaves the hub’s item to the browser without goHome', async () => {
    const apps = [
      { key: 'mail', slug: 'mail', name: 'Mail', url: '/mail/', icon: '/api/v1/apps/mail/icon.svg', offline: false },
    ];
    const { getAllByRole } = render(Header, {
      ...values({ apps, appsOpen: true }),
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
