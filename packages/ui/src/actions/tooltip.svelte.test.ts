// Taken over from Roedy Mail (`apps/web/src/lib/actions/tooltip.test.ts`).
import { fireEvent } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ui } from '../state/ui.svelte.ts';
import { attach } from './attached.test.svelte.ts';
import {
  TIP_DELAY,
  TIP_FADE,
  TIP_ID,
  TIP_LONG_PRESS,
  TIP_TOUCH_HIDE,
  hideTooltip,
  placeTip,
  tipValues,
  tooltip,
  type TooltipParam,
} from './tooltip.svelte.ts';

const VIEW = { w: 1000, h: 800 };
const SIZE = { w: 100, h: 30 };

describe('placeTip', () => {
  it('places the tooltip centred above the element', () => {
    expect(placeTip({ x: 450, y: 400, w: 100, h: 40 }, SIZE, VIEW, 'top')).toEqual({
      side: 'top',
      x: 450,
      y: 362,
      ax: 50,
      // Arrow at most 10 px from the edge of the tooltip.
      ay: 20,
    });
  });

  it('moves to the other side and stays in the window', () => {
    // No room at the top: bottom.
    expect(placeTip({ x: 450, y: 10, w: 100, h: 40 }, SIZE, VIEW, 'top')).toMatchObject({ side: 'bottom', y: 58 });
    // At the right edge: pushed inwards, the arrow still points at the element.
    const right = placeTip({ x: 960, y: 400, w: 40, h: 40 }, SIZE, VIEW, 'top');
    expect(right.x).toBe(VIEW.w - SIZE.w - 8);
    expect(right.ax).toBe(88);
    // No room on the left: to the right.
    expect(placeTip({ x: 20, y: 400, w: 40, h: 40 }, SIZE, VIEW, 'left')).toMatchObject({ side: 'right', x: 68 });
  });
});

describe('tipValues', () => {
  const anchor = { x: 0, y: 0, w: 10, h: 10 };

  it('measures invisibly, then pops up and hides', () => {
    const base = { text: 'Edit', side: 'top' as const, warm: false, anchor };
    expect(tipValues({ ...base, phase: 'measure' })).toMatchObject({ op: 0, anim: 'none', text: 'Edit' });
    const shown = tipValues({ ...base, phase: 'show', x: 5, y: 6, w: 80, h: 30, ax: 40, ay: 15 });
    expect(shown).toMatchObject({ x: 5, y: 6, op: 1, origin: '40px 100%', arL: 35, arT: 23, pad: '7px 12px' });
    expect(shown.anim).toMatch(/^snTipT 260ms/);
    expect(tipValues({ ...base, phase: 'show', warm: true }).anim).toBe('snFade 110ms ease-out');
    expect(tipValues({ ...base, phase: 'hide' })).toMatchObject({ op: 0, tr: 'opacity 120ms ease' });
  });
});

describe('tooltip', () => {
  let button: HTMLButtonElement;
  /** The tooltip of `button`, which a component may change. */
  let text = $state.raw<TooltipParam>();
  let detach: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    button = document.createElement('button');
    button.setAttribute('aria-label', 'Edit');
    document.body.append(button);
    text = 'Edit';
    detach = attach(
      button,
      tooltip(() => text),
    );
  });

  afterEach(() => {
    detach();
    button.remove();
    hideTooltip();
    vi.advanceTimersByTime(TIP_FADE + 500);
    ui.tip = null;
    vi.useRealTimers();
  });

  const hover = (el: HTMLElement) => fireEvent.pointerEnter(el, { pointerType: 'mouse' });
  const change = (next: TooltipParam) => {
    text = next;
    flushSync();
  };

  it('shows the text after 520 ms and hides it on leave', async () => {
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY - 1);
    expect(ui.tip).toBeNull();
    vi.advanceTimersByTime(1);
    expect(ui.tip).toMatchObject({ text: 'Edit', side: 'top', phase: 'measure' });
    // Same text as aria-label: no aria-describedby.
    expect(button).not.toHaveAttribute('aria-describedby');
    ui.tip = { ...ui.tip!, phase: 'show' };
    await fireEvent.pointerLeave(button, { pointerType: 'mouse' });
    expect(ui.tip).toMatchObject({ phase: 'hide' });
    vi.advanceTimersByTime(TIP_FADE);
    expect(ui.tip).toBeNull();
  });

  it('hides on blur only after the event (teardown of a block)', async () => {
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    ui.tip = { ...ui.tip!, phase: 'show' };
    button.dispatchEvent(new FocusEvent('blur'));
    expect(ui.tip).toMatchObject({ phase: 'show' });
    await Promise.resolve();
    expect(ui.tip).toMatchObject({ phase: 'hide' });
  });

  it('describes elements whose name differs and shows the next one at once', async () => {
    const other = document.createElement('button');
    other.setAttribute('aria-label', 'Notifications, 2 new');
    document.body.append(other);
    const detachOther = attach(other, tooltip({ text: 'Notifications', side: 'bottom' }));
    await hover(other);
    vi.advanceTimersByTime(TIP_DELAY);
    expect(other).toHaveAttribute('aria-describedby', TIP_ID);
    ui.tip = { ...ui.tip!, phase: 'show' };
    await fireEvent.pointerLeave(other, { pointerType: 'mouse' });
    expect(other).not.toHaveAttribute('aria-describedby');
    // Shortly afterwards ("warm"): without delay.
    await hover(button);
    expect(ui.tip).toMatchObject({ text: 'Edit', warm: true });
    detachOther();
    other.remove();
  });

  it('hides on click and shows no new one until leave', async () => {
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    ui.tip = { ...ui.tip!, phase: 'show' };
    await fireEvent.pointerDown(button, { pointerType: 'mouse' });
    expect(ui.tip).toMatchObject({ phase: 'hide' });
    vi.advanceTimersByTime(TIP_FADE);
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    expect(ui.tip).toBeNull();
  });

  it('shows on touch devices after a long press and swallows the click', async () => {
    await fireEvent.pointerEnter(button, { pointerType: 'touch' });
    await fireEvent.pointerDown(button, { pointerType: 'touch', clientX: 5, clientY: 5 });
    vi.advanceTimersByTime(TIP_LONG_PRESS);
    expect(ui.tip).toMatchObject({ text: 'Edit' });
    ui.tip = { ...ui.tip!, phase: 'show' };
    await fireEvent.pointerUp(button, { pointerType: 'touch' });
    const onClick = vi.fn();
    button.addEventListener('click', onClick);
    await fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TIP_TOUCH_HIDE);
    expect(ui.tip).toMatchObject({ phase: 'hide' });
  });

  it('hides with Escape and on scrolling, not at all without text', async () => {
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(ui.tip).toBeNull();
    vi.advanceTimersByTime(1000);
    await fireEvent.pointerLeave(button, { pointerType: 'mouse' });
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    ui.tip = { ...ui.tip!, phase: 'show' };
    await fireEvent.scroll(window);
    expect(ui.tip).toMatchObject({ phase: 'hide' });
    vi.advanceTimersByTime(TIP_FADE + 1000);
    await fireEvent.pointerLeave(button, { pointerType: 'mouse' });
    change(undefined);
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    expect(ui.tip).toBeNull();
  });

  it('describes without aria-label only if the content does not already contain the text', async () => {
    const named = document.createElement('button');
    named.innerHTML = '<span aria-hidden="true">MM</span><span>Max Mustermann</span>';
    const plain = document.createElement('button');
    plain.textContent = 'MM';
    document.body.append(named, plain);
    const full = tooltip({ text: 'Max Mustermann', side: 'top' });
    const both = [attach(named, full), attach(plain, full)];
    await hover(named);
    vi.advanceTimersByTime(TIP_DELAY);
    expect(named).not.toHaveAttribute('aria-describedby');
    hideTooltip();
    await hover(plain);
    vi.advanceTimersByTime(TIP_DELAY);
    expect(plain).toHaveAttribute('aria-describedby', TIP_ID);
    hideTooltip();
    for (const off of both) off();
    named.remove();
    plain.remove();
  });

  it('keeps other descriptions in aria-describedby', async () => {
    button.setAttribute('aria-label', 'Save');
    button.setAttribute('aria-describedby', 'err-1');
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    expect(button).toHaveAttribute('aria-describedby', `err-1 ${TIP_ID}`);
    hideTooltip();
    expect(button).toHaveAttribute('aria-describedby', 'err-1');
  });

  it('hides on a keyboard click', async () => {
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    ui.tip = { ...ui.tip!, phase: 'show' };
    // Enter on a button triggers a click without pointerdown.
    const onClick = vi.fn();
    button.addEventListener('click', onClick);
    await fireEvent.click(button);
    expect(onClick).toHaveBeenCalled();
    expect(ui.tip).toMatchObject({ phase: 'hide' });
  });

  it('lets the click through after a long press without text', async () => {
    change(undefined);
    await fireEvent.pointerDown(button, { pointerType: 'touch', clientX: 5, clientY: 5 });
    vi.advanceTimersByTime(TIP_LONG_PRESS);
    expect(ui.tip).toBeNull();
    await fireEvent.pointerUp(button, { pointerType: 'touch' });
    const onClick = vi.fn();
    button.addEventListener('click', onClick);
    await fireEvent.click(button);
    expect(onClick).toHaveBeenCalled();
  });

  describe('a text that changes', () => {
    /** The tooltip shows, as `Tooltip.svelte` has it once it has measured it. */
    async function shown() {
      await hover(button);
      vi.advanceTimersByTime(TIP_DELAY);
      ui.tip = { ...ui.tip!, phase: 'show' };
      flushSync();
    }

    it('takes the visible tooltip away, but not with the same text in a new object', async () => {
      await shown();
      change({ text: 'Edit' });
      expect(ui.tip).toMatchObject({ text: 'Edit', phase: 'show' });
      change('Edited');
      expect(ui.tip).toMatchObject({ text: 'Edit', phase: 'hide' });
      await fireEvent.pointerLeave(button, { pointerType: 'mouse' });
      await hover(button);
      expect(ui.tip).toMatchObject({ text: 'Edited', warm: true });
    });

    it('takes one away that is about to show', async () => {
      await hover(button);
      change('Edited');
      vi.advanceTimersByTime(TIP_DELAY);
      expect(ui.tip).toBeNull();
    });

    it('leaves the element alone otherwise: after a click still nothing until leave', async () => {
      const removed = vi.spyOn(button, 'removeEventListener');
      await shown();
      await fireEvent.pointerDown(button, { pointerType: 'mouse' });
      change('Copied');
      vi.advanceTimersByTime(TIP_FADE);
      await hover(button);
      vi.advanceTimersByTime(TIP_DELAY);
      expect(ui.tip).toBeNull();
      await fireEvent.pointerLeave(button, { pointerType: 'mouse' });
      await hover(button);
      vi.advanceTimersByTime(TIP_DELAY);
      expect(ui.tip).toMatchObject({ text: 'Copied' });
      expect(removed).not.toHaveBeenCalled();
    });

    it('is read again only when it has changed, not with every tooltip that comes and goes', async () => {
      detach();
      const read = vi.fn(() => text);
      detach = attach(button, tooltip(read));
      expect(read).toHaveBeenCalledTimes(1);
      await shown();
      change('Edited');
      expect(read).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(TIP_FADE);
      flushSync();
      expect(ui.tip).toBeNull();
      expect(read).toHaveBeenCalledTimes(2);
    });
  });

  it('knows its text before any effect moves the focus to the element', () => {
    detach();
    detach = $effect.root(() => {
      $effect(() => tooltip(() => text)(button));
      // A dialog that focuses it as it opens.
      $effect(() => button.focus());
    });
    flushSync();
    expect(ui.tip).toMatchObject({ text: 'Edit' });
  });

  it('leaves an effect alone that moves the focus to the element or away from it', async () => {
    const focus = vi.fn(() => button.focus());
    const blur = vi.fn(() => button.blur());
    let away = $state(false);
    const stop = $effect.root(() => {
      $effect(() => (away ? blur() : focus()));
    });
    flushSync();
    expect(ui.tip).toMatchObject({ text: 'Edit', phase: 'measure' });
    ui.tip = { ...ui.tip!, phase: 'show' };
    flushSync();
    expect(focus).toHaveBeenCalledTimes(1);
    away = true;
    flushSync();
    await Promise.resolve();
    flushSync();
    expect(ui.tip).toMatchObject({ phase: 'hide' });
    vi.advanceTimersByTime(TIP_FADE);
    flushSync();
    expect(ui.tip).toBeNull();
    expect(blur).toHaveBeenCalledTimes(1);
    stop();
  });

  it('goes with its element', async () => {
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    ui.tip = { ...ui.tip!, phase: 'show' };
    detach();
    expect(ui.tip).toMatchObject({ phase: 'hide' });
    vi.advanceTimersByTime(TIP_FADE);
    await hover(button);
    vi.advanceTimersByTime(TIP_DELAY);
    expect(ui.tip).toBeNull();
  });
});
