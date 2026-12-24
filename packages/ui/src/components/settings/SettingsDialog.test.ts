import { render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { toastLift } from '../../toast-lift.svelte.ts';
import SettingsDialog from './SettingsDialog.svelte';

// The dialog itself is tested with the rest of the settings' kit (`settings.test.ts`).
describe('SettingsDialog', () => {
  const signOut = (isMobile: boolean) =>
    render(SettingsDialog, {
      icon: 'ti-logout',
      title: 'Sign out other devices?',
      text: 'Every other device is signed out.',
      ok: 'Sign out',
      onconfirm: vi.fn(),
      oncancel: vi.fn(),
      isMobile,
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
});
