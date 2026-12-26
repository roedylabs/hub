/**
 * The hub's brand: the colours and logos of Roedy Hub itself and of its entries Start, Account and Admin. The web app
 * has them nowhere else: the components of `@roedy/ui` get them passed in (`AppIcon`, `Header`, `AppsMenu` …), the
 * frame's app switcher and the icons in `static/_hub/` are drawn from them. The mails have the hub's colour of their
 * own (`templates.rs` of the server). Every other app brings its logo in its manifest (`icon`, `entries[].icon`).
 *
 * Plain Node (`scripts/hub-icons.ts`) and the frame's build (`frame.js`) load this file too: it imports types alone.
 */
import type { Accent } from '@roedy/tokens';
import type { AppLogo, LogoShape } from '@roedy/ui';

/**
 * The colours, the same in light and dark: the accent of the hub's pages and of each area's (`areaAccent()`), and a
 * logo's plate (`base`) with the ink on it. No colour is used twice.
 */
export const COLORS = {
  hub: { base: '#f5a06e', ink: '#3a1b06' },
  /**
   * The lightest of them takes less of itself in two of its tones: with the usual shares its light `--deep` would have
   * 4.36:1 on the canvas (`--cnv`) and its dark `--toastacc` 4.44:1 under the pointer, with these 4.84:1 and 4.68:1.
   */
  start: { base: '#f2c46b', ink: '#3d2a00', shares: { light: { '--deep': 48 }, dark: { '--toastacc': 43 } } },
  account: { base: '#da98d9', ink: '#3d103e' },
  admin: { base: '#b0a2f2', ink: '#21134d' },
} as const satisfies Record<string, Accent>;

/** The three app tiles behind the marks of Start and Admin, at the top right. */
const TILES_BEHIND = [
  { layer: 'back', d: 'M23 6h4a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z' },
  { layer: 'back', d: 'M35 6h4a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z' },
  { layer: 'back', d: 'M35 18h4a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3v-4a3 3 0 0 1 3-3z' },
] as const satisfies readonly LogoShape[];

/** The logos: a plate in the colour with a mark in two layers, drawn in the order given. */
export const LOGOS = {
  /** Roedy Hub, on apricot: four app tiles in front of their connections to three points. */
  hub: {
    key: 'hub',
    plate: COLORS.hub,
    mark: [
      {
        // The three lines, each into its point: one path, so that where they meet they are no darker.
        layer: 'back',
        d: 'M15.8 10h3v6.4a1.5 1.5 0 0 1-3 0zM32.94 12.94l2.12 2.12-4.4 4.4a1.5 1.5 0 0 1-2.12-2.12zM38 29.2v3h-6.4a1.5 1.5 0 0 1 0-3zM17.3 5.6a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4zM34.8 8a5.2 5.2 0 1 1 0 10.4 5.2 5.2 0 0 1 0-10.4zM38.2 26.5a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4z',
      },
      {
        layer: 'front',
        d: 'M9.5 19.4h2.8a3.5 3.5 0 0 1 3.5 3.5v2.8a3.5 3.5 0 0 1-3.5 3.5h-2.8a3.5 3.5 0 0 1-3.5-3.5v-2.8a3.5 3.5 0 0 1 3.5-3.5zM22.3 19.4h2.8a3.5 3.5 0 0 1 3.5 3.5v2.8a3.5 3.5 0 0 1-3.5 3.5h-2.8a3.5 3.5 0 0 1-3.5-3.5v-2.8a3.5 3.5 0 0 1 3.5-3.5zM9.5 32.2h2.8a3.5 3.5 0 0 1 3.5 3.5v2.8a3.5 3.5 0 0 1-3.5 3.5h-2.8a3.5 3.5 0 0 1-3.5-3.5v-2.8a3.5 3.5 0 0 1 3.5-3.5zM22.3 32.2h2.8a3.5 3.5 0 0 1 3.5 3.5v2.8a3.5 3.5 0 0 1-3.5 3.5h-2.8a3.5 3.5 0 0 1-3.5-3.5v-2.8a3.5 3.5 0 0 1 3.5-3.5z',
      },
    ],
  },
  /** Roedy Start, on honey: a dashboard in front of the apps' tiles. */
  start: {
    key: 'start',
    plate: COLORS.start,
    mark: [
      ...TILES_BEHIND,
      {
        // The card, and its three panels drawn the other way round: they are cut out of it and show the plate.
        layer: 'front',
        d: 'M11.4 17h15.2a5.4 5.4 0 0 1 5.4 5.4v14.2a5.4 5.4 0 0 1-5.4 5.4h-15.2a5.4 5.4 0 0 1-5.4-5.4v-14.2a5.4 5.4 0 0 1 5.4-5.4zM12.3 21.2a2.1 2.1 0 0 0-2.1 2.1v12.4a2.1 2.1 0 0 0 2.1 2.1h3.25a2.1 2.1 0 0 0 2.1-2.1v-12.4a2.1 2.1 0 0 0-2.1-2.1zM22.45 21.2a2.1 2.1 0 0 0-2.1 2.1v2.75a2.1 2.1 0 0 0 2.1 2.1h3.25a2.1 2.1 0 0 0 2.1-2.1v-2.75a2.1 2.1 0 0 0-2.1-2.1zM22.45 30.85a2.1 2.1 0 0 0-2.1 2.1v2.75a2.1 2.1 0 0 0 2.1 2.1h3.25a2.1 2.1 0 0 0 2.1-2.1v-2.75a2.1 2.1 0 0 0-2.1-2.1z',
      },
    ],
  },
  /** Roedy Account, on orchid: a person in front of a card. */
  account: {
    key: 'account',
    plate: COLORS.account,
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
    key: 'admin',
    plate: COLORS.admin,
    mark: [
      ...TILES_BEHIND,
      {
        layer: 'front',
        d: 'M19 14.5l10.2 3.6a2.6 2.6 0 0 1 1.8 2.5v6.6c0 6.6-4.6 11.2-12 13.8-7.4-2.6-12-7.2-12-13.8v-6.6a2.6 2.6 0 0 1 1.8-2.5z',
      },
      { layer: 'line', d: 'M13.6 27.6l3.9 3.9 7-8', width: 3 },
    ],
  },
} as const satisfies Record<keyof typeof COLORS, AppLogo>;
export type LogoKey = keyof typeof LOGOS;

/**
 * The hub's entries (decided on 2026-12-09), as Mail, Calendar and Contacts are entries of the webmail: Start (`home`,
 * the home page), Account (the user's settings) and, for administrators, Administration.
 */
export type HubEntryKey = 'home' | 'account' | 'admin';
