/**
 * Values of the Settings › Appearance page: colour scheme (`modeCards`), font
 * size, animations and density, plus the segment and switch types the other
 * settings pages use. Changes go through `prefs.set()`; the layout applies
 * theme, font size, density and animations at once (`applyTheme()`,
 * `applyDisplay()` of `@roedy/ui`), and the apps follow through the shared
 * settings. The accent is no setting: it is the fixed colour of the area
 * (`#lib/area.ts`).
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

/** Sections of the page (`data-sec`, `tabs`). */
export type AppearanceSection = 'mode' | 'text' | 'layout';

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

/** Colour scheme card with a preview in the fixed colours of its mode (`MODE_PREV`). */
export interface ModeCard {
  name: ModeName;
  label: string;
  on: boolean;
  icon: IconName;
  bg: string;
  panel: string;
  line: string;
  inkc: string;
  onClick: () => void;
}

export interface AppearanceValues {
  tabs: { label: string; onClick: () => void }[];
  modeCards: ModeCard[];
  fontOpts: SegOption<FontSize>[];
  densityOpts: SegOption<Density>[];
  tgAnim: Toggle;
}

export interface AppearanceInput {
  values: Pick<Settings, 'mode' | 'font_size' | 'density' | 'animations'>;
}

export interface AppearanceContext {
  set: (patch: Partial<Settings>) => void;
  scrollTo: (section: AppearanceSection) => void;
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

function seg<T extends keyof typeof LABELS>(opts: readonly T[], current: T, set: (value: T) => void): SegOption<T>[] {
  return opts.map((value) => ({ value, label: LABELS[value](), on: value === current, onClick: () => set(value) }));
}

export function appearanceValues(input: AppearanceInput, ctx: AppearanceContext): AppearanceValues {
  const { values } = input;
  const mode = modeName(values.mode);
  return {
    tabs: [
      { label: m.appearance_tab_mode(), onClick: () => ctx.scrollTo('mode') },
      { label: m.appearance_tab_text(), onClick: () => ctx.scrollTo('text') },
      { label: m.appearance_tab_layout(), onClick: () => ctx.scrollTo('layout') },
    ],
    modeCards: MODES.map((name) => ({
      name,
      label: modeLabel(name),
      on: name === mode,
      ...MODE_PREV[name],
      onClick: () => ctx.set({ mode: name }),
    })),
    fontOpts: seg(FONT_SIZES, values.font_size, (font_size) => ctx.set({ font_size })),
    densityOpts: seg(DENSITIES, values.density, (density) => ctx.set({ density })),
    tgAnim: { on: values.animations, onClick: () => ctx.set({ animations: !values.animations }) },
  };
}
