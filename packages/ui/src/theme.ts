/**
 * Theme switching: mode and accent as attributes on `<html>`. The accent is
 * the fixed colour of the app or area the page belongs to (`APP_COLORS` of
 * `@roedy/tokens`); nobody chooses one.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/theme.ts`) without density,
 * font size and the animations setting; without a choice the color scheme
 * follows the system (Mail: dark).
 */
import { DEFAULT_ACCENT, type AccentName } from '@roedy/tokens';
import type { ModeName } from './settings.svelte.ts';

/** The account's choice: the colour scheme, `null` without one (the system's scheme). */
export interface ThemeChoice {
  mode: ModeName | null;
}

export interface Theme {
  mode: ModeName;
  /** Whether the dark colours apply (`isDarkMode()`, with "System" like the operating system). */
  dark: boolean;
  /** The colour of the app or area the page belongs to. */
  accent: AccentName;
}

/** Mode like `modeName()`: `system` without a choice. */
export function modeName(mode: ThemeChoice['mode']): ModeName {
  return mode ?? 'system';
}

/** Dark like `isDark()`: with "System" or without a choice like the operating system. */
export function isDarkMode(mode: ThemeChoice['mode'], systemDark: boolean): boolean {
  return mode === null || mode === 'system' ? systemDark : mode === 'dark';
}

/**
 * Theme of the settings in the colour `accent` of the app or area; `systemDark` is the operating system's choice for
 * "System".
 */
export function themeOf(values: ThemeChoice, systemDark: boolean, accent: AccentName = DEFAULT_ACCENT): Theme {
  return { mode: modeName(values.mode), dark: isDarkMode(values.mode, systemDark), accent };
}

export function applyTheme(root: HTMLElement, theme: Theme): void {
  root.dataset.mode = theme.mode;
  root.dataset.accent = theme.accent;
}

/**
 * Error colours of the guest pages (setup and sign-in): fixed values per
 * light/dark, as `style` for the root element.
 */
export function errorTones(dark: boolean): string {
  const soft = `color-mix(in oklab, #f097ad ${dark ? 18 : 24}%, var(--surface))`;
  return `--err: ${dark ? '#e08a9c' : '#d9677e'}; --errfg: ${dark ? '#f5abb9' : '#a3344a'}; --errsoft: ${soft}`;
}
