// A radio option as a card of its own (the invitation's role): the whole card picks it, the chosen one lights up.
// A value: muted, or a fact in the text's colour. A row without effect right now. A logo as the tile.
import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { TASKS } from '../../logos.test.data.ts';
import { violations } from '../../testing/axe.ts';
import SettingsRow from './SettingsRow.svelte';

const option = (checked: boolean, extra = {}) => {
  const onpick = vi.fn();
  const view = render(SettingsRow, {
    id: 'inv-r-admin',
    label: 'Administrator',
    desc: 'Manages users and settings',
    tile: { icon: 'ti-crown', size: 38, radius: 13 },
    radio: { checked, card: true, onpick, ...extra },
    isMobile: false,
  });
  return { view, onpick, row: view.container.querySelector('.row') };
};

describe('SettingsRow without effect (`off`)', () => {
  it('is dimmed and announced as unavailable, named by its label', async () => {
    const view = render(SettingsRow, { id: 'keep', label: 'Keep for', off: true, isMobile: false });
    const row = view.getByRole('group', { name: 'Keep for' });
    expect(row).toHaveClass('off');
    expect(row).toHaveAttribute('aria-disabled', 'true');
    expect(await violations(view)).toEqual([]);
    await view.rerender({ off: false });
    expect(view.queryByRole('group')).toBeNull();
  });
});

describe('SettingsRow with a logo', () => {
  it('shows it flat on its own plate, in place of the icon', () => {
    const { container } = render(SettingsRow, {
      id: 'ent-admin',
      label: 'Admin',
      tile: { icon: 'ti-apps', logo: TASKS },
      isMobile: false,
    });
    const tile = container.querySelector('.tile');
    expect(tile).toHaveStyle({ 'box-shadow': 'none', transform: 'rotate(0deg)' });
    expect(tile?.querySelectorAll('svg')).toHaveLength(1);
    expect(tile?.querySelector('[data-app="tasks"]')).not.toBeNull();
  });
});

describe('SettingsRow with its controls under the text (`stack`)', () => {
  it('stacks on the phone – buttons at their own width, `wide` across the row –, `always` on the desktop as well', () => {
    for (const [stack, isMobile, classes] of [
      [true, true, ['stack']],
      ['wide', true, ['stack', 'wide']],
      ['always', true, ['stack']],
      [true, false, []],
      ['wide', false, []],
      ['always', false, ['stack', 'end']],
    ] as const) {
      const view = render(SettingsRow, { id: 'keep', label: 'Keep for', stack, isMobile });
      const row = view.container.querySelector('.row');
      expect(['stack', 'wide', 'end'].filter((c) => row?.classList.contains(c))).toEqual(classes);
      view.unmount();
    }
  });
});

describe('SettingsRow with a value', () => {
  const row = (extra = {}) =>
    render(SettingsRow, { id: 'srv', label: 'Server', val: 'mail.example.com', isMobile: false, ...extra });

  it('is muted, at the end of the row on the desktop and under the label on the phone', () => {
    const desktop = row();
    expect(desktop.getByText('mail.example.com')).toHaveClass('val', 'muted');
    expect(desktop.getByText('mail.example.com').closest('.text')).toBeNull();
    desktop.unmount();
    const phone = row({ isMobile: true });
    expect(phone.getByText('mail.example.com')).toHaveClass('val2', 'muted');
    expect(phone.getByText('mail.example.com').closest('.text')).not.toBeNull();
  });

  it('reads as a fact with `valStyle`, an address or a command in the mono type, in both layouts', () => {
    for (const isMobile of [false, true]) {
      for (const valStyle of ['plain', 'mono', 'code'] as const) {
        const view = row({ valStyle, isMobile });
        expect(view.getByText('mail.example.com')).toHaveClass(isMobile ? 'val2' : 'val', valStyle);
        view.unmount();
      }
    }
  });
});

describe('SettingsRow as a card', () => {
  it('is a radio named by its label and described by its text, the card its own surface', async () => {
    const { view, row } = option(false);
    const radio = view.getByRole('radio', { name: 'Administrator' });
    expect(radio).toHaveAccessibleDescription('Manages users and settings');
    expect(radio).toHaveAttribute('aria-checked', 'false');
    expect(row).toHaveClass('card');
    expect(row).not.toHaveClass('on');
    expect(await violations(view)).toEqual([]);
  });

  it('lights up while chosen', () => {
    const { view, row } = option(true);
    expect(view.getByRole('radio', { name: 'Administrator' })).toHaveAttribute('aria-checked', 'true');
    expect(row).toHaveClass('card', 'on');
    expect(row?.querySelector('.mark')).toHaveClass('on');
  });

  it('picks with a click on the card, not again while chosen', async () => {
    const off = option(false);
    await fireEvent.click(off.view.getByRole('radio'));
    expect(off.onpick).toHaveBeenCalledOnce();
    off.view.unmount();
    const on = option(true);
    await fireEvent.click(on.view.getByRole('radio'));
    expect(on.onpick).not.toHaveBeenCalled();
  });

  it('stays a row of its card without `card`', () => {
    const { row } = option(true, { card: false });
    expect(row).not.toHaveClass('card');
  });
});
