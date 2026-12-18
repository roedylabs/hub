/**
 * axe-core over Administration › Apps in every state (the list with an app
 * in every status, "Add app" with and without field errors, the pairing
 * code, a switch on its way, empty, skeleton, failed load), desktop and
 * phone, light and dark. The question before switching off is the layout's;
 * the colour contrast is left to the browser audit
 * (`scripts/a11y/scenarios/apps.mjs`), which shows that question too.
 */
import { fireEvent, type RenderResult, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { disabledApp, entriesApp, offlineApp, pairedApp, PAIRING, pendingApp } from '#lib/test/apps.ts';
import { violations } from '@roedy/ui/testing';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import { HUB, updatesView } from '#lib/test/updates.ts';
import DialogHost from './DialogHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const APPS = [
  entriesApp({ update: { latest: '1.5.0', notes_url: null } }),
  pendingApp('2099-01-01T00:00:00Z'),
  offlineApp(),
  disabledApp({ slug: 'cal', name: { en: 'Calendar', de: 'Kalender' } }),
  pairedApp({ slug: 'files', name: { en: 'Files', de: 'Dateien' }, health: null }),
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

async function apps(phone: boolean, { routes, then }: Case) {
  setPhone(phone);
  const view = renderSignedIn(DialogHost, {
    path: '/hub/admin/apps',
    api: {
      'GET admin/apps': Array.from({ length: 3 }, () => ({ body: { apps: APPS } })),
      'GET users': [{ body: { users: [{ apps: { webmail: 'admin' } }, {}] } }],
      'GET admin/updates': [{ body: updatesView({ items: [{ ...HUB, latest: '0.2.0', available: true }] }) }],
      ...routes?.(),
    },
  }) as unknown as View;
  await then(view);
  return view;
}

/** Opens "Add app" (on the phone its button is the bar's, which the layout draws) and types both addresses. */
async function fill(view: View, slug: string, internal: string) {
  await view.findByText('Notes');
  ui.pageAction?.()?.onclick?.(new MouseEvent('click'));
  const box = await view.findByRole('dialog', { name: 'Add app' });
  await fireEvent.input(within(box).getByLabelText('Address'), { target: { value: slug } });
  await fireEvent.input(within(box).getByLabelText('Internal address'), { target: { value: internal } });
  return box;
}
const send = (box: HTMLElement) => fireEvent.click(within(box).getByRole('button', { name: 'Add' }));

const CASES: Record<string, Case> = {
  list: { then: (v) => v.findByText('Notes') },
  'add app': { then: (v) => fill(v, 'chat', 'http://chat:4000') },
  'add app with field errors': {
    then: async (v) => {
      await send(await fill(v, '2x', 'chat:4000'));
      expect(await v.findAllByRole('alert')).toHaveLength(2);
    },
  },
  'pairing code': {
    routes: () => ({
      'POST admin/apps': [
        { status: 201, body: { app: pendingApp('2099-01-01T00:00:00Z', { slug: 'chat' }), pairing: PAIRING } },
      ],
    }),
    then: async (v) => {
      await send(await fill(v, 'chat', 'http://chat:4000'));
      await v.findByRole('dialog', { name: 'Pairing code for chat' });
    },
  },
  'switch on its way': {
    routes: () => ({ 'PATCH admin/apps/cal': [() => new Promise(() => {})] }),
    then: async (v) => {
      const toggle = await v.findByRole('switch', { name: 'Calendar switched on' });
      await fireEvent.click(toggle);
      await vi.waitFor(() => expect(toggle).toHaveAttribute('aria-busy', 'true'));
    },
  },
  empty: { routes: () => ({ 'GET admin/apps': [{ body: { apps: [] } }] }), then: (v) => v.findByText('No apps yet') },
  skeleton: {
    routes: () => ({ 'GET admin/apps': [() => new Promise(() => {})] }),
    then: (v) => v.findByText('Loading data …'),
  },
  'failed load': {
    routes: () => ({ 'GET admin/apps': [{ status: 500, body: { error: 'internal' } }] }),
    then: (v) => v.findByRole('alert'),
  },
};

describe('Administration › Apps accessibility (axe)', () => {
  for (const mode of ['light', 'dark'] as const) {
    for (const phone of [false, true]) {
      it.each(Object.keys(CASES))(`has no violations: %s (${phone ? 'phone' : 'desktop'}, ${mode})`, async (name) => {
        document.documentElement.dataset.mode = mode;
        prefs.set({ mode });
        const view = await apps(phone, CASES[name] as Case);
        expect(await violations(view)).toEqual([]);
      });
    }
  }
});
