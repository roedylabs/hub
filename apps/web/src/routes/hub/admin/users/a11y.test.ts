/**
 * axe-core over Administration › Users in the canvas's states (the list,
 * "Invite people" with marked addresses and the apps' menus, its result when
 * invitations were created without system email or not sent, the selection
 * with its list of roles and with its app access, without system email, a
 * search without results, the load error, the slow first load's skeleton),
 * desktop and phone, light and dark, English and German. The dialogs render
 * through `DialogHost` as in the layout; "No connection" is the layout's. The
 * colour contrast is left to the browser audit (`scripts/a11y/scenarios/users.mjs`).
 */
import { fireEvent, type RenderResult } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { violations } from '@roedy/ui/testing';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { pairedApp, pendingApp } from '#lib/test/apps.ts';
import { renderSignedIn, resetSignedIn, setPhone, TEST_USER, type ApiRoutes } from '#lib/test/signed-in.ts';
import type { ListedUser } from '#lib/users.svelte.ts';
import DialogHost from './DialogHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  resetSignedIn();
});

const NOW = Date.now();
const before = (hours: number) => new Date(NOW - hours * 3600_000).toISOString();
const base = { mfa: false, created_at: before(500), last_seen_at: before(2) };
const USERS: ListedUser[] = [
  { ...base, id: TEST_USER.id, status: 'active', name: TEST_USER.name, email: TEST_USER.email, role: 'admin' },
  { ...base, id: 'u1', status: 'active', name: 'Alice Brown', email: 'alice@example.com', role: 'admin', mfa: true },
  { ...base, id: 'u3', status: 'locked', name: 'Sophie Taylor', email: 'sophie@example.com', role: 'user' },
  {
    id: 'i2',
    status: 'invited',
    name: null,
    email: 'paul@example.com',
    role: 'user',
    created_at: before(1),
    mail_sent_at: null,
    expires_at: before(-100),
    expired: false,
    requested_at: null,
  },
  {
    id: 'i3',
    status: 'invited',
    name: 'Eve Moore',
    email: 'eve@example.com',
    role: 'user',
    created_at: before(300),
    mail_sent_at: before(200),
    expires_at: before(30),
    expired: true,
    requested_at: before(4),
  },
];
const APPS = { body: { apps: [pairedApp(), pairedApp({ slug: 'notes' }), pendingApp()] } };

type View = RenderResult<never>;

interface State {
  name: string;
  mail?: string;
  routes?: () => ApiRoutes;
  ready: (view: View) => Promise<unknown>;
}

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const rowOf = (view: View, name: string) => view.getByText(name).closest('li') as HTMLElement;
const listed = (view: View) => view.findByText('Alice Brown');

/** "Invite" (the page's action, beside the title or in the phone's bar) with addresses typed in. */
async function invite(view: View, emails: string) {
  await listed(view);
  ui.pageAction?.()?.onclick?.(new MouseEvent('click'));
  await vi.waitFor(() => expect(byId('ad-em')).not.toBeNull());
  await fireEvent.input(byId('ad-em'), { target: { value: emails } });
}

/** Sophie Taylor selected: the selection's bar. */
async function select(view: View) {
  await listed(view);
  await fireEvent.click(rowOf(view, 'Sophie Taylor').querySelector('[role="checkbox"]') as HTMLElement);
  await vi.waitFor(() => expect(view.getByRole('toolbar')).toBeInTheDocument());
}

/** "Invite people" sent for tim@example.com, whose invitation did not go out by email. */
const TIM: ListedUser = { ...(USERS[3] as ListedUser), id: 'n1', email: 'tim@example.com' };
const created = (mail: boolean) => ({
  'GET users': [{ body: { users: USERS } }, ...Array.from({ length: 4 }, () => ({ body: { users: [...USERS, TIM] } }))],
  'POST invites': [
    { status: 201, body: { invites: [{ id: 'n1', email: 'tim@example.com', sent: false }], system_mail: mail } },
  ],
});

const STATES: State[] = [
  { name: 'list', ready: listed },
  {
    name: 'invite with marked addresses and the apps',
    routes: () => ({ 'GET admin/apps': [APPS] }),
    ready: async (view) => {
      await invite(view, 'alice@example.com broken@ new@example.com ');
      await view.findByRole('alert');
      await fireEvent.click(byId('st-pk-fm-mail-b'));
    },
  },
  {
    name: 'invitation created without system email',
    mail: 'none',
    routes: () => created(false),
    ready: async (view) => {
      await invite(view, 'tim@example.com');
      await fireEvent.click(byId('st-fm-ok'));
      await vi.waitFor(() => expect(view.container.querySelector('.res')).not.toBeNull());
    },
  },
  {
    name: 'invitation not sent',
    routes: () => created(true),
    ready: async (view) => {
      await invite(view, 'tim@example.com');
      await fireEvent.click(byId('st-fm-ok'));
      await vi.waitFor(() => expect(view.container.querySelector('.res')).not.toBeNull());
    },
  },
  {
    name: 'selection: change role',
    ready: async (view) => {
      await select(view);
      await fireEvent.click(byId('ad-sel-role'));
      await view.findByRole('listbox');
    },
  },
  {
    name: 'selection: app access',
    routes: () => ({ 'GET admin/apps': [APPS] }),
    ready: async (view) => {
      await select(view);
      await vi.waitFor(() => expect(byId('ad-sel-acc')).not.toBeNull());
      await fireEvent.click(byId('ad-sel-acc'));
      await view.findByRole('dialog');
    },
  },
  {
    name: 'without system email',
    mail: 'none',
    ready: async (view) => {
      await listed(view);
      await vi.waitFor(() => expect(byId('ad-nomail')).not.toBeNull());
    },
  },
  {
    name: 'search without results',
    ready: async (view) => {
      await listed(view);
      await fireEvent.input(byId('ad-q'), { target: { value: 'xyz' } });
      await view.findByRole('status');
    },
  },
  {
    // The last chip: on the phone the line scrolls to it.
    name: 'status filter',
    ready: async (view) => {
      await listed(view);
      const chips = view.container.querySelectorAll<HTMLElement>('[role="radiogroup"] [role="radio"]');
      const last = chips[chips.length - 1];
      if (last) await fireEvent.click(last);
      await vi.waitFor(() => expect(last).toHaveAttribute('aria-checked', 'true'));
    },
  },
  {
    name: 'load error',
    routes: () => ({ 'GET users': [{ status: 500, body: { error: 'internal' } }] }),
    ready: (view) => view.findByRole('alert'),
  },
  {
    name: 'slow first load',
    routes: () => ({ 'GET users': [() => new Promise(() => {})] }),
    ready: (view) => view.findByRole('status'),
  },
];

describe('Administration › Users has no axe violations', () => {
  for (const lang of ['en', 'de'] as const) {
    for (const mode of ['light', 'dark'] as const) {
      for (const mobile of [false, true]) {
        for (const state of STATES) {
          it(`${state.name} (${lang}, ${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
            setPhone(mobile);
            document.documentElement.dataset.mode = mode;
            prefs.set({ mode, lang });
            const view = renderSignedIn(DialogHost, {
              path: '/hub/admin/users',
              api: {
                'GET users': Array.from({ length: 5 }, () => ({ body: { users: USERS } })),
                'GET admin/system-mail': [{ body: { status: state.mail ?? 'ok' } }],
                ...state.routes?.(),
              },
            }) as unknown as View;
            await state.ready(view);
            expect(await violations(view)).toEqual([]);
          });
        }
      }
    }
  }
});
