import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import type { HomeApp } from '#lib/apps.ts';
import { homeApp, homeEntriesApp } from '#lib/test/apps.ts';
import { renderSignedIn, resetSignedIn, setPhone } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ goto: nav.goto }));

const MAIL: HomeApp = homeApp();
const NOTES: HomeApp = homeApp({ slug: 'notes', name: 'Notes', description: 'Shared notes', url: '/notes/' });

afterEach(() => {
  resetSignedIn();
  nav.goto.mockClear();
});

/** The names on the tiles, in their order. */
const names = (view: { getAllByRole: (role: 'listitem') => HTMLElement[] }) =>
  view.getAllByRole('listitem').map((li) => li.querySelector('a')?.textContent);

describe('home page', () => {
  test('greets and shows the apps as links to them, offline ones marked', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [{ body: { apps: [MAIL, { ...NOTES, status: 'offline' }] } }] },
    });
    expect(view.getByRole('heading', { level: 1, name: 'Hello, Alex' })).toBeInTheDocument();
    const mail = await view.findByRole('link', { name: 'Mail' });
    expect(mail).toHaveAttribute('href', '/mail/');
    expect(mail).toHaveAccessibleDescription('Email for the team');
    expect(mail.closest('li')?.querySelector('img')).toHaveAttribute('src', MAIL.icon);
    expect(view.getByRole('link', { name: 'Notes' })).toHaveAccessibleDescription('Shared notes Offline');
    expect(names(view)).toEqual(['Account', 'Mail', 'Notes']);
  });

  test('puts the hub’s own entries first, with its logos: Account, for administrators Admin too', async () => {
    const view = renderSignedIn(Page, {
      api: { 'GET apps': [{ body: { apps: [MAIL] } }], 'GET admin/apps': [{ body: { apps: [] } }] },
    });
    const account = view.getByRole('link', { name: 'Account' });
    expect(account).toHaveAttribute('href', '/hub/account/profile');
    expect(account).toHaveAccessibleDescription('Profile, security, and settings');
    expect(account.closest('li')?.querySelector('.app-icon')).toHaveAttribute('data-app', 'account');
    const admin = view.getByRole('link', { name: 'Admin' });
    expect(admin).toHaveAttribute('href', '/hub/admin/users');
    expect(admin).toHaveAccessibleDescription('Users, apps, and system');
    expect(admin.closest('li')?.querySelector('.app-icon')).toHaveAttribute('data-app', 'admin');
    await view.findByRole('link', { name: 'Mail' });
    expect(names(view)).toEqual(['Account', 'Admin', 'Mail']);
  });

  test('opens the hub’s own entries on the phone with their lists of pages', async () => {
    setPhone(true);
    const view = renderSignedIn(Page, {
      api: { 'GET apps': [{ body: { apps: [MAIL] } }], 'GET admin/apps': [{ body: { apps: [] } }] },
    });
    expect(view.getByRole('link', { name: 'Account' })).toHaveAttribute('href', '/hub/account');
    expect(view.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/hub/admin');
    await view.findByRole('link', { name: 'Mail' });
  });

  test('keeps the places of the apps while they load, once it takes longer', async () => {
    const reply = Promise.withResolvers<{ body: unknown }>();
    const view = renderSignedIn(Page, { role: 'user', api: { 'GET apps': [() => reply.promise] } });
    const list = view.getByRole('list');
    // At once only what is there already: a quick answer does not flicker.
    expect(names(view)).toEqual(['Account']);
    expect(list.children).toHaveLength(1);
    expect(view.queryByRole('status')).toBeNull();
    const status = await view.findByRole('status');
    expect(status).toHaveTextContent('Loading data …');
    // Not in a part marked busy: screen readers may keep back what is said there, and the tiles that are there.
    expect(status.closest('[aria-busy="true"]')).toBeNull();
    expect(list.closest('[aria-busy="true"]')).toBeNull();
    // In the same grid right after the hub's entries, hidden from screen readers.
    expect([...list.children].map((li) => li.getAttribute('aria-hidden'))).toEqual([null, 'true', 'true', 'true']);
    expect(names(view)).toEqual(['Account']);
    reply.resolve({ body: { apps: [MAIL, NOTES] } });
    await view.findByRole('link', { name: 'Mail' });
    expect(names(view)).toEqual(['Account', 'Mail', 'Notes']);
    expect(list.children).toHaveLength(3);
    expect(view.queryByRole('status')).toBeNull();
  });

  test('shows the empty state for a user without apps', async () => {
    const view = renderSignedIn(Page, { role: 'user', api: { 'GET apps': [{ body: { apps: [] } }] } });
    expect(await view.findByText('No apps yet')).toBeInTheDocument();
    expect(view.queryByRole('link', { name: 'Manage apps' })).toBeNull();
    expect(view.getByRole('status')).toHaveTextContent(
      'No apps yet You don’t have access to any app yet. Ask your administrator for access.',
    );
    // The hub's entry stays.
    expect(names(view)).toEqual(['Account']);
  });

  test('shows an administrator without access the way to the administration', async () => {
    const view = renderSignedIn(Page, {
      api: {
        'GET apps': [{ body: { apps: [] } }],
        'GET admin/apps': [{ body: { apps: [{ slug: 'mail', state: 'paired', name: { en: 'Mail', de: 'Mail' } }] } }],
      },
    });
    expect(await view.findByRole('status')).toHaveTextContent(
      'No apps yet You don’t have access to any app yet. Give yourself access in the administration.',
    );
    expect(view.getByRole('link', { name: 'Manage apps' })).toHaveAttribute('href', '/hub/admin/apps');
    expect(view.queryByRole('note')).toBeNull();
  });

  test('shows the entries of an app as tiles of their own', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [{ body: { apps: [MAIL, homeEntriesApp({ status: 'offline' })] } }] },
    });
    const calendar = await view.findByRole('link', { name: 'Calendar' });
    expect(calendar).toHaveAttribute('href', '/webmail/calendar');
    expect(calendar).toHaveAccessibleDescription('Calendar for the team Offline');
    expect(calendar.closest('li')?.querySelector('img')).toHaveAttribute(
      'src',
      '/api/v1/apps/webmail/entries/calendar/icon.svg?v=0123456789abcdef',
    );
    expect(names(view)).toEqual(['Account', 'Mail', 'Mail', 'Calendar', 'Contacts']);
    expect(view.queryByRole('link', { name: 'Webmail' })).toBeNull();
  });

  test('leads an administrator to the administration from the empty state and the pairing hint', async () => {
    const view = renderSignedIn(Page, {
      api: {
        'GET apps': [{ body: { apps: [] } }],
        'GET admin/apps': [{ body: { apps: [{ slug: 'wiki', state: 'pending', name: null }] } }],
      },
    });
    const note = await view.findByRole('note');
    expect(note).toHaveTextContent('wiki is waiting for pairing.');
    // It is no app anyone can open yet.
    expect(view.getByRole('status')).toHaveTextContent(
      'Add your first app No app is connected to the hub yet. Add one in the administration and pair it.',
    );
    const open = view.getByRole('link', { name: 'Open' });
    expect(open).toHaveAttribute('href', '/hub/admin/apps');
    await fireEvent.click(open);
    expect(nav.goto).toHaveBeenCalledWith('/hub/admin/apps');
    const manage = view.getByRole('link', { name: 'Manage apps' });
    expect(manage).toHaveAttribute('href', '/hub/admin/apps');
    await fireEvent.click(manage);
    expect(nav.goto).toHaveBeenCalledTimes(2);
  });

  test('offers "Try again" when the apps cannot be loaded', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [{ status: 500, body: { error: 'internal' } }, { body: { apps: [MAIL] } }] },
    });
    const alert = await view.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load your apps');
    expect(names(view)).toEqual(['Account']);
    view.getByRole('button', { name: 'Try again' }).focus();
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    // The card stays while it runs, its button busy.
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveAttribute('aria-busy', 'true');
    expect(view.getByRole('button', { name: 'Loading …' })).toHaveFocus();
    expect(await view.findByRole('link', { name: 'Mail' })).toBeInTheDocument();
    expect(view.queryByRole('alert')).toBeNull();
    // The focus goes on at the heading, not at nothing.
    await vi.waitFor(() => expect(view.getByRole('heading', { level: 1 })).toHaveFocus());
  });

  test('says when to try again after too many requests', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [{ status: 429, body: { error: 'rate_limited', retry_after: 60 } }] },
    });
    expect(await view.findByRole('alert')).toHaveTextContent(
      'Couldn’t load your apps Too many requests. Try again in 1 minute.',
    );
  });

  test('loads again when the tab becomes visible', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [{ body: { apps: [MAIL] } }, { body: { apps: [MAIL, NOTES] } }] },
    });
    await view.findByRole('link', { name: 'Mail' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await view.findByRole('link', { name: 'Notes' })).toBeInTheDocument();
  });

  test('covers the page with "No connection" without an answer and loads once the hub answers', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET apps': [() => Promise.reject(new TypeError('offline')), { body: { apps: [MAIL] } }],
        'GET public/config': [{ body: { setup_required: false } }],
      },
    });
    const dialog = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(dialog).toHaveTextContent('Your apps show again as soon as you’re back online.');
    expect(dialog).toHaveTextContent('Nothing is lost.');
    expect(dialog.querySelector('.end.here .tabler-icon-device-desktop')).not.toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    expect(await view.findByRole('link', { name: 'Mail' })).toBeInTheDocument();
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    // Once: the attempt asked for something else.
    expect(view.calls.filter((call) => call.path === 'apps')).toHaveLength(2);
  });

  test('tries at once when the browser is back online, also while an attempt still hangs', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET apps': [{ body: { apps: [MAIL] } }, { body: { apps: [MAIL, NOTES] } }],
        // The attempt begun without the connection hangs, the next one is answered.
        'GET public/config': [() => new Promise(() => {}), { body: { setup_required: false } }],
      },
    });
    await view.findByRole('link', { name: 'Mail' });
    window.dispatchEvent(new Event('offline'));
    await view.findByRole('alertdialog', { name: 'No connection' });
    await fireEvent.click(view.getByRole('button', { name: 'Try now' }));
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(view.queryByRole('alertdialog')).toBeNull());
    expect(await view.findByRole('link', { name: 'Notes' })).toBeInTheDocument();
    expect(view.calls.filter((call) => call.path === 'apps')).toHaveLength(2);
  });

  test('covers the header, the tabs and an open sheet on the phone with "No connection"', async () => {
    const shown: HTMLElement[] = [];
    // jsdom knows no popovers.
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      value(this: HTMLElement) {
        shown.push(this);
      },
    });
    onTestFinished(() => void Reflect.deleteProperty(HTMLElement.prototype, 'showPopover'));
    setPhone(true);
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET apps': [() => Promise.reject(new TypeError('offline'))] },
    });
    const dialog = await view.findByRole('alertdialog', { name: 'No connection' });
    expect(dialog.querySelector('.end.here .tabler-icon-device-mobile')).not.toBeNull();
    // Beside the page, which an open sheet makes inert, and in the top layer.
    expect(view.container).not.toContainElement(dialog);
    expect(shown).toEqual([dialog.parentElement]);
    expect(dialog.parentElement?.popover).toBe('manual');
    // An open sheet closes on Escape, which it listens for on the document.
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    onTestFinished(() => document.removeEventListener('keydown', behind));
    await fireEvent.keyDown(view.getByRole('button', { name: 'Try now' }), { key: 'Escape' });
    expect(behind).not.toHaveBeenCalled();
    view.unmount();
    expect(dialog).not.toBeInTheDocument();
  });
});
