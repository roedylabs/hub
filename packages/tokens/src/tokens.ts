/**
 * Roedy design tokens: what every app shares – colours, fonts, sizes, radii,
 * layers and motion – as TypeScript constants and CSS custom properties. The
 * colour of an app is not among them, the app sets its own (`Accent`).
 * `tokens.css` is generated from them (`pnpm --filter @roedy/tokens build`).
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
 * never opens a gap at the screen's edge – only below it, its round corners stay free; `--grab` its grab handle.
 * Both follow the mode's `--fg` and `--pop`.
 */
export const SHEET_VARS = {
  '--sheet-sh':
    '0 -1px 0 color-mix(in oklab, var(--fg) 9%, transparent), 0 -14px 44px -18px rgba(18,10,4,0.42), 0 60px 0 0 var(--pop)',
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
    /** The border of an empty box or circle to choose with: 3:1 on every surface, under the pointer, too. */
    '--bdcheck': 'rgba(70,45,20,0.56)',
    '--fg': '#2b221c',
    '--mfg': '#74665a',
    '--dim': '#918375',
    '--ink': '#2b221c',
    '--inkfg': '#fffaf3',
    '--hov': 'rgba(70,45,20,0.055)',
    /** Mixed into a colour it darkens it, in both modes: a control on --danger under the pointer. */
    '--shade': '#000000',
    '--scrim': 'rgba(43,34,28,0.26)',
    '--danger': '#b3412e',
    '--warn': '#9a5d0a',
    '--star': '#a77000',
    '--okfg': '#36733d',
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
    '--bdcheck': 'rgba(255,240,220,0.4)',
    '--fg': '#f4ece2',
    '--mfg': '#b3a597',
    '--dim': '#807366',
    '--ink': '#f4ece2',
    '--inkfg': '#221d19',
    '--hov': 'rgba(255,240,220,0.055)',
    '--shade': '#000000',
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
 * `--<name>-ink` the text on it. The colours a person picks from for their
 * initials, which look the same in every app, and those of the settings'
 * tiles. An app's own colour is not named here (`Accent`).
 */
export const PALETTE = {
  apricot: ['#f5a06e', '#3a1b06'],
  sage: ['#94c48d', '#13300f'],
  lavender: ['#b0a2f2', '#21134d'],
  sky: ['#82bbec', '#0b2a47'],
  rose: ['#f097ad', '#4a0f20'],
  honey: ['#f2c46b', '#3d2a00'],
} as const;
export type PaletteName = keyof typeof PALETTE;

/**
 * The avatar's colour until one is picked: apricot, in every app and area alike, so that a person looks the same
 * everywhere (the accent differs from app to app).
 */
export const AVATAR_DEFAULT: PaletteName = 'apricot';

/** The avatar's colours: its fill and ink, and the soft tone and its ink the header's round avatar takes. */
export function avatarColors(
  color: string | null | undefined,
  dark: boolean,
): { bg: string; fg: string; soft: string; softFg: string } {
  const name = color || AVATAR_DEFAULT;
  const bg = `var(--${name})`;
  // Honey, the lightest of the palette, gives the light ink less of itself: with 52 % the initials would have 4.4:1.
  const share = name === 'honey' ? 50 : 52;
  return {
    bg,
    fg: `var(--${name}-ink)`,
    soft: `color-mix(in oklab, ${bg} ${dark ? 22 : 26}%, var(--surface))`,
    softFg: dark ? `color-mix(in oklab, ${bg} 80%, white)` : `color-mix(in oklab, ${bg} ${share}%, #2b1405)`,
  };
}

/**
 * Shares in percent of an app's colour in the tones derived from it, per mode, where it needs others than all the rest
 * (`ACCSOFT_SHARE`, `ACCENT_TEXT`): a very light colour, say, less of itself in the light `--deep`. The light
 * `--toastacc` is the colour itself, a share for it changes nothing.
 */
export type AccentShares = {
  readonly [M in ModeName]?: { readonly [T in '--accsoft' | '--deep' | '--toastacc']?: number };
};

/**
 * An app's colour, the same for everyone and in light and dark: `base` becomes `--acc`, `ink` – what stands on it –
 * `--accink`. Every app keeps its own in its code, the hub like any other; this package holds none. Whether it carries
 * its texts says `accentProblems()` of `@roedy/ui/testing`.
 */
export interface Accent {
  readonly base: `#${string}`;
  readonly ink: `#${string}`;
  readonly shares?: AccentShares | undefined;
}

/** The colour of the palette that `--acc` has until an app sets its own. */
export const DEFAULT_ACCENT: PaletteName = 'apricot';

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
 * Mode previews on the appearance page: the icon, and the colours of the
 * small picture of the hub in the card – the canvas (`bg`), a card on it
 * (`card`), the lines of text (`line`, the paler one `line2`). Fixed values
 * because each card shows its own mode, regardless of the active one; System
 * is half light, half dark.
 */
const PREV_LIGHT = { bg: '#f3eee7', card: '#fffdfa', line: '#d6cabd', line2: '#e6ddd2' } as const;
const PREV_DARK = { bg: '#181411', card: '#221d19', line: '#4a4038', line2: '#352d27' } as const;
const half = (key: keyof typeof PREV_LIGHT) => `linear-gradient(90deg,${PREV_LIGHT[key]} 50%,${PREV_DARK[key]} 50%)`;
export const MODE_PREV = {
  light: { icon: 'ti-sun', ...PREV_LIGHT },
  dark: { icon: 'ti-moon', ...PREV_DARK },
  system: { icon: 'ti-device-desktop', bg: half('bg'), card: half('card'), line: half('line'), line2: half('line2') },
} as const;

/**
 * "Font size" of the shared settings, as `--zoom`: how much larger or smaller than drawn a page shows as a whole –
 * text, icons and spacing alike. `tokens.css` sets it as the `zoom` of `<body>`, so that whatever measures `<html>`
 * still gets the window's own pixels.
 */
export const ZOOM = { small: 0.92, medium: 1, large: 1.1 } as const;
export type FontSizeName = keyof typeof ZOOM;
export const DEFAULT_FONT_SIZE: FontSizeName = 'medium';

/**
 * How wide the focus ring (`--ring`) is on a page zoomed by `zoom`, in the page's pixels: `--ring-w` around a control,
 * `--ring-w-l` around a tile or a row that is one link. On the screen at least 2 and 3 px: a browser drops what a line
 * has beyond whole pixels, so 2 px at 0.92 would leave one. Whole numbers, since WebKit drops it before it zooms, too.
 */
export const ringWidths = (zoom: number) =>
  ({ '--ring-w': `${Math.ceil(2 / zoom)}px`, '--ring-w-l': `${Math.ceil(3 / zoom)}px` }) as const satisfies CssVars;

/** List row height in px per density, as `--rowh`. */
export const DENSITY = { compact: 40, normal: 46, comfortable: 52 } as const;
export type DensityName = keyof typeof DENSITY;
export const DEFAULT_DENSITY: DensityName = 'normal';

/**
 * Widths of the window in px where the layout changes: below `SMALL_PHONE` the small phone (what would be cut off
 * or broken inside a word goes into rows or closes up), below `MOBILE_BP` the mobile variant, below `SMALL_DESKTOP` the
 * smallest desktop (lists in the phone's rows, the header's brand its logo alone), below `NARROW` the narrow desktop
 * (the settings' sidebar a rail), and from `COLS2` on a settings page's cards in two columns – below it in one. The
 * layout goes by the window at every `ZOOM`; for `SMALL_PHONE` the room there is counts, the window's width divided by
 * it. `MIN_PHONE` is the narrowest phone the pages are drawn for.
 */
export const MIN_PHONE = 360;
export const SMALL_PHONE = 427;
export const MOBILE_BP = 640;
export const SMALL_DESKTOP = 760;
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
 * The window's size in the pixels of the zoomed page. `100vw`, `100dvh` and `env(safe-area-inset-…)` are the window's
 * and grow with the page like every length on it: a page `100dvh` high would be taller than the window at 1.1.
 */
export const WINDOW = {
  '--window-w': 'calc(100vw / var(--zoom))',
  '--window-h': 'calc(100dvh / var(--zoom))',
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
 * (a second and a third one above it: up to 95), a dialog with its scrim, the
 * toast, the splash screen and the tooltip. The toast lies above every dialog:
 * it says what became of the dialog's action, and its "Undo" has to work there.
 */
export const LAYERS = {
  '--z-header': '40',
  '--z-pop': '60',
  '--z-sync': '70',
  '--z-scrim': '90',
  '--z-sheet': '91',
  '--z-dialog': '98',
  '--z-toast': '99',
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

/** The text colours of an accent in a mode: `ACCENT_TEXT`, with the app's own `shares` where it has some. */
export function accentText(mode: ModeName, shares?: AccentShares): Record<'--deep' | '--toastacc', AccentMix> {
  const mix = (tone: '--deep' | '--toastacc'): AccentMix => {
    const text: AccentMix = ACCENT_TEXT[mode][tone];
    return text && { ...text, share: shares?.[mode]?.[tone] ?? text.share };
  };
  return { '--deep': mix('--deep'), '--toastacc': mix('--toastacc') };
}

/**
 * Share of the accent in percent in `--accsoft` (the accent-tinted surface,
 * mixed in oklab with `--surface`).
 */
export const ACCSOFT_SHARE = { dark: 22, light: 26 } as const satisfies Record<ModeName, number>;

/**
 * Share of `--fg` in percent in `--softmfg`, the paler text on `--accsoft` – what describes a chosen option or a ticked
 * row –, mixed with that surface: `--mfg`, made for the others, misses 4.5:1 on it in some colours.
 */
export const SOFTMFG_SHARE = 76;

const mixCss = (mix: AccentMix) =>
  mix ? `color-mix(in oklab, var(--acc) ${mix.share}%, ${mix.toward})` : 'var(--acc)';

/**
 * The focus ring's colour, one of the accent's per mode: on every surface it
 * stands out by 3:1. On `--ink` neither does; a bar there sets `--ring` to
 * `--toastacc` for what stands on it.
 */
export const RING = { dark: '--acc', light: '--deep' } as const satisfies Record<ModeName, '--acc' | '--deep'>;

/**
 * Colours derived from accent and mode. They refer to
 * `var(--acc)` so that in CSS they follow the active accent: `--accsoft` mixes
 * with `--surface`, `--deep` and `--toastacc` follow `ACCENT_TEXT`; each with
 * the app's own `shares` where it has some. The shares are plain numbers here;
 * `tokens.css` reads them from variables (`accentVars()`). `--softmfg` is mixed
 * from `--accsoft` (`SOFTMFG_SHARE`), `--ring` is one of them (`RING`).
 */
export function derivedAccentVars(mode: ModeName, shares?: AccentShares): CssVars {
  const text = accentText(mode, shares);
  return {
    '--accsoft': `color-mix(in oklab, var(--acc) ${shares?.[mode]?.['--accsoft'] ?? ACCSOFT_SHARE[mode]}%, var(--surface))`,
    '--softmfg': `color-mix(in oklab, var(--fg) ${SOFTMFG_SHARE}%, var(--accsoft))`,
    '--deep': mixCss(text['--deep']),
    '--toastacc': mixCss(text['--toastacc']),
    '--ring': `var(${RING[mode]})`,
  };
}

/**
 * What an app's colour sets on `<html>` (`applyAccent()` of `@roedy/ui`): `--acc`, `--accink` and, for the shares it
 * has of its own, the variables `tokens.css` reads them from. `null` takes a variable away, so that the style sheets'
 * applies again: that of a share it does not have, and without a colour every one of them.
 */
export function accentVars(accent: Accent | null): Record<string, string | null> {
  const share = (mode: ModeName, tone: '--accsoft' | '--deep' | '--toastacc') => {
    const own = accent?.shares?.[mode]?.[tone];
    return own === undefined ? null : `${own}%`;
  };
  return {
    '--acc': accent?.base ?? null,
    '--accink': accent?.ink ?? null,
    '--accsoft-light': share('light', '--accsoft'),
    '--accsoft-dark': share('dark', '--accsoft'),
    '--deep-light': share('light', '--deep'),
    '--deep-dark': share('dark', '--deep'),
    '--toastacc-dark': share('dark', '--toastacc'),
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
