import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODES } from '@roedy/tokens';
import { contrast, hex, over } from '@roedy/ui/testing';
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import LoadingRow from './LoadingRow.svelte';

const SOURCE = readFileSync(join(import.meta.dirname, 'LoadingRow.svelte'), 'utf8');

describe('a card whose contents are still on their way', () => {
  it('says so in one row, with nothing to press', () => {
    const view = render(LoadingRow, { id: 'load', icon: 'ti-user', isMobile: false });
    expect(view.getByText('Loading data …')).toBeInTheDocument();
    expect(view.queryByRole('button')).toBeNull();
  });

  it('names what is on its way where it says more', () => {
    const view = render(LoadingRow, { id: 'load', icon: 'ti-devices', label: 'Loading devices…', isMobile: false });
    expect(view.getByText('Loading devices…')).toBeInTheDocument();
    expect(view.queryByText('Loading data …')).toBeNull();
  });

  // The browser audit sees it on the phone only: axe leaves the rows of the desktop's cards undecided.
  it.each(['light', 'dark'] as const)('is pale, but its text stays legible (%s)', (mode) => {
    const opacity = Number(/\.loading \{\s*opacity: ([\d.]+);/.exec(SOURCE)?.[1]);
    expect(opacity).toBeLessThan(1);
    const text = hex(MODES[mode]['--fg']);
    // The cards of the desktop and of the phone.
    for (const name of ['--surface2', '--surface'] as const) {
      const card = hex(MODES[mode][name]);
      // Some distance to the limit: the browser rounds intermediate values.
      expect(contrast(over(card, text, opacity), card), name).toBeGreaterThanOrEqual(4.6);
    }
  });
});
