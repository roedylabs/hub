// Page tests of Account › Security; the flows' rules (requests, errors, races) are in `#lib/security.test.ts`.
import { fireEvent, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { goto } from '$app/navigation';
import { ui } from '@roedy/ui';
import type { ListedSession, MfaOverview } from '#lib/security.svelte.ts';
import { renderSignedIn, resetSignedIn, type ApiRoutes } from '#lib/test/signed-in.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { stubWebAuthn, unstubWebAuthn } from '#lib/test/webauthn.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
// The stand-in is imported lazily: the page loads `$app/state` before it.
vi.mock('$app/state', async () => ({ page: (await import('#lib/test/page.svelte.ts')).page }));

const NOW = Date.parse('2026-10-26T12:00:00Z');
const MFA: MfaOverview = {
  devices: [{ id: 't1', name: 'iPhone', created_at: '2026-10-01T09:00:00Z', last_used_at: '2026-10-24T09:00:00Z' }],
  recovery: { total: 10, unused: 9, created_at: '2026-10-01T09:00:00Z' },
};
const NO_MFA: MfaOverview = { devices: [], recovery: null };
const device = (id: string, extra: Partial<ListedSession>): ListedSession => ({
  id,
  current: false,
  device: 'Firefox on Linux',
  device_type: 'desktop',
  place: null,
  ip: null,
  created_at: '2026-10-20T08:00:00Z',
  last_seen_at: '2026-10-26T10:00:00Z',
  ...extra,
});
const SESSIONS = [
  device('s0', { current: true, place: 'Hamburg, Germany', ip: '203.0.x.x', last_seen_at: '2026-10-26T12:00:00Z' }),
  device('s1', { device: 'Safari on iPhone', device_type: 'mobile', ip: '198.51.x.x' }),
  device('s2', { device: 'Chrome on iPad', device_type: 'tablet', last_seen_at: '2026-10-23T10:00:00Z' }),
];
const ENROLL = {
  id: 't2',
  secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  uri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP',
};
const CODES = Array.from({ length: 10 }, (_, i) => `K7PX-${String(1000 + i)}`);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  unstubWebAuthn();
  vi.mocked(goto).mockClear();
  resetSignedIn();
});

function renderPage(routes: ApiRoutes = {}, mfa = MFA, path = '/hub/account/security') {
  const twice = <T>(body: T) => [{ body }, { body }];
  return renderSignedIn(Page, {
    role: 'user',
    path,
    api: {
      'GET auth/totp/devices': twice(mfa),
      'GET auth/sessions': twice({ sessions: SESSIONS }),
      'GET auth/me': twice({ password_changed_at: '2026-10-20T12:00:00Z' }),
      'GET auth/log': twice({ days: 90, more: false, entries: [] }),
      'GET auth/passkeys': twice({ passkeys: [] }),
      'GET auth/tokens': twice({ tokens: [] }),
      ...routes,
    },
  });
}

type View = ReturnType<typeof renderPage>;
const input = (view: View, label: string, value: string) =>
  fireEvent.input(view.getByLabelText(label), { target: { value } });
const loaded = (view: View) => view.findByText('Safari on iPhone');
/** The user opens another form, as while one waits for its answer. */
async function goOn(view: View) {
  await fireEvent.click(view.getByRole('button', { name: 'Change password' }));
  const field = view.getByLabelText('New password');
  await vi.waitFor(() => expect(field).toHaveFocus());
  return field;
}
type Answer = { status?: number; body?: unknown };
const FAILS: Answer = { status: 500, body: { error: 'internal' } };

describe('Security page', () => {
  it('shows the verdict, the password, the apps, the codes and the devices', async () => {
    const view = renderPage();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Security');
    await loaded(view);
    expect(view.getByRole('status')).toHaveTextContent('Well protected');
    expect(view.getByText('Multi-factor on · 1 app')).toBeInTheDocument();
    expect(view.getByText('Last changed 6 days ago')).toBeInTheDocument();
    expect(view.getByText('Added on Oct 1, 2026 · Last used 2 days ago')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Remove “iPhone”' })).toBeInTheDocument();
    expect(view.getByRole('img', { name: '9 of 10 unused' })).toBeInTheDocument();
    expect(view.getByText('Hamburg, Germany · IP 203.0.x.x')).toBeInTheDocument();
    expect(view.getByText('IP 198.51.x.x')).toBeInTheDocument();
    expect(view.getByText(/^Active 3 days ago · signed in since/)).toBeInTheDocument();
    expect(view.getByText('This device')).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Sign out Firefox on Linux' })).toBeNull();
    // Without a step to take or a button to show, neither the banner nor this device has an empty box for them.
    expect(view.getByRole('status').closest('section')?.querySelector('.acts')).toBeNull();
    expect(view.getByText('This device').closest('.row')?.querySelector('.ctl')).toBeNull();
    expect(view.getByRole('button', { name: 'Sign out Safari on iPhone' })).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Show all' })).toHaveAttribute('href', '/hub/account/log?cat=in,sec');
  });

  it('draws the recovery codes as ten slots, red while they run low, and none without codes', async () => {
    const view = renderPage();
    await loaded(view);
    const slots = view.getByRole('img', { name: '9 of 10 unused' });
    expect(slots.querySelectorAll('.slot')).toHaveLength(10);
    expect(slots.querySelectorAll('.slot.on')).toHaveLength(9);
    expect(slots).toHaveClass('sky');
    expect(slots).not.toHaveClass('low');
    view.unmount();

    const low = renderPage({}, { ...MFA, recovery: { total: 10, unused: 2, created_at: '2026-10-01T09:00:00Z' } });
    await loaded(low);
    const few = low.getByRole('img', { name: '2 of 10 unused' });
    expect(few.querySelectorAll('.slot.on')).toHaveLength(2);
    expect(few).toHaveClass('low');
    expect(low.getByText('Running low')).toBeInTheDocument();
    low.unmount();

    const none = renderPage({}, NO_MFA);
    await loaded(none);
    expect(none.getByText('No codes yet')).toBeInTheDocument();
    expect(none.queryByRole('img', { name: /unused/ })).toBeNull();
  });

  it('shows the failure card, which stays until "Try again" has the page', async () => {
    let answer = () => {};
    const second = () => new Promise<{ body: unknown }>((resolve) => (answer = () => resolve({ body: MFA })));
    const view = renderPage({ 'GET auth/totp/devices': [{ status: 500, body: {} }, second] });
    const card = await view.findByRole('alert');
    expect(card).toHaveTextContent('Couldn’t load the security settings');
    // In a card of its own, named by its title.
    expect(view.getByRole('region', { name: 'Couldn’t load the security settings' })).toContainElement(card);
    await fireEvent.click(within(card).getByRole('button', { name: 'Try again' }));
    expect(within(card).getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-busy', 'true');
    answer();
    await loaded(view);
    expect(view.queryByRole('alert')).toBeNull();
  });

  /** Something in front of the page that takes the focus, as "No connection" does, but does not hold it. */
  function inFront() {
    const box = document.body.appendChild(document.createElement('div'));
    box.setAttribute('aria-modal', 'true');
    const button = box.appendChild(document.createElement('button'));
    button.focus();
    onTestFinished(() => box.remove());
    return { box, button };
  }

  it('puts the focus into a form as it opens', async () => {
    const view = renderPage();
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Change password' }));
    expect(view.getByLabelText('New password')).toHaveFocus();
  });

  it('leaves the focus with what comes in front as a form opens, which has it after that', async () => {
    const view = renderPage();
    await loaded(view);
    // In one go: it is there before the form is.
    void fireEvent.click(view.getByRole('button', { name: 'Change password' }));
    const { box, button } = inFront();
    // The form would have taken it by now.
    await new Promise((resolve) => setTimeout(resolve, 60));
    const field = view.getByLabelText('New password');
    expect(button).toHaveFocus();
    box.remove();
    await vi.waitFor(() => expect(field).toHaveFocus());
  });

  it('no longer waits for that once the page has gone', async () => {
    const view = renderPage();
    await loaded(view);
    void fireEvent.click(view.getByRole('button', { name: 'Change password' }));
    const { box } = inFront();
    const { id } = await view.findByLabelText('New password');
    view.unmount();
    // The page is there again, with the same form.
    const field = document.body.appendChild(Object.assign(document.createElement('input'), { id }));
    onTestFinished(() => field.remove());
    box.remove();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(field).not.toHaveFocus();
  });

  it('changes the password in its tile', async () => {
    const view = renderPage({
      'PUT auth/password': [{ body: { password_changed_at: '2026-10-26T12:00:00Z', sessions_ended: 2 } }],
    });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Change password' }));
    expect(view.getByText(/^Confirm the change with your current password and a code/)).toBeInTheDocument();
    // The open tile has no controls at all.
    expect(view.getByText('Your password').closest('.row')?.querySelector('.ctl')).toBeNull();
    await input(view, 'New password', 'New-Password1');
    await input(view, 'Confirm new password', 'New-Password1');
    await input(view, 'Current password', 'Old-Password1');
    await input(view, 'One-time code', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Change password' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Password changed'));
    expect(view.getByText('Changed just now · all other devices were signed out')).toBeInTheDocument();
    expect(view.queryByText('Safari on iPhone')).toBeNull();
    expect(view.queryByLabelText('New password')).toBeNull();
  });

  it('shows the errors of the password form at the fields', async () => {
    const view = renderPage({}, NO_MFA);
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Change password' }));
    expect(view.queryByLabelText('One-time code')).toBeNull();
    await input(view, 'New password', 'New-Password1');
    await input(view, 'Confirm new password', 'New-Password2');
    await fireEvent.click(view.getByRole('button', { name: 'Change password' }));
    expect(view.getByLabelText('Confirm new password')).toHaveAccessibleDescription('The passwords don’t match.');
    expect(view.getByLabelText('Current password')).toHaveAccessibleDescription('Enter your password.');
    await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(view.queryByLabelText('New password')).toBeNull();
  });

  describe('with `?change=password`', () => {
    const PATH = '/hub/account/security?change=password';
    /** The address without what the page was opened for, in place of the one with it. */
    const TAKEN_OUT = ['/hub/account/security', { replace: true, reset: false }];

    it('opens the password form with the focus in it, and takes that out of the address', async () => {
      const view = renderPage({}, MFA, PATH);
      const field = await view.findByLabelText('New password');
      await vi.waitFor(() => expect(field).toHaveFocus());
      expect(vi.mocked(goto).mock.calls).toEqual([TAKEN_OUT]);
    });

    it('opens it only once the page is there, also after "Try again", and only once', async () => {
      const view = renderPage({ 'GET auth/totp/devices': [{ status: 500, body: {} }, { body: MFA }] }, MFA, PATH);
      const again = await view.findByRole('button', { name: 'Try again' });
      expect(goto).not.toHaveBeenCalled();
      await fireEvent.click(again);
      await vi.waitFor(() => expect(view.getByLabelText('New password')).toHaveFocus());
      expect(vi.mocked(goto).mock.calls).toEqual([TAKEN_OUT]);
      await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
      expect(view.queryByLabelText('New password')).toBeNull();
    });
  });

  it('leads to a fresh sign-in when the server asks for one', async () => {
    const view = renderPage({ 'PUT auth/password': [{ status: 403, body: { error: 'reauth_required' } }] }, NO_MFA);
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Change password' }));
    await input(view, 'New password', 'New-Password1');
    await input(view, 'Confirm new password', 'New-Password1');
    await input(view, 'Current password', 'Old-Password1');
    await fireEvent.click(view.getByRole('button', { name: 'Change password' }));
    await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/login?reauth=1&next=%2Fhub%2Faccount%2Fsecurity'));
  });

  it('adds the first app from the banner: QR code, key and then the codes', async () => {
    const view = renderPage(
      {
        'POST auth/totp/devices/enroll': [{ body: ENROLL }],
        'POST auth/totp/devices/confirm': [
          {
            body: {
              devices: [{ id: 't2', name: 'Phone', created_at: '2026-10-26T12:00:00Z', last_used_at: null }],
              recovery: { total: 10, unused: 10, created_at: '2026-10-26T12:00:00Z' },
              recovery_codes: CODES,
            },
          },
        ],
      },
      NO_MFA,
    );
    await loaded(view);
    expect(view.getByRole('status')).toHaveTextContent('Protect your account with a second step');
    expect(view.getByText('No codes yet')).toBeInTheDocument();
    const banner = view.getByRole('status').closest('section') as HTMLElement;
    await fireEvent.click(within(banner).getByRole('button', { name: 'Add authenticator app' }));
    expect(await view.findByRole('img', { name: 'QR code for the authenticator app' })).toBeInTheDocument();
    expect(view.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    expect(banner.querySelector('.acts')).toBeNull();
    // The new app's code in six boxes, as every code of this page.
    expect(view.getByLabelText('Code from the new app').closest('.boxes-wrap')).not.toBeNull();
    await input(view, 'Name', 'Phone');
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'Code from the new app', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Add' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('“Phone” added'));
    expect(view.getByText('Added just now')).toBeInTheDocument();
    const list = view.getByRole('list', { name: 'Recovery codes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(10);
    await fireEvent.click(view.getByRole('button', { name: 'Done' }));
    expect(view.queryByRole('list', { name: 'Recovery codes' })).toBeNull();
    expect(view.getByRole('status')).toHaveTextContent('Well protected');
  });

  /** The page with one app and the form for another open. */
  async function addingApp(routes: ApiRoutes = {}) {
    const view = renderPage({ 'POST auth/totp/devices/enroll': [{ body: ENROLL }, { body: ENROLL }], ...routes });
    await loaded(view);
    await fireEvent.click(view.getByRole('link', { name: 'Add authenticator app' }));
    await vi.waitFor(() => expect(view.getByLabelText('Name')).toHaveFocus());
    return view;
  }

  it('puts the focus back on "Add authenticator app" when adding one is cancelled', async () => {
    const view = await addingApp();
    const cancel = view.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    await fireEvent.click(cancel);
    await vi.waitFor(() => expect(view.getByRole('link', { name: 'Add authenticator app' })).toHaveFocus());
  });

  it('gives it the focus once another app is added, which comes without codes', async () => {
    const tablet = { id: 't2', name: 'Tablet', created_at: '2026-10-26T12:00:00Z', last_used_at: null };
    const view = await addingApp({
      'POST auth/totp/devices/confirm': [{ body: { ...MFA, devices: [...MFA.devices, tablet] } }],
    });
    await input(view, 'Name', 'Tablet');
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'Code from the new app', '123456');
    const add = view.getByRole('button', { name: 'Add' });
    add.focus();
    await fireEvent.click(add);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('“Tablet” added'));
    await vi.waitFor(() => expect(view.getByRole('link', { name: 'Add authenticator app' })).toHaveFocus());
  });

  it('leaves the focus where the user went while another app was added', async () => {
    const answer = Promise.withResolvers<Answer>();
    const view = await addingApp({ 'POST auth/totp/devices/confirm': [() => answer.promise] });
    await input(view, 'Name', 'Tablet');
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'Code from the new app', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Add' }));
    const field = await goOn(view);
    answer.resolve({ body: MFA });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('“Tablet” added'));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(field).toHaveFocus();
  });

  it('leaves it there as well when the setup could not begin', async () => {
    const answer = Promise.withResolvers<Answer>();
    const view = renderPage({ 'POST auth/totp/devices/enroll': [() => answer.promise] });
    await loaded(view);
    await fireEvent.click(view.getByRole('link', { name: 'Add authenticator app' }));
    const field = await goOn(view);
    answer.resolve(FAILS);
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ error: true }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(field).toHaveFocus();
  });

  it('gives "Add authenticator app" the focus after what came in front as the setup could not begin', async () => {
    const answer = Promise.withResolvers<Answer>();
    const view = renderPage({ 'POST auth/totp/devices/enroll': [() => answer.promise] });
    await loaded(view);
    await fireEvent.click(view.getByRole('link', { name: 'Add authenticator app' }));
    const { box, button } = inFront();
    answer.resolve(FAILS);
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ error: true }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(button).toHaveFocus();
    box.remove();
    // The layout gives it to the heading at once, as nothing has it.
    view.getByRole('heading', { level: 1 }).focus();
    await vi.waitFor(() => expect(view.getByRole('link', { name: 'Add authenticator app' })).toHaveFocus());
  });

  it('offers "Start over" when the setup was replaced in another window', async () => {
    const view = renderPage(
      {
        'POST auth/totp/devices/enroll': [{ body: ENROLL }, { body: { ...ENROLL, id: 't3' } }],
        'POST auth/totp/devices/confirm': [{ status: 404, body: { error: 'not_found' } }],
      },
      NO_MFA,
    );
    await loaded(view);
    await fireEvent.click(view.getByRole('link', { name: 'Add authenticator app' }));
    await view.findByRole('img', { name: 'QR code for the authenticator app' });
    await input(view, 'Name', 'Phone');
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'Code from the new app', '123456');
    const add = view.getByRole('button', { name: 'Add' });
    add.focus();
    await fireEvent.click(add);
    expect(await view.findByRole('alert')).toHaveTextContent(
      'Setup was restarted in another window. Start it again here.',
    );
    // It is the same button, which keeps the focus.
    expect(view.getByRole('button', { name: 'Start over' })).toHaveFocus();
    await fireEvent.click(add);
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Add' })).toHaveFocus());
    expect(view.queryByRole('alert')).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(view.queryByRole('img', { name: 'QR code for the authenticator app' })).toBeNull();
  });

  it('removes an app after password and code in its tile', async () => {
    const view = renderPage({ 'DELETE auth/totp/devices/t1': [{ body: NO_MFA }] });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Remove “iPhone”' }));
    expect(
      view.getByText(/^Confirm with your password and a code from this app\. It’s your only app/),
    ).toBeInTheDocument();
    expect(view.getByText('iPhone', { selector: '.lbl' }).closest('.row')?.querySelector('.ctl')).toBeNull();
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'One-time code', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Remove' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('“iPhone” removed'));
    expect(view.queryByText('iPhone')).toBeNull();
    expect(view.getByRole('status')).toHaveTextContent('Protect your account with a second step');
    // The tile took its focused buttons along: the focus goes to "Add authenticator app".
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(view.getByRole('link', { name: 'Add authenticator app' })),
    );
  });

  it('says when the organization requires multi-factor and keeps the last app', async () => {
    const me = { password_changed_at: '2026-10-20T12:00:00Z', mfa_required: true };
    const view = renderPage({ 'GET auth/me': [{ body: me }, { body: me }] });
    await loaded(view);
    const card = view.getByRole('heading', { name: 'Multi-factor authentication' }).closest('section') ?? document.body;
    const note = within(card).getByRole('note');
    expect(note).toHaveTextContent('Required by your administrator');
    expect(note).toHaveTextContent('You can add and swap apps, but not remove the last one.');
    expect(within(card).getByText('Required')).toBeInTheDocument();
    expect(within(card).queryByText('On')).toBeNull();
    // The only app's Remove is greyed out and says why; a click opens nothing.
    const remove = view.getByRole('button', { name: 'The last app can’t be removed: multi-factor is required' });
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(remove);
    expect(view.queryByLabelText('Current password')).toBeNull();
    expect(view.queryByRole('button', { name: 'Remove “iPhone”' })).toBeNull();
    // Adding an app stays possible.
    expect(within(card).getAllByText('Add authenticator app').length).toBeGreaterThan(0);
  });

  it('a 409 for the last app closes its removal and gives the greyed-out Remove the focus', async () => {
    const me = { password_changed_at: '2026-10-20T12:00:00Z' };
    const view = renderPage({
      'DELETE auth/totp/devices/t1': [{ status: 409, body: { error: 'mfa_required' } }],
      'GET auth/me': [{ body: me }, { body: { ...me, mfa_required: true } }],
    });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Remove “iPhone”' }));
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'One-time code', '123456');
    const confirm = view.getByRole('button', { name: 'Remove' });
    confirm.focus();
    await fireEvent.click(confirm);
    const remove = await view.findByRole('button', { name: 'The last app can’t be removed: multi-factor is required' });
    expect(view.queryByLabelText('Current password')).toBeNull();
    await vi.waitFor(() => expect(remove).toHaveFocus());
  });

  it('the last app’s Remove keeps the focus when a reload finds multi-factor required', async () => {
    const me = { password_changed_at: '2026-10-20T12:00:00Z' };
    const view = renderPage({
      'DELETE auth/sessions/s1': [{ status: 500, body: { error: 'internal' } }],
      'GET auth/me': [{ body: me }, { body: { ...me, mfa_required: true } }],
    });
    await loaded(view);
    const remove = view.getByRole('button', { name: 'Remove “iPhone”' });
    await fireEvent.click(view.getByRole('button', { name: 'Sign out Safari on iPhone' }));
    remove.focus();
    // The failed sign-out loads the page again: the same control, now greyed out, still has the focus.
    await vi.waitFor(() =>
      expect(view.getByRole('button', { name: 'The last app can’t be removed: multi-factor is required' })).toBe(
        remove,
      ),
    );
    expect(remove).toHaveFocus();
    expect(remove).toHaveAttribute('aria-disabled', 'true');
  });

  it('generates new recovery codes in their tile', async () => {
    const view = renderPage({
      'POST auth/recovery-codes': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
    });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Generate new codes' }));
    expect(view.getByText(/^Confirm with your password and a code from your authenticator app\./)).toBeInTheDocument();
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'One-time code', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Generate new codes' }));
    expect(await view.findByRole('alert')).toHaveTextContent('Too many failed attempts. Try again in 15 minutes.');
    expect(view.getByRole('button', { name: 'Generate new codes' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('shows the codes once after generating them', async () => {
    const view = renderPage({
      'POST auth/recovery-codes': [
        {
          body: {
            ...MFA,
            recovery: { total: 10, unused: 10, created_at: '2026-10-26T12:00:00Z' },
            recovery_codes: CODES,
          },
        },
      ],
    });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Generate new codes' }));
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'One-time code', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Generate new codes' }));
    const list = await view.findByRole('list', { name: 'Recovery codes' });
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('1K7PX-1000');
    expect(view.getByText('Generated just now')).toBeInTheDocument();
    expect(view.getByRole('img', { name: '10 of 10 unused' })).toBeInTheDocument();
  });

  it('writes days and times in the time zone that applies, while automatic the device’s', async () => {
    const tz = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      stubWebAuthn();
      // Berlin still stored, as after a save of the device's zone that failed. Now it is 5 AM in Los Angeles.
      prefs.reset();
      prefs.set({ time_zone: 'Europe/Berlin', time_zone_auto: true, time_format: '12h' });
      const before = '2026-10-01T06:59:00Z';
      const passkey = { id: 'k1', name: 'Pixel', provider: null, synced: true, created_at: before };
      const signIn = {
        action: 'auth.login',
        cat: 'in',
        details: {},
        device: null,
        place: null,
        ip: null,
        by_admin: false,
        bad: false,
        unknown: false,
      };
      const entries = [
        { ...signIn, id: 2, at: '2026-10-26T07:00:00Z' },
        { ...signIn, id: 1, at: '2026-10-26T06:59:00Z' },
      ];
      const view = renderPage(
        {
          'GET auth/passkeys': [{ body: { passkeys: [{ ...passkey, last_used_at: '2026-10-26T06:59:00Z' }] } }],
          'GET auth/log': [{ body: { days: 90, more: false, entries } }],
        },
        { ...MFA, devices: [{ ...MFA.devices[0]!, created_at: before }] },
      );
      await loaded(view);
      expect(view.getByText('Added on Sep 30, 2026 · Last used 2 days ago')).toBeInTheDocument();
      expect(view.getByText(/added on Sep 30, 2026$/)).toBeInTheDocument();
      expect(view.getByText('Used yesterday')).toBeInTheDocument();
      expect(await view.findByText('Today, 12:00 AM')).toBeInTheDocument();
      expect(view.getByText('Yesterday, 11:59 PM')).toBeInTheDocument();
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  it('signs out one device, and asks before signing out all others', async () => {
    const view = renderPage({ 'DELETE auth/sessions/s1': [{ status: 204 }] });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Sign out all others' }));
    expect(ui.pageDialog?.()).toMatchObject({ title: 'Sign out all other devices?' });
    ui.pageDialog?.()?.close();
    await vi.waitFor(() => expect(ui.pageDialog).toBeNull());
    await fireEvent.click(view.getByRole('button', { name: 'Sign out Safari on iPhone' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Safari on iPhone signed out'));
    expect(view.queryByText('Safari on iPhone')).toBeNull();
    // A single other device: no "Sign out all others".
    expect(view.queryByRole('button', { name: 'Sign out all others' })).toBeNull();
  });
});

describe('Passkeys', () => {
  const PIXEL = {
    id: 'k1',
    name: 'Pixel 10 Pro',
    provider: 'Google Password Manager',
    synced: true,
    created_at: '2026-10-20T09:00:00Z',
    last_used_at: '2026-10-24T09:00:00Z',
  };
  const LAPTOP = { ...PIXEL, id: 'k2', name: 'Laptop', provider: null, synced: false, last_used_at: null };
  const OPTIONS = {
    publicKey: {
      rp: { id: 'hub.example.com', name: 'Roedy' },
      user: { id: 'dTE', name: 'ada@example.com', displayName: 'Ada' },
      challenge: 'AAEC',
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    },
  };
  const withKeys = (passkeys: unknown[], routes: ApiRoutes = {}, mfa = MFA) =>
    renderPage({ 'GET auth/passkeys': [{ body: { passkeys } }, { body: { passkeys } }], ...routes }, mfa);

  it('shows each passkey with where it lives, when it was added and used', async () => {
    stubWebAuthn();
    const view = withKeys([PIXEL, LAPTOP]);
    await loaded(view);
    expect(view.getByRole('heading', { name: 'Passkeys' })).toBeInTheDocument();
    expect(view.getByText('Google Password Manager · added on Oct 20, 2026')).toBeInTheDocument();
    expect(view.getByText('Used 2 days ago')).toBeInTheDocument();
    expect(view.getByText('Only on one device · added on Oct 20, 2026')).toBeInTheDocument();
    expect(view.getByText('Not used yet')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Remove passkey “Laptop”' })).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Add passkey' })).toBeInTheDocument();
    expect(view.getByText('On this device or in your password manager')).toBeInTheDocument();
  });

  it('counts “Used today” and “yesterday” by the calendar in the chosen time zone', async () => {
    stubWebAuthn();
    prefs.values.time_zone_auto = false;
    prefs.values.time_zone = 'UTC';
    // Twelve and a half hours ago, but yesterday; in Tokyo half past eight this morning.
    const view = withKeys([{ ...PIXEL, last_used_at: '2026-10-25T23:30:00Z' }]);
    await loaded(view);
    expect(view.getByText('Used yesterday')).toBeInTheDocument();
    view.unmount();
    prefs.values.time_zone = 'Asia/Tokyo';
    const tokyo = withKeys([{ ...PIXEL, last_used_at: '2026-10-25T23:30:00Z' }]);
    await loaded(tokyo);
    expect(tokyo.getByText('Used today')).toBeInTheDocument();
  });

  it('invites to the first passkey', async () => {
    stubWebAuthn();
    const view = withKeys([]);
    await loaded(view);
    expect(
      view.getByText('Sign in without a password from now on – faster, and safe from phishing.'),
    ).toBeInTheDocument();
  });

  it('greys out "Add passkey" in a browser without passkeys', async () => {
    const view = withKeys([PIXEL]);
    await loaded(view);
    expect(view.getByText('This browser can’t create passkeys.')).toBeInTheDocument();
    expect(view.queryByRole('link', { name: 'Add passkey' })).toBeNull();
    expect(view.getByRole('button', { name: 'Remove passkey “Pixel 10 Pro”' })).toBeInTheDocument();
  });

  it('adds a passkey after name, password and code, then the browser', async () => {
    const { create } = stubWebAuthn();
    const added = { ...LAPTOP, id: 'k3', name: 'Work laptop' };
    const view = withKeys([PIXEL], {
      'POST auth/passkeys/options': [{ body: OPTIONS }],
      'POST auth/passkeys': [{ body: { passkeys: [PIXEL, added], id: 'k3' } }],
    });
    await loaded(view);
    await fireEvent.click(view.getByRole('link', { name: 'Add passkey' }));
    expect(view.getByText(/^Confirm with your password and a code from your authenticator app\./)).toBeInTheDocument();
    await input(view, 'Name', 'Work laptop');
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'One-time code', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Create passkey' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Passkey “Work laptop” added'));
    expect(create).toHaveBeenCalledOnce();
    expect(view.getByText('Only on one device · Added just now')).toBeInTheDocument();
    expect(view.queryByLabelText('Name')).toBeNull();
    await vi.waitFor(() => expect(view.getByRole('link', { name: 'Add passkey' })).toHaveFocus());
  });

  it('leaves the focus where the user went while a passkey was stored', async () => {
    stubWebAuthn();
    const answer = Promise.withResolvers<Answer>();
    const view = withKeys(
      [PIXEL],
      { 'POST auth/passkeys/options': [{ body: OPTIONS }], 'POST auth/passkeys': [() => answer.promise] },
      NO_MFA,
    );
    await loaded(view);
    await fireEvent.click(view.getByRole('link', { name: 'Add passkey' }));
    await input(view, 'Name', 'Laptop');
    await input(view, 'Current password', 'Secret-123');
    await fireEvent.click(view.getByRole('button', { name: 'Create passkey' }));
    const field = await goOn(view);
    answer.resolve({ body: { passkeys: [PIXEL, LAPTOP], id: LAPTOP.id } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Passkey “Laptop” added'));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(field).toHaveFocus();
  });

  it('puts the focus back on "Add passkey" when the form is cancelled', async () => {
    stubWebAuthn();
    const view = withKeys([PIXEL]);
    await loaded(view);
    await fireEvent.click(view.getByRole('link', { name: 'Add passkey' }));
    await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(view.getByRole('link', { name: 'Add passkey' })).toHaveFocus());
  });

  it('removes a passkey after the password in its tile', async () => {
    stubWebAuthn();
    const view = withKeys([PIXEL], { 'DELETE auth/passkeys/k1': [{ body: { passkeys: [] } }] }, NO_MFA);
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Remove passkey “Pixel 10 Pro”' }));
    expect(
      view.getByText('Confirm with your password. You can no longer sign in with this passkey afterwards.'),
    ).toBeInTheDocument();
    expect(view.getByText('Pixel 10 Pro', { selector: '.lbl' }).closest('.row')?.querySelector('.ctl')).toBeNull();
    await input(view, 'Current password', 'Secret-123');
    const remove = view.getByRole('button', { name: 'Remove' });
    remove.focus();
    await fireEvent.click(remove);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Passkey “Pixel 10 Pro” removed'));
    expect(view.queryByText('Pixel 10 Pro')).toBeNull();
    // The tile took its focused buttons along: the focus goes to "Add passkey".
    await vi.waitFor(() => expect(document.activeElement).toBe(view.getByRole('link', { name: 'Add passkey' })));
  });

  it('gives the focus to the card’s heading after a removal in a browser without passkeys', async () => {
    const view = withKeys([PIXEL], { 'DELETE auth/passkeys/k1': [{ body: { passkeys: [] } }] }, NO_MFA);
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Remove passkey “Pixel 10 Pro”' }));
    await input(view, 'Current password', 'Secret-123');
    const remove = view.getByRole('button', { name: 'Remove' });
    remove.focus();
    await fireEvent.click(remove);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Passkey “Pixel 10 Pro” removed'));
    // No "Add passkey" in this browser: the heading of the card takes the focus.
    expect(view.queryByRole('link', { name: 'Add passkey' })).toBeNull();
    await vi.waitFor(() => expect(view.getByRole('heading', { name: 'Passkeys' })).toHaveFocus());
  });
});

describe('Access tokens', () => {
  const HA = {
    id: 'a1',
    name: 'Home Assistant',
    created_at: '2026-10-03T09:00:00Z',
    expires_at: '2027-01-01T09:00:00Z',
    last_used_at: '2026-10-26T10:00:00Z',
    expired: false,
  };
  const BACKUP = {
    ...HA,
    id: 'a0',
    name: 'Backup script',
    created_at: '2026-07-20T09:00:00Z',
    expires_at: '2026-10-18T09:00:00Z',
    last_used_at: '2026-10-22T09:00:00Z',
    expired: true,
  };
  const SECRET = `rh_pat_${'x'.repeat(43)}`;
  const withTokens = (tokens: unknown[], routes: ApiRoutes = {}, mfa = MFA) =>
    renderPage({ 'GET auth/tokens': [{ body: { tokens } }, { body: { tokens } }], ...routes }, mfa);

  it('shows each token with its dates and use, an expired one with its pill', async () => {
    const view = withTokens([BACKUP, HA, { ...HA, id: 'a2', name: 'Grafana', last_used_at: null }]);
    await loaded(view);
    expect(view.getByRole('heading', { name: 'Access tokens' })).toBeInTheDocument();
    expect(
      view.getByText('Created Oct 3, 2026 · expires Jan 1, 2027', { selector: '#st-d-tk-a1' }),
    ).toBeInTheDocument();
    expect(view.getByText('Used 2 hours ago')).toBeInTheDocument();
    expect(view.getByText('Never used')).toBeInTheDocument();
    expect(view.getByText('Created Jul 20, 2026 · expired Oct 18, 2026')).toBeInTheDocument();
    expect(view.getByText('Used 4 days ago')).toBeInTheDocument();
    expect(view.getByText('Expired')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Revoke token “Home Assistant”' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Remove token “Backup script”' })).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Create token' })).toBeInTheDocument();
    expect(view.getByText('Expires after 90 days')).toBeInTheDocument();
  });

  it('invites to the first token', async () => {
    const view = withTokens([]);
    await loaded(view);
    expect(view.getByText('For automations like Home Assistant or your own scripts')).toBeInTheDocument();
  });

  it('creates a token after name, password and code, then shows it once', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const added = { ...HA, id: 'a2', name: 'Grafana', last_used_at: null };
    const view = withTokens([HA], {
      'POST auth/tokens': [{ status: 201, body: { tokens: [HA, added], id: 'a2', token: SECRET } }],
    });
    await loaded(view);
    await fireEvent.click(view.getByRole('link', { name: 'Create token' }));
    expect(view.getByText(/and a code from your authenticator app\. It expires after 90 days\.$/)).toBeInTheDocument();
    await input(view, 'Name', 'Grafana');
    await input(view, 'Current password', 'Secret-123');
    await input(view, 'One-time code', '123456');
    await fireEvent.click(view.getByRole('button', { name: 'Create token' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Token “Grafana” created'));
    expect(view.getByText(SECRET)).toBeInTheDocument();
    expect(view.getByText('Created just now · expires in 90 days')).toBeInTheDocument();
    expect(view.getByText('New')).toBeInTheDocument();
    // No trash can while the token shows; the focus is on "Copy token".
    expect(view.queryByRole('button', { name: 'Revoke token “Grafana”' })).toBeNull();
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Copy token' })).toHaveFocus());
    await fireEvent.click(view.getByRole('button', { name: 'Copy token' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Token copied'));
    expect(writeText).toHaveBeenCalledWith(SECRET);
    await fireEvent.click(view.getByRole('button', { name: 'Done' }));
    expect(view.queryByText(SECRET)).toBeNull();
    expect(view.getByRole('button', { name: 'Revoke token “Grafana”' })).toBeInTheDocument();
    await vi.waitFor(() => expect(view.getByRole('link', { name: 'Create token' })).toHaveFocus());
  });

  it('says so under the fields with 20 tokens', async () => {
    const view = withTokens(
      [HA],
      { 'POST auth/tokens': [{ status: 409, body: { error: 'too_many_tokens' } }] },
      NO_MFA,
    );
    await loaded(view);
    await fireEvent.click(view.getByRole('link', { name: 'Create token' }));
    expect(
      view.getByText(
        'Give the token a name you’ll recognize later, and confirm with your password. It expires after 90 days.',
      ),
    ).toBeInTheDocument();
    expect(view.queryByLabelText('One-time code')).toBeNull();
    await input(view, 'Name', 'Grafana');
    await input(view, 'Current password', 'Secret-123');
    await fireEvent.click(view.getByRole('button', { name: 'Create token' }));
    expect(await view.findByRole('alert')).toHaveTextContent(
      'You have 20 tokens, the most allowed. Revoke one to create another.',
    );
  });

  it('revokes a token after the confirmation in its tile', async () => {
    const view = withTokens([HA], { 'DELETE auth/tokens/a1': [{ body: { tokens: [] } }] });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Revoke token “Home Assistant”' }));
    expect(view.getByText('Programs using this token lose access right away.')).toBeInTheDocument();
    // "Cancel" takes the focus and gives it back to the trash can.
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Revoke token “Home Assistant”' })).toHaveFocus());
    await fireEvent.click(view.getByRole('button', { name: 'Revoke token “Home Assistant”' }));
    const revoke = view.getByRole('button', { name: 'Revoke' });
    revoke.focus();
    await fireEvent.click(revoke);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Token “Home Assistant” revoked'));
    expect(view.queryByText('Home Assistant')).toBeNull();
    // The focused button went with the token: "Create token" takes the focus.
    await vi.waitFor(() => expect(view.getByRole('link', { name: 'Create token' })).toHaveFocus());
  });

  it('leaves the focus where the user moved it while a token was revoked', async () => {
    let answer: (reply: { body: { tokens: unknown[] } }) => void = () => {};
    const view = withTokens([HA], {
      'DELETE auth/tokens/a1': [() => new Promise((resolve) => (answer = resolve))],
    });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Revoke token “Home Assistant”' }));
    const revoke = view.getByRole('button', { name: 'Revoke' });
    revoke.focus();
    await fireEvent.click(revoke);
    // The user moved on to another control while the request ran.
    const elsewhere = document.createElement('button');
    view.container.append(elsewhere);
    elsewhere.focus();
    answer({ body: { tokens: [] } });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Token “Home Assistant” revoked'));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(elsewhere).toHaveFocus();
  });

  it('keeps every new token until its Done, which gives the focus to the open form', async () => {
    const first = { ...HA, id: 'a2', name: 'Grafana', last_used_at: null };
    const second = { ...HA, id: 'a3', name: 'Node-RED', last_used_at: null };
    const view = withTokens([HA], {
      'POST auth/tokens': [
        { status: 201, body: { tokens: [HA, first], id: 'a2', token: SECRET } },
        { status: 201, body: { tokens: [HA, first, second], id: 'a3', token: `${SECRET}2` } },
      ],
    });
    await loaded(view);
    for (const name of ['Grafana', 'Node-RED']) {
      await fireEvent.click(view.getByRole('link', { name: 'Create token' }));
      await input(view, 'Name', name);
      await input(view, 'Current password', 'Secret-123');
      await input(view, 'One-time code', '123456');
      await fireEvent.click(view.getByRole('button', { name: 'Create token' }));
      await vi.waitFor(() => expect(ui.toast?.text).toBe(`Token “${name}” created`));
    }
    // The first one still shows beside the second.
    expect(view.getByText(SECRET)).toBeInTheDocument();
    expect(view.getByText(`${SECRET}2`)).toBeInTheDocument();
    expect(view.getAllByRole('button', { name: 'Copy token' })).toHaveLength(2);
    // "Done" while the form is open: there is no "Create token" to go back to, the name takes the focus.
    await fireEvent.click(view.getByRole('link', { name: 'Create token' }));
    await vi.waitFor(() => expect(view.getByLabelText('Name')).toHaveFocus());
    const done = within(view.getByRole('group', { name: 'Grafana' })).getByRole('button', { name: 'Done' });
    done.focus();
    await fireEvent.click(done);
    expect(view.queryByText(SECRET)).toBeNull();
    expect(view.getByText(`${SECRET}2`)).toBeInTheDocument();
    await vi.waitFor(() => expect(view.getByLabelText('Name')).toHaveFocus());
  });

  it('removes an expired token', async () => {
    const view = withTokens([BACKUP], { 'DELETE auth/tokens/a0': [{ body: { tokens: [] } }] });
    await loaded(view);
    await fireEvent.click(view.getByRole('button', { name: 'Remove token “Backup script”' }));
    expect(
      view.getByText(
        'This token has expired and no longer works. Expired tokens are removed automatically 30 days after they expire.',
      ),
    ).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Remove' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Token “Backup script” removed'));
  });

  it('speaks German', async () => {
    prefs.set({ lang: 'de' });
    const view = withTokens([BACKUP, HA]);
    await loaded(view);
    expect(view.getByRole('heading', { name: 'Zugangstokens' })).toBeInTheDocument();
    expect(view.getByText('Vor 2 Stunden verwendet')).toBeInTheDocument();
    expect(view.getByText('Vor 4 Tagen verwendet')).toBeInTheDocument();
    expect(view.getByText('Abgelaufen')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Token „Home Assistant“ widerrufen' })).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Token „Backup script“ entfernen' })).toBeInTheDocument();
  });
});
