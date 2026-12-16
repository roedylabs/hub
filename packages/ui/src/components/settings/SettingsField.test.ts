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

  it('names the language of its value where the page has another one', async () => {
    const view = field({ label: 'Title', lang: 'de', placeholder: 'Neue Funktion' });
    expect(view.getByRole('textbox', { name: 'Title' })).toHaveAttribute('lang', 'de');
    // Label and hint stay in the page's.
    expect(view.container.querySelectorAll('[lang]')).toHaveLength(1);
    await view.rerender({ lang: 'de', multiline: true });
    expect(view.getByRole('textbox', { name: 'Title' })).toHaveAttribute('lang', 'de');
    await view.rerender({ lang: undefined });
    expect(view.getByRole('textbox', { name: 'Title' })).not.toHaveAttribute('lang');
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

  it('takes an action beside the label: a button that names what it does', async () => {
    const onclick = vi.fn();
    const link = { label: 'Default text', name: 'Default text for “Notice”', onclick };
    const view = field({ label: 'Notice', value: 'Back soon', multiline: true, link });
    const action = view.getByRole('button', { name: 'Default text for “Notice”' });
    expect(action).toHaveTextContent('Default text');
    await fireEvent.click(action);
    expect(onclick).toHaveBeenCalledOnce();
    expect(await violations(view)).toEqual([]);
    // Where it leads somewhere it is a link.
    await view.rerender({ link: { label: 'Forgot password?', href: '/login/forgot' } });
    expect(view.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/login/forgot');
  });

  it('says whether a date is incomplete, which its value shows as empty', async () => {
    const oninput = vi.fn();
    const view = field({ id: 'end', label: 'Expected end', type: 'datetime-local', oninput });
    const input = view.getByLabelText('Expected end');
    await fireEvent.input(input, { target: { value: '2026-12-06T14:00' } });
    expect(oninput).toHaveBeenLastCalledWith('2026-12-06T14:00');
    Object.defineProperty(input, 'validity', { value: { badInput: true } });
    await fireEvent.input(input, { target: { value: '' } });
    expect(oninput).toHaveBeenLastCalledWith('', true);
  });

  it('says so when the field is left, where the browser sent no input event', async () => {
    const oninput = vi.fn();
    const view = field({ id: 'end', label: 'Expected end', type: 'datetime-local', oninput });
    const input = view.getByLabelText('Expected end');
    const incomplete = (badInput: boolean) =>
      Object.defineProperty(input, 'validity', { value: { badInput }, configurable: true });
    await fireEvent.blur(input);
    expect(oninput).not.toHaveBeenCalled();
    // Begun in the empty field, then removed again: its value is empty all along.
    incomplete(true);
    await fireEvent.blur(input);
    expect(oninput.mock.calls).toEqual([['', true]]);
    incomplete(false);
    await fireEvent.blur(input);
    expect(oninput.mock.calls).toEqual([['', true], ['']]);
    await fireEvent.blur(input);
    expect(oninput).toHaveBeenCalledTimes(2);
  });

  it('takes from outside whether the password shows', async () => {
    const view = field({ id: 'pw', label: 'App password', type: 'password', value: 'secret', shown: true });
    const input = view.getByLabelText('App password', { selector: 'input' });
    expect(input).toHaveAttribute('type', 'text');
    await view.rerender({ shown: false });
    expect(input).toHaveAttribute('type', 'password');
  });
});
