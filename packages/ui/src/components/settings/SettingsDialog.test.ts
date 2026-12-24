import type { ComponentProps } from 'svelte';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { toastLift } from '../../toast-lift.svelte.ts';
import Toast from '../Toast.svelte';
import SettingsDialog from './SettingsDialog.svelte';

// The dialog itself is tested with the rest of the settings' kit (`settings.test.ts`).
describe('SettingsDialog', () => {
  const signOut = (isMobile: boolean, more: Partial<ComponentProps<typeof SettingsDialog>> = {}) =>
    render(SettingsDialog, {
      icon: 'ti-logout',
      title: 'Sign out other devices?',
      text: 'Every other device is signed out.',
      ok: 'Sign out',
      onconfirm: vi.fn(),
      oncancel: vi.fn(),
      isMobile,
      ...more,
    });

  it('keeps a toast at its usual place on the phone, over Cancel: the action above it stays free', () => {
    const add = vi.spyOn(toastLift, 'addSheet');
    const desktop = vi.spyOn(toastLift, 'addDialog');
    try {
      const phone = signOut(true);
      const foot = phone.container.querySelector('.foot');
      expect(add.mock.calls).toEqual([[foot, false]]);
      expect([...foot!.querySelectorAll('button')].map((b) => b.textContent.trim())).toEqual(['Sign out', 'Cancel']);
      phone.unmount();
      expect(desktop).not.toHaveBeenCalled();

      // On the desktop it moves where it would touch the buttons or the word's field, and then above both.
      const { container } = signOut(false, { word: { word: 'DELETE', label: 'Type DELETE to continue.' } });
      expect(add).toHaveBeenCalledOnce();
      const [[both]] = desktop.mock.calls as [[HTMLElement]];
      expect(both).toBe(container.querySelector('.foot'));
      expect(both).toContainElement(screen.getByLabelText('Type DELETE to continue.'));
      expect(both).not.toHaveTextContent('Every other device is signed out.');
    } finally {
      add.mockRestore();
      desktop.mockRestore();
    }
  });

  it('decides itself on Escape from "Undo" of a toast: not while the action runs, and no layout closes it', async () => {
    const oncancel = vi.fn();
    const behind = vi.fn();
    addEventListener('keydown', behind);
    try {
      const dialog = signOut(false, { busy: true, oncancel });
      render(Toast, { toast: { id: 1, text: 'Backup deleted', undo: true, error: false }, isMobile: false });
      const escape = () => {
        screen.getByRole('button', { name: 'Undo' }).focus();
        return fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      };
      expect(await escape()).toBe(false);
      expect(oncancel).not.toHaveBeenCalled();
      await dialog.rerender({ busy: false });
      expect(await escape()).toBe(false);
      expect(oncancel).toHaveBeenCalledOnce();
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
      expect(behind).not.toHaveBeenCalled();
    } finally {
      removeEventListener('keydown', behind);
    }
  });

  describe('with a word to type, once a toast with "Undo" that had the focus has gone', () => {
    const word = { word: 'RESTORE', label: 'Type RESTORE to continue.' };

    /** `typed` is in the field; Shift+Tab leads from there to "Undo", then the toast goes: pressed, or in time. */
    async function afterUndo(typed: string) {
      const onconfirm = vi.fn();
      signOut(false, { word, onconfirm });
      const field = screen.getByLabelText(word.label);
      // The focus starts there, a moment after the dialog has opened.
      await vi.waitFor(() => expect(field).toHaveFocus());
      await fireEvent.input(field, { target: { value: typed } });
      const toast = render(Toast, {
        toast: { id: 1, text: 'Backup deleted', undo: true, error: false },
        isMobile: false,
      });
      await fireEvent.keyDown(field, { key: 'Tab', shiftKey: true });
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      toast.unmount();
      await vi.waitFor(() => expect(document.body).not.toHaveFocus());
      return { field, onconfirm };
    }

    it('does not take an Enter meant for "Undo" as its answer: the focus stays on the dialog', async () => {
      const { field, onconfirm } = await afterUndo('RESTORE');
      // Held, or pressed a moment too late.
      await fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
      expect(onconfirm).not.toHaveBeenCalled();
      expect(screen.getByRole('alertdialog')).toHaveFocus();
      // Back in the field on purpose, Enter confirms.
      field.focus();
      await fireEvent.keyDown(field, { key: 'Enter' });
      expect(onconfirm).toHaveBeenCalledOnce();
    });

    it('does not take an Enter held from elsewhere in the field either', async () => {
      const { field, onconfirm } = await afterUndo('RESTORE');
      field.focus();
      await fireEvent.keyDown(field, { key: 'Enter', repeat: true });
      expect(onconfirm).not.toHaveBeenCalled();
    });

    it('has the focus in the field again while the word is not complete', async () => {
      const { field, onconfirm } = await afterUndo('REST');
      expect(field).toHaveFocus();
      await fireEvent.keyDown(field, { key: 'Enter' });
      expect(onconfirm).not.toHaveBeenCalled();
    });
  });
});
