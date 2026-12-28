// Taken over from Roedy Mail (`apps/web/src/lib/components/Tooltip.test.ts`).
import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectHub } from '../hub.svelte.ts';
import { PREFS_KEY } from '../prefs.ts';
import { ui } from '../state/ui.svelte.ts';
import { zoomPage } from '../testing/zoom.ts';
import Tooltip from './Tooltip.svelte';

let undo: (() => void)[] = [];

afterEach(() => {
  for (const off of undo) off();
  undo = [];
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('Tooltip', () => {
  it('measures itself and reports the position', () => {
    const onplace = vi.fn();
    const tip = {
      text: 'Edit',
      side: 'top' as const,
      phase: 'measure' as const,
      warm: false,
      anchor: { x: 100, y: 100, w: 40, h: 40 },
    };
    const { getByRole } = render(Tooltip, { tip, onplace });
    expect(getByRole('tooltip')).toHaveTextContent('Edit');
    expect(getByRole('tooltip')).toHaveAttribute('id', 'sn-tip');
    // jsdom measures 0 × 0: centered above the element.
    expect(onplace).toHaveBeenCalledWith(expect.objectContaining({ phase: 'show', side: 'top', x: 120, y: 92 }));
  });

  it('stays in the window of a zoomed page', () => {
    undo.push(zoomPage(1.1));
    vi.stubGlobal('innerWidth', 1100);
    vi.stubGlobal('innerHeight', 880);
    const onplace = vi.fn();
    const tip = {
      text: 'Edit',
      side: 'bottom' as const,
      phase: 'measure' as const,
      warm: false,
      // In the page's pixels, of which the window is 1000 wide and 800 high.
      anchor: { x: 980, y: 750, w: 20, h: 40 },
    };
    render(Tooltip, { tip, onplace });
    // No room below, and 8 px from the right edge.
    expect(onplace).toHaveBeenCalledWith(expect.objectContaining({ side: 'top', x: 990, y: 742 }));
    onplace.mockClear();
    render(Tooltip, { tip: { ...tip, anchor: { x: 990, y: 100, w: 20, h: 40 } }, onplace });
    expect(onplace).toHaveBeenCalledWith(expect.objectContaining({ side: 'bottom', x: 992, y: 148 }));
  });

  it('goes when the font size changes, here or in another tab: the page under it is laid out anew', async () => {
    undo.push(connectHub({ root: null, session: false }));
    undo.push(() => (ui.tip = null));
    ui.tip = { text: 'Edit', side: 'top', phase: 'show', warm: false, anchor: { x: 100, y: 100, w: 40, h: 40 } };
    render(Tooltip, { tip: ui.tip, onplace: vi.fn() });
    const change = (prefs: object) => {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      window.dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY }));
      return tick();
    };
    await change({ density: 'compact' });
    expect(ui.tip.phase).toBe('show');
    await change({ density: 'compact', font_size: 'large' });
    expect(ui.tip.phase).toBe('hide');
  });
});
