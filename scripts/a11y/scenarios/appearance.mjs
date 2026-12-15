// Settings › Appearance: defaults and text and layout changed. There is no accent to choose: the page is in
// Account's orchid, also for an account that stored an accent earlier.
export default ({ mock }) => {
  const settings = (patch) => ({
    'GET settings': { body: { version: 1, settings: { lang: 'en', mode: null, ...patch } } },
  });
  const path = '/hub/account/appearance';
  const ready = (page) => page.getByRole('radiogroup', { name: 'Color scheme' }).first().waitFor();
  return [
    { id: 'appearance', path, accent: 'orchid', opts: mock({ signedIn: true }), prepare: ready },
    {
      id: 'appearance large compact',
      path,
      accent: 'orchid',
      opts: mock({
        signedIn: true,
        routes: settings({ accent: 'sage', font_size: 'large', density: 'compact', animations: false }),
      }),
      prepare: (page) => page.getByRole('radio', { name: 'Large', checked: true }).first().waitFor(),
    },
  ];
};
