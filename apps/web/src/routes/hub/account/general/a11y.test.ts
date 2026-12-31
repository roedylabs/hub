/**
 * axe-core over Account › General in every state – the defaults, everything
 * switched, with apps, German –, on the desktop and the phone, in the light and
 * the dark theme. Colour contrast and the toast "Saved" (the layout's) are left to the
 * browser audit (`scripts/a11y/scenarios/general.mjs`); the pale text has the
 * colours of `../appearance/a11y.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAccent } from '@roedy/ui';
import { violations } from '@roedy/ui/testing';
import { COLORS } from '#lib/brand.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  applyAccent(document.documentElement, null);
  resetSignedIn();
  myApps.reset();
});

const APPS = [homeEntriesApp(), homeApp()];
const STATES: { name: string; values: Partial<Settings>; apps?: typeof APPS }[] = [
  { name: 'defaults', values: {} },
  {
    name: 'everything switched',
    values: { confirm_delete: false, undo_delay: 10, shortcuts: false, developer: true },
  },
  { name: 'with apps', values: {}, apps: APPS },
  { name: 'German', values: { lang: 'de' }, apps: APPS },
];

describe('General page accessibility', () => {
  for (const mobile of [false, true]) {
    for (const mode of ['light', 'dark'] as const) {
      for (const state of STATES) {
        it(`${state.name} (${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
          setPhone(mobile);
          document.documentElement.dataset.mode = mode;
          // The colour of Account, as the layout sets it.
          applyAccent(document.documentElement, COLORS.account);
          prefs.set({ mode, ...state.values });
          if (state.apps) myApps.set(state.apps);
          const view = renderSignedIn(Page, { role: 'user' });
          expect(view.getAllByRole('link')).toHaveLength(1 + (state.apps?.length ?? 0));
          expect(await violations(document.body)).toEqual([]);
        });
      }
    }
  }
});
