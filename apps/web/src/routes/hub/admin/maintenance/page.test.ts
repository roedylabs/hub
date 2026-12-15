import { fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ui } from '@roedy/ui';
import type { BackupsView, MaintenanceMode, StorageView } from '#lib/admin-maintenance.svelte.ts';
import { toLocalInput } from '#lib/datetime-input.ts';
import { renderSignedIn, resetSignedIn, setPhone, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const OFF: MaintenanceMode = { on: false, message: { en: '', de: '' }, until: null, since: null };
const STORAGE: StorageView = {
  database: 5 * 1024 * 1024,
  free: 1024 * 1024,
  compacted_at: null,
  backups: { size: 3 * 1024 * 1024, count: 2 },
};
const NIGHT = '2026-11-27T03:00:00Z';
const BACKUPS: BackupsView = {
  backups: [
    { id: '01KB0000000000000000000002', at: '2026-11-28T09:15:00Z', size: 2 * 1024 * 1024, auto: false },
    { id: '01KB0000000000000000000001', at: NIGHT, size: 1024 * 1024, auto: true },
  ],
  auto: true,
  every: 'daily',
  keep: 30,
  next_at: '2026-11-29T03:00:00Z',
};
const later = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

afterEach(() => resetSignedIn());

function renderPage(mode: MaintenanceMode = OFF, routes: ApiRoutes = {}) {
  return renderSignedIn(Page, {
    path: '/hub/admin/maintenance',
    api: {
      'GET admin/maintenance': [{ body: mode }],
      'GET admin/backups': [{ body: BACKUPS }],
      'GET admin/storage': [{ body: STORAGE }],
      ...routes,
    },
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
    expect(view.getAllByText('4 MB')).not.toHaveLength(0);
    expect(view.getByText(/Last compacted/)).toBeInTheDocument();
  });

  it('offers "Try again" when loading fails', async () => {
    const view = renderSignedIn(Page, {
      path: '/hub/admin/maintenance',
      api: {
        'GET admin/maintenance': [{ status: 500, body: { error: 'internal' } }, { body: OFF }],
        'GET admin/backups': [{ body: BACKUPS }, { body: BACKUPS }],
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

  it('lists the backups with the schedule and their share of the storage', async () => {
    const view = renderPage();
    await loaded();
    expect(view.getByRole('heading', { level: 2, name: 'Backups' })).toBeInTheDocument();
    expect(view.getByText(/^Backups of the hub’s database.+Last backup/)).toBeInTheDocument();
    const list = view.getByRole('list', { name: 'Backups' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('2 MB · Manual');
    expect(rows[1]).toHaveTextContent('1 MB · Automatic');
    const download = within(rows[1] as HTMLElement).getByRole('link', { name: /^Download the backup of / });
    expect(download).toHaveAttribute('href', '/api/v1/admin/backups/01KB0000000000000000000001/download');
    expect(download).toHaveAttribute('download');
    expect(view.getByRole('switch', { name: 'Back up automatically' })).toHaveAttribute('aria-checked', 'true');
    expect(view.getByRole('switch', { name: 'Back up automatically' })).toHaveAccessibleDescription(/^Next backup /);
    const every = view.getByRole('group', { name: 'Frequency' });
    expect(within(every).getByRole('button', { name: 'Daily' })).toHaveAttribute('aria-pressed', 'true');
    expect(view.getByText('2 backups')).toBeInTheDocument();
    expect(view.getByText('3 MB')).toBeInTheDocument();
    // Off: restoring is locked and the notice offers maintenance mode.
    const restore = within(rows[0] as HTMLElement).getByRole('button', { name: /^Restore the backup of / });
    expect(restore).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(restore);
    expect(ui.confirm).toBeNull();
    expect(view.getByText('Restore only in maintenance mode')).toBeInTheDocument();
    await fireEvent.click(view.getByRole('button', { name: 'Turn on maintenance mode' }));
    expect(ui.confirm?.title).toBe('Turn on maintenance mode?');
  });

  it('backs up now and shows the new backup first', async () => {
    const row = { id: '01KB0000000000000000000003', at: new Date().toISOString(), size: 4096, auto: false };
    const view = renderPage(OFF, {
      'POST admin/backups': [{ status: 201, body: row }],
      'GET admin/storage': [{ body: STORAGE }, { body: { ...STORAGE, backups: { size: 4096, count: 3 } } }],
    });
    await loaded();
    await fireEvent.click(view.getByRole('button', { name: 'Back up now' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Backup created'));
    const rows = within(view.getByRole('list', { name: 'Backups' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('4 KB · Manual');
    await vi.waitFor(() => expect(view.getByText('3 backups')).toBeInTheDocument());
  });

  it('names why a backup did not happen', async () => {
    const view = renderPage(OFF, {
      'POST admin/backups': [
        { status: 409, body: { error: 'backup_running' } },
        { status: 500, body: { error: 'internal' } },
      ],
    });
    await loaded();
    const button = view.getByRole('button', { name: 'Back up now' });
    await fireEvent.click(button);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('A backup is running right now. Try again in a moment.'));
    await fireEvent.click(button);
    await vi.waitFor(() => expect(ui.toast?.text).toBe('The backup failed. Check the server’s storage space and log.'));
  });

  it('restores in maintenance mode after typing the word, then loads everything again', async () => {
    const on = { ...OFF, on: true, since: new Date().toISOString() };
    const view = renderPage(on, {
      'POST admin/backups/01KB0000000000000000000001/restore': [{ body: BACKUPS }],
      'GET public/config': [{ body: { name: 'Roedy', setup_required: false } }],
      'GET session': [{ status: 401, body: { error: 'unauthorized' } }],
    });
    await loaded();
    const rows = within(view.getByRole('list', { name: 'Backups' })).getAllByRole('listitem');
    await fireEvent.click(within(rows[1] as HTMLElement).getByRole('button', { name: /^Restore the backup of / }));
    expect(ui.confirm?.title).toBe('Restore backup?');
    expect(ui.confirm?.danger).toBe(true);
    expect(ui.confirm?.text).toMatch(/Any later changes will be lost.+Everyone will be signed out\./);
    ui.confirmOk();
    expect(ui.confirm).not.toBeNull();
    ui.confirmIn = 'restore';
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Backup restored'));
    const paths = view.calls.map((c) => `${c.method} ${c.path}`);
    expect(paths).toContain('POST admin/backups/01KB0000000000000000000001/restore');
    // Not in the backup: signed out, the page loads nothing more.
    await vi.waitFor(() => expect(paths.concat(view.calls.map((c) => c.path))).toContain('session'));
  });

  it('names why a restore was refused', async () => {
    const on = { ...OFF, on: true, since: new Date().toISOString() };
    const view = renderPage(on, {
      'POST admin/backups/01KB0000000000000000000001/restore': [{ status: 409, body: { error: 'backup_other_key' } }],
    });
    await loaded();
    const rows = within(view.getByRole('list', { name: 'Backups' })).getAllByRole('listitem');
    await fireEvent.click(within(rows[1] as HTMLElement).getByRole('button', { name: /^Restore the backup of / }));
    ui.confirmIn = 'RESTORE';
    ui.confirmOk();
    await vi.waitFor(() => expect(ui.toast?.text).toMatch(/^This backup belongs to an installation with a different/));
  });

  it('deletes a backup once the toast is gone, with "Undo"', async () => {
    const view = renderPage(OFF, {
      'DELETE admin/backups/01KB0000000000000000000002': [{ status: 204 }],
      'GET admin/storage': [{ body: STORAGE }, { body: { ...STORAGE, backups: { size: 1024 * 1024, count: 1 } } }],
    });
    await loaded();
    const list = view.getByRole('list', { name: 'Backups' });
    const [first] = within(list).getAllByRole('listitem');
    await fireEvent.click(within(first as HTMLElement).getByRole('button', { name: /^Delete the backup of / }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(ui.toast?.text).toBe('Backup deleted');
    expect(view.calls.filter((c) => c.method === 'DELETE')).toEqual([]);
    await ui.toasts.flush();
    await vi.waitFor(() =>
      expect(view.calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([
        'admin/backups/01KB0000000000000000000002',
      ]),
    );
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await vi.waitFor(() => expect(view.getByText('1 backup')).toBeInTheDocument());
  });

  it('changes the schedule at once', async () => {
    const view = renderPage(OFF, {
      'PUT admin/backups/schedule': [
        { body: { ...BACKUPS, every: 'weekly' } },
        { body: { ...BACKUPS, every: 'weekly', auto: false, next_at: null } },
      ],
    });
    await loaded();
    await fireEvent.click(view.getByRole('button', { name: 'Weekly' }));
    await vi.waitFor(() =>
      expect(view.getByRole('button', { name: 'Weekly' })).toHaveAttribute('aria-pressed', 'true'),
    );
    const auto = view.getByRole('switch', { name: 'Back up automatically' });
    // One change at a time: a click while the first is under way does nothing.
    await fireEvent.click(auto);
    expect(puts(view.calls)).toHaveLength(1);
    await vi.waitFor(() => expect(auto).toHaveAttribute('aria-busy', 'false'));
    await fireEvent.click(auto);
    await vi.waitFor(() => expect(auto).toHaveAttribute('aria-checked', 'false'));
    expect(auto).toHaveAccessibleDescription('Off. Backups are only made with “Back up now”.');
    expect(view.getByRole('button', { name: '30 days' })).toBeDisabled();
    expect(puts(view.calls)).toEqual([
      ['PUT', 'admin/backups/schedule', { every: 'weekly' }],
      ['PUT', 'admin/backups/schedule', { auto: false }],
    ]);
  });

  it('shows the server’s schedule after a failed change, or that it is unknown', async () => {
    const view = renderPage(OFF, {
      'PUT admin/backups/schedule': [
        { status: 500, body: { error: 'internal' } },
        { status: 500, body: { error: 'internal' } },
      ],
      'GET admin/backups': [
        { body: BACKUPS },
        { body: BACKUPS },
        { status: 500, body: { error: 'internal' } },
        { body: { ...BACKUPS, auto: false, next_at: null } },
      ],
    });
    await loaded();
    const auto = () => view.getByRole('switch', { name: 'Back up automatically' });
    // Failed, the reload shows what the server has.
    await fireEvent.click(auto());
    await vi.waitFor(() => expect(view.calls.filter((c) => c.path === 'admin/backups')).toHaveLength(2));
    await vi.waitFor(() => expect(auto()).toHaveAttribute('aria-busy', 'false'));
    expect(auto()).toHaveAttribute('aria-checked', 'true');
    // Failed and the reload too: unknown, with "Try again".
    await fireEvent.click(auto());
    await vi.waitFor(() =>
      expect(view.getByRole('alert')).toHaveTextContent(
        'Couldn’t load the schedule, so a change may not have been saved.',
      ),
    );
    expect(view.queryByRole('switch', { name: 'Back up automatically' })).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    await vi.waitFor(() => expect(auto()).toHaveAttribute('aria-checked', 'false'));
  });
});
