/**
 * axe-core over the hub's page in Administration › Apps in every state (with
 * a newer version, up to date, the users not loaded, skeleton), desktop and
 * phone, light and dark. The colour contrast is left to the browser audit
 * (`scripts/a11y/scenarios/apps.mjs`).
 */
import type { RenderResult } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { violations } from '@roedy/ui/testing';
import { renderSignedIn, resetSignedIn, setPhone, TEST_USER, type ApiRoutes } from '#lib/test/signed-in.ts';
import { HUB, updatesView } from '#lib/test/updates.ts';
import Page from './+page.svelte';

const USERS = [
  { ...TEST_USER, role: 'admin' },
  { id: 'i1', name: null, email: 'kim@example.com', role: 'user' },
];

afterEach(() => {
  resetSignedIn();
  delete document.documentElement.dataset.mode;
});

type View = RenderResult<never>;
interface Case {
  /** Answers of this case's own; made anew for each run, which uses them up. */
  routes?: () => ApiRoutes;
  then: (v: View) => Promise<unknown>;
}

const CASES: Record<string, Case> = {
  'a newer version': { then: (v) => v.findByText('Newest version') },
  'up to date': {
    routes: () => ({ 'GET admin/updates': [{ body: updatesView({ items: [HUB] }) }] }),
    then: (v) => v.findByText('Up to date'),
  },
  'users not loaded': {
    routes: () => ({ 'GET users': [{ status: 500, body: { error: 'internal' } }] }),
    then: (v) => v.findByRole('alert'),
  },
  skeleton: {
    routes: () => ({ 'GET users': [() => new Promise(() => {})] }),
    then: (v) => v.findByText('Loading data …'),
  },
};

describe('Administration › Apps › the hub accessibility (axe)', () => {
  for (const mode of ['light', 'dark'] as const) {
    for (const phone of [false, true]) {
      it.each(Object.keys(CASES))(`has no violations: %s (${phone ? 'phone' : 'desktop'}, ${mode})`, async (name) => {
        document.documentElement.dataset.mode = mode;
        prefs.set({ mode });
        setPhone(phone);
        const { routes, then } = CASES[name] as Case;
        const view = renderSignedIn(Page, {
          path: '/hub/admin/apps/hub',
          api: {
            'GET users': [{ body: { users: USERS } }],
            'GET admin/updates': [{ body: updatesView({ items: [{ ...HUB, latest: '0.2.0', available: true }] }) }],
            ...routes?.(),
          },
        }) as unknown as View;
        await then(view);
        expect(await violations(view)).toEqual([]);
      });
    }
  }
});
