/**
 * axe-core over Administration › Audit log in every state (loading, entries
 * with a further page and the credit for the places, several areas, nothing
 * found, loading more, exporting, a search that failed later, the retention
 * loading and failed, the first load failed), desktop and phone, light and
 * dark, English and German; and the contrast of its pale text. All other
 * colour contrast is left to the browser audit
 * (`scripts/a11y/scenarios/audit.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODES } from '@roedy/tokens';
import { ui } from '@roedy/ui';
import { contrast, hex, violations } from '@roedy/ui/testing';
import type { AuditEntry } from '#lib/audit.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  resetSignedIn();
});

const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
const entry = (id: number, hoursAgo: number, patch: Partial<AuditEntry>): AuditEntry => ({
  id,
  at: at(hoursAgo),
  cat: 'login',
  icon: 'ti-login-2',
  who: 'Jordan Hale',
  act: ' signed in',
  meta: '192.0.2.x',
  warn: false,
  ...patch,
});
const ENTRIES = [
  entry(3, 1, {}),
  entry(2, 2, { cat: 'system', icon: 'ti-user-shield', who: 'System', act: ': access reset', meta: '', warn: true }),
  entry(1, 30, { cat: 'apps', icon: 'ti-apps', who: 'Alex Example', act: ' opened an app', meta: '' }),
];
const COUNTS = { all: 3, login: 1, users: 0, apps: 1, settings: 0, system: 1 };
const LIST = {
  body: {
    entries: ENTRIES,
    counts: COUNTS,
    total: 1284,
    next: 1,
    place_sources: [{ name: 'DB-IP', url: 'https://db-ip.com' }],
  },
};
const NONE = {
  body: { entries: [], counts: { all: 0, login: 0, users: 0, apps: 0, settings: 0, system: 0 }, total: 3, next: null },
};
const KEEP = { body: { days: 90 } };
const FAILED = { status: 500, body: { error: 'internal' } };
const never = () => new Promise<never>(() => {});

type View = ReturnType<typeof renderSignedIn>;

interface State {
  name: string;
  /** A function: `mockApi` uses up its queues, every run needs its own. */
  api: () => ApiRoutes;
  ready: (view: View) => Promise<unknown>;
}

const filters = (view: View) => view.findByRole('region', { name: m.audit_filter() });
const area = async (view: View, name: string) => {
  await filters(view);
  await fireEvent.click(view.getByRole('checkbox', { name: new RegExp(`^${name}`) }));
};
const list = (...answers: ApiRoutes[string]): ApiRoutes => ({
  'GET admin/audit': answers,
  'GET admin/audit/retention': [KEEP],
});

const STATES: State[] = [
  { name: 'loading', api: () => list(never), ready: (view) => view.findByRole('status') },
  { name: 'entries', api: () => list(LIST), ready: (view) => view.findByRole('radiogroup') },
  {
    name: 'several areas',
    api: () => ({ ...list(LIST), 'GET admin/audit?cat=login': [LIST], 'GET admin/audit?cat=login,apps': [LIST] }),
    ready: async (view) => {
      await area(view, m.audit_cat_login());
      await area(view, m.audit_cat_apps());
      await view.findByRole('button', { name: m.log_reset() });
    },
  },
  {
    name: 'nothing found',
    api: () => ({ ...list(LIST), 'GET admin/audit?cat=users': [NONE] }),
    ready: async (view) => {
      await area(view, m.audit_cat_users());
      await view.findByRole('region', { name: m.audit_empty() });
    },
  },
  {
    name: 'loading more',
    api: () => ({ ...list(LIST), 'GET admin/audit?before=1': [never] }),
    ready: async (view) => {
      await fireEvent.click(await view.findByRole('button', { name: m.audit_more() }));
      await view.findByRole('button', { name: m.audit_more_busy() });
    },
  },
  {
    name: 'exporting',
    api: () => ({ ...list(LIST), 'POST admin/audit/export': [never] }),
    ready: async (view) => {
      await filters(view);
      ui.pageAction?.()?.onclick(new MouseEvent('click'));
      await vi.waitFor(() => expect(ui.pageAction?.()?.busy).toBe(true));
    },
  },
  {
    name: 'a search failed later',
    api: () => ({ ...list(LIST), 'GET admin/audit?cat=users': [FAILED] }),
    ready: async (view) => {
      await area(view, m.audit_cat_users());
      await view.findByRole('alert');
    },
  },
  {
    name: 'retention loading',
    api: () => ({ ...list(LIST), 'GET admin/audit/retention': [never] }),
    ready: (view) => view.findByText(m.loading_data()),
  },
  {
    name: 'retention failed',
    api: () => ({ ...list(LIST), 'GET admin/audit/retention': [FAILED] }),
    ready: (view) => view.findByRole('alert'),
  },
  { name: 'loading failed', api: () => list(FAILED), ready: (view) => view.findByRole('alert') },
];

describe('Administration › Audit log has no axe violations', () => {
  for (const lang of ['en', 'de'] as const) {
    for (const mode of ['light', 'dark'] as const) {
      for (const mobile of [false, true]) {
        for (const state of STATES) {
          it(`${state.name} (${lang}, ${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
            setPhone(mobile);
            document.documentElement.dataset.mode = mode;
            prefs.set({ mode, lang });
            const view = renderSignedIn(Page, { path: '/hub/admin/audit-log', api: state.api() });
            await state.ready(view);
            expect(await violations(view)).toEqual([]);
          });
        }
      }
    }
  }
});

// Time and place, the area, the count under a day and the credit: `--mfg` on the card of the desktop and on the phone's
// box, the credit there on the page itself. axe leaves the rows in the desktop's cards undecided.
describe('The audit log’s pale text', () => {
  it.each(['light', 'dark'] as const)('stays legible (%s)', (mode) => {
    const text = hex(MODES[mode]['--mfg']);
    for (const ground of ['--surface2', '--surface', '--cnv'] as const) {
      expect(contrast(text, hex(MODES[mode][ground])), ground).toBeGreaterThanOrEqual(4.5);
    }
  });
});
