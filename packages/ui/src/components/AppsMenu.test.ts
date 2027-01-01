// The apps menu as the content of the phone's sheet; the popover is tested with its button (`Header.test.ts`).
import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOARD, TASKS } from '../logos.test.data.ts';
import type { AppsMenuItem } from '../shell.ts';
import { ui } from '../state/ui.svelte.ts';
import { violations } from '../testing/axe.ts';
import AppsMenu from './AppsMenu.svelte';
import Sheet from './Sheet.svelte';

const APPS: AppsMenuItem[] = [
  { key: 'mail', slug: 'mail', name: 'Mail', url: '/mail/', icon: '/api/v1/apps/mail/icon.svg', offline: false },
  { key: 'notes', slug: 'notes', name: 'Notes', url: '/notes/', icon: '/api/v1/apps/notes/icon.svg', offline: true },
];

/** The entries of an app, such as the hub's; the first one is open. */
const entries = () => ({
  start: { key: 'home', name: 'Start', logo: BOARD, href: '/hub/start', current: true, open: vi.fn() },
  account: { key: 'account', name: 'Account', logo: TASKS, href: '/hub/account', current: false, open: vi.fn() },
});

const props = (extra = {}) => ({
  isMobile: true,
  entries: Object.values(entries()),
  apps: APPS,
  close: vi.fn(),
  dismiss: vi.fn(),
  ...extra,
});

afterEach(() => {
  ui.reset();
  vi.restoreAllMocks();
});

describe('apps menu in a sheet', () => {
  it('lists the app’s entries, a line and the apps as plain links, the open entry marked', async () => {
    const view = render(AppsMenu, props());
    expect(view.queryByRole('menu')).toBeNull();
    expect(view.getByText('Apps')).toBeInTheDocument();
    const links = view.getAllByRole('link');
    expect(links.map((link) => [link.querySelector('.name')?.textContent, link.getAttribute('href')])).toEqual([
      ['Start', '/hub/start'],
      ['Account', '/hub/account'],
      ['Mail', '/mail/'],
      ['Notes', '/notes/'],
    ]);
    // Each entry with its logo, an app with the icon it brought.
    expect(links.map((link) => link.querySelector('[data-app]')?.getAttribute('data-app'))).toEqual([
      'board',
      'tasks',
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
    const { start, account } = entries();
    const given = props({ entries: [start, account] });
    const view = render(AppsMenu, given);
    await fireEvent.click(view.getByRole('link', { name: 'Account' }));
    expect(given.close).toHaveBeenCalledOnce();
    expect(account.open).toHaveBeenCalledOnce();
    await fireEvent.click(view.getByRole('link', { name: 'Start' }));
    expect(given.dismiss).toHaveBeenCalledOnce();
    expect(start.open).not.toHaveBeenCalled();
  });

  it('leaves an entry to the browser without `open`', async () => {
    const given = props({ entries: [{ key: 'tasks', name: 'Tasks', logo: TASKS, href: '/tasks/' }] });
    const view = render(AppsMenu, given);
    const link = view.getByRole('link', { name: 'Tasks' });
    expect(link).not.toHaveAttribute('aria-current');
    // Not prevented: the link opens the page itself.
    expect(await fireEvent.click(link)).toBe(true);
    expect(given.close).not.toHaveBeenCalled();
  });

  it.each([
    ['the entries alone', { apps: [] }, ['Start', 'Account']],
    ['the apps alone', { entries: [] }, ['Mail', 'Notes']],
    ['the apps alone where the app has no entries', { entries: undefined }, ['Mail', 'Notes']],
  ])('lists %s in one grid, without the line', async (_what, extra, names) => {
    for (const isMobile of [true, false]) {
      const view = render(AppsMenu, props({ ...extra, isMobile }));
      const items = view.getAllByRole(isMobile ? 'link' : 'menuitem');
      expect(items.map((item) => item.querySelector('.name')?.textContent)).toEqual(names);
      expect(view.container.querySelectorAll('.grid')).toHaveLength(1);
      expect(view.queryByRole('separator')).toBeNull();
      if (!isMobile) {
        // The popover's focus starts on the first item, whichever it is; the one that has it is in the tab order.
        expect(items[0]).toHaveFocus();
        expect(items.map((item) => item.tabIndex)).toEqual([0, -1]);
        await fireEvent.keyDown(items[0]!, { key: 'ArrowRight' });
        expect(items[1]).toHaveFocus();
        expect(items.map((item) => item.tabIndex)).toEqual([-1, 0]);
      }
      view.unmount();
    }
  });

  it('knows as the popover how far down it hangs, for its largest height; the sheet has its own', () => {
    // What the button and the menu lie in, which ends where the menu begins: jsdom has no layout.
    const anchor = document.createElement('div');
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 46, 58));
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(anchor);
    const from = (isMobile: boolean) => {
      const { container, unmount } = render(AppsMenu, props({ isMobile }));
      const value = (container.firstElementChild as HTMLElement).style.getPropertyValue('--from');
      unmount();
      return value;
    };
    expect([from(false), from(true)]).toEqual(['58px', '']);
  });

  it('lets the sheet around it glide down with the open entry', async () => {
    ui.animations = false;
    const { start } = entries();
    const given = props({ entries: [start] });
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
    expect(start.open).not.toHaveBeenCalled();
  });
});
