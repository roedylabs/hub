/**
 * What every step of the setup and the invitation passes to `AuthShell`: the
 * step bars (six; the sign-in's required setup three), the step overview, the heads of all steps (the space kept
 * above the overview) and "Back" from step 2 on. The texts come from the
 * flow's `copy`.
 *
 * Design: the "Roedy Hub" design canvas, pages "Setup" and "Invitation".
 * Taken over from Roedy Mail (`apps/web/src/lib/components/setup/frame.ts`).
 */
import type { SetupBack, SetupBars, SetupHead, SetupOverview } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import type { Step, WizardFlow } from '#lib/wizard.svelte.ts';

export interface SetupFrame {
  bars: SetupBars;
  overview: SetupOverview;
  heads: SetupHead[];
  back: SetupBack | undefined;
}

export function setupFrame(flow: WizardFlow, step: Step): SetupFrame {
  const n = flow.shown(step);
  return {
    bars: { n, total: flow.total, label: flow.copy.step(n) },
    overview: { label: flow.copy.stepsLabel(), items: flow.copy.steps(), current: n },
    heads: flow.copy.heads(),
    back: flow.canBack ? { label: m.setup_back(), onback: () => flow.back() } : undefined,
  };
}
