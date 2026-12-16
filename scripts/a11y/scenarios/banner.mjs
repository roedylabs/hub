// Administration › Banner: off, on in each tone (the warning with its end and not dismissible), ended, closed in this
// browser, unsaved changes (the bar), field errors, an incomplete end, the confirmation of the switch, and the banner
// that doesn't load. Each on the desktop, the narrow desktop (one column beside the rail) and the phone.
export default ({ mock }) => {
  const OFF = {
    on: false,
    title: { en: '', de: '' },
    text: { en: '', de: '' },
    link: '',
    link_label: { en: '', de: '' },
    tone: 'accent',
    icon: 'ti-speakerphone',
    closable: true,
    ends_at: null,
    revision: 0,
  };
  const ON = {
    ...OFF,
    on: true,
    title: { en: 'Calendar is here', de: 'Der Kalender ist da' },
    text: { en: 'Plan meetings with your team.', de: 'Planen Sie Termine mit Ihrem Team.' },
    link: 'https://example.com/calendar',
    icon: 'ti-calendar-event',
    revision: 2,
  };
  const WARNING = {
    ...OFF,
    on: true,
    title: { en: 'Maintenance on Saturday', de: 'Wartung am Samstag' },
    text: { en: 'The hub is unavailable from 8 to 10 PM.', de: 'Der Hub ist von 20 bis 22 Uhr nicht erreichbar.' },
    tone: 'warning',
    icon: 'ti-tool',
    closable: false,
    ends_at: '2099-01-01T12:00:00Z',
    revision: 2,
  };
  const at = (banner, extra = {}) => ({
    path: '/hub/admin/banner',
    views: ['desktop', 'narrow', 'mobile'],
    opts: mock({ signedIn: true, routes: { 'GET admin/banner': { body: banner }, ...extra } }),
  });
  const field = (page, name) => page.getByRole('textbox', { name, exact: true });
  const ready = (page) => page.getByRole('switch', { name: 'Show banner' }).waitFor();
  return [
    { id: 'banner off', ...at(OFF), prepare: ready },
    ...['accent', 'soft', 'dark'].map((tone) => ({
      id: `banner on ${tone}`,
      ...at({ ...ON, tone }),
      prepare: ready,
    })),
    { id: 'banner on warning', ...at(WARNING), prepare: ready },
    { id: 'banner ended', ...at({ ...ON, ends_at: '2026-01-01T12:00:00Z' }), prepare: ready },
    {
      id: 'banner closed here',
      ...at(ON),
      before: (page) => page.addInitScript(() => localStorage.setItem('roedy.hub.banner.closed', '2')),
      prepare: (page) => page.getByRole('button', { name: 'Show again' }).waitFor(),
    },
    {
      id: 'banner unsaved',
      ...at(ON),
      prepare: async (page) => {
        await ready(page);
        await field(page, 'Title').fill('Calendar is live');
        const bar = page.getByRole('region', { name: 'Unsaved changes' });
        await bar.waitFor();
        // To the page's end, where the bar lies over its free space and not half over the icons.
        await bar.evaluate((el) => {
          let box = el.parentElement;
          while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement;
          box?.scrollTo({ top: box.scrollHeight, behavior: 'instant' });
        });
      },
    },
    {
      id: 'banner field errors',
      ...at(OFF),
      prepare: async (page) => {
        await ready(page);
        await field(page, 'Title').fill('x'.repeat(41));
        await field(page, 'Link').fill('http://example');
        await page.locator('#bn-ends').fill('2020-01-01T10:00');
        await page.getByRole('alert').nth(2).waitFor();
        // The language without an error is picked: the dot marks the other one.
        await page.getByRole('radio', { name: 'German' }).dispatchEvent('click');
        await page.getByRole('radio', { name: 'English, needs attention' }).waitFor();
      },
    },
    {
      id: 'banner incomplete end',
      ...at(OFF),
      prepare: async (page) => {
        await ready(page);
        // Typed, not filled: only the keyboard leaves a part of a date, and no input event comes for it.
        await page.locator('#bn-ends').focus();
        await page.keyboard.type('12');
        await page.locator('#bn-ends').blur();
        await page.getByRole('alert').waitFor();
        await page.getByRole('region', { name: 'Unsaved changes' }).waitFor();
      },
    },
    {
      id: 'banner confirm',
      ...at(OFF),
      prepare: async (page) => {
        await ready(page);
        await field(page, 'Title').fill('Calendar is here');
        await page.getByRole('switch', { name: 'Show banner' }).dispatchEvent('click');
        await page.getByRole('alertdialog').waitFor();
      },
    },
    {
      id: 'banner load failed',
      ...at(OFF, { 'GET admin/banner': { status: 500, body: { error: 'internal' } } }),
      prepare: (page) => page.getByRole('button', { name: 'Try again' }).waitFor(),
    },
  ];
};
