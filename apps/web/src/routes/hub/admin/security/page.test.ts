import { fireEvent, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import type { MfaRequired, SecurityAccount } from '#lib/admin-security.svelte.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { ACCOUNTS, ALL_SET, JORDAN, ME } from '#lib/test/admin-security.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  resetSignedIn();
});

function renderPage(required: MfaRequired, users: SecurityAccount[] = ACCOUNTS, routes: ApiRoutes = {}) {
  return renderSignedIn(Page, {
    path: '/hub/admin/security',
    api: {
      'GET admin/security': [{ body: { mfa_required: required } }],
      'GET users': [{ body: { users } }],
      ...routes,
    },
  });
}

type View = ReturnType<typeof renderPage>;
const group = (view: View) => view.findByRole('radiogroup', { name: 'Security' });
const option = (box: HTMLElement, name: string) => within(box).getByRole('radio', { name });
/** The chosen options, by their IDs. */
const checked = (box: HTMLElement) =>
  within(box)
    .getAllByRole('radio')
    .filter((r) => r.getAttribute('aria-checked') === 'true')
    .map((r) => r.id);

describe('Administration › Security', () => {
  it('shows the heading, the card and its three options', async () => {
    const view = renderPage('admins');
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Security');
    expect(view.getByText('Sign-in rules that apply to every account.')).toBeInTheDocument();
    const box = await group(view);
    expect(view.getByRole('heading', { level: 2, name: 'Security' })).toBeInTheDocument();
    expect(
      view.getByText(
        'Who must use multi-factor authentication. Without an authenticator app, the next sign-in sets one up first.',
      ),
    ).toBeInTheDocument();
    expect(within(box).getAllByRole('radio')).toHaveLength(3);
    expect(option(box, 'Nobody')).toHaveAccessibleDescription('Everyone decides for themselves under Security.');
    expect(option(box, 'Administrators')).toHaveAccessibleDescription('Accounts with the Administrator role.');
    expect(option(box, 'Everyone')).toHaveAccessibleDescription('Every account of the hub.');
    expect(
      view.getByText(
        'Applies at once and signs nobody out. Invitations it covers set up an authenticator app when they’re accepted. A passkey doesn’t replace it here.',
      ),
    ).toBeInTheDocument();
    expect(view.calls.map((c) => `${c.method} ${c.path}`).sort()).toEqual(['GET admin/security', 'GET users']);
  });

  it('state "Administrators": names the administrators without an authenticator app', async () => {
    const view = renderPage('admins');
    const box = await group(view);
    expect(checked(box)).toEqual(['mfa-r-admins']);
    const banner = within(box).getByRole('status');
    expect(banner).toHaveTextContent('At the next sign-in');
    expect(banner).toHaveTextContent('Jordan Hale has no authenticator app yet and sets one up first.');
  });

  it('state "Everyone": names every account without an authenticator app, invitations aside', async () => {
    const view = renderPage('all');
    const box = await group(view);
    expect(checked(box)).toEqual(['mfa-r-all']);
    expect(within(box).getByRole('status')).toHaveTextContent(
      'Jordan Hale, robin@example.com and Sam Rivera have no authenticator app yet and set one up first.',
    );
  });

  it('says "Everyone’s set" once every account the choice covers uses an app', async () => {
    const view = renderPage('admins', [ME, { ...JORDAN, mfa: true }]);
    const box = await group(view);
    const banner = within(box).getByRole('note');
    expect(banner).toHaveTextContent('Everyone’s set');
    expect(banner).toHaveTextContent('Every account it covers already uses an authenticator app.');
    expect(within(box).queryByRole('status')).toBeNull();
  });

  it('state "Nobody": no banner', async () => {
    const view = renderPage('none');
    const box = await group(view);
    expect(checked(box)).toEqual(['mfa-r-none']);
    expect(within(box).queryByRole('status')).toBeNull();
    expect(within(box).queryByRole('note')).toBeNull();
  });

  it('saves a pick at once with "Requirement saved"', async () => {
    const view = renderPage('admins', ACCOUNTS, { 'PUT admin/security': [{ body: { mfa_required: 'none' } }] });
    const box = await group(view);
    await fireEvent.click(option(box, 'Nobody'));
    expect(checked(box)).toEqual(['mfa-r-none']);
    expect(within(box).queryByRole('status')).toBeNull();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Requirement saved'));
    expect(view.calls.at(-1)).toMatchObject({ method: 'PUT', path: 'admin/security', body: { mfa_required: 'none' } });
    expect(ui.confirm).toBeNull();
  });

  it('state "Confirm everyone": asks first, then saves', async () => {
    const view = renderPage('admins', ACCOUNTS, { 'PUT admin/security': [{ body: { mfa_required: 'all' } }] });
    const box = await group(view);
    expect(option(box, 'Everyone')).toHaveAttribute('data-opens-dialog');
    await fireEvent.click(option(box, 'Everyone'));
    expect(checked(box)).toEqual(['mfa-r-admins']);
    expect(ui.confirm).toMatchObject({
      title: 'Require it for everyone?',
      text: '3 accounts don’t have an authenticator app yet and have to set one up at the next sign-in. Nobody is signed out.',
      ok: 'Require for everyone',
    });
    expect(view.calls.some((c) => c.method === 'PUT')).toBe(false);
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.confirm).toBeNull());
    expect(checked(box)).toEqual(['mfa-r-all']);
    expect(ui.toast?.text).toBe('Requirement saved');
    expect(view.calls.at(-1)).toMatchObject({ method: 'PUT', path: 'admin/security', body: { mfa_required: 'all' } });
  });

  it('counts one account, or none, in the question', async () => {
    const one = renderPage('none', [ME, JORDAN]);
    await fireEvent.click(option(await group(one), 'Everyone'));
    expect(ui.confirm?.text).toBe(
      'One account doesn’t have an authenticator app yet and has to set one up at the next sign-in. Nobody is signed out.',
    );
    ui.confirmCancel();
    one.unmount();
    const none = renderPage('none', ALL_SET);
    await fireEvent.click(option(await group(none), 'Everyone'));
    expect(ui.confirm?.text).toBe('Every account already uses an authenticator app. Nobody is signed out.');
  });

  it('speaks German', async () => {
    prefs.set({ lang: 'de' });
    const view = renderPage('admins');
    const box = await view.findByRole('radiogroup', { name: 'Sicherheit' });
    expect(option(box, 'Niemand')).toHaveAccessibleDescription('Jede Person entscheidet selbst unter Sicherheit.');
    expect(option(box, 'Administratoren')).toHaveAccessibleDescription('Konten mit der Rolle Administrator.');
    expect(option(box, 'Alle')).toHaveAccessibleDescription('Jedes Konto des Hubs.');
    expect(within(box).getByRole('status')).toHaveTextContent(
      'Bei der nächsten Anmeldung Jordan Hale hat noch keine Authenticator-App und richtet zuerst eine ein.',
    );
    await fireEvent.click(option(box, 'Alle'));
    expect(ui.confirm).toMatchObject({ title: 'Für alle verlangen?', ok: 'Für alle verlangen' });
  });

  it('shows the same card on the phone', async () => {
    setPhone(true);
    const view = renderPage('admins');
    const box = await group(view);
    expect(within(box).getAllByRole('radio')).toHaveLength(3);
    expect(within(box).getByRole('status')).toHaveTextContent('At the next sign-in');
  });

  it('says so and why when loading fails, until "Try again" has the page', async () => {
    let answer = () => {};
    const second = () =>
      new Promise<{ body: unknown }>((resolve) => (answer = () => resolve({ body: { mfa_required: 'none' } })));
    const view = renderPage('admins', ACCOUNTS, {
      'GET admin/security': [() => Promise.reject(new TypeError('Failed to fetch')), second],
      'GET users': [{ body: { users: ACCOUNTS } }, { body: { users: ACCOUNTS } }],
    });
    // In a card of its own, named by its title.
    const failed = await view.findByRole('region', { name: 'Couldn’t load the security settings' });
    expect(within(failed).getByRole('alert')).toHaveTextContent('No connection. Please try again.');
    expect(view.queryByRole('radiogroup')).toBeNull();
    await fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(within(failed).getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-busy', 'true');
    answer();
    expect(checked(await group(view))).toEqual(['mfa-r-none']);
    expect(failed).not.toBeInTheDocument();
  });
});
