/**
 * axe-core over Settings › Notifications in every state – an administrator's
 * and a user's page, paused and choosing for how long, quiet hours, the bell
 * off, push on and blocked, only security left or nothing else there, no
 * system mail, notices there and not loaded, loading failed –, on the desktop
 * and the phone, in the light and the dark theme; and the contrast of its pale
 * text. All other colour contrast and the toasts (the layout's) are left to
 * the browser audit (`scripts/a11y/scenarios/notifications.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODES } from '@roedy/tokens';
import { applyAccent } from '@roedy/ui';
import { contrast, hex, violations } from '@roedy/ui/testing';
import { COLORS } from '#lib/brand.ts';
import type { NotificationSource } from '#lib/notification-settings.svelte.ts';
import { push } from '#lib/push.svelte.ts';
import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';
import { sourcesOf } from '#lib/test/notifications.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes, type Role } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  vi.restoreAllMocks();
  delete document.documentElement.dataset.mode;
  applyAccent(document.documentElement, null);
  push.reset();
  push.readEnv();
  resetSignedIn();
});

interface State {
  name: string;
  /** What the page says in this state only. */
  shows: string | RegExp;
  role?: Role;
  settings?: Partial<Settings>;
  sources?: NotificationSource[];
  /** Answers of its own (made anew each time, as every request takes one away). */
  api?: () => ApiRoutes;
  noMail?: boolean;
  /** Push on this device: on, or blocked by the browser. */
  push?: 'on' | 'blocked';
  /** A button to press first. */
  press?: string;
}

const FAILS = { status: 500, body: { error: 'internal' } };
/** The administrator's sources: the hub's topic about updates as well. */
function administrators(): NotificationSource[] {
  const [hub, ...apps] = sourcesOf();
  return [{ ...hub!, topics: [...hub!.topics, { ...apps[0]!.topics[1]!, id: 'updates', name: 'Updates' }] }, ...apps];
}
/** Everything that can be switched off is off. */
const quiet = () =>
  sourcesOf().map((s) => ({ ...s, topics: s.topics.map((t) => (t.locked.length ? t : { ...t, channels: [] })) }));
const NOTICES = {
  notifications: [
    { id: 'n1', title: 'New sign-in', body: 'Chrome', topic: 'security', created_at: '2026-10-26T11:00:00Z' },
    {
      id: 'n2',
      title: 'Design review',
      app: { slug: 'calendar', name: 'Calendar', icon: '/api/v1/apps/calendar/icon.svg?v=1' },
      topic: 'invitations',
      created_at: '2026-10-25T11:00:00Z',
      read: true,
    },
  ],
  unread: 1,
};

const STATES: State[] = [
  { name: 'an administrator’s', shows: 'Administrators', role: 'admin', sources: administrators() },
  { name: 'a user’s', shows: 'All 3 kinds of notice are on' },
  {
    name: 'paused',
    shows: 'No emails or push until then – except about security',
    settings: { pause_until: new Date(Date.now() + 3_600_000).toISOString() },
  },
  { name: 'for how long to pause', shows: 'For how long?', press: 'Pause' },
  { name: 'quiet hours', shows: 'Quiet all day on weekends', settings: { quiet_hours: true, quiet_weekend: 'day' } },
  { name: 'the bell off', shows: 'The bell is off', settings: { bell: false } },
  { name: 'push on', shows: 'On for this browser', push: 'on' },
  { name: 'push blocked', shows: 'Blocked', push: 'blocked' },
  { name: 'only security', shows: 'Only security notices', sources: quiet() },
  { name: 'nothing but security', shows: 'Security notices are on', sources: sourcesOf().slice(0, 1) },
  { name: 'no system mail', shows: /^System email isn’t set up:/, noMail: true },
  {
    name: 'no system mail and the bell off',
    shows: 'System email isn’t set up, so no notices reach you right now',
    noMail: true,
    settings: { bell: false },
  },
  { name: 'notices', shows: '1 unread', api: () => ({ 'GET notifications': [{ body: NOTICES }] }) },
  {
    name: 'no notices loaded',
    shows: 'Couldn’t load the newest notices',
    api: () => ({ 'GET notifications': [FAILS] }),
  },
  {
    name: 'loading failed',
    shows: 'Couldn’t load the notification settings',
    api: () => ({ 'GET notifications/settings': [FAILS] }),
  },
];

describe('Notifications page accessibility', () => {
  for (const mobile of [false, true]) {
    for (const mode of ['light', 'dark'] as const) {
      for (const state of STATES) {
        it(`${state.name} (${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
          setPhone(mobile);
          document.documentElement.dataset.mode = mode;
          // The colour of Account, as the layout sets it.
          applyAccent(document.documentElement, COLORS.account);
          prefs.set({ mode, ...state.settings });
          if (state.push) {
            vi.spyOn(push, 'resume').mockResolvedValue();
            push.support = 'yes';
            push.permission = state.push === 'on' ? 'granted' : 'denied';
            if (state.push === 'on')
              push.current = { id: 'me', endpoint: '', device: '', created_at: '', expires_at: null, current: true };
          }
          const view = renderSignedIn(Page, {
            role: state.role ?? 'user',
            config: { system_mail_configured: !state.noMail },
            api: {
              'GET notifications/settings': [{ body: { sources: state.sources ?? sourcesOf() } }],
              'GET notifications': [{ body: { notifications: [], unread: 0 } }],
              'GET push/subscriptions': [{ body: { subscriptions: [] } }],
              ...state.api?.(),
            },
          });
          if (state.press) await fireEvent.click(await view.findByRole('button', { name: state.press }));
          await view.findByText(state.shows);
          expect(await violations(document.body)).toEqual([]);
        });
      }
    }
  }
});

// The descriptions and the names of the channels over the check boxes (the bell's too while it is off): `--mfg` on the
// card of the desktop, the phone's box and the page itself, "Off" and "Administrators" on a sunken pill. axe leaves the
// rows in the desktop's cards undecided and skips the names, which it is not to read out. "Paused" and "New" stand on
// the accent (`accentPairs` of `@roedy/ui`).
describe('The notifications page’s pale text', () => {
  it.each(['light', 'dark'] as const)('stays legible (%s)', (mode) => {
    const text = hex(MODES[mode]['--mfg']);
    for (const ground of ['--surface2', '--surface', '--cnv', '--sunken'] as const) {
      expect(contrast(text, hex(MODES[mode][ground])), ground).toBeGreaterThanOrEqual(4.5);
    }
  });
});
