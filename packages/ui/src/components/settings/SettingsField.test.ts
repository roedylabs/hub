// A field that may stay empty says so after its label; a greyed-out one takes no input; a password field's eye.
import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectSettings } from '../../settings.svelte.ts';
import { violations } from '../../testing/axe.ts';
import SettingsField from './SettingsField.svelte';

afterEach(() => connectSettings({}));

const field = (extra = {}) =>
  render(SettingsField, { id: 'nm', label: 'Name', value: '', oninput: vi.fn(), isMobile: false, ...extra });

describe('SettingsField', () => {
  it('names an optional field with "(optional)" after its label', async () => {
    const view = field({ optional: true });
    expect(view.getByRole('textbox', { name: 'Name (optional)' })).toBeEnabled();
    expect(await violations(view)).toEqual([]);
  });

  it('says "optional" in German too', () => {
    connectSettings({ lang: () => 'de' });
    const view = field({ label: 'Name', optional: true });
    expect(view.getByRole('textbox', { name: 'Name (optional)' })).toBeInTheDocument();
  });

  it('has no addition without `optional`', () => {
    const view = field();
    expect(view.getByRole('textbox', { name: 'Name' })).toBeInTheDocument();
    expect(view.container.querySelector('.opt')).toBeNull();
  });

  it('greys out and takes no input while disabled, with its placeholder', async () => {
    const view = field({ optional: true, disabled: true, placeholder: 'Only for a single address' });
    const input = view.getByRole('textbox', { name: 'Name (optional)' });
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute('placeholder', 'Only for a single address');
    expect(view.container.querySelector('.field')).toHaveClass('off');
    expect(await violations(view)).toEqual([]);
  });

  it('shows a password with the eye and hides it again', async () => {
    const view = field({ id: 'pw', label: 'App password', type: 'password', value: 'secret' });
    const input = view.getByLabelText('App password', { selector: 'input' });
    expect(input).toHaveAttribute('type', 'password');
    await fireEvent.click(view.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
    await fireEvent.click(view.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
  });

  it('takes from outside whether the password shows', async () => {
    const view = field({ id: 'pw', label: 'App password', type: 'password', value: 'secret', shown: true });
    const input = view.getByLabelText('App password', { selector: 'input' });
    expect(input).toHaveAttribute('type', 'text');
    await view.rerender({ shown: false });
    expect(input).toHaveAttribute('type', 'password');
  });
});
