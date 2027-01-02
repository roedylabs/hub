// The pages of the made-up instance's apps: Mail, Calendar and Contacts as Roedy Webmail will bring them, drawn with the
// design tokens. Only their content is a drawing. What the hub adds to every app is real: the notice bar, the bell, the
// app switcher and the account menu come from the frame (`/api/v1/frame.js`), included as docs/app-contract.md § 5.5 says.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const root = new URL('../../', import.meta.url);
const ui = createRequire(new URL('packages/ui/package.json', root));
const tabler = createRequire(ui.resolve('@tabler/icons-svelte-runes/icons/mail'));
const web = createRequire(new URL('apps/web/package.json', root));
export const TOKENS = readFileSync(new URL('packages/tokens/tokens.css', root), 'utf8');

/** A Tabler icon by its name (`inbox`, `filled/star`), as large as the text around it. */
const ti = (name) => {
  const path = tabler.resolve(`@tabler/icons/${name.includes('/') ? name : `outline/${name}`}.svg`);
  const file = readFileSync(path, 'utf8');
  return file.slice(file.indexOf('<svg')).replace(/width="24"\s+height="24"/, 'width="1em" height="1em"');
};

/** The web app's fonts, as its build names them. */
export const FONTS = (() => {
  const assets = new URL('apps/web/build/_hub/immutable/assets/', root);
  const file = (start) => readdirSync(assets).find((name) => name.startsWith(start) && name.endsWith('.woff2'));
  const face = (family, start, weight) =>
    `@font-face{font-family:${family};src:url(/_hub/immutable/assets/${file(start)});font-weight:${weight}}`;
  return (
    face("'Nunito Sans Variable'", 'nunito-sans-latin-opsz-normal', '200 1000') +
    face("'Young Serif'", 'young-serif-latin-400-normal', 400)
  );
})();

/* The logos Roedy Webmail and its entries will have, each a mark on a plate in the app's colour. The hub ships none of
   them: an app brings its own (docs/app-contract.md § 8). */
/** An image cannot use the page's fonts: the calendar's date brings its own. */
const serif = () =>
  readFileSync(web.resolve('@fontsource/young-serif/files/young-serif-latin-400-normal.woff2')).toString('base64');

const LOGOS = {
  webmail: {
    plate: '#f097ad',
    ink: '#4a0f20',
    mark: `<circle class="back" cx="31" cy="17" r="11.5"/>
      <path class="cut" stroke-width="2.2" d="M19.5 17h23"/>
      <ellipse class="cut" stroke-width="2.2" cx="31" cy="17" rx="5" ry="11.5"/>
      <path class="front" d="M10 20h22a4 4 0 0 1 4 4v13a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V24a4 4 0 0 1 4-4z"/>
      <path class="cut" stroke-width="2.8" d="M8.5 23.5 21 32.5 33.5 23.5"/>`,
  },
  mail: {
    plate: '#64c9c6',
    ink: '#032e2e',
    mark: `<path class="back" d="M18 6h20a4 4 0 0 1 4 4v15a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z"/>
      <path class="front" d="M10 17h22a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V21a4 4 0 0 1 4-4z"/>
      <path class="cut" stroke-width="2.8" d="M8.5 20 21 29.5 33.5 20"/>`,
  },
  calendar: {
    plate: '#94c48d',
    ink: '#13300f',
    mark: `<path class="back" d="M20 6h18a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z"/>
      <path class="front" d="M10 15h20a4 4 0 0 1 4 4v17a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V19a4 4 0 0 1 4-4z"/>
      <path class="cut" stroke-width="7" d="M14 11.5v6M26 11.5v6"/>
      <path class="line" stroke-width="3.4" d="M14 11.5v6M26 11.5v6"/>
      <text x="20" y="34.5">31</text>`,
    serif: true,
  },
  contacts: {
    plate: '#82bbec',
    ink: '#0b2a47',
    mark: `<path class="back" d="M31 8.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM21 33c0-6.5 4.5-10.5 10-10.5S41 26.5 41 33z"/>
      <path class="front" d="M7 40c0-7.5 5.4-12 12-12s12 4.5 12 12z"/>
      <path class="front" d="M19 11.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13z"/>`,
  },
};

/** The icon of an app or entry as a complete SVG. */
export function appIcon(id) {
  const { plate, ink, mark, serif: dated } = LOGOS[id];
  const font = dated ? `@font-face{font-family:Serif;src:url(data:font/woff2;base64,${serif()})}` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><style>${font}
    .back,.front{fill:${ink}}.back{opacity:.55}
    .front{stroke:${plate};stroke-width:3;stroke-linejoin:round;paint-order:stroke}
    .cut,.line{fill:none;stroke:${plate};stroke-linecap:round;stroke-linejoin:round}.line{stroke:${ink}}
    text{font:17px Serif;letter-spacing:-.5px;text-anchor:middle;fill:${plate}}</style>
    <rect width="48" height="48" rx="16" fill="${plate}"/><g transform="translate(8.64 8.64) scale(.64)">${mark}</g></svg>`;
}

const STYLE = `
  *{box-sizing:border-box;margin:0}
  html,body{height:100%}
  body{display:flex;flex-direction:column;background:var(--cnv);color:var(--fg);font:15px/1.4 var(--font-sans);overflow:hidden}
  svg{display:block}
  header{display:flex;align-items:center;gap:16px;height:76px;padding:0 20px 0 16px;flex-shrink:0}
  .start,.end{flex:1 1 0;display:flex;align-items:center;min-width:max-content}.start{padding-right:18px}
  .end{justify-content:flex-end;gap:10px}
  .menu{width:44px;height:44px;display:grid;place-items:center;font-size:21px;color:var(--mfg);margin-right:10px}
  .logo{width:40px;height:40px;border-radius:14px;overflow:hidden;transform:rotate(-4deg);box-shadow:var(--sh1)}
  .name{font:21px/1.3 var(--font-serif);margin-left:12px}
  .search{flex:0 1 640px;display:flex;align-items:center;gap:13px;height:48px;padding:0 20px;border-radius:99px;
    background:var(--surface);border:1px solid var(--bd);box-shadow:var(--sh1);color:var(--mfg);font-size:15px}
  .search svg:first-child{font-size:20px}.search svg:last-child{font-size:20px;margin-left:auto}
  .tools{display:flex;gap:2px;padding:4px;border-radius:99px;background:var(--surface);border:1px solid var(--bd);box-shadow:var(--sh1)}
  .page{flex:1;display:flex;min-height:0;gap:14px;padding:0 16px 16px}
  nav{width:240px;flex-shrink:0;display:flex;flex-direction:column;gap:3px;padding-top:4px}
  nav .new{display:flex;align-items:center;gap:13px;height:50px;padding:6px;border-radius:18px;margin-bottom:12px;
    background:var(--ink);color:var(--inkfg);font-weight:800;box-shadow:var(--sh-ink)}
  nav .item{display:flex;align-items:center;gap:13px;height:44px;padding:6px;border-radius:16px;color:var(--mfg);font-weight:600}
  nav .item.on{background:var(--surface);color:var(--fg);font-weight:800;box-shadow:var(--sh1)}
  nav i{width:32px;height:32px;display:grid;place-items:center;font-size:19px}
  nav .new i{width:38px;height:38px}
  nav .new i,nav .on i,.tab.on i{background:var(--acc);color:var(--accink);border-radius:11px;transform:rotate(-4deg)}
  nav b{margin:0 8px 0 auto;font-size:12.5px;font-weight:700}
  main{flex:1;min-width:0;padding:26px 30px 0;border-radius:32px;background:var(--surface);box-shadow:var(--sh2);overflow:hidden}
  .head{display:flex;align-items:baseline;gap:14px;margin-bottom:16px}
  h1{font:400 30px/1.2 var(--font-serif)}.head span{color:var(--mfg);font-weight:600;font-size:13.5px}
  .chips{display:flex;align-self:center;margin-left:auto;padding:4px;border-radius:99px;background:var(--surface2);font-size:13px;font-weight:700;color:var(--mfg)}
  .chips em{font-style:normal;padding:6px 14px;border-radius:99px}.chips .on{background:var(--surface);color:var(--fg);box-shadow:var(--sh1)}
  .list{padding:6px;border-radius:26px;background:var(--surface2);display:flex;flex-direction:column;gap:3px}
  .row{display:flex;gap:14px;align-items:center;padding:11px 14px;border-radius:22px}
  .row.new{background:var(--surface);box-shadow:var(--sh1)}
  .avatar{width:42px;height:42px;border-radius:14px;display:grid;place-items:center;font-weight:800;font-size:14px;flex-shrink:0}
  .text{flex:1;min-width:0;display:grid;gap:1px}.text p{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--mfg);font-size:14px}
  .text b{font-weight:600}.text p b{color:var(--fg)}.new .text b{font-weight:800}
  .side{text-align:right;font-size:12.5px;color:var(--mfg);display:grid;justify-items:end;gap:5px}.new .side{color:var(--fg);font-weight:800}
  .side svg{font-size:15px;color:var(--star)}
  .week{display:grid;grid-template:auto 1fr/44px repeat(5,1fr);height:100%;font-size:12.5px}
  .week .day{text-align:center;padding-bottom:10px;color:var(--mfg);font-weight:700}
  .week .day b{display:grid;place-items:center;width:34px;height:34px;margin:3px auto 0;border-radius:12px;font:18px var(--font-serif);color:var(--fg)}
  .week .today b{background:var(--acc);color:var(--accink);transform:rotate(-4deg)}
  .hours,.col{position:relative;border-top:1px solid var(--bd)}.col{border-left:1px solid var(--bd);
    background:repeating-linear-gradient(var(--surface),var(--surface) 57px,var(--bd) 57px,var(--bd) 58px)}
  .hours span{position:absolute;right:10px;transform:translateY(-50%);color:var(--mfg);font-size:11.5px}
  .event{position:absolute;left:4px;right:4px;padding:6px 9px;border-radius:12px;font-weight:800;line-height:1.25;overflow:hidden}
  .event small{display:block;font-size:11px;font-weight:600;opacity:.85}
  .people{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
  .people .row{background:var(--surface2);padding:14px}
  .tabs{display:none}
  .earlier .row:first-child{display:none}
  @media (width < 1000px){
    nav{width:50px}nav .new,nav .item{width:50px;font-size:0;gap:0}nav .item{padding:9px}nav b{display:none}
  }
  @media (width < 640px){
    body{padding-top:env(safe-area-inset-top)}header{height:60px;gap:8px;padding:0 14px 0 16px}
    .menu,.search,nav,roedy-app-switcher::part(button){display:none}
    .logo{width:38px;height:38px;border-radius:13px}.name{font-size:20px;margin-left:11px}
    .page{padding:6px 12px 0}main{padding:20px 12px 0;border-radius:30px}
    .head{padding:0 6px}h1{font-size:26px}.chips{display:none}
    .people{grid-template-columns:1fr}
    .week{grid-template-columns:38px repeat(3,1fr)}.week>:is(.d1,.d2){display:none}
    .tabs{display:flex;height:72px;flex-shrink:0;padding-top:6px}
    .tab{flex:1;display:grid;justify-items:center;align-content:start;gap:5px;font-size:11.5px;font-weight:600;color:var(--mfg)}
    .tab i{width:48px;height:34px;display:grid;place-items:center;font-size:21px}.tab.on{color:var(--fg);font-weight:800}
    .tools{border-radius:99px;padding:1px}
  }
`;

const avatar = (initials, tone) =>
  `<span class="avatar" style="background:var(--${tone});color:var(--${tone}-ink)">${initials}</span>`;
const head = (title, note, chips = []) =>
  `<div class="head"><h1>${title}</h1><span>${note}</span>${
    chips.length
      ? `<div class="chips">${chips.map((c, i) => `<em${i ? '' : ' class="on"'}>${c}</em>`).join('')}</div>`
      : ''
  }</div>`;

const MAILS = [
  [
    'JH',
    'sage',
    'Jordan Hale',
    'Quarterly figures',
    'Hi Alex, the numbers for the third quarter are in. Have a look.',
    '09:39',
    true,
  ],
  [
    'SR',
    'rose',
    'Sam Rivera',
    'Design review tomorrow',
    'I moved it to 10:00 so that everyone can make it.',
    '09:12',
    true,
    true,
  ],
  [
    'TB',
    'lavender',
    'Taylor Brooks',
    'Lunch on Friday?',
    'There is a new place around the corner. Shall we try it?',
    '08:47',
    true,
  ],
  ['RP', 'sky', 'Robin Park', 'Re: Floor plan', 'Thank you, that works for us. I’ll tell the others.', '08:05'],
  [
    'CM',
    'honey',
    'Casey Morgan',
    'Photos from the workshop',
    'Here are the best ones, the rest is in the folder.',
    '07:30',
    false,
    true,
  ],
  ['JH', 'sage', 'Jordan Hale', 'Agenda for Monday', 'Three topics so far. Add yours by Friday noon.', 'Wed'],
  ['BC', 'rose', 'Book club', 'December pick', 'We voted: our next meeting is on December 17 at 19:00.', 'Wed'],
];
const EVENTS = [
  ['d1', 0, 58, 'sage', 'Team meeting', '09:00–10:00'],
  ['d2', 116, 87, 'sky', 'Workshop', '11:00–12:30'],
  ['d3', 29, 43, 'honey', 'Call with Sam', '09:30–10:15'],
  ['d4', 87, 116, 'lavender', 'Quarterly planning', '10:30–12:30'],
  ['d5', 58, 58, 'sage', 'Design review', '10:00–11:00'],
  ['d5', 174, 58, 'rose', 'Lunch with Taylor', '12:00–13:00'],
  ['d3', 203, 87, 'sky', 'Focus time', '12:30–14:00'],
];
const PEOPLE = [
  ['CM', 'honey', 'Casey Morgan', 'casey@example.com'],
  ['JH', 'sage', 'Jordan Hale', 'jordan@example.com'],
  ['RP', 'sky', 'Robin Park', 'robin@example.com'],
  ['SR', 'rose', 'Sam Rivera', 'sam@example.com'],
  ['TB', 'lavender', 'Taylor Brooks', 'taylor@example.com'],
  ['QA', 'apricot', 'Quinn Ashby', 'quinn@example.com'],
  ['MV', 'sage', 'Morgan Vance', 'morgan@example.com'],
  ['DL', 'sky', 'Drew Lindqvist', 'drew@example.com'],
];

const APPS = {
  mail: {
    name: 'Roedy Mail',
    search: 'Search mail …',
    create: ['pencil-plus', 'New email'],
    items: [
      ['inbox', 'Inbox', 3],
      ['send', 'Sent'],
      ['file-pencil', 'Drafts', 1],
      ['clock', 'Scheduled'],
      ['archive', 'Archive'],
      ['trash', 'Trash'],
    ],
    content: () =>
      head('Inbox', '48 messages', ['All', 'Unread', 'Flagged']) +
      `<div class="list">${MAILS.map(
        ([initials, tone, who, subject, text, time, unread, star]) =>
          `<div class="row${unread ? ' new' : ''}">${avatar(initials, tone)}<div class="text"><b>${who}</b><p><b>${subject}</b> – ${text}</p></div>
          <div class="side">${time}${star ? ti('filled/star') : ''}</div></div>`,
      ).join('')}</div>`,
  },
  calendar: {
    name: 'Roedy Calendar',
    search: 'Search events …',
    create: ['calendar-plus', 'New event'],
    items: [
      ['calendar-week', 'Week'],
      ['calendar-month', 'Month'],
      ['list', 'Agenda'],
      ['users', 'Shared'],
      ['bell', 'Reminders'],
    ],
    content: () =>
      head('December 2026', 'Week 49', ['Week', 'Month', 'Agenda']) +
      `<div class="week"><span></span>${['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
        .map(
          (day, i) => `<div class="day d${i + 1}${i === 3 ? ' today' : ''}">${day}<b>${30 + i > 30 ? i : 30}</b></div>`,
        )
        .join(
          '',
        )}<div class="hours">${[9, 10, 11, 12, 13, 14, 15].map((h, i) => `<span style="top:${i * 58}px">${i ? `${h}:00` : ''}</span>`).join('')}</div>${[
        1, 2, 3, 4, 5,
      ]
        .map(
          (d) =>
            `<div class="col d${d}">${EVENTS.filter(([day]) => day === `d${d}`)
              .map(
                ([, top, height, tone, title, time]) =>
                  `<div class="event" style="top:${top + 2}px;height:${height - 4}px;background:var(--${tone});color:var(--${tone}-ink)">${title}<small>${time}</small></div>`,
              )
              .join('')}</div>`,
        )
        .join('')}</div>`,
  },
  contacts: {
    name: 'Roedy Contacts',
    search: 'Search contacts …',
    create: ['user-plus', 'New contact'],
    items: [
      ['address-book', 'All contacts', 42],
      ['star', 'Favorites', 6],
      ['building', 'Organizations'],
      ['tags', 'Groups'],
      ['trash', 'Trash'],
    ],
    content: () =>
      head('All contacts', '42 people') +
      `<div class="people">${PEOPLE.map(
        ([initials, tone, name, mail]) =>
          `<div class="row">${avatar(initials, tone)}<div class="text"><b>${name}</b><p>${mail}</p></div></div>`,
      ).join('')}</div>`,
  },
};

/** The page of an app at `/webmail/<id>`. */
export function appPage(id) {
  const { name, search, create, items, content } = APPS[id];
  const { plate, ink } = LOGOS[id];
  const item = ([icon, label, count], i) =>
    `<div class="item${i ? '' : ' on'}"><i>${ti(icon)}</i>${label}${count ? `<b>${count}</b>` : ''}</div>`;
  const tabs = [items[0], ['search', 'Search'], [create[0], 'New'], ['grid-dots', 'Apps']];
  return `<!doctype html><html lang="en" data-mode="system"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>${name}</title><style>${TOKENS}${FONTS}:root{--acc:${plate};--accink:${ink}}${STYLE}</style>
    <script type="module" src="/api/v1/frame.js"></script></head><body>
    <roedy-notice-bar></roedy-notice-bar>
    <header><div class="start"><span class="menu">${ti('menu-2')}</span><span class="logo">${appIcon(id)}</span><span class="name">${name}</span></div>
      <div class="search">${ti('search')}${search}${ti('adjustments-horizontal')}</div>
      <div class="end"><div class="tools"><roedy-notification-bell></roedy-notification-bell><roedy-app-switcher></roedy-app-switcher></div>
      <roedy-account-menu></roedy-account-menu></div></header>
    <div class="page"><nav><div class="new"><i>${ti(create[0])}</i>${create[1]}</div>${items.map(item).join('')}</nav>
      <main>${content()}</main></div>
    <div class="tabs">${tabs.map(([icon, label], i) => `<div class="tab${i ? '' : ' on'}"${i === 3 ? ` onclick="document.querySelector('roedy-app-switcher').show()"` : ''}><i>${ti(icon)}</i>${label}</div>`).join('')}</div>
    </body></html>`;
}

export const PAGES = Object.fromEntries(Object.keys(APPS).map((id) => [`/webmail/${id}`, appPage(id)]));
