// Page tests of "Confirm email address"; the flow's rules (phases, lock, races) are in `#lib/email-confirm.test.ts`.
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { page } from '#lib/test/page.svelte.ts';
import { TEST_CONFIG } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const VALID = { state: 'valid', email: 'new@example.com', own_session: true, current_email: 'alex@example.com' };

afterEach(() => {
  vi.unstubAllGlobals();
  nav.goto.mockClear();
  session.config = null;
  page.url = new URL('http://localhost/');
  prefs.reset();
  ui.reset();
});

function show(routes: Parameters<typeof mockApi>[0], token = 'tok') {
  ui.animations = false;
  session.config = TEST_CONFIG;
  page.url = new URL(`http://localhost/confirm-email?token=${token}`);
  const api = mockApi(routes);
  return { view: render(Page), ...api };
}

const heading = () => screen.getByRole('heading', { level: 1 });

describe('Confirm email address page', () => {
  it('shows placeholders with the button greyed out until the check answers', async () => {
    let answer: (a: { body: unknown }) => void = () => {};
    const { view, calls } = show({ 'POST auth/email/check': [() => new Promise((resolve) => (answer = resolve))] });
    expect(heading()).toHaveTextContent('Confirm your new email address');
    expect(view.getByText('Checking …')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Confirm email address' })).toHaveAttribute('aria-disabled', 'true');
    expect(calls.map((c) => [c.path, c.body])).toEqual([['auth/email/check', { token: 'tok' }]]);
    answer({ body: VALID });
    expect(await view.findByText('new@example.com')).toBeInTheDocument();
    expect(view.getByText(/^Your Roedy Hub account then uses this address/)).toBeInTheDocument();
    expect(view.getByText('alex@example.com').tagName).toBe('S');
    expect(view.getByText(/^Didn’t request this change\?/)).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Confirm email address' })).not.toHaveAttribute('aria-disabled');
  });

  it('confirms with the button and continues to the home page', async () => {
    const { view, calls } = show({
      'POST auth/email/check': [{ body: { ...VALID, own_session: false } }],
      'POST auth/email/confirm': [{ body: { ...VALID, state: 'confirmed', own_session: false } }],
    });
    await view.findByText('new@example.com');
    // Without the own session: no current address.
    expect(view.queryByText('alex@example.com')).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Confirm email address' }));
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Email address confirmed'));
    expect(heading()).toHaveFocus();
    expect(view.getByText('Your account now uses new@example.com. Sign in with it from now on.')).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Continue to Roedy Hub' }));
    expect(nav.goto).toHaveBeenCalledWith('/hub/');
    expect(calls.map((c) => c.path)).toEqual(['auth/email/check', 'auth/email/confirm']);
  });

  it('says under the button when confirming failed', async () => {
    const { view } = show({
      'POST auth/email/check': [{ body: VALID }],
      'POST auth/email/confirm': [{ status: 500, body: {} }],
    });
    await view.findByText('new@example.com');
    await fireEvent.click(view.getByRole('button', { name: 'Confirm email address' }));
    expect(await view.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
    expect(heading()).toHaveTextContent('Confirm your new email address');
  });

  it('offers "Try again" when the check failed', async () => {
    const { view } = show({ 'POST auth/email/check': [{ status: 500, body: {} }, { body: VALID }] });
    expect(await view.findByRole('alert')).toHaveTextContent('Couldn’t check the link. Please try again.');
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(await view.findByText('new@example.com')).toBeInTheDocument();
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('names the wait of a lock after too many tried links', async () => {
    const { view } = show({
      'POST auth/email/check': [{ status: 429, body: { error: 'rate_limited', retry_after: 300 } }],
    });
    expect(await view.findByRole('alert')).toHaveTextContent('Too many attempts – try again in 5 minutes.');
    expect(view.getByRole('button', { name: 'Confirm email address' })).toHaveAttribute('aria-disabled', 'true');
    view.unmount();
  });

  it('leads from an invalid link to the profile and back to sign-in', async () => {
    const { view } = show({ 'POST auth/email/check': [{ body: { state: 'invalid', own_session: false } }] });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Link invalid or expired'));
    expect(view.getByText(/^The link is older than 24 hours/)).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Back to sign-in' })).toHaveAttribute('href', '/login');
    await fireEvent.click(view.getByRole('button', { name: 'Open profile' }));
    expect(nav.goto).toHaveBeenCalledWith('/hub/account/profile');
  });

  it('names an address taken by another account, and one already confirmed', async () => {
    const { view } = show({
      'POST auth/email/check': [{ body: { state: 'taken', email: 'new@example.com', own_session: false } }],
    });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Address already in use'));
    expect(view.getByText(/^new@example.com now belongs to another account\./)).toBeInTheDocument();
    view.unmount();
    const again = show({
      'POST auth/email/check': [{ body: { state: 'already_confirmed', email: 'new@example.com', own_session: false } }],
    }).view;
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Already confirmed'));
    expect(again.getByText(/^new@example.com is already your account’s address\./)).toBeInTheDocument();
    expect(again.queryByRole('link', { name: 'Back to sign-in' })).toBeNull();
    expect(again.getByRole('button', { name: 'Continue to Roedy Hub' })).toBeInTheDocument();
  });

  it('checks a new link when the address changes', async () => {
    const { view, calls } = show({
      'POST auth/email/check': [{ body: { state: 'invalid', own_session: false } }, { body: VALID }],
    });
    await vi.waitFor(() => expect(heading()).toHaveTextContent('Link invalid or expired'));
    page.url = new URL('http://localhost/confirm-email?token=next');
    expect(await view.findByText('new@example.com')).toBeInTheDocument();
    expect(calls.map((c) => c.body)).toEqual([{ token: 'tok' }, { token: 'next' }]);
  });
});
