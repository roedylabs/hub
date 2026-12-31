// The field of a setup: its description, the counter, what is hidden with its eye and shortcut, the button in it.
import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { createAttachmentKey } from 'svelte/attachments';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectSettings } from '../../settings.svelte.ts';
import { violations } from '../../testing/axe.ts';
import TextField from './TextField.svelte';

afterEach(() => {
  connectSettings({});
  vi.unstubAllGlobals();
});

const field = (extra: Record<PropertyKey, unknown> = {}) =>
  render(TextField, { id: 'url', label: 'Address', value: '', oninput: vi.fn(), ...extra });

const code = (extra: Record<PropertyKey, unknown> = {}) =>
  field({
    id: 'code',
    label: 'Pairing code',
    icon: 'ti-key',
    value: 'secret',
    secret: { show: 'Show pairing code', hide: 'Hide pairing code' },
    ...extra,
  });

/** Alt+Shift+P as a keydown, with Option's character on macOS as `key`. */
const altShiftP = { key: '∏', code: 'KeyP', altKey: true, shiftKey: true };

describe('TextField', () => {
  it('hands every other attribute, event and attachment to its input', async () => {
    const seen = vi.fn();
    const onfocus = vi.fn();
    const view = field({
      type: 'url',
      name: 'server',
      inputmode: 'url',
      maxlength: 80,
      readonly: true,
      'data-first': '',
      onfocus,
      [createAttachmentKey()]: seen,
    });
    const input = view.getByRole('textbox', { name: 'Address' });
    expect(input).toHaveAttribute('id', 'url');
    expect(input).toHaveAttribute('type', 'url');
    expect(input).toHaveAttribute('name', 'server');
    expect(input).toHaveAttribute('inputmode', 'url');
    expect(input).toHaveAttribute('maxlength', '80');
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveAttribute('data-first', '');
    expect(seen).toHaveBeenCalledExactlyOnceWith(input);
    await fireEvent.focus(input);
    expect(onfocus).toHaveBeenCalledOnce();
    expect(await violations(view)).toEqual([]);
  });

  it('leaves addresses and codes as they are typed, and corrects a name unless told otherwise', () => {
    const attributes = (extra: Record<string, unknown>) => {
      const { container, unmount } = field(extra);
      const input = container.querySelector('input')!;
      const got = [input.getAttribute('autocapitalize'), input.getAttribute('spellcheck')];
      unmount();
      return got;
    };
    for (const type of ['email', 'url']) expect(attributes({ type }), type).toEqual(['none', 'false']);
    expect(attributes({ secret: { show: 'Show', hide: 'Hide' } })).toEqual(['none', 'false']);
    expect(attributes({})).toEqual([null, null]);
    expect(attributes({ spellcheck: 'false' })).toEqual([null, 'false']);
    expect(attributes({ type: 'email', autocapitalize: 'off' })).toEqual(['off', 'false']);
  });

  it('gives the page what was typed and the input, for a limit of its own', async () => {
    const oninput = vi.fn((value: string, input: HTMLInputElement) => {
      input.value = value.slice(0, 3);
    });
    const view = field({ oninput });
    const input = view.getByRole('textbox') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'abcd' } });
    expect(oninput).toHaveBeenCalledExactlyOnceWith('abcd', input);
    expect(input.value).toBe('abc');
  });

  it('shows its hint until something is wrong, then the error in its place', async () => {
    const view = field({ hint: 'As in your browser', describedby: 'rules' });
    const input = view.getByRole('textbox');
    expect(input).toHaveAttribute('aria-describedby', 'rules url-hint');
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(input).toHaveAccessibleDescription('As in your browser');

    await view.rerender({ error: 'Not an address.' });
    expect(view.queryByText('As in your browser')).toBeNull();
    expect(view.getByRole('alert')).toHaveAttribute('id', 'url-err');
    expect(input).toHaveAttribute('aria-describedby', 'rules url-err');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(view.container.querySelector('.ctl')).toHaveClass('bad');
    expect(await violations(view)).toEqual([]);

    // A page that names the error among its own ids sets where it is read.
    await view.rerender({ describedby: 'url-err rules' });
    expect(input).toHaveAttribute('aria-describedby', 'url-err rules');
  });

  it('says every problem in a line of its own, in one alert', async () => {
    const view = field({ error: ['No digits.', 'Too long.'] });
    const lines = within(view.getByRole('alert')).getAllByText(/\.$/);
    expect(lines.map((line) => line.textContent)).toEqual(['No digits.', 'Too long.']);
    await view.rerender({ error: [] });
    expect(view.queryByRole('alert')).toBeNull();
    expect(view.getByRole('textbox')).not.toHaveAttribute('aria-describedby');
  });

  it('says a problem once that is listed twice, and leaves what is still wrong as it is', async () => {
    const view = field({ error: ['No digits.', 'Too long.', 'No digits.'] });
    const lines = () => within(view.getByRole('alert')).getAllByText(/\.$/);
    expect(lines().map((line) => line.textContent)).toEqual(['No digits.', 'Too long.']);
    // The same element: written anew, a screen reader would read it out once more.
    const still = lines()[1];
    await view.rerender({ error: ['Too long.'] });
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toBe(still);
  });

  it('is red on its own where the text of the error shows elsewhere', () => {
    const view = field({ invalid: true });
    expect(view.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('puts its children between the field and the error', () => {
    const view = field({
      error: 'Not an address.',
      children: createRawSnippet(() => ({ render: () => '<p>Checked a minute ago</p>' })),
    });
    const parts = [...view.container.querySelector('.fld')!.children];
    expect(parts.map((el) => el.tagName)).toEqual(['LABEL', 'DIV', 'P', 'DIV']);
    expect(parts[1]).toHaveClass('ctl');
    expect(parts[2]).toHaveTextContent('Checked a minute ago');
    expect(parts[3]).toHaveAttribute('id', 'url-err');
  });

  it('counts from near the limit on, and in red at it', async () => {
    const view = field({ label: 'Name', count: { length: 49, from: 50, max: 64 } });
    const count = view.container.querySelector('#url-count')!;
    expect(count).not.toHaveClass('on');
    expect(view.getByRole('textbox', { name: 'Name' })).not.toHaveAttribute('aria-describedby');
    await view.rerender({ count: { length: 50, from: 50, max: 64 } });
    expect(count).toHaveClass('on');
    expect(count).toHaveTextContent('50 / 64');
    expect(count).not.toHaveClass('full');
    await view.rerender({ count: { length: 64, from: 50, max: 64 }, error: 'Too long.' });
    expect(count).toHaveClass('full');
    expect(view.getByRole('textbox')).toHaveAttribute('aria-describedby', 'url-err url-count');
  });

  it('has a button at its edge that Tab reaches, named and with a shorter tooltip', async () => {
    const onclick = vi.fn();
    const view = field({
      action: { icon: 'ti-restore', label: 'Back to default: Address', title: 'Back to default', onclick },
    });
    const button = view.getByRole('button', { name: 'Back to default: Address' });
    expect(button).toHaveAttribute('title', 'Back to default');
    expect(button).not.toHaveAttribute('tabindex');
    await fireEvent.click(button);
    expect(onclick).toHaveBeenCalledOnce();
    expect(await violations(view)).toEqual([]);
    await view.rerender({ disabled: true });
    expect(button).toBeDisabled();
    expect(view.getByRole('textbox')).toBeDisabled();
  });
});

describe('TextField with a secret', () => {
  it('hides what is typed until the eye shows it, under the page’s names', async () => {
    const view = code();
    const input = view.getByLabelText('Pairing code');
    const eye = view.getByRole('button', { name: 'Show pairing code' });
    expect(input).toHaveAttribute('type', 'password');
    expect(eye).toHaveAttribute('aria-pressed', 'false');
    // Not a stop of the keyboard, which has the shortcut.
    expect(eye).toHaveAttribute('tabindex', '-1');
    expect(await violations(view)).toEqual([]);
    await fireEvent.click(eye);
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveValue('secret');
    expect(eye).toHaveAccessibleName('Hide pairing code');
    expect(eye).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(eye);
    expect(input).toHaveAttribute('type', 'password');
  });

  it('keeps the focus in the field while the mouse presses the eye', async () => {
    const view = code();
    expect(await fireEvent.mouseDown(view.getByRole('button'))).toBe(false);
  });

  it('names its shortcut as the system does, in both languages', () => {
    const said = () => {
      const view = code({ hint: 'From the hub' });
      const got = [
        view.getByLabelText('Pairing code').getAttribute('aria-describedby'),
        view.container.querySelector('#code-kbd')!.textContent,
        view.getByRole('button').title,
      ];
      expect(view.container.querySelector('#code-kbd')).toHaveClass('sr-only');
      view.unmount();
      return got;
    };
    vi.stubGlobal('navigator', { platform: 'Win32' });
    expect(said()).toEqual([
      'code-hint code-kbd',
      'Alt+Shift+P shows or hides what you type',
      'Show pairing code (Alt+Shift+P)',
    ]);
    connectSettings({ lang: () => 'de' });
    expect(said()[1]).toBe('Alt+Shift+P zeigt oder verbirgt die Eingabe');
    vi.stubGlobal('navigator', { platform: 'MacIntel' });
    expect(said()[1]).toBe('Wahltaste+Shift+P zeigt oder verbirgt die Eingabe');
    connectSettings({ lang: () => 'en' });
    expect(said()[2]).toBe('Show pairing code (Option+Shift+P)');
  });

  it('says what the shortcut does in the page’s own words', () => {
    const view = code({
      secret: { show: 'Show code', hide: 'Hide code', shortcut: (keys: string) => `${keys}: show or hide the code` },
    });
    expect(view.getByLabelText('Pairing code')).toHaveAccessibleDescription(/: show or hide the code$/);
  });

  it('switches with Alt+Shift+P and types nothing, also while the key is held; the selection stays', async () => {
    const onkeydown = vi.fn();
    const view = code({ onkeydown });
    const input = view.getByLabelText('Pairing code') as HTMLInputElement;
    input.focus();
    input.setSelectionRange(1, 4, 'backward');
    expect(await fireEvent.keyDown(input, altShiftP)).toBe(false);
    await tick();
    expect(input).toHaveAttribute('type', 'text');
    expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([1, 4, 'backward']);
    expect(await fireEvent.keyDown(input, { ...altShiftP, repeat: true })).toBe(false);
    await tick();
    expect(input).toHaveAttribute('type', 'text');
    // The page hears every key as well.
    expect(onkeydown).toHaveBeenCalledTimes(2);
  });

  it('leaves other keys alone, and Alt+Shift+P in a field that hides nothing', async () => {
    const view = code();
    const input = view.getByLabelText('Pairing code');
    for (const other of [
      { ...altShiftP, ctrlKey: true },
      { ...altShiftP, metaKey: true },
      { ...altShiftP, shiftKey: false },
      { ...altShiftP, altKey: false },
      { ...altShiftP, code: 'KeyO' },
    ])
      expect(await fireEvent.keyDown(input, other)).toBe(true);
    await tick();
    expect(input).toHaveAttribute('type', 'password');
    view.unmount();
    expect(await fireEvent.keyDown(field().getByRole('textbox'), altShiftP)).toBe(true);
  });
});
