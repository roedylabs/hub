// The apps menu as the content of the phone's sheet; the popover is tested with its button (`Header.test.ts`).
import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppsMenuItem } from '../shell.ts';
import { ui } from '../state/ui.svelte.ts';
import { violations } from '../testing/axe.ts';
import AppsMenu from './AppsMenu.svelte';
import Sheet from './Sheet.svelte';

const APPS: AppsMenuItem[] = [
  { key: 'mail', slug: 'mail', name: 'Mail', url: '/mail/', icon: '/api/v1/apps/mail/icon.svg', offline: false },
  { key: 'notes', slug: 'notes', name: 'Notes', url: '/notes/', icon: '/api/v1/apps/notes/icon.svg', offline: true },
];

const props = (extra = {}) => ({
  isMobile: true,
  apps: APPS,
  current: 'home' as const,
  homeHref: '/hub/start',
  goHome: vi.fn(),
  accountHref: '/hub/account',
  openAccount: vi.fn(),
  adminHref: '/hub/admin',
  openAdmin: vi.fn(),
  close: vi.fn(),
  dismiss: vi.fn(),
  ...extra,
});

afterEach(() => ui.reset());

describe('apps menu in a sheet', () => {
  it('lists the hub’s entries, a line and the apps as plain links, the open entry marked', async () => {
    const view = render(AppsMenu, props());
    expect(view.queryByRole('menu')).toBeNull();
    expect(view.getByText('Apps')).toBeInTheDocument();
    const links = view.getAllByRole('link');
    expect(links.map((link) => [link.querySelector('.name')?.textContent, link.getAttribute('href')])).toEqual([
      ['Start', '/hub/start'],
      ['Account', '/hub/account'],
      ['Admin', '/hub/admin'],
      ['Mail', '/mail/'],
      ['Notes', '/notes/'],
    ]);
    // The hub's entries with their logos: Start's own, not Roedy Hub's.
    expect(links.map((link) => link.querySelector('[data-app]')?.getAttribute('data-app'))).toEqual([
      'start',
      'account',
      'admin',
      undefined,
      undefined,
    ]);
    // Every one of them is a tab stop: there is no menu to move in with the arrow keys.
    for (const link of links) expect(link).not.toHaveAttribute('tabindex');
    expect(links[0]).toHaveAttribute('aria-current', 'page');
    expect(view.getByRole('separator')).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Notes' })).toHaveAccessibleDescription('Offline');
    expect(await violations(view)).toEqual([]);
  });

  it('closes and opens another entry; the open one only closes', async () => {
    const given = props();
    const view = render(AppsMenu, given);
    await fireEvent.click(view.getByRole('link', { name: 'Account' }));
    expect(given.close).toHaveBeenCalledOnce();
    expect(given.openAccount).toHaveBeenCalledOnce();
    await fireEvent.click(view.getByRole('link', { name: 'Start' }));
    expect(given.dismiss).toHaveBeenCalledOnce();
    expect(given.goHome).not.toHaveBeenCalled();
  });

  it('leaves out Admin for a user, and the line without apps', () => {
    const view = render(AppsMenu, props({ adminHref: null, apps: [] }));
    expect(view.getAllByRole('link').map((link) => link.textContent.trim())).toEqual(['Start', 'Account']);
    expect(view.queryByRole('separator')).toBeNull();
  });

  it('lets the sheet around it glide down with the open entry', async () => {
    ui.animations = false;
    const given = props();
    const onclose = vi.fn();
    const children = createRawSnippet(() => ({
      render: () => '<div></div>',
      setup: (element) => {
        const menu = mount(AppsMenu, { target: element, props: given });
        return () => void unmount(menu);
      },
    }));
    const view = render(Sheet, { label: 'Apps', onclose, children });
    await fireEvent.click(within(view.getByRole('dialog', { name: 'Apps' })).getByRole('link', { name: 'Start' }));
    await vi.waitFor(() => expect(onclose).toHaveBeenCalledOnce());
    expect(given.goHome).not.toHaveBeenCalled();
  });
});
