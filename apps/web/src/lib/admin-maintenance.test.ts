import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, ui } from '@roedy/ui';
import {
  backupErrorText,
  downloadHref,
  draftOf,
  errorsOf,
  MaintenancePage,
  messageError,
  messageErrorText,
  MODE0,
  sizeText,
} from '#lib/admin-maintenance.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  ui.reset();
});

describe('admin maintenance', () => {
  it('checks a notice like the server', () => {
    expect(messageError('')).toBeNull();
    expect(messageError('Back soon\nPromise')).toBeNull();
    expect(messageError(` ${'x'.repeat(500)} `)).toBeNull();
    expect(messageError('x'.repeat(501))).toBe('too_long');
    expect(messageError('a\tb')).toBe('invalid');
    expect(messageErrorText('too_long')).toBe('The notice can’t be longer than 500 characters.');
  });

  it('takes field errors from a 422', () => {
    const error = new ApiError(422, {
      error: 'invalid',
      fields: { 'message.en': { code: 'too_long' }, until: { code: 'past' }, other: { code: 'x' } },
    });
    expect(errorsOf(error)).toEqual({ en: 'too_long', until: 'past' });
    expect(errorsOf(new ApiError(500, { error: 'internal' }))).toEqual({});
  });

  it('names the server’s reasons for backup actions and links the download', () => {
    expect(backupErrorText(new ApiError(409, { error: 'maintenance_required' }))).toBe(
      'Maintenance mode is no longer on. Turn it back on to restore the backup.',
    );
    expect(backupErrorText(new ApiError(422, { error: 'backup_unverified' }))).toBe(
      'This backup was changed after it was created and can’t be restored.',
    );
    expect(backupErrorText(new ApiError(409, { error: 'backup_newer' }))).toMatch(/newer version/);
    // Same code, other status: not one of the reasons.
    expect(backupErrorText(new ApiError(500, { error: 'backup_invalid' }))).not.toMatch(/damaged/);
    expect(downloadHref('01KB')).toBe('/api/v1/admin/backups/01KB/download');
  });

  it('knows the schedule again after a full load', async () => {
    const view = { backups: [], auto: true, every: 'daily', keep: 30, next_at: null };
    mockApi({
      'GET admin/maintenance': [{ body: MODE0 }],
      'GET admin/backups': [{ body: view }],
      'GET admin/storage': [{ body: { database: 1, free: 0, compacted_at: null } }],
    });
    const page = new MaintenancePage();
    page.scheduleUnknown = true;
    await page.load();
    expect(page.scheduleUnknown).toBe(false);
    expect(page.backupsView?.auto).toBe(true);
  });

  it('has inputs from the stored state and sizes as text', () => {
    expect(draftOf(MODE0)).toEqual({ en: '', de: '', until: '' });
    expect(sizeText(5_000_000)).toBe('5.0 MB');
  });

  it('saves nothing while the switch runs, and switches nothing while a save runs', async () => {
    const ON = { ...MODE0, on: true, since: '2026-11-28T18:00:00Z' };
    const { calls } = mockApi({ 'PUT admin/maintenance': [{ body: MODE0 }] });
    const page = new MaintenancePage();
    page.saved = ON;
    page.set('en', 'Back soon');
    page.toggle();
    // Off goes out at once; a save in the meantime would lose its end on the server.
    await page.save();
    await vi.waitFor(() => expect(page.switching).toBe(false));
    expect(calls.map((c) => c.body)).toEqual([{ on: false }]);

    mockApi({ 'PUT admin/maintenance': [{ body: { ...MODE0, message: { en: 'B', de: '' } } }] });
    page.set('en', 'B');
    const saving = page.save();
    page.toggle();
    expect(ui.confirm).toBeNull();
    await saving;
  });

  it('treats an incomplete date entry as invalid, not as no end', () => {
    const page = new MaintenancePage();
    page.saved = { ...MODE0, on: true, until: '2099-01-01T12:00:00Z' };
    page.set('until', '', true);
    expect(page.errors.until).toBe('invalid');
    page.set('until', '');
    expect(page.errors.until).toBeUndefined();
  });

  it('counts an incomplete end as unsaved while the mode is on, although its value is the saved one', () => {
    const page = new MaintenancePage();
    page.saved = { ...MODE0, on: true };
    page.set('until', '', true);
    expect(page.dirty).toBe(true);
    page.discard();
    expect(page.errors).toEqual({});
    expect(page.dirty).toBe(false);
    // Off, the end goes along only when turning on.
    page.saved = MODE0;
    page.set('until', '', true);
    expect(page.dirty).toBe(false);
  });

  it('says so when the server could not give the space back yet', async () => {
    mockApi({ 'POST admin/storage/compact': [{ body: { database: 6, free: 0, compacted_at: null, freed: null } }] });
    const page = new MaintenancePage();
    page.storage = { database: 8, free: 2, compacted_at: null };
    page.compact();
    ui.confirmOk();
    await vi.waitFor(() => expect(page.compacting).toBe(false));
    expect(ui.toast?.text).toBe('Database compacted. The space is given back once the server is less busy.');
  });

  it('names the bytes the server measured around “Compact”', async () => {
    mockApi({ 'POST admin/storage/compact': [{ body: { database: 6, free: 0, compacted_at: null, freed: 2048 } }] });
    const page = new MaintenancePage();
    page.storage = { database: 8, free: 2, compacted_at: null };
    page.compact();
    ui.confirmOk();
    await vi.waitFor(() => expect(page.compacting).toBe(false));
    expect(ui.toast?.text).toBe(`Database compacted, ${sizeText(2048)} freed`);
  });

  it('asks for “Compact” only while there is free space to give back', () => {
    const page = new MaintenancePage();
    page.compact();
    expect(ui.confirm).toBeNull();
    page.storage = { database: 6, free: 0, compacted_at: null };
    page.compact();
    expect(ui.confirm).toBeNull();
    page.storage = { database: 8, free: 2, compacted_at: null };
    page.compact();
    expect(ui.confirm?.title).toBe('Compact the database?');
  });
});
