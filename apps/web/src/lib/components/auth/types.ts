/**
 * Props shared by the guest pages' shell (`AuthFrame`, `AuthShell`, `AuthResult`).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/components/auth/types.ts`).
 */
import type { IconName } from '@roedy/ui';

/** Step bars: `total` bars, bar `n` long, bars up to `n` in the accent; `label` names them ("Step 2 of 7"). */
export interface Bars {
  n: number;
  total: number;
  label: string;
}

export interface Primary {
  label: string;
  icon: IconName;
  /** Request running: spinner and `busyLabel`. */
  busy?: boolean;
  busyLabel?: string;
  /** Greyed out and inert. */
  disabled?: boolean;
  /**
   * A long label (the last step's "Finish setup"): where the pill is narrow (the phone's bottom bar, the action row
   * under the overview) it is set one step smaller with side padding, and in a bottom bar under 372 px the icon goes.
   */
  long?: boolean;
}

/** "Back" in the ⅓ slot left of the primary button. */
export interface Back {
  label: string;
  onback: () => void;
}

/** Overview of the page family's screens in the left column (two columns only). */
export interface Overview {
  label: string;
  items: string[];
  /** Number of the current screen (from 1). */
  current: number;
}

export interface ResultChips {
  /** Names the list (`<ul aria-label>`); without it the chips are a plain row. */
  label?: string;
  items: { icon: IconName; text: string }[];
  /** Shown at every level (otherwise hidden at the denser ones). */
  always?: boolean;
}

export interface ResultProgress {
  text: string;
  /** Time the bar takes to fill once. */
  ms: number;
  /** Widest the bar gets (px; default 280). */
  width?: number;
}

export interface ResultPrimary {
  label: string;
  icon: IconName;
  /** The icon before the label (back-type actions). */
  iconLeft?: boolean;
  /** Request running: spinner and `busyLabel`, takes no clicks. */
  busy?: boolean | undefined;
  busyLabel?: string | undefined;
  /** Greyed out (a lock runs; the screen says why): takes no clicks. */
  disabled?: boolean | undefined;
  /** Own padding on desktop and in the mobile bottom bar (default: 0 18px and 0 22px). */
  pad?: { desk: string; mob: string } | undefined;
  onclick: () => void;
}

export interface ResultQuiet {
  label: string;
  icon?: IconName;
  /** `button`: a full-width secondary button (desktop on `--surface2`, the mobile bar on `--surface`); default a text button. */
  look?: 'text' | 'button' | undefined;
  onclick: () => void;
}
