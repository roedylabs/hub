// The settings' building blocks: keyboard and state details the pages rely on.
import { fireEvent, render, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SettingsButton from './SettingsButton.svelte';
import SettingsCode from './SettingsCode.svelte';
import SettingsDialog from './SettingsDialog.svelte';
import SettingsSelect from './SettingsSelect.svelte';
import SettingsSidebar from './SettingsSidebar.svelte';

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

describe('SettingsSidebar', () => {
  const row = (id: string, label: string, extra = {}) => ({
    id,
    label,
    icon: 'ti-lock' as const,
    href: `/settings/${id}`,
    current: false,
    ...extra,
  });

  it('reads a row’s hint with its label, marks a warning and ends with "Back to home"', async () => {
    const goHome = vi.fn((event: MouseEvent) => event.preventDefault());
    const view = render(SettingsSidebar, {
      label: 'Settings',
      backLabel: 'Back to home',
      homeHref: '/',
      goHome,
      groups: [
        {
          label: 'Account',
          rows: [
            row('profile', 'Profile', { current: true }),
            row('security', 'Security', { hint: 'Second step required', warn: true }),
            row('notifications', 'Notifications', { hint: 'Bell off' }),
          ],
        },
      ],
    });
    const nav = view.getByRole('navigation', { name: 'Settings' });
    expect(within(nav).getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page');
    const security = within(nav).getByRole('link', { name: 'Security Second step required' });
    expect(security.querySelector('.hint.warn')).not.toBeNull();
    expect(security.querySelector('.mark')).toHaveAttribute('aria-hidden', 'true');
    const notifications = within(nav).getByRole('link', { name: 'Notifications Bell off' });
    expect(notifications.querySelector('.hint.warn')).toBeNull();
    expect(notifications.querySelector('.mark')).toBeNull();
    const links = within(nav).getAllByRole('link');
    const back = links.at(-1)!;
    expect(back).toHaveAccessibleName('Back to home');
    expect(back).toHaveAttribute('href', '/');
    await fireEvent.click(back);
    expect(goHome).toHaveBeenCalledOnce();
  });
});
