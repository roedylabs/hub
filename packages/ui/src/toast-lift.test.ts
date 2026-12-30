// Taken over from Roedy Mail (`apps/web/src/lib/toast-lift.test.ts`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { zoomPage } from './testing/index.ts';
import {
  BAR_STUCK_MAX,
  bottomBar,
  dialogButtons,
  liftOf,
  sheetButtons,
  TOAST_GAP,
  toastLift,
  unsavedBar,
} from './toast-lift.svelte.ts';

/** Bar with a fixed rectangle in window coordinates (jsdom computes no layout). */
function bar(top: number | (() => number), height: number): HTMLElement {
  const el = document.createElement('div');
  document.body.append(el);
  const y = typeof top === 'number' ? () => top : top;
  vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() =>
    DOMRect.fromRect({ x: 0, y: y(), width: 600, height }),
  );
  return el;
}

/**
 * The row of buttons of a sheet as laid out: `bottom` px above the lower edge of a window `viewport` px high, in a
 * dialog that starts at `sheetTop` in its backdrop. On the screen the dialog is still under the window, as while the
 * sheet glides in, and its rectangles are a little off; on a page with a `zoom` they are that much larger.
 */
function row(viewport: number, bottom: number, height: number, sheetTop = 200, zoom = 1): HTMLElement {
  const layer = document.createElement('div');
  const dialog = layer.appendChild(document.createElement('div'));
  const el = dialog.appendChild(document.createElement('div'));
  document.body.append(layer);
  const lay = (node: HTMLElement, parent: HTMLElement | null, top: number, shown: number, height: number) => {
    Object.defineProperties(node, { offsetParent: { value: parent }, offsetTop: { value: Math.round(top) } });
    vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ y: shown * zoom, width: 360 * zoom, height: height * zoom }),
    );
  };
  const inside = viewport - sheetTop - bottom - height;
  lay(layer, null, 0, 0, viewport);
  lay(dialog, layer, sheetTop, viewport, viewport - sheetTop);
  lay(el, dialog, inside, viewport + inside + 0.00003, height);
  return el;
}

const leave = (cleanup: void | (() => void)) => {
  if (typeof cleanup === 'function') cleanup();
};

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('liftOf', () => {
  it('places the toast 12 px above the bar', () => {
    expect(TOAST_GAP).toBe(12);
    // Desktop: bar 54 px high, 24 px above the edge of main, main 16 px above the window edge.
    expect(liftOf({ top: 900 - 16 - 24 - 54, bottom: 900 - 16 - 24, height: 54 }, 900)).toBe(106);
    // Mobile: 8 + 36 + 12 px below the bar, 58 px high.
    expect(liftOf({ top: 844 - 8 - 36 - 12 - 58, bottom: 844 - 56, height: 58 }, 844)).toBe(126);
    // A bar 16 px above the edge of the mobile panel.
    expect(liftOf({ top: 844 - 8 - 36 - 16 - 58, bottom: 844 - 60, height: 58 }, 844)).toBe(130);
  });

  it('places the toast above the bars of the settings’ frame as the canvas draws it', () => {
    // The unsaved pill: 56 px high, 12 px above the panel's edge, the panel 16 px above the window's (desktop).
    expect(liftOf({ top: 900 - 28 - 56, bottom: 900 - 28, height: 56 }, 900)).toBe(96);
    // The phone: 60 px high, 12 px above the edge.
    expect(liftOf({ top: 844 - 12 - 60, bottom: 844 - 12, height: 60 }, 844)).toBe(84);
    // The bar of a selection on the phone: icons over labels, 128 px high, 20 px above the edge.
    expect(liftOf({ top: 844 - 20 - 128, bottom: 844 - 20, height: 128 }, 844)).toBe(160);
  });

  it('rounds to whole pixels', () => {
    expect(liftOf({ top: 793.4, bottom: 847.4, height: 54 }, 900)).toBe(119);
  });

  it('takes a bar up to two pixels below the edge as visible: `innerHeight` is rounded down', () => {
    // A phone 779.8 px high: the sheet's foot ends at 780.3, `innerHeight` says 779.
    expect(liftOf({ top: 686.3, bottom: 780.3, height: 94 }, 779)).toBe(105);
    expect(liftOf({ top: 688, bottom: 782, height: 94 }, 779)).toBeNull();
  });

  it('no distance without a visible bar', () => {
    // hidden (display: none)
    expect(liftOf({ top: 0, bottom: 0, height: 0 }, 900)).toBeNull();
    // below or above the window
    expect(liftOf({ top: 900, bottom: 954, height: 54 }, 900)).toBeNull();
    expect(liftOf({ top: -60, bottom: -6, height: 54 }, 900)).toBeNull();
    // cut off at the top: the toast would end up above the top edge
    expect(liftOf({ top: -10, bottom: 44, height: 54 }, 50)).toBeNull();
  });

  it('lifts only above a bar stuck to the bottom', () => {
    // Short content in a tall window (1440 × 2000): the bar sits in the middle of the window.
    expect(liftOf({ top: 900, bottom: 954, height: 54 }, 2000)).toBeNull();
    // Limit: at most BAR_STUCK_MAX above the bottom edge.
    expect(BAR_STUCK_MAX).toBe(120);
    expect(liftOf({ top: 2000 - 120 - 54, bottom: 2000 - 120, height: 54 }, 2000)).toBe(120 + 54 + 12);
    expect(liftOf({ top: 2000 - 121 - 54, bottom: 2000 - 121, height: 54 }, 2000)).toBeNull();
    // Tablet: as on the desktop, no extra space below the shell (bar 40 px above the window edge).
    expect(liftOf({ top: 834 - 40 - 54, bottom: 834 - 40, height: 54 }, 834)).toBe(106);
  });
});

describe('toastLift', () => {
  it('measures registered bars and forgets them when unregistering', () => {
    vi.stubGlobal('innerHeight', 900);
    expect(toastLift.bottom).toBeNull();
    const off = unsavedBar(bar(806, 54));
    expect(toastLift.bottom).toBe(106);
    if (typeof off === 'function') off();
    expect(toastLift.bottom).toBeNull();
  });

  it('takes the highest of two bars and measures again on scrolling and resizing', async () => {
    vi.stubGlobal('innerHeight', 900);
    let lowTop = 806;
    const low = bar(() => lowTop, 54);
    const offLow = toastLift.add(low);
    const high = bar(780, 54);
    const offHigh = toastLift.add(high);
    expect(toastLift.bottom).toBe(132);
    offHigh();
    expect(toastLift.bottom).toBe(106);

    // The bar moves (sticky) when scrolling: measured again in the next frame.
    lowTop = 760;
    document.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => expect(toastLift.bottom).toBe(152));

    vi.stubGlobal('innerHeight', 920);
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(toastLift.bottom).toBe(172));
    offLow();
    expect(toastLift.bottom).toBeNull();
  });

  it('takes a second bar like the unsaved bar: the toast sits above the higher one and comes down when it goes', () => {
    vi.stubGlobal('innerHeight', 844);
    // Phone: the unsaved pill and, above it in height, the bar of a selection.
    const unsaved = unsavedBar(bar(844 - 12 - 60, 60));
    expect(toastLift.bottom).toBe(84);
    const selection = bottomBar(bar(844 - 20 - 128, 128));
    expect(toastLift.bottom).toBe(160);
    leave(selection);
    expect(toastLift.bottom).toBe(84);

    // The other way round: the selection's bar stays when the unsaved bar goes.
    const again = bottomBar(bar(844 - 20 - 128, 128));
    leave(unsaved);
    expect(toastLift.bottom).toBe(160);
    leave(again);
    expect(toastLift.bottom).toBeNull();
  });

  /** A toast in the shell, whose lower edge is at `bottom` in the window. */
  function toastIn(bottom: number): HTMLElement {
    const el = document.body.appendChild(document.createElement('div'));
    Object.defineProperty(el, 'offsetParent', { value: bar(0, bottom) });
    return el;
  }

  it('measures from the edge of the shell the toast lies in, which ends above the phone’s navigation bar', () => {
    vi.stubGlobal('innerHeight', 844);
    // 12 px above the shell's edge, that is 46 px above the window's.
    const unsaved = unsavedBar(bar(844 - 34 - 12 - 60, 60));
    const gone = toastLift.addToast(toastIn(844 - 34));
    expect(toastLift.bottom).toBe(84);
    gone();
    // A shell that ends below the window, as `innerHeight` is rounded down.
    const other = toastLift.addToast(toastIn(844.4));
    expect(toastLift.bottom).toBe(118);
    other();
    leave(unsaved);
  });

  it('goes no further up than the window, on a phone held sideways with its keyboard', () => {
    /** Over the unsaved pill, 28 px above the edge of a window `height` px high, whose shell ends `edge` px above it. */
    const lift = (height: number, edge = 0) => {
      vi.stubGlobal('innerHeight', height);
      const toast = toastIn(height - edge);
      Object.defineProperty(toast, 'offsetHeight', { value: 52 });
      const gone = toastLift.addToast(toast);
      const unsaved = unsavedBar(bar(height - 28 - 56, 56));
      const { bottom } = toastLift;
      leave(unsaved);
      gone();
      return bottom;
    };
    // At 90 px it would be outside with all of its 52 px.
    expect([148, 147, 130, 90].map((height) => lift(height))).toEqual([96, 95, 78, 38]);
    expect(lift(130, 16)).toBe(78 - 16);
  });

  it('measures in the pixels of a zoomed page: 12 of them above the bar', () => {
    const unzoom = zoomPage(1.25);
    vi.stubGlobal('innerHeight', 1000);
    // A window 800 px high in the page's own; the shell ends 40 px above it, the bar, 60 px high, 12 px further up.
    const gone = toastLift.addToast(toastIn(1.25 * 760));
    const unsaved = unsavedBar(bar(1.25 * 688, 1.25 * 60));
    expect(toastLift.bottom).toBe(84);
    leave(unsaved);
    gone();
    unzoom();
  });

  describe('over a sheet', () => {
    it('sits 12 px above the buttons whose main action it would cover, from the start and wherever the sheet is', () => {
      vi.stubGlobal('innerHeight', 780);
      const done = sheetButtons(true)(row(780, 0, 94));
      expect(toastLift.bottom).toBe(106);
      leave(done);
      expect(toastLift.bottom).toBeNull();
      // Cancel and the action side by side, 22 px above the edge.
      const both = sheetButtons(true)(row(780, 22, 50));
      expect(toastLift.bottom).toBe(84);
      leave(both);
    });

    it('sits as many of its own pixels above them on a zoomed page', () => {
      const unzoom = zoomPage(1.25);
      vi.stubGlobal('innerHeight', 1.25 * 780);
      const done = sheetButtons(true)(row(780, 0, 94, 200, 1.25));
      expect(toastLift.bottom).toBe(106);
      leave(done);
      unzoom();
    });

    it('is not a pixel off where the sheet starts between two pixels', () => {
      vi.stubGlobal('innerHeight', 844);
      for (const sheetTop of [275.3, 275.5, 275.7]) {
        const done = sheetButtons(true)(row(844, 0, 94, sheetTop));
        expect(toastLift.bottom, `the sheet starts at ${sheetTop}`).toBe(106);
        leave(done);
      }
    });

    it('stays at its usual place over Cancel, also with a bar on the page under the sheet', () => {
      vi.stubGlobal('innerHeight', 780);
      const unsaved = unsavedBar(bar(780 - 12 - 60, 60));
      expect(toastLift.bottom).toBe(84);
      const buttons = sheetButtons(false)(row(780, 0, 156));
      // 84 px would be right on the action, the upper one of the two.
      expect(toastLift.bottom).toBeNull();
      leave(buttons);
      expect(toastLift.bottom).toBe(84);
      leave(unsaved);
      expect(toastLift.bottom).toBeNull();
    });

    it('goes by the sheet in front: the last one in the document, whichever registered last', () => {
      vi.stubGlobal('innerHeight', 780);
      const under = row(780, 0, 94);
      const over = row(780, 0, 156);
      const question = sheetButtons(false)(over);
      const result = sheetButtons(true)(under);
      expect(toastLift.bottom).toBeNull();
      leave(question);
      expect(toastLift.bottom).toBe(106);
      leave(result);
      expect(toastLift.bottom).toBeNull();
    });

    it('measures again when the window changes, as with the phone’s keyboard', async () => {
      vi.stubGlobal('innerHeight', 780);
      const done = sheetButtons(true)(row(780, 0, 94));
      expect(toastLift.bottom).toBe(106);
      // The keyboard's bar takes 20 px of the window's height only.
      vi.stubGlobal('innerHeight', 800);
      window.dispatchEvent(new Event('resize'));
      await vi.waitFor(() => expect(toastLift.bottom).toBe(126));
      leave(done);
    });
  });

  describe('over a dialog on the desktop', () => {
    type Side = [left: number, right: number];
    /** The error in German: from 500.5 to 939.5 px, in the middle of a window 1440 px wide. */
    const ERROR = 439;
    /** Cancel and the action of "Invite people". */
    const INVITE: Side[] = [
      [724, 838],
      [848, 1034],
    ];

    /**
     * A form 640 px wide and `high` px high, less where the window has less room, in the middle of a window 1440 px wide
     * and `innerHeight` high: its foot is 76 px high, with the buttons 4 px under its upper and 26 px above its lower
     * edge. With a `word` to type it is 172 px high: the field ends 24 px above the buttons. On the screen the dialog
     * still pops up, `scale` as large and 10 px too low. In a window too low for it the foot stays at the lower edge of
     * what is `scrolled` that far: its `offsetTop` counts that too.
     */
    function dialog(high: number, buttons: Side[], { scale = 1, word = false, scrolled = 0 } = {}): HTMLElement {
      const height = Math.min(high, innerHeight - 48);
      const top = (innerHeight - height) / 2;
      const end = top + height;
      const layer = document.body.appendChild(document.createElement('div'));
      const box = layer.appendChild(document.createElement('div'));
      const foot = box.appendChild(document.createElement('div'));
      /** `el` as it shows, laid out from `from` to `to`: the middle of the dialog keeps its place. */
      const lay = (el: HTMLElement, parent: HTMLElement, [left, right]: Side, from: number, to: number) => {
        Object.defineProperty(el, 'offsetParent', { value: parent });
        vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(
          DOMRect.fromRect({
            x: 720 + (left - 720) * scale,
            y: innerHeight / 2 + (from - innerHeight / 2) * scale + (scale === 1 ? 0 : 10),
            width: (right - left) * scale,
            height: (to - from) * scale,
          }),
        );
      };
      lay(box, layer, [400, 1040], top, end);
      Object.defineProperties(box, { offsetLeft: { value: 400 }, offsetTop: { value: Math.round(top) } });
      if (scale !== 1) box.style.transform = `matrix(${scale}, 0, 0, ${scale}, 0, 10)`;
      lay(foot, box, [400, 1040], end - (word ? 172 : 76), end);
      Object.defineProperties(foot, { offsetLeft: { value: 0 }, offsetTop: { value: height - 76 + scrolled } });
      if (word) lay(foot.appendChild(document.createElement('input')), box, [426, 1014], end - 146, end - 96);
      for (const side of buttons)
        lay(foot.appendChild(document.createElement('button')), scrolled ? foot : box, side, end - 72, end - 26);
      return foot;
    }

    /** A toast `width` px wide in the middle of the shell. */
    function toast(width: number, height = 52): () => void {
      const el = document.body.appendChild(document.createElement('div'));
      Object.defineProperties(el, {
        offsetLeft: { value: 720 },
        offsetWidth: { value: width },
        offsetHeight: { value: height },
      });
      return toastLift.addToast(el);
    }

    it('sits 12 px above the buttons it would touch at its usual place, 32 px above the edge', () => {
      const gone = toast(ERROR);
      const at = (window: number, high: number) => {
        vi.stubGlobal('innerHeight', window);
        const done = dialogButtons(dialog(high, INVITE));
        const { bottom } = toastLift;
        leave(done);
        return bottom;
      };
      // With one app and with two; a window under 847 or 911 px gives the dialog all its height.
      expect([700, 800, 911, 917, 950, 1010].map((window) => at(window, 799))).toEqual([
        112,
        112,
        144,
        null,
        null,
        null,
      ]);
      expect([700, 800, 911, 917, 975, 981].map((window) => at(window, 863))).toEqual([112, 112, 112, 115, 144, null]);
      gone();
      expect(at(700, 799)).toBeNull();
    });

    it('stays above them while everything over them is scrolled', () => {
      vi.stubGlobal('innerHeight', 700);
      const gone = toast(ERROR);
      const done = dialogButtons(dialog(799, INVITE, { scrolled: 130 }));
      expect(toastLift.bottom).toBe(112);
      leave(done);
      gone();
    });

    it('counts Cancel too, and leaves a short toast beside a single button', () => {
      vi.stubGlobal('innerHeight', 700);
      const short = toast(230);
      // From 605 to 835 px: over Cancel only.
      const both = dialogButtons(dialog(799, INVITE));
      expect(toastLift.bottom).toBe(112);
      leave(both);
      const single = dialogButtons(dialog(799, [[924, 1014]]));
      expect(toastLift.bottom).toBeNull();
      // A longer one takes its place: over the button.
      const long = toast(ERROR);
      short();
      expect(toastLift.bottom).toBe(112);
      long();
      expect(toastLift.bottom).toBeNull();
      leave(single);
    });

    it('stays where it only comes close, also with "Undo", which makes it 2 px higher', () => {
      vi.stubGlobal('innerHeight', 915);
      // The buttons end at 831 px, 84 px above the edge.
      const done = dialogButtons(dialog(799, INVITE));
      const plain = toast(ERROR);
      expect(toastLift.bottom).toBeNull();
      plain();
      const undo = toast(ERROR, 54);
      expect(toastLift.bottom).toBe(146);
      undo();
      leave(done);
    });

    it('is in place while the dialog pops up from a little smaller', () => {
      vi.stubGlobal('innerHeight', 800);
      const gone = toast(ERROR);
      for (const scale of [0.94, 0.97, 1.01, 1]) {
        const done = dialogButtons(dialog(799, INVITE, { scale }));
        expect(toastLift.bottom, `shown ${scale} as large`).toBe(112);
        leave(done);
      }
      gone();
    });

    it('moves with the window’s height', async () => {
      vi.stubGlobal('innerHeight', 1010);
      const gone = toast(ERROR);
      const done = dialogButtons(dialog(799, INVITE));
      expect(toastLift.bottom).toBeNull();
      // The dialog has kept its place in this test: 105.5 px from the upper edge, the foot from 828.5 px on.
      vi.stubGlobal('innerHeight', 906);
      window.dispatchEvent(new Event('resize'));
      await vi.waitFor(() => expect(toastLift.bottom).toBe(89));
      vi.stubGlobal('innerHeight', 1010);
      window.dispatchEvent(new Event('resize'));
      await vi.waitFor(() => expect(toastLift.bottom).toBeNull());
      leave(done);
      gone();
    });

    it('keeps its place above the bar of the page under the dialog, unless it touches the buttons there', () => {
      vi.stubGlobal('innerHeight', 1000);
      const gone = toast(ERROR);
      const unsaved = unsavedBar(bar(1000 - 28 - 56, 56));
      expect(toastLift.bottom).toBe(96);
      // The buttons end 226 px above the edge, then 126.5 px: between the toast's edges at 96 and 148 px.
      const small = dialogButtons(dialog(600, INVITE));
      expect(toastLift.bottom).toBe(96);
      leave(small);
      const high = dialogButtons(dialog(799, INVITE));
      expect(toastLift.bottom).toBe(188);
      leave(high);
      expect(toastLift.bottom).toBe(96);
      leave(unsaved);
      gone();
    });

    it('counts the field of a word too, where a bar has brought it past the buttons', () => {
      vi.stubGlobal('innerHeight', 470);
      const gone = toast(ERROR);
      const unsaved = unsavedBar(bar(470 - 28 - 56, 56));
      // The buttons end 96 px above the edge, where the toast begins. The field is between 120 and 170 px.
      const plain = dialogButtons(dialog(441, INVITE));
      expect(toastLift.bottom).toBe(96);
      leave(plain);
      const typed = dialogButtons(dialog(441, INVITE, { word: true }));
      expect(toastLift.bottom).toBe(24 + 172 + 12);
      leave(typed);
      expect(toastLift.bottom).toBe(96);
      leave(unsaved);
      gone();
    });

    describe('in a window too low for it, whose field scrolls under the buttons', () => {
      /**
       * A question 588 px wide in the middle of a window 1440 px wide and `innerHeight` high, 24 px from its edges. Its
       * row has no box: the buttons, 74 px high with 26 px under them, stay at the lower edge; the field with its label
       * is 77 px high, itself 50 px, and ends `gap` px above them, less than nothing under them. On the phone the sheet
       * reaches the window's lower edge. Where the buttons scroll too, all of it is `down` px further down.
       *
       * `stacked` are two of them on the phone, the action over Cancel: 52 px each, 10 px apart, with 34 px under them.
       * `scrolls`: they are where they stay otherwise, scrolled to their end. `fits`: the window is high enough.
       */
      function low(
        gap: number,
        { phone = false, down = 0, stacked = false, scrolls = false, fits = false } = {},
      ): HTMLElement {
        const layer = document.body.appendChild(document.createElement('div'));
        const box = layer.appendChild(document.createElement('div'));
        const foot = box.appendChild(document.createElement('div'));
        const lay = (el: HTMLElement, parent: HTMLElement, from: number, to: number) => {
          Object.defineProperty(el, 'offsetParent', { value: parent });
          vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(
            DOMRect.fromRect({ x: 426, y: from, width: 588, height: to - from }),
          );
        };
        const edge = innerHeight - (phone ? 0 : 24);
        const end = edge + down;
        lay(box, layer, 24, edge);
        Object.defineProperties(box, { offsetLeft: { value: 426 }, offsetTop: { value: 24 } });
        const field = foot.appendChild(document.createElement('label'));
        const buttons = foot.appendChild(document.createElement('div'));
        const top = end - (stacked ? 148 : 74);
        lay(buttons, box, top, end);
        if (!down && !scrolls && !fits) buttons.style.position = 'sticky';
        for (const from of stacked ? [top, top + 62] : [top])
          lay(buttons.appendChild(document.createElement('button')), buttons, from, from + (stacked ? 52 : 48));
        lay(field, box, top - gap - 77, top - gap);
        // The row then has a box, around the field and the buttons.
        if (fits) lay(foot, box, top - gap - 77, end);
        else foot.style.display = 'contents';
        lay(field.appendChild(document.createElement('input')), box, top - gap - 50, top - gap);
        return foot;
      }
      const liftOver = (foot: HTMLElement, attach = dialogButtons) => {
        const done = attach(foot);
        const { bottom } = toastLift;
        leave(done);
        return bottom;
      };

      it('sits above the buttons, and above the field too while some of it shows', () => {
        vi.stubGlobal('innerHeight', 360);
        const gone = toast(ERROR);
        const aboveButtons = 24 + 74 + 12;
        const aboveField = (gap: number) => aboveButtons + gap + 77;
        // All of it, its upper edge alone, and none of it: under the buttons, or under the strip over them.
        expect(liftOver(low(24))).toBe(aboveField(24));
        expect(liftOver(low(-37))).toBe(aboveField(-37));
        for (const gap of [-38, -60, -200]) expect(liftOver(low(gap)), `${gap} px`).toBe(aboveButtons);
        // Scrolled up as far as this there is room for the toast between the two.
        expect(liftOver(low(64))).toBe(aboveButtons);
        expect(liftOver(low(63))).toBe(aboveField(63));
        gone();
      });

      it('goes no further up than the window, over the label if need be, and then over the field’s edge', () => {
        const gone = toast(ERROR);
        // The label starts 63 px from the upper edge, the field 27 px further down.
        vi.stubGlobal('innerHeight', 262);
        expect(liftOver(low(24))).toBe(262 - 52);
        vi.stubGlobal('innerHeight', 224.5);
        expect(liftOver(low(24))).toBe(172);
        // 51 px over the field are too few for the toast: above the buttons it would cover 40 px of it.
        vi.stubGlobal('innerHeight', 223);
        expect(liftOver(low(24))).toBe(171);
        gone();
      });

      it('covers as little as it can where no place is free, on a phone held sideways with its keyboard', () => {
        const gone = toast(ERROR);
        // The dialog from 24 to 106 px, the field in its middle from 40 px on, the buttons under it: 12 px of the field
        // instead of 40.
        vi.stubGlobal('innerHeight', 130);
        expect(liftOver(low(24, { down: 82 }))).toBe(130 - 52);
        // Scrolled to its end, the buttons go from 24 to 60 px: 2 px of them, at the window's lower edge.
        vi.stubGlobal('innerHeight', 110);
        expect(liftOver(low(24))).toBe(0);
        // The field from 24 to 74 px, the buttons from 98 px on, of which 18 px show in the dialog.
        vi.stubGlobal('innerHeight', 140);
        expect(liftOver(low(24, { down: 56 }))).toBe(0);
        gone();
      });

      it('does the same over a sheet, above two buttons side by side', () => {
        vi.stubGlobal('innerHeight', 420);
        const gone = toast(230);
        expect(liftOver(low(24, { phone: true }), sheetButtons(true))).toBe(74 + 24 + 77 + 12);
        expect(liftOver(low(-60, { phone: true }), sheetButtons(true))).toBe(74 + 12);
        // 12 px above the buttons it would be out of the window.
        vi.stubGlobal('innerHeight', 110);
        expect(liftOver(low(24, { phone: true }), sheetButtons(true))).toBe(110 - 52);
        gone();
      });

      it('covers Cancel at its usual place over a sheet, but neither the field nor the action that scroll there', () => {
        const sheet = { phone: true, stacked: true };
        vi.stubGlobal('innerHeight', 420);
        const gone = toast(230);
        // On Cancel, 24 px above the edge, also with the field under the buttons right there.
        for (const gap of [24, -90]) expect(liftOver(low(gap, sheet), sheetButtons(false)), `${gap} px`).toBeNull();
        // Scrolled down 21 px the action comes to the toast, then the field, until only its upper edge shows, 24 px of it.
        const aboveField = 148 + 24 + 77 + 12;
        for (const down of [21, 60, 124, 160, 197])
          expect(liftOver(low(24, { ...sheet, down }), sheetButtons(false)), `${down} px`).toBe(aboveField - down);
        for (const down of [20, 198])
          expect(liftOver(low(24, { ...sheet, down }), sheetButtons(false)), `${down} px`).toBeNull();
        // No place is free of both: 14 px of the field rather than 16 px of the action, and Cancel rather than either.
        vi.stubGlobal('innerHeight', 150);
        expect(liftOver(low(24, { ...sheet, down: 60 }), sheetButtons(false))).toBe(150 - 52);
        expect(liftOver(low(24, { ...sheet, down: 44 }), sheetButtons(false))).toBe(0);
        vi.stubGlobal('innerHeight', 420);
        gone();
        expect(liftOver(low(24, { ...sheet, down: 60 }), sheetButtons(false))).toBeNull();
      });

      it('may touch the action’s edge over a sheet whose buttons stay, where a form’s field would be above them', () => {
        const sheet = { phone: true, stacked: true };
        vi.stubGlobal('innerHeight', 420);
        // Four lines: 22 px of the action.
        const gone = toast(358, 94);
        expect(liftOver(low(24, sheet), sheetButtons(false))).toBeNull();
        expect(liftOver(low(24, { ...sheet, fits: true }), sheetButtons(false))).toBeNull();
        // Scrolled to their end they stand there as well, but there is room above the field.
        const aboveField = 148 + 24 + 77 + 12;
        expect(liftOver(low(24, { ...sheet, scrolls: true }), sheetButtons(false))).toBe(aboveField);
        gone();
        // So long that it comes up to the field.
        vi.stubGlobal('innerHeight', 800);
        const long = toast(358, 160);
        expect(liftOver(low(24, { ...sheet, fits: true }), sheetButtons(false))).toBe(aboveField);
        long();
      });
    });

    it('goes above buttons higher up than any bar counts, where a bar has brought it to them', () => {
      vi.stubGlobal('innerHeight', 1000);
      const gone = toast(ERROR);
      // The bar of a selection, and a form whose foot ends 122 px above the edge, its buttons 26 px higher.
      const selection = bottomBar(bar(1000 - 32 - 56, 56));
      expect(toastLift.bottom).toBe(100);
      expect((1000 - 756) / 2).toBeGreaterThan(BAR_STUCK_MAX);
      const form = dialogButtons(dialog(756, INVITE));
      expect(toastLift.bottom).toBe(122 + 76 + 12);
      leave(form);
      leave(selection);
      gone();
    });

    it('goes by the dialog in front: the last one in the document', () => {
      vi.stubGlobal('innerHeight', 800);
      const gone = toast(ERROR);
      const under = dialog(799, INVITE);
      const question = dialogButtons(dialog(300, INVITE));
      const form = dialogButtons(under);
      expect(toastLift.bottom).toBeNull();
      leave(question);
      expect(toastLift.bottom).toBe(112);
      leave(form);
      gone();
    });
  });

  it('stops listening to scrolling without bars', async () => {
    vi.stubGlobal('innerHeight', 900);
    const el = bar(806, 54);
    toastLift.add(el)();
    const spy = vi.spyOn(toastLift, 'measure');
    document.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(spy).not.toHaveBeenCalled();
  });
});
