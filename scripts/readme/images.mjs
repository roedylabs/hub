// Makes the pictures of the README: its animation (`tour.mjs`) and, for its sections, parts of pages on a stage in the
// colour of their subject. The hub's pages are the real ones, and so is its frame in the apps, whose content is a drawing
// (`app.mjs`); the ground, the shadows and the edges of windows and phones are added here. Needs the built web app and
// the browser of `apps/e2e`, but no server and no network; the same source gives the same files.
//
//   pnpm build
//   node scripts/readme/images.mjs [part of a name …]
//
// It writes docs/images/*.webp and target/readme/social-preview.png, the picture in links to the repository, which
// GitHub only takes by hand (Settings › General › Social preview).
import { mkdirSync, writeFileSync } from 'node:fs';
import { FONTS, PAGES, TOKENS } from './app.mjs';
import { openBrowser, still } from './browser.mjs';
import { ADDED, IN_GERMAN, instance, QUIET, SEARCH, SIGNED_OUT, USER } from './data.mjs';
import { webp } from './film.mjs';
import { statusBar, tour, windowBar } from './tour.mjs';

const root = new URL('../../', import.meta.url);

/** Push is on in this browser, which has no push service of its own. */
const pushOn = `(() => {
  Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
  localStorage.setItem('roedy.hub.push', '${USER.id}');
  const subscription = { options: {}, toJSON: () => ({ endpoint: 'https://push.example/here', keys: {} }) };
  const worker = { scope: location.origin + '/', pushManager: { getSubscription: async () => subscription } };
  navigator.serviceWorker.getRegistration = async () => worker;
})()`;

/** The card `key` of one of the hub's pages, `width` pixels wide on the stage. */
const card = (path, key, [x, y, width], more) => ({
  path,
  width: 760,
  of: (page) => page.locator(`main [data-key="${key}"] > section`),
  at: [x, y],
  zoom: width / 598,
  ...more,
});
/** A page on a phone, `width` pixels wide on the stage. */
const phone = (path, [x, y, width], more) => ({
  path,
  frame: 'phone',
  width: 390,
  height: 800,
  at: [x, y],
  zoom: width / 390,
  ...more,
});
const button = (page, name) => page.getByRole('button', { name }).filter({ visible: true }).first();
/** Searches for a word that finds Sam, among others. */
const search = async (page, word) => {
  await page.getByRole('combobox').fill(word);
  await page.getByRole('option', { name: /^Sam Rivera/ }).waitFor();
};

/** What is on each stage, from back to front, all in CSS pixels. */
const STAGES = {
  'one-sign-in': {
    ground: 'apricot',
    pieces: [
      card('/hub/account/security', 'guard', [358, 46, 340], { radius: 24 }),
      card('/hub/account/security', 'pk', [358, 180, 340]),
      {
        path: '/login',
        answers: SIGNED_OUT,
        width: 520,
        height: 700,
        of: (page) => page.locator('.card'),
        at: [22, 24],
        zoom: 0.7,
      },
    ],
  },
  'one-frame': {
    ground: 'sage',
    pieces: ['contacts', 'calendar', 'mail'].map((app, i) => ({
      path: `/webmail/${app}`,
      width: 820,
      height: 540,
      at: [22 + 51 * i, 22 + 66 * i],
      zoom: 0.7,
      radius: 22,
      act: async (page) => {
        if (app !== 'mail') return;
        await button(page, 'Apps').click();
        await page.getByRole('menuitem', { name: 'Calendar' }).waitFor();
      },
    })),
  },
  'one-bell': {
    ground: 'honey',
    pieces: [
      card('/hub/account/notifications', 'app-webmail', [360, 32, 338], { before: pushOn }),
      card('/hub/account/notifications', 'dnd', [360, 236, 338], { before: pushOn, answers: QUIET }),
      {
        path: '/hub/start',
        width: 960,
        height: 700,
        act: async (page) => {
          await button(page, 'Notifications, 3 unread').click();
          await page.getByRole('link', { name: /New email from Jordan Hale/ }).waitFor();
        },
        of: (page) => page.locator('roedy-notification-bell .pop'),
        at: [24, 20],
        zoom: 0.8,
      },
    ],
  },
  'one-search': {
    ground: 'sky',
    pieces: [
      {
        path: '/hub/start',
        answers: SEARCH,
        width: 960,
        height: 640,
        act: (page) => search(page, 'design'),
        at: [22, 22],
        zoom: 0.62,
        radius: 24,
      },
      phone('/hub/start', [512, 58, 186], {
        answers: SEARCH,
        act: async (page) => {
          await button(page, 'Search').click();
          await search(page, 'sam');
        },
      }),
    ],
  },
  administration: {
    ground: 'lavender',
    pieces: [
      card('/hub/admin/users', 'people', [22, 24, 332]),
      card('/hub/admin/audit-log', 'al-d-2026-12-03', [22, 370, 332]),
      card('/hub/admin/apps', 'applist', [368, 24, 332], { answers: ADDED }),
      card('/hub/admin/maintenance', 'msched', [368, 157, 332]),
      card('/hub/admin/updates', 'ustatus', [368, 341, 332]),
    ],
  },
  // These two show light and dark at once, on whatever ground the README has.
  everywhere: {
    pieces: [
      phone('/hub/start', [26, 12, 204]),
      phone('/webmail/mail', [258, 12, 204], { scheme: 'dark' }),
      phone('/hub/start', [490, 12, 204], { answers: IN_GERMAN, locale: 'de-DE' }),
    ],
  },
  /** In place of the animation, for those who want less motion. */
  overview: {
    pieces: [
      { path: '/hub/start', frame: 'window', width: 960, height: 600, at: [2, 0], zoom: 0.68 },
      phone('/webmail/mail', [532, 64, 178], { scheme: 'dark' }),
    ],
  },
};
const SIZE = { width: 720, height: 440, scale: 2.25, corner: 26 };

/** The picture in links to the repository, in the size GitHub asks for. */
const SOCIAL = {
  ground: 'apricot',
  title: '<h1>Roedy Hub</h1><p>Your self-hosted apps,<br>as one suite.</p>',
  pieces: [
    { path: '/hub/start', frame: 'window', width: 960, height: 640, at: [560, 92], zoom: 0.9 },
    phone('/webmail/mail', [960, 190, 250], { scheme: 'dark' }),
  ],
};
const SOCIAL_SIZE = { width: 1280, height: 640, scale: 1, corner: 0 };

const png = (data) => `data:image/png;base64,${data.toString('base64')}`;

/** A piece of a stage as HTML: a page or a part of it, in the frame of a window or a phone if it has one. */
async function cut(browser, { path, width, height = 1000, answers, act, of, at, zoom, frame, ...more }, scheme, scale) {
  const { radius, scheme: own = scheme, ...options } = more;
  const all = { ...instance(), ...answers };
  const top = frame === 'phone' ? 44 : undefined;
  const look = { width, height, scale: scale * zoom, scheme: own, top };
  const page = await browser.open(path, { ...options, ...look, answers: all, pages: PAGES });
  await page.locator('h1').first().waitFor();
  await act?.(page);
  const part = of?.(page);
  const box = await part?.evaluate((el) => {
    el.scrollIntoView({ block: 'center' });
    return { width: el.getBoundingClientRect().width, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) };
  });
  const image = `<img src="${png(await still(part ?? page))}">`;
  await page.context().close();
  const bar = { phone: statusBar, window: windowBar }[frame]?.(own, path) ?? '';
  const corner = radius ?? box?.radius ?? { phone: 46, window: 18 }[frame];
  const style = `left:${at[0]}px;top:${at[1]}px;width:${box?.width ?? width}px;scale:${zoom};border-radius:${corner}px`;
  return `<figure class="${frame ?? ''}" style="${style}">${bar}${image}</figure>`;
}

/** A stage in light or dark as a PNG, see-through around it and where it has no ground. */
async function stage(browser, { ground, title = '', pieces }, { corner, ...size }, scheme) {
  const cuts = await Promise.all(pieces.map((piece) => cut(browser, piece, scheme, size.scale)));
  const tint = `color-mix(in oklab, var(--${ground}) ${scheme === 'light' ? 42 : 26}%, var(--cnv))`;
  const style = `${TOKENS}${FONTS}
    body, h1, p, figure { margin: 0 }
    main { position: relative; overflow: hidden; width: ${size.width}px; height: ${size.height}px;
      border-radius: ${corner}px; background: ${ground ? tint : 'none'} }
    figure { position: absolute; overflow: hidden; transform-origin: 0 0; box-shadow: var(--sh3) }
    figure::after { content: ''; position: absolute; inset: 0; border-radius: inherit }
    .window::after { border: 1.5px solid rgb(138 122 108 / 45%) }
    .phone::after { border: 3px solid rgb(138 122 108 / 45%) }
    .phone > div { position: absolute }
    img { display: block; width: 100% }
    header { position: absolute; left: 76px; top: 132px; color: var(--fg) }
    header img { width: 112px }
    h1 { margin: 34px 0 18px; font: 400 72px/1 var(--font-serif) }
    p { font: 600 31px/1.35 var(--font-sans) }`;
  const logo = `<img src="/_hub/favicon.svg">`;
  const head = title && `<header>${logo}${title}</header>`;
  const html = `<!doctype html><html data-mode="${scheme}"><meta charset="utf-8"><style>${style}</style>
    <main>${cuts.join('')}${head}</main></html>`;
  const page = await browser.open('/stage', { ...size, scheme, pages: { '/stage': html } });
  const picture = await still(page, { omitBackground: true });
  await page.context().close();
  return picture;
}

const browser = await openBrowser();
const blank = { width: 100, height: 100, pages: { '/blank': '<!doctype html>' } };
/** Every file with how it is made; the WebPs get an empty page to be encoded in. */
const files = {};
for (const scheme of ['light', 'dark']) {
  for (const kind of ['desktop', 'phone'])
    files[`docs/images/tour-${kind}-${scheme}.webp`] = async (page) => {
      const film = await tour(browser, kind, scheme);
      return film.encode(page, { quality: 0.8, loops: 3 });
    };
  for (const [name, content] of Object.entries(STAGES)) {
    const both = content.ground !== undefined;
    if (both || scheme === 'light')
      files[`docs/images/${name}${both ? `-${scheme}` : ''}.webp`] = async (page) =>
        webp(page, await stage(browser, content, SIZE, scheme), 0.86);
  }
}
files['target/readme/social-preview.png'] = () => stage(browser, SOCIAL, SOCIAL_SIZE, 'light');

const wanted = process.argv.slice(2);
const queue = Object.entries(files).filter(([name]) => !wanted.length || wanted.some((part) => name.includes(part)));
/** Four at a time: each opens a page for every piece it is made of. */
const work = async () => {
  for (let next; (next = queue.shift());) {
    const [name, make] = next;
    const page = await browser.open('/blank', blank);
    const data = await make(page);
    await page.context().close();
    mkdirSync(new URL('.', new URL(name, root)), { recursive: true });
    writeFileSync(new URL(name, root), data);
    console.log(`${name}: ${Math.round(data.length / 1024)} kB`);
  }
};
await Promise.all([work(), work(), work(), work()]);
await browser.close();
