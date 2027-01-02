// The settings' building blocks: keyboard and state details the pages rely on.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectSettings } from '../../settings.svelte.ts';
import { BOARD } from '../../logos.test.data.ts';
import { typedWord, type SettingsAction, type SettingsCardSlot } from '../../settings-frame.ts';
import { ui } from '../../state/ui.svelte.ts';
import { pointer, violations, zoomPage } from '../../testing/index.ts';
import SettingsBar from './SettingsBar.svelte';
import SettingsButton from './SettingsButton.svelte';
import SettingsCard from './SettingsCard.svelte';
import SettingsCode from './SettingsCode.svelte';
import SettingsDialog from './SettingsDialog.svelte';
import SettingsEmpty from './SettingsEmpty.svelte';
import SettingsField from './SettingsField.svelte';
import SettingsFilterChips from './SettingsFilterChips.svelte';
import SettingsHero from './SettingsHero.svelte';
import SettingsIndex from './SettingsIndex.svelte';
import SettingsPage from './SettingsPage.svelte';
import SettingsRow from './SettingsRow.svelte';
import SettingsSegments from './SettingsSegments.svelte';
import SettingsSelect from './SettingsSelect.svelte';
import SettingsSidebar from './SettingsSidebar.svelte';
import SettingsSwitch from './SettingsSwitch.svelte';

/** The window's width (jsdom: 1024 px, the desktop). */
const jsdomWidth = window.innerWidth;
function setWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  window.dispatchEvent(new Event('resize'));
}

afterEach(() => {
  connectSettings({});
  setWidth(jsdomWidth);
});

/** The declarations of `selector` in the styles of a component. */
function styleOf(component: string, selector: string): string {
  const source = readFileSync(join(import.meta.dirname, component), 'utf8');
  const body = source.split(`\n  ${selector} {\n`)[1]?.split('}')[0];
  if (body === undefined) throw new Error(`Rule ${selector} missing in ${component}`);
  return body;
}

/** A row of the sidebar and of the phone's list. */
const navRow = (id: string, label: string, extra = {}) => ({
  id,
  label,
  icon: 'ti-lock' as const,
  href: `/hub/account/${id}`,
  current: false,
  ...extra,
});

/** A page's main action as the page hands it to the frame. */
const invite = (extra: Partial<SettingsAction> = {}): SettingsAction => ({
  label: 'Invite',
  icon: 'ti-user-plus',
  id: 'ad-invite',
  onclick: vi.fn(),
  ...extra,
});

describe('SettingsSelect', () => {
  it('gives a long value a second line on the phone, and its button the room for it', () => {
    expect(styleOf('SettingsSelect.svelte', '.val')).toContain('white-space: nowrap;');
    expect(styleOf('SettingsSelect.svelte', '.mob .val')).toContain('white-space: normal;');
    expect(styleOf('SettingsSelect.svelte', '.btn.mob')).toMatch(/ height: auto;\s+min-height: 44px;/);
  });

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

  const pick = (extra = {}) =>
    render(SettingsSelect, {
      id: 'pick',
      labelledby: 'pick-l',
      value: 'a',
      isMobile: false,
      onchange: vi.fn(),
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
      ...extra,
    });

  it('opens under its button and is not disabled unless asked', async () => {
    const view = pick();
    const button = view.getByRole('button');
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(view.container.querySelector('.pick')).not.toHaveClass('up');
    await fireEvent.click(button);
    expect(view.getByRole('listbox')).toBeInTheDocument();
  });

  it('opens nothing while disabled, keeps the focus and closes an open list', async () => {
    const view = pick({ disabled: true });
    const button = view.getByRole('button');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveClass('off');
    expect(button).not.toBeDisabled();
    await fireEvent.click(button);
    expect(view.queryByRole('listbox')).toBeNull();
    expect(button).toHaveAttribute('aria-expanded', 'false');

    await view.rerender({ disabled: false });
    await fireEvent.click(button);
    expect(view.getByRole('listbox')).toBeInTheDocument();
    await view.rerender({ disabled: true });
    expect(view.queryByRole('listbox')).toBeNull();
  });

  it('returns the focus from a list that closes as the menu is disabled, and leaves it elsewhere', async () => {
    const view = pick();
    const button = view.getByRole('button');
    await fireEvent.click(button);
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getAllByRole('option')[0]));
    await view.rerender({ disabled: true });
    expect(view.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(button);

    await view.rerender({ disabled: false });
    await fireEvent.click(button);
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getAllByRole('option')[0]));
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    await view.rerender({ disabled: true });
    expect(view.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it('opens its list above the button with `up`', async () => {
    const view = pick({ up: true });
    expect(view.container.querySelector('.pick')).toHaveClass('up');
    await fireEvent.click(view.getByRole('button'));
    const options = view.getAllByRole('option');
    await vi.waitFor(() => expect(document.activeElement).toBe(options[0]));
    await fireEvent.keyDown(options[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(options[1]);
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

  /** "Sign out other devices?" on the phone: a sheet. */
  const signOut = (extra = {}) =>
    render(SettingsDialog, {
      icon: 'ti-logout',
      title: 'Sign out other devices?',
      text: 'Every other device is signed out.',
      ok: 'Sign out',
      onconfirm: vi.fn(),
      oncancel: vi.fn(),
      isMobile: true,
      ...extra,
    });

  it('is a sheet with a grab handle on the phone that glides down before Cancel, Escape and the backdrop close it', async () => {
    vi.useFakeTimers();
    try {
      const oncancel = vi.fn();
      const onconfirm = vi.fn();
      const view = signOut({ oncancel, onconfirm });
      const sheet = view.getByRole('alertdialog');
      expect(view.container.querySelector('.grip')).toHaveAttribute('aria-hidden', 'true');
      const closes = [
        () => fireEvent.click(view.getByRole('button', { name: 'Cancel' })),
        () => fireEvent.keyDown(sheet, { key: 'Escape' }),
        () => fireEvent.click(view.container.querySelector('.scrim')!),
      ];
      for (const [i, close] of closes.entries()) {
        await close();
        expect(sheet.style.translate).toBe('0px 48px');
        // Gliding: the action takes no tap.
        await fireEvent.click(view.getByRole('button', { name: 'Sign out' }));
        expect(onconfirm).not.toHaveBeenCalled();
        vi.advanceTimersByTime(380);
        expect(oncancel).toHaveBeenCalledTimes(i + 1);
        // The test keeps it open: back in place.
        vi.advanceTimersByTime(20);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('follows the finger on the phone and closes past 30 %, but neither while the action runs', async () => {
    vi.useFakeTimers();
    try {
      const oncancel = vi.fn();
      const onconfirm = vi.fn();
      const view = signOut({ oncancel, onconfirm, busy: true });
      const sheet = view.getByRole('alertdialog');
      Object.defineProperty(sheet, 'offsetHeight', { value: 300 });
      pointer('pointerdown', 100, 100, sheet);
      pointer('pointermove', 100, 110);
      pointer('pointermove', 100, 250);
      expect(sheet.style.translate).toBe('');
      pointer('pointerup', 100, 250);
      await fireEvent.keyDown(sheet, { key: 'Escape' });
      expect(oncancel).not.toHaveBeenCalled();

      await view.rerender({ busy: false });
      pointer('pointerdown', 100, 100, sheet);
      pointer('pointermove', 100, 110);
      pointer('pointermove', 100, 250);
      expect(sheet.style.translate).toBe('0px 140px');
      vi.advanceTimersByTime(200);
      pointer('pointerup', 100, 250);
      window.dispatchEvent(new MouseEvent('click'));
      // While it slides out, nothing cancels a second time and the action takes no tap.
      await fireEvent.keyDown(sheet, { key: 'Escape' });
      await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
      await fireEvent.click(view.container.querySelector('.scrim')!);
      await fireEvent.click(view.getByRole('button', { name: 'Sign out' }));
      expect(oncancel).not.toHaveBeenCalled();
      vi.advanceTimersByTime(300);
      expect(oncancel).toHaveBeenCalledTimes(1);
      expect(onconfirm).not.toHaveBeenCalled();
      vi.advanceTimersByTime(400);
      expect(oncancel).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  const dialog = (extra = {}) =>
    render(SettingsDialog, {
      icon: 'ti-speakerphone',
      title: 'Turn the banner on?',
      text: 'Everyone sees it at the top of every page.',
      ok: 'Turn on',
      onconfirm: vi.fn(),
      oncancel: vi.fn(),
      isMobile: false,
      ...extra,
    });

  it('asks in the danger tone unless told otherwise', () => {
    const view = dialog();
    expect(view.container.querySelector('.layer')).not.toHaveClass('accent');
    expect(view.getByRole('button', { name: 'Turn on' })).toHaveClass('danger');
  });

  it('asks in the accent for what is not dangerous: the soft tile and the primary button', async () => {
    const onconfirm = vi.fn();
    const view = dialog({ tone: 'accent', onconfirm });
    expect(view.getByRole('alertdialog', { name: 'Turn the banner on?' })).toBeInTheDocument();
    expect(view.container.querySelector('.layer')).toHaveClass('accent');
    const ok = view.getByRole('button', { name: 'Turn on' });
    expect(ok).toHaveClass('primary');
    expect(ok).not.toHaveClass('danger');
    await fireEvent.click(ok);
    expect(onconfirm).toHaveBeenCalledOnce();
  });

  it('takes the typed word from its caller, which may check it itself (`ui.confirmIn`)', async () => {
    const word = { word: 'RESTORE', label: 'Type RESTORE to continue.' };
    const view = dialog({ word });
    const field = view.getByLabelText('Type RESTORE to continue.');
    expect(view.getByRole('button', { name: 'Turn on' })).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.input(field, { target: { value: 'restore' } });
    expect(view.getByRole('button', { name: 'Turn on' })).not.toHaveAttribute('aria-disabled', 'true');
    view.unmount();

    const typed = dialog({ word, typed: 'Restore ' });
    expect(typed.getByLabelText('Type RESTORE to continue.')).toHaveValue('Restore ');
    expect(typed.getByRole('button', { name: 'Turn on' })).not.toHaveAttribute('aria-disabled', 'true');
    typed.unmount();

    // While the action runs the word stays as it was confirmed (read-only, still reachable).
    const busy = dialog({ word, typed: 'RESTORE', busy: true });
    expect(busy.getByLabelText('Type RESTORE to continue.')).toHaveAttribute('readonly');
  });

  it('compares the typed word the same way in every browser locale (`typedWord`, also `ui.confirmReady`)', () => {
    expect(typedWord(' wiederherstellen ', 'WIEDERHERSTELLEN')).toBe(true);
    expect(typedWord('restor', 'RESTORE')).toBe(false);
    // A Turkish browser uppercases "i" to "İ" by default: neither the helper nor the dialog follows it.
    const spy = vi.spyOn(String.prototype, 'toLocaleUpperCase').mockImplementation(function (
      this: string,
      locales?: Intl.LocalesArgument,
    ) {
      return (locales === undefined ? this.replace(/i/g, 'İ') : this).toUpperCase();
    });
    try {
      expect(typedWord('wiederherstellen', 'WIEDERHERSTELLEN')).toBe(true);
      const view = dialog({ word: { word: 'WIEDERHERSTELLEN', label: 'Type it.' }, typed: 'wiederherstellen' });
      expect(view.getByRole('button', { name: 'Turn on' })).not.toHaveAttribute('aria-disabled', 'true');
    } finally {
      spy.mockRestore();
    }
  });

  it('says "One moment …" while the action runs, in English and German, unless the page names what happens', () => {
    const view = dialog({ busy: true });
    const ok = view.getByRole('button', { name: 'One moment …' });
    expect(ok).toHaveAttribute('aria-busy', 'true');
    expect(view.queryByRole('button', { name: 'Turn on' })).toBeNull();
    view.unmount();

    connectSettings({ lang: () => 'de' });
    const german = dialog({ busy: true });
    expect(german.getByRole('button', { name: 'Einen Moment …' })).toHaveAttribute('aria-busy', 'true');
    expect(german.getByRole('button', { name: 'Abbrechen' })).toBeInTheDocument();
    german.unmount();
    connectSettings({});

    const named = dialog({ busy: true, busyLabel: 'Signing out …' });
    expect(named.getByRole('button', { name: 'Signing out …' })).toBeInTheDocument();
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

  it('is 48 px high as a page’s main action and keeps its usual height otherwise', () => {
    const view = render(SettingsButton, { label: 'Invite', main: true });
    const main = view.getByRole('button', { name: 'Invite' });
    expect(main).toHaveClass('main');
    expect(main).toHaveInlineStyle({ height: '48px' });
    view.unmount();
    const usual = render(SettingsButton, { label: 'Invite' }).getByRole('button', { name: 'Invite' });
    expect(usual).not.toHaveClass('main');
    expect(usual).toHaveInlineStyle({ height: '42px' });
  });

  it('writes its text in the size it is given, a link too, and in its own otherwise', () => {
    const view = render(SettingsButton, { label: 'Send', fontSize: 15 });
    expect(view.getByRole('button', { name: 'Send' }).style.fontSize).toBe('15px');
    view.unmount();
    const link = render(SettingsButton, { label: 'Open', href: '/x', fontSize: 15 });
    expect(link.getByRole('link', { name: 'Open' }).style.fontSize).toBe('15px');
    link.unmount();
    expect(render(SettingsButton, { label: 'Send' }).getByRole('button', { name: 'Send' }).style.fontSize).toBe('');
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

  it('gives the app’s name and last use a second line each where one is too narrow, and grows with them', () => {
    for (const text of ['.aname', '.asub']) expect(styleOf('SettingsCode.svelte', text)).not.toContain('nowrap');
    expect(styleOf('SettingsCode.svelte', '.app')).toMatch(/ min-height: 54px;/);
    expect(styleOf('SettingsCode.svelte', '.app')).not.toMatch(/ height:/);
  });

  it('shows just the code without apps: the code of an app being added', () => {
    const view = render(SettingsCode, {
      id: 'code',
      codeLabel: 'Code from the new app',
      value: '',
      oninput: vi.fn(),
      isMobile: true,
    });
    expect(view.getByLabelText('Code from the new app')).toBeInTheDocument();
    expect(view.queryByRole('button')).toBeNull();
    expect(view.container.querySelector('.app')).toBeNull();
  });

  describe('list of apps', () => {
    let next: HTMLButtonElement;
    beforeEach(() => (next = document.body.appendChild(document.createElement('button'))));
    afterEach(() => next.remove());

    /** The list open, with the focus on the chosen app. */
    async function opened() {
      const onapp = vi.fn();
      const view = render(SettingsCode, {
        id: 'code',
        appLabel: 'Authenticator app',
        codeLabel: 'Code',
        apps: [
          { id: 'a', name: 'Phone', sub: 'Never used' },
          { id: 'b', name: 'Tablet', sub: 'Used yesterday' },
        ],
        appId: 'b',
        onapp,
        value: '',
        oninput: vi.fn(),
        isMobile: false,
      });
      await fireEvent.click(view.getByRole('button', { name: /Tablet/ }));
      const chosen = view.getByRole('option', { selected: true });
      await vi.waitFor(() => expect(chosen).toHaveFocus());
      return { view, list: view.getByRole('listbox'), chosen, onapp };
    }

    it.each(['the code', 'the page'])(
      'closes with a click on %s beside it, not on the press before it',
      async (where) => {
        const { view, list, onapp } = await opened();
        const there = where === 'the code' ? view.getByLabelText('Code') : next;
        await fireEvent.mouseDown(there);
        // The press takes the focus along.
        there.focus();
        await tick();
        expect(list).toBeInTheDocument();
        await fireEvent.mouseUp(there);
        await fireEvent.click(there);
        expect(list).not.toBeInTheDocument();
        expect(there).toHaveFocus();
        expect(onapp).not.toHaveBeenCalled();
      },
    );

    it('closes when the focus goes on beside it, and stays when it goes nowhere', async () => {
      const { list, chosen } = await opened();
      // Another window.
      chosen.blur();
      await tick();
      expect(list).toBeInTheDocument();
      // "/": the search.
      next.focus();
      await tick();
      expect(list).not.toBeInTheDocument();
      expect(next).toHaveFocus();
    });

    it('stays open with a click on the list itself, and its button closes it', async () => {
      const { view, list } = await opened();
      await fireEvent.mouseDown(list);
      await fireEvent.click(list);
      expect(list).toBeInTheDocument();
      const button = view.getByRole('button', { name: /Tablet/ });
      await fireEvent.mouseDown(button);
      button.focus();
      await fireEvent.click(button);
      expect(list).not.toBeInTheDocument();
      expect(button).toHaveAttribute('aria-expanded', 'false');
    });

    it('waits under a dialog laid over the page, which gives the focus back to its app', async () => {
      const { list, chosen } = await opened();
      const over = document.body.appendChild(document.createElement('div'));
      over.setAttribute('aria-modal', 'true');
      const retry = over.appendChild(document.createElement('button'));
      retry.focus();
      await fireEvent.click(retry);
      expect(list).toBeInTheDocument();
      over.remove();
      chosen.focus();
      await tick();
      expect(list).toBeInTheDocument();
      expect(chosen).toHaveFocus();
    });
  });
});

describe('SettingsEmpty', () => {
  it('gives its title an id, so a card without a head can be named by it', () => {
    const view = render(SettingsEmpty, {
      icon: 'ti-cloud-off',
      title: 'Couldn’t load the settings',
      titleId: 'err-title',
      text: 'That didn’t work.',
      alert: true,
      isMobile: false,
    });
    expect(view.getByRole('alert')).toHaveTextContent('Couldn’t load the settings');
    expect(view.container.querySelector('#err-title')).toHaveTextContent('Couldn’t load the settings');
  });
});

describe('SettingsSidebar', () => {
  const row = navRow;

  it('reads a row’s hint with its label, marks a warning and ends with its last page', () => {
    const view = render(SettingsSidebar, {
      label: 'Settings',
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
    // No title: the header names the area, the nav keeps the name for screen readers; the groups start at the top.
    expect(within(nav).queryByText('Settings')).toBeNull();
    expect(nav.firstElementChild).toHaveClass('glabel', 'first');
    expect(within(nav).getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page');
    const security = within(nav).getByRole('link', { name: 'Security Second step required' });
    expect(security.querySelector('.hint.warn')).not.toBeNull();
    expect(security.querySelector('.mark')).toHaveAttribute('aria-hidden', 'true');
    const notifications = within(nav).getByRole('link', { name: 'Notifications Bell off' });
    expect(notifications.querySelector('.hint.warn')).toBeNull();
    expect(notifications.querySelector('.mark')).toBeNull();
    // No way home in it: that is the header's apps menu.
    expect(within(nav).getAllByRole('link').at(-1)).toBe(notifications);
    expect(nav.lastElementChild).toHaveClass('rows');
  });

  const sidebar = (extra = {}) =>
    render(SettingsSidebar, {
      label: 'Administration',
      groups: [
        { rows: [row('users', 'Users', { current: true }), row('apps', 'Apps')] },
        {
          label: 'System',
          rows: [row('updates', 'Updates', { badge: { count: 2, label: '2 updates available' } })],
        },
      ],
      ...extra,
    });

  it('shows a count as a badge and reads it as what it counts', () => {
    const view = sidebar();
    const updates = view.getByRole('link', { name: 'Updates 2 updates available' });
    const badge = updates.querySelector('.badge')!;
    expect(badge).toHaveTextContent(/^2$/);
    expect(badge).toHaveAttribute('aria-hidden', 'true');
    expect(view.getByRole('link', { name: 'Apps' }).querySelector('.badge')).toBeNull();
  });

  it('starts a group without a label at the top and labels the next one as usual', () => {
    const view = sidebar();
    const labels = [...view.container.querySelectorAll('.glabel')];
    expect(labels.map((l) => l.textContent?.trim())).toEqual(['System']);
    expect(labels[0]).not.toHaveClass('first');
    expect(view.getByRole('navigation', { name: 'Administration' }).firstElementChild).toHaveClass('rows');
    expect(view.getByRole('link', { name: 'Users' })).toHaveAttribute('aria-current', 'page');
  });

  it('starts with the first group’s label at the top, the next one spaced as a group’s', () => {
    const view = sidebar({
      label: 'Settings',
      groups: [
        { label: 'Personal', rows: [row('profile', 'Profile', { current: true })] },
        { label: 'Display & language', rows: [row('appearance', 'Appearance')] },
      ],
    });
    const nav = view.getByRole('navigation', { name: 'Settings' });
    const names = within(nav)
      .getAllByRole('link')
      .map((l) => l.textContent?.trim());
    expect(names).toEqual(['Profile', 'Appearance']);
    const [personal, display] = [...view.container.querySelectorAll('.glabel')];
    expect(nav.firstElementChild).toBe(personal);
    expect(personal).toHaveClass('first');
    expect(display).not.toHaveClass('first');
  });
});

describe('SettingsIndex', () => {
  const account = {
    name: 'Ada Example',
    email: 'ada@example.com',
    initials: 'AE',
    bg: 'var(--acc)',
    fg: 'var(--accink)',
    href: '/hub/account/profile',
  };
  const groups = [
    { rows: [navRow('users', 'Users', { sub: 'People and invitations' })] },
    {
      label: 'System',
      rows: [
        navRow('updates', 'Updates', {
          sub: 'New versions of the hub and the apps',
          badge: { count: 1, label: '1 update available' },
        }),
      ],
    },
  ];

  it('opens with the account card where the list has one', () => {
    const view = render(SettingsIndex, { label: 'Settings', account, groups, version: 'Roedy Hub 1.0.0' });
    expect(view.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    const links = view.getAllByRole('link');
    expect(links[0]).toHaveAccessibleName('Ada Example ada@example.com');
    expect(links[0]).toHaveAttribute('href', '/hub/account/profile');
    expect(view.getByText('Roedy Hub 1.0.0')).toBeInTheDocument();
  });

  it('lists the groups without the account card: the administration’s pages', () => {
    const view = render(SettingsIndex, { label: 'Administration', groups });
    expect(view.container.querySelector('.acct')).toBeNull();
    const links = view.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAccessibleName('Users People and invitations');
  });

  it('keeps a group without a label as a box of its own and reads a badge as what it counts', () => {
    const view = render(SettingsIndex, { label: 'Administration', groups });
    const boxes = [...view.container.querySelectorAll('.group')];
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toHaveClass('plain');
    expect(boxes[1]).not.toHaveClass('plain');
    // The label is a heading, to get from group to group.
    const headings = view.getAllByRole('heading', { level: 2 });
    expect(headings.map((h) => [h.textContent, h.parentElement])).toEqual([['System', boxes[1]]]);
    const updates = view.getByRole('link', {
      name: 'Updates New versions of the hub and the apps 1 update available',
    });
    expect(updates.querySelector('.badge')).toHaveTextContent(/^1$/);
    expect(updates.querySelector('.badge')).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows the account’s photo in place of its initials', () => {
    const view = render(SettingsIndex, { label: 'Account', account: { ...account, photo: '/a.png' }, groups });
    const card = view.getByRole('link', { name: 'Ada Example ada@example.com' });
    expect(card.querySelector('.av img')).toHaveAttribute('src', '/a.png');
    expect(card.querySelector('.av')).not.toHaveTextContent('AE');
  });

  it('marks what needs attention', () => {
    const rows = [
      navRow('profile', 'Profile', { sub: 'Ada Example · ada@example.com' }),
      navRow('security', 'Security', { sub: 'Only 2 recovery codes left', warn: true }),
      navRow('apps', 'Apps', { sub: 'Add, pair, and order apps.' }),
    ];
    const view = render(SettingsIndex, { label: 'Account', groups: [{ rows }] });
    const links = view.getAllByRole('link');
    expect(links.map((link) => !!link.querySelector('.mark'))).toEqual([false, true, false]);
    // The mark is for the eye: the words say it.
    expect(links[1]).toHaveAccessibleName('Security Only 2 recovery codes left');
    expect(links[1]!.querySelector('.mark')).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows every text in full: an address as a whole on its line, with places to break at for a short one', async () => {
    for (const text of ['.name', '.mail', '.sub']) {
      expect(styleOf('SettingsIndex.svelte', text)).not.toMatch(/nowrap|ellipsis/);
    }
    const rows = [
      navRow('profile', 'Profile', { sub: 'Ada Example · ada@example.com' }),
      navRow('apps', 'Apps', { sub: 'Add, pair, and order apps; who gets access.' }),
    ];
    const view = render(SettingsIndex, { label: 'Account', account, groups: [{ rows }] });
    const [card, profile, apps] = view.getAllByRole('link');
    const breaks = (el?: Element | null) => el?.querySelectorAll('wbr[aria-hidden="true"]').length;
    expect(card).toHaveAccessibleName('Ada Example ada@example.com');
    expect(breaks(card!.querySelector('.mail'))).toBe(2);
    expect(profile).toHaveAccessibleName('Profile Ada Example · ada@example.com');
    expect(profile!.querySelector('.sub .addr')).toHaveTextContent(/^ada@example\.com$/);
    expect(breaks(profile!.querySelector('.sub .addr'))).toBe(2);
    expect(apps!.querySelector('.addr')).toBeNull();
    expect(breaks(apps)).toBe(0);

    // Another name: the address is found again.
    const renamed = [navRow('profile', 'Profile', { sub: 'Ada · ada@example.com' })];
    await view.rerender({ groups: [{ rows: renamed }] });
    expect(profile!.querySelector('.sub .addr')).toHaveTextContent(/^ada@example\.com$/);
  });

  it('lets a long word break at its soft hyphens on a phone with less room than drawn', async () => {
    const rows = [navRow('profile', 'Profile', { sub: 'Ada Example · ada@example.com' })];
    const view = render(SettingsIndex, { label: 'Account', groups: [{ rows }] });
    setWidth(320);
    await tick();
    expect(view.container.querySelector('.index')).toHaveClass('tight');
    setWidth(390);
    await tick();
    expect(view.container.querySelector('.index')).not.toHaveClass('tight');
    connectSettings({ fontSize: () => 'large' });
    await tick();
    expect(view.container.querySelector('.index')).toHaveClass('tight');
  });

  it('keeps the line of a value free until it is known, and leaves it out when there is none', () => {
    const rows = [navRow('security', 'Security', { sub: null }), navRow('general', 'General', { sub: '' })];
    const view = render(SettingsIndex, { label: 'Account', groups: [{ rows }] });
    const [security, general] = view.getAllByRole('link');
    expect(security!.querySelector('.sub')).toHaveAttribute('aria-hidden', 'true');
    expect(security).toHaveAccessibleName('Security');
    expect(general!.querySelector('.sub')).toBeNull();
  });
});

describe('SettingsBar', () => {
  const bar = (action: SettingsAction | null) =>
    render(SettingsBar, { title: 'Users', backLabel: 'Back: Administration', onback: vi.fn(), action });

  it('shows Back and the title only without a main action', () => {
    const view = bar(null);
    expect(view.getAllByRole('button')).toHaveLength(1);
    expect(view.getByRole('button', { name: 'Back: Administration' })).toBeInTheDocument();
    expect(view.getByText('Users')).toBeInTheDocument();
  });

  it('shows the page’s main action as a tile named by its label', async () => {
    const action = invite();
    const view = bar(action);
    const tile = view.getByRole('button', { name: 'Invite' });
    expect(tile).toHaveClass('act');
    expect(tile).toHaveAttribute('id', 'ad-invite');
    expect(tile).not.toHaveAttribute('aria-busy');
    expect(tile.querySelector('.spin')).toBeNull();
    await fireEvent.click(tile);
    expect(action.onclick).toHaveBeenCalledOnce();
  });

  it('hides the tile while the action is disabled', () => {
    const view = bar(invite({ disabled: true }));
    expect(view.queryByRole('button', { name: 'Invite' })).toBeNull();
    expect(view.getAllByRole('button')).toHaveLength(1);
  });

  it('shows the spinner while the action runs, names it by the busy label and ignores taps', async () => {
    const action = invite({ label: 'Check now', icon: 'ti-refresh', busy: true, busyLabel: 'Checking …' });
    const view = bar(action);
    const tile = view.getByRole('button', { name: 'Checking …' });
    expect(tile).toHaveAttribute('aria-busy', 'true');
    expect(tile).toHaveAttribute('aria-disabled', 'true');
    expect(tile.querySelector('.spin')).not.toBeNull();
    await fireEvent.click(tile);
    expect(action.onclick).not.toHaveBeenCalled();
  });
});

describe('SettingsPage', () => {
  const card = createRawSnippet<[string]>((name) => ({ render: () => `<section data-card="${name()}"></section>` }));
  const slot = (key: string, col: SettingsCardSlot['col']): SettingsCardSlot => ({ key, col, card, arg: key });
  const cards = [slot('a', 'full'), slot('b', 'L'), slot('c', 'R'), slot('d', 'L')];
  /** A wide desktop (two columns) unless the test says otherwise. */
  const page = (extra = {}) =>
    render(SettingsPage, {
      title: 'Users',
      lead: 'People and invitations.',
      cards,
      isMobile: false,
      isWide: true,
      ...extra,
    });
  const spans = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLElement>('.stack')].map((stack) => [
      stack.style.gridColumn,
      [...stack.querySelectorAll('[data-card]')].map((c) => c.getAttribute('data-card')).join(''),
    ]);

  it('shows title and lead and the cards in two columns of stacks, as before', () => {
    const view = page();
    const h1 = view.getByRole('heading', { level: 1, name: 'Users' });
    expect(h1).not.toHaveClass('sr-only');
    expect(view.getByText('People and invitations.')).toHaveClass('lead');
    expect(view.queryByRole('button')).toBeNull();
    const root = view.container.querySelector('.page')!;
    expect(root).not.toHaveClass('bar');
    expect(root).not.toHaveClass('hero');
    expect(spans(view.container)).toEqual([
      ['1 / -1', 'a'],
      ['1', 'bd'],
      ['2', 'c'],
    ]);
  });

  it('shows the page’s main action beside the title on the desktop, in the accent or quiet', async () => {
    const action = invite();
    const view = page({ action });
    const button = view.getByRole('button', { name: 'Invite' });
    expect(button).toHaveAttribute('id', 'ad-invite');
    expect(button).toHaveClass('main');
    expect(button).toHaveClass('primary');
    expect(button.closest('.head')).not.toBeNull();
    await fireEvent.click(button);
    expect(action.onclick).toHaveBeenCalledOnce();

    await view.rerender({ action: invite({ label: 'Check now', tone: 'quiet', busy: true, busyLabel: 'Checking …' }) });
    const busy = view.getByRole('button', { name: 'Checking …' });
    expect(busy).toHaveClass('quiet');
    expect(busy).toHaveAttribute('aria-busy', 'true');

    await view.rerender({ action: invite({ label: 'Test connection', disabled: true }) });
    expect(view.getByRole('button', { name: 'Test connection' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('leaves the main action to the bar on the phone', () => {
    const view = page({ action: invite(), isMobile: true });
    expect(view.queryByRole('button', { name: 'Invite' })).toBeNull();
    expect(view.getByRole('heading', { level: 1, name: 'Users' })).toHaveClass('sr-only');
  });

  it('keeps the title for screen readers on the desktop too when the hero carries the name', () => {
    const view = page({ title: 'Ada Example', lead: undefined, titleHidden: true, focusTitle: true });
    const h1 = view.getByRole('heading', { level: 1, name: 'Ada Example' });
    expect(h1).toHaveClass('sr-only');
    expect(document.activeElement).toBe(h1);
    expect(view.container.querySelector('.lead')).toBeNull();
    expect(view.container.querySelector('.page')).toHaveClass('hero');
  });

  it('leaves room under the cards while a bar lies over the bottom', async () => {
    const view = page({ isMobile: true, bar: 'unsaved' });
    const root = view.container.querySelector('.page')!;
    expect(root).toHaveClass('mob', 'bar');
    expect(root).not.toHaveClass('sel');
    await view.rerender({ bar: 'selection' });
    expect(root).toHaveClass('mob', 'bar', 'sel');
    await view.rerender({ bar: null });
    expect(root).not.toHaveClass('bar');
    expect(root).not.toHaveClass('sel');
  });

  it('stands in one column under COLS2 px beside the full sidebar', async () => {
    const view = page({ isWide: false, isNarrow: false });
    const root = view.container.querySelector('.page')!;
    expect(root).toHaveClass('single');
    // The desktop's room around it: not the narrow desktop's.
    expect(root).not.toHaveClass('narrow');
    expect(spans(view.container)).toEqual([['1 / -1', 'abcd']]);
    // From COLS2 px on: the two columns again.
    await view.rerender({ isWide: true });
    expect(root).not.toHaveClass('single');
    expect(spans(view.container)).toEqual([
      ['1 / -1', 'a'],
      ['1', 'bd'],
      ['2', 'c'],
    ]);
  });

  it('follows the window: one column under COLS2 px, two from there on', async () => {
    setWidth(1200);
    const view = page({ isWide: undefined });
    const root = view.container.querySelector('.page')!;
    expect(root).toHaveClass('single');
    expect(root).not.toHaveClass('narrow');
    expect(spans(view.container)).toEqual([['1 / -1', 'abcd']]);
    setWidth(1440);
    await vi.waitFor(() => expect(root).not.toHaveClass('single'));
    expect(spans(view.container)[2]).toEqual(['2', 'c']);
  });

  it('stands in one column on the narrow desktop', async () => {
    const view = page({ isNarrow: true });
    const root = view.container.querySelector('.page')!;
    expect(root).toHaveClass('narrow', 'single');
    expect(root).not.toHaveClass('mob');
    expect(spans(view.container)).toEqual([['1 / -1', 'abcd']]);
    // The desktop's head stays: the title beside the main action.
    await view.rerender({ action: invite() });
    expect(view.getByRole('button', { name: 'Invite' }).closest('.head')).not.toBeNull();
    // The phone is not the narrow desktop.
    await view.rerender({ isMobile: true });
    expect(root).not.toHaveClass('narrow');
    expect(root).not.toHaveClass('single');
    expect(root).toHaveClass('mob');
  });

  it('gives the focus back to its control when a card changes its stack: another width', async () => {
    const buttons = createRawSnippet<[string]>((name) => ({
      render: () =>
        `<section data-card="${name()}"><button>${name()} one</button><button>${name()} two</button></section>`,
    }));
    const view = page({ cards: cards.map((c) => ({ ...c, card: buttons })) });
    view.getByRole('button', { name: 'c two' }).focus();
    // One column: c leaves the right stack for the only one and is built anew there.
    await view.rerender({ isNarrow: true });
    expect(spans(view.container)).toEqual([['1 / -1', 'abcd']]);
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'c two' })));
    // Two columns again: back into the right stack.
    await view.rerender({ isNarrow: false });
    expect(spans(view.container)[2]).toEqual(['2', 'c']);
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'c two' })));
    // The focus outside the cards stays where it is.
    const outside = view.getByRole('heading', { level: 1 });
    outside.focus();
    await view.rerender({ isNarrow: true });
    await tick();
    expect(document.activeElement).toBe(outside);
  });

  it('brings the cards in one after another, in the page’s order across the columns', async () => {
    const view = page({ cards: [...cards, slot('e', 'R'), slot('f', 'L'), slot('g', 'R')] });
    const delays = () =>
      [...view.container.querySelectorAll<HTMLElement>('.cell')]
        .map((cell) => `${cell.dataset.key} ${cell.style.getPropertyValue('--card-delay')}`)
        .sort();
    const inOrder = ['a 0ms', 'b 40ms', 'c 80ms', 'd 120ms', 'e 160ms', 'f 200ms', 'g 200ms'];
    expect(delays()).toEqual(inOrder);
    await view.rerender({ isMobile: true });
    expect(delays()).toEqual(inOrder);
    expect(styleOf('SettingsCard.svelte', '.card')).toMatch(
      /animation: suPop [^;]+ both;[^}]+animation-delay: var\(--card-delay, 0ms\);/,
    );
  });

  it('gives the focus to the heading when the card with it goes: a failed load that came after all', async () => {
    const failed = createRawSnippet(() => ({ render: () => '<section><button>Try again</button></section>' }));
    const view = page({ cards: [{ key: 'err', col: 'full', card: failed }] });
    view.getByRole('button', { name: 'Try again' }).focus();
    await view.rerender({ cards });
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('heading', { level: 1 })));
    // On the phone as well, where only screen readers have the heading.
    await view.rerender({ isMobile: true, cards: [{ key: 'err', col: 'full', card: failed }] });
    view.getByRole('button', { name: 'Try again' }).focus();
    await view.rerender({ cards });
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('heading', { level: 1 })));
    // What has the focus by then keeps it.
    await view.rerender({ isMobile: false, cards: [{ key: 'err', col: 'full', card: failed }], action: invite() });
    view.getByRole('button', { name: 'Try again' }).focus();
    const loaded = view.rerender({ cards });
    view.getByRole('button', { name: 'Invite' }).focus();
    await loaded;
    await tick();
    expect(document.activeElement).toBe(view.getByRole('button', { name: 'Invite' }));
  });

  it('gives the focus to the button of an open list when its focused option goes with the card', async () => {
    // A select as `SettingsSelect` draws it: the button, its list while open, then the card's next control.
    let listOpen = true;
    const select = createRawSnippet<[string]>((name) => ({
      render: () =>
        `<section data-card="${name()}"><div class="pick">` +
        `<button aria-haspopup="listbox" aria-expanded="${listOpen}">${name()} pick</button>` +
        (listOpen
          ? `<div role="listbox"><button role="option">${name()} x</button><button role="option">${name()} y</button></div>`
          : '') +
        `</div><button>${name()} after</button></section>`,
    }));
    const view = page({ cards: cards.map((c) => ({ ...c, card: select })) });
    view.getByRole('option', { name: 'c x' }).focus();
    // One column: c is built anew with its list closed – by its place the focus would go to "c after".
    listOpen = false;
    await view.rerender({ isNarrow: true });
    expect(spans(view.container)).toEqual([['1 / -1', 'abcd']]);
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'c pick' })));
    expect(view.queryByRole('option', { name: 'c x' })).toBeNull();
    // The list's button itself keeps its place as before.
    await view.rerender({ isNarrow: false });
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'c pick' })));
  });

  it('counts a card’s controls without the options of its open lists when it changes its stack', async () => {
    // Two lists, then the card's next control. With both open, the options of the first lie before the second button
    // and before "after", and the card built anew has none.
    let listsOpen = true;
    const pick = (name: string, n: number) =>
      `<div class="pick"><button aria-haspopup="listbox" aria-expanded="${listsOpen}">${name} pick ${n}</button>` +
      (listsOpen
        ? `<div role="listbox"><button role="option">${name} ${n} x</button>` +
          `<button role="option">${name} ${n} y</button></div>`
        : '') +
      '</div>';
    const selects = createRawSnippet<[string]>((name) => ({
      render: () =>
        `<section data-card="${name()}">${pick(name(), 1)}${pick(name(), 2)}<button>${name()} after</button></section>`,
    }));
    const view = page({ cards: cards.map((c) => ({ ...c, card: selects })) });
    view.getByRole('option', { name: 'c 2 y' }).focus();
    // One column: c is built anew with its lists closed – the second list's button takes the focus.
    listsOpen = false;
    await view.rerender({ isNarrow: true });
    expect(spans(view.container)).toEqual([['1 / -1', 'abcd']]);
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'c pick 2' })));
    // Two columns, c drawn with its lists open: then the control after them, the lists closed again.
    listsOpen = true;
    await view.rerender({ isNarrow: false });
    await vi.waitFor(() => expect(view.getByRole('option', { name: 'c 1 x' })).toBeInTheDocument());
    view.getByRole('button', { name: 'c after' }).focus();
    listsOpen = false;
    await view.rerender({ isNarrow: true });
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'c after' })));
  });
});

describe('SettingsSwitch', () => {
  it('takes an ID, so that the focus can go to it, and a click unless it is locked', async () => {
    const onchange = vi.fn();
    const view = render(SettingsSwitch, { id: 'sw', on: true, labelledby: 'sw-l', onchange });
    const button = view.getByRole('switch');
    expect(button).toBeChecked();
    document.getElementById('sw')?.focus();
    expect(button).toHaveFocus();
    await fireEvent.click(button);
    expect(onchange).toHaveBeenCalledOnce();
    await view.rerender({ id: undefined, disabled: true });
    expect(button).not.toHaveAttribute('id');
    await fireEvent.click(button);
    expect(onchange).toHaveBeenCalledOnce();
  });

  it('names itself in a list with a switch per row, with what its state means as the tooltip', async () => {
    const view = render(SettingsSwitch, {
      on: false,
      label: 'Mail switched on',
      tip: 'Switched off',
      onchange: vi.fn(),
    });
    const button = view.getByRole('switch', { name: 'Mail switched on' });
    expect(button).not.toBeChecked();
    expect(button).not.toHaveAttribute('aria-labelledby');
    await fireEvent.pointerEnter(button, { pointerType: 'mouse' });
    await vi.waitFor(() => expect(ui.tip?.text).toBe('Switched off'));
    expect(await violations(view.container)).toEqual([]);
    ui.tip = null;
  });
});

describe('SettingsSegments', () => {
  const options = [
    { value: 'en', label: 'English' },
    { value: 'de', label: 'German', warn: true },
  ];
  const segments = (extra = {}) => {
    const onchange = vi.fn();
    const view = render(SettingsSegments, { labelledby: 'seg-l', options, value: 'en', onchange, ...extra });
    return { ...view, onchange };
  };

  it('picks an option by click and by arrow key', async () => {
    const view = segments();
    const [english, german] = view.getAllByRole('radio');
    expect(english).toHaveAttribute('aria-checked', 'true');
    expect(english).not.toHaveAttribute('aria-disabled');
    expect(english).toHaveAttribute('tabindex', '0');
    await fireEvent.click(german!);
    expect(view.onchange).toHaveBeenCalledWith('de');
    english!.focus();
    await fireEvent.keyDown(english!, { key: 'ArrowRight' });
    expect(view.onchange).toHaveBeenCalledTimes(2);
  });

  it('takes no click, no arrow key and no tab stop while disabled', async () => {
    const view = segments({ disabled: true });
    const [english, german] = view.getAllByRole('radio');
    for (const option of [english!, german!]) {
      expect(option).toHaveAttribute('aria-disabled', 'true');
      expect(option).toHaveAttribute('tabindex', '-1');
    }
    expect(english).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(german!);
    await fireEvent.keyDown(english!, { key: 'ArrowRight' });
    expect(view.onchange).not.toHaveBeenCalled();
  });

  it('marks an option that needs a look with a dot and names it with the warning', () => {
    const view = segments({ warnLabel: 'text missing' });
    const german = view.getByRole('radio', { name: 'German, text missing' });
    expect(german.querySelector('.dot')).toHaveAttribute('aria-hidden', 'true');
    const english = view.getByRole('radio', { name: 'English' });
    expect(english.querySelector('.dot')).toBeNull();
    expect(english).not.toHaveAttribute('aria-label');
  });

  it('names the dot itself where the page gives it no label, so it is never silent', () => {
    const view = segments();
    expect(view.getByRole('radio', { name: 'German, needs attention' }).querySelector('.dot')).not.toBeNull();
    expect(view.getByRole('radio', { name: 'English' })).not.toHaveAttribute('aria-label');
    view.unmount();

    connectSettings({ lang: () => 'de' });
    expect(segments().getByRole('radio', { name: 'German, braucht Aufmerksamkeit' })).toBeInTheDocument();
  });

  it('gives a long label some of the others’ room where there is less than drawn, across a row', async () => {
    const view = segments({ wide: true });
    setWidth(320);
    await tick();
    expect(view.getByRole('radiogroup')).toHaveClass('tight');
    setWidth(360);
    await tick();
    expect(view.getByRole('radiogroup')).not.toHaveClass('tight');
    connectSettings({ fontSize: () => 'large' });
    await tick();
    expect(view.getByRole('radiogroup')).toHaveClass('tight');
    await view.rerender({ wide: false });
    expect(view.getByRole('radiogroup')).not.toHaveClass('tight');
  });
});

describe('SettingsFilterChips', () => {
  it('scrolls its line by the pixels of a zoomed page', async () => {
    const undo = zoomPage(1.25);
    const chip = (value: string) => ({ value, label: value, icon: 'ti-user' as const, count: null, countLabel: '' });
    const view = render(SettingsFilterChips, {
      label: 'Status',
      single: true,
      all: chip('All'),
      chips: ['Active', 'Invited', 'Suspended'].map(chip),
      value: [],
      onchange: vi.fn(),
      isMobile: true,
    });
    // Without a layout yet there is nothing to scroll.
    await tick();
    const line = view.getByRole('radiogroup');
    const scrollTo = vi.fn();
    line.scrollTo = scrollTo;
    // Of its own pixels the line is 300 wide, and the last chip ends 421 from its start.
    vi.spyOn(line, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 375, 50));
    const last = view.getByRole('radio', { name: 'Suspended' });
    vi.spyOn(last, 'getBoundingClientRect').mockReturnValue(new DOMRect(321 * 1.25, 0, 125, 40));
    await view.rerender({ value: ['Suspended'] });
    await tick();
    undo();
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ left: 124, behavior: 'smooth' });
  });
});

describe('SettingsField', () => {
  const field = (extra = {}) => {
    const oninput = vi.fn();
    const onenter = vi.fn();
    const view = render(SettingsField, {
      id: 'f',
      label: 'Link',
      value: '',
      oninput,
      onenter,
      isMobile: false,
      ...extra,
    });
    return { ...view, oninput, onenter };
  };

  it('takes an address with the URL keyboard', async () => {
    const view = field({ type: 'url', inputmode: 'url', placeholder: 'https://' });
    const input = view.getByLabelText('Link') as HTMLInputElement;
    expect(input.tagName).toBe('INPUT');
    expect(input).toHaveAttribute('type', 'url');
    expect(input).toHaveAttribute('inputmode', 'url');
    expect(input).toHaveAttribute('placeholder', 'https://');
    await fireEvent.input(input, { target: { value: 'https://example.com' } });
    expect(view.oninput).toHaveBeenLastCalledWith('https://example.com');
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(view.onenter).toHaveBeenCalledOnce();
  });

  it('takes a date with its time', async () => {
    const view = field({
      label: 'Ends',
      type: 'datetime-local',
      value: '2026-12-24T18:00',
      hint: 'In your time zone.',
    });
    const input = view.getByLabelText('Ends') as HTMLInputElement;
    expect(input).toHaveAttribute('type', 'datetime-local');
    expect(input.value).toBe('2026-12-24T18:00');
    expect(input).toHaveAccessibleDescription('In your time zone.');
    await fireEvent.input(input, { target: { value: '2026-12-31T23:59' } });
    expect(view.oninput).toHaveBeenLastCalledWith('2026-12-31T23:59');
  });

  it('is a text area for a longer text: Enter starts a new line, hint and error describe it', async () => {
    const view = field({
      label: 'Notice',
      multiline: true,
      value: 'Back soon.',
      placeholder: 'We are updating the hub.',
      maxlength: 500,
      error: 'Up to 500 characters.',
    });
    const area = view.getByLabelText('Notice') as HTMLTextAreaElement;
    expect(area.tagName).toBe('TEXTAREA');
    expect(area).toHaveAttribute('rows', '3');
    expect(area.value).toBe('Back soon.');
    expect(area).toHaveAttribute('placeholder', 'We are updating the hub.');
    expect(area).toHaveAttribute('maxlength', '500');
    expect(area).toHaveAttribute('aria-invalid', 'true');
    expect(area).toHaveAccessibleDescription('Up to 500 characters.');
    expect(view.getByRole('alert')).toHaveTextContent('Up to 500 characters.');
    await fireEvent.input(area, { target: { value: 'Back soon.\nThanks.' } });
    expect(view.oninput).toHaveBeenLastCalledWith('Back soon.\nThanks.');
    await fireEvent.keyDown(area, { key: 'Enter' });
    expect(view.onenter).not.toHaveBeenCalled();
    expect(view.queryByRole('button')).toBeNull();
  });

  it('takes the focus as a text area too', () => {
    const view = field({ label: 'Notice', multiline: true, focus: true });
    expect(document.activeElement).toBe(view.getByLabelText('Notice'));
  });
});

describe('SettingsRow', () => {
  const controls = createRawSnippet(() => ({ render: () => '<button type="button">Copy</button>' }));
  const row = (extra = {}) => {
    const view = render(SettingsRow, { id: 'r', label: 'Address', controls, isMobile: false, ...extra });
    return { ...view, row: view.container.querySelector('.row') };
  };

  it('gives way to a text without room beside the controls, unless they lie under it already or are columns', async () => {
    const view = row();
    expect(view.row).toHaveClass('gives');
    await view.rerender({ stack: 'never' });
    expect(view.row).not.toHaveClass('gives');
    expect(view.row).not.toHaveClass('stack');
    await view.rerender({ isMobile: true });
    expect(view.row).not.toHaveClass('gives');
    expect(view.row).not.toHaveClass('stack');
    await view.rerender({ stack: true });
    expect(view.row).toHaveClass('stack');
    expect(view.row).not.toHaveClass('gives');
    await view.rerender({ isMobile: false });
    expect(view.row).toHaveClass('gives');
    await view.rerender({ controls: undefined });
    expect(view.row).not.toHaveClass('gives');
  });

  it('breaks a long address or command beside its button, not what else a value says', async () => {
    const view = row({ val: 'http://mail.internal:8080', valStyle: 'mono' });
    expect(view.row).not.toHaveClass('gives');
    await view.rerender({ valStyle: 'code' });
    expect(view.row).not.toHaveClass('gives');
    await view.rerender({ val: '1.5.0', valStyle: 'plain' });
    expect(view.row).toHaveClass('gives');
  });

  it('puts a long value under the text on the desktop, but not beside the chevron of a row that is a link', async () => {
    const view = row({ controls: undefined, val: '/customer-relationship-management/calendar', valStyle: 'mono' });
    expect(view.row).toHaveClass('gives');
    await view.rerender({ nav: { href: '/calendar', label: 'Calendar' } });
    expect(view.row).not.toHaveClass('gives');
    // On the phone it stands under the description anyway.
    await view.rerender({ nav: null, isMobile: true });
    expect(view.row).not.toHaveClass('gives');
  });

  it('gives an address as its value places to break at, which leave its text as it is, and other values none', async () => {
    const view = row({ val: 'http://mail.internal:8080', valStyle: 'mono' });
    const value = () => view.container.querySelector('.val')!;
    expect(value()).toHaveTextContent('http://mail.internal:8080');
    for (const wbr of value().querySelectorAll('wbr[aria-hidden="true"]')) wbr.replaceWith('|');
    expect(value().textContent).toBe('http://mail.|internal:8080');
    await view.rerender({ val: 'December 12, 2026', valStyle: 'plain' });
    expect(value().querySelector('wbr')).toBeNull();
  });

  it('gives an identifier as its label places to break at, since not every browser breaks at its hyphens', async () => {
    const view = row({ label: '0193a5e2-7c41-5a8c1e4b6d20', labelStyle: 'mono' });
    const label = () => view.container.querySelector('.lbl')!;
    expect(label()).toHaveTextContent('0193a5e2-7c41-5a8c1e4b6d20');
    for (const wbr of label().querySelectorAll('wbr[aria-hidden="true"]')) wbr.replaceWith('|');
    expect(label().textContent).toBe('0193a5e2-|7c41-|5a8c1e4b6d20');
    await view.rerender({ label: 'Two-step sign-in', labelStyle: 'plain' });
    expect(label().querySelector('wbr')).toBeNull();
  });

  it('as a card is a control of its own: gives way under a press, its ring with a gap, symbol and mark smaller', () => {
    const style = (selector: string) => styleOf('SettingsRow.svelte', `.row.card${selector}`);
    expect(style(':not(.locked):active')).toContain('transform: scale(0.98);');
    expect(style(' .hit:focus-visible')).toMatch(/outline-width: var\(--ring-w\);\s+outline-offset: 2px;/);
    expect(style(' .tile :global(svg)')).toContain('font-size: 19px;');
    expect(style(' .mark')).toContain('font-size: 14px;');
  });
});

describe('SettingsHero’s title', () => {
  const title = (text: string) =>
    render(SettingsHero, {
      id: 'person',
      eyebrowLogo: BOARD,
      eyebrow: 'Invitation',
      title: text,
      text: 'Invitation pending',
      isMobile: true,
    }).container.querySelector('#st-g-person')!;

  it('gives an address places to break at, which leave its text as it is', () => {
    const address = title('casey.new@example.com');
    expect(address.textContent).toBe('casey.new@example.com');
    for (const wbr of address.querySelectorAll('wbr[aria-hidden="true"]')) wbr.replaceWith('|');
    expect(address.textContent).toBe('casey.|new@|example.|com');
  });

  it('gives a name none', () => {
    const name = title('Alex Example-Smith Jr.');
    expect(name.querySelector('wbr')).toBeNull();
    expect(name.textContent).toBe('Alex Example-Smith Jr.');
  });
});

describe('SettingsRow as a radio option', () => {
  const role = (radio: Record<string, unknown> | null, extra = {}) =>
    render(SettingsRow, {
      id: 'role-admin',
      label: 'Administrator',
      desc: 'Manages people, apps and the organization.',
      tile: { icon: 'ti-crown' },
      isMobile: false,
      radio: radio && { checked: false, onpick: vi.fn(), ...radio },
      ...extra,
    });
  const tile = (view: ReturnType<typeof role>) => view.container.querySelector<HTMLElement>('.tile')!;

  it('is a plain row without `radio`', () => {
    const view = role(null);
    expect(view.queryByRole('radio')).toBeNull();
    expect(view.container.querySelector('.mark')).toBeNull();
    expect(view.container.querySelector('.row')).not.toHaveClass('radio');
    expect(view.container.querySelector('.row')).not.toHaveClass('nav');
  });

  it('is one radio over the whole row, named by the label and described by the description', () => {
    const view = role({ id: 'role-r-admin' });
    const radio = view.getByRole('radio', { name: 'Administrator' });
    expect(radio).toHaveClass('hit');
    expect(radio).toHaveAttribute('id', 'role-r-admin');
    expect(radio).toHaveAccessibleDescription('Manages people, apps and the organization.');
    expect(radio).not.toBeChecked();
    expect(radio).not.toHaveAttribute('aria-disabled');
    expect(radio).not.toHaveAttribute('data-opens-dialog');
    expect(view.container.querySelector('.row')).toHaveClass('radio', 'nav');
  });

  it('names no description where the row has none', () => {
    const view = role({}, { desc: undefined });
    expect(view.getByRole('radio', { name: 'Administrator' })).not.toHaveAttribute('aria-describedby');
  });

  it('shows the choice with the mark at its end and the tilted accent tile', async () => {
    const view = role({});
    const mark = view.container.querySelector('.main > .mark')!;
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(mark).not.toHaveClass('on');
    expect(tile(view).style.background).toBe('var(--surface)');
    expect(tile(view).style.transform).toBe('rotate(0deg)');

    await view.rerender({ radio: { checked: true, onpick: vi.fn() } });
    expect(view.getByRole('radio')).toBeChecked();
    expect(mark).toHaveClass('on');
    expect(tile(view).style.background).toBe('var(--acc)');
    expect(tile(view).style.color).toBe('var(--accink)');
    expect(tile(view).style.boxShadow).toBe('var(--sh-edge)');
    expect(tile(view).style.transform).toBe('rotate(-6deg)');
  });

  it('keeps a tile colour the page sets', () => {
    const view = role({ checked: true }, { tile: { icon: 'ti-crown', bg: 'var(--honey)', rotate: 0 } });
    expect(tile(view).style.background).toBe('var(--honey)');
    expect(tile(view).style.transform).toBe('rotate(0deg)');
  });

  it('picks with a click anywhere on the row, but not what is chosen already', async () => {
    const onpick = vi.fn();
    const view = role({ onpick });
    await fireEvent.click(view.getByRole('radio'));
    expect(onpick).toHaveBeenCalledOnce();
    await view.rerender({ radio: { checked: true, onpick } });
    await fireEvent.click(view.getByRole('radio'));
    expect(onpick).toHaveBeenCalledOnce();
  });

  it('is locked while disabled: no pick, no hover, and dimmed unless it is the choice', async () => {
    const onpick = vi.fn();
    const view = role({ disabled: true, onpick });
    const row = view.container.querySelector('.row')!;
    const radio = view.getByRole('radio');
    expect(radio).toHaveAttribute('aria-disabled', 'true');
    expect(radio).not.toBeDisabled();
    expect(row).toHaveClass('locked', 'dim');
    await fireEvent.click(radio);
    expect(onpick).not.toHaveBeenCalled();

    await view.rerender({ radio: { checked: true, disabled: true, onpick } });
    expect(row).toHaveClass('locked');
    expect(row).not.toHaveClass('dim');
  });

  it('marks an option that asks first', () => {
    const view = role({ opensDialog: true });
    expect(view.getByRole('radio')).toHaveAttribute('data-opens-dialog');
  });
});

describe('SettingsCard’s banner', () => {
  const actions = createRawSnippet(() => ({ render: () => '<button type="button">Manage users</button>' }));
  const card = (extra = {}) =>
    render(SettingsCard, {
      id: 'del',
      title: 'Delete account',
      isMobile: true,
      banner: {
        tone: 'info',
        icon: 'ti-shield',
        title: 'You’re the only administrator',
        text: 'Make someone else an administrator first.',
        actions,
      },
      ...extra,
    });
  const buttons = (view: ReturnType<typeof card>) => view.getByRole('button', { name: 'Manage users' }).parentElement!;

  it('starts its buttons under the symbol on a small phone, beside it on a larger one and the desktop', async () => {
    const view = card({ isSmallPhone: true });
    expect(view.getByRole('status')).toHaveTextContent('You’re the only administrator');
    expect(buttons(view)).toHaveClass('bacts', 'under');
    await view.rerender({ isSmallPhone: false });
    expect(buttons(view)).not.toHaveClass('under');
    await view.rerender({ isSmallPhone: true, isMobile: false });
    expect(buttons(view)).not.toHaveClass('under');
  });

  it('follows the window: a small phone under SMALL_PHONE px', async () => {
    setWidth(390);
    const view = card();
    expect(buttons(view)).toHaveClass('under');
    setWidth(430);
    await vi.waitFor(() => expect(buttons(view)).not.toHaveClass('under'));
  });

  it('gives the focus to the card’s title when it goes with the button that had it', async () => {
    const again = createRawSnippet(() => ({ render: () => '<button type="button">Try again</button>' }));
    const failed = {
      tone: 'err',
      icon: 'ti-cloud-off',
      title: 'Not loaded',
      text: 'Please try again.',
      actions: again,
    } as const;
    const view = card({ banner: failed });
    const title = view.getByRole('heading', { level: 2 });
    view.getByRole('button', { name: 'Try again' }).focus();
    // While it stays, such as with its button busy, so does the focus.
    await view.rerender({ banner: { ...failed, text: 'It failed again.' } });
    await tick();
    expect(document.activeElement).toBe(view.getByRole('button', { name: 'Try again' }));
    await view.rerender({ banner: null });
    await vi.waitFor(() => expect(document.activeElement).toBe(title));
    // The focus elsewhere stays there.
    title.blur();
    await view.rerender({ banner: failed });
    await view.rerender({ banner: null });
    await tick();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('SettingsCard as a radio group', () => {
  const option = (id: string, label: string, checked: boolean, extra = '') =>
    `<button type="button" role="radio" id="${id}" aria-checked="${checked}" aria-label="${label}"${extra}></button>`;
  const rows = (...options: string[]) => createRawSnippet(() => ({ render: () => `<div>${options.join('')}</div>` }));
  const card = (children: ReturnType<typeof rows>, extra = {}) =>
    render(SettingsCard, {
      id: 'urole',
      title: 'Role',
      desc: 'What this person may do.',
      isMobile: false,
      children,
      ...extra,
    });
  const two = () => rows(option('r-admin', 'Administrator', false), option('r-user', 'User', true));

  it('is a plain box without `radio`', () => {
    const view = card(two());
    expect(view.queryByRole('radiogroup')).toBeNull();
    expect(view.container.querySelector('.box')).not.toHaveAttribute('aria-labelledby');
    expect(view.getByRole('radio', { name: 'User' })).not.toHaveAttribute('tabindex');
  });

  it('makes its box a radio group named by the title, with one tab stop on the choice', async () => {
    const view = card(two(), { radio: true });
    const group = view.getByRole('radiogroup', { name: 'Role' });
    expect(group).toHaveClass('box');
    expect(view.getByRole('radio', { name: 'User' })).toHaveAttribute('tabindex', '0');
    expect(view.getByRole('radio', { name: 'Administrator' })).toHaveAttribute('tabindex', '-1');
    expect(await violations(view)).toEqual([]);
  });

  it('moves and picks with the arrow keys, wrapping at the ends', async () => {
    const view = card(two(), { radio: true });
    const admin = view.getByRole('radio', { name: 'Administrator' });
    const user = view.getByRole('radio', { name: 'User' });
    const picked = vi.fn();
    admin.addEventListener('click', picked);
    user.focus();
    await fireEvent.keyDown(user, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(admin);
    expect(picked).toHaveBeenCalledOnce();
    await fireEvent.keyDown(admin, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(user);
  });

  it('only moves the focus where the page says a pick does more', async () => {
    const view = card(two(), { radio: { select: false } });
    const admin = view.getByRole('radio', { name: 'Administrator' });
    const user = view.getByRole('radio', { name: 'User' });
    const picked = vi.fn();
    admin.addEventListener('click', picked);
    user.focus();
    await fireEvent.keyDown(user, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(admin);
    expect(picked).not.toHaveBeenCalled();
  });

  it('follows its options without setting the group up anew', async () => {
    const view = card(two(), { radio: true });
    const admin = view.getByRole('radio', { name: 'Administrator' });
    const user = view.getByRole('radio', { name: 'User' });
    const picked = vi.fn();
    admin.addEventListener('click', picked);
    const removed = vi.spyOn(view.getByRole('radiogroup'), 'removeEventListener');
    for (const [radio, times] of [
      [{ select: false }, 0],
      [true, 1],
    ] as const) {
      await view.rerender({ radio });
      user.focus();
      await fireEvent.keyDown(user, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(admin);
      expect(picked).toHaveBeenCalledTimes(times);
    }
    expect(removed).not.toHaveBeenCalled();
  });

  it('leaves locked options out of the keyboard: a locked group has no tab stop', () => {
    const locked = ' aria-disabled="true"';
    const view = card(rows(option('r-admin', 'Administrator', true, locked), option('r-user', 'User', false, locked)), {
      radio: true,
    });
    expect(view.getByRole('radio', { name: 'Administrator' })).toHaveAttribute('tabindex', '-1');
    expect(view.getByRole('radio', { name: 'User' })).toHaveAttribute('tabindex', '-1');
  });

  it('stops listening and gives the tab stops back when it is a plain box again', async () => {
    const view = card(two(), { radio: true });
    const admin = view.getByRole('radio', { name: 'Administrator' });
    const user = view.getByRole('radio', { name: 'User' });
    expect(admin).toHaveAttribute('tabindex', '-1');
    await view.rerender({ radio: false });
    expect(view.queryByRole('radiogroup')).toBeNull();
    // Without the arrow keys every option is reached with Tab again.
    expect(admin).not.toHaveAttribute('tabindex');
    expect(user).not.toHaveAttribute('tabindex');
    user.focus();
    await fireEvent.keyDown(user, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(user);
    expect(admin).not.toBe(document.activeElement);
  });
});
