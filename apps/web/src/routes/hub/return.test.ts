// The pages of the settings that load nothing again after an outage but what failed during it: each opens without a
// connection and is there by itself once the hub has answered anything, as with "Try again" on its card. So is one that
// was still loading then and fails only afterwards. One that had loaded is left alone. What the other pages do then is
// in their own tests.
import { cleanup, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { network } from '@roedy/ui';
import { BANNER0 } from '#lib/admin-banner.svelte.ts';
import { NO_MAIL } from '#lib/system-mail.svelte.ts';
import { ACCOUNTS } from '#lib/test/admin-security.ts';
import { sourcesOf } from '#lib/test/notifications.ts';
import { page } from '#lib/test/page.svelte.ts';
import { ASKED } from '#lib/state/fetch-mock.ts';
import { renderSignedIn, resetSignedIn, TEST_USER, type ApiRoutes } from '#lib/test/signed-in.ts';
import { subscribe } from '../../frame/live.ts';
import Log from './account/log/+page.svelte';
import Notifications from './account/notifications/+page.svelte';
import Security from './account/security/+page.svelte';
import Banner from './admin/banner/+page.svelte';
import Email from './admin/email/+page.svelte';
import Maintenance from './admin/maintenance/+page.svelte';
import AdminSecurity from './admin/security/+page.svelte';
import Person from './admin/users/[id]/+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

afterEach(() => {
  cleanup();
  resetSignedIn();
});

const AT = '2026-11-28T09:15:00Z';
const PERSON = {
  id: 'u1',
  status: 'active',
  name: 'Alice Brown',
  email: 'alice@example.com',
  role: 'user',
  mfa: false,
  apps: {},
  created_at: AT,
  last_seen_at: AT,
};
const LOG = { days: 90, more: false, entries: [] };
const SESSION = {
  id: 's0',
  current: true,
  device: 'Firefox on Linux',
  device_type: 'desktop',
  place: null,
  ip: null,
  created_at: AT,
  last_seen_at: AT,
};

type Component = Parameters<typeof renderSignedIn>[0];

/** A page: what it asks for when it opens (path and answer), and what it says once that has failed. */
const PAGES: [name: string, component: Component, failed: string, answers: object][] = [
  ['Account › Log', Log, 'Couldn’t load your log', { 'auth/log': LOG, 'auth/sessions': { sessions: [SESSION] } }],
  [
    'Account › Security',
    Security,
    'Couldn’t load the security settings',
    {
      'auth/totp/devices': { devices: [], recovery: null },
      'auth/sessions': { sessions: [SESSION] },
      'auth/me': { password_changed_at: AT },
      'auth/passkeys': { passkeys: [] },
      'auth/tokens': { tokens: [] },
    },
  ],
  ['Administration › Banner', Banner, 'Couldn’t load the banner', { 'admin/banner': BANNER0 }],
  ['Administration › Email', Email, 'Couldn’t load the email settings', { 'admin/system-mail': NO_MAIL }],
  [
    'Administration › Maintenance',
    Maintenance,
    'Couldn’t load maintenance settings',
    {
      'admin/maintenance': { on: false, message: { en: '', de: '' }, until: null, since: null },
      'admin/backups': { backups: [], auto: false, every: 'daily', keep: 30, next_at: null },
      'admin/storage': { database: 1, free: 0, compacted_at: null, backups: { size: 0, count: 0 } },
    },
  ],
  [
    'Administration › Security',
    AdminSecurity,
    'Couldn’t load the security settings',
    { 'admin/security': { mfa_required: 'none' }, users: { users: ACCOUNTS } },
  ],
  [
    'Administration › Users › a person',
    Person,
    'Couldn’t load users',
    {
      users: { users: [{ ...PERSON, id: TEST_USER.id, role: 'admin' }, PERSON] },
      'admin/system-mail': { status: 'none' },
      'admin/apps': { apps: [] },
    },
  ],
];
/** What a page asks for once that is there. */
const THEN = new Map<Component, [path: string, answer: object]>([
  [Security, ['auth/log', LOG]],
  [Person, ['users/u1', { user: { ...PERSON, sessions: [], recovery_codes: null } }]],
]);

const lost = () => Promise.reject(new TypeError('offline'));

/** Opens a page whose requests get these answers, or none, at `first`, and everything after that. */
function open(component: Component, answers: object, ...first: ApiRoutes[string]) {
  const api: ApiRoutes = {};
  for (const [path, body] of Object.entries(answers)) api[`GET ${path}`] = [...first, { body }, { body }];
  const then = THEN.get(component);
  if (then) api[`GET ${then[0]}`] = [{ body: then[1] }, { body: then[1] }];
  page.params = { id: 'u1' };
  const { calls } = renderSignedIn(component, { api });
  const paths = (from: number) => {
    const list = calls.slice(from).map((call) => call.path);
    return list.sort();
  };
  /**
   * Waits until everything the page shows has been asked for and answered, each once from request `from` on, or what
   * it opens with as often as `tries`.
   */
  const asked = async (from = 0, tries = 1) => {
    const first = Object.keys(answers).flatMap((path) => Array.from({ length: tries }, () => path));
    const all = [...first, ...(then ? [then[0]] : [])].sort();
    await vi.waitFor(() => expect(paths(from)).toHaveLength(all.length));
    await settle();
    expect(paths(from)).toEqual(all);
  };
  return { api, calls, asked, paths };
}

/** Lets the pending requests and what follows from them finish. */
async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('Once the connection is back', () => {
  it.each(PAGES)('loads what failed, once: %s', async (_, component, failed, answers) => {
    const { calls, asked } = open(component, answers, lost);
    await screen.findAllByText(failed);
    await vi.waitFor(() => expect(network.offline).toBe(true));
    await settle();
    const before = calls.length;
    network.record(location.origin, true);
    await asked(before);
    expect(screen.queryAllByText(failed)).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  type Fail = (error: Error) => void;
  /** How a request on its way ends; `fails` gets what makes it. */
  const ENDS: [how: string, reply: (fails: Fail[]) => ApiRoutes[string][number]][] = [
    ['without an answer', (fails) => () => new Promise<never>((_, reject) => fails.push(reject))],
    [
      'with one that breaks off',
      (fails) => () => ({
        raw: new ReadableStream({ start: (body) => void fails.push((error) => body.error(error)) }),
      }),
    ],
  ];
  describe.each(ENDS)('loads what was on its way then and ends only now, %s', (_, reply) => {
    it.each(PAGES)('%s', async (__, component, failed, answers) => {
      const fails: Fail[] = [];
      // Then once more without an answer, though the hub is there.
      const { api, asked, paths } = open(component, answers, reply(fails), lost);
      api[ASKED] = Array.from({ length: 20 }, () => ({ body: {} }));
      await vi.waitFor(() => expect(fails).toHaveLength(Object.keys(answers).length));
      network.record(location.origin, false);
      network.record(location.origin, true);
      await settle();
      expect(paths(0)).toHaveLength(fails.length);
      for (const fail of fails) fail(new TypeError('offline'));
      await asked(0, 3);
      expect(screen.queryAllByText(failed)).toEqual([]);
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    });
  });

  it.each(PAGES)('leaves alone what is there: %s', async (_, component, failed, answers) => {
    const { calls, asked, paths } = open(component, answers);
    await asked();
    expect(screen.queryAllByText(failed)).toEqual([]);
    const before = calls.length;
    network.record(location.origin, false);
    network.record(location.origin, true);
    await settle();
    // A person's page shows the account from the list of all, which others change as well: it loads again as there.
    expect(paths(before)).toEqual(component === Person ? Object.keys(answers).sort() : []);
  });

  describe('with the bell’s stream', () => {
    const LIST = { body: { notifications: [], unread: 0 } };

    /** The account's page Notifications in the frame, whose bell opens the stream; `list`: the answers to the newest ones. */
    function openNotifications(...list: ApiRoutes[string]) {
      const streams: EventTarget[] = [];
      vi.stubGlobal(
        'EventSource',
        class extends EventTarget {
          constructor() {
            super();
            streams.push(this);
          }
          close() {}
        },
      );
      // As the layout does, which may have come before the page.
      onTestFinished(subscribe(() => queueMicrotask(() => network.record(location.origin, true))));
      const { calls } = renderSignedIn(Notifications, {
        api: {
          'GET notifications': list,
          'GET notifications/settings': [{ body: { sources: sourcesOf() } }],
          'GET push/subscriptions': [{ body: { subscriptions: [] } }],
        },
      });
      const count = () => streams[0]!.dispatchEvent(new MessageEvent('unread', { data: '{"unread":0}' }));
      return { count, asked: () => calls.filter(({ path }) => path === 'notifications').length };
    }

    it.each([
      ['is there', LIST],
      ['had failed', lost],
    ])('loads the newest notices once with the count, the first answer, if the list %s', async (_, first) => {
      const { count, asked } = openNotifications(first, LIST, LIST);
      await settle();
      network.record(location.origin, false);
      count();
      await settle();
      expect(network.offline).toBe(false);
      expect(asked()).toBe(2);
    });

    it('loads them once more if the count has just asked for them and the hub answers with an error', async () => {
      const { count, asked } = openNotifications(LIST, { status: 500, body: { error: 'internal' } }, LIST, LIST);
      await settle();
      network.record(location.origin, false);
      count();
      await settle();
      expect(asked()).toBe(3);
    });
  });
});
