/**
 * axe-core over Administration › Updates in every state (up to date, updates
 * and failures, switched off, failed load), desktop and mobile, light and
 * dark. Colour contrast is left to the browser audit (scripts/a11y/audit.mjs).
 */
import { screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { violations } from '@roedy/ui/testing';
import { updatesBadge } from '#lib/admin-updates.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import { app, HUB, MAIL_BEHIND, updatesView } from '#lib/test/updates.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  resetSignedIn();
  updatesBadge.count = 0;
  delete document.documentElement.dataset.mode;
});

const VIEWS = {
  current: updatesView(),
  updates: updatesView({
    items: [
      { ...HUB, latest: '0.2.0', available: true },
      { ...MAIL_BEHIND, reason: 'rate_limited' },
      app('notes', { reason: 'not_found' }),
      app('plain', { source: null, source_url: null }),
      app('off', { enabled: false }),
    ],
  }),
  off: updatesView({ enabled: false, next_at: null }),
};

type State = keyof typeof VIEWS | 'failed';

async function show(state: State) {
  const view = renderSignedIn(Page, {
    path: '/hub/admin/updates',
    api: {
      'GET admin/updates': [state === 'failed' ? { status: 500, body: { error: 'internal' } } : { body: VIEWS[state] }],
    },
  });
  const ready = () =>
    state === 'failed'
      ? screen.getByRole('button', { name: 'Try again' })
      : screen.getByRole('heading', { level: 2, name: 'Versions' });
  await vi.waitFor(() => expect(ready()).toBeInTheDocument());
  return view;
}

describe('Updates page – axe', () => {
  for (const mobile of [false, true])
    for (const mode of ['light', 'dark'] as const)
      for (const state of ['current', 'updates', 'off', 'failed'] as const)
        it(`${state}, ${mobile ? 'mobile' : 'desktop'}, ${mode}`, async () => {
          document.documentElement.dataset.mode = mode;
          prefs.set({ mode });
          setPhone(mobile);
          const view = await show(state);
          expect(await violations(view)).toEqual([]);
        });
});
