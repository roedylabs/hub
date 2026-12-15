/**
 * axe-core over Administration › Security in every state (administrators,
 * everyone, nobody, everyone already set, the question before requiring it of
 * everyone, loading failed), desktop and phone, light and dark, English and
 * German. The colour contrast is left to the browser audit
 * (`scripts/a11y/scenarios/admin-security.mjs`).
 */
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { violations } from '@roedy/ui/testing';
import type { MfaRequired, SecurityAccount } from '#lib/admin-security.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { ACCOUNTS, ALL_SET } from '#lib/test/admin-security.ts';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import ConfirmHost from './ConfirmHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  delete document.documentElement.dataset.mode;
  resetSignedIn();
});

type View = ReturnType<typeof renderSignedIn>;

interface State {
  name: string;
  required?: MfaRequired;
  users?: SecurityAccount[];
  /** The choice cannot be loaded. */
  fails?: boolean;
  ready: (view: View) => Promise<unknown>;
}

const loaded = (view: View) => view.findByRole('radiogroup');

const STATES: State[] = [
  { name: 'administrators', required: 'admins', ready: (view) => view.findByRole('status') },
  { name: 'everyone', required: 'all', ready: (view) => view.findByRole('status') },
  { name: 'nobody', required: 'none', ready: loaded },
  { name: 'everyone’s set', required: 'all', users: ALL_SET, ready: (view) => view.findByRole('note') },
  {
    name: 'confirm everyone',
    required: 'admins',
    ready: async (view) => {
      await loaded(view);
      await fireEvent.click(view.getAllByRole('radio')[2] as HTMLElement);
      await view.findByRole('alertdialog');
    },
  },
  { name: 'loading failed', fails: true, ready: (view) => view.findByRole('alert') },
];

describe('Administration › Security has no axe violations', () => {
  for (const lang of ['en', 'de'] as const) {
    for (const mode of ['light', 'dark'] as const) {
      for (const mobile of [false, true]) {
        for (const state of STATES) {
          it(`${state.name} (${lang}, ${mobile ? 'mobile' : 'desktop'}, ${mode})`, async () => {
            setPhone(mobile);
            document.documentElement.dataset.mode = mode;
            prefs.set({ mode, lang });
            const view = renderSignedIn(ConfirmHost, {
              path: '/hub/admin/security',
              api: {
                'GET admin/security': [
                  state.fails
                    ? { status: 500, body: { error: 'internal' } }
                    : { body: { mfa_required: state.required } },
                ],
                'GET users': [{ body: { users: state.users ?? ACCOUNTS } }],
              },
            });
            await state.ready(view);
            expect(await violations(view)).toEqual([]);
          });
        }
      }
    }
  }
});
