// The settings' sidebar on the narrow desktop (canvas notes "Settings · narrow desktop", "Administration · narrow
// desktop"): the rail of its tiles, and the whole sidebar laid over the page by the button on top of it.
import { fireEvent, render, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hideTooltip, TIP_DELAY } from '../../actions/tooltip.ts';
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

afterEach(() => {
  setWidth(jsdomWidth);
  connectSettings({});
  hideTooltip();
  ui.tip = null;
  vi.useRealTimers();
});

const row = (id: string, label: string, extra = {}) => ({
  id,
  label,
  icon: 'ti-lock' as const,
  href: `/settings/${id}`,
  current: false,
  onclick: vi.fn((event: MouseEvent) => event.preventDefault()),
  ...extra,
});

/** The settings: two groups with a label each; Security needs a look, Notifications is paused. */
const settingsGroups = (current = 'profile'): SettingsNavGroup[] => [
  {
    label: 'Account',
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
    label: 'Settings',
    backLabel: 'Back to home',
    homeHref: '/',
    groups: settingsGroups(),
    isNarrow: true,
    ...extra,
  });

/** The button on top of the rail. */
const toggleOf = (nav: HTMLElement) => within(nav).getByRole('button');

describe('SettingsSidebar on the narrow desktop', () => {
  it('is the rail of the tiles: the names for screen readers, a line between the groups, "Back to home" round', () => {
    const view = sidebar();
    const nav = view.getByRole('navigation', { name: 'Settings' });
    expect(nav).toHaveClass('rail');
    expect(nav.closest('.slot')).toHaveClass('narrow');
    // The button alone on top.
    expect(nav.firstElementChild).toHaveClass('head');
    const toggle = toggleOf(nav);
    expect(toggle.parentElement!.children).toHaveLength(1);
    expect(toggle).toHaveAccessibleName('Expand sidebar');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', nav.id);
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
    expect(labels.map((l) => l.textContent.trim())).toEqual(['Account', 'Display & language']);
    expect(labels[0]).toHaveClass('first');
    expect(labels[1]).not.toHaveClass('first');
    const back = within(nav).getByRole('link', { name: 'Back to home' });
    expect(back.querySelector('.blbl')).toHaveClass('sr-only');
    expect(view.container.querySelector('.scrim')).toBeNull();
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

  it('names a page in its tooltip, with its hint after it, and "Back to home" too', async () => {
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
    expect((await hover('Back to home'))?.text).toBe('Back to home');
  });

  it('lays the whole sidebar over the page with its button, and Escape puts it back on the button', async () => {
    const view = sidebar();
    const nav = view.getByRole('navigation', { name: 'Settings' });
    const toggle = toggleOf(nav);
    await fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAccessibleName('Collapse sidebar');
    expect(nav).not.toHaveClass('rail');
    expect(nav).toHaveClass('open');
    // The rail keeps its place: the whole sidebar lies over the page, the scrim behind it.
    expect(nav.closest('.slot')).toHaveClass('narrow', 'open');
    expect(view.container.querySelector('.scrim')).toHaveAttribute('aria-hidden', 'true');
    // No title beside the button: the rows keep their places, the nav keeps its name for screen readers.
    expect(toggle.parentElement!.children).toHaveLength(1);
    expect(within(nav).queryByText('Settings')).toBeNull();
    const security = within(nav).getByRole('link', { name: 'Security Second step required' });
    expect(security.querySelector('.text')).not.toHaveClass('sr-only');
    expect(security.querySelector('.mark')).not.toBeNull();
    expect(security.querySelector('.dot')).toBeNull();
    expect(await violations(view)).toEqual([]);

    // Escape from anywhere in it closes it and puts the focus back on the button; the layout leaves it alone.
    security.focus();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    security.dispatchEvent(escape);
    await vi.waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'));
    expect(escape.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(toggle);
    expect(nav).toHaveClass('rail');
    expect(view.container.querySelector('.scrim')).toBeNull();
    // Closed, Escape is the layout's again.
    const again = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    toggle.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
  });

  it('closes when the focus goes on outside it, as on a click beside it, but not when the window loses it', async () => {
    // The page under it (the panel's first control), and the header.
    const outside = document.body.appendChild(document.createElement('button'));
    try {
      const view = sidebar();
      const nav = view.getByRole('navigation', { name: 'Settings' });
      const toggle = toggleOf(nav);
      await fireEvent.click(toggle);
      // Tab within it keeps it open.
      toggle.focus();
      const back = within(nav).getByRole('link', { name: 'Back to home' });
      back.focus();
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      // The window losing the focus (Alt+Tab) leaves no target: it stays open.
      await fireEvent.focusOut(back, { relatedTarget: null });
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      // Tab past "Back to home" into the page under it closes it: nothing focused lies hidden under it.
      outside.focus();
      await vi.waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'));
      expect(nav).toHaveClass('rail');
      expect(view.container.querySelector('.scrim')).toBeNull();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it('closes when a page is chosen, on a click beside it and when another page opens', async () => {
    const groups = settingsGroups();
    const view = sidebar({ groups });
    const nav = view.getByRole('navigation', { name: 'Settings' });
    const toggle = toggleOf(nav);

    await fireEvent.click(toggle);
    await fireEvent.click(within(nav).getByRole('link', { name: 'Appearance' }));
    expect(groups[1]!.rows[0]!.onclick).toHaveBeenCalledOnce();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await fireEvent.click(toggle);
    await fireEvent.click(view.container.querySelector('.scrim')!);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(view.container.querySelector('.scrim')).toBeNull();

    // Another page, opened elsewhere (the header, the browser's Back).
    await fireEvent.click(toggle);
    await view.rerender({ groups: settingsGroups('security') });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Another value of the same page (a hint that changed) keeps it open.
    await fireEvent.click(toggle);
    await view.rerender({ groups: settingsGroups('security') });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('follows the window: the rail under NARROW px, the whole sidebar again above, closed on the way', async () => {
    setWidth(800);
    const view = sidebar({ isNarrow: undefined });
    const nav = view.getByRole('navigation', { name: 'Settings' });
    expect(nav).toHaveClass('rail');
    await fireEvent.click(toggleOf(nav));
    expect(nav).toHaveClass('open');

    setWidth(1200);
    await vi.waitFor(() => expect(nav).not.toHaveClass('open'));
    expect(nav).not.toHaveClass('rail');
    expect(nav.closest('.slot')).not.toHaveClass('narrow');
    expect(within(nav).queryByRole('button')).toBeNull();
    // The full sidebar: the groups from the top, no title.
    expect(nav.firstElementChild).toHaveClass('glabel', 'first');
    expect(within(nav).queryByText('Settings')).toBeNull();
    expect(view.container.querySelector('.scrim')).toBeNull();

    // Back under NARROW px: the rail, closed.
    setWidth(800);
    await vi.waitFor(() => expect(nav).toHaveClass('rail'));
    expect(toggleOf(nav)).toHaveAttribute('aria-expanded', 'false');
  });

  it('names its button in German', async () => {
    connectSettings({ lang: () => 'de' });
    const view = sidebar();
    const toggle = toggleOf(view.getByRole('navigation', { name: 'Settings' }));
    expect(toggle).toHaveAccessibleName('Seitenleiste ausklappen');
    await fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName('Seitenleiste einklappen');
  });

  it('has no axe violations as the rail', async () => {
    expect(await violations(sidebar())).toEqual([]);
  });
});
