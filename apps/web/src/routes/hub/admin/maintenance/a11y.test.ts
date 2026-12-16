/**
 * axe-core over Administration › Maintenance in every state (off, on with a
 * notice and end, unsaved changes, field errors, an unknown schedule, failed
 * load), with backups (restore locked while off) and without, desktop and
 * mobile, light and dark. Colour contrast is left to the browser audit
 * (scripts/a11y/audit.mjs).
 */
import { fireEvent, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { violations } from '@roedy/ui/testing';
import type { MaintenanceMode } from '#lib/admin-maintenance.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  resetSignedIn();
  delete document.documentElement.dataset.mode;
});

const OFF: MaintenanceMode = { on: false, message: { en: '', de: '' }, until: null, since: null };
const ON: MaintenanceMode = {
  on: true,
  message: { en: 'Back soon', de: 'Gleich zurück' },
  until: new Date(Date.now() + 3_600_000).toISOString(),
  since: new Date().toISOString(),
};
const STORAGE = {
  database: 5_000_000,
  free: 100_000,
  compacted_at: '2026-11-01T10:00:00Z',
  backups: { size: 2_000_000, count: 2 },
};
const BACKUPS = {
  backups: [
    { id: '01KB0000000000000000000002', at: '2026-11-28T09:15:00Z', size: 1_200_000, auto: false },
    { id: '01KB0000000000000000000001', at: '2026-11-27T03:00:00Z', size: 800_000, auto: true },
  ],
  auto: true,
  every: 'daily',
  keep: 30,
  next_at: '2026-11-29T03:00:00Z',
};

type State = 'off' | 'on' | 'dirty' | 'errors' | 'schedule' | 'failed';

async function show(state: State) {
  const view = renderSignedIn(Page, {
    path: '/hub/admin/maintenance',
    api: {
      'GET admin/maintenance': [
        state === 'failed' ? { status: 500, body: { error: 'internal' } } : { body: state === 'off' ? OFF : ON },
      ],
      // Without backups in the state with errors, so that the empty list is covered too.
      'GET admin/backups': [
        { body: state === 'errors' ? { ...BACKUPS, backups: [], auto: false } : BACKUPS },
        { status: 500, body: { error: 'internal' } },
      ],
      'PUT admin/backups/schedule': [{ status: 500, body: { error: 'internal' } }],
      'GET admin/storage': [{ body: STORAGE }],
    },
  });
  if (state === 'failed') {
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument());
    return view;
  }
  await vi.waitFor(() => expect(screen.getByRole('switch', { name: 'Administrators only' })).toBeInTheDocument());
  if (state === 'dirty')
    await fireEvent.input(screen.getByRole('textbox', { name: 'Notice in English' }), { target: { value: 'Soon' } });
  if (state === 'errors') {
    await fireEvent.input(screen.getByRole('textbox', { name: 'Notice in German' }), { target: { value: 'a\tb' } });
    await fireEvent.input(screen.getByLabelText('Expected end', { selector: 'input' }), {
      target: { value: '2020-01-01T10:00' },
    });
  }
  if (state === 'schedule') {
    await fireEvent.click(screen.getByRole('switch', { name: 'Back up automatically' }));
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument());
  }
  return view;
}

describe('Maintenance page – axe', () => {
  for (const mobile of [false, true])
    for (const mode of ['light', 'dark'] as const)
      for (const state of ['off', 'on', 'dirty', 'errors', 'schedule', 'failed'] as const)
        it(`${state}, ${mobile ? 'mobile' : 'desktop'}, ${mode}`, async () => {
          document.documentElement.dataset.mode = mode;
          prefs.set({ mode });
          setPhone(mobile);
          const view = await show(state);
          expect(await violations(view)).toEqual([]);
        });
});
