// The two questions of the apps in a window too low for them (`DialogRoom`): everything scrolls but the buttons, and the
// field of a word to type shows above them. In the lowest windows the buttons scroll as well, and the one that has the
// focus ring shows.
import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ConfirmDialog from './components/ConfirmDialog.svelte';
import SettingsDialog from './components/settings/SettingsDialog.svelte';
import { confirmValues } from './shell.ts';
import { toastLift } from './toast-lift.svelte.ts';

/** The callbacks of the `ResizeObserver`s, each with what it watches. */
const watching = new Map<Element, () => void>();

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly #run: () => void;
      constructor(run: () => void) {
        this.#run = run;
      }
      observe(el: Element) {
        watching.set(el, this.#run);
      }
      unobserve() {}
      disconnect() {
        for (const [el, run] of watching) if (run === this.#run) watching.delete(el);
      }
    },
  );
});

afterEach(() => {
  watching.clear();
  vi.unstubAllGlobals();
});

const none = () => {};
const [title, text, ok] = ['Delete account?', 'This is final.', 'Delete account'];

/** Each with a word to type, or none (`''`); `row` holds its buttons. */
const questions = [
  {
    name: 'SettingsDialog',
    row: '.btns',
    show: (isMobile: boolean, word: string) =>
      render(SettingsDialog, {
        ...{ icon: 'ti-trash', title, text, ok, word: word ? { word, label: `Type ${word} to continue.` } : null },
        ...{ onconfirm: none, oncancel: none, isMobile },
      }),
  },
  {
    name: 'ConfirmDialog',
    row: '.buttons',
    show: (isMobile: boolean, word: string) =>
      render(ConfirmDialog, {
        ...{ isMobile, cf: confirmValues({ title, text, ok, danger: true, word }, false), confirmIn: '' },
        ...{ onConfirmIn: none, confirmKey: none, confirmOk: none, confirmCancel: none, onConfirmOverlay: none },
      }),
  },
];

describe.each(questions)('$name in a window too low for it', ({ row, show }) => {
  /** The question, whose parts get their sizes here: jsdom lays nothing out. */
  function open(isMobile = false, word = 'DELETE') {
    const { container, unmount } = show(isMobile, word);
    const part = (selector: string) => container.querySelector<HTMLElement>(selector)!;
    const [room, all, foot, buttons, field] = [
      part('.scroll'),
      part('.all'),
      part('.foot'),
      part(row),
      part('input') as HTMLInputElement,
    ];
    const sizes = (el: HTMLElement, values: Partial<Record<'offsetTop' | 'offsetHeight' | 'clientHeight', number>>) => {
      for (const [name, value] of Object.entries(values))
        Object.defineProperty(el, name, { value, configurable: true });
    };
    // Under a grab handle of 32 px: 460 px of text, the field at 400 to 450 px, and the buttons with the space under them.
    sizes(room, { offsetTop: 32, clientHeight: 600 });
    sizes(all, { offsetHeight: 540 });
    if (word) sizes(field, { offsetTop: 400, offsetHeight: 50 });
    sizes(buttons, { offsetHeight: 74 });
    for (const button of buttons.querySelectorAll('button')) sizes(button, { offsetTop: 498, offsetHeight: 48 });
    buttons.style.position = 'sticky';
    /** The window lets the question have this much of its height. */
    const leave = async (clientHeight: number) => {
      sizes(room, { clientHeight });
      watching.get(room)!();
      await tick();
      await tick();
    };
    return { room, all, foot, buttons, field, leave, unmount };
  }

  it('scrolls only while it does not fit', async () => {
    const { room, all, leave, unmount } = open();
    expect(room).not.toHaveClass('tight');
    // Heights in the window are not whole numbers, those here are: a pixel is none.
    await leave(539);
    expect(room).not.toHaveClass('tight');
    await leave(538);
    expect(room).toHaveClass('tight');
    await leave(540);
    expect(room).not.toHaveClass('tight');
    expect(watching.has(room) && watching.has(all)).toBe(true);
    unmount();
    expect(watching.has(room) || watching.has(all)).toBe(false);
  });

  it('shows the field above the buttons once it has the focus, scrolling no further than that', async () => {
    const { room, buttons, field, leave } = open();
    buttons.querySelector('button')!.focus();
    await leave(300);
    expect(room.scrollTop).toBe(0);
    field.focus();
    // Its lower edge and 24 px more, at 442 px of what scrolls, come to the buttons' upper edge.
    expect(room.scrollTop).toBe(442 - (300 - 74));
    // Scrolled away by hand, then typed on.
    room.scrollTop = 0;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(room.scrollTop).toBe(216);
    room.scrollTop = 230;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(room.scrollTop).toBe(230);
  });

  it('brings the field back down from over the upper edge, as when a dialog in front gives the focus back', async () => {
    const { room, buttons, field, leave } = open();
    await leave(300);
    buttons.querySelector('button')!.focus();
    // It stands at 368 to 418 px of what scrolls, with 24 px free over it.
    room.scrollTop = 440;
    field.focus({ preventScroll: true });
    expect(room.scrollTop).toBe(344);
    room.scrollTop = 343;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(room.scrollTop).toBe(343);
    // In a room hardly higher than itself it stands in the middle, all of it to be seen.
    buttons.style.position = 'static';
    for (const from of [0, 440]) {
      room.scrollTop = from;
      await leave(60);
      expect(room.scrollTop, `from ${from} px`).toBe(363);
    }
  });

  it("goes on showing the field when the phone's keyboard takes the room, also when the buttons scroll too", async () => {
    const { room, buttons, field, leave } = open(true);
    field.focus();
    expect(room.scrollTop).toBe(0);
    await leave(300);
    expect(room.scrollTop).toBe(216);
    // Held sideways: no room is left above the buttons, they are no longer at the lower edge.
    buttons.style.position = 'static';
    room.scrollTop = 0;
    await leave(100);
    expect(room.scrollTop).toBe(342);
  });

  it.each([true, false])('starts with its button in sight where that scrolls too (phone: %s)', async (isMobile) => {
    const { room, buttons, leave } = open(isMobile, '');
    await leave(300);
    await vi.waitFor(() => expect(buttons).toContainElement(document.activeElement as HTMLElement));
    // At the lower edge it shows by itself.
    expect(room.scrollTop).toBe(0);
    buttons.style.position = 'static';
    await leave(100);
    // Its lower edge and 24 px more, at 538 px of what scrolls.
    expect(room.scrollTop).toBe(438);
  });

  it('brings a button into sight with its focus ring only: nothing moves under the finger that presses it', async () => {
    const { room, buttons, field, leave } = open();
    const button = buttons.querySelector('button')!;
    buttons.style.position = 'static';
    await leave(100);
    field.focus();
    expect(room.scrollTop).toBe(342);
    button.focus();
    expect(room.scrollTop).toBe(438);
    field.focus();
    // jsdom shows the ring after a press as well.
    const ring = vi.spyOn(buttons, 'querySelector').mockReturnValue(null);
    button.focus();
    expect(room.scrollTop).toBe(344);
    expect(ring).toHaveBeenCalledWith(':focus-visible');
  });

  it.each([true, false])('keeps a toast clear of the field and the buttons, in this order (phone: %s)', (isMobile) => {
    const add = vi.spyOn(toastLift, isMobile ? 'addSheet' : 'addDialog');
    try {
      const { foot, buttons, field } = open(isMobile);
      expect(add.mock.lastCall![0]).toBe(foot);
      // While it scrolls the row has no box, and each of these counts by itself (`toast-lift.test.ts`).
      expect(foot.children).toHaveLength(2);
      expect(foot.children[0]).toContainElement(field);
      expect(foot.children[1]).toBe(buttons);
    } finally {
      add.mockRestore();
    }
  });
});
