/**
 * axe-core over the main states of Settings › Profile (desktop and mobile),
 * each in the light and the dark theme; the colour contrast is left to the
 * browser audit (`scripts/a11y/scenarios/profile.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { violations } from '@roedy/ui/testing';
import type { ProfileAnswer } from '#lib/profile.svelte.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { homeEntriesApp } from '#lib/test/apps.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const ME: ProfileAnswer = {
  id: '01JUSER',
  email: 'alex@example.com',
  display_name: 'Alex Example',
  role: 'admin',
  mfa_enabled: true,
  password_changed_at: '2026-10-20T10:00:00Z',
  email_change: null,
  sole_admin: false,
  avatar: { photo: null, color: null },
  created_at: '2026-01-10T10:00:00Z',
  system_mail_configured: true,
};
const OPEN = { email: 'new@example.com', expires_at: '2026-10-27T10:00:00Z' };
/** The new address kept without a link, as there was no system mail. */
const KEPT = { email: 'new@example.com', expires_at: null };
/** The copy of the data that is ready to download. */
const COPY = {
  state: 'ready',
  requested_at: '2026-10-26T11:58:00.000Z',
  ready_at: '2026-10-26T11:58:02.000Z',
  expires_at: '2026-11-02T11:58:02.000Z',
  file: 'roedy-hub-alex-example.zip',
  size: 2_400_000,
};
const APPS = [
  { id: 't1', name: 'iPhone', created_at: '2026-09-01T10:00:00Z', last_used_at: '2026-10-20T10:00:00Z' },
  { id: 't2', name: 'Laptop', created_at: '2026-09-02T10:00:00Z', last_used_at: null },
];

afterEach(() => {
  resetSignedIn();
  myApps.reset();
  delete document.documentElement.dataset.mode;
});

type View = ReturnType<typeof renderSignedIn>;
type Case = [name: string, show: () => Promise<View>];

function open(me: ProfileAnswer | null, api: ApiRoutes = {}): View {
  return renderSignedIn(Page, {
    path: '/hub/account/profile',
    api: {
      'GET auth/me': [me ? { body: me } : { status: 500, body: {} }],
      'GET auth/totp/devices': [{ body: { devices: APPS, recovery: { unused: 2 } } }],
      'GET auth/sessions': [{ body: { sessions: [{}] } }],
      'GET auth/me/export': [{ body: { export: null } }],
      ...api,
    },
  });
}

async function ready(me: ProfileAnswer | null = ME, api: ApiRoutes = {}): Promise<View> {
  const view = open(me, api);
  await view.findByRole('button', { name: 'Edit display name' });
  return view;
}

/** The page once the card "Your data" shows `text`, after this answer about the copy. */
async function data(answer: NonNullable<ApiRoutes[string]>[number], text: string): Promise<View> {
  const view = await ready(ME, { 'GET auth/me/export': [answer] });
  await view.findByText(text);
  return view;
}

const input = (view: View, label: string, value: string) =>
  fireEvent.input(view.getByLabelText(label), { target: { value } });

const STATES: Case[] = [
  ['ready', () => ready()],
  [
    'a user with apps',
    async () => {
      const view = await ready({ ...ME, role: 'user' }, { 'GET apps': [{ body: { apps: [homeEntriesApp()] } }] });
      await view.findByText('Calendar');
      return view;
    },
  ],
  ['with a photo', () => ready({ ...ME, avatar: { photo: '/api/v1/users/01JUSER/avatar?v=1', color: null } })],
  [
    'security not available',
    () =>
      ready(ME, {
        'GET auth/totp/devices': [{ status: 500, body: {} }],
        'GET auth/sessions': [{ status: 500, body: {} }],
      }),
  ],
  [
    'load failed',
    async () => {
      const view = open(null);
      await view.findByRole('button', { name: 'Try again' });
      return view;
    },
  ],
  [
    'editing the name with an error',
    async () => {
      const view = await ready();
      await fireEvent.click(view.getByRole('button', { name: 'Edit display name' }));
      await input(view, 'Display name', 'Alex <R>');
      await fireEvent.click(view.getByRole('button', { name: 'Save' }));
      await view.findByText('The name contains invalid characters.');
      return view;
    },
  ],
  [
    'email form with errors',
    async () => {
      const view = await ready(ME, { 'PATCH auth/me': [{ status: 422, body: { error: 'invalid_code' } }] });
      await fireEvent.click(view.getByRole('button', { name: 'Change email address' }));
      await input(view, 'New email address', 'new@example.com');
      await input(view, 'Repeat new email address', 'new@example.com');
      await input(view, 'Current password', 'Secret-123');
      await input(view, 'One-time code', '123456');
      await fireEvent.click(view.getByRole('button', { name: 'Send confirmation link' }));
      await view.findByText('That code isn’t right. Enter the current code from “iPhone”.');
      return view;
    },
  ],
  [
    'confirmation pending with a failure',
    async () => {
      const view = await ready(
        { ...ME, email_change: OPEN },
        { 'POST auth/me/email/resend': [{ status: 502, body: { error: 'mail_failed', previous_link_valid: true } }] },
      );
      await fireEvent.click(view.getByRole('button', { name: 'Resend link' }));
      await view.findByRole('alert');
      return view;
    },
  ],
  [
    'email form without a system mail',
    async () => {
      const view = await ready({ ...ME, system_mail_configured: false });
      await fireEvent.click(view.getByRole('button', { name: 'Change email address' }));
      await view.findByRole('button', { name: 'Change address' });
      return view;
    },
  ],
  ['new address kept without a link', () => ready({ ...ME, email_change: KEPT, system_mail_configured: false })],
  ['first link of a new address can go out', () => ready({ ...ME, email_change: KEPT })],
  ['link sent, no system mail anymore', () => ready({ ...ME, email_change: OPEN, system_mail_configured: false })],
  [
    'photo refused',
    async () => {
      const view = await ready({ ...ME, avatar: { photo: null, color: 'sage' } });
      const picker = view.container.ownerDocument.querySelector<HTMLInputElement>('input[type="file"]');
      if (!picker) throw new Error('no file input');
      const file = new File(['GIF89a'], 'photo.gif', { type: 'image/gif' });
      Object.defineProperty(picker, 'files', { value: [file], configurable: true });
      await fireEvent.change(picker);
      await view.findByRole('alert');
      return view;
    },
  ],
  ['only administrator', () => ready({ ...ME, sole_admin: true })],
  [
    'copy of the data being prepared',
    () => data({ body: { export: { state: 'preparing', requested_at: COPY.requested_at } } }, 'Being prepared'),
  ],
  ['copy of the data ready', () => data({ body: { export: COPY } }, 'Ready')],
  ['state of the copy loading', () => data(() => new Promise<never>(() => {}), 'Loading data …')],
  [
    'state of the copy not loaded',
    () => data({ status: 500, body: { error: 'internal' } }, 'Couldn’t load the status of your copy'),
  ],
];

describe('accessibility (axe)', () => {
  for (const phone of [false, true]) {
    for (const mode of ['light', 'dark'] as const) {
      it.each(STATES)(`has no violations: %s (${phone ? 'mobile' : 'desktop'}, ${mode})`, async (_name, show) => {
        prefs.set({ mode });
        document.documentElement.dataset.mode = mode;
        setPhone(phone);
        const view = await show();
        expect(await violations(view)).toEqual([]);
        view.unmount();
      });
    }
  }
});
