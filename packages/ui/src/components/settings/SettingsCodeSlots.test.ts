// The recovery codes' slots: one picture, a filled slot per unused code, red when few are left.
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { violations } from '../../testing/axe.ts';
import SettingsCodeSlots from './SettingsCodeSlots.svelte';

const slots = (extra = {}) => render(SettingsCodeSlots, { left: 7, label: '7 of 10 unused', ...extra });
const filled = (view: ReturnType<typeof slots>) => view.container.querySelectorAll('.slot.on').length;

describe('SettingsCodeSlots', () => {
  it('is one picture that says how many are left, with a filled slot per unused code', () => {
    const view = slots();
    const picture = view.getByRole('img', { name: '7 of 10 unused' });
    expect(picture.querySelectorAll('.slot')).toHaveLength(10);
    expect(filled(view)).toBe(7);
    expect(picture).toHaveClass('sky');
    expect(picture).not.toHaveClass('low');
  });

  it('follows the count, down to none', async () => {
    const view = slots({ left: 10 });
    expect(filled(view)).toBe(10);
    await view.rerender({ left: 0, label: '0 of 10 unused' });
    expect(filled(view)).toBe(0);
    expect(view.getByRole('img', { name: '0 of 10 unused' })).toBeInTheDocument();
  });

  it('turns red with fewer than three left, unless the page says otherwise', async () => {
    const view = slots({ left: 3 });
    const picture = view.getByRole('img');
    expect(picture).not.toHaveClass('low');
    await view.rerender({ left: 2 });
    expect(picture).toHaveClass('low');
    await view.rerender({ low: false });
    expect(picture).not.toHaveClass('low');
    await view.rerender({ left: 8, low: true });
    expect(picture).toHaveClass('low');
  });

  it('fills in the accent on a person’s page', () => {
    const view = slots({ tone: 'accent' });
    const picture = view.getByRole('img');
    expect(picture).toHaveClass('accent');
    expect(picture).not.toHaveClass('sky');
  });

  it('draws as many slots as there are codes', () => {
    const view = slots({ left: 2, total: 8, label: '2 of 8 unused' });
    const picture = view.getByRole('img');
    expect(picture.querySelectorAll('.slot')).toHaveLength(8);
    expect(picture.style.gridTemplateColumns).toBe('repeat(8, minmax(0px, 1fr))');
    expect(picture.style.maxWidth).toBe('240px');
  });

  it('has no axe violations', async () => {
    expect(await violations(slots())).toEqual([]);
  });
});
