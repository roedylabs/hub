/**
 * axe-core over Settings › Notifications, desktop and mobile, in the light and the dark theme. Colour contrast is
 * left to the browser audit.
 */
import { violations } from '@roedy/ui/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { sourcesOf } from '#lib/test/notifications.ts';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  resetSignedIn();
});

describe('Notifications page accessibility', () => {
  for (const mobile of [false, true]) {
    for (const mode of ['light', 'dark'] as const) {
      it(`${mobile ? 'mobile' : 'desktop'}, ${mode}`, async () => {
        setPhone(mobile);
        document.documentElement.dataset.mode = mode;
        prefs.set({ mode });
        const view = renderSignedIn(Page, {
          role: 'user',
          api: { 'GET notifications/settings': [{ body: { sources: sourcesOf() } }] },
        });
        await view.findByRole('heading', { level: 2, name: 'Calendar' });
        expect(await violations(view)).toEqual([]);
        // Without a system mail: the reason in the address's tile, the test email greyed out.
        session.setSystemMail(false);
        await view.findByText(/^System email isn’t set up:/);
        expect(await violations(view)).toEqual([]);
      });
    }
  }
});
