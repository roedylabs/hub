/**
 * What a step of a setup gives its frame (`SetupShell`, `CardFrame`), and the
 * rows of the summary on its last one (`SetupSummary`).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/components/auth/types.ts`).
 */
import type { IconName } from './icons.ts';
import type { AppLogo } from './logo.ts';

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

/** An entry of the summary: its tile (one of `icon`, `ini`, `logo` and `picture`), its texts and what stands at its end. */
export interface SetupSummaryRow {
  /** Its own among the rows. */
  key: string;
  icon?: IconName | undefined;
  /** Initials in place of the icon. */
  ini?: string | undefined;
  /** An app's logo in place of the icon. */
  logo?: AppLogo | undefined;
  /** The address of a picture that takes the place of the whole tile, such as a logo the user has chosen. */
  picture?: string | undefined;
  label: string;
  value: string;
  /** The value is an email address: it breaks after its signs, not in the middle of a word. */
  email?: boolean | undefined;
  /** Monospace like its field (a code). */
  mono?: boolean | undefined;
  /** The value is a placeholder ("••••"): wider letter spacing. */
  masked?: boolean | undefined;
  /** A second, quieter line, at the roomier levels only. */
  sub?: string | undefined;
  /** The second line always shows whole: at every level, and on more lines where it does not fit one. */
  subAlways?: boolean | undefined;
  /** "Change": back to the step of this entry. */
  onchange?: (() => void) | undefined;
  /** Without `onchange`: a green check with this text for screen readers and as its title ("Set up by Roedy Mail"). */
  done?: string | undefined;
}
