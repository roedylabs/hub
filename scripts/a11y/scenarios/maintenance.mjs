// Administration › Maintenance: off, on with notice and end, unsaved changes, field errors, the confirmation.
export default ({ mock }) => {
  const OFF = { on: false, message: { en: '', de: '' }, until: null, since: null };
  const ON = {
    on: true,
    message: { en: 'Back soon', de: 'Gleich zurück' },
    until: '2099-01-01T12:00:00Z',
    since: '2026-11-28T18:00:00Z',
  };
  const STORAGE = { database: 5_000_000, free: 120_000, compacted_at: '2026-11-01T10:00:00Z' };
  const BACKUPS = {
    backups: [{ id: 'b1', at: '2026-11-28T03:00:00Z', size: 4_800_000, auto: true }],
    auto: true,
    every: 'daily',
    keep: 7,
    next_at: '2099-01-01T03:00:00Z',
  };
  const routes = (mode) =>
    mock({
      signedIn: true,
      routes: {
        'GET admin/maintenance': { body: mode },
        'GET admin/storage': { body: STORAGE },
        'GET admin/backups': { body: BACKUPS },
      },
    });
  const path = '/hub/admin/maintenance';
  const ready = (page) => page.getByRole('switch', { name: 'Maintenance mode' }).waitFor();
  return [
    { id: 'maintenance off', path, opts: routes(OFF), prepare: ready },
    { id: 'maintenance on', path, opts: routes(ON), prepare: ready },
    {
      id: 'maintenance unsaved',
      path,
      opts: routes(ON),
      prepare: async (page) => {
        await ready(page);
        await page.getByRole('textbox', { name: 'Notice in English' }).fill('Back at nine');
      },
    },
    {
      id: 'maintenance field errors',
      path,
      opts: routes(OFF),
      prepare: async (page) => {
        await ready(page);
        await page.getByLabel('Expected end').fill('2020-01-01T10:00');
        await page.getByRole('alert').first().waitFor();
      },
    },
    {
      id: 'maintenance confirm',
      path,
      opts: routes(OFF),
      prepare: async (page) => {
        await ready(page);
        await page.getByRole('switch', { name: 'Maintenance mode' }).dispatchEvent('click');
        await page.getByRole('alertdialog').waitFor();
      },
    },
  ];
};
