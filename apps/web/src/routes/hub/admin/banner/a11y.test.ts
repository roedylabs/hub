/**
 * axe-core over Administration › Banner in every state (off, on, with an end,
 * ended, closed in this browser, unsaved changes with a link, field errors,
 * failed load), desktop and mobile, light and dark. Colour contrast is left to
 * the browser audit (scripts/a11y/audit.mjs).
 */
import { fireEvent, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { violations } from '@roedy/ui/testing';
import { BANNER0, CLOSED_KEY, type AdminBanner } from '#lib/admin-banner.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  resetSignedIn();
  localStorage.clear();
  delete document.documentElement.dataset.mode;
});

const ON: AdminBanner = {
  ...BANNER0,
  on: true,
  title: { en: 'Calendar is here', de: 'Der Kalender ist da' },
  text: { en: 'Plan together.', de: 'Gemeinsam planen.' },
  tone: 'warning',
  revision: 2,
};

const STATES = ['off', 'on', 'until', 'ended', 'hidden', 'dirty', 'errors', 'failed'] as const;
type State = (typeof STATES)[number];

/** What the server holds in a state. */
const saved = (state: State): AdminBanner =>
  state === 'off'
    ? BANNER0
    : state === 'until'
      ? { ...ON, ends_at: '2099-01-01T12:00:00Z' }
      : state === 'ended'
        ? { ...ON, ends_at: '2020-01-01T12:00:00Z' }
        : ON;

async function show(state: State) {
  if (state === 'hidden') localStorage.setItem(CLOSED_KEY, '2');
  const view = renderSignedIn(Page, {
    path: '/hub/admin/banner',
    api: {
      'GET admin/banner': [state === 'failed' ? { status: 500, body: { error: 'internal' } } : { body: saved(state) }],
    },
  });
  if (state === 'failed') {
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument());
    return view;
  }
  await vi.waitFor(() => expect(screen.getByRole('switch', { name: 'Show banner' })).toBeInTheDocument());
  if (state === 'dirty')
    await fireEvent.input(screen.getByRole('textbox', { name: 'Link' }), {
      target: { value: 'https://example.com/calendar' },
    });
  if (state === 'errors') {
    await fireEvent.input(screen.getByRole('textbox', { name: 'Link' }), { target: { value: 'http://x' } });
    await fireEvent.input(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'x'.repeat(41) } });
    await fireEvent.click(screen.getByRole('radio', { name: 'German' }));
  }
  return view;
}

describe('Banner page – axe', () => {
  for (const mobile of [false, true])
    for (const mode of ['light', 'dark'] as const)
      for (const state of STATES)
        it(`${state}, ${mobile ? 'mobile' : 'desktop'}, ${mode}`, async () => {
          document.documentElement.dataset.mode = mode;
          prefs.set({ mode });
          setPhone(mobile);
          const view = await show(state);
          expect(await violations(view)).toEqual([]);
        });
});
