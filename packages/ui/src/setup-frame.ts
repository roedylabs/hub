/**
 * What a step of a setup gives its frame (`SetupShell`, `CardFrame`).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/components/auth/types.ts`).
 */
import type { IconName } from './icons.ts';

/** Step bars: `total` bars, bar `n` long, bars up to `n` in the accent; `label` names them ("Step 2 of 7"). */
export interface SetupBars {
  n: number;
  total: number;
  label: string;
}

/** The primary button of a step. */
export interface SetupPrimary {
  label: string;
  /** After the label (default an arrow to the right). */
  icon?: IconName | undefined;
  /** Request running: spinner and `busyLabel` (default the label). */
  busy?: boolean | undefined;
  busyLabel?: string | undefined;
  /** Greyed out: Enter and a click go to `onblocked`. */
  disabled?: boolean | undefined;
  /**
   * A long label (the last step's "Finish setup"): where the pill is narrow (the phone's bottom bar, the action row
   * under the overview) it is set one step smaller with side padding, and in a bottom bar under 372 px the icon goes.
   */
  long?: boolean | undefined;
}

/** "Back" in the ⅓ slot left of the primary button. */
export interface SetupBack {
  label: string;
  onback: () => void;
}

/** Overview of the setup's steps in the left column (two columns only). */
export interface SetupOverview {
  label: string;
  items: readonly string[];
  /** Number of the current step (from 1). */
  current: number;
}
