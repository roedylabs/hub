/**
 * Roedy design tokens: colours, accents, fonts, sizes, radii, layers and
 * motion as TypeScript constants and CSS custom properties. `tokens.css` is
 * generated from them (`pnpm --filter @roedy/tokens build`).
 */

export type ModeName = 'light' | 'dark';
export type CssVars = Readonly<Record<`--${string}`, string>>;

/**
 * Shadows under what sits on `--ink`, the same in light and dark: the ink
 * buttons (a dialog's main button, the error page), the softer one of a
 * sidebar's main button, the tooltip's bubble and the toast's pill.
 */
export const INK_SHADOWS = {
  '--sh-ink': '0 10px 24px -10px rgba(43,34,28,0.5)',
  '--sh-ink-soft': '0 10px 24px -12px rgba(43,34,28,0.55)',
  '--sh-tip': '0 10px 24px -10px rgba(43,34,28,0.55)',
  '--sh-toast': '0 20px 40px -12px rgba(43,34,28,0.5)',
} as const satisfies CssVars;

/**
 * A bottom sheet on the phone, the same in light and dark (Roedy Webmail's): `--sheet-sh` a hairline along its
 * top edge, its shadow upward and its own colour carried on below it, so that springing back or a pull upward
 * never opens a gap at the screen's edge; `--grab` its grab handle. Both follow the mode's `--fg` and `--pop`.
 */
export const SHEET_VARS = {
  '--sheet-sh':
    '0 -1px 0 color-mix(in oklab, var(--fg) 9%, transparent), 0 -14px 44px -18px rgba(18,10,4,0.42), 0 60px 0 60px var(--pop)',
  '--grab': 'color-mix(in oklab, var(--fg) 26%, transparent)',
} as const satisfies CssVars;

/** Colour modes. */
export const MODES = {
  light: {
    '--cnv': '#f3eee7',
    '--surface': '#fffdfa',
    '--surface2': '#f8f3ec',
    '--sunken': '#efe7dc',
    '--pop': '#fffdfa',
    '--bd': 'rgba(70,45,20,0.09)',
    '--bdhi': 'rgba(70,45,20,0.17)',
    '--fg': '#2b221c',
    '--mfg': '#74665a',
    '--dim': '#918375',
    '--ink': '#2b221c',
    '--inkfg': '#fffaf3',
    '--hov': 'rgba(70,45,20,0.055)',
    '--scrim': 'rgba(43,34,28,0.26)',
    '--danger': '#b3412e',
    '--warn': '#9a5d0a',
    '--star': '#a77000',
    '--okfg': '#3a7a41',
    /** The "online" dot on the avatar, always with a ring; fixed, never the status on its own. */
    '--online': '#5fbf73',
    /** Border of a field in error: 3.3:1 on --surface. */
    '--err': '#d9677e',
    /** Error text (sign-out, messages under fields): 6.6:1 on --surface. */
    '--errfg': '#a3344a',
    /** Soft error ground (tiles, banners, the danger button's soft tone): the rose over the surface. */
    '--errsoft': 'color-mix(in oklab, #f097ad 24%, #fffdfa)',
    /** The knob of a switch and its shadow. */
    '--knob': '#ffffff',
    '--sh-knob': '0 2px 4px rgba(60,35,10,0.25)',
    '--sh1': '0 1px 2px rgba(60,35,10,0.06), 0 4px 12px -2px rgba(60,35,10,0.07)',
    '--sh2': '0 2px 4px rgba(60,35,10,0.04), 0 24px 56px -16px rgba(60,35,10,0.2)',
    '--sh3': '0 2px 6px rgba(60,35,10,0.06), 0 40px 90px -24px rgba(60,35,10,0.38)',
    '--sh-edge': 'inset 0 -3px 0 rgba(0,0,0,0.08)',
    ...INK_SHADOWS,
    ...SHEET_VARS,
  },
  dark: {
    '--cnv': '#181411',
    '--surface': '#221d19',
    '--surface2': '#2a241f',
    '--sunken': '#141110',
    '--pop': '#322b25',
    '--bd': 'rgba(255,240,220,0.07)',
    '--bdhi': 'rgba(255,240,220,0.14)',
    '--fg': '#f4ece2',
    '--mfg': '#b3a597',
    '--dim': '#807366',
    '--ink': '#f4ece2',
    '--inkfg': '#221d19',
    '--hov': 'rgba(255,240,220,0.055)',
    '--scrim': 'rgba(0,0,0,0.45)',
    '--danger': '#f0a594',
    '--warn': '#eec27c',
    '--star': '#e3a93a',
    '--okfg': '#94c48d',
    '--online': '#5fbf73',
    '--err': '#e08a9c',
    '--errfg': '#f5abb9',
    '--errsoft': 'color-mix(in oklab, #f097ad 18%, #221d19)',
    '--knob': '#ffffff',
    '--sh-knob': '0 2px 4px rgba(60,35,10,0.25)',
    '--sh1': '0 1px 2px rgba(0,0,0,0.3), 0 4px 12px -2px rgba(0,0,0,0.25)',
    '--sh2': '0 2px 4px rgba(0,0,0,0.25), 0 24px 56px -16px rgba(0,0,0,0.55)',
    '--sh3': '0 2px 6px rgba(0,0,0,0.3), 0 40px 90px -24px rgba(0,0,0,0.7)',
    '--sh-edge': 'inset 0 -3px 0 rgba(0,0,0,0.08)',
    ...INK_SHADOWS,
    ...SHEET_VARS,
  },
} as const satisfies Record<ModeName, CssVars>;

/**
 * The palette by name, the same in light and dark: `--<name>` is the fill,
 * `--<name>-ink` the text on it (tiles of the settings' cards, avatar colours, the plates of the logos).
 */
export const PALETTE = {
  apricot: ['#f5a06e', '#3a1b06'],
  sage: ['#94c48d', '#13300f'],
  lavender: ['#b0a2f2', '#21134d'],
  sky: ['#82bbec', '#0b2a47'],
  rose: ['#f097ad', '#4a0f20'],
  honey: ['#f2c46b', '#3d2a00'],
  teal: ['#64c9c6', '#032e2e'],
  orchid: ['#da98d9', '#3d103e'],
} as const;
export type PaletteName = keyof typeof PALETTE;

const accent = <Name extends PaletteName>(name: Name) => ({ base: PALETTE[name][0], ink: PALETTE[name][1] });

/**
 * Accent colours, each a colour of the palette: `base` becomes `--acc`, `ink` becomes `--accink`; the tones a mode
 * derives from the accent (`derivedAccentVars()`) follow it.
 */
export const ACCENTS = {
  apricot: accent('apricot'),
  sage: accent('sage'),
  lavender: accent('lavender'),
  sky: accent('sky'),
  rose: accent('rose'),
  teal: accent('teal'),
  orchid: accent('orchid'),
} as const;
export type AccentName = keyof typeof ACCENTS;

/**
 * The colour of each app, fixed and the same for everyone: its accent (`data-accent`) and the plate of its logo
 * (`APP_ICONS`). No colour is used twice.
 */
export const APP_COLORS = {
  hub: 'apricot',
  account: 'orchid',
  admin: 'lavender',
  mail: 'teal',
  calendar: 'sage',
  contacts: 'sky',
} as const satisfies Record<string, AccentName>;
export type AppColorName = keyof typeof APP_COLORS;

/**
 * A shape of a logo's mark, a path on a 48 × 48 grid, by its layer: `back` is the ink at 55 %, `fill` the full ink,
 * `front` the full ink with a rim in the plate's colour that sets it off from what lies behind it, `outline` that
 * rim alone (3 wide), `cut` a shape in the plate's colour cut into the ink, `line` a stroke in the plate's colour
 * with round ends, `width` wide.
 */
export interface AppIconShape {
  layer: 'back' | 'fill' | 'front' | 'outline' | 'cut' | 'line';
  d: string;
  width?: number;
}

/**
 * The Roedy logos: a plate in the product's colour (`plate`, a colour of the palette; the ink on it for the mark)
 * with a mark in two layers, drawn in the order given. The plate of an app that has a colour is that colour
 * (`APP_COLORS`); Roedy Home and Roedy Webmail, which are not apps with an accent of their own, name theirs here.
 * `AppIcon` of `@roedy/ui` and the hub's frame draw them.
 */
export const APP_ICONS = {
  /** Roedy Hub, on apricot: four app tiles, the first in full ink. */
  hub: {
    plate: APP_COLORS.hub,
    mark: [
      {
        layer: 'fill',
        d: 'M10.5 6h7a4.5 4.5 0 0 1 4.5 4.5v7a4.5 4.5 0 0 1-4.5 4.5h-7a4.5 4.5 0 0 1-4.5-4.5v-7a4.5 4.5 0 0 1 4.5-4.5z',
      },
      {
        layer: 'back',
        d: 'M30.5 6h7a4.5 4.5 0 0 1 4.5 4.5v7a4.5 4.5 0 0 1-4.5 4.5h-7a4.5 4.5 0 0 1-4.5-4.5v-7a4.5 4.5 0 0 1 4.5-4.5z',
      },
      {
        layer: 'back',
        d: 'M10.5 26h7a4.5 4.5 0 0 1 4.5 4.5v7a4.5 4.5 0 0 1-4.5 4.5h-7a4.5 4.5 0 0 1-4.5-4.5v-7a4.5 4.5 0 0 1 4.5-4.5z',
      },
      {
        layer: 'back',
        d: 'M30.5 26h7a4.5 4.5 0 0 1 4.5 4.5v7a4.5 4.5 0 0 1-4.5 4.5h-7a4.5 4.5 0 0 1-4.5-4.5v-7a4.5 4.5 0 0 1 4.5-4.5z',
      },
    ],
  },
  /** Roedy Home, on honey: a house with its door in front of the sun. The name is kept for a later app. */
  home: {
    plate: 'honey',
    mark: [
      { layer: 'back', d: 'M32 5.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19z' },
      {
        layer: 'front',
        d: 'M9 41h22a4 4 0 0 0 4-4V26.6a4 4 0 0 0-1.5-3.1L22.5 14.1a4 4 0 0 0-5 0L6.5 23.5A4 4 0 0 0 5 26.6V37a4 4 0 0 0 4 4z',
      },
      { layer: 'cut', d: 'M16.2 41v-7.5a3.8 3.8 0 0 1 7.6 0V41z' },
    ],
  },
  /** Roedy Account, on orchid: a person in front of a card. */
  account: {
    plate: APP_COLORS.account,
    mark: [
      { layer: 'back', d: 'M19 7h19a4 4 0 0 1 4 4v17a4 4 0 0 1-4 4H19a4 4 0 0 1-4-4V11a4 4 0 0 1 4-4z' },
      { layer: 'line', d: 'M31 15h6.5M31 21.5h4.5', width: 2.8 },
      {
        layer: 'outline',
        d: 'M7 41c0-7.5 5.4-12 12-12s12 4.5 12 12M19 12.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13z',
      },
      { layer: 'fill', d: 'M7 41c0-7.5 5.4-12 12-12s12 4.5 12 12z' },
      { layer: 'fill', d: 'M19 12.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13z' },
    ],
  },
  /** Roedy Admin, on lavender: a shield with a tick in front of three tiles. */
  admin: {
    plate: APP_COLORS.admin,
    mark: [
      { layer: 'back', d: 'M23 6h4a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z' },
      { layer: 'back', d: 'M35 6h4a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z' },
      { layer: 'back', d: 'M35 18h4a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3v-4a3 3 0 0 1 3-3z' },
      {
        layer: 'front',
        d: 'M19 14.5l10.2 3.6a2.6 2.6 0 0 1 1.8 2.5v6.6c0 6.6-4.6 11.2-12 13.8-7.4-2.6-12-7.2-12-13.8v-6.6a2.6 2.6 0 0 1 1.8-2.5z',
      },
      { layer: 'line', d: 'M13.6 27.6l3.9 3.9 7-8', width: 3 },
    ],
  },
  /** Roedy Webmail, on rose: an envelope in front of a globe. */
  webmail: {
    plate: 'rose',
    mark: [
      { layer: 'back', d: 'M31 5.5a11.5 11.5 0 1 1 0 23 11.5 11.5 0 0 1 0-23z' },
      // The globe's equator and meridian. The equator ends on the globe's edge, where a round end shows as little
      // as a flat one: plate on plate.
      { layer: 'line', d: 'M19.5 17h23', width: 2.2 },
      { layer: 'line', d: 'M26 17a5 11.5 0 1 0 10 0 5 11.5 0 1 0-10 0z', width: 2.2 },
      { layer: 'front', d: 'M10 20h22a4 4 0 0 1 4 4v13a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V24a4 4 0 0 1 4-4z' },
      { layer: 'line', d: 'M8.5 23.5 21 32.5 33.5 23.5', width: 2.8 },
    ],
  },
} as const satisfies Record<string, { plate: PaletteName; mark: readonly AppIconShape[] }>;
export type AppIconName = keyof typeof APP_ICONS;

/** The accent where nothing names another: the hub's apricot. */
export const DEFAULT_ACCENT: AccentName = 'apricot';

/** Mode without a stored setting. */
export const DEFAULT_MODE: ModeName = 'dark';

/** Colours for accounts and tags: name, fill, text. */
export const MA_COLORS = [
  ['apricot', '#f5a06e', '#3a1b06'],
  ['sage', '#94c48d', '#13300f'],
  ['lilac', '#b0a2f2', '#21134d'],
  ['sky', '#82bbec', '#0b2a47'],
  ['rose', '#f097ad', '#4a0f20'],
  ['honey', '#f2c46b', '#3d2a00'],
] as const;

/** Chip colours. */
export const CHIPS = ['var(--acc)', '#94c48d', '#b0a2f2', '#f2c46b', '#82bbec'] as const;

/**
 * Mode previews on the appearance page: icon, background, panel,
 * lines and text of the mini app in the card. Fixed values because each card
 * shows its own mode, regardless of the active one.
 */
export const MODE_PREV = {
  light: { icon: 'ti-sun', bg: '#f3eee7', panel: '#fffdfa', line: 'rgba(70,45,20,.14)', inkc: '#2b221c' },
  dark: { icon: 'ti-moon', bg: '#181411', panel: '#2a241f', line: 'rgba(255,240,220,.16)', inkc: '#f4ece2' },
  system: {
    icon: 'ti-device-desktop',
    bg: 'linear-gradient(115deg,#f3eee7 0 50%,#181411 50% 100%)',
    panel: 'rgba(150,130,110,.3)',
    line: 'rgba(150,130,110,.45)',
    inkc: '#8a7a6c',
  },
} as const;

/** Font sizes, set as the `font-size` of `<html>`. */
export const FONT_PX = { small: '14px', medium: '16px', large: '18px' } as const;
export type FontSizeName = keyof typeof FONT_PX;
export const DEFAULT_FONT_SIZE: FontSizeName = 'medium';

/** List row height in px per density, as `--rowh`. */
export const DENSITY = { compact: 40, normal: 46, comfortable: 52 } as const;
export type DensityName = keyof typeof DENSITY;
export const DEFAULT_DENSITY: DensityName = 'normal';

/**
 * Widths of the window in px where the layout changes: below `SMALL_PHONE` the small phone (what would be cut off
 * or broken inside a word goes into rows or closes up), below `MOBILE_BP` the mobile variant, below `NARROW` the
 * narrow desktop (the settings' sidebar a rail), and from `COLS2` on a settings page's cards in two columns – below
 * it in one.
 */
export const SMALL_PHONE = 427;
export const MOBILE_BP = 640;
export const NARROW = 1000;
export const COLS2 = 1440;

/**
 * Sizes of the frame: a control's height (pill fields, select triggers,
 * action buttons, the header's round button) and the large one of the guest
 * pages, the header on the desktop and every top bar on the phone, the
 * sidebar open and collapsed to a rail, the main card's distance to the
 * window and the sidebar, the widest a settings page gets (its cards in two
 * columns) and the widest it gets in one column.
 */
export const SIZES = {
  '--control-h': '44px',
  '--control-h-l': '56px',
  '--header-h': '76px',
  '--header-h-mobile': '60px',
  '--sidebar-w': '270px',
  '--rail-w': '82px',
  '--shell-gap': '16px',
  '--panel-max': '1520px',
  '--panel-col': '780px',
} as const satisfies CssVars;

/**
 * Corner radii, named after what they round: nearly every control (`pill`),
 * the main card and dialogs (`shell`), sheets and the account menu (`sheet`),
 * a settings box (`box`), dropdown menus (`pop`), list rows as cards and a
 * select's listbox (`row`), large fields (`field`), navigation rows (`item`),
 * a menu's entries (`option`), icon tiles (`tile`), the checkbox (`check`)
 * and the app plate, a third of its edge (`plate`).
 */
export const RADII = {
  '--radius-pill': '9999px',
  '--radius-shell': '32px',
  '--radius-sheet': '30px',
  '--radius-box': '26px',
  '--radius-pop': '24px',
  '--radius-row': '22px',
  '--radius-field': '18px',
  '--radius-item': '16px',
  '--radius-option': '14px',
  '--radius-tile': '12px',
  '--radius-check': '8px',
  '--radius-plate': '33.333%',
} as const satisfies CssVars;

/**
 * Easings: springy (tiles tilting, the lift on hover, a switch's knob),
 * popovers and dialogs, bars from below (the selection's bar), a bottom sheet
 * on the phone gliding in and out (Roedy Webmail's), and changes of the layout
 * (the sidebar's width, a tab indicator).
 */
export const EASINGS = {
  '--ease-spring': 'cubic-bezier(0.3, 1.5, 0.5, 1)',
  '--ease-pop': 'cubic-bezier(0.2, 1.2, 0.3, 1)',
  '--ease-sheet': 'cubic-bezier(0.2, 1.1, 0.3, 1)',
  '--ease-glide': 'cubic-bezier(0.32, 0.72, 0, 1)',
  '--ease-layout': 'cubic-bezier(0.3, 0.7, 0.2, 1)',
} as const satisfies CssVars;

/**
 * Layers (`z-index`), from the bottom up: the desktop header, popovers and
 * menus, the sync pill, the scrim of sheets and the command palette, a sheet
 * (a second one above it: 92 and 93), the toast, a dialog with its scrim, the
 * splash screen and the tooltip.
 */
export const LAYERS = {
  '--z-header': '40',
  '--z-pop': '60',
  '--z-sync': '70',
  '--z-scrim': '90',
  '--z-sheet': '91',
  '--z-toast': '95',
  '--z-dialog': '98',
  '--z-splash': '150',
  '--z-tip': '200',
} as const satisfies CssVars;

/** Fonts: Nunito Sans (variable, axes opsz and wght) and Young Serif; code and tokens in the system's monospace font. */
export const FONT_SANS = "'Nunito Sans Variable', 'Nunito Sans', system-ui, -apple-system, 'Segoe UI', sans-serif";
export const FONT_SERIF = "'Young Serif', Georgia, serif";
export const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** Motion with and without animations (`--dur`, `--shim`, `--spin`). */
export const MOTION = {
  on: { '--dur': '220ms', '--shim': 'snShim 1.5s ease-in-out infinite', '--spin': 'snSpin 800ms linear infinite' },
  off: { '--dur': '0ms', '--shim': 'none', '--spin': 'none' },
} as const satisfies Record<'on' | 'off', CssVars>;

/** Text colour from the accent: the accent itself (`null`) or `share` % of it mixed in oklab with `toward`. */
export type AccentMix = { readonly share: number; readonly toward: `#${string}` } | null;

/**
 * Text colours derived from the accent per mode: `--deep` (accent text on
 * `--surface`) and `--toastacc` ("Undo" in the toast on the `--ink` pill).
 * The style sheet mixes them in CSS (`derivedAccentVars()`).
 */
export const ACCENT_TEXT = {
  dark: { '--deep': { share: 80, toward: '#ffffff' }, '--toastacc': { share: 45, toward: '#2b1405' } },
  light: { '--deep': { share: 52, toward: '#2b1405' }, '--toastacc': null },
} as const satisfies Record<ModeName, Record<'--deep' | '--toastacc', AccentMix>>;

/**
 * Share of the accent in percent in `--accsoft` (the accent-tinted surface,
 * mixed in oklab with `--surface`).
 */
export const ACCSOFT_SHARE = { dark: 22, light: 26 } as const satisfies Record<ModeName, number>;

const mixCss = (mix: AccentMix) =>
  mix ? `color-mix(in oklab, var(--acc) ${mix.share}%, ${mix.toward})` : 'var(--acc)';

/**
 * Colours derived from accent and mode. They refer to
 * `var(--acc)` so that in CSS they follow the active accent: `--accsoft` mixes
 * with `--surface`, `--deep` and `--toastacc` follow `ACCENT_TEXT`.
 */
export function derivedAccentVars(mode: ModeName): CssVars {
  const text = ACCENT_TEXT[mode];
  return {
    '--accsoft': `color-mix(in oklab, var(--acc) ${ACCSOFT_SHARE[mode]}%, var(--surface))`,
    '--deep': mixCss(text['--deep']),
    '--toastacc': mixCss(text['--toastacc']),
  };
}

/** Keyframes of the app shell. */
export const KEYFRAMES = {
  snFloat: '0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}',
  snPop: 'from{opacity:0;transform:translateY(-8px) scale(.96)}to{opacity:1;transform:none}',
  snDlg: 'from{opacity:0;transform:translateY(16px) scale(.97)}to{opacity:1;transform:none}',
  snFade: 'from{opacity:0}to{opacity:1}',
  snToast: 'from{opacity:0;transform:translate(-50%,20px) scale(.9)}to{opacity:1;transform:translate(-50%,0) scale(1)}',
  snWave:
    '0%,100%{transform:rotate(0)}20%{transform:rotate(14deg)}40%{transform:rotate(-8deg)}60%{transform:rotate(10deg)}80%{transform:rotate(-4deg)}',
  snSheet: 'from{transform:translateY(110%)}to{transform:none}',
  snTipT: 'from{opacity:0;transform:translateY(5px) scale(.9)}to{opacity:1;transform:none}',
  snTipB: 'from{opacity:0;transform:translateY(-5px) scale(.9)}to{opacity:1;transform:none}',
  snTipL: 'from{opacity:0;transform:translateX(5px) scale(.9)}to{opacity:1;transform:none}',
  snTipR: 'from{opacity:0;transform:translateX(-5px) scale(.9)}to{opacity:1;transform:none}',
  snDrawer: 'from{transform:translateX(-105%)}to{transform:none}',
  snRdIn: 'from{opacity:0;transform:translateX(28px)}to{opacity:1;transform:none}',
  snFromL: 'from{opacity:0;transform:translateX(48px)}to{opacity:1;transform:none}',
  snRise: 'from{opacity:0;transform:translateY(36px) scale(.97)}to{opacity:1;transform:none}',
  snShim: '0%,100%{opacity:.5}50%{opacity:1}',
  snSpin: 'to{transform:rotate(360deg)}',
  snBar: '0%{transform:translateX(-110%)}100%{transform:translateX(260%)}',
} as const;
