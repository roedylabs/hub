// Administration › Email: the sending account connected, none set up, without a connection, with a new app password
// not saved yet (the bar "Unsaved changes"), also in a window too low for the bar beside the field, and in one too low
// for the header as well, with field errors, while saving ("Checking …"), and the settings that don't load. Each on the
// desktop, the narrow desktop (one column beside the rail) and the phone.
export default ({ mock }) => {
  const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString();
  const STORED = {
    server_url: 'https://mail.example.com',
    user: 'noreply@example.com',
    has_secret: true,
    identity_id: 'i1',
    sender_name: null,
    reply_to: null,
    keep_sent: true,
    status: 'ok',
    reason: null,
    identities: [{ id: 'i1', name: 'Roedy Hub', email: 'noreply@example.com' }],
  };
  const NONE = {
    ...STORED,
    server_url: null,
    user: '',
    has_secret: false,
    identity_id: null,
    status: 'none',
    identities: [],
  };
  const at = (answer, extra = {}) => ({
    path: '/hub/admin/email',
    views: ['desktop', 'narrow', 'mobile'],
    opts: mock({ signedIn: true, routes: { 'GET admin/system-mail': answer, ...extra } }),
  });
  /** The stored account, checked `minutes` ago by the time of the request. */
  const account = (mail = {}, minutes = 12) => {
    return () => ({ body: { ...STORED, checked_at: minutesAgo(minutes), ...mail } });
  };
  const ready = (page) => page.getByRole('region', { name: 'Status' }).waitFor();
  const bar = (page) => page.getByRole('region', { name: 'Unsaved changes' });
  return [
    { id: 'email connected', ...at(account()), prepare: ready },
    { id: 'email not set up', ...at({ body: { ...NONE, checked_at: null } }), prepare: ready },
    { id: 'email no connection', ...at(account({ status: 'err', reason: 'auth_failed' }, 5)), prepare: ready },
    {
      id: 'email password unsaved',
      ...at(account()),
      prepare: async (page) => {
        await ready(page);
        await page.locator('#ml-pass').fill('new-password');
        await bar(page).waitFor();
      },
    },
    {
      // A phone held sideways, with its keyboard: no room for the field that is typed into and the bar at once.
      id: 'email unsaved in a low window',
      ...at(account()),
      views: ['desktop'],
      prepare: async (page) => {
        const [low, high] = [170, 390].map((height) => ({ width: 844, height }));
        await page.setViewportSize(low);
        await ready(page);
        await page.locator('#ml-pass').click();
        await page.keyboard.type('new-password');
        /** Waits until the field shows whole and the bar stands `below` the panel's lower edge, or over the page. */
        const until = async (what, below) => {
          const there = (below) => {
            const field = document.getElementById('ml-pass');
            const [at, bar] = [field, document.querySelector('.dirty')].map((el) => el?.getBoundingClientRect());
            const shown = [at.top + 2, at.bottom - 2].every((y) =>
              [at.left + 24, at.right - 60].every((x) => field.contains(document.elementFromPoint(x, y))),
            );
            return shown && !!bar && below === bar.top > field.closest('main').getBoundingClientRect().bottom;
          };
          await page.waitForFunction(there, below, { timeout: 3000 }).catch(() => {
            throw new Error(`email.mjs: ${what}, or the field is covered`);
          });
        };
        await until('the bar is not at the end of the page', true);
        await page.setViewportSize(high);
        await until('the bar does not lie over the page in a higher window', false);
        await page.setViewportSize(low);
        await until('the bar is not back at the end of the page', true);
      },
    },
    {
      // Lower still: the header makes way, too. It does not come back under the finger that presses a button.
      id: 'email typed into a very low window',
      ...at(account()),
      views: ['desktop'],
      prepare: async (page) => {
        const [low, high] = [110, 390].map((height) => ({ width: 844, height }));
        const field = page.locator('#ml-pass');
        /** Waits until the header is there, or has made way and the field shows whole. */
        const until = async (header) => {
          const there = (header) => {
            const field = document.getElementById('ml-pass');
            const { left, right, top, bottom } = field.getBoundingClientRect();
            const shown = [top + 2, bottom - 2].every((y) =>
              [left + 24, right - 60].every((x) => field.contains(document.elementFromPoint(x, y))),
            );
            return header === document.querySelector('header').offsetHeight > 0 && (header || shown);
          };
          await page.waitForFunction(there, header, { timeout: 3000 }).catch(() => {
            throw new Error(`email.mjs: the header is ${header ? 'not back' : 'still there, or the field cut off'}`);
          });
        };
        /** A press on a button of the bar, where it stands. */
        const press = async (name) => {
          const button = bar(page).getByRole('button', { name });
          await button.scrollIntoViewIfNeeded();
          const { x, y, width, height } = await button.boundingBox();
          await page.mouse.click(x + width / 2, y + height / 2, { delay: 60 });
        };
        await page.setViewportSize(high);
        await ready(page);
        await field.click();
        await page.setViewportSize(low);
        await until(false);
        await page.keyboard.type('new-password');
        await until(false);
        await press('Discard');
        await bar(page).waitFor({ state: 'detached' });
        await page.setViewportSize(high);
        await until(true);
        await field.click();
        await page.setViewportSize(low);
        await page.keyboard.type('new-password');
        await bar(page).waitFor();
        await until(false);
      },
    },
    {
      id: 'email field error',
      ...at(account()),
      prepare: async (page) => {
        await ready(page);
        await page.locator('#ml-url').fill('mail.example.com');
        await page.locator('#ml-reply').fill('support@');
        await page.getByRole('alert').nth(1).waitFor();
      },
    },
    {
      id: 'email saving',
      ...at(account(), { 'PUT admin/system-mail': () => new Promise(() => {}) }),
      prepare: async (page) => {
        await ready(page);
        await page.locator('#ml-pass').fill('new-password');
        await page.locator('#ml-name').fill('Example Support');
        await bar(page).getByRole('button', { name: 'Save' }).dispatchEvent('click');
        await page.getByText('Connecting to mail.example.com.').waitFor();
      },
    },
    {
      id: 'email load failed',
      ...at({ status: 500, body: { error: 'internal' } }),
      prepare: (page) => page.getByRole('button', { name: 'Try again' }).waitFor(),
    },
  ];
};
