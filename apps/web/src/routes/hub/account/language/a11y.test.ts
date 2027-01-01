/**
 * axe-core over Account › Language & region in every state – each language,
 * a country with own formats and a chosen time zone, the zone locked while it
 * is automatic, every menu open –, on the desktop and the phone, in the light
 * and the dark theme. Colour contrast and the toast "Saved" (the layout's) are
 * left to the browser audit (`scripts/a11y/scenarios/language.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLORS } from '#lib/brand.ts';
import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';
import { applyAccent } from '@roedy/ui';
import { violations } from '@roedy/ui/testing';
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
  values: Partial<Settings>[];
  /** The menu that is open, by its row. */
  open?: string;
}

const OWN: Partial<Settings>[] = [
  { lang: 'en', region: 'CH' },
  { date_format: 'iso', time_zone_auto: false, time_zone: 'Asia/Tokyo' },
];

const STATES: State[] = [
  { name: 'English', values: [{ lang: 'en' }] },
  { name: 'System', values: [{ lang: 'system' }] },
  { name: 'German', values: [{ lang: 'de' }] },
  { name: 'a country, own formats and a chosen zone', values: OWN },
  ...['country', 'tz', 'date', 'time', 'week', 'num'].map((open) => ({
    name: `the menu "${open}"`,
    values: OWN,
    open,
  })),
];

describe('Language & region page accessibility', () => {
  for (const mobile of [false, true]) {
    for (const mode of ['light', 'dark'] as const) {
      for (const state of STATES) {
        it(`${state.name} (${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
          setPhone(mobile);
          document.documentElement.dataset.mode = mode;
          // The colour of Account, as the layout sets it.
          applyAccent(document.documentElement, COLORS.account);
          for (const patch of state.values) prefs.set(patch);
          const view = renderSignedIn(Page, { role: 'user' });
          if (state.open) {
            await fireEvent.click(view.container.querySelector(`#st-pk-${state.open}-b`)!);
            expect(view.getByRole('listbox')).toBeInTheDocument();
          }
          expect(await violations(document.body)).toEqual([]);
        });
      }
    }
  }
});
