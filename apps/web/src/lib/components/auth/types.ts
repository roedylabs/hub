/**
 * Props shared by the guest pages' shell (`AuthFrame`, `AuthShell`).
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
