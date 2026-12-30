import de from '../../../apps/web/messages/de.json' with { type: 'json' };
import en from '../../../apps/web/messages/en.json' with { type: 'json' };
import accountOffline from './account-offline.mjs';
import appearance from './appearance.mjs';
import apps from './apps.mjs';
import banner from './banner.mjs';
import email from './email.mjs';
import header from './header.mjs';
import home from './home.mjs';
import inbox from './inbox.mjs';
import lists from './lists.mjs';
import maintenance from './maintenance.mjs';
import notifications from './notifications.mjs';
import search from './search.mjs';
import security from './security.mjs';
import sheets from './sheets.mjs';
import signIn from './sign-in.mjs';
import toasts from './toasts.mjs';
import users from './users.mjs';

// The font size ("Large" and "Small" of Appearance), which zooms the whole interface: the home page and its
// notifications, the phone's list of the settings, Notifications, Security, Users, Banner, a question and a form (as
// sheets on the phone), the header's menus, tooltips and search, a toast over a form and a long one, the sign-in, "No
// connection", and the hub's frame in the page of an app that zooms as well; then "Large" chosen on Appearance itself.
// "Large" in German, whose words are the longest, in every window from the desktop to a small phone, and what gives way
// there where it has the least room, some of it in a smaller window still, or in a lower one: a phone on its side or
// with its keyboard open; "Medium" in German in the smallest window of the desktop and on the narrowest phone, for what
// has the least room there; "Small" in English on the desktop and the phone. Each looks for what the zoom or the window
// can break: a text cut off or broken inside a word, a control past the edge of its card, a page wider or taller than
// the window, a layer that leaves it or does not sit where it belongs – a menu under its button, a sheet at the
// window's bottom edge –, and what is typed or answers a question out of sight.
const ZOOM = { small: 0.92, medium: 1, large: 1.1 };
const ALL = ['desktop', 'narrow', 'mobile', 'small'];
const DESKTOPS = ['desktop', 'narrow'];
const PHONES = ['mobile', 'small'];

/** Runs in the page: what the zoom broke. `long` are the texts of any length that end in "…" at every size. */
function broken({ zoom, long }) {
  const found = [];
  const all = (root) =>
    [...root.querySelectorAll('*')].flatMap((el) => [el, ...(el.shadowRoot ? all(el.shadowRoot) : [])]);
  const layers = ':popover-open, .toast, [role="dialog"], [role="alertdialog"], [role="menu"], [role="tooltip"]';
  if (Math.abs(document.body.currentCSSZoom - zoom) > 0.001)
    found.push(`the page zooms by ${document.body.currentCSSZoom}`);
  const { scrollWidth, scrollHeight } = document.documentElement;
  if (scrollWidth > innerWidth) found.push('the page is wider than the window');
  // Every page fills the window and scrolls inside.
  if (scrollHeight > innerHeight) found.push('the page is taller than the window');
  for (const el of all(document)) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('svg')) continue;
    const name = `"${el.textContent.trim().slice(0, 60) || el.tagName}"`;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    // The folded sidebar keeps its groups' names, transparent.
    const texts = [...el.childNodes].filter(
      (node) => node.nodeType === Node.TEXT_NODE && node.data.trim() && style.color !== 'rgba(0, 0, 0, 0)',
    );
    for (const text of texts) {
      const lines = (start, end) => {
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, end);
        return [...range.getClientRects()].filter((r) => r.width > 0.5);
      };
      const clipped = style.overflowX !== 'visible' && el.scrollWidth > el.clientWidth;
      const clamped = style.webkitLineClamp !== 'none' && el.scrollHeight > el.clientHeight + 1;
      const past = lines(0, text.length).some((r) => r.right > box.right + 1);
      // A text for screen readers alone lies in a box of one pixel.
      if (el.clientWidth > 1 && (clipped || clamped || past) && !(long && el.closest(long)))
        found.push(`${name} is cut off`);
      // The hyphen at the end of a line belongs to the letter after the soft hyphen.
      for (const { 0: word, index } of text.data.matchAll(/(?<!\u00ad)[\p{L}\p{N}]{2,}|(?<=\u00ad\p{L})\p{L}+/gu))
        if (new Set(lines(index, index + word.length).map((r) => Math.round(r.top / 4))).size > 1)
          found.push(`"${word}" is broken`);
    }
    const ground = (at) => at.backgroundColor !== 'rgba(0, 0, 0, 0)';
    const loose = (at) => at.position === 'absolute' || at.position === 'fixed';
    // A text, a control or what has a ground of its own stays on each ground it stands on, unless that scrolls.
    if (texts.length || el.matches('a, button, input') || ground(style))
      for (let up = el, at = style; !loose(at) && (up = up.parentElement);) {
        at = getComputedStyle(up);
        if (['auto', 'scroll'].includes(at.overflowX)) break;
        const { left, right } = up.getBoundingClientRect();
        if (ground(at) && Math.max(left - box.left, box.right - right) > 1) found.push(`${name} stands past its card`);
        if (at.overflowX !== 'visible') break;
      }
    if (!el.matches(layers)) continue;
    const outside = Math.max(-box.left, -box.top, box.right - innerWidth, box.bottom - innerHeight);
    if (box.width && outside > 1) found.push(`${name} leaves the window by ${outside} px`);
  }
  return [...new Set(found)];
}

const phone = (page) => page.viewportSize().width < 640;
const at = (selector) => (page) => page.locator(selector).filter({ visible: true }).first();
const rect = (locator) => locator.evaluate((el) => el.getBoundingClientRect().toJSON());
/** What lies more than a pixel beside its place. */
const beside = (what, distances) =>
  distances.some((px) => Math.abs(px) > 1) ? [`${what} is off by ${distances.join(' and ')} px`] : [];

/** On the phone the layer is a sheet: as wide as the window and at its bottom edge, at most as high. */
const sheet = (layer) => async (page) => {
  if (!phone(page)) return [];
  const { width, height } = page.viewportSize();
  const box = await rect(layer(page));
  return beside('the sheet', [box.left, box.right - width, box.bottom - height, Math.min(0, box.top)]);
};
/**
 * The menu hangs `gap` px of the page under its button, its right edge `over` px past the button's, but 12 px from the
 * window's; on the phone it is a sheet.
 */
const under = (button, layer, gap, over) => async (page, zoom) => {
  if (phone(page)) return sheet(layer)(page);
  const { width, height } = page.viewportSize();
  // The pointer, still on the button, makes the avatar larger.
  await page.mouse.move(4, height - 4);
  await page.waitForTimeout(300);
  const [from, box] = [await rect(button(page)), await rect(layer(page))];
  const right = Math.min(from.right + over * zoom, width - 12 * zoom);
  return beside('the menu', [box.right - right, box.top - from.bottom - gap * zoom]);
};
/** The layer lies `gap` px of the page under the middle of what it belongs to, but 8 px from the window's edge. */
const below = (anchor, layer, gap) => async (page, zoom) => {
  if (phone(page)) return [];
  const [from, box] = [await rect(anchor(page)), await rect(layer(page))];
  const middle = (from.left + from.right) / 2;
  const left = Math.min(middle - box.width / 2, page.viewportSize().width - 8 * zoom - box.width);
  return beside('the layer', [box.left - left, box.top - from.bottom - gap * zoom]);
};
/** The first stays inside the second; what is typed, inside its field. */
const inside = (part, whole) => async (page) => {
  const [box, around] = [await rect(part(page)), await rect(whole(page))];
  return box.right > around.right + 1 ? [`${await part(page).textContent()} has no room`] : [];
};
const shown = (field) => async (page) =>
  (await field(page).evaluate((el) => el.scrollWidth > el.clientWidth)) ? ['what is typed is cut off'] : [];
/** The boxes of a topic lie beside its text, in the columns of the head, however long an app names it. */
const columns = async (page) => {
  const name = at('.row:has(.cells) .lbl')(page);
  const rename = (to) =>
    name.evaluate(({ firstChild }, text) => {
      const before = firstChild.data;
      firstChild.data = text;
      return before;
    }, to);
  const own = await rename('Kalenderbenachrichtigungen');
  const [head, box, text] = await Promise.all(
    ['.mxcol', '.cells .cell', '.row:has(.cells) .text'].map((part) => rect(at(part)(page))),
  );
  await rename(own);
  const off = (box.left + box.right - head.left - head.right) / 2;
  return beside('the first box', [off, Math.max(0, box.top - text.bottom)]);
};
const saying = (text) => (page) => page.locator('.row').filter({ has: page.getByText(text, { exact: true }) });
/** The controls of the row lie under its text: at the row's end on the desktop, at its start on the phone. */
const wrapped = (row) => async (page) => {
  const [main, lead, text, ctl] = await Promise.all(
    ['.main', '.lead', '.text', '.ctl'].map((part) => rect(row(page).locator(part).first())),
  );
  const side = phone(page) ? ctl.left - lead.left : main.right - ctl.right - (lead.left - main.left);
  return beside('the control', [side, Math.max(0, text.bottom - ctl.top)]);
};
/** The controls are in the window from edge to edge, with nothing over them. */
const inSight = (controls) => (page) =>
  controls(page)
    .filter({ visible: true })
    .evaluateAll((all) =>
      all
        .filter((el) => {
          const { left, right, top, bottom } = el.getBoundingClientRect();
          return ![top + 2, bottom - 2].every((y) => el.contains(document.elementFromPoint((left + right) / 2, y)));
        })
        .map((el) => `"${el.textContent.trim() || el.id}" is out of sight`),
    );
/** The text finds room on one line. */
const oneLine = (text) => async (page, zoom) => {
  const { height } = await rect(text(page));
  return height > 30 * zoom ? ['the text takes a second line'] : [];
};

export default (helpers) => {
  const { button, SESSION } = helpers;
  const others = [
    accountOffline,
    appearance,
    apps,
    banner,
    email,
    header,
    home,
    inbox,
    lists,
    maintenance,
    notifications,
    search,
    security,
    sheets,
    signIn,
    toasts,
    users,
  ];
  const known = new Map(others.flatMap((list) => list(helpers)).map((s) => [s.id, s]));
  const pick = (id) => {
    if (!known.has(id)) throw new Error(`font-size.mjs: no scenario "${id}"`);
    return known.get(id);
  };
  /** The controls of the header, by a name that is the same in both languages. */
  const control = (name) => (page) => page.getByRole('button', { name, exact: true }).first();
  const [switcher, avatar] = [control('Apps'), control(SESSION.user.name)];
  const role = (name) => (page) => page.getByRole(name).first();
  /** The switch of the app Mail on Administration › Apps. */
  const mail = (m) => (page) => page.getByRole('switch', { name: m.apps_switch_label.replace('{name}', 'Mail') });

  /**
   * The states, each from a scenario of another module in the language of the messages `m`: its `prepare` replaced
   * where it speaks English only, `place` for where its layer or a text belongs, `long` for the texts of any length on
   * it.
   */
  const states = (m, suffix) => {
    const devices = (page) => page.getByText(m.sec_dev, { exact: true }).first().waitFor();
    const people = (page) => page.getByText('Jordan Hale').first().waitFor();
    const tooltip = (over) => ({
      base: pick(`header start apps menu${suffix}`),
      views: DESKTOPS,
      prepare: async (page) => {
        await over(page).hover();
        await page.getByRole('tooltip').waitFor();
      },
      long: '.desc',
      place: async (page, zoom) => {
        const found = await below(over, role('tooltip'), 8)(page, zoom);
        // axe looks for a landmark around it: gone again, it says no more than its button.
        await page.mouse.move(4, page.viewportSize().height - 4);
        await page.getByRole('tooltip').waitFor({ state: 'hidden' });
        return found;
      },
    });
    /** "Sign out", the last row of the account menu that `base` opens, fails: hardly a message is longer. */
    const failed = (base) => ({
      ...base,
      opts: { ...base.opts, 'POST auth/logout': { status: 502, body: {} } },
      prepare: async (page) => {
        await base.prepare(page);
        await page.locator('button.logout, roedy-account-menu .out').click();
        await page.getByRole('alert').getByText(m.error_logout, { exact: true }).waitFor();
      },
    });
    const frame = (id, tag, over, gap, past) => ({
      base: pick(`frame ${id}${suffix}`),
      app: true,
      place: under(at(`${tag} ${over}`), at(`${tag} .pop`), gap, past),
    });
    return {
      home: { base: pick(`home${suffix}`), long: '.desc' },
      inbox: { base: pick(`inbox list${suffix}`) },
      'settings list': { base: pick(`settings list${suffix}`), views: PHONES },
      'settings list with a warning': { base: pick(`settings list two codes left${suffix}`), views: PHONES },
      notifications: { base: pick(suffix ? 'notifications german' : 'notifications'), place: columns },
      security: { base: pick('security'), prepare: devices },
      users: { base: pick('users list'), prepare: people },
      question: {
        base: pick('apps switch off'),
        prepare: async (page) => {
          await mail(m)(page).dispatchEvent('click');
          await role('alertdialog')(page).waitFor();
        },
        place: sheet(role('alertdialog')),
      },
      form: {
        base: pick('users invite'),
        prepare: async (page) => {
          await people(page);
          await button(page, m.users_invite);
          await page.getByLabel(m.users_invite_emails).first().fill('jordan@example.com new@example.com broken@ ');
          await page.locator('#st-pk-fm-mail-b').waitFor();
        },
        place: sheet(role('dialog')),
      },
      'apps menu': {
        base: pick(`header start apps menu${suffix}`),
        views: DESKTOPS,
        long: '.desc',
        place: under(switcher, at('header .pop'), 14, 6),
      },
      'account menu': {
        base: pick(`header start account menu${suffix}`),
        long: '.desc',
        place: under(avatar, at('header .pop, .sheet'), 12, 0),
      },
      bell: {
        base: pick(`header start bell${suffix}`),
        views: DESKTOPS,
        long: '.desc',
        place: under(at('roedy-notification-bell .toggle'), at('roedy-notification-bell .pop'), 14, 6),
      },
      tooltip: tooltip(switcher),
      'tooltip at the edge': tooltip(avatar),
      search: {
        base: pick(`search results of the hub${suffix}`),
        long: '.desc',
        place: below(at('header .field'), at('header .pop'), 10),
      },
      toast: {
        base: pick('toast over a form'),
        prepare: async (page) => {
          await mail(m)(page).waitFor();
          await button(page, m.apps_add);
          await page.locator('#ap-slug:focus').waitFor();
          await page.locator('#ap-slug').fill('wiki');
          await page.locator('#ap-int').fill('http://wiki.internal:3000');
          await page.locator('#st-fm-ok').dispatchEvent('click');
          await page.locator('.toast').waitFor();
        },
        place: sheet(role('dialog')),
      },
      message: { base: failed(pick(`header start account menu${suffix}`)), long: '.desc' },
      'sign-in': { base: pick(`login password${suffix || ' (laptop)'}`), place: oneLine(at('.pk.link .ell')) },
      'sign-in by passkey': {
        base: pick('login passkey waiting'),
        prepare: async (page) => {
          await button(page, m.login_pk_button);
          await page.getByRole('button', { name: m.login_pk_wait, exact: true }).waitFor();
        },
      },
      'sign-in with a code': { base: pick(`login code two apps${suffix}`) },
      banner: {
        base: pick('banner on dark'),
        prepare: (page) => page.locator('.preview .name').waitFor(),
      },
      'no connection': { base: pick(suffix ? 'account no connection german' : 'appearance no connection') },
      'frame switcher': frame('switcher', 'roedy-app-switcher', '.toggle', 14, 6),
      'frame bell': frame('bell', 'roedy-notification-bell', '.toggle', 14, 6),
      'frame account menu': frame('account menu', 'roedy-account-menu', '.me', 12, 0),
      'frame message': { base: failed(pick(`frame account menu${suffix}`)), app: true },
    };
  };

  /** What gives way where there is less room than drawn, each where it has the least: in the `window`, or in the view. */
  const least = (m) => {
    const there = (text) => (page) => page.getByText(text, { exact: true }).first().waitFor();
    const [tablet, wider, table, phone, turned, typing] = [
      { width: 640, height: 900 },
      { width: 704, height: 1000 },
      // The first window in which the lists have the desktop's columns.
      { width: 760, height: 1000 },
      { width: 412, height: 915 },
      // A phone on its side, and one with its keyboard open.
      { width: 740, height: 360 },
      { width: 390, height: 420 },
    ];
    /** A question that asks for a word: its field has the focus. */
    const question = {
      base: pick('maintenance restore'),
      prepare: async (page) => {
        await there(m.mt_bk_now)(page);
        await button(page, new RegExp(`^${m.mt_bk_restore_label.replace('{at}', '.+')}$`));
        await page.locator('[role="alertdialog"] input:focus').waitFor();
      },
      place: inSight((page) => page.locator('[role="alertdialog"]').locator('button, input')),
    };
    /** One without a word, asked with the keyboard: Cancel has the focus, and shows with its ring. */
    const asked = {
      base: pick('maintenance confirm'),
      prepare: async (page) => {
        await there(m.mt_bk_now)(page);
        await page.getByRole('switch', { name: m.mt_switch, exact: true }).press('Space');
        await page.locator('[role="alertdialog"] button:focus-visible').waitFor();
      },
      place: inSight((page) => page.locator('[role="alertdialog"] button:focus-visible')),
    };
    const offline = {
      base: pick('account no connection german'),
      place: inSight((page) => page.getByRole('alertdialog').getByRole('button')),
    };
    /** The account menu of `id`, for a name and an address as long as they get. */
    const longest = (id, more) => {
      const base = pick(id);
      const name = 'Maximiliane Alexandra Beispiel-Mustermann';
      const user = { ...SESSION.user, name, email: 'maximiliane.beispiel-mustermann@mail.example.com' };
      return {
        base: { ...base, opts: { ...base.opts, 'GET session': { body: { ...SESSION, user } } } },
        views: ['narrow', 'small'],
        prepare: async (page) => {
          await control(name)(page).click();
          await page.locator('button.logout, roedy-account-menu .out').waitFor();
        },
        long: '.desc',
        ...more,
      };
    };
    const recent = pick('search recent (German)');
    const reports = 'Quartalsberichte und Statistikauswertung';
    const named = ({ slug, entries, ...app }) => ({
      slug,
      entries: entries.map((entry) => ({ ...entry, name: slug === 'mail' ? reports : entry.name })),
      ...app,
    });
    return {
      'segments across a row': { base: pick('appearance german'), views: PHONES },
      'buttons under their text': {
        base: pick('person invitation pending'),
        views: ['desktop'],
        prepare: there(m.users_link),
        place: wrapped(saying(m.users_link)),
      },
      'buttons under their text in a small window': {
        base: pick('maintenance off'),
        window: tablet,
        prepare: there(m.mt_bk_now),
        // The text of this one has room beside them, but hardly any.
        place: wrapped((page) => page.locator('.list .row').last()),
      },
      'a switch under its text': {
        base: pick('notifications push blocked'),
        views: PHONES,
        prepare: there(m.nt_push_denied),
        place: wrapped(saying(m.nt_push_denied)),
      },
      'bell of a phone': {
        base: pick('sheet bell'),
        views: PHONES,
        prepare: async (page) => {
          await button(page, m.nt_recent_open);
          await at('roedy-notification-bell .pop .row')(page).waitFor();
        },
        // Of this bell there is only the sheet: its button is hidden from everyone, not just transparent.
        place: async (page) => [
          ...(await sheet(at('roedy-notification-bell .pop'))(page)),
          ...((await page.locator('roedy-notification-bell .toggle').isVisible()) ? ['the bell shows its button'] : []),
        ],
      },
      'an address as the title': {
        base: pick('person invitation not sent'),
        views: PHONES,
        prepare: there(m.users_res_failed),
      },
      'failed load': { base: pick('notifications load failed'), views: PHONES, prepare: there(m.nt_load_failed) },
      'colours of the banner': { base: pick('banner off'), views: ['desktop'], prepare: there(m.bn_tone_accent) },
      'facts of an app': {
        base: pick('app waiting for pairing'),
        window: tablet,
        prepare: there(m.apps_sec_connection),
      },
      'an app’s newest version': { base: pick('app paired'), window: wider, prepare: there(m.apps_fact_latest) },
      'list of the apps': {
        base: pick('apps list'),
        window: table,
        prepare: (page) => page.locator('.upd').first().waitFor(),
        place: inside(at('.upd'), at('.nline')),
      },
      'columns of the users': { base: pick('users list'), window: table, prepare: there('Jordan Hale') },
      'list of the users': { base: pick('users list'), window: phone, prepare: there('Jordan Hale') },
      'unsaved changes': {
        base: pick('email password unsaved'),
        window: tablet,
        prepare: async (page) => {
          await page.locator('#ml-pass').fill('new-password');
          await page.locator('.dirty-words').waitFor();
        },
      },
      'typed search': {
        base: pick('search results of the hub (German)'),
        window: tablet,
        place: shown(at('header input')),
      },
      'search in an app with a long name': {
        base: {
          ...recent,
          opts: { ...recent.opts, 'GET apps': { body: { apps: recent.opts['GET apps'].body.apps.map(named) } } },
        },
        window: tablet,
        prepare: async (page) => {
          await at('header input')(page).click();
          await page.getByRole('radio', { name: reports, exact: true }).click();
        },
        place: inside(at('header .pop [role="radio"][aria-checked="true"]'), at('header .pop')),
      },
      'account menu with a long name': longest('header start account menu (German)'),
      'frame account menu with a long name': longest('frame account menu (German)', { app: true }),
      'a question on a phone on its side': { ...question, window: turned },
      'a question over the keyboard': { ...question, window: typing },
      // So low that its buttons scroll as well.
      'a question in the lowest window': { ...asked, window: { width: 740, height: 200 } },
      'a question in the lowest window of a phone': { ...asked, window: { width: 390, height: 240 } },
      'no connection on a phone on its side': { ...offline, window: turned },
      'no connection over the keyboard': { ...offline, window: typing },
      // The bar comes with the first letter, where the field is that it is typed into: at the window's bottom edge.
      'typed under the unsaved changes': {
        base: pick('maintenance off'),
        window: typing,
        prepare: async (page) => {
          const field = page.getByLabel(m.mt_msg_de, { exact: true });
          await field.focus();
          await field.evaluate((el) => {
            const main = el.closest('main');
            const below = el.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom;
            main.scrollTop += below / el.currentCSSZoom;
          });
          await page.keyboard.type('W');
          await page.locator('.dirty').waitFor();
        },
        place: inSight((page) => page.getByLabel(m.mt_msg_de, { exact: true })),
      },
    };
  };

  /** With "Medium", what has the least room in the smallest window of the desktop and on the narrowest phone. */
  const closest = (m) => {
    const [any, tight] = [states(m, ' (German)'), least(m)];
    const only = (view, { base, prepare, long, place }) => ({ base, prepare, long, place, views: [view] });
    return {
      'buttons under their text': only('desktop', tight['buttons under their text']),
      'typed search': only('slim', { ...tight['typed search'], long: '.desc' }),
      search: only('slim', any.search),
      'account menu': only('slim', any['account menu']),
      users: only('slim', any.users),
      apps: only('slim', tight['list of the apps']),
      'a person’s page': only('slim', { ...tight['buttons under their text'], place: undefined }),
      'facts of an app': only('slim', tight['facts of an app']),
      bell: only('tiny', tight['bell of a phone']),
      'frame bell': { ...any['frame bell'], views: ['tiny'], place: sheet(at('roedy-notification-bell .pop')) },
      inbox: only('tiny', any.inbox),
      notifications: only('tiny', any.notifications),
      'a switch under its text': only('tiny', tight['a switch under its text']),
      'segments across a row': only('tiny', tight['segments across a row']),
      'an address as the title': only('tiny', tight['an address as the title']),
      'sign-in with a code': only('tiny', any['sign-in with a code']),
    };
  };

  /** The state with the font size `size`, looked over once it is there. */
  const sized = (size, language, name, { base, window, views, prepare = base.prepare, app, long, place }) => {
    const kept = { theme: 'system', language, font_size: size, animations: true };
    const { settings } = base.opts['GET settings'].body;
    return {
      ...base,
      id: `font size ${size} ${name}`,
      views: (views ?? (window ? [window.width < 640 ? 'mobile' : 'narrow'] : ALL)).filter(
        (view) => size !== 'small' || view === 'desktop' || view === 'mobile',
      ),
      opts: {
        ...base.opts,
        'GET settings': { body: { version: 1, settings: { ...settings, lang: language, font_size: size } } },
      },
      // The pages without sign-in take it from the browser.
      before: async (page) => {
        if (window) await page.setViewportSize(window);
        await base.before?.(page);
        await page.addInitScript((prefs) => localStorage.setItem('roedy.hub.prefs', prefs), JSON.stringify(kept));
      },
      prepare: async (page) => {
        // As an app without the tokens does it, see the contract.
        if (app) await page.evaluate((zoom) => (document.body.style.zoom = zoom), ZOOM[size]);
        await prepare?.(page);
        // A menu, a sheet and a tooltip come with a short motion.
        await page.waitForTimeout(400);
        const found = await page.evaluate(broken, { zoom: ZOOM[size], long });
        if (place) found.push(...(await place(page, ZOOM[size])));
        if (found.length) throw new Error(`font-size.mjs: ${found.join('; ')}`);
      },
    };
  };

  /** Chosen on Appearance: the page grows around the choice, which stays under the pointer and keeps the focus. */
  const chosen = {
    ...pick('appearance saved'),
    id: 'font size chosen',
    views: ALL,
    prepare: async (page) => {
      const large = page.getByRole('radio', { name: 'Large', exact: true }).first();
      await large.scrollIntoViewIfNeeded();
      const before = await rect(large);
      await large.click();
      await page.getByRole('status').filter({ hasText: 'Saved' }).first().waitFor();
      const [after, focused, end] = [
        await rect(large),
        await large.evaluate((el) => el === document.activeElement),
        await page.locator('main').evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1),
      ];
      const found = await page.evaluate(broken, { zoom: ZOOM.large });
      if (!focused) found.push('the choice lost the focus');
      // Only as far as the page scrolls.
      if (!end) found.push(...beside('the choice', [after.top - before.top]));
      if (found.length) throw new Error(`font-size.mjs: ${found.join('; ')}`);
    },
  };

  /** Not saved, it goes back: the page is where it was, also at its end, which is further up with a smaller font. */
  const failed = {
    ...pick('appearance save failed'),
    id: 'font size not saved',
    views: ['mobile', 'small'],
    prepare: async (page) => {
      const small = page.getByRole('radio', { name: 'Small', exact: true }).first();
      await small.waitFor();
      const main = page.locator('main');
      const before = await main.evaluate((el) => ((el.scrollTop = el.scrollHeight), el.scrollTop));
      // "Small" shows only until the server answers.
      const zooms = await page.evaluateHandle(() => {
        const seen = [];
        const look = new MutationObserver(() => seen.push(document.body.currentCSSZoom));
        look.observe(document.documentElement, { attributes: true });
        return seen;
      });
      await small.click();
      await page.locator('.toast[role="alert"]').first().waitFor();
      await page.getByRole('radio', { name: 'Medium', exact: true, checked: true }).first().waitFor();
      const found = await page.evaluate(broken, { zoom: 1 });
      const [zoom] = await zooms.jsonValue();
      if (!(Math.abs(zoom - ZOOM.small) < 0.001)) found.push(`"Small" zooms the page by ${zoom}`);
      found.push(...beside('the page', [(await main.evaluate((el) => el.scrollTop)) - before]));
      if (!before) found.push('the page does not scroll');
      if (found.length) throw new Error(`font-size.mjs: ${found.join('; ')}`);
    },
  };

  return [
    ...Object.entries(states(de, ' (German)')).map(([name, state]) => sized('large', 'de', name, state)),
    ...Object.entries(least(de)).map(([name, state]) => sized('large', 'de', name, state)),
    ...Object.entries(closest(de)).map(([name, state]) => sized('medium', 'de', name, state)),
    ...Object.entries(states(en, '')).map(([name, state]) => sized('small', 'en', name, state)),
    chosen,
    failed,
  ];
};
