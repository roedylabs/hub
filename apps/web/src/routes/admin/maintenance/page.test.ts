import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import type { MaintenanceMode, StorageView } from '#lib/admin-maintenance.svelte.ts';
import { toLocalInput } from '#lib/datetime-input.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const OFF: MaintenanceMode = { on: false, message: { en: '', de: '' }, until: null, since: null };
const STORAGE: StorageView = { database: 5 * 1024 * 1024, free: 1024 * 1024, compacted_at: null };
const later = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

afterEach(() => resetSignedIn());

function renderPage(mode: MaintenanceMode = OFF, routes: ApiRoutes = {}) {
  return renderSignedIn(Page, {
    path: '/admin/maintenance',
    api: { 'GET admin/maintenance': [{ body: mode }], 'GET admin/storage': [{ body: STORAGE }], ...routes },
  });
}

const modeSwitch = () => screen.getByRole('switch', { name: 'Maintenance mode' });
const loaded = () => vi.waitFor(() => expect(modeSwitch()).toBeInTheDocument());
const bar = () => screen.queryByRole('region', { name: 'Unsaved changes' });
const notice = (lang: 'English' | 'German') => screen.getByRole('textbox', { name: `Notice in ${lang}` });
const puts = (calls: { method: string; path: string; body?: unknown }[]) =>
  calls.filter((c) => c.method !== 'GET').map((c) => [c.method, c.path, c.body]);

describe('Maintenance page', () => {
  it('shows the mode, the notice per language, the expected end and the storage', async () => {
    const view = renderPage();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Maintenance');
    await loaded();
    expect(modeSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(modeSwitch()).toHaveAccessibleDescription('Off. Everyone can sign in.');
    expect(notice('English')).toHaveValue('');
    // No native limit: it counts UTF-16 units, the server counts characters (the page checks those).
    expect(notice('German')).not.toHaveAttribute('maxlength');
    expect(view.getByLabelText('Expected end')).toHaveAttribute('type', 'datetime-local');
    expect(view.getByRole('heading', { level: 2, name: 'Storage' })).toBeInTheDocument();
    expect(view.getByText('5 MB')).toBeInTheDocument();
    expect(view.getByText('1 MB')).toBeInTheDocument();
    expect(view.getByText(/Not compacted yet\./)).toBeInTheDocument();
    expect(bar()).toBeNull();
  });

  it('turns the mode on after a confirmation, with the unsaved notice and end', async () => {
    const until = later(2);
    const on: MaintenanceMode = {
      on: true,
      message: { en: 'Back soon', de: '' },
      until,
      since: new Date().toISOString(),
    };
    const view = renderPage(OFF, { 'PUT admin/maintenance': [{ body: on }] });
    await loaded();
    await fireEvent.input(notice('English'), { target: { value: ' Back soon ' } });
    await fireEvent.input(view.getByLabelText('Expected end'), { target: { value: toLocalInput(until) } });
    await fireEvent.click(modeSwitch());
    expect(ui.confirm?.title).toBe('Turn on maintenance mode?');
    expect(ui.confirm?.text).toMatch(/Your changes will be saved\.$/);
    expect(puts(view.calls)).toEqual([]);
    ui.confirmOk();
    await vi.waitFor(() => expect(modeSwitch()).toHaveAttribute('aria-checked', 'true'));
    const [[, , body]] = puts(view.calls) as [[string, string, Record<string, unknown>]];
    expect(body).toMatchObject({ on: true, message: { en: 'Back soon', de: '' } });
    expect(Date.parse(body.until as string)).toBe(Math.floor(Date.parse(until) / 60_000) * 60_000);
    expect(ui.toast?.text).toBe('Maintenance mode on');
    expect(modeSwitch()).toHaveAccessibleDescription(/^On since .+ Only administrators/);
    expect(bar()).toBeNull();
  });

  it('turns the mode off at once', async () => {
    const view = renderPage(
      { ...OFF, on: true, since: new Date().toISOString(), until: later(1) },
      { 'PUT admin/maintenance': [{ body: OFF }] },
    );
    await loaded();
    await fireEvent.click(modeSwitch());
    expect(ui.confirm).toBeNull();
    await vi.waitFor(() => expect(modeSwitch()).toHaveAttribute('aria-checked', 'false'));
    expect(puts(view.calls)).toEqual([['PUT', 'admin/maintenance', { on: false }]]);
    expect(ui.toast?.text).toBe('Maintenance mode ended');
  });

  it('saves the notice with the bar and resets it to the default text', async () => {
    const saved: MaintenanceMode = { ...OFF, message: { en: '', de: 'Gleich zurück' } };
    const view = renderPage({ ...OFF, message: { en: 'Old', de: '' } }, { 'PUT admin/maintenance': [{ body: saved }] });
    await loaded();
    expect(notice('English')).toHaveValue('Old');
    await fireEvent.click(view.getByRole('button', { name: 'Default text for “Notice in English”' }));
    expect(notice('English')).toHaveValue('');
    await fireEvent.input(notice('German'), { target: { value: 'Gleich zurück' } });
    // While off the end does not count for the bar.
    await fireEvent.click(within(bar() as HTMLElement).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(bar()).toBeNull());
    expect(puts(view.calls)).toEqual([['PUT', 'admin/maintenance', { message: { en: '', de: 'Gleich zurück' } }]]);
    expect(ui.toast?.text).toBe('Changes saved');
  });

  it('shows field errors live and from the server', async () => {
    const view = renderPage(
      { ...OFF, on: true, since: new Date().toISOString() },
      {
        'PUT admin/maintenance': [
          { status: 422, body: { error: 'invalid', fields: { 'message.de': { code: 'invalid' } } } },
        ],
      },
    );
    await loaded();
    const end = view.getByLabelText('Expected end');
    await fireEvent.input(end, { target: { value: '2020-01-01T10:00' } });
    expect(end).toHaveAttribute('aria-invalid', 'true');
    expect(end).toHaveAccessibleDescription('Choose a time in the future.');
    await fireEvent.click(within(bar() as HTMLElement).getByRole('button', { name: 'Save' }));
    expect(ui.toast?.text).toBe('Please check the highlighted fields');
    expect(puts(view.calls)).toEqual([]);

    await fireEvent.click(view.getByRole('button', { name: 'Remove the expected end' }));
    await fireEvent.input(notice('German'), { target: { value: 'x' } });
    await fireEvent.click(within(bar() as HTMLElement).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(notice('German')).toHaveAccessibleDescription('The notice contains characters that aren’t allowed.'),
    );
    await fireEvent.input(notice('German'), { target: { value: 'y' } });
    expect(notice('German')).toHaveAttribute('aria-invalid', 'false');
  });

  it('compacts after a confirmation and names what was freed', async () => {
    const compacted: StorageView = {
      database: 4 * 1024 * 1024,
      free: 0,
      compacted_at: new Date().toISOString(),
      freed: 1024 * 1024,
    };
    const view = renderPage(OFF, { 'POST admin/storage/compact': [{ body: compacted }] });
    await loaded();
    await fireEvent.click(view.getByRole('button', { name: 'Compact' }));
    expect(ui.confirm?.title).toBe('Compact the database?');
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Database compacted, 1 MB freed'));
    expect(view.getByText('4 MB')).toBeInTheDocument();
    expect(view.getByText(/Last compacted/)).toBeInTheDocument();
  });

  it('offers "Try again" when loading fails', async () => {
    const view = renderSignedIn(Page, {
      path: '/admin/maintenance',
      api: {
        'GET admin/maintenance': [{ status: 500, body: { error: 'internal' } }, { body: OFF }],
        'GET admin/storage': [{ body: STORAGE }, { body: STORAGE }],
      },
    });
    await vi.waitFor(() => expect(view.getByText('Couldn’t load maintenance settings')).toBeInTheDocument());
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    await loaded();
  });

  it('works on a phone', async () => {
    setPhone(true);
    const view = renderPage();
    await loaded();
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Maintenance');
    expect(view.getByRole('button', { name: 'Compact' })).toBeInTheDocument();
  });
});
