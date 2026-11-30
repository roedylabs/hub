/**
 * What every setup step passes to `AuthShell`: the six step bars, the step
 * overview, the heads of all steps (the space kept above the overview),
 * "Back" from step 2 on, the setup's look (language and light/dark buttons,
 * side panel, tinted greyed-out button) and its height levels.
 *
 * Design: the "Roedy Hub" design canvas, page "Setup". Taken over from Roedy
 * Mail (`apps/web/src/lib/components/setup/frame.ts`).
 */
import type { Back, Bars, Overview } from '#lib/components/auth/types.ts';
import { DESK_LEVELS, MOB_LEVELS, SHARED_FIT, type FitTable, type MobLevel, type StepHead } from '#lib/auth-layout.ts';
import { m } from '#lib/paraglide/messages.js';
import { setupHeads } from '#lib/setup-heads.ts';
import { STEPS, type SetupFlow, type Step } from '#lib/setup.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';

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
  themeToggle: true;
  langToggle: true;
  panel: true;
  softOff: true;
  fit: FitTable;
}

export function setupFrame(flow: SetupFlow, step: Step): SetupFrame {
  return {
    bars: { n: step, total: STEPS, label: m.setup_step({ n: step }) },
    overview: {
      label: m.setup_steps_label(),
      items: [
        m.setup_step_token(),
        m.setup_step_admin(),
        m.setup_step_password(),
        m.setup_step_mfa(),
        m.setup_step_codes(),
        m.setup_step_review(),
      ],
      current: step,
    },
    heads: setupHeads(session.appName),
    back: flow.canBack ? { label: m.setup_back(), onback: () => flow.back() } : undefined,
    themeToggle: true,
    langToggle: true,
    panel: true,
    softOff: true,
    fit: SETUP_FIT,
  };
}
