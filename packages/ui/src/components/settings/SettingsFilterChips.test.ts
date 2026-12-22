// Filter chips with counts: several at once, "All" clears, every one picked is "All" again; or one at a time.
import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectSettings } from '../../settings.svelte.ts';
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

afterEach(() => connectSettings({}));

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

  it('writes a count of thousands in the number format of the settings', () => {
    connectSettings({ numberFormat: () => '1.234,56' });
    const view = chips([], { all: { label: 'All', icon: 'ti-list', count: 12_345, countLabel: '12.345 entries' } });
    const all = view.getByRole('checkbox', { name: 'All, 12.345 entries' });
    expect(all.querySelector('.n')).toHaveTextContent('12.345');
    view.label.remove();
  });

  it('has no badge for a count that is unknown, and names the chip without it', () => {
    const view = chips([], { all: { label: 'All', icon: 'ti-list', count: null, countLabel: '' } });
    const all = view.getByRole('checkbox', { name: 'All' });
    expect(all).toHaveAttribute('aria-label', 'All');
    expect(all.querySelector('.n')).toBeNull();
    expect(all).toHaveClass('bare');
    expect(view.getByRole('checkbox', { name: 'Sign-ins, 3 entries' })).not.toHaveClass('bare');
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

describe('SettingsFilterChips one at a time', () => {
  function single(value: Cat[] = [], isMobile = false) {
    const onchange = vi.fn<(value: Cat[]) => void>();
    const view = render(SettingsFilterChips<Cat>, {
      single: true,
      label: 'Filter by category',
      all: { label: 'All', icon: 'ti-list', count: 4, countLabel: '4 entries' },
      chips: CHIPS,
      value,
      onchange,
      isMobile,
    });
    return { ...view, onchange };
  }

  it('is a radio group named by its label, "All" one of its choices', () => {
    const view = single();
    const group = view.getByRole('radiogroup', { name: 'Filter by category' });
    const radios = view.getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual([
      'All, 4 entries',
      'Sign-ins, 3 entries',
      'Security, 1 entry',
      'Profile, 0 entries',
    ]);
    expect(group).toContainElement(radios[0]!);
    expect(group).toHaveClass('single');
    expect(view.getByRole('radio', { name: 'All, 4 entries' })).toBeChecked();
    expect(view.queryAllByRole('checkbox')).toEqual([]);
  });

  it('picks one, and "All" again', async () => {
    const view = single(['in']);
    expect(view.getByRole('radio', { name: 'All, 4 entries' })).not.toBeChecked();
    expect(view.getByRole('radio', { name: 'Sign-ins, 3 entries' })).toBeChecked();
    await fireEvent.click(view.getByRole('radio', { name: 'Security, 1 entry' }));
    expect(view.onchange).toHaveBeenLastCalledWith(['sec']);
    await fireEvent.click(view.getByRole('radio', { name: 'All, 4 entries' }));
    expect(view.onchange).toHaveBeenLastCalledWith([]);
  });

  it('switches with the arrow keys, one tab stop on the chosen chip', async () => {
    const view = single(['sec']);
    const radios = view.getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['-1', '-1', '0', '-1']);
    await fireEvent.keyDown(radios[2]!, { key: 'ArrowRight' });
    expect(view.onchange).toHaveBeenLastCalledWith(['prof']);
    expect(radios[3]).toHaveFocus();
    await fireEvent.keyDown(radios[3]!, { key: 'ArrowRight' });
    expect(view.onchange).toHaveBeenLastCalledWith([]);
  });

  /** Lays the line out 300 px wide and the chip named at `left` (100 px wide); scrolling it is recorded. */
  function layout(view: ReturnType<typeof single>, name: string, left: number) {
    const group = view.getByRole('radiogroup');
    const scrollBy = vi.fn();
    group.scrollBy = scrollBy;
    vi.spyOn(group, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300, width: 300 } as DOMRect);
    vi.spyOn(view.getByRole('radio', { name }), 'getBoundingClientRect').mockReturnValue({
      left,
      right: left + 100,
      width: 100,
    } as DOMRect);
    return scrollBy;
  }

  it('stays on one line on the phone, scrolling only that line to the chip picked', async () => {
    const view = single([], true);
    expect(view.getByRole('radiogroup')).toHaveClass('scrolls');
    const scrollBy = layout(view, 'Profile, 0 entries', 320);
    await fireEvent.click(view.getByRole('radio', { name: 'Profile, 0 entries' }));
    expect(view.onchange).toHaveBeenLastCalledWith(['prof']);
    // The page takes the choice: the chip comes into view, 3 px from the line's end.
    await view.rerender({ value: ['prof'] });
    await vi.waitFor(() => expect(scrollBy).toHaveBeenCalledWith({ left: 123, behavior: 'smooth' }));
  });

  it('scrolls back to the chip the page picks, and not where it is in view', async () => {
    const view = single(['prof'], true);
    const scrollBy = layout(view, 'All, 4 entries', -80);
    // The page resets the filter: "All" lies left of the line.
    await view.rerender({ value: [] });
    await vi.waitFor(() => expect(scrollBy).toHaveBeenCalledWith({ left: -83, behavior: 'smooth' }));
    const again = layout(view, 'Security, 1 entry', 120);
    await view.rerender({ value: ['sec'] });
    await tick();
    await tick();
    expect(again).not.toHaveBeenCalled();
  });

  it('wraps on the desktop, where nothing scrolls', async () => {
    const view = single([], false);
    expect(view.getByRole('radiogroup')).not.toHaveClass('scrolls');
    const scrollBy = layout(view, 'Profile, 0 entries', 320);
    await view.rerender({ value: ['prof'] });
    await tick();
    await tick();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('scrolls without motion where motion is off', async () => {
    connectSettings({ animations: () => false });
    const view = single([], true);
    const scrollBy = layout(view, 'Security, 1 entry', 400);
    await view.rerender({ value: ['sec'] });
    await vi.waitFor(() => expect(scrollBy).toHaveBeenCalledWith({ left: 203, behavior: 'auto' }));
  });

  it('shows its icons on the desktop only', async () => {
    const view = single();
    expect(view.container.querySelectorAll('.chip svg')).toHaveLength(4);
    await view.rerender({ isMobile: true });
    expect(view.container.querySelectorAll('.chip svg')).toHaveLength(0);
    expect(view.container.querySelector('.chips')).toHaveClass('mob');
  });

  it('has no axe violations', async () => {
    single(['in']);
    expect(await violations(document.body)).toEqual([]);
  });
});
