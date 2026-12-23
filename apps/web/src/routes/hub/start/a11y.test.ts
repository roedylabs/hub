/**
 * axe-core over the home page in every state (tiles with an offline app, the
 * pairing hint, without a name, empty for a user, for an administrator and for
 * one without access, placeholders, failure card, "Try again" running, "No
 * connection"), desktop and mobile, light and dark. The colour contrast is
 * left to the browser audit (`scripts/a11y/scenarios/home.mjs`).
 */
import type { RenderResult } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HomeApp } from '#lib/apps.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { violations } from '@roedy/ui/testing';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes, type Role } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const APPS: HomeApp[] = [
  homeApp(),
  homeApp({
    slug: 'notes',
    name: 'Notes',
    description: 'Shared notes',
    url: '/notes/',
    icon: '/api/v1/apps/notes/icon.svg?v=0123456789abcdef',
    status: 'offline',
  }),
  homeEntriesApp({ status: 'offline' }),
];

afterEach(() => {
  resetSignedIn();
  delete document.documentElement.dataset.mode;
});

type View = RenderResult<never>;

async function home(opts: {
  phone?: boolean;
  role?: Role;
  /** Without one the account has no name. */
  named?: boolean;
  api: ApiRoutes;
  wait: (v: View) => Promise<unknown>;
}) {
  setPhone(opts.phone ?? false);
  const view = renderSignedIn(Page, { role: opts.role ?? 'admin', api: opts.api }) as unknown as View;
  if (opts.named === false && session.user) session.user = { ...session.user, name: '' };
  await opts.wait(view);
  return view;
}

// Functions: `mockApi` uses its answers up.
const tiles = (): ApiRoutes => ({
  'GET apps': [{ body: { apps: APPS } }],
  'GET admin/apps': [{ body: { apps: [{ slug: 'wiki', state: 'pending', name: null }] } }],
});
const empty = (all: { slug: string; state: 'pending' | 'paired'; name: null }[] = []): ApiRoutes => ({
  'GET apps': [{ body: { apps: [] } }],
  'GET admin/apps': [{ body: { apps: all } }],
});

const CASES: [string, () => Promise<View>][] = [
  ['tiles with pairing hint (desktop)', () => home({ api: tiles(), wait: (v) => v.findByRole('note') })],
  ['tiles with pairing hint (mobile)', () => home({ phone: true, api: tiles(), wait: (v) => v.findByRole('note') })],
  [
    'tiles without a name (mobile)',
    () =>
      home({
        phone: true,
        named: false,
        api: tiles(),
        wait: (v) => v.findByRole('heading', { level: 1, name: 'Hello' }),
      }),
  ],
  ['empty, user (desktop)', () => home({ role: 'user', api: empty(), wait: (v) => v.findByText('No apps yet') })],
  [
    'empty, administrator (mobile)',
    () => home({ phone: true, api: empty(), wait: (v) => v.findByRole('link', { name: 'Manage apps' }) }),
  ],
  [
    'empty but for an app that waits for pairing (desktop)',
    () =>
      home({
        api: empty([{ slug: 'wiki', state: 'pending', name: null }]),
        wait: (v) => v.findByText('Add your first app'),
      }),
  ],
  [
    'empty, administrator without access (desktop)',
    () =>
      home({ api: empty([{ slug: 'mail', state: 'paired', name: null }]), wait: (v) => v.findByText('No apps yet') }),
  ],
  [
    'placeholders (desktop)',
    () =>
      home({
        role: 'user',
        api: { 'GET apps': [() => new Promise(() => {})] },
        wait: (v) => v.findByRole('status'),
      }),
  ],
  [
    'failure card (mobile)',
    () =>
      home({
        phone: true,
        role: 'user',
        api: { 'GET apps': [{ status: 500, body: { error: 'internal' } }] },
        wait: (v) => v.findByRole('alert'),
      }),
  ],
  [
    'failure card, "Try again" running (desktop)',
    () =>
      home({
        role: 'user',
        api: { 'GET apps': [{ status: 500, body: { error: 'internal' } }, () => new Promise(() => {})] },
        wait: async (v) => {
          (await v.findByRole('button', { name: 'Try again' })).click();
          return v.findByRole('button', { name: 'Loading …' });
        },
      }),
  ],
  [
    'no connection (mobile)',
    () =>
      home({
        phone: true,
        role: 'user',
        api: { 'GET apps': [() => Promise.reject(new TypeError('offline')), () => new Promise(() => {})] },
        wait: (v) => v.findByRole('alertdialog'),
      }),
  ],
];

describe('home page accessibility (axe)', () => {
  for (const mode of ['light', 'dark'] as const) {
    it.each(CASES)(`has no violations: %s (${mode})`, async (_name, show) => {
      document.documentElement.dataset.mode = mode;
      prefs.set({ mode });
      const view = await show();
      // The whole body: "No connection" stands there, beside the page.
      expect(await violations(view.baseElement)).toEqual([]);
    });
  }
});
