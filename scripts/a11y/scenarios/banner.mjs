// Administration › Banner: off, on in each tone, closed in this browser, unsaved changes with a link, field errors.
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
  const on = (tone) => ({
    ...OFF,
    on: true,
    title: { en: 'Calendar is here', de: 'Der Kalender ist da' },
    text: { en: 'Plan meetings with your team.', de: 'Termine mit dem Team planen.' },
    link: 'https://example.com/calendar',
    tone,
    icon: 'ti-calendar-event',
    revision: 2,
  });
  const routes = (banner) => mock({ signedIn: true, routes: { 'GET admin/banner': { body: banner } } });
  const path = '/hub/admin/banner';
  const ready = (page) => page.getByRole('switch', { name: 'Show banner' }).waitFor();
  return [
    { id: 'banner off', path, opts: routes(OFF), prepare: ready },
    ...['accent', 'soft', 'dark', 'warning'].map((tone) => ({
      id: `banner on ${tone}`,
      path,
      opts: routes(on(tone)),
      prepare: ready,
    })),
    {
      id: 'banner unsaved',
      path,
      opts: routes(on('soft')),
      prepare: async (page) => {
        await ready(page);
        await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Calendar is live');
      },
    },
    {
      id: 'banner field errors',
      path,
      opts: routes(OFF),
      prepare: async (page) => {
        await ready(page);
        await page.getByRole('textbox', { name: 'Link', exact: true }).fill('http://example');
        await page.getByRole('alert').first().waitFor();
      },
    },
  ];
};
