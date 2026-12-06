/**
 * What every step of the setup and the invitation passes to `AuthShell`: the
 * step bars (six; the sign-in's required setup three), the step overview, the heads of all steps (the space kept
 * above the overview), "Back" from step 2 on and the height levels. The
 * texts come from the flow's `copy`.
 *
 * Design: the "Roedy Hub" design canvas, pages "Setup" and "Invitation".
 * Taken over from Roedy Mail (`apps/web/src/lib/components/setup/frame.ts`).
 */
import type { Back, Bars, Overview } from '#lib/components/auth/types.ts';
import { DESK_LEVELS, MOB_LEVELS, SHARED_FIT, type FitTable, type MobLevel, type StepHead } from '#lib/auth-layout.ts';
import { m } from '#lib/paraglide/messages.js';
import type { Step, WizardFlow } from '#lib/wizard.svelte.ts';

/**
 * Mobile height levels of the setup: the shared ones with one more before the last. The last two are equally dense:
 * the fourth still shows the short intro (it fits a 360 × 780 phone on every step), the fifth drops it.
 */
export const SETUP_MOB_LEVELS: readonly MobLevel[] = [
  ...MOB_LEVELS.slice(0, 3),
  { ...MOB_LEVELS[3]!, intro: 'block', short: true },
  MOB_LEVELS[3]!,
];

/**
 * Window heights the setup's levels need: the shared table, on mobile measured with the six steps, the progress row
 * under the top bar and phones from 360 to 448 px wide (the password step is the largest: its panel plus 158 px for
 * top bar, progress row and action bar). Levels 0 and 1 keep the shared values.
 */
export const SETUP_FIT: FitTable = {
  ...SHARED_FIT,
  mob: { need: [964, 916, 701, 689, 635], card: [1156, 814, 766, 580, 490] },
};

/** A step's desktop levels with its own values per level (`extra[i]`). */
export function deskLevels<X extends object>(extra: readonly X[], own: object = {}) {
  return DESK_LEVELS.map((l, i) => ({ ...l, ...own, ...extra[Math.min(i, extra.length - 1)]! }));
}

/** A step's mobile levels with its own values per level; the last value also applies to the added level. */
export function mobLevels<X extends object>(extra: readonly X[], own: object = {}) {
  return SETUP_MOB_LEVELS.map((l, i) => ({ ...l, ...own, ...extra[Math.min(i, extra.length - 1)]! }));
}

export interface SetupFrame {
  bars: Bars;
  overview: Overview;
  heads: StepHead[];
  back: Back | undefined;
  fit: FitTable;
}

export function setupFrame(flow: WizardFlow, step: Step): SetupFrame {
  const n = flow.shown(step);
  return {
    bars: { n, total: flow.total, label: flow.copy.step(n) },
    overview: { label: flow.copy.stepsLabel(), items: flow.copy.steps(), current: n },
    heads: flow.copy.heads(),
    back: flow.canBack ? { label: m.setup_back(), onback: () => flow.back() } : undefined,
    fit: SETUP_FIT,
  };
}
