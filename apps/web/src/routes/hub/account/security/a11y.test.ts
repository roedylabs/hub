/**
 * axe-core over Settings › Security in its main states (loaded with and
 * without an authenticator app, loading failed, adding an app with an error,
 * setup replaced in another window, removing the last app, new recovery
 * codes shown, new codes with a lockout, the password form with errors,
 * adding a passkey with an error, removing a passkey, a browser without
 * passkeys, creating an access token with an error, a new token shown,
 * revoking a token and removing an expired one),
 * desktop and mobile, in the light and the dark theme. Colour contrast is
 * left to the browser audit (`scripts/a11y/scenarios/security.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { violations } from '@roedy/ui/testing';
import type { MfaOverview } from '#lib/security.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import { stubWebAuthn, unstubWebAuthn } from '#lib/test/webauthn.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

afterEach(() => {
  unstubWebAuthn();
  delete document.documentElement.dataset.mode;
  resetSignedIn();
});

const MFA: MfaOverview = {
  devices: [{ id: 't1', name: 'iPhone', created_at: '2026-10-01T09:00:00Z', last_used_at: '2026-10-26T10:00:00Z' }],
  recovery: { total: 10, unused: 9, created_at: '2026-10-01T09:00:00Z' },
};
const NO_MFA: MfaOverview = { devices: [], recovery: null };
const CODES = Array.from({ length: 10 }, (_, i) => `K7PX-${String(1000 + i)}`);
const SESSIONS = [
  {
    id: 's0',
    current: true,
    device: 'Firefox on Linux',
    device_type: 'desktop',
    place: 'Hamburg, Germany',
    ip: '198.51.x.x',
    created_at: '2026-10-26T08:00:00Z',
    last_seen_at: '2026-10-26T12:00:00Z',
  },
  {
    id: 's1',
    current: false,
    device: 'Safari on iPhone',
    device_type: 'mobile',
    place: null,
    ip: null,
    created_at: '2026-10-25T08:00:00Z',
    last_seen_at: '2026-10-26T10:00:00Z',
  },
];
const ENROLL = {
  id: 't2',
  secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  uri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP',
};

const PASSKEYS = [
  {
    id: 'k1',
    name: 'Pixel 10 Pro',
    provider: 'Google Password Manager',
    synced: true,
    created_at: '2026-10-20T09:00:00Z',
    last_used_at: '2026-10-25T09:00:00Z',
  },
];
const TOKENS = [
  {
    id: 'a0',
    name: 'Backup script',
    created_at: '2026-07-20T09:00:00Z',
    expires_at: '2026-10-18T09:00:00Z',
    last_used_at: '2026-10-14T09:00:00Z',
    expired: true,
  },
  {
    id: 'a1',
    name: 'Home Assistant',
    created_at: '2026-10-01T09:00:00Z',
    expires_at: '2026-12-30T09:00:00Z',
    last_used_at: '2026-10-26T10:00:00Z',
    expired: false,
  },
];
const CREATION = {
  rp: { id: 'hub.example.com', name: 'Roedy' },
  user: { id: 'dTE', name: 'ada@example.com', displayName: 'Ada' },
  challenge: 'AAEC',
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
};

type View = ReturnType<typeof renderSignedIn>;

interface State {
  name: string;
  mfa?: MfaOverview;
  api?: ApiRoutes;
  /** Before the page renders: a browser with passkeys. */
  webauthn?: boolean;
  prepare?: (view: View) => Promise<unknown>;
}

const input = (view: View, label: string, value: string) =>
  fireEvent.input(view.getByLabelText(label), { target: { value } });
const click = (view: View, name: string) => fireEvent.click(view.getByRole('button', { name }));
const loaded = (view: View) => view.findByText('Safari on iPhone');

async function addApp(view: View) {
  await loaded(view);
  await fireEvent.click(view.getByRole('link', { name: 'Add authenticator app' }));
  await view.findByRole('img', { name: 'QR code for the authenticator app' });
  await input(view, 'Name', 'Phone');
  await input(view, 'Current password', 'Secret-123');
  await input(view, 'Code from the new app', '123456');
  await click(view, 'Add');
}

async function createToken(view: View, name = 'Home Assistant') {
  await loaded(view);
  await fireEvent.click(view.getByRole('link', { name: 'Create token' }));
  await input(view, 'Name', name);
  await input(view, 'Current password', 'Secret-123');
  await input(view, 'One-time code', '123456');
  await click(view, 'Create token');
}

async function newCodes(view: View) {
  await loaded(view);
  await click(view, 'Generate new codes');
  await input(view, 'Current password', 'Secret-123');
  await input(view, 'One-time code', '123456');
  await click(view, 'Generate new codes');
}

const STATES: State[] = [
  { name: 'with an app', prepare: loaded },
  { name: 'without an app', mfa: NO_MFA, prepare: loaded },
  {
    name: 'loading failed',
    api: { 'GET auth/totp/devices': [{ status: 500, body: {} }] },
    prepare: (view) => view.findByRole('button', { name: 'Try again' }),
  },
  {
    name: 'adding an app with an error',
    mfa: NO_MFA,
    api: {
      'POST auth/totp/devices/enroll': [{ body: ENROLL }],
      'POST auth/totp/devices/confirm': [{ status: 422, body: { error: 'invalid_code' } }],
    },
    prepare: async (view) => {
      await addApp(view);
      await view.findByText('That code isn’t right. Enter the current code from the new app.');
    },
  },
  {
    name: 'setup replaced in another window',
    mfa: NO_MFA,
    api: {
      'POST auth/totp/devices/enroll': [{ body: ENROLL }],
      'POST auth/totp/devices/confirm': [{ status: 404, body: { error: 'not_found' } }],
    },
    prepare: async (view) => {
      await addApp(view);
      await view.findByRole('button', { name: 'Start over' });
    },
  },
  {
    name: 'multi-factor required by the organization',
    api: { 'GET auth/me': [{ body: { password_changed_at: '2026-10-20T12:00:00Z', mfa_required: true } }] },
    prepare: async (view) => {
      await loaded(view);
      await view.findByText('Required by your administrator');
    },
  },
  {
    name: 'removing the last app',
    prepare: async (view) => {
      await loaded(view);
      await click(view, 'Remove “iPhone”');
    },
  },
  {
    name: 'new recovery codes shown',
    api: { 'POST auth/recovery-codes': [{ body: { ...MFA, recovery_codes: CODES } }] },
    prepare: async (view) => {
      await newCodes(view);
      await view.findByRole('list', { name: 'Recovery codes' });
    },
  },
  {
    name: 'new codes with a lockout',
    api: { 'POST auth/recovery-codes': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }] },
    prepare: async (view) => {
      await newCodes(view);
      await view.findByText('Too many failed attempts. Try again in 15 minutes.');
    },
  },
  {
    name: 'adding a passkey with an error',
    webauthn: true,
    api: { 'POST auth/passkeys/options': [{ body: { publicKey: CREATION } }] },
    prepare: async (view) => {
      await loaded(view);
      await fireEvent.click(view.getByRole('link', { name: 'Add passkey' }));
      await input(view, 'Name', 'Laptop');
      await input(view, 'Current password', 'Secret-123');
      await input(view, 'One-time code', '123456');
      await click(view, 'Create passkey');
      await view.findByText('This passkey has already been added.');
    },
  },
  {
    name: 'removing a passkey',
    webauthn: true,
    api: { 'DELETE auth/passkeys/k1': [{ status: 422, body: { error: 'invalid_password' } }] },
    prepare: async (view) => {
      await loaded(view);
      await click(view, 'Remove passkey “Pixel 10 Pro”');
      await input(view, 'Current password', 'Wrong-123');
      await input(view, 'One-time code', '123456');
      await click(view, 'Remove');
      await view.findByText('The password is incorrect.');
    },
  },
  {
    name: 'a browser without passkeys',
    mfa: NO_MFA,
    prepare: (view) => view.findByText('This browser can’t create passkeys.'),
  },
  {
    name: 'creating an access token with an error',
    api: { 'POST auth/tokens': [{ status: 422, body: { error: 'invalid', fields: { name: { code: 'taken' } } } }] },
    prepare: async (view) => {
      await createToken(view);
      await view.findByText('You already have a token with this name.');
    },
  },
  {
    name: 'a new access token shown',
    api: {
      'POST auth/tokens': [
        {
          status: 201,
          body: {
            tokens: [...TOKENS, { ...TOKENS[1], id: 'a2', name: 'Node-RED', last_used_at: null }],
            id: 'a2',
            token: `rh_pat_${'x'.repeat(43)}`,
          },
        },
      ],
    },
    prepare: async (view) => {
      await createToken(view, 'Node-RED');
      await view.findByRole('button', { name: 'Copy token' });
    },
  },
  {
    name: 'revoking an access token',
    prepare: async (view) => {
      await loaded(view);
      await click(view, 'Revoke token “Home Assistant”');
    },
  },
  {
    name: 'removing an expired access token',
    prepare: async (view) => {
      await loaded(view);
      await click(view, 'Remove token “Backup script”');
    },
  },
  {
    name: 'password form with errors',
    prepare: async (view) => {
      await loaded(view);
      await click(view, 'Change password');
      await input(view, 'New password', 'short');
      await click(view, 'Change password');
      await view.findByText('The new password doesn’t meet every rule yet.');
    },
  },
];

describe('Security page accessibility', () => {
  for (const mobile of [false, true]) {
    for (const mode of ['light', 'dark'] as const) {
      for (const state of STATES) {
        it(`${state.name} (${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
          setPhone(mobile);
          document.documentElement.dataset.mode = mode;
          prefs.set({ mode });
          if (state.webauthn) stubWebAuthn({ error: 'InvalidStateError' });
          const mfa = state.mfa ?? MFA;
          const view = renderSignedIn(Page, {
            role: 'user',
            path: '/hub/account/security',
            api: {
              'GET auth/totp/devices': [{ body: mfa }],
              'GET auth/sessions': [
                { body: { sessions: SESSIONS, place_sources: [{ name: 'DB-IP', url: 'https://db-ip.com' }] } },
              ],
              'GET auth/me': [{ body: { password_changed_at: '2026-10-20T12:00:00Z' } }],
              'GET auth/log': [{ body: { days: 90, more: false, entries: [] } }],
              'GET auth/passkeys': [{ body: { passkeys: PASSKEYS } }],
              'GET auth/tokens': [{ body: { tokens: TOKENS } }],
              // A copy: `mockApi` uses the answers up.
              ...structuredClone(state.api),
            },
          });
          await state.prepare?.(view);
          expect(await violations(view)).toEqual([]);
        });
      }
    }
  }
});
