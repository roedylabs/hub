// Filter chips with counts: several at once, "All" clears, every one picked is "All" again; or one at a time.
import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectSettings } from '../../settings.svelte.ts';
import type { SettingsFilterChip } from '../../settings-frame.ts';
import { violations } from '../../testing/axe.ts';
import { zoomPage } from '../../testing/zoom.ts';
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

afterEach(() => {
  connectSettings({});
  vi.useRealTimers();
});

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

  /**
   * A line as the phone lays it out, 300 px wide: each chip 100 px wide, 6 px apart, after 3 px of padding ("All" at 3,
   * "Sign-ins" at 109, "Security" at 215, "Profile" at 321). A smooth scroll is under way until `rest`, told by its
   * `scroll` events alone: older browsers know no `scrollend`. Returns once the line has settled after it appeared;
   * `calls` holds what it scrolled since. On a page with a `zoom` all of it is that much larger on the screen.
   */
  async function line(value: Cat[] = [], isMobile = true, zoom = 1) {
    vi.useFakeTimers();
    const view = single(value, isMobile);
    const group = view.getByRole('radiogroup');
    let heading: number | undefined;
    const scrollTo = vi.fn<(to: ScrollToOptions) => void>((to) => {
      if (to.behavior === 'smooth') heading = to.left;
      else group.scrollLeft = to.left ?? 0;
    });
    group.scrollTo = scrollTo as typeof group.scrollTo;
    vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300 * zoom, 40 * zoom));
    view.getAllByRole('radio').forEach((chip, i) => {
      vi.spyOn(chip, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect((3 + i * 106 - group.scrollLeft) * zoom, 0, 100 * zoom, 32 * zoom),
      );
    });
    /** A frame of the line's scroll. */
    const move = async (left: number) => {
      group.scrollLeft = left;
      await fireEvent.scroll(group);
    };
    /** A finger moves the line, which ends its own scroll. */
    const drag = (left: number) => {
      heading = undefined;
      return move(left);
    };
    /** The line comes to rest where it was heading, or where a finger left it. */
    const rest = async () => {
      if (heading !== undefined) await move(heading);
      heading = undefined;
      vi.advanceTimersByTime(150);
    };
    const settled = async () => {
      await tick();
      await tick();
    };
    await settled();
    await rest();
    scrollTo.mockClear();
    return {
      ...view,
      group,
      move,
      drag,
      rest,
      /** Whether the chip lies in the line, nothing of it cut off. */
      shown: (name: string) => {
        const chip = view.getByRole('radio', { name }).getBoundingClientRect();
        return chip.left >= 0 && chip.right <= 300;
      },
      /** The page takes the choice, or makes one of its own. */
      pick: async (next: Cat[]) => {
        await view.rerender({ value: next });
        await settled();
      },
      calls: () => scrollTo.mock.calls.map(([to]) => to),
    };
  }

  it('stays on one line on the phone, scrolling only that line to the chip picked', async () => {
    const view = await line();
    expect(view.group).toHaveClass('scrolls');
    await fireEvent.click(view.getByRole('radio', { name: 'Profile, 0 entries' }));
    expect(view.onchange).toHaveBeenLastCalledWith(['prof']);
    expect(view.calls()).toEqual([]);
    // The page takes the choice: the chip comes into view, 3 px from the line's end.
    await view.pick(['prof']);
    expect(view.calls()).toEqual([{ left: 124, behavior: 'smooth' }]);
  });

  it('shows the chip that is on when it appears', async () => {
    const view = await line(['prof']);
    expect(view.group.scrollLeft).toBe(124);
  });

  it('scrolls by the pixels of a zoomed page', async () => {
    const unzoom = zoomPage(1.25);
    const view = await line([], true, 1.25);
    await view.pick(['prof']);
    unzoom();
    expect(view.calls()).toEqual([{ left: 124, behavior: 'smooth' }]);
  });

  it('scrolls back to the chip the page picks, and not where it is in view', async () => {
    const view = await line(['prof']);
    // In view at 124: "Sign-ins" is cut off on the left, "Security" is not.
    await view.pick(['sec']);
    expect(view.calls()).toEqual([]);
    // The page resets the filter: "All" lies left of the line.
    await view.pick([]);
    expect(view.calls()).toEqual([{ left: 0, behavior: 'smooth' }]);
  });

  it('turns round for a chip picked while it still scrolls to the one before', async () => {
    const view = await line();
    await view.pick(['prof']);
    // Still at 0, where "All" is in view – but not where the line is heading.
    await view.pick([]);
    expect(view.calls()).toEqual([
      { left: 124, behavior: 'smooth' },
      { left: 0, behavior: 'smooth' },
    ]);
    // On its way back for longer than it takes to rest. "Security" is in view there, but needs 18 px where it is heading.
    for (const left of [100, 70, 40]) {
      await view.move(left);
      vi.advanceTimersByTime(100);
    }
    await view.pick(['sec']);
    expect(view.calls().at(-1)).toEqual({ left: 18, behavior: 'smooth' });
    await view.rest();
    expect(view.group.scrollLeft).toBe(18);
  });

  it('remembers where it is heading while a busy page keeps the scroll from beginning', async () => {
    const view = await line();
    await view.pick(['prof']);
    await view.move(60);
    await view.pick([]);
    // Half a second without a frame; "Security" is in view where the line still is.
    vi.advanceTimersByTime(500);
    await view.pick(['sec']);
    expect(view.calls().at(-1)).toEqual({ left: 18, behavior: 'smooth' });
  });

  it('shows a chip picked right after a finger stopped the line', async () => {
    const view = await line();
    await view.pick(['prof']);
    await view.drag(0);
    // The line isn't known to rest yet, and "Security" is cut off where the finger left it.
    expect(view.shown('Security, 1 entry')).toBe(false);
    await view.pick(['sec']);
    await view.rest();
    expect(view.shown('Security, 1 entry')).toBe(true);
  });

  it('leaves a line moved by hand alone until another chip is picked', async () => {
    const view = await line();
    await view.pick(['prof']);
    // A finger takes the line on its way and leaves it at the start, "Profile" out of view. Then a search: the same
    // choice in a new list.
    await view.move(40);
    await view.drag(0);
    await view.rest();
    await view.pick(['prof']);
    expect(view.calls()).toEqual([{ left: 124, behavior: 'smooth' }]);
    // The next pick is judged by where the finger left the line.
    await view.pick(['sec']);
    expect(view.calls().at(-1)).toEqual({ left: 18, behavior: 'smooth' });
  });

  it('wraps on the desktop, where nothing scrolls', async () => {
    const view = await line([], false);
    expect(view.group).not.toHaveClass('scrolls');
    await view.pick(['prof']);
    expect(view.calls()).toEqual([]);
  });

  it('scrolls without motion where motion is off', async () => {
    connectSettings({ animations: () => false });
    const view = await line();
    await view.pick(['prof']);
    expect(view.calls()).toEqual([{ left: 124, behavior: 'auto' }]);
    await view.pick([]);
    expect(view.calls().at(-1)).toEqual({ left: 0, behavior: 'auto' });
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
