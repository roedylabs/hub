import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import { updatesBadge, type UpdatesView } from '#lib/admin-updates.svelte.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import { app, HUB, MAIL_BEHIND, updatesView } from '#lib/test/updates.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  resetSignedIn();
  updatesBadge.count = 0;
});

function renderPage(view: UpdatesView = updatesView(), routes: ApiRoutes = {}) {
  return renderSignedIn(Page, {
    path: '/hub/admin/updates',
    api: { 'GET admin/updates': [{ body: view }], ...routes },
  });
}

const loaded = () =>
  vi.waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Versions' })).toBeInTheDocument());
const rowOf = (name: string) => screen.getByText(name, { selector: '.item-name' }).closest('li') as HTMLElement;

describe('Updates page', () => {
  it('shows the status and the hub and its apps with their versions', async () => {
    const view = renderPage(
      updatesView({ items: [HUB, MAIL_BEHIND, app('notes', { source: null, source_url: null, latest: null })] }),
    );
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Updates');
    await loaded();
    expect(view.getByRole('status')).toHaveTextContent('An update is available');
    expect(view.getByText('Every day')).toBeInTheDocument();
    expect(view.getByRole('button', { name: 'Check now' })).toBeInTheDocument();

    const hub = within(rowOf('Roedy Hub'));
    expect(hub.getByText('Installed: 0.1.0')).toBeInTheDocument();
    expect(hub.getByText('Up to date')).toBeInTheDocument();
    expect(hub.getByRole('link', { name: 'Releases of Roedy Hub' })).toHaveAttribute(
      'href',
      'https://github.com/roedylabs/hub/releases',
    );
    // No release notes link without a newer version.
    expect(hub.queryByRole('link', { name: /Release notes/ })).toBeNull();

    const mail = within(rowOf('Mail'));
    expect(mail.getByText('Update to 1.1.0')).toBeInTheDocument();
    const notes = mail.getByRole('link', { name: 'Release notes of Mail 1.1.0' });
    expect(notes).toHaveAttribute('href', 'https://github.com/roedylabs/mail/releases/tag/v1.1.0');
    expect(notes).toHaveAttribute('target', '_blank');
    expect(notes).toHaveAttribute('rel', 'noopener noreferrer');

    const plain = within(rowOf('Notes'));
    expect(plain.getByText('No source')).toBeInTheDocument();
    expect(plain.getByText('The app’s manifest names no source of releases.')).toBeInTheDocument();
    expect(plain.queryByRole('link')).toBeNull();
    expect(updatesBadge.count).toBe(1);
  });

  it('names why a check failed and links no feed', async () => {
    renderPage(
      updatesView({
        items: [
          HUB,
          app('mail', {
            source: { url: 'https://updates.example.com/mail.json' },
            source_url: 'https://updates.example.com/mail.json',
            reason: 'blocked',
          }),
        ],
      }),
    );
    await loaded();
    expect(screen.getByRole('status')).toHaveTextContent('Last check incomplete');
    const mail = within(rowOf('Mail'));
    expect(mail.getByText('Check failed')).toBeInTheDocument();
    expect(mail.getByText(/only public https addresses/)).toBeInTheDocument();
    expect(mail.queryByRole('link')).toBeNull();
  });

  it('checks now and announces the result', async () => {
    let release: () => void = () => {};
    const view = renderPage(updatesView(), {
      'POST admin/updates/check': [
        () =>
          new Promise((resolve) => {
            release = () => resolve({ body: updatesView({ items: [HUB, MAIL_BEHIND] }) });
          }),
      ],
    });
    await loaded();
    await fireEvent.click(view.getByRole('button', { name: 'Check now' }));
    expect(view.getByRole('button', { name: 'Checking' })).toHaveAttribute('aria-busy', 'true');
    expect(view.getByRole('status')).toHaveTextContent('Checking …');
    release();
    await vi.waitFor(() => expect(view.getByRole('status')).toHaveTextContent('An update is available'));
    expect(ui.toast?.text).toBe('An update is available');
    expect(view.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('moves the focus to the section a tab opens', async () => {
    const view = renderPage();
    await loaded();
    await fireEvent.click(view.getByRole('button', { name: 'Versions' }));
    const heading = view.getByRole('heading', { level: 2, name: 'Versions' });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('tabindex', '-1');
    await fireEvent.click(view.getByRole('button', { name: 'Status' }));
    expect(view.getByRole('heading', { level: 2, name: 'Status' })).toHaveFocus();
  });

  it('says when the check is switched off and offers no button', async () => {
    const view = renderPage(updatesView({ enabled: false, next_at: null, interval_hours: 12 }));
    await loaded();
    expect(view.getByRole('status')).toHaveTextContent('Update check switched off');
    expect(view.getByRole('status')).toHaveTextContent('ROEDY_UPDATE_CHECK=off');
    expect(view.queryByRole('button', { name: 'Check now' })).toBeNull();
    expect(view.getByText('Every 12 hours')).toBeInTheDocument();
    expect(view.getAllByText('Switched off').length).toBeGreaterThan(0);
  });

  it('offers "Try again" after a failed load', async () => {
    const view = renderSignedIn(Page, {
      path: '/hub/admin/updates',
      api: {
        'GET admin/updates': [{ status: 500, body: { error: 'internal' } }, { body: updatesView() }],
      },
    });
    await vi.waitFor(() => expect(view.getByRole('button', { name: 'Try again' })).toBeInTheDocument());
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    await loaded();
  });

  it('fits a phone', async () => {
    setPhone(true);
    const view = renderPage();
    await loaded();
    expect(view.getByRole('heading', { level: 1 })).toHaveClass('m-title');
    setPhone(false);
  });
});
