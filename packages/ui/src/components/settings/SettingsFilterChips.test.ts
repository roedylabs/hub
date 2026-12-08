// Filter chips with counts: several at once, "All" clears, every one picked is "All" again.
import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { SettingsFilterChip } from '../../settings-frame.ts';
import { violations } from '../../testing/axe.ts';
import SettingsFilterChips from './SettingsFilterChips.svelte';

type Cat = 'in' | 'sec' | 'prof';

const CHIPS: SettingsFilterChip<Cat>[] = [
  { value: 'in', label: 'Sign-ins', icon: 'ti-login-2', count: 3, countLabel: '3 entries' },
  { value: 'sec', label: 'Security', icon: 'ti-shield-lock', count: 1, countLabel: '1 entry' },
  { value: 'prof', label: 'Profile', icon: 'ti-user', count: 0, countLabel: '0 entries' },
];

function chips(value: Cat[] = [], extra = {}) {
  const onchange = vi.fn<(value: Cat[]) => void>();
  // The row's label names the group.
  const label = document.createElement('span');
  label.id = 'st-l-cat';
  label.textContent = 'Category';
  document.body.append(label);
  const view = render(SettingsFilterChips<Cat>, {
    labelledby: 'st-l-cat',
    all: { label: 'All', icon: 'ti-list', count: 4, countLabel: '4 entries' },
    chips: CHIPS,
    value,
    onchange,
    isMobile: false,
    ...extra,
  });
  return { ...view, onchange, label };
}

describe('SettingsFilterChips', () => {
  it('is a group of check boxes named by the row, "All" first, each with its count', () => {
    const view = chips();
    const group = view.getByRole('group', { name: 'Category' });
    const boxes = view.getAllByRole('checkbox');
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual([
      'All, 4 entries',
      'Sign-ins, 3 entries',
      'Security, 1 entry',
      'Profile, 0 entries',
    ]);
    expect(group).toContainElement(boxes[0]!);
    // The number shows; screen readers get it from the name.
    const count = boxes[1]!.querySelector('.n')!;
    expect(count).toHaveTextContent('3');
    expect(count).toHaveAttribute('aria-hidden', 'true');
    view.label.remove();
  });

  it('has "All" on while none is picked', () => {
    const view = chips();
    expect(view.getByRole('checkbox', { name: 'All, 4 entries' })).toBeChecked();
    expect(view.getByRole('checkbox', { name: 'Sign-ins, 3 entries' })).not.toBeChecked();
    view.label.remove();
  });

  it('turns several on at once and one off again', async () => {
    const view = chips(['in']);
    expect(view.getByRole('checkbox', { name: 'All, 4 entries' })).not.toBeChecked();
    expect(view.getByRole('checkbox', { name: 'Sign-ins, 3 entries' })).toBeChecked();
    expect(view.getByRole('checkbox', { name: 'Sign-ins, 3 entries' })).toHaveClass('on');

    await fireEvent.click(view.getByRole('checkbox', { name: 'Security, 1 entry' }));
    expect(view.onchange).toHaveBeenLastCalledWith(['in', 'sec']);
    await fireEvent.click(view.getByRole('checkbox', { name: 'Sign-ins, 3 entries' }));
    expect(view.onchange).toHaveBeenLastCalledWith([]);
    view.label.remove();
  });

  it('clears with "All", and every one picked is "All" again', async () => {
    const view = chips(['in', 'sec']);
    await fireEvent.click(view.getByRole('checkbox', { name: 'All, 4 entries' }));
    expect(view.onchange).toHaveBeenLastCalledWith([]);
    await fireEvent.click(view.getByRole('checkbox', { name: 'Profile, 0 entries' }));
    expect(view.onchange).toHaveBeenLastCalledWith([]);
    await fireEvent.click(view.getByRole('checkbox', { name: 'Security, 1 entry' }));
    expect(view.onchange).toHaveBeenLastCalledWith(['in']);
    view.label.remove();
  });

  it('lies on the second surface on the phone', async () => {
    const view = chips();
    expect(view.container.querySelector('.chips')).not.toHaveClass('mob');
    await view.rerender({ isMobile: true });
    expect(view.container.querySelector('.chips')).toHaveClass('mob');
    view.label.remove();
  });

  it('has no axe violations', async () => {
    const view = chips(['sec']);
    expect(await violations(document.body)).toEqual([]);
    view.label.remove();
  });
});
