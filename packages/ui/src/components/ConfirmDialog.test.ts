// Taken over from Roedy Mail (`apps/web/src/lib/components/ConfirmDialog.test.ts`).
import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import ConfirmDialog from './ConfirmDialog.svelte';
import { confirmValues, type ConfirmDialogValues } from '../shell.ts';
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
});
