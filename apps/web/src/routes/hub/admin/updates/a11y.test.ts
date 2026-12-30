/**
 * axe-core over Administration › Updates in every state (loading, updates of
 * the hub and of apps, of an app alone, up to date, a source without an
 * answer, not checked yet, checking, switched off, loading failed, with the
 * dialog of the licenses), desktop and phone, light and dark, English and
 * German. The colour contrast is left to the browser audit
 * (`scripts/a11y/scenarios/updates.mjs` and `licenses.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { violations } from '@roedy/ui/testing';
import { updatesBadge, type UpdatesView } from '#lib/admin-updates.svelte.ts';
import { licenses } from '#lib/licenses.ts';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { page } from '#lib/test/page.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import { app, HUB, HUB_BEHIND, LICENSES, MAIL_BEHIND, updatesView } from '#lib/test/updates.ts';
import DialogHost from './DialogHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({ page }));

/** Requests without an answer get one at the end of the test: those for the updates wait for one another. */
const pending: (() => void)[] = [];
const never = () => new Promise<{ status: number }>((resolve) => pending.push(() => resolve({ status: 500 })));

afterEach(() => {
  for (const answer of pending.splice(0)) answer();
  delete document.documentElement.dataset.mode;
  resetSignedIn();
  updatesBadge.count = 0;
  licenses.reset();
});

type View = ReturnType<typeof renderSignedIn>;

interface State {
  name: string;
  /** What the hub knows; without it the first load gets no answer. */
  updates?: UpdatesView;
  failed?: boolean;
  ready: (view: View) => Promise<unknown>;
}

const loaded = (view: View) => view.findByRole('region', { name: m.up_status_title() });
const howTo = (view: View) => view.findByRole('region', { name: m.up_how_title() });

const STATES: State[] = [
  { name: 'loading', ready: (view) => view.findByRole('status') },
  {
    name: 'updates',
    updates: updatesView({
      items: [
        HUB_BEHIND,
        { ...MAIL_BEHIND, reason: 'rate_limited' },
        app('notes', { reason: 'not_found' }),
        app('plain', { source: null, source_url: null }),
        app('off', { enabled: false }),
      ],
    }),
    ready: howTo,
  },
  { name: 'update of an app', updates: updatesView({ items: [HUB, MAIL_BEHIND] }), ready: howTo },
  { name: 'up to date', updates: updatesView(), ready: loaded },
  {
    name: 'source without an answer',
    updates: updatesView({ items: [HUB, app('mail', { reason: 'unreachable' })] }),
    ready: loaded,
  },
  { name: 'not checked yet', updates: updatesView({ checked_at: null, items: [HUB] }), ready: loaded },
  {
    name: 'checking',
    updates: updatesView({ items: [HUB_BEHIND] }),
    ready: async (view) => {
      await loaded(view);
      // On the phone the bar above the page has the button.
      const button = view.queryByRole('button', { name: m.up_check() });
      if (button) await fireEvent.click(button);
      else ui.pageAction?.()?.onclick(new MouseEvent('click'));
      await view.findByText(m.up_st_busy());
    },
  },
  { name: 'switched off', updates: updatesView({ enabled: false, next_at: null }), ready: loaded },
  { name: 'loading failed', failed: true, ready: (view) => view.findByRole('alert') },
  {
    name: 'licenses',
    updates: updatesView(),
    ready: async (view) => {
      await fireEvent.click(await view.findByRole('link', { name: m.up_about_licenses_open() }));
      await fireEvent.click(await view.findByRole('button', { name: /^net-core/ }));
    },
  },
];

describe('Administration › Updates has no axe violations', () => {
  for (const lang of ['en', 'de'] as const) {
    for (const mode of ['light', 'dark'] as const) {
      for (const mobile of [false, true]) {
        for (const state of STATES) {
          it(`${state.name} (${lang}, ${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
            setPhone(mobile);
            document.documentElement.dataset.mode = mode;
            prefs.set({ mode, lang });
            const view = renderSignedIn(DialogHost, {
              path: '/hub/admin/updates',
              api: {
                'GET admin/updates': [
                  state.failed
                    ? { status: 500, body: { error: 'internal' } }
                    : state.updates
                      ? { body: state.updates }
                      : never,
                ],
                'POST admin/updates/check': [never],
                'GET /_hub/licenses.json': [{ body: LICENSES }],
              },
            });
            await state.ready(view);
            expect(await violations(view)).toEqual([]);
          });
        }
      }
    }
  }
});
