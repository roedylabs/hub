/**
 * axe-core over Account › Log in its states (loading, loaded, filtered to two
 * categories as Security's "Show all" opens it, every filter with the list of
 * devices open, only what looks unusual, nothing found, more than 1000
 * entries, the confirmation of "Sign out other devices", loading failed and
 * trying again), desktop and mobile, in the light and the dark theme. The
 * dialog is rendered through `DialogHost` as in the layout. Colour contrast is
 * left to the browser audit (`scripts/a11y/scenarios/log.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { violations } from '@roedy/ui/testing';
import type { LogDevice, LogEntry } from '#lib/own-log.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import DialogHost from './DialogHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  resetSignedIn();
});

const FIREFOX: LogDevice = { key: 'Firefox|Linux|desktop', label: 'Firefox on Linux', kind: 'desktop' };
const SAFARI: LogDevice = { key: 'Safari|iPhone|mobile', label: 'Safari on iPhone', kind: 'mobile' };
const ago = (days: number) => new Date(Date.now() - days * 86_400_000 - 3_600_000).toISOString();
const entry = (
  id: number,
  days: number,
  action: string,
  cat: LogEntry['cat'],
  device: LogDevice | null,
  extra: Partial<LogEntry> = {},
): LogEntry => ({
  id,
  at: ago(days),
  action,
  cat,
  details: {},
  device,
  place: device ? 'Berlin, Germany' : null,
  ip: device ? '198.51.x.x' : null,
  by_admin: false,
  bad: false,
  unknown: false,
  ...extra,
});
const entries = (): LogEntry[] => [
  entry(6, 0, 'auth.login', 'in', FIREFOX),
  entry(5, 2, 'auth.login_failed', 'in', SAFARI, { details: { reason: 'password' }, bad: true, unknown: true }),
  entry(4, 3, 'auth.password_change', 'sec', FIREFOX),
  entry(3, 20, 'auth.avatar_change', 'prof', FIREFOX),
  entry(2, 45, 'settings.change', 'set', FIREFOX, { details: { keys: ['mode'] } }),
  entry(1, 70, 'users.role', 'sec', null, { details: { role: 'admin' }, by_admin: true }),
];

type View = ReturnType<typeof renderSignedIn>;
interface State {
  name: string;
  path?: string;
  /** The answers of `GET auth/log`; the entries without them. */
  log?: ApiRoutes[string];
  prepare: (view: View, mobile: boolean) => Promise<unknown>;
}

const loaded = (view: View) => view.findByText('Sign-in blocked');
/** The phone keeps period, device and "Only unusual" behind "More filters". */
const everyFilter = async (view: View, mobile: boolean) => {
  await loaded(view);
  if (mobile) await fireEvent.click(view.getByRole('link', { name: 'More filters' }));
};
const FAILED = { status: 500, body: { error: 'internal' } };
const pending = () => new Promise<never>(() => {});

const STATES: State[] = [
  { name: 'loading', log: [pending], prepare: (view) => view.findByRole('heading', { level: 2, name: 'Filters' }) },
  { name: 'loaded', prepare: loaded },
  { name: 'sign-ins and security', path: '/hub/account/log?cat=in,sec', prepare: loaded },
  {
    name: 'every filter, the devices open',
    prepare: async (view, mobile) => {
      await everyFilter(view, mobile);
      await fireEvent.click(view.getByRole('button', { name: /All devices$/ }));
      await view.findByRole('option', { name: 'Safari on iPhone' });
    },
  },
  {
    name: 'only unusual',
    prepare: async (view, mobile) => {
      await everyFilter(view, mobile);
      await fireEvent.click(view.getByRole('switch', { name: 'Only unusual' }));
    },
  },
  {
    name: 'nothing found',
    prepare: async (view) => {
      await loaded(view);
      await fireEvent.input(view.getByRole('searchbox', { name: 'Search' }), { target: { value: 'Tokyo' } });
      await view.findByText('No entries');
    },
  },
  {
    name: 'more than 1000',
    log: [{ body: { days: 90, more: true, entries: entries() } }],
    prepare: async (view) => {
      await loaded(view);
      await view.findByText('Showing the newest 1000 entries of the last 90 days.');
    },
  },
  {
    name: 'confirm signing out the others',
    prepare: async (view) => {
      await loaded(view);
      await fireEvent.click(await view.findByRole('button', { name: 'Sign out all others' }));
      await view.findByRole('alertdialog');
    },
  },
  { name: 'loading failed', log: [FAILED], prepare: (view) => view.findByRole('button', { name: 'Try again' }) },
  {
    name: 'trying again',
    log: [FAILED, pending],
    prepare: async (view) => {
      await fireEvent.click(await view.findByRole('button', { name: 'Try again' }));
      await view.findByRole('button', { name: 'Loading …' });
    },
  },
];

describe('Account › Log has no axe violations', () => {
  for (const mode of ['light', 'dark'] as const) {
    for (const mobile of [false, true]) {
      for (const state of STATES) {
        it(`${state.name} (${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
          setPhone(mobile);
          document.documentElement.dataset.mode = mode;
          prefs.set({ mode });
          const view = renderSignedIn(DialogHost, {
            role: 'user',
            path: state.path ?? '/hub/account/log',
            api: {
              'GET auth/log': state.log ? [...state.log] : [{ body: { days: 90, more: false, entries: entries() } }],
              'GET auth/sessions': [{ body: { sessions: [{ current: true }, { current: false }] } }],
            },
          });
          await state.prepare(view, mobile);
          expect(await violations(view)).toEqual([]);
        });
      }
    }
  }
});
