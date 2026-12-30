// Page tests of Administration › Email; the rules (requests, errors, races) are in `#lib/system-mail.test.ts`.
import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import { NO_MAIL, type SystemMail } from '#lib/system-mail.svelte.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const NOW = Date.parse('2026-12-01T12:00:00Z');
const IDS = [{ id: 'i1', name: 'Example Org', email: 'noreply@example.com' }];
const STORED: SystemMail = {
  server_url: 'https://mail.example.com',
  user: 'noreply@example.com',
  has_secret: true,
  identity_id: 'i1',
  sender_name: null,
  reply_to: null,
  keep_sent: true,
  status: 'ok',
  reason: null,
  checked_at: '2026-12-01T11:48:00Z',
  identities: IDS,
};

/** jsdom has no `scrollIntoView`: the titles the page jumped to. */
const jumps: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  jumps.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    jumps.push(this.textContent.trim());
  };
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  resetSignedIn();
});

function renderPage(mail: SystemMail | null = STORED, routes: ApiRoutes = {}) {
  return renderSignedIn(Page, {
    path: '/hub/admin/email',
    api: { 'GET admin/system-mail': mail ? [{ body: mail }] : [() => new Promise(() => {})], ...routes },
  });
}

/** An answer given later. */
function later() {
  let answer: (reply: { status?: number; body?: unknown }) => void = () => {};
  const reply = () => new Promise<{ status?: number; body?: unknown }>((resolve) => (answer = resolve));
  return { reply, answer: (r: { status?: number; body?: unknown }) => answer(r) };
}

const card = (name: string) => screen.findByRole('region', { name });
const field = (label: string) => screen.getByLabelText(label, { selector: 'input' });
const type = (label: string, value: string) => fireEvent.input(field(label), { target: { value } });
const bar = () => screen.queryByRole('region', { name: 'Unsaved changes' });
const press = (name: string) => fireEvent.click(within(bar() as HTMLElement).getByRole('button', { name }));
const testButton = () => screen.getByRole('button', { name: 'Test connection' });
const send = () => screen.getByRole('button', { name: 'Send' });
/** The facts of the status: label and value of each row. */
const facts = (status: HTMLElement) =>
  [...status.querySelectorAll('.row')]
    .filter((row) => row.querySelector('.val, .val2'))
    .map((row) => [row.querySelector('.lbl')?.textContent.trim(), row.querySelector('.val, .val2')?.textContent]);

describe('Administration › Email', () => {
  it('shows the heading and its lead, without cards until the first response, and says that it loads', async () => {
    const view = renderPage(null);
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Email');
    expect(view.getByText('Sending system emails via JMAP.')).toBeInTheDocument();
    expect(view.queryByRole('heading', { level: 2 })).toBeNull();
    expect(testButton()).toHaveAttribute('aria-disabled', 'true');
    expect(await view.findByText('Loading data …')).toHaveAttribute('aria-live', 'polite');
    expect(view.queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('state "Connected": five cards, the stored account under the status, everything open', async () => {
    const view = renderPage();
    const status = await card('Status');
    expect(view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent.trim())).toEqual([
      'Status',
      'Connection',
      'Sender',
      'Delivery',
      'Test email',
    ]);
    expect(within(status).getByText('How the hub reaches its sending account.')).toBeInTheDocument();
    expect(within(status).getByText('Connected')).toBeInTheDocument();
    expect(within(status).getByText('JMAP session with mail.example.com is active.')).toBeInTheDocument();
    expect(facts(status)).toEqual([
      ['Server', 'mail.example.com'],
      ['Account', 'noreply@example.com'],
      ['Last checked', '12 min ago'],
    ]);
    expect(testButton()).not.toHaveAttribute('aria-disabled', 'true');

    const url = field('Server address');
    expect(url).toHaveValue('https://mail.example.com');
    expect(url).toHaveAttribute('type', 'url');
    expect(url).toHaveAccessibleDescription('Address of the Stalwart server');
    expect(field('Email address')).toHaveValue('noreply@example.com');
    expect(field('Email address')).toHaveAttribute('type', 'email');
    const pass = field('App password');
    expect(pass).toHaveValue('');
    expect(pass).toHaveAttribute('placeholder', '••••••••');
    expect(pass).toHaveAttribute('autocomplete', 'new-password');
    expect(pass).toHaveAccessibleDescription('Leave empty to keep the saved one');

    expect(field('Sender name')).toHaveAttribute('placeholder', 'Example Org');
    expect(within(await card('Sender')).getByText('Example Org <noreply@example.com>')).toBeInTheDocument();
    expect(view.queryByText(/^Replies go to/)).toBeNull();
    const keep = view.getByRole('switch', { name: 'Save a copy to Sent' });
    expect(keep).toBeChecked();
    expect(keep).toHaveAccessibleDescription('Otherwise the message is removed after sending');

    expect(field('Recipient')).toHaveValue('alex@example.com');
    expect(send()).not.toHaveAttribute('aria-disabled', 'true');
    expect(view.queryByText('Available after a successful connection test.')).toBeNull();
    expect(bar()).toBeNull();
  });

  it('state "Not set up": nothing to test or to send with, the fields empty with their examples', async () => {
    const view = renderPage(NO_MAIL);
    const status = await card('Status');
    expect(within(status).getByText('Not set up')).toBeInTheDocument();
    expect(within(status).getByText(/^Invitations, confirmation links, and security notices won’t be sent\./)).toBe(
      status.querySelector('.desc'),
    );
    expect(facts(status)).toEqual([]);
    expect(testButton()).toHaveAttribute('aria-disabled', 'true');
    expect(field('Server address')).toHaveValue('');
    expect(field('Server address')).toHaveAttribute('placeholder', 'https://mail.example.com');
    expect(field('App password')).toHaveAttribute('placeholder', '');
    expect(field('App password')).toHaveAccessibleDescription('An app password of this account from Stalwart');
    expect(within(await card('Sender')).getByText('Roedy Hub')).toBeInTheDocument();
    expect(send()).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByText('Available after a successful connection test.')).toBeInTheDocument();
  });

  it('state "No connection": the reason, the stored account, "Send" closed', async () => {
    const view = renderPage({ ...STORED, status: 'err', reason: 'auth_failed', checked_at: '2026-12-01T11:55:00Z' });
    const status = await card('Status');
    expect(within(status).getByText('No connection')).toBeInTheDocument();
    expect(
      within(status).getByText('Sign-in failed. The email address or app password is incorrect.'),
    ).toBeInTheDocument();
    expect(facts(status)).toEqual([
      ['Server', 'mail.example.com'],
      ['Account', 'noreply@example.com'],
      ['Last checked', '5 min ago'],
    ]);
    expect(testButton()).not.toHaveAttribute('aria-disabled', 'true');
    expect(send()).toHaveAttribute('aria-disabled', 'true');
    expect(view.getByText('Available after a successful connection test.')).toBeInTheDocument();
  });

  it('state "Password unsaved": the bar, the status of the stored account stays; "Discard" empties the field', async () => {
    const view = renderPage();
    const status = await card('Status');
    await type('App password', 'new-pw');
    expect(bar()).not.toBeNull();
    expect(within(status).getByText('Connected')).toBeInTheDocument();
    expect(send()).not.toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(view.getByRole('button', { name: 'Show password' }));
    expect(field('App password')).toHaveAttribute('type', 'text');
    await press('Discard');
    expect(bar()).toBeNull();
    expect(field('App password')).toHaveValue('');
    expect(field('App password')).toHaveAttribute('type', 'password');
  });

  it('state "Field error": marked while typing; saving reports it, jumps to the card and sends nothing', async () => {
    const view = renderPage();
    const status = await card('Status');
    await type('Server address', 'mail.example.com');
    await type('Reply-to address', 'support@');
    expect(within(status).getByText('Connected')).toBeInTheDocument();
    expect(view.getAllByRole('alert').map((a) => a.textContent.trim())).toEqual([
      'Enter the address with https://, for example https://mail.example.com.',
      'Please enter a valid email address.',
    ]);
    const url = field('Server address');
    expect(url).toBeInvalid();
    expect(url).toHaveAccessibleDescription('Enter the address with https://, for example https://mail.example.com.');
    expect(field('Reply-to address')).toBeInvalid();
    // The stored app password belongs to the stored server.
    expect(field('App password')).toHaveAttribute('placeholder', '');

    await press('Save');
    expect(ui.toast).toMatchObject({ text: 'Please check the highlighted fields', error: true });
    await vi.waitFor(() => expect(jumps).toEqual(['Connection']));
    expect(field('App password')).toHaveAccessibleDescription('Enter the app password.');
    expect(view.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);

    // The stored address typed again brings the stored app password back; the sender's card is next.
    await type('Server address', 'https://mail.example.com');
    expect(field('App password')).toBeValid();
    await press('Save');
    await vi.waitFor(() => expect(jumps).toEqual(['Connection', 'Sender']));
    await type('Reply-to address', 'support@example.com');
    expect(view.queryByRole('alert')).toBeNull();
    expect(within(await card('Sender')).getByText('Replies go to support@example.com')).toBeInTheDocument();
  });

  it('state "Saving": the bar and the status say so, then the result', async () => {
    const put = later();
    const view = renderPage(STORED, { 'PUT admin/system-mail': [put.reply] });
    const status = await card('Status');
    await type('App password', 'new-pw');
    await type('Sender name', 'Example Support');
    await press('Save');
    await vi.waitFor(() => expect(within(status).getByText('Checking …')).toBeInTheDocument());
    expect(within(status).getByText('Connecting to mail.example.com.')).toBeInTheDocument();
    expect(facts(status)).toEqual([]);
    expect(within(bar() as HTMLElement).getByRole('button', { name: 'Saving …' })).toHaveAttribute('aria-busy', 'true');
    expect(view.getByRole('button', { name: 'Checking' })).toHaveAttribute('aria-busy', 'true');
    expect(send()).toHaveAttribute('aria-disabled', 'true');
    expect(view.calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      { server_url: 'https://mail.example.com', app_password: 'new-pw', sender_name: 'Example Support' },
    ]);
    put.answer({ body: { ...STORED, sender_name: 'Example Support' } });
    await vi.waitFor(() => expect(bar()).toBeNull());
    expect(within(status).getByText('Connected')).toBeInTheDocument();
    expect(field('App password')).toHaveValue('');
    expect(ui.toast).toMatchObject({ text: 'Changes saved', error: false });
  });

  it('state "Load error": one card without the main action; "Try again" is busy, then shows the page', async () => {
    const again = later();
    const view = renderPage(null, {
      'GET admin/system-mail': [{ status: 500, body: { error: 'internal' } }, again.reply],
    });
    const alert = await view.findByRole('alert');
    expect(view.getByRole('region', { name: 'Couldn’t load the email settings' })).toContainElement(alert);
    expect(view.queryByRole('button', { name: 'Test connection' })).toBeNull();
    expect(view.queryByRole('region', { name: 'Status' })).toBeNull();
    await fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-busy', 'true');
    again.answer({ body: STORED });
    expect(within(await card('Status')).getByText('Connected')).toBeInTheDocument();
    expect(view.queryByRole('alert')).toBeNull();
    expect(testButton()).toBeInTheDocument();
  });

  it('"Test connection" checks the stored account, busy meanwhile, and shows the reason', async () => {
    const post = later();
    const view = renderPage(STORED, { 'POST admin/system-mail/test': [post.reply] });
    const status = await card('Status');
    await type('App password', 'new-pw');
    await fireEvent.click(testButton());
    await vi.waitFor(() => expect(view.calls.at(-1)).toMatchObject({ method: 'POST', body: {} }));
    expect(view.getByRole('button', { name: 'Checking' })).toHaveAttribute('aria-busy', 'true');
    expect(within(status).getByText('Checking …')).toBeInTheDocument();
    post.answer({ status: 422, body: { error: 'mail_failed', reason: 'auth_failed' } });
    expect(await within(status).findByText('No connection')).toBeInTheDocument();
    expect(facts(status).at(-1)).toEqual(['Last checked', 'just now']);
    expect(ui.toast).toMatchObject({ text: 'Connection failed', error: true });
    expect(field('App password')).toHaveValue('new-pw');
  });

  it('sends a test email with Enter; an address that isn’t one is marked at the field', async () => {
    const view = renderPage(STORED, {
      'POST admin/system-mail/test': [{ body: { identities: IDS, sent: true } }],
    });
    await card('Test email');
    await type('Recipient', 'help');
    await fireEvent.click(send());
    expect(field('Recipient')).toHaveAccessibleDescription('Please enter a valid email address.');
    await type('Recipient', 'help@example.com');
    expect(field('Recipient')).toHaveAccessibleDescription('Address for the test message');
    await fireEvent.keyDown(field('Recipient'), { key: 'Enter' });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Test email sent to help@example.com'));
    expect(view.calls.at(-1)?.body).toEqual({ to: 'help@example.com' });
  });

  it('saves with Enter in a field', async () => {
    const view = renderPage(STORED, { 'PUT admin/system-mail': [{ body: { ...STORED, sender_name: 'Example' } }] });
    await card('Sender');
    await type('Sender name', 'Example');
    await fireEvent.keyDown(field('Sender name'), { key: 'Enter' });
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Changes saved'));
    expect(view.calls.at(-1)).toMatchObject({ method: 'PUT', body: { sender_name: 'Example' } });
  });

  it('a save answered with another server drops a password typed meanwhile', async () => {
    const put = later();
    renderPage(STORED, { 'PUT admin/system-mail': [put.reply] });
    await card('Sender');
    await type('Sender name', 'Example');
    await press('Save');
    // Typed for the first server while the save runs; another administrator chose the other one meanwhile.
    await type('App password', 'for-the-first');
    put.answer({
      body: {
        ...STORED,
        server_url: 'https://other.example.com',
        sender_name: 'Example',
        has_secret: false,
        status: 'unchecked',
      },
    });
    await vi.waitFor(() => expect(field('Server address')).toHaveValue('https://other.example.com'));
    expect(field('App password')).toHaveValue('');
  });

  it('hands the main action to the phone’s bar and takes it back on leaving', async () => {
    setPhone(true);
    const view = renderPage();
    const status = await card('Status');
    expect(view.queryByRole('button', { name: 'Test connection' })).toBeNull();
    expect(ui.pageAction?.()).toMatchObject({ label: 'Test connection', tone: 'quiet', disabled: false, busy: false });
    expect(facts(status)).toHaveLength(3);
    await type('Sender name', 'Example');
    expect(within(bar() as HTMLElement).queryByText('Unsaved changes')).toBeNull();
    view.unmount();
    expect(ui.pageAction).toBeNull();
  });

  it('the phone’s bar has no action without an account', async () => {
    setPhone(true);
    renderPage(NO_MAIL);
    await card('Status');
    expect(ui.pageAction?.()).toMatchObject({ disabled: true });
  });

  it('speaks German', async () => {
    prefs.set({ lang: 'de' });
    const view = renderPage(NO_MAIL);
    const status = await card('Status');
    expect(within(status).getByText('Wie der Hub sein Versandkonto erreicht.')).toBeInTheDocument();
    expect(within(status).getByText('Nicht eingerichtet')).toBeInTheDocument();
    expect(field('Serveradresse')).toHaveAttribute('placeholder', 'https://mail.beispiel.example');
    expect(field('E-Mail-Adresse')).toHaveAttribute('placeholder', 'noreply@beispiel.example');
    expect(field('Antwortadresse')).toHaveAttribute('placeholder', 'support@beispiel.example');
    expect(view.getByRole('button', { name: 'Verbindung testen' })).toHaveAttribute('aria-disabled', 'true');
  });
});
