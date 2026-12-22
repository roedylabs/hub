/**
 * axe-core over Account › Appearance in every state – the defaults (the
 * system's scheme), each scheme chosen, text and layout changed –, on the
 * desktop and the phone, in the light and the dark theme, in English and
 * German. Colour contrast and the toast "Saved" (the layout's) are left to the
 * browser audit (`scripts/a11y/scenarios/appearance.mjs`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';
import { violations } from '@roedy/ui/testing';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  delete document.documentElement.dataset.accent;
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
          document.documentElement.dataset.accent = 'orchid';
          prefs.set({ ...state.values });
          renderSignedIn(Page, { role: 'user' });
          expect(await violations(document.body)).toEqual([]);
        });
      }
    }
  }
});
