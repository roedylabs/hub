// The bar of a selection: the count, Clear, the actions, a list above it, and toasts above the bar.
import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectSettings } from '../../settings.svelte.ts';
import type { SettingsSelectionAction } from '../../settings-frame.ts';
import { violations } from '../../testing/axe.ts';
import { toastLift } from '../../toast-lift.svelte.ts';
import SettingsSelectionBar from './SettingsSelectionBar.svelte';

afterEach(() => {
  connectSettings({});
  vi.restoreAllMocks();
});

const actions = (extra: Partial<SettingsSelectionAction> = {}): SettingsSelectionAction[] => [
  {
    id: 'sel-role',
    icon: 'ti-user-cog',
    label: 'Change role',
    short: 'Role',
    popup: 'listbox',
    onclick: vi.fn(),
    ...extra,
  },
  { id: 'sel-acc', icon: 'ti-grid-dots', label: 'App access', short: 'Apps', onclick: vi.fn() },
  { id: 'sel-lock', icon: 'ti-lock', label: 'Suspend', onclick: vi.fn() },
  { id: 'sel-remove', icon: 'ti-user-minus', label: 'Remove', onclick: vi.fn() },
];

const roles = createRawSnippet(() => ({
  render: () =>
    '<div role="listbox" aria-label="Role for 3 people"><button role="option" aria-selected="false">User</button></div>',
}));

const bar = (extra = {}) =>
  render(SettingsSelectionBar, { count: 3, actions: actions(), onclear: vi.fn(), isMobile: false, ...extra });

describe('SettingsSelectionBar', () => {
  it('is a toolbar that says how many are selected, with Clear and the actions', () => {
    const view = bar();
    const toolbar = view.getByRole('toolbar', { name: 'Edit selection' });
    expect(within(toolbar).getByRole('status')).toHaveTextContent('3 selected');
    const names = within(toolbar)
      .getAllByRole('button')
      .map((b) => b.textContent.trim());
    expect(names).toEqual(['Clear selection', 'Change role', 'App access', 'Suspend', 'Remove']);
    expect(view.container.querySelector('.rule')).toBeInTheDocument();
    expect(view.container.querySelector('.dock')).not.toHaveClass('mob');
  });

  it('follows the count', async () => {
    const view = bar();
    await view.rerender({ count: 1 });
    expect(view.getByRole('status')).toHaveTextContent('1 selected');
  });

  it('speaks German', () => {
    connectSettings({ lang: () => 'de' });
    const view = bar();
    expect(view.getByRole('toolbar', { name: 'Auswahl bearbeiten' })).toBeInTheDocument();
    expect(view.getByRole('status')).toHaveTextContent('3 ausgewählt');
    expect(view.getByRole('button', { name: 'Auswahl aufheben' })).toBeInTheDocument();
  });

  it('clears with its button and with Escape in the bar', async () => {
    const onclear = vi.fn();
    const outer = vi.fn();
    const view = bar({ onclear });
    document.body.addEventListener('keydown', outer);
    await fireEvent.click(view.getByRole('button', { name: 'Clear selection' }));
    expect(onclear).toHaveBeenCalledTimes(1);
    await fireEvent.keyDown(view.getByRole('button', { name: 'Suspend' }), { key: 'Escape' });
    expect(onclear).toHaveBeenCalledTimes(2);
    expect(outer).not.toHaveBeenCalled();
    await fireEvent.keyDown(view.getByRole('button', { name: 'Suspend' }), { key: 'Enter' });
    expect(onclear).toHaveBeenCalledTimes(2);
    expect(outer).toHaveBeenCalledOnce();
    document.body.removeEventListener('keydown', outer);
  });

  it('runs an action', async () => {
    const list = actions();
    const view = bar({ actions: list });
    await fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
    expect(list[2]!.onclick).toHaveBeenCalledOnce();
    expect(view.getByRole('button', { name: 'Suspend' })).toHaveAttribute('id', 'sel-lock');
  });

  it('says what an action opens and whether it is open', async () => {
    const view = bar();
    const role = view.getByRole('button', { name: 'Change role' });
    expect(role).toHaveAttribute('aria-haspopup', 'listbox');
    expect(role).toHaveAttribute('aria-expanded', 'false');
    expect(role).not.toHaveClass('open');
    const plain = view.getByRole('button', { name: 'Suspend' });
    expect(plain).not.toHaveAttribute('aria-haspopup');
    expect(plain).not.toHaveAttribute('aria-expanded');

    await view.rerender({ actions: actions({ expanded: true }), above: roles });
    const open = view.getByRole('button', { name: 'Change role' });
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(open).toHaveClass('open');
  });

  it('holds a list above the bar and leaves Escape to it while it is open', async () => {
    const onclear = vi.fn();
    const view = bar({ onclear, actions: actions({ expanded: true }), above: roles });
    const list = view.getByRole('listbox', { name: 'Role for 3 people' });
    expect(view.container.querySelector('.bar > .above')).toContainElement(list);
    await fireEvent.keyDown(view.getByRole('button', { name: 'Change role' }), { key: 'Escape' });
    expect(onclear).not.toHaveBeenCalled();

    await view.rerender({ above: undefined, actions: actions() });
    expect(view.queryByRole('listbox')).toBeNull();
    await fireEvent.keyDown(view.getByRole('button', { name: 'Change role' }), { key: 'Escape' });
    expect(onclear).toHaveBeenCalledOnce();
  });

  it('shows the icons over shorter labels on the phone and keeps the full name', () => {
    const view = bar({ isMobile: true });
    expect(view.container.querySelector('.dock')).toHaveClass('mob');
    expect(view.container.querySelector('.rule')).toBeNull();
    const role = view.getByRole('button', { name: 'Change role' });
    expect(role).toHaveTextContent('Role');
    expect(role).toHaveAttribute('aria-label', 'Change role');
    // A name that does not hold what the button shows starts with it (WCAG 2.5.3).
    const access = view.getByRole('button', { name: 'Apps: App access' });
    expect(access).toHaveTextContent('Apps');
    // Without a shorter label the button keeps its own.
    expect(view.getByRole('button', { name: 'Suspend' })).not.toHaveAttribute('aria-label');
  });

  it('registers as a bar toasts sit above, and leaves again', () => {
    const leave = vi.fn();
    const add = vi.spyOn(toastLift, 'add').mockReturnValue(leave);
    const view = bar();
    expect(add).toHaveBeenCalledExactlyOnceWith(view.getByRole('toolbar'));
    view.unmount();
    expect(leave).toHaveBeenCalledOnce();
  });

  for (const isMobile of [false, true]) {
    it(`has no axe violations (${isMobile ? 'phone' : 'desktop'})`, async () => {
      expect(await violations(bar({ isMobile }))).toEqual([]);
      expect(await violations(bar({ isMobile, actions: actions({ expanded: true }), above: roles }))).toEqual([]);
    });
  }
});
