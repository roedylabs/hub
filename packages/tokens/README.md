# @roedy/tokens

Design tokens of the Roedy apps (colours, fonts, sizes, radii, layers,
motion) as TypeScript constants and CSS custom properties. This package is their source:
the hub's web app and `@roedy/ui` use it from the workspace, the apps (Mail,
Calendar, Contacts …) as a published package. Change the
tokens here, never in an app.

`tokens.css` is generated from `src/tokens.ts`: `pnpm --filter @roedy/tokens build`.

## Use

```sh
npm install @roedy/tokens
```

```css
@import '@roedy/tokens/tokens.css';
```

```ts
import { MODES, PALETTE } from '@roedy/tokens';
```

Published as JavaScript with type declarations and the style sheet, together
with `@roedy/ui` under one version of their own (`0.x` for now), apart from the
hub: what changed is in `packages/CHANGELOG.md`, how a release works in
CONTRIBUTING.md › Releases. The package needs no particular version of the app
contract: it only holds values, and the hub's frame brings its own for what a
page does not set (`docs/app-contract.md` § 5.5).

## Layout

Besides the colours of a mode, `tokens.css` sets these on `:root`, the same in
every mode, density and font size:

| Constant | Custom properties | For |
|---|---|---|
| `SIZES` | `--control-h` (44 px), `--control-h-l` (56 px), `--header-h` (76 px), `--header-h-mobile` (60 px), `--sidebar-w` (270 px), `--rail-w` (82 px), `--shell-gap` (16 px), `--panel-max` (1520 px), `--panel-col` (780 px) | Controls, the header, the sidebar, the main card, a settings page in two columns and in one |
| `RADII` | `--radius-pill`, `--radius-shell` (32 px), `-sheet` (30), `-box` (26), `-pop` (24), `-row` (22), `-field` (18), `-item` (16), `-option` (14), `-tile` (12), `-check` (8), `-plate` (a third of the edge) | Corners, named after what they round |
| `EASINGS` | `--ease-spring`, `--ease-pop`, `--ease-sheet`, `--ease-layout` | Transitions, together with `--dur` |
| `LAYERS` | `--z-header` (40), `--z-pop` (60), `--z-sync` (70), `--z-scrim` (90), `--z-sheet` (91), `--z-dialog` (98), `--z-toast` (99), `--z-splash` (150), `--z-tip` (200) | `z-index`, from the bottom up |

The shadows under what sits on `--ink` (`INK_SHADOWS`: `--sh-ink`,
`--sh-ink-soft`, `--sh-tip`, `--sh-toast`) are set per mode like every shadow,
with the same value in both.

Use a token where a component would write the number:
`border-radius: var(--radius-box)`, `z-index: var(--z-dialog)`,
`transition: transform var(--dur) var(--ease-spring)`.

## Font size

"Font size" of the shared settings shows the page as a whole larger or smaller –
text, icons and spacing alike – not its text alone. `data-font-size` on `<html>`
(`connectHub()` of `@roedy/ui` sets it) switches `--zoom`, which `tokens.css`
sets as the `zoom` of `<body>`: 0.92, 1 or 1.1 (`ZOOM`). Components keep the
sizes they are drawn in; nothing needs `rem`.

Lengths of the window grow with the page like every other: a page `100dvh` high
is taller than the window at 1.1. Take the window's size in the page's pixels
instead, `--window-h` and `--window-w`, and divide `env(safe-area-inset-…)` by
`--zoom`; `100%` of what fills the window is right as it is. Media queries go by
the window at every size, container queries by the room there is. A script that
measures converts with `zoomOf()` and `rectOf()` from `@roedy/ui/zoom`.

## Focus ring

What the keyboard has reached has a ring, the same in every app.
`@roedy/ui/base.css` draws it; a page without it writes the rule itself:

```css
:focus-visible {
  outline: var(--ring-w) solid var(--ring);
  outline-offset: 2px;
}
```

`--ring` is a tone of the app's colour that stands out from every surface:
`--deep` in light, where the colour itself hardly shows, and `--acc` in dark.
What lies on `--ink` sets `--ring: var(--toastacc)` for all it holds.

`--ring-w` is the ring's width, `--ring-w-l` that of the wider one around a
whole tile or row: 2 and 3 px, at the small font size 3 and 4 px. These are
whole pixels because WebKit drops the fraction of a width before it zooms it:
2.2 px at 0.92 would leave one pixel of the screen.

## Colours

`PALETTE` names the colours a person picks from for their initials, the same in
every app and in light and dark; `tokens.css` sets each as `--<name>` with
`--<name>-ink` for what stands on it:

| Name | Fill | Ink |
|---|---|---|
| `apricot` | `#f5a06e` | `#3a1b06` |
| `sage` | `#94c48d` | `#13300f` |
| `lavender` | `#b0a2f2` | `#21134d` |
| `sky` | `#82bbec` | `#0b2a47` |
| `rose` | `#f097ad` | `#4a0f20` |
| `honey` | `#f2c46b` | `#3d2a00` |

`avatarColors(color, dark)` gives an avatar its colours from the one a person
picked: the fill and its ink, and the soft pair of the header's round avatar.
Until one is picked it is `AVATAR_DEFAULT` (apricot), in every app alike.

Paler text is `--mfg`, with 4.5:1 on every surface. Under the pointer (`--hov`)
that holds on `--surface`, `--surface2` and `--pop`; on `--cnv` and `--sunken`
it needs some `--fg` there. On `--accsoft` it is `--softmfg` (below).

`--bd` and `--bdhi` draw lines, cards, fields and switches, paler than 3:1. What
is there to be chosen shows by its border alone: an empty box or circle takes
`--bdcheck`, 3:1 on every surface.

## An app's colour

Every app has one colour, the same for everyone, and sets it itself; this
package holds none, not even the hub's. It is two values: the fill, `--acc`,
and what stands on it, `--accink`. The style sheet derives the rest per mode:
`--accsoft` (the tinted surface), `--softmfg` (paler text on it), `--deep`
(accent text on a surface), `--toastacc` (on the `--ink` pill) and `--ring` (the
focus ring). Until an app sets one, `--acc` is Apricot.

An app sets it on `:root`, where the style sheet derives the rest. The rule wins
before and after `tokens.css`, but not from a cascade layer (`@layer`):

```css
:root {
  --acc: #e79ac4;
  --accink: #46102f;
}
```

or by script, if it has several, as the hub has one per area:

```ts
import { applyTheme, themeOf } from '@roedy/ui';

const COLOR = { base: '#e79ac4', ink: '#46102f' } as const;
applyTheme(document.documentElement, themeOf(choice, systemDark, COLOR));
```

A very light colour may need other shares: `--deep-light` (52 %),
`--deep-dark` (80 %), `--toastacc-dark` (45 %), `--accsoft-light` (26 %),
`--accsoft-dark` (22 %), or `shares` in the script
(`{ light: { '--deep': 48 } }`). `accentProblems()` of
`@roedy/ui/testing` names the texts that miss 4.5:1 and where the focus ring
misses 3:1. Text on `--accsoft` is `--deep` or `--fg`, and where it describes
what is chosen there the paler `--softmfg`, never `--mfg`.

## The design canvas' snapshot

The design canvas "Roedy Hub" carries a snapshot of the design system
(`ds/roedy/tokens.css` and `tokens.json`). This package is the source:
the snapshot follows it, not the other way round.
Where the two differed in a value, the package kept its own because a contrast
needs it, and the snapshot was changed to it:

- **`--dim`** `#918375` (light) and `#807366` (dark) reach 3:1 on every
  surface – 3.0:1 on the light `--sunken` and on the dark `--pop` – for
  chevrons, separators and what is disabled; not for text to be read. The lighter
  `#a29384` and `#7f7266` of the snapshot's older style sheet stayed under it,
  and the placeholder in the setup's preview card (a quarter of `--dim` in
  `--mfg`) would have missed 4.5:1.
- **The dark `--pop`** `#322b25` sets popovers, menus and dialogs apart from
  the cards on `--surface2` (`#2a241f`, which the older style sheet had for
  both).
- **The light `--deep`** mixes 52 % of the accent, not 55 %: only so Sage
  reaches 4.5:1 on `--accsoft`.

The page's widths follow the snapshot: `--panel-max` is the widest a
settings page gets (1520 px, its cards in two columns), and `--panel-col`
(780 px) the width of the page in one column, which the snapshot took over
from here.

What stays different, and why:

- **English names only:** `--apricot`, `--sage`, `--lavender`, `--sky`,
  `--honey`; the snapshot also keeps the older `--aprikose`, `--salbei`,
  `--lavendel`, `--himmel`, `--honig` as aliases. The repository is English
  throughout.
- **`data-mode`, not `data-theme`,** and a third value: `system` follows
  `prefers-color-scheme`.
- **One `--rowh`,** switched by `data-density`; no `--rowh-kompakt` and
  `--rowh-komfortabel`. A page only needs the height of the density in use;
  `DENSITY` has all three.
- **The breakpoints are constants only** (`MIN_PHONE`, `SMALL_PHONE`,
  `MOBILE_BP`, `SMALL_DESKTOP`, `NARROW`, `COLS2`), not `--mobile-bp` and
  `--narrow`: a media query cannot read a custom property, and the apps switch
  by script.
- **Colours derived from the accent stay formulas:** `--accsoft`, `--deep`,
  `--toastacc` and `--errsoft` are `color-mix()` over the accent in use. The
  snapshot gives the colours they yield for Apricot.
- **The focus ring's `--ring`, `--ring-w` and `--ring-w-l`** are tokens here
  alone.
- **One accent, set by the app:** `tokens.css` sets `--acc` to Apricot until an
  app sets its own.
- **`--shim` and `--spin`** (the skeleton's and the spinner's animation,
  off without animations) are tokens here and not in the snapshot, which
  has `--dur` alone.
- **No type classes and no `@font-face`:** the snapshot's `.page-title`,
  `.row-label` … describe the type for the canvas; the components of
  `@roedy/ui` set their own, and each app bundles the fonts that
  `--font-sans` and `--font-serif` name.

**Origin:** taken over from `packages/tokens` of Roedy Mail standalone
(`roedylabs/mail`, archived as `mail-standalone`) at commit `d5bdf14` (v0.5.0),
same project and licence; that copy is archived with it.
