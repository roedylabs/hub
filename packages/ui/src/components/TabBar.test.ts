import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import type { SettingsNavBadge } from '../settings-frame.ts';
import { connectSettings } from '../settings.svelte.ts';
import { violations } from '../testing/axe.ts';
import TabBar from './TabBar.svelte';

const tabs = (badge?: SettingsNavBadge) => [
  { id: 'home', label: 'Dashboard', icon: 'ti-layout-dashboard' as const, current: true, onClick: vi.fn() },
  {
    id: 'bell',
    label: 'Notifications',
    icon: 'ti-bell' as const,
    current: false,
    onClick: vi.fn(),
    ...(badge && { badge }),
  },
];

describe('tab bar', () => {
  it('names its tabs, marks the current one and runs what a tab does', async () => {
    const list = tabs();
    const view = render(TabBar, { label: 'Navigation', tabs: list });
    expect(view.getByRole('navigation', { name: 'Navigation' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    const bell = view.getByRole('button', { name: 'Notifications' });
    expect(bell).not.toHaveAttribute('aria-current');
    expect(bell.querySelector('.n')).toBeNull();
    await fireEvent.click(bell);
    expect(list[1]!.onClick).toHaveBeenCalledOnce();
    expect(await violations(view)).toEqual([]);
  });

  it('gives a long label the room it needs where there is less than drawn', async () => {
    vi.stubGlobal('innerWidth', 320);
    const bar = render(TabBar, { label: 'Navigation', tabs: tabs() }).getByRole('navigation');
    expect(bar).toHaveClass('tight');
    vi.stubGlobal('innerWidth', 390);
    window.dispatchEvent(new Event('resize'));
    await tick();
    expect(bar).not.toHaveClass('tight');
    connectSettings({ fontSize: () => 'large' });
    await tick();
    expect(bar).toHaveClass('tight');
    connectSettings({});
    vi.unstubAllGlobals();
  });

  it('shows a count on the tile and reads it as what it counts', () => {
    const view = render(TabBar, { label: 'Navigation', tabs: tabs({ count: 12, label: '12 unread' }) });
    const bell = view.getByRole('button', { name: 'Notifications 12 unread' });
    expect(bell.querySelector('.n')).toHaveTextContent(/^12$/);
    expect(bell.querySelector('.n')).toHaveAttribute('aria-hidden', 'true');
  });
});
