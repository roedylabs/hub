import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shake } from './shake.ts';
import { ui } from './state/ui.svelte.ts';

/** `Element.animate`, which jsdom lacks. */
const animate = vi.fn<(this: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) => void>();

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true });
});
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'animate');
  animate.mockReset();
  ui.animations = true;
});

const element = () => document.createElement('div');
/** What moved, and how. */
const moves = () => animate.mock.calls.map(([frames, timing], i) => ({ el: animate.mock.contexts[i], frames, timing }));

const SIDEWAYS = ['0', '-10px', '8px', '-5px', '3px', '0'].map((x) => ({ transform: `translateX(${x})` }));
const turned = (...turns: number[]) => turns.map((deg) => ({ transform: `rotate(${deg}deg)` }));

describe('shake', () => {
  it('moves the card sideways and turns its tile', () => {
    const [card, tile] = [element(), element()];
    shake(card, tile);
    expect(moves()).toEqual([
      { el: card, frames: SIDEWAYS, timing: { duration: 460, easing: 'ease-out' } },
      { el: tile, frames: turned(0, -9, 7, -4, 0), timing: { duration: 560, easing: 'ease-out' } },
    ]);
  });

  it('turns a tilted tile around its tilt', () => {
    const tile = element();
    shake(element(), tile, [-6, -15, 2, -10, -6]);
    expect(moves()[1]).toMatchObject({ el: tile, frames: turned(-6, -15, 2, -10, -6) });
  });

  it.each([null, undefined])('leaves out what is not there (%s)', (gone) => {
    const card = element();
    shake(card, gone);
    shake(gone, gone);
    shake(gone);
    expect(moves().map(({ el }) => el)).toEqual([card]);
  });

  it('keeps still without motion', () => {
    ui.animations = false;
    shake(element(), element());
    expect(animate).not.toHaveBeenCalled();
  });
});
