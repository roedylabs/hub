/**
 * axe-core over the page Notifications in every state (mixed, only the unread
 * ones, none at all, all read, skeleton, failure card, "Try again" running,
 * "No connection"), desktop and mobile, light and dark. The colour contrast
 * is left to the browser audit (`scripts/a11y/scenarios/inbox.mjs`).
 */
import { fireEvent, type RenderResult } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { violations } from '@roedy/ui/testing';
import { INBOX, inboxBody, mixed } from '#lib/test/inbox.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

type View = RenderResult<never>;

beforeEach(() => {
  // Noon, so that the hours before are today's.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 28, 12) });
});

afterEach(() => {
  resetSignedIn();
  vi.useRealTimers();
  delete document.documentElement.dataset.mode;
});

async function show(phone: boolean, api: ApiRoutes, wait: (v: View) => Promise<unknown>) {
  setPhone(phone);
  const view = renderSignedIn(Page, { api, path: '/hub/start/notifications' }) as unknown as View;
  await wait(view);
  return view;
}

const list = (notifications = mixed()): ApiRoutes => ({ [INBOX]: [{ body: inboxBody(notifications) }] });
const read = () => mixed().map((n) => ({ ...n, read: true }));
const refused = { status: 500, body: { error: 'internal' } };
const listed = (v: View) => v.findByRole('heading', { level: 2, name: 'Today' });
const unread = async (v: View) => fireEvent.click(await v.findByRole('radio', { name: /^Unread/ }));

const CASES: [string, (phone: boolean) => Promise<View>][] = [
  ['mixed', (phone) => show(phone, list(), listed)],
  ['only the unread ones', (phone) => show(phone, list(), unread)],
  ['none', (phone) => show(phone, list([]), (v) => v.findByText('No notifications'))],
  ['all read', (phone) => show(phone, list(read()), unread)],
  ['skeleton', (phone) => show(phone, { [INBOX]: [() => new Promise(() => {})] }, (v) => v.findByRole('status'))],
  ['failure card', (phone) => show(phone, { [INBOX]: [refused] }, (v) => v.findByRole('alert'))],
  [
    'failure card, "Try again" running',
    (phone) =>
      show(phone, { [INBOX]: [refused, () => new Promise(() => {})] }, async (v) => {
        await fireEvent.click(await v.findByRole('button', { name: 'Try again' }));
        return v.findByRole('button', { name: 'Loading …' });
      }),
  ],
  [
    'no connection',
    (phone) =>
      show(phone, { [INBOX]: [() => Promise.reject(new TypeError('offline'))] }, (v) => v.findByRole('alertdialog')),
  ],
];

describe('notifications accessibility (axe)', () => {
  for (const mode of ['light', 'dark'] as const) {
    for (const phone of [false, true]) {
      it.each(CASES)(`has no violations: %s (${phone ? 'mobile' : 'desktop'}, ${mode})`, async (_name, open) => {
        document.documentElement.dataset.mode = mode;
        prefs.set({ mode });
        const view = await open(phone);
        // The whole body: "No connection" stands there, beside the page.
        expect(await violations(view.baseElement)).toEqual([]);
      });
    }
  }
});
