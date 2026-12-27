/**
 * axe-core over Account › Appearance in every state – the defaults (the
 * system's scheme), each scheme chosen, text and layout changed –, on the
 * desktop and the phone, in the light and the dark theme, in English and
 * German; and the contrast of its pale text. All other colour contrast and the
 * toast "Saved" (the layout's) are left to the browser audit
 * (`scripts/a11y/scenarios/appearance.mjs`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODES } from '@roedy/tokens';
import { COLORS } from '#lib/brand.ts';
import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';
import { applyAccent } from '@roedy/ui';
import { contrast, hex, violations } from '@roedy/ui/testing';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  applyAccent(document.documentElement, null);
  resetSignedIn();
});

interface State {
  name: string;
  values?: Partial<Settings>;
}

const STATES: State[] = [
  { name: 'defaults' },
  { name: 'light scheme chosen', values: { mode: 'light' } },
  { name: 'dark scheme chosen', values: { mode: 'dark' } },
  { name: 'large text, compact, no animations', values: { font_size: 'large', density: 'compact', animations: false } },
  { name: 'small text, comfortable', values: { font_size: 'small', density: 'comfortable' } },
  { name: 'German', values: { lang: 'de' } },
];

describe('Appearance page accessibility', () => {
  for (const mobile of [false, true]) {
    for (const mode of ['light', 'dark'] as const) {
      for (const state of STATES) {
        it(`${state.name} (${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
          setPhone(mobile);
          document.documentElement.dataset.mode = mode;
          // The colour of Account, as the layout sets it.
          applyAccent(document.documentElement, COLORS.account);
          prefs.set({ ...state.values });
          renderSignedIn(Page, { role: 'user' });
          expect(await violations(document.body)).toEqual([]);
        });
      }
    }
  }
});

// The descriptions of the cards and rows and the segments not chosen: `--mfg` on the card of the desktop, the phone's
// box, the page itself and a segment's sunken ground. axe leaves the rows in the desktop's cards undecided.
describe('The appearance page’s pale text', () => {
  it.each(['light', 'dark'] as const)('stays legible (%s)', (mode) => {
    const text = hex(MODES[mode]['--mfg']);
    for (const ground of ['--surface2', '--surface', '--cnv', '--sunken'] as const) {
      expect(contrast(text, hex(MODES[mode][ground])), ground).toBeGreaterThanOrEqual(4.5);
    }
  });
});
