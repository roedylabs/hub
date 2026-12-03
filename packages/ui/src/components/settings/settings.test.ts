// The settings' building blocks: keyboard and state details the pages rely on.
import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SettingsButton from './SettingsButton.svelte';
import SettingsCode from './SettingsCode.svelte';
import SettingsDialog from './SettingsDialog.svelte';
import SettingsSelect from './SettingsSelect.svelte';

describe('SettingsSelect', () => {
  it('goes from the list itself to the last option with ArrowUp and to the first with ArrowDown', async () => {
    const view = render(SettingsSelect, {
      id: 'pick',
      labelledby: 'pick-l',
      value: 'b',
      isMobile: false,
      onchange: vi.fn(),
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
        { value: 'c', label: 'C' },
      ],
    });
    await fireEvent.click(view.getByRole('button'));
    const list = view.getByRole('listbox');
    const options = view.getAllByRole('option');
    list.focus();
    await fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(options[2]);
    list.focus();
    await fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(options[0]);
    await fireEvent.keyDown(options[0]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(options[2]);
  });
});

describe('SettingsDialog', () => {
  it('keeps Cancel from closing while the action runs', async () => {
    const oncancel = vi.fn();
    const view = render(SettingsDialog, {
      icon: 'ti-logout',
      title: 'Sign out other devices?',
      text: 'Every other device is signed out.',
      ok: 'Sign out',
      busy: true,
      onconfirm: vi.fn(),
      oncancel,
      isMobile: false,
    });
    const cancel = view.getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(cancel);
    expect(oncancel).not.toHaveBeenCalled();
  });
});

describe('SettingsButton', () => {
  it('marks a link disabled or busy like the button', () => {
    const view = render(SettingsButton, { label: 'Open', href: '/x', disabled: true });
    expect(view.getByRole('link', { name: 'Open' })).toHaveAttribute('aria-disabled', 'true');
    view.unmount();
    const busy = render(SettingsButton, { label: 'Open', href: '/x', busy: true });
    const link = busy.getByRole('link', { name: 'Open' });
    expect(link).toHaveAttribute('aria-disabled', 'true');
    expect(link).toHaveAttribute('aria-busy', 'true');
  });
});

describe('SettingsCode', () => {
  it('keeps all six digits of a pasted "123 456" and leaves no letter in the field', async () => {
    const oninput = vi.fn();
    const view = render(SettingsCode, {
      id: 'code',
      appLabel: 'Authenticator app',
      codeLabel: 'Code',
      apps: [{ id: 'a', name: 'Phone', sub: '' }],
      appId: 'a',
      onapp: vi.fn(),
      value: '',
      oninput,
      isMobile: false,
    });
    const field = view.getByLabelText('Code') as HTMLInputElement;
    await fireEvent.input(field, { target: { value: '123 456' } });
    expect(oninput).toHaveBeenLastCalledWith('123456');
    expect(field.value).toBe('123456');
    await fireEvent.input(field, { target: { value: '12a' } });
    expect(oninput).toHaveBeenLastCalledWith('12');
    expect(field.value).toBe('12');
  });
});
