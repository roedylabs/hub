/**
 * axe-core over a person's page in its states (an account, the own one, a
 * suspended one, a password link kept after copying failed, invitations sent,
 * requested again, expired, not sent and without system email, the devices
 * loading and failed, an unknown ID, the list failed), desktop and phone,
 * light and dark, English and German. The colour contrast is left to the
 * browser audit (`scripts/a11y/scenarios/users.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { violations } from '@roedy/ui/testing';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { pairedApp } from '#lib/test/apps.ts';
import { page } from '#lib/test/page.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, TEST_USER, type ApiRoutes } from '#lib/test/signed-in.ts';
import type { ListedUser } from '#lib/users.svelte.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  resetSignedIn();
});

const NOW = Date.now();
const before = (hours: number) => new Date(NOW - hours * 3600_000).toISOString();
const base = { mfa: false, created_at: before(500), last_seen_at: before(2) };
const ME: ListedUser = {
  ...base,
  id: TEST_USER.id,
  status: 'active',
  name: TEST_USER.name,
  email: TEST_USER.email,
  role: 'admin',
  apps: { mail: 'admin' },
};
const ALICE: ListedUser = {
  ...base,
  id: 'u1',
  status: 'active',
  name: 'Alice Brown',
  email: 'alice@example.com',
  role: 'admin',
  mfa: true,
  apps: { mail: 'admin' },
};
const SOPHIE: ListedUser = {
  ...base,
  id: 'u3',
  status: 'locked',
  name: 'Sophie Taylor',
  email: 'sophie@example.com',
  role: 'user',
  apps: {},
};
const invite = (over: Partial<ListedUser> = {}): ListedUser => ({
  id: 'i2',
  status: 'invited',
  name: null,
  email: 'paul@example.com',
  role: 'user',
  created_at: before(72),
  mail_sent_at: before(72),
  expires_at: before(-100),
  expired: false,
  requested_at: null,
  apps: { mail: 'user' },
  ...over,
});
const details = (u: ListedUser, codes: { unused: number; total: number } | null = { unused: 2, total: 10 }) => ({
  body: {
    user: {
      ...u,
      sessions: [
        { created_at: before(30), last_seen_at: before(2) },
        { created_at: before(60), last_seen_at: before(5) },
      ],
      recovery_codes: codes,
    },
  },
});

type View = ReturnType<typeof renderSignedIn>;
interface State {
  name: string;
  id: string;
  /** The person in the list (with the own account); without one the ID is unknown. */
  user?: ListedUser;
  /** Answers besides the list's (fresh per test: `mockApi` takes them off their queues). */
  routes?: () => ApiRoutes;
  mail?: 'ok' | 'none';
  ready: (view: View) => Promise<unknown>;
}

/** Waits for an element of the state (by ID: the same in English and German). */
const has = (selector: string) => (view: View) =>
  vi.waitFor(() => expect(view.container.querySelector(selector)).not.toBeNull());

const STATES: State[] = [
  {
    name: 'account',
    id: 'u1',
    user: ALICE,
    routes: () => ({ 'GET users/u1': [details(ALICE)] }),
    ready: has('#st-dlgo-pwl'),
  },
  {
    name: 'own account',
    id: TEST_USER.id,
    user: ME,
    routes: () => ({ [`GET users/${TEST_USER.id}`]: [details(ME, null)] }),
    ready: has('#st-l-udev'),
  },
  {
    name: 'suspended',
    id: 'u3',
    user: SOPHIE,
    routes: () => ({ 'GET users/u3': [details(SOPHIE, null)] }),
    ready: has('#st-l-udev'),
  },
  {
    // Only the hub's entries in app access: Admin greyed, "No access".
    name: 'user without paired apps',
    id: 'u3',
    user: SOPHIE,
    routes: () => ({ 'GET users/u3': [details(SOPHIE, null)], 'GET admin/apps': [{ body: { apps: [] } }] }),
    ready: has('#st-l-acc-hub-admin'),
  },
  {
    name: 'password link kept',
    id: 'u1',
    user: ALICE,
    routes: () => ({
      'GET users/u1': [details(ALICE)],
      'POST users/u1/password-link': [{ body: { sent: false, url: 'https://hub.example.com/login/reset/abc' } }],
    }),
    mail: 'none',
    // jsdom has neither a clipboard nor `execCommand`: copying fails as in a browser that refuses it.
    ready: async (view) => {
      await has('#st-dlgo-pwl')(view);
      await vi.waitFor(() => expect(view.calls.some((c) => c.path === 'admin/system-mail')).toBe(true));
      const button = view.container.querySelector<HTMLElement>('#st-dlgo-pwl');
      if (button) await fireEvent.click(button);
      ui.confirmOk();
      await has('input[readonly]')(view);
    },
  },
  {
    name: 'invitation sent',
    id: 'i2',
    user: invite(),
    ready: has('#st-l-ulink'),
  },
  {
    name: 'invitation requested again',
    id: 'i2',
    user: invite({ expires_at: before(20), expired: true, requested_at: before(3) }),
    ready: (view) => view.findByRole('status'),
  },
  {
    name: 'invitation expired',
    id: 'i2',
    user: invite({ expires_at: before(20), expired: true }),
    ready: (view) => view.findByRole('status'),
  },
  {
    name: 'invitation not sent',
    id: 'i2',
    user: invite({ mail_sent_at: null }),
    ready: (view) => view.findByRole('alert'),
  },
  {
    name: 'invitation without system email',
    id: 'i2',
    user: invite({ mail_sent_at: null }),
    mail: 'none',
    ready: (view) => view.findByRole('note'),
  },
  {
    name: 'devices loading',
    id: 'u1',
    user: ALICE,
    routes: () => ({ 'GET users/u1': [() => new Promise(() => {})] }),
    ready: has('#st-l-uload'),
  },
  {
    name: 'devices failed',
    id: 'u1',
    user: ALICE,
    routes: () => ({ 'GET users/u1': [{ status: 500, body: { error: 'internal' } }] }),
    ready: (view) => view.findByRole('alert'),
  },
  {
    name: 'unknown',
    id: 'u9',
    ready: (view) => view.findByRole('status'),
  },
  {
    name: 'list failed',
    id: 'u1',
    routes: () => ({ 'GET users': [{ status: 500, body: { error: 'internal' } }] }),
    ready: (view) => view.findByRole('alert'),
  },
];

describe('A person’s page has no axe violations', () => {
  for (const lang of ['en', 'de'] as const) {
    for (const mode of ['light', 'dark'] as const) {
      for (const mobile of [false, true]) {
        for (const state of STATES) {
          it(`${state.name} (${lang}, ${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
            setPhone(mobile);
            document.documentElement.dataset.mode = mode;
            prefs.set({ mode, lang });
            page.params = { id: state.id };
            const users = state.user && state.user.id !== ME.id ? [ME, state.user] : [ME];
            const view = renderSignedIn(Page, {
              path: `/hub/admin/users/${state.id}`,
              api: {
                'GET users': [{ body: { users } }],
                'GET admin/system-mail': [{ body: { status: state.mail ?? 'ok' } }],
                'GET admin/apps': [{ body: { apps: [pairedApp()] } }],
                ...state.routes?.(),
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
