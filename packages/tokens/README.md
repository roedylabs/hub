# @roedy/tokens

Design tokens of the Roedy apps (colours, accents, fonts, sizes, radii, layers,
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
import { ACCENTS, DEFAULT_ACCENT, MODES } from '@roedy/tokens';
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

## Colours

`PALETTE` names the colours, the same in light and dark; `tokens.css` sets
each as `--<name>` with `--<name>-ink` for what stands on it:

| Name | Fill | Ink | Accent | App |
|---|---|---|---|---|
| `apricot` | `#f5a06e` | `#3a1b06` | yes (the default) | Roedy Hub |
| `sage` | `#94c48d` | `#13300f` | yes | Calendar |
| `lavender` | `#b0a2f2` | `#21134d` | yes | Admin |
| `sky` | `#82bbec` | `#0b2a47` | yes | Contacts |
| `rose` | `#f097ad` | `#4a0f20` | yes | |
| `honey` | `#f2c46b` | `#3d2a00` | yes | Start |
| `teal` | `#64c9c6` | `#032e2e` | yes | Mail |
| `orchid` | `#da98d9` | `#3d103e` | yes | Account |

An accent (`ACCENTS`, `data-accent="<name>"` on `<html>`) is a colour of the
palette as `--acc` with its ink as `--accink`. The tones around it are the
same formulas for every accent, per mode: `--accsoft` (the accent-tinted
surface), `--deep` (accent text on a surface) and `--toastacc` (on the
`--ink` pill). Honey alone, the lightest accent, takes smaller shares in two
of them (`ACCENT_SHARES`): 48 % instead of 52 % in the light `--deep`, 43 %
instead of 45 % in the dark `--toastacc`. Tests keep each of them at 4.5:1 on
what it stands on, for every accent in both modes. On Honey's dark
`--accsoft`, `--mfg` stays under that (4.4:1): text there is `--deep` or
`--fg`.

Every app has one colour, fixed and the same for everyone: `APP_COLORS` maps
`hub`, `start`, `account`, `admin`, `mail`, `calendar` and `contacts` to it.
An app sets it as its accent and carries it on its logo's plate; no colour is
used twice. `hub` is Roedy Hub itself, the product: its pages before the
sign-in and its error pages. `start`, `account` and `admin` are its entries.

## Logos

`APP_ICONS` holds the hub's own logos, each as its plate's colour and the
shapes of its mark on a 48 × 48 grid, by layer (`AppIconShape`):

| Logo | Plate | Mark |
|---|---|---|
| `hub` | `--apricot` | four app tiles in front of their connections to three points |
| `start` | `--honey` | a dashboard in front of three tiles |
| `account` | `--orchid` | a person in front of a card |
| `admin` | `--lavender` | a shield with a tick in front of three tiles |

The plates come from `APP_COLORS`. `AppIcon` of `@roedy/ui` draws the logos;
the hub's frame, which is plain DOM, builds the same from the constant. Every
other app brings its logo in its manifest (`icon`, `entries[].icon`).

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
- **The breakpoints are constants only** (`SMALL_PHONE`, `MOBILE_BP`,
  `NARROW`, `COLS2`), not `--mobile-bp` and `--narrow`: a media query cannot
  read a custom property, and the apps switch by script.
- **Colours derived from the accent stay formulas:** `--accsoft`, `--deep`,
  `--toastacc` and `--errsoft` are `color-mix()` over the accent in use. The
  snapshot gives the colours they yield for Apricot.
- **The accents have selectors here** (`data-accent`); the snapshot sets
  Apricot only and names the other colours in its palette.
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
