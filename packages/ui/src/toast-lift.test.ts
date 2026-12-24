// Taken over from Roedy Mail (`apps/web/src/lib/toast-lift.test.ts`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BAR_STUCK_MAX,
  bottomBar,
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
 * sheet glides in, and its rectangles are a little off.
 */
function row(viewport: number, bottom: number, height: number, sheetTop = 200): HTMLElement {
  const layer = document.createElement('div');
  const dialog = layer.appendChild(document.createElement('div'));
  const el = dialog.appendChild(document.createElement('div'));
  document.body.append(layer);
  const lay = (node: HTMLElement, parent: HTMLElement | null, top: number, shown: number, height: number) => {
    Object.defineProperties(node, { offsetParent: { value: parent }, offsetTop: { value: Math.round(top) } });
    vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ y: shown, width: 360, height }));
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
  document.documentElement.style.removeProperty('--sab');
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

  it('measures from the edge of the shell, which ends above the phone’s navigation bar', () => {
    vi.stubGlobal('innerHeight', 844);
    document.documentElement.style.setProperty('--sab', '34px');
    // 12 px above the shell's edge, that is 46 px above the window's.
    const unsaved = unsavedBar(bar(844 - 34 - 12 - 60, 60));
    expect(toastLift.bottom).toBe(84);
    leave(unsaved);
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
