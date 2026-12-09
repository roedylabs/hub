// A radio option as a card of its own (the invitation's role): the whole card picks it, the chosen one lights up.
import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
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
