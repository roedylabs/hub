// Taken over from Roedy Mail (`apps/web/src/lib/components/Sheet.svelte.test.ts`).
import { fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet, flushSync, getAllContexts, mount, unmount } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { ui } from '../state/ui.svelte.ts';
import { pointer } from '../testing/pointer.ts';
import PickerList from './PickerList.svelte';
import SettingsFormDialog from './settings/SettingsFormDialog.svelte';
import Sheet from './Sheet.svelte';
import Toast from './Toast.svelte';

const body = createRawSnippet(() => ({ render: () => '<p>Content</p>' }));

describe('Sheet', () => {
  it('shows the content as a dialog', () => {
    const { getByRole, getByText } = render(Sheet, { label: 'Menu', onclose: () => {}, children: body });
    expect(getByRole('dialog', { name: 'Menu' })).toHaveAttribute('aria-modal', 'true');
    expect(getByText('Content')).toBeInTheDocument();
  });

  it('keeps its full height with `tall` only', async () => {
    const { getByRole, rerender } = render(Sheet, { label: 'Menu', onclose: () => {}, children: body });
    expect(getByRole('dialog')).not.toHaveClass('tall');
    await rerender({ tall: true });
    expect(getByRole('dialog')).toHaveClass('tall');
  });

  it('glides down on Escape and a press on the backdrop before it closes, keeping the focus', async () => {
    vi.useFakeTimers();
    try {
      const onclose = vi.fn();
      const { container, getByRole } = render(Sheet, { label: 'Menu', onclose, children: body });
      const sheet = getByRole('dialog');
      await fireEvent.keyDown(document, { key: 'Escape' });
      expect(sheet.style.translate).toBe('0px 48px');
      // While it glides a second Escape changes nothing.
      await fireEvent.keyDown(document, { key: 'Escape' });
      vi.advanceTimersByTime(379);
      expect(onclose).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onclose).toHaveBeenCalledTimes(1);
      // The test keeps it open: back in place.
      vi.advanceTimersByTime(20);
      expect(sheet.style.translate).toBe('');

      const scrim = container.querySelector('.scrim');
      if (!scrim) throw new Error('no backdrop');
      // The focus trap does not make the backdrop next to the panel inert.
      expect((scrim as HTMLElement & { inert?: boolean }).inert).toBeFalsy();
      const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      scrim.dispatchEvent(press);
      expect(press.defaultPrevented).toBe(true);
      vi.advanceTimersByTime(380);
      expect(onclose).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets the × of a pick list inside glide it down too, in place of its own closing', async () => {
    vi.useFakeTimers();
    try {
      const onclose = vi.fn();
      const closeSheet = vi.fn();
      // The pick list as the layout puts it into the sheet, with the sheet's context.
      const list = createRawSnippet(() => ({
        render: () => '<div></div>',
        setup(target) {
          const picker = mount(PickerList, {
            target,
            props: { pick: { title: 'Time zone', opts: [] }, closeSheet },
            context: getAllContexts(),
          });
          return () => void unmount(picker);
        },
      }));
      const { getByRole } = render(Sheet, { label: 'Time zone', onclose, children: list });
      await fireEvent.click(getByRole('button', { name: 'Close' }));
      expect(getByRole('dialog').style.translate).toBe('0px 48px');
      vi.advanceTimersByTime(380);
      expect(onclose).toHaveBeenCalledTimes(1);
      expect(closeSheet).not.toHaveBeenCalled();
      vi.advanceTimersByTime(20);
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes Escape before the window, where a layout would close it at once, but not under a confirmation', async () => {
    ui.animations = false;
    const atWindow = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
    window.addEventListener('keydown', atWindow);
    try {
      const onclose = vi.fn();
      render(Sheet, { label: 'Menu', onclose, children: body });
      ui.confirm = { title: 'Remove the app?', text: 'Its tile goes away.', run: () => {} };
      await fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onclose).not.toHaveBeenCalled();
      expect(atWindow).toHaveLastReturnedWith(false);
      ui.confirm = null;
      await fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onclose).toHaveBeenCalledTimes(1);
      expect(atWindow).toHaveLastReturnedWith(true);
    } finally {
      window.removeEventListener('keydown', atWindow);
      ui.confirm = null;
      ui.animations = true;
    }
  });

  it('leaves Escape on a toast’s "Undo" to the dialog in front: this sheet, or a form above it', async () => {
    ui.animations = false;
    try {
      const onclose = vi.fn();
      const oncancel = vi.fn();
      render(Sheet, { label: 'Menu', onclose, children: body });
      /** Escape on "Undo" of a toast that comes now. */
      const escape = async () => {
        const toast = render(Toast, { toast: { id: 1, text: 'Deleted', undo: true, error: false }, isMobile: true });
        toast.getByRole('button', { name: 'Undo' }).focus();
        await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
        const { activeElement } = document;
        toast.unmount();
        return activeElement;
      };
      expect(await escape()).toBe(screen.getByRole('dialog', { name: 'Menu' }));
      expect(onclose).toHaveBeenCalledOnce();

      render(SettingsFormDialog, {
        icon: 'ti-plus',
        title: 'Add app',
        text: 'The hub shows the app under its address.',
        ok: 'Add',
        onconfirm: vi.fn(),
        oncancel,
        isMobile: true,
        children: body,
      });
      expect(await escape()).toBe(screen.getByRole('dialog', { name: 'Add app' }));
      expect(oncancel).toHaveBeenCalledOnce();
      expect(onclose).toHaveBeenCalledOnce();
    } finally {
      ui.animations = true;
    }
  });

  it('closes at once without animations', async () => {
    ui.animations = false;
    try {
      const onclose = vi.fn();
      const { container } = render(Sheet, { label: 'Menu', onclose, children: body });
      await fireEvent.keyDown(document, { key: 'Escape' });
      const scrim = container.querySelector('.scrim');
      if (!scrim) throw new Error('no backdrop');
      await fireEvent.mouseDown(scrim);
      expect(onclose).toHaveBeenCalledTimes(2);
    } finally {
      ui.animations = true;
    }
  });

  it('leaves Escape and operation to a level 2 sheet in front and takes focus back afterwards', async () => {
    const onclose = vi.fn();
    const { getByRole, rerender } = render(Sheet, { label: 'Account', onclose, children: body, behind: true });
    const sheet = getByRole('dialog', { hidden: true }) as HTMLElement & { inert: boolean };
    // jsdom does not know `inert` as an attribute; Svelte sets the property.
    expect(sheet.inert).toBe(true);
    expect(sheet).toHaveClass('behind');
    await fireEvent.keyDown(document, { key: 'Escape' });
    expect(onclose).not.toHaveBeenCalled();
    await rerender({ behind: false });
    expect(sheet.inert).toBe(false);
    expect(document.activeElement).toBe(sheet);
  });

  it('closes like the backdrop when dragged down far enough, the backdrop fading along', async () => {
    vi.useFakeTimers();
    try {
      const onclose = vi.fn();
      const { container, getByRole } = render(Sheet, { label: 'Menu', onclose, children: body });
      const sheet = getByRole('dialog');
      const scrim = container.querySelector<HTMLElement>('.scrim');
      Object.defineProperty(sheet, 'offsetHeight', { value: 400 });
      pointer('pointerdown', 100, 100, sheet);
      pointer('pointermove', 100, 110);
      pointer('pointermove', 100, 310);
      expect(sheet.style.translate).toBe('0px 200px');
      expect(scrim?.style.opacity).toBe('0.5');
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 310);
      window.dispatchEvent(new MouseEvent('click'));
      expect(onclose).not.toHaveBeenCalled();
      // While it slides out, Escape does not close it a second time.
      await fireEvent.keyDown(document, { key: 'Escape' });
      expect(onclose).not.toHaveBeenCalled();
      vi.advanceTimersByTime(250);
      expect(onclose).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(400);
      expect(onclose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes once with Escape while a finger holds it past the threshold, not again when the finger lifts', async () => {
    vi.useFakeTimers();
    try {
      // The test keeps it open, as a page does that asks first.
      const onclose = vi.fn();
      const { getByRole } = render(Sheet, { label: 'Menu', onclose, children: body });
      const sheet = getByRole('dialog');
      Object.defineProperty(sheet, 'offsetHeight', { value: 400 });
      pointer('pointerdown', 100, 100, sheet);
      pointer('pointermove', 100, 110);
      pointer('pointermove', 100, 310);
      expect(sheet.style.translate).toBe('0px 200px');
      await fireEvent.keyDown(document, { key: 'Escape' });
      expect(onclose).toHaveBeenCalledTimes(1);
      expect(sheet.style.translate).toBe('');
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 310);
      window.dispatchEvent(new MouseEvent('click'));
      vi.advanceTimersByTime(500);
      expect(onclose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('glides down when closed while it springs back after a short drag', async () => {
    vi.useFakeTimers();
    try {
      const onclose = vi.fn();
      const { getByRole } = render(Sheet, { label: 'Menu', onclose, children: body });
      const sheet = getByRole('dialog');
      Object.defineProperty(sheet, 'offsetHeight', { value: 400 });
      pointer('pointerdown', 100, 100, sheet);
      pointer('pointermove', 100, 110);
      pointer('pointermove', 100, 160);
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 160);
      window.dispatchEvent(new MouseEvent('click'));
      vi.advanceTimersByTime(100);
      await fireEvent.keyDown(document, { key: 'Escape' });
      expect(onclose).not.toHaveBeenCalled();
      expect(sheet.style.translate).toBe('0px 448px');
      vi.advanceTimersByTime(380);
      expect(onclose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes nothing once it has gone while it glides, e.g. with the page: another menu may be open by then', async () => {
    vi.useFakeTimers();
    try {
      const onclose = vi.fn();
      const { unmount } = render(Sheet, { label: 'Menu', onclose, children: body });
      await fireEvent.keyDown(document, { key: 'Escape' });
      vi.advanceTimersByTime(100);
      unmount();
      vi.advanceTimersByTime(400);
      expect(onclose).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips Escape that is already handled, and lies on top as level 2', () => {
    const onclose = vi.fn();
    const { getByRole } = render(Sheet, { label: 'Role', onclose, children: body, level: 2 });
    expect(getByRole('dialog')).toHaveClass('top');
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    event.preventDefault();
    document.dispatchEvent(event);
    expect(onclose).not.toHaveBeenCalled();
  });

  it('lies on a layer of its own above levels 1 and 2 as level 3', () => {
    const { container, getByRole } = render(Sheet, {
      label: 'More colors',
      onclose: () => {},
      children: body,
      level: 3,
    });
    const sheet = getByRole('dialog', { name: 'More colors' });
    expect(sheet).toHaveClass('own');
    expect(sheet).not.toHaveClass('top');
    expect(sheet).toHaveAttribute('data-sheet', '3');
    expect(container.querySelector('.scrim')).toHaveClass('own');
    expect(container.querySelector('.scrim')).not.toHaveClass('top');
  });

  it('keeps levels 1 and 2 off the own layer', () => {
    const one = render(Sheet, { label: 'Menu', onclose: () => {}, children: body });
    expect(one.getByRole('dialog')).not.toHaveClass('own');
    expect(one.container.querySelector('.scrim')).not.toHaveClass('own');
    one.unmount();
    const two = render(Sheet, { label: 'Role', onclose: () => {}, children: body, level: 2 });
    expect(two.getByRole('dialog')).not.toHaveClass('own');
    expect(two.container.querySelector('.scrim')).not.toHaveClass('own');
  });

  describe('focus trap', () => {
    const opener = createRawSnippet(() => ({ render: () => '<div><button>Role</button></div>' }));
    const list = createRawSnippet(() => ({ render: () => '<div><button>Account 1</button></div>' }));

    /** "Account" with "Role" as level 2 above. */
    function stack() {
      const lower = $state({ label: 'Account', onclose: () => {}, children: opener, behind: false });
      const view = render(Sheet, lower);
      const button = view.getByRole('button', { name: 'Role' });
      button.focus();
      const upper = render(Sheet, { label: 'Role', onclose: () => {}, children: list, level: 2 });
      flushSync(() => (lower.behind = true));
      return { lower, upper, button };
    }

    it('jumps to the button in level 1 after level 2 closes, even if level 1 is released only afterwards', async () => {
      const { lower, upper, button } = stack();
      expect(document.activeElement).not.toBe(button);
      // In the same pass: level 2 disappears, then Svelte releases level 1.
      upper.unmount();
      flushSync(() => (lower.behind = false));
      await Promise.resolve();
      expect(document.activeElement).toBe(button);
    });

    it('jumps back too when level 1 is released before level 2 closes', async () => {
      const { lower, upper, button } = stack();
      flushSync(() => (lower.behind = false));
      upper.unmount();
      await Promise.resolve();
      expect(document.activeElement).toBe(button);
    });

    it('does not let Tab behind the sheet', async () => {
      const outside = document.createElement('button');
      document.body.prepend(outside);
      const { getByRole } = render(Sheet, { label: 'Menu', onclose: () => {}, children: list });
      const only = getByRole('button', { name: 'Account 1' });
      only.focus();
      expect(await fireEvent.keyDown(only, { key: 'Tab' })).toBe(false);
      expect(document.activeElement).toBe(only);
      outside.remove();
    });
  });
});
