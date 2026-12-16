// Administration › Maintenance: off, on with notice and end, a notice not saved yet (the bar "Unsaved changes"), field
// errors, the confirmations of the switch and of a restore, no backups with the schedule off, an unknown schedule, and
// the settings that don't load. Each on the desktop, the narrow desktop (one column beside the rail) and the phone.
export default ({ mock }) => {
  const OFF = { on: false, message: { en: '', de: '' }, until: null, since: null };
  const ON = {
    on: true,
    message: { en: 'Back soon', de: 'Gleich zurück' },
    until: '2099-01-01T12:00:00Z',
    since: '2026-11-28T18:00:00Z',
  };
  const BACKUPS = {
    backups: [
      { id: 'b3', at: '2026-11-28T03:00:00Z', size: 5_112_000, auto: true },
      { id: 'b2', at: '2026-11-27T03:00:00Z', size: 5_087_000, auto: true },
      { id: 'b1', at: '2026-11-24T16:42:00Z', size: 4_921_000, auto: false },
    ],
    auto: true,
    every: 'daily',
    keep: 30,
    next_at: '2099-01-01T03:00:00Z',
  };
  const STORAGE = {
    database: 4_831_000,
    free: 117_200,
    compacted_at: '2026-11-01T10:00:00Z',
    backups: { size: 15_120_000, count: 3 },
  };
  const at = (mode, extra = {}) => ({
    path: '/hub/admin/maintenance',
    views: ['desktop', 'narrow', 'mobile'],
    opts: mock({
      signedIn: true,
      routes: {
        'GET admin/maintenance': { body: mode },
        'GET admin/storage': { body: STORAGE },
        'GET admin/backups': { body: BACKUPS },
        ...extra,
      },
    }),
  });
  const FAILED = { status: 500, body: { error: 'internal' } };
  const ready = (page) => page.getByRole('switch', { name: 'Administrators only' }).waitFor();
  return [
    { id: 'maintenance off', ...at(OFF), prepare: ready },
    { id: 'maintenance on', ...at(ON), prepare: ready },
    {
      id: 'maintenance unsaved',
      ...at(OFF),
      prepare: async (page) => {
        await ready(page);
        await page.locator('#mt-en').fill('Short maintenance tonight from 10 PM. Please save your work.');
        const bar = page.getByRole('region', { name: 'Unsaved changes' });
        await bar.waitFor();
        // To the page's end, where the bar lies over its free space and not half over a backup's buttons.
        await bar.evaluate((el) => {
          let box = el.parentElement;
          while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement;
          box?.scrollTo({ top: box.scrollHeight, behavior: 'instant' });
        });
      },
    },
    {
      id: 'maintenance field errors',
      ...at(OFF),
      prepare: async (page) => {
        await ready(page);
        await page.locator('#mt-de').fill('x'.repeat(501));
        await page.locator('#mt-until').fill('2020-01-01T10:00');
        await page.getByRole('alert').nth(1).waitFor();
      },
    },
    {
      id: 'maintenance confirm',
      ...at(OFF),
      prepare: async (page) => {
        await ready(page);
        await page.getByRole('switch', { name: 'Administrators only' }).dispatchEvent('click');
        await page.getByRole('alertdialog').waitFor();
      },
    },
    {
      id: 'maintenance restore',
      ...at(ON),
      prepare: async (page) => {
        await ready(page);
        await page
          .getByRole('button', { name: /^Restore the backup of / })
          .nth(1)
          .dispatchEvent('click');
        await page.getByRole('alertdialog').waitFor();
      },
    },
    {
      id: 'maintenance no backups',
      ...at(OFF, {
        'GET admin/backups': { body: { ...BACKUPS, backups: [], auto: false, next_at: null } },
        'GET admin/storage': { body: { ...STORAGE, free: 0, compacted_at: null, backups: { size: 0, count: 0 } } },
      }),
      prepare: ready,
    },
    {
      id: 'maintenance schedule unknown',
      ...at(OFF, {
        'GET admin/backups': [{ body: BACKUPS }, FAILED],
        'PUT admin/backups/schedule': FAILED,
      }),
      prepare: async (page) => {
        await ready(page);
        await page.getByRole('switch', { name: 'Back up automatically' }).dispatchEvent('click');
        await page.getByRole('button', { name: 'Try again' }).waitFor();
      },
    },
    {
      id: 'maintenance load failed',
      ...at(OFF, { 'GET admin/maintenance': FAILED }),
      prepare: (page) => page.getByRole('button', { name: 'Try again' }).waitFor(),
    },
  ];
};
