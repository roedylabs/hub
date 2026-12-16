/**
 * axe-core over Administration › Email in every state (loading, connected,
 * not set up, no connection, a password not saved yet, field errors while
 * typing and after "Save", saving, loading failed), desktop and phone, light
 * and dark, English and German. The colour contrast is left to the browser
 * audit (`scripts/a11y/scenarios/email.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { violations } from '@roedy/ui/testing';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { NO_MAIL, type SystemMail } from '#lib/system-mail.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  resetSignedIn();
});

const STORED: SystemMail = {
  server_url: 'https://mail.example.com',
  user: 'noreply@example.com',
  has_secret: true,
  identity_id: 'i1',
  sender_name: null,
  reply_to: null,
  keep_sent: true,
  status: 'ok',
  reason: null,
  checked_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  identities: [{ id: 'i1', name: 'Example Org', email: 'noreply@example.com' }],
};

type View = ReturnType<typeof renderSignedIn>;

interface State {
  name: string;
  /** The stored account; without it the settings do not load. */
  mail?: SystemMail;
  routes?: () => ApiRoutes;
  ready?: (view: View) => Promise<unknown>;
}

const never = () => new Promise<never>(() => {});
const loaded = (view: View) => view.findByRole('region', { name: m.email_status_title() });
const type = (view: View, label: string, value: string) =>
  fireEvent.input(view.getByLabelText(label, { selector: 'input' }), { target: { value } });
const save = (view: View) => fireEvent.click(view.container.querySelector('.dirty-save') as HTMLElement);

const STATES: State[] = [
  { name: 'loading', routes: () => ({ 'GET admin/system-mail': [never] }) },
  { name: 'connected', mail: STORED, ready: loaded },
  { name: 'not set up', mail: NO_MAIL, ready: loaded },
  { name: 'no connection', mail: { ...STORED, status: 'err', reason: 'auth_failed' }, ready: loaded },
  {
    name: 'password unsaved',
    mail: STORED,
    ready: async (view) => {
      await loaded(view);
      await type(view, m.email_secret_password(), 'new-pw');
    },
  },
  {
    name: 'field error',
    mail: STORED,
    ready: async (view) => {
      await loaded(view);
      await type(view, m.email_url_label(), 'mail.example.com');
      await type(view, m.email_reply_label(), 'support@');
    },
  },
  {
    name: 'field error after "Save"',
    mail: NO_MAIL,
    ready: async (view) => {
      await loaded(view);
      await type(view, m.email_name_label(), 'x'.repeat(101));
      await save(view);
      await vi.waitFor(() => expect(view.getAllByRole('alert')).toHaveLength(4));
    },
  },
  {
    name: 'saving',
    mail: STORED,
    routes: () => ({ 'PUT admin/system-mail': [never] }),
    ready: async (view) => {
      await loaded(view);
      await type(view, m.email_secret_password(), 'new-pw');
      await save(view);
      await view.findByText(m.email_st_busy());
    },
  },
  {
    name: 'loading failed',
    routes: () => ({ 'GET admin/system-mail': [{ status: 500, body: { error: 'internal' } }] }),
    ready: (view) => view.findByRole('alert'),
  },
];

describe('Administration › Email has no axe violations', () => {
  for (const lang of ['en', 'de'] as const) {
    for (const mode of ['light', 'dark'] as const) {
      for (const mobile of [false, true]) {
        for (const state of STATES) {
          it(`${state.name} (${lang}, ${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
            setPhone(mobile);
            document.documentElement.dataset.mode = mode;
            prefs.set({ mode, lang });
            const view = renderSignedIn(Page, {
              path: '/hub/admin/email',
              api: { 'GET admin/system-mail': [{ body: state.mail }], ...state.routes?.() },
            });
            await state.ready?.(view);
            expect(await violations(view)).toEqual([]);
          });
        }
      }
    }
  }
});
