/**
 * Theme switching: the mode as an attribute on `<html>`, the colour of the app
 * or area the page belongs to as custom properties in its `style`. That colour
 * is fixed and the app's own (`Accent` of `@roedy/tokens`); nobody chooses one.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/theme.ts`) without density,
 * font size and the animations setting; without a choice the color scheme
 * follows the system (Mail: dark).
 */
import { accentVars, type Accent } from '@roedy/tokens';
import type { ModeName } from './settings.svelte.ts';

/** The account's choice: the colour scheme, `null` without one (the system's scheme). */
export interface ThemeChoice {
  mode: ModeName | null;
}

export interface Theme {
  mode: ModeName;
  /** Whether the dark colours apply (`isDarkMode()`, with "System" like the operating system). */
  dark: boolean;
  /** The colour of the app or area the page belongs to; `null`: the one in the app's style sheet. */
  accent: Accent | null;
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
 * Theme of the settings; `systemDark` is the operating system's choice for "System". An app with one colour sets it in
 * its style sheet and passes none here; one with several, like the hub with its areas, passes the page's as `accent`.
 */
export function themeOf(values: ThemeChoice, systemDark: boolean, accent: Accent | null = null): Theme {
  return { mode: modeName(values.mode), dark: isDarkMode(values.mode, systemDark), accent };
}

export function applyTheme(root: HTMLElement, theme: Theme): void {
  root.dataset.mode = theme.mode;
  applyAccent(root, theme.accent);
}

/**
 * Sets an app's colour on `root` (`<html>`), in place of the one before, also on its own before the first paint.
 * `null` takes it away, whoever set it there: the app's style sheet applies again.
 */
export function applyAccent(root: HTMLElement, accent: Accent | null): void {
  // Setting `null` removes a property.
  for (const [name, value] of Object.entries(accentVars(accent))) root.style.setProperty(name, value);
}

/**
 * Error colours of the guest pages (setup and sign-in): fixed values per
 * light/dark, as `style` for the root element.
 */
export function errorTones(dark: boolean): string {
  const soft = `color-mix(in oklab, #f097ad ${dark ? 18 : 24}%, var(--surface))`;
  return `--err: ${dark ? '#e08a9c' : '#d9677e'}; --errfg: ${dark ? '#f5abb9' : '#a3344a'}; --errsoft: ${soft}`;
}
