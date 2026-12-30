// The settings' sidebar as the rail of its tiles: on the narrow desktop (canvas notes "Settings · narrow desktop",
// "Administration · narrow desktop"), where ≡ in the header lays the whole sidebar over the page, and folded by ≡ from
// NARROW on (canvas note of 2026-12-10, as in Roedy Mail), the page moving with it.
import { fireEvent, render, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hideTooltip, TIP_DELAY } from '../../actions/tooltip.svelte.ts';
import { connectSettings } from '../../settings.svelte.ts';
import type { SettingsNavGroup } from '../../settings-frame.ts';
import { ui } from '../../state/ui.svelte.ts';
import { violations } from '../../testing/axe.ts';
import SettingsSidebar from './SettingsSidebar.svelte';

/** The window's width (jsdom: 1024 px, the desktop). */
const jsdomWidth = window.innerWidth;
function setWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  window.dispatchEvent(new Event('resize'));
}

/** ≡ of the header (`Header` with `toggleSidebar`), which the sidebar finds by `data-sb-toggle`. */
let toggle: HTMLButtonElement;

beforeEach(() => {
  // The narrow desktop, unless a test says otherwise.
  setWidth(800);
  toggle = document.body.appendChild(document.createElement('button'));
  toggle.textContent = 'Menu';
  toggle.setAttribute('data-sb-toggle', '');
  toggle.addEventListener('click', () => ui.toggleSidebar());
});

afterEach(() => {
  toggle.remove();
  setWidth(jsdomWidth);
  ui.sidebarOpen = false;
  ui.sidebarFolded = false;
  connectSettings({});
  hideTooltip();
  ui.tip = null;
  vi.useRealTimers();
});

const row = (id: string, label: string, extra = {}) => ({
  id,
  label,
  icon: 'ti-lock' as const,
  href: `/hub/account/${id}`,
  current: false,
  onclick: vi.fn((event: MouseEvent) => event.preventDefault()),
  ...extra,
});

/** The settings: two groups with a label each; Security needs a look, Notifications is paused. */
const settingsGroups = (current = 'profile'): SettingsNavGroup[] => [
  {
    label: 'Personal',
    rows: [
      row('profile', 'Profile', { current: current === 'profile' }),
      row('security', 'Security', { current: current === 'security', hint: 'Second step required', warn: true }),
      row('notifications', 'Notifications', { hint: 'Paused until 08:00' }),
    ],
  },
  { label: 'Display & language', rows: [row('appearance', 'Appearance', { current: current === 'appearance' })] },
];

const sidebar = (extra = {}) =>
  render(SettingsSidebar, {
    id: 'settings-sidebar',
    label: 'Settings',
    groups: settingsGroups(),
    ...extra,
  });

describe('SettingsSidebar on the narrow desktop', () => {
  it('is the rail of the tiles: the names for screen readers, a line between the groups, nothing but the pages', () => {
    const view = sidebar();
    const nav = view.getByRole('navigation', { name: 'Settings' });
    expect(nav).toHaveAttribute('id', 'settings-sidebar');
    expect(nav).toHaveClass('rail');
    expect(nav.closest('.slot')).toHaveClass('narrow');
    // No head: ≡ is in the header, the first group starts at the top.
    expect(within(nav).queryByRole('button')).toBeNull();
    expect(nav.firstElementChild).toHaveClass('glabel', 'first');
    // The names stay the links' names, hidden from the eye; the hint with them.
    const security = within(nav).getByRole('link', { name: 'Security Second step required' });
    expect(security.querySelector('.text')).toHaveClass('sr-only');
    expect(within(nav).getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page');
    // A warning is a dot on the tile, not the mark at the row's end.
    expect(security.querySelector('.dot')).toHaveAttribute('aria-hidden', 'true');
    expect(security.querySelector('.mark')).toBeNull();
    expect(
      within(nav).getByRole('link', { name: 'Notifications Paused until 08:00' }).querySelector('.dot'),
    ).toBeNull();
    // The labels keep their place (the tiles do not move when the sidebar opens); the line is drawn on the next ones.
    const labels = [...nav.querySelectorAll('.glabel')];
    expect(labels.map((l) => l.textContent.trim())).toEqual(['Personal', 'Display & language']);
    expect(labels[0]).toHaveClass('first');
    expect(labels[1]).not.toHaveClass('first');
    // The way home is not here: it is in the header's apps menu.
    expect(within(nav).getAllByRole('link')).toHaveLength(4);
    expect(nav.lastElementChild).toHaveClass('rows');
    expect(view.container.querySelector('.scrim')).toBeNull();
    expect(ui.sidebarExpanded).toBe(false);
  });

  it('takes the narrow desktop from its prop too', () => {
    setWidth(1200);
    const nav = sidebar({ isNarrow: true }).getByRole('navigation', { name: 'Settings' });
    expect(nav).toHaveClass('rail');
    expect(nav.closest('.slot')).toHaveClass('narrow');
  });

  it('puts a count on the tile, read as what it counts', () => {
    const view = sidebar({
      label: 'Administration',
      groups: [
        { rows: [row('users', 'Users', { current: true })] },
        { label: 'System', rows: [row('updates', 'Updates', { badge: { count: 2, label: '2 updates available' } })] },
      ],
    });
    const updates = view.getByRole('link', { name: 'Updates 2 updates available' });
    expect(updates.querySelector('.badge')).toHaveTextContent(/^2$/);
    expect(updates.querySelector('.badge')).toHaveAttribute('aria-hidden', 'true');
    // The group without a label has no line to draw: only "System" has a label.
    expect(view.container.querySelectorAll('.glabel')).toHaveLength(1);
  });

  it('marks a tight first label, which the rail leaves out so that the tiles start at the top', () => {
    const view = sidebar({
      label: 'Administration',
      groups: [
        { label: 'Directory', tight: true, rows: [row('users', 'Users', { current: true })] },
        { label: 'System', rows: [row('updates', 'Updates')] },
      ],
    });
    const labels = [...view.container.querySelectorAll('.glabel')];
    expect(
      labels.map((l) => [l.textContent.trim(), l.classList.contains('first'), l.classList.contains('tight')]),
    ).toEqual([
      ['Directory', true, true],
      ['System', false, false],
    ]);
  });

  it('names a page in its tooltip, with its hint after it', async () => {
    vi.useFakeTimers();
    const view = sidebar();
    const hover = async (name: string | RegExp) => {
      await fireEvent.pointerEnter(view.getByRole('link', { name }), { pointerType: 'mouse' });
      vi.advanceTimersByTime(TIP_DELAY);
      const tip = ui.tip;
      hideTooltip();
      return tip;
    };
    expect(await hover('Security Second step required')).toMatchObject({
      text: 'Security · Second step required',
      side: 'right',
    });
    expect((await hover('Notifications Paused until 08:00'))?.text).toBe('Notifications · Paused until 08:00');
    expect((await hover('Profile'))?.text).toBe('Profile');
  });

  it('names in the tooltip what a row says there instead, as what its count on the tile means', async () => {
    vi.useFakeTimers();
    const badge = { count: 3, label: '3 unread' };
    const view = sidebar({ groups: [{ rows: [row('notifications', 'Notifications', { badge, tip: '3 unread' })] }] });
    await fireEvent.pointerEnter(view.getByRole('link', { name: 'Notifications 3 unread' }), { pointerType: 'mouse' });
    vi.advanceTimersByTime(TIP_DELAY);
    expect(ui.tip?.text).toBe('Notifications · 3 unread');
  });

  it('keeps the tooltip while the pages are listed anew, and takes it away once it says something else', async () => {
    vi.useFakeTimers();
    const view = sidebar();
    await fireEvent.pointerEnter(view.getByRole('link', { name: 'Profile' }), { pointerType: 'mouse' });
    vi.advanceTimersByTime(TIP_DELAY);
    ui.tip = { ...ui.tip!, phase: 'show' };
    await view.rerender({ groups: settingsGroups() });
    expect(ui.tip).toMatchObject({ text: 'Profile', phase: 'show' });
    const [personal] = settingsGroups();
    personal!.rows[0]!.hint = 'Name missing';
    await view.rerender({ groups: [personal!] });
    expect(ui.tip).toMatchObject({ text: 'Profile', phase: 'hide' });
  });

  it('lies whole over the page by ≡, and Escape in it puts the focus back on ≡', async () => {
    const view = sidebar();
    const nav = view.getByRole('navigation', { name: 'Settings' });
    await fireEvent.click(toggle);
    expect(ui.sidebarExpanded).toBe(true);
    expect(nav).not.toHaveClass('rail');
    expect(nav).toHaveClass('open');
    // The rail keeps its place: the whole sidebar lies over the page, the scrim behind it.
    expect(nav.closest('.slot')).toHaveClass('narrow', 'open');
    expect(view.container.querySelector('.scrim')).toHaveAttribute('aria-hidden', 'true');
    // Without a head the rows keep their places; the nav keeps its name for screen readers.
    expect(nav.firstElementChild).toHaveClass('glabel', 'first');
    expect(within(nav).queryByText('Settings')).toBeNull();
    const security = within(nav).getByRole('link', { name: 'Security Second step required' });
    expect(security.querySelector('.text')).not.toHaveClass('sr-only');
    expect(security.querySelector('.mark')).not.toBeNull();
    expect(security.querySelector('.dot')).toBeNull();
    expect(await violations(view)).toEqual([]);

    // Escape from anywhere in it closes it and puts the focus back on ≡; the layout leaves it alone.
    security.focus();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    security.dispatchEvent(escape);
    await vi.waitFor(() => expect(nav).toHaveClass('rail'));
    expect(escape.defaultPrevented).toBe(true);
    expect(ui.sidebarOpen).toBe(false);
    expect(document.activeElement).toBe(toggle);
    expect(view.container.querySelector('.scrim')).toBeNull();
    // Closed, Escape is the layout's again.
    const again = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    within(nav).getByRole('link', { name: 'Profile' }).dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
  });

  it('closes when the focus goes on outside it, but not to ≡, whose click closes it, nor when the window loses it', async () => {
    // The page under it (the panel's first control), and the header.
    const outside = document.body.appendChild(document.createElement('button'));
    try {
      const view = sidebar();
      const nav = view.getByRole('navigation', { name: 'Settings' });
      await fireEvent.click(toggle);
      // Tab within it keeps it open.
      const first = within(nav).getByRole('link', { name: 'Profile' });
      first.focus();
      const last = within(nav).getAllByRole('link').at(-1)!;
      expect(last).toHaveAccessibleName('Appearance');
      last.focus();
      expect(ui.sidebarOpen).toBe(true);
      // The window losing the focus (Alt+Tab) leaves no target: it stays open.
      await fireEvent.focusOut(last, { relatedTarget: null });
      expect(ui.sidebarOpen).toBe(true);
      // The focus going to ≡ (a press on it) keeps it open, so that the click closes it and does not open it again.
      toggle.focus();
      expect(ui.sidebarOpen).toBe(true);
      await fireEvent.click(toggle);
      expect(ui.sidebarOpen).toBe(false);
      await vi.waitFor(() => expect(nav).toHaveClass('rail'));

      // Tab past the last page into the page under it closes it, and so does Shift+Tab past the first one into the
      // header: nothing focused lies hidden under it.
      for (const edge of [last, first]) {
        await fireEvent.click(toggle);
        edge.focus();
        expect(nav).toHaveClass('open');
        outside.focus();
        await vi.waitFor(() => expect(nav).toHaveClass('rail'));
        expect(ui.sidebarOpen).toBe(false);
        expect(view.container.querySelector('.scrim')).toBeNull();
        expect(document.activeElement).toBe(outside);
      }
    } finally {
      outside.remove();
    }
  });

  it('closes when a page is chosen, on a click beside it and when another page opens', async () => {
    const groups = settingsGroups();
    const view = sidebar({ groups });
    const nav = view.getByRole('navigation', { name: 'Settings' });

    await fireEvent.click(toggle);
    await fireEvent.click(within(nav).getByRole('link', { name: 'Appearance' }));
    expect(groups[1]!.rows[0]!.onclick).toHaveBeenCalledOnce();
    expect(ui.sidebarOpen).toBe(false);

    await fireEvent.click(toggle);
    await fireEvent.click(view.container.querySelector('.scrim')!);
    expect(ui.sidebarOpen).toBe(false);
    expect(view.container.querySelector('.scrim')).toBeNull();

    // Another page, opened elsewhere (the header, the browser's Back).
    await fireEvent.click(toggle);
    await view.rerender({ groups: settingsGroups('security') });
    expect(ui.sidebarOpen).toBe(false);
    // Another value of the same page (a hint that changed) keeps it open.
    await fireEvent.click(toggle);
    await view.rerender({ groups: settingsGroups('security') });
    expect(ui.sidebarOpen).toBe(true);
    expect(nav).toHaveClass('open');
  });

  it('follows the window: the rail under NARROW px, the whole sidebar again above, closed on the way', async () => {
    const view = sidebar();
    const nav = view.getByRole('navigation', { name: 'Settings' });
    expect(nav).toHaveClass('rail');
    await fireEvent.click(toggle);
    expect(nav).toHaveClass('open');

    setWidth(1200);
    await vi.waitFor(() => expect(nav).not.toHaveClass('open'));
    expect(ui.sidebarOpen).toBe(false);
    expect(nav).not.toHaveClass('rail');
    expect(nav.closest('.slot')).not.toHaveClass('narrow');
    // The full sidebar: the groups from the top, no title.
    expect(nav.firstElementChild).toHaveClass('glabel', 'first');
    expect(within(nav).queryByText('Settings')).toBeNull();
    expect(view.container.querySelector('.scrim')).toBeNull();

    // Back under NARROW px: the rail, closed.
    setWidth(800);
    await vi.waitFor(() => expect(nav).toHaveClass('rail'));
    expect(nav).not.toHaveClass('open');
  });

  it('has no axe violations as the rail', async () => {
    expect(await violations(sidebar())).toEqual([]);
  });
});

describe('SettingsSidebar folded from NARROW on', () => {
  it('folds into the rail by ≡ and out again, the page moving with it: no scrim, nothing over the page', async () => {
    setWidth(1200);
    const groups = settingsGroups();
    const view = sidebar({ groups });
    const nav = view.getByRole('navigation', { name: 'Settings' });
    const slot = nav.closest('.slot')!;
    expect(nav).not.toHaveClass('rail');
    expect(ui.sidebarExpanded).toBe(true);

    await fireEvent.click(toggle);
    expect(ui.sidebarFolded).toBe(true);
    expect(ui.sidebarExpanded).toBe(false);
    // The rail in the sidebar's place, which shrinks with it: the page moves along, nothing lies over it.
    expect(nav).toHaveClass('rail');
    expect(nav).not.toHaveClass('open');
    expect(slot).toHaveClass('folded');
    expect(slot).not.toHaveClass('narrow', 'open');
    expect(view.container.querySelector('.scrim')).toBeNull();
    // It looks as on the narrow desktop: the names for screen readers, the warning as a dot.
    const security = within(nav).getByRole('link', { name: 'Security Second step required' });
    expect(security.querySelector('.text')).toHaveClass('sr-only');
    expect(security.querySelector('.dot')).not.toBeNull();
    expect(await violations(view)).toEqual([]);

    // Choosing a page keeps it folded, and so does another page opening.
    await fireEvent.click(within(nav).getByRole('link', { name: 'Appearance' }));
    expect(groups[1]!.rows[0]!.onclick).toHaveBeenCalledOnce();
    await view.rerender({ groups: settingsGroups('appearance') });
    expect(nav).toHaveClass('rail');
    // Escape leaves it to the layout.
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    security.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
    expect(ui.sidebarFolded).toBe(true);

    await fireEvent.click(toggle);
    expect(ui.sidebarFolded).toBe(false);
    expect(nav).not.toHaveClass('rail');
    expect(slot).not.toHaveClass('folded');
  });

  it('stays folded for the session, across the narrow desktop and back', async () => {
    setWidth(1200);
    const view = sidebar();
    const nav = view.getByRole('navigation', { name: 'Settings' });
    await fireEvent.click(toggle);
    expect(nav).toHaveClass('rail');

    // The narrow desktop: its rail, ≡ lays the whole sidebar over the page there.
    setWidth(800);
    await vi.waitFor(() => expect(nav.closest('.slot')).toHaveClass('narrow'));
    expect(nav.closest('.slot')).not.toHaveClass('folded');
    await fireEvent.click(toggle);
    expect(nav).toHaveClass('open');
    expect(ui.sidebarFolded).toBe(true);

    // Wider again: still folded, and closed.
    setWidth(1200);
    await vi.waitFor(() => expect(nav.closest('.slot')).toHaveClass('folded'));
    expect(nav).toHaveClass('rail');
    expect(nav).not.toHaveClass('open');
    expect(ui.sidebarOpen).toBe(false);
  });
});
