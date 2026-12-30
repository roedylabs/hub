// What every dialog does with the focus (`focustrap`): it starts inside, Tab keeps it there, and closing hands it back
// to what opened the dialog, also where that lies in another dialog.
import { fireEvent, render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabbables } from '../actions/focustrap.ts';
import { licenseValues, parseLicenseList } from '../licenses.svelte.ts';
import { confirmValues } from '../shell.ts';
import CommandPalette from './CommandPalette.svelte';
import ConfirmDialog from './ConfirmDialog.svelte';
import LicensesDialog from './LicensesDialog.svelte';
import SettingsDialog from './settings/SettingsDialog.svelte';
import SettingsFormDialog from './settings/SettingsFormDialog.svelte';
import Sheet from './Sheet.svelte';
import ShortcutsDialog from './ShortcutsDialog.svelte';

const noop = () => {};
const children = createRawSnippet(() => ({ render: () => '<p><button>One</button><button>Two</button></p>' }));

const palette = () =>
  render(CommandPalette, {
    palQ: '',
    palRows: [
      {
        g: 'Help',
        label: 'Shortcuts',
        icon: 'ti-keyboard',
        hasHdr: true,
        sel: true,
        k: '?',
        hasKey: true,
        run: noop,
        hover: noop,
      },
    ],
    palEmpty: false,
    onPalQ: noop,
    onPalKey: noop,
    onPalOverlay: noop,
  });

const confirmation = (isMobile: boolean) =>
  render(ConfirmDialog, {
    isMobile,
    cf: confirmValues({ title: 'Remove Jordan Hale?', text: 'Jordan can no longer sign in.' }, true),
    confirmIn: '',
    onConfirmIn: noop,
    confirmKey: noop,
    confirmOk: noop,
    confirmCancel: noop,
    onConfirmOverlay: noop,
  });

const licenses = () => {
  const list = parseLicenseList({
    version: 1,
    packages: [{ name: 'little-helper', version: '0.4.2', license: 'MIT', origin: 'web', texts: [0] }],
    texts: ['MIT License …'],
  });
  const ctx = { close: noop, retry: noop, setQ: noop, setSeg: noop, setExp: noop };
  const lic = licenseValues({ status: 'ok', list, appName: 'Roedy Mail', q: '', seg: 'web', exp: null }, ctx);
  return render(LicensesDialog, { lic, mobile: false });
};

const question = (isMobile: boolean) =>
  render(SettingsDialog, {
    icon: 'ti-logout',
    title: 'Sign out other devices?',
    text: 'Every other device is signed out.',
    ok: 'Sign out',
    onconfirm: noop,
    oncancel: noop,
    isMobile,
  });

const form = (isMobile: boolean) =>
  render(SettingsFormDialog, {
    icon: 'ti-user-plus',
    title: 'Invite people',
    text: 'They get an email with a link to set up their account.',
    ok: 'Send invitations',
    onconfirm: noop,
    oncancel: noop,
    isMobile,
    children,
  });

interface Dialog {
  name: string;
  open: () => { container: HTMLElement; unmount: () => void };
  /** What has the focus once it is open; the dialog itself without it. */
  start?: string;
}

const DIALOGS: Dialog[] = [
  { name: 'CommandPalette', open: palette, start: 'input' },
  { name: 'ConfirmDialog', open: () => confirmation(false), start: '[data-cf-ok]' },
  { name: 'LicensesDialog', open: licenses, start: 'input' },
  { name: 'Sheet', open: () => render(Sheet, { label: 'Menu', onclose: noop, children }) },
  {
    name: 'ShortcutsDialog',
    open: () => render(ShortcutsDialog, { shortcuts: [], closeHelp: noop, onHelpOverlay: noop }),
  },
  { name: 'SettingsDialog', open: () => question(false), start: '#st-dlg-c' },
  { name: 'SettingsFormDialog', open: () => form(false), start: '#st-fm-c' },
  { name: 'ConfirmDialog on the phone', open: () => confirmation(true), start: '[data-cf-ok]' },
  { name: 'SettingsDialog on the phone', open: () => question(true), start: '#st-dlg-c' },
  { name: 'SettingsFormDialog on the phone', open: () => form(true), start: '#st-fm-c' },
];

describe('the focus of a dialog', () => {
  let opener: HTMLButtonElement;

  beforeEach(() => {
    opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
  });

  afterEach(() => opener.remove());

  /** Opens the dialog and waits for the focus, which some move only after 60 ms. */
  async function show({ open, start }: Dialog) {
    const view = open();
    const dialog = view.container.querySelector<HTMLElement>('[aria-modal="true"]')!;
    await vi.waitFor(() => expect(start ? dialog.querySelector(start) : dialog).toHaveFocus());
    return { dialog, close: view.unmount };
  }

  /** Tab goes round in the dialog, in both directions. */
  async function goesRound(dialog: HTMLElement) {
    const stops = tabbables(dialog);
    const [first, last] = [stops[0]!, stops.at(-1)!];
    expect(first).not.toBe(last);
    last.focus();
    await fireEvent.keyDown(last, { key: 'Tab' });
    expect(first).toHaveFocus();
    await fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  }

  it.each(DIALOGS)('$name: starts inside, goes round with Tab and returns to the opener', async (dialog) => {
    const shown = await show(dialog);
    expect(opener.inert).toBe(true);
    await goesRound(shown.dialog);
    shown.close();
    expect(opener.inert).toBe(false);
    expect(opener).toHaveFocus();
  });

  it.each(DIALOGS.map((lower, i) => ({ lower, upper: DIALOGS[(i + 1) % DIALOGS.length]! })))(
    '$lower.name under $upper.name: the upper one has it, then what opened that, then the opener',
    async (both) => {
      const lower = await show(both.lower);
      const button = tabbables(lower.dialog).at(-1)!;
      button.focus();

      const upper = await show(both.upper);
      await goesRound(upper.dialog);
      upper.close();
      expect(button).toHaveFocus();

      await goesRound(lower.dialog);
      lower.close();
      expect(opener).toHaveFocus();
    },
  );
});
