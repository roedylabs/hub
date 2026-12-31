/**
 * axe-core over the page of an app in every state (paired with entries and a
 * newer version, offline with waiting events, switched off, waiting for
 * pairing, the new pairing code, the licenses it ships and that it does not
 * answer with them, the questions before switching off and removing, who has
 * access not loaded or still loading, skeleton, not found, failed load),
 * desktop and phone, light and dark. The colour contrast is left to the
 * browser audit (`scripts/a11y/scenarios/apps.mjs` and `licenses.mjs`).
 */
import { cleanup, fireEvent, within, type RenderResult } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASIDE_WAIT_MS } from '#lib/load.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { APP_USERS, disabledApp, entriesApp, offlineApp, pairedApp, PAIRING, pendingApp } from '#lib/test/apps.ts';
import { violations } from '@roedy/ui/testing';
import type { AdminApp } from '#lib/apps.ts';
import { LICENSES } from '#lib/test/licenses.ts';
import { page } from '#lib/test/page.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import { app as updateOf, HUB, updatesView } from '#lib/test/updates.ts';
import DialogHost from './DialogHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const LATER = '2099-01-01T00:00:00Z';
const failed = { status: 500, body: { error: 'internal' } };
/** Webmail at 1.2.0 with 1.3.0 out; Mail at 1.2.0, the newest. */
const BEHIND = updateOf('webmail', {
  version: '1.2.0',
  latest: '1.3.0',
  available: true,
  notes_url: 'https://example.com/notes',
});
const NEWEST = updateOf('mail', { version: '1.2.0', latest: '1.2.0' });

afterEach(() => {
  // Before the reset: without its address the page would ask for another app.
  cleanup();
  vi.useRealTimers();
  resetSignedIn();
  delete document.documentElement.dataset.mode;
});

type View = RenderResult<never>;
interface Case {
  app: AdminApp;
  /** Answers of this case's own; made anew for each run, which uses them up. */
  routes?: () => ApiRoutes;
  /** Shows only once the page waits no longer for what loads beside the app. */
  late?: boolean;
  then: (v: View) => Promise<unknown>;
}

const press = async (v: View, name: string) => fireEvent.click(await v.findByRole('button', { name }));
const openLicenses = async (v: View) =>
  fireEvent.click(await v.findByRole('link', { name: 'Licenses of all packages' }));

const CASES: Record<string, Case> = {
  paired: { app: entriesApp(), then: (v) => v.findByText('Newest version') },
  'offline with waiting events': { app: offlineApp(), then: (v) => v.findByText('Events are waiting') },
  'switched off': { app: disabledApp(), then: (v) => v.findByText('Hidden for everyone') },
  'waiting for pairing': { app: pendingApp(LATER), then: (v) => v.findByText(/Lost the code\?/) },
  'new pairing code': {
    app: pendingApp(LATER),
    routes: () => ({
      'POST admin/apps/wiki/pairing-code': [{ body: { app: pendingApp(LATER), pairing: PAIRING } }],
    }),
    then: async (v) => {
      await press(v, 'New pairing code');
      await v.findByRole('dialog', { name: 'Pairing code for wiki' });
    },
  },
  'licenses of what it ships': {
    app: pairedApp(),
    routes: () => ({ 'GET admin/apps/mail/licenses': [{ body: LICENSES }] }),
    then: async (v) => {
      await openLicenses(v);
      await v.findByText('2 packages that Mail ships');
    },
  },
  'licenses of an app that does not answer': {
    app: offlineApp(),
    routes: () => ({
      'GET admin/apps/notes/licenses': [{ status: 503, body: { error: 'app_unavailable' } }],
    }),
    then: async (v) => {
      await openLicenses(v);
      await v.findByText('The app isn’t answering. Please try again.');
    },
  },
  'question before switching off': {
    app: pairedApp(),
    then: async (v) => {
      await fireEvent.click(await v.findByRole('switch', { name: 'Switched on' }));
      await v.findByRole('alertdialog', { name: 'Switch off Mail?' });
    },
  },
  'question before removing': {
    app: pairedApp(),
    then: async (v) => {
      await press(v, 'Remove app');
      await v.findByRole('alertdialog', { name: 'Remove Mail?' });
    },
  },
  'who has access not loaded': {
    app: pairedApp(),
    routes: () => ({ 'GET admin/apps/mail/users': [failed] }),
    then: (v) => v.findByText('Couldn’t load who has access.'),
  },
  'who has access still loading': {
    app: pairedApp(),
    routes: () => ({ 'GET admin/apps/mail/users': [() => new Promise(() => {})] }),
    late: true,
    then: (v) => within(v.getByRole('region', { name: 'Who has access' })).findByText('Loading data …'),
  },
  'check failed': {
    app: pairedApp(),
    routes: () => ({
      'GET admin/updates': [{ body: updatesView({ items: [{ ...NEWEST, reason: 'unreachable' }] }) }],
    }),
    then: (v) => v.findByText('Check failed'),
  },
  skeleton: {
    app: pairedApp(),
    routes: () => ({ 'GET admin/apps/mail': [() => new Promise(() => {})] }),
    then: (v) => v.findByText('Loading data …'),
  },
  'not found': {
    app: pairedApp(),
    routes: () => ({ 'GET admin/apps/mail': [{ status: 404, body: { error: 'not_found' } }] }),
    then: (v) => v.findByText('It may have been removed in the meantime.'),
  },
  'failed load': {
    app: pairedApp(),
    routes: () => ({ 'GET admin/apps/mail': [failed] }),
    then: (v) => v.findByRole('alert'),
  },
};

describe('Administration › Apps › an app accessibility (axe)', () => {
  for (const mode of ['light', 'dark'] as const) {
    for (const phone of [false, true]) {
      it.each(Object.keys(CASES))(`has no violations: %s (${phone ? 'phone' : 'desktop'}, ${mode})`, async (name) => {
        document.documentElement.dataset.mode = mode;
        prefs.set({ mode });
        setPhone(phone);
        const { app, routes, late, then } = CASES[name] as Case;
        page.params = { slug: app.slug };
        if (late) vi.useFakeTimers();
        const view = renderSignedIn(DialogHost, {
          path: `/hub/admin/apps/${app.slug}`,
          api: {
            [`GET admin/apps/${app.slug}`]: [{ body: { app } }],
            [`GET admin/apps/${app.slug}/users`]: [{ body: APP_USERS }],
            'GET admin/updates': [{ body: updatesView({ items: [HUB, BEHIND, NEWEST] }) }],
            ...routes?.(),
          },
        }) as unknown as View;
        if (late) await vi.advanceTimersByTimeAsync(ASIDE_WAIT_MS);
        vi.useRealTimers();
        await then(view);
        expect(await violations(view)).toEqual([]);
      });
    }
  }
});
