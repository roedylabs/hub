// The README's animation: one way through the hub, on a computer and on a phone. Signed in with a passkey, from Start to
// an app, a notification arrives at its bell, on to the next app with the app switcher, and a search through all apps.
import { FONTS, PAGES } from './app.mjs';
import { still } from './browser.mjs';
import { body, instance, NOTIFICATIONS, SEARCH, SIGNED_OUT } from './data.mjs';
import { Film } from './film.mjs';

const PASSKEY = {
  'POST auth/passkey/options': body({ publicKey: { challenge: 'AAEC', userVerification: 'required' } }),
};
/** A passkey dialog that stays open: the page waits for it. */
const openDialog = () => {
  window.PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
  CredentialsContainer.prototype.get = () => new Promise(() => {});
};
/** Before the first notification of the list arrived. */
const earlier = NOTIFICATIONS.slice(1);
const bell = (list) => body({ notifications: list, unread: list.filter((n) => !n.read).length, more: false });

/** A window with its bar for the address, and a phone, whose page goes up under the status bar (`top`). */
const LOOKS = {
  desktop: {
    width: 960,
    height: 686,
    scale: 1.6,
    window: { x: 0, y: 0, width: 960, height: 660, radius: 16 },
    bar: 40,
  },
  phone: { width: 470, height: 882, scale: 2, window: { x: 40, y: 62, width: 390, height: 820, radius: 46 }, top: 44 },
};
/** What is drawn around a page: a window's bar and a phone's status bar. */
const COLORS = {
  light: { edge: 'rgb(70 45 20 / 22%)', bar: '#e6dccf', field: '#f8f3ec', pale: '#74665a', text: '#2b221c' },
  dark: { edge: 'rgb(255 240 220 / 20%)', bar: '#100d0b', field: '#221d19', pale: '#b3a597', text: '#f4ece2' },
};
const BAR = `display:flex;box-sizing:border-box;width:100%;align-items:center;font:600 13px/1 'Nunito Sans Variable'`;

/** The bar of a window on `path`, 40 pixels high. */
export const windowBar = (scheme, path) => {
  const { bar, field, pale, text } = COLORS[scheme];
  const dot = `<i style="width:11px;height:11px;margin-right:8px;border-radius:9px;background:${pale};opacity:.35"></i>`;
  return `<div style="${BAR};height:40px;padding-left:18px;background:${bar};color:${pale}">${dot.repeat(3)}
    <div style="width:420px;margin:auto;padding:7px;border-radius:9px;background:${field};text-align:center;transform:translateX(-37px)">hub.example.com<b style="font-weight:800;color:${text}">${path}</b></div></div>`;
};

/** The status bar of a phone, 44 pixels high. */
export const statusBar = (scheme) => {
  const { text } = COLORS[scheme];
  const charge = `linear-gradient(90deg,${text} 80%,#0000 0) 1.5px/calc(100% - 3px) calc(100% - 3px) no-repeat`;
  return `<div style="${BAR};height:44px;padding:8px 30px 0 32px;justify-content:space-between;color:${text};font-size:15px;font-weight:800">09:41
    <i style="box-sizing:border-box;width:26px;height:13px;border:1.5px solid;border-radius:4px;background:${charge}"></i></div>`;
};

const pill = (scheme, text) =>
  `<div style="display:inline-block;padding:14px 24px;border-radius:99px;background:${COLORS[scheme].text};color:${COLORS[scheme].field};font:800 18px/18px 'Nunito Sans Variable';white-space:nowrap">${text}</div>`;

/** The tour on `kind` (`desktop` or `phone`) in light or dark, as a film. */
export async function tour(browser, kind, scheme) {
  const { bar = 0, top, ...look } = LOOKS[kind];
  const { window: win, scale } = look;
  const film = new Film({ ...look, edge: COLORS[scheme].edge });
  const size = { width: win.width, height: win.height - bar, scale, scheme, top };
  const open = (path, answers = {}, more = {}) =>
    browser.open(path, {
      ...size,
      answers: { ...instance({ 'GET notifications': bell(earlier) }), ...answers },
      pages: PAGES,
      ...more,
    });
  /** A piece of HTML as a PNG with its width, each drawn once. */
  const drawn = {};
  const draw = (html) =>
    (drawn[html] ??= (async () => {
      const sheet = `<!doctype html><meta charset="utf-8"><style>${FONTS}body{margin:0;display:flex}</style>${html}`;
      const page = await browser.open('/piece', { ...size, top: undefined, pages: { '/piece': sheet } });
      const piece = page.locator('body > div');
      const { width } = await piece.boundingBox();
      const png = await still(piece, { omitBackground: true });
      await page.context().close();
      return { png, width };
    })());

  let caption;
  /** Shows the page as it is now, with the line of the scene. */
  const show = async (page, ms, fade) => {
    const inside = [[await still(page), win.x, win.y + bar]];
    const path = new URL(page.url()).pathname;
    const head = await draw(bar ? windowBar(scheme, path) : statusBar(scheme));
    inside.push([head.png, win.x, win.y]);
    const line = await draw(pill(scheme, caption));
    const at = [win.x + (win.width - line.width) / 2, bar ? look.height - 47 : 0];
    film.show({ inside, above: [[line.png, ...at]] }, ms, fade);
  };
  /** Presses `target`: with the mouse, which shows it under the pointer first, or with a finger. */
  const press = async (page, target, ms = 600) => {
    const box = await target.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    if (kind === 'phone') film.tap(win.x + x, win.y + y);
    else {
      film.glide(win.x + x, win.y + bar + y, ms);
      await page.mouse.move(x, y);
      await show(page, 120);
      film.click();
    }
    await target.click();
    if (kind === 'phone') await page.mouse.move(0, 0);
  };
  const visible = (page, role, name) => page.getByRole(role, { name }).filter({ visible: true }).first();

  caption = 'One sign-in';
  const login = await open('/login', { ...SIGNED_OUT, ...PASSKEY }, { before: openDialog });
  const passkey = visible(login, 'button', 'Sign in with a passkey');
  await passkey.waitFor();
  await show(login, 1000);
  await press(login, passkey, 800);
  await login.locator('button[aria-busy=true]').first().waitFor();
  await show(login, 700);

  caption = 'One home for your apps';
  const start = await open('/hub/start');
  const mail = visible(start, 'link', 'Mail');
  await mail.waitFor();
  await show(start, 1200);
  await press(start, mail);

  // A notification arrives in an app.
  caption = 'One bell for all of them';
  let arrive;
  const answers = { 'GET notifications/stream': () => new Promise((resolve) => (arrive ??= resolve)) };
  const live = { ...instance({ 'GET notifications': bell(earlier) }), ...answers };
  const app = await browser.open('/webmail/mail', { ...size, answers: live, pages: PAGES });
  const button = (name) => visible(app, 'button', name);
  await button('Notifications, 2 unread').waitFor();
  await app.evaluate(() => document.body.classList.add('earlier'));
  await show(app, 900);
  live['GET notifications'] = bell(NOTIFICATIONS);
  arrive({ raw: 'event: unread\ndata: {"unread":3}\n\n', type: 'text/event-stream' });
  await button('Notifications, 3 unread').waitFor();
  await app.evaluate(() => document.body.classList.remove('earlier'));
  await show(app, 700);
  await press(app, button('Notifications, 3 unread'));
  await app.getByRole('link', { name: /New email from Jordan Hale/ }).waitFor();
  await show(app, 2200, 1);
  if (kind === 'phone') {
    await press(app, {
      boundingBox: async () => ({ x: 195, y: 90, width: 0, height: 0 }),
      click: () => app.mouse.click(195, 90),
    });
    await show(app, 200, 1);
  }

  caption = 'One click to the next app';
  await press(app, kind === 'phone' ? app.locator('.tab').last() : button('Apps'), 400);
  const next = app.getByRole(kind === 'phone' ? 'link' : 'menuitem', { name: 'Calendar' });
  await next.waitFor();
  await show(app, 900, 1);
  await press(app, next, 500);
  const calendar = await open('/webmail/calendar', { 'GET notifications': bell(NOTIFICATIONS) });
  await visible(calendar, 'button', 'Notifications, 3 unread').waitFor();
  await show(calendar, 1700);

  caption = 'One search through everything';
  // The apps answer once the word is there.
  let answer;
  const typed = new Promise((resolve) => (answer = resolve));
  const found = { 'GET search/webmail': (request) => typed.then(() => SEARCH['GET search/webmail'](request)) };
  const again = await open('/hub/start', { 'GET notifications': bell(NOTIFICATIONS), ...found });
  await visible(again, 'link', 'Mail').waitFor();
  await show(again, 500);
  await press(again, kind === 'phone' ? visible(again, 'button', 'Search') : again.getByRole('combobox'), 500);
  await again.getByRole('radio', { name: 'Calendar' }).first().waitFor();
  await show(again, 350, 1);
  for (const letter of 'design') {
    await again.keyboard.type(letter);
    await show(again, 110);
  }
  answer();
  await again.getByRole('option', { name: /^Design review tomorrow/ }).waitFor();
  await show(again, 3300);
  return film;
}
