// The bar of a selection: the count, Clear, the actions, a list above it, and toasts above the bar.
import { fireEvent, render, waitFor, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { connectSettings } from '../../settings.svelte.ts';
import type { SettingsSelectionAction } from '../../settings-frame.ts';
import { violations } from '../../testing/axe.ts';
import { toastLift } from '../../toast-lift.svelte.ts';
import SettingsSelectionBar from './SettingsSelectionBar.svelte';

afterEach(() => {
  connectSettings({});
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

/**
 * A panel that leaves `room.width` px to the pill's actions, which need `room.need` px (jsdom lays nothing out).
 * Returns what tells the bar that the panel's width changed.
 */
function panel(room: { width: number; need: number }): () => void {
  const actions = (el: Element) => el.classList.contains('acts');
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    return actions(this) ? room.need : 0;
  });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return actions(this) ? Math.min(room.need, room.width) : 0;
  });
  const resized: (() => void)[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resized.push(() => callback([], this));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  return () => {
    for (const notify of resized) notify();
  };
}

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

  it('writes a count of thousands in the number format of the settings', () => {
    connectSettings({ numberFormat: () => '1.234,56' });
    const view = bar({ count: 1234 });
    expect(view.getByRole('status')).toHaveTextContent('1.234 selected');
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

  it('closes an open list with Escape on the button that opened it, and keeps the selection', async () => {
    const onclear = vi.fn();
    const toggle = vi.fn();
    const outer = vi.fn();
    const view = bar({ onclear, actions: actions({ expanded: true, onclick: toggle }), above: roles });
    document.body.addEventListener('keydown', outer);
    onTestFinished(() => document.body.removeEventListener('keydown', outer));
    await fireEvent.keyDown(view.getByRole('button', { name: 'Change role' }), { key: 'Escape' });
    expect(toggle).toHaveBeenCalledOnce();
    expect(onclear).not.toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
    // Closed: the next Escape clears the selection.
    await view.rerender({ actions: actions({ onclick: toggle }), above: undefined });
    await fireEvent.keyDown(view.getByRole('button', { name: 'Change role' }), { key: 'Escape' });
    expect(toggle).toHaveBeenCalledOnce();
    expect(onclear).toHaveBeenCalledOnce();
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
    expect(view.container.querySelector('.dock')).toHaveClass('mob', 'compact');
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

  it('takes an empty shorter label for none', () => {
    const view = bar({ isMobile: true, actions: actions({ short: '' }) });
    const role = view.getByRole('button', { name: 'Change role' });
    expect(role).toHaveTextContent('Change role');
    expect(role).not.toHaveAttribute('aria-label');
  });

  it("takes the phone's form on the desktop while the pill does not fit the panel", async () => {
    const room = { width: 150, need: 460 };
    const resize = panel(room);
    const view = bar();
    const dock = view.container.querySelector('.dock');
    await waitFor(() => expect(dock).toHaveClass('compact'));
    // The phone's form, not the phone: the bar keeps the desktop's place and way in.
    expect(dock).not.toHaveClass('mob');
    expect(view.container.querySelector('.rule')).toBeNull();
    expect(view.getByRole('button', { name: 'Change role' })).toHaveTextContent('Role');
    expect(view.getByRole('button', { name: 'Apps: App access' })).toHaveTextContent('Apps');
    expect(await violations(view)).toEqual([]);

    // Still too narrow: it stays.
    room.width = 300;
    resize();
    await waitFor(() => expect(view.container.querySelector('.rule')).toBeNull());
    expect(dock).toHaveClass('compact');

    // The panel got wider: the pill is back, with the full labels.
    room.width = 600;
    resize();
    await waitFor(() => expect(dock).not.toHaveClass('compact'));
    expect(view.container.querySelector('.rule')).toBeInTheDocument();
    const access = view.getByRole('button', { name: 'App access' });
    expect(access).toHaveTextContent('App access');
    expect(access).not.toHaveAttribute('aria-label');
  });

  it('measures again when what the pill holds changes', async () => {
    const room = { width: 500, need: 460 };
    panel(room);
    const view = bar();
    const dock = view.container.querySelector('.dock');
    await waitFor(() => expect(view.getByRole('status')).toHaveTextContent('3 selected'));
    expect(dock).not.toHaveClass('compact');

    // A longer count pushes the actions out of the panel …
    room.need = 520;
    await view.rerender({ count: 12 });
    await waitFor(() => expect(dock).toHaveClass('compact'));

    // … and fewer actions fit again.
    room.need = 300;
    await view.rerender({ actions: actions().slice(0, 2) });
    await waitFor(() => expect(dock).not.toHaveClass('compact'));
  });

  it("watches the panel's width, not the dock's inner one, which the phone's form changes", () => {
    const observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = observe;
        unobserve() {}
        disconnect() {}
      },
    );
    const view = bar();
    // (The toasts that sit above the bar watch it and the dock as well.)
    expect(observe).toHaveBeenCalledWith(view.container.querySelector('.dock'), { box: 'border-box' });
  });

  it('keeps the focus on an action while the form changes', async () => {
    const room = { width: 600, need: 460 };
    const resize = panel(room);
    const view = bar();
    const lock = view.getByRole('button', { name: 'Suspend' });
    lock.focus();
    room.width = 150;
    resize();
    await waitFor(() => expect(view.container.querySelector('.dock')).toHaveClass('compact'));
    expect(document.activeElement).toBe(lock);
  });

  it('scrolls the check box it came with clear of itself', () => {
    const scrollIntoView = vi.fn();
    vi.stubGlobal('ResizeObserver', undefined);
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true });
    onTestFinished(() => void Reflect.deleteProperty(Element.prototype, 'scrollIntoView'));
    // The page, 800 px high; the bar covers its last 72 px.
    const page = document.body.appendChild(document.createElement('div'));
    onTestFinished(() => page.remove());
    page.innerHTML = '<div><button role="checkbox" aria-checked="true">Alex</button></div>';
    const box = page.querySelector('button')!;
    let top = 700;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === box) return new DOMRect(24, top, 40, 40);
      return this.matches('.dock') ? new DOMRect(0, 788, 390, 0) : new DOMRect(0, 0, 390, 800);
    });
    const size = (px: number) =>
      function (this: HTMLElement) {
        return this.matches('.bar') ? px : 0;
      };
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(size(60));
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(size(390));
    box.focus();
    const props = { count: 1, actions: actions(), onclear: vi.fn(), isMobile: true };
    render(SettingsSelectionBar, { target: page, props }).unmount();
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
    expect(scrollIntoView.mock.contexts[0]).toBe(box);
    // One above the bar stays where it is.
    top = 688;
    render(SettingsSelectionBar, { target: page, props });
    expect(scrollIntoView).toHaveBeenCalledOnce();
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
