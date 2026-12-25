// Taken over from Roedy Mail (`apps/web/src/lib/components/ConfirmDialog.test.ts`).
import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ConfirmDialog from './ConfirmDialog.svelte';
import { confirmValues, type ConfirmDialogValues } from '../shell.ts';
import { ui } from '../state/ui.svelte.ts';
import { violations } from '../testing/axe.ts';
import { pointer } from '../testing/pointer.ts';
import { toastLift } from '../toast-lift.svelte.ts';

function values(patch: Partial<ConfirmDialogValues> = {}): ConfirmDialogValues {
  return {
    isMobile: false,
    cf: confirmValues(
      { title: 'Remove Jordan Hale?', text: 'Jordan can no longer sign in.', danger: true, ok: 'Remove user' },
      true,
    ),
    confirmIn: '',
    onConfirmIn: () => {},
    confirmKey: () => {},
    confirmOk: () => {},
    confirmCancel: () => {},
    onConfirmOverlay: () => {},
    ...patch,
  };
}

describe('confirmation', () => {
  it('derives `cf` from the request', () => {
    expect(confirmValues({ title: 'T', text: 'X' }, true)).toEqual({
      title: 'T',
      text: 'X',
      icon: 'ti-help-circle',
      ok: 'Confirm',
      hasCancel: true,
      hasWord: false,
      word: '',
      danger: false,
      okDis: false,
    });
    expect(confirmValues({ title: 'T', text: 'X', word: 'DELETE', noCancel: true }, false)).toMatchObject({
      hasWord: true,
      word: 'DELETE',
      hasCancel: false,
      okDis: true,
    });
  });

  it('asks and focuses the button', async () => {
    const confirmOk = vi.fn();
    const confirmCancel = vi.fn();
    const { getByRole } = render(ConfirmDialog, values({ confirmOk, confirmCancel }));
    const dialog = getByRole('alertdialog', { name: 'Remove Jordan Hale?' });
    expect(dialog).toHaveAccessibleDescription('Jordan can no longer sign in.');
    expect(getByRole('button', { name: 'Remove user' })).toHaveFocus();
    await fireEvent.click(getByRole('button', { name: 'Remove user' }));
    expect(confirmOk).toHaveBeenCalled();
    await fireEvent.click(getByRole('button', { name: 'Cancel' }));
    expect(confirmCancel).toHaveBeenCalled();
  });

  it('has a toast above its buttons on the phone, where they are side by side, and above the word typed there', () => {
    const leave = vi.fn();
    const add = vi.spyOn(toastLift, 'addSheet').mockReturnValue(leave);
    const desktop = vi.spyOn(toastLift, 'addDialog');
    try {
      const phone = render(ConfirmDialog, values({ isMobile: true }));
      expect(add.mock.calls).toEqual([[expect.any(HTMLElement), true]]);
      const [foot] = add.mock.calls[0]!;
      expect([...foot.querySelectorAll('button')].map((b) => b.textContent.trim())).toEqual(['Cancel', 'Remove user']);
      expect(foot).not.toHaveTextContent('Remove Jordan Hale?');
      phone.unmount();
      expect(leave).toHaveBeenCalledOnce();

      const cf = confirmValues({ title: 'Delete account?', text: 'This is final.', word: 'DELETE' }, false);
      const word = render(ConfirmDialog, values({ isMobile: true, cf }));
      expect(add.mock.calls.slice(1)).toEqual([[expect.any(HTMLElement), true]]);
      const [both] = add.mock.calls[1]!;
      expect(both).toContainElement(word.getByRole('textbox', { name: 'Confirmation word' }));
      expect(both).toContainElement(word.getByRole('button', { name: 'Confirm' }));
      expect(both).toHaveTextContent('Type DELETE to continue.');
      expect(both).not.toHaveTextContent('This is final.');

      word.unmount();
      expect(desktop).not.toHaveBeenCalled();

      // On the desktop above the same, but only where it would touch the buttons or the field.
      const { container } = render(ConfirmDialog, values({ cf }));
      expect(add).toHaveBeenCalledTimes(2);
      expect(desktop.mock.calls).toEqual([[container.querySelector('.foot')]]);
      expect(container.querySelector('.foot')).toHaveTextContent('Type DELETE to continue.');
    } finally {
      add.mockRestore();
      desktop.mockRestore();
    }
  });

  it('requires the confirmation word', async () => {
    const onConfirmIn = vi.fn();
    const cf = confirmValues({ title: 'Delete account?', text: 'This is final.', word: 'DELETE' }, false);
    const { getByRole, getByText } = render(ConfirmDialog, values({ cf, onConfirmIn }));
    expect(getByText('Type DELETE to continue.')).toBeInTheDocument();
    const input = getByRole('textbox', { name: 'Confirmation word' });
    expect(input).toHaveFocus();
    await fireEvent.input(input, { target: { value: 'del' } });
    expect(onConfirmIn).toHaveBeenCalled();
    expect(getByRole('button', { name: 'Confirm' })).toHaveAttribute('aria-disabled', 'true');
  });

  /** "Session expired": nothing but the action closes it. */
  const expired = confirmValues({ title: 'Session expired', text: 'Sign in again to continue.', noCancel: true }, true);

  it('takes Escape itself: no layout that listens on the window cancels it at once', async () => {
    const layout = vi.fn();
    window.addEventListener('keydown', layout);
    try {
      const confirmCancel = vi.fn();
      const view = render(ConfirmDialog, values({ confirmCancel }));
      const escape = () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(await escape()).toBe(false);
      // On the desktop at once.
      expect(confirmCancel).toHaveBeenCalledOnce();
      await view.rerender({ cf: expired });
      expect(await escape()).toBe(false);
      expect(confirmCancel).toHaveBeenCalledOnce();
      expect(layout).not.toHaveBeenCalled();
      // Every other key is the layout's.
      expect(await fireEvent.keyDown(document.activeElement!, { key: 'a' })).toBe(true);
      expect(layout).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener('keydown', layout);
    }
  });

  it.each([true, false])('keeps the focus when its backdrop is pressed (phone: %s)', async (isMobile) => {
    const onConfirmOverlay = vi.fn<(event: MouseEvent) => void>();
    const { container, getByRole, getByText } = render(ConfirmDialog, values({ isMobile, onConfirmOverlay }));
    const backdrop = container.querySelector('[data-scrim]') ?? container.firstElementChild!;
    // `fireEvent` says whether the press went on: one that is prevented does not move the focus.
    expect(await fireEvent.mouseDown(backdrop)).toBe(false);
    expect(getByRole('button', { name: 'Remove user' })).toHaveFocus();
    // In the dialog itself the text can be selected.
    expect(await fireEvent.mouseDown(getByText('Jordan can no longer sign in.'))).toBe(true);
    // The desktop's backdrop is the app's to handle.
    expect(onConfirmOverlay.mock.calls.some(([event]) => event.target === container.firstElementChild)).toBe(!isMobile);
  });

  describe('on the phone', () => {
    afterEach(() => {
      ui.animations = true;
      ui.confirmBusy = false;
      ui.confirm = null;
      if (!vi.isFakeTimers()) return;
      // A sheet still on its way would hold up the gestures of the next test.
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    });

    /** The sheet, 400 px high (jsdom lays nothing out), with its backdrop. */
    function sheet(patch: Partial<ConfirmDialogValues> = {}) {
      const confirmCancel = vi.fn();
      const view = render(ConfirmDialog, values({ isMobile: true, confirmCancel, ...patch }));
      const panel = view.getByRole('alertdialog');
      Object.defineProperty(panel, 'offsetHeight', { value: 400 });
      const scrim = view.container.querySelector<HTMLElement>('[data-scrim]');
      if (!scrim) throw new Error('no backdrop');
      return { view, panel, scrim, confirmCancel };
    }
    type Phone = ReturnType<typeof sheet>;

    /** A finger pulls the sheet down by `dy`, stops there and lets go; `held` runs before it does. */
    function drag({ panel }: Phone, dy: number, held?: () => void) {
      pointer('pointerdown', 100, 100, panel);
      pointer('pointermove', 100, 110);
      pointer('pointermove', 100, 110 + dy);
      vi.advanceTimersByTime(200);
      held?.();
      pointer('pointerup', 100, 110 + dy);
      window.dispatchEvent(new MouseEvent('click'));
    }

    const ways: [string, (phone: Phone) => unknown][] = [
      ['its backdrop', ({ scrim }) => fireEvent.click(scrim)],
      ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
      ['Cancel', ({ view }) => fireEvent.click(view.getByRole('button', { name: 'Cancel' }))],
    ];

    it.each(ways)('glides down with %s and cancels only then, once', async (_, close) => {
      vi.useFakeTimers();
      const phone = sheet();
      await close(phone);
      // Out of view; the backdrop next to it fades, not the sheet with it.
      expect(phone.panel.style.translate).toBe('0px 448px');
      expect(phone.panel.style.opacity).toBe('');
      expect(phone.scrim.style.opacity).toBe('0');
      await close(phone);
      vi.advanceTimersByTime(379);
      expect(phone.confirmCancel).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(phone.confirmCancel).toHaveBeenCalledOnce();
    });

    it('follows the finger down and cancels past a third of its height', () => {
      vi.useFakeTimers();
      const phone = sheet();
      drag(phone, 60, () => expect(phone.panel.style.translate).toBe('0px 60px'));
      vi.advanceTimersByTime(1000);
      expect(phone.panel.style.translate).toBe('');
      expect(phone.confirmCancel).not.toHaveBeenCalled();

      drag(phone, 200, () => expect(phone.scrim.style.opacity).toBe('0.5'));
      expect(phone.confirmCancel).not.toHaveBeenCalled();
      vi.advanceTimersByTime(300);
      expect(phone.confirmCancel).toHaveBeenCalledOnce();
    });

    it.each([
      ['without "Cancel"', { cf: expired }, false],
      ['while its action runs', {}, true],
    ])('stays where it is %s', async (_, patch, busy) => {
      vi.useFakeTimers();
      ui.confirmBusy = busy;
      const phone = sheet(patch);
      const still = () => expect(phone.panel.style.translate).toBe('');
      for (const [way, close] of ways) {
        if (way === 'Cancel' && !busy) continue;
        await close(phone);
        still();
      }
      drag(phone, 300, still);
      vi.advanceTimersByTime(1000);
      still();
      expect(phone.confirmCancel).not.toHaveBeenCalled();
    });

    it.each([...ways, ['a drag', (phone) => drag(phone, 200)] satisfies (typeof ways)[number]])(
      'leaves a question that replaces its own while it goes down with %s, and comes back for it',
      async (_, close) => {
        vi.useFakeTimers();
        const ask = (title: string) => ui.ask({ title, text: '', run: () => {} });
        ask('Remove Jordan Hale?');
        const phone = sheet({ confirmCancel: () => ui.confirmCancel() });
        await close(phone);
        ask('Remove Sam Rivera?');
        vi.advanceTimersByTime(1000);
        expect(ui.confirm?.title).toBe('Remove Sam Rivera?');
        expect(phone.panel.style.translate).toBe('');
        // That one cancels like the first.
        await close(phone);
        vi.advanceTimersByTime(1000);
        expect(ui.confirm).toBeNull();
      },
    );

    it('cancels at once without animations', async () => {
      ui.animations = false;
      const phone = sheet();
      for (const [i, [, close]] of ways.entries()) {
        await close(phone);
        expect(phone.confirmCancel).toHaveBeenCalledTimes(i + 1);
      }
    });

    it('takes the focus without scrolling: it starts below the edge, the page would come up with it', () => {
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      try {
        const { view } = sheet();
        expect(view.getByRole('button', { name: 'Remove user' })).toHaveFocus();
        for (const [options] of focus.mock.calls) expect(options).toEqual({ preventScroll: true });
        expect(focus).toHaveBeenCalled();
      } finally {
        focus.mockRestore();
      }
    });

    it('has no accessibility violations', async () => {
      const cf = confirmValues({ title: 'Delete account?', text: 'This is final.', word: 'DELETE' }, false);
      expect(await violations(sheet({ cf }).view)).toEqual([]);
    });
  });
});
