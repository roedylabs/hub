/**
 * Values of Account › Appearance: the colour scheme as three cards
 * (`modeCards`), each with a small picture of the hub in that scheme – System
 * half light, half dark –, and the choices of font size and density; plus the
 * segment and switch types the other settings pages use. Changes go through
 * `prefs.set()`; the layout applies theme, font size, density and animations
 * at once (`applyTheme()`, `applyDisplay()` of `@roedy/ui`), and the apps
 * follow through the shared settings. The accent is no setting: it is the
 * fixed colour of the area (`#lib/area.ts`).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/appearance.ts`) without the
 * mailbox design and the sidebar, which stay with Mail. `Toggle` comes from
 * Mail's `banner.svelte.ts`.
 */
import { MODE_PREV } from '@roedy/tokens';
import {
  DENSITIES,
  type Density,
  FONT_SIZES,
  type FontSize,
  type IconName,
  modeName,
  type ModeName,
  MODES,
} from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import type { Settings } from '#lib/state/prefs.svelte.ts';

/** Option of a segmented control. */
export interface SegOption<T extends string> {
  value: T;
  label: string;
  on: boolean;
  onClick: () => void;
}

/** A switch (`role="switch"`). */
export interface Toggle {
  on: boolean;
  onClick: () => void;
}

/** A choice of the page's segments (`SettingsSegments`). */
export interface Choice<T extends string> {
  value: T;
  label: string;
}

/**
 * A colour scheme's card, with a picture of the hub in that scheme in its fixed colours (`MODE_PREV`): the canvas
 * behind (`bg`), a card on it (`card`), the lines of text (`line`, the second one paler: `line2`).
 */
export interface ModeCard {
  name: ModeName;
  label: string;
  on: boolean;
  icon: IconName;
  bg: string;
  card: string;
  line: string;
  line2: string;
}

export interface AppearanceValues {
  modeCards: ModeCard[];
  fontOpts: Choice<FontSize>[];
  densityOpts: Choice<Density>[];
}

export function modeLabel(mode: ModeName): string {
  return { light: m.appearance_mode_light, dark: m.appearance_mode_dark, system: m.appearance_mode_system }[mode]();
}

const LABELS: Record<FontSize | Density, () => string> = {
  small: m.appearance_font_small,
  medium: m.appearance_font_medium,
  large: m.appearance_font_large,
  compact: m.appearance_compact,
  normal: m.appearance_density_normal,
  comfortable: m.appearance_density_comfortable,
};

const choices = <T extends keyof typeof LABELS>(opts: readonly T[]): Choice<T>[] =>
  opts.map((value) => ({ value, label: LABELS[value]() }));

/** The page's cards and choices; without a stored colour scheme the system's applies. */
export function appearanceValues(values: Pick<Settings, 'mode'>): AppearanceValues {
  const mode = modeName(values.mode);
  return {
    modeCards: MODES.map((name) => ({ name, label: modeLabel(name), on: name === mode, ...MODE_PREV[name] })),
    fontOpts: choices(FONT_SIZES),
    densityOpts: choices(DENSITIES),
  };
}
