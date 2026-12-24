import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { toastLift } from '../../toast-lift.svelte.ts';
import Toast from '../Toast.svelte';
import SettingsDialog from './SettingsDialog.svelte';

// The dialog itself is tested with the rest of the settings' kit (`settings.test.ts`).
describe('SettingsDialog', () => {
  const signOut = (isMobile: boolean, more: { busy?: boolean; oncancel?: () => void } = {}) =>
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
    try {
      const phone = signOut(true);
      const buttons = phone.container.querySelector('.btns');
      expect(add.mock.calls).toEqual([[buttons, false]]);
      expect([...buttons!.querySelectorAll('button')].map((b) => b.textContent.trim())).toEqual(['Sign out', 'Cancel']);
      phone.unmount();
      signOut(false);
      expect(add).toHaveBeenCalledOnce();
    } finally {
      add.mockRestore();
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
});
