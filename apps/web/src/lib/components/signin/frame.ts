/**
 * What every form screen of "Reset password" passes to `AuthShell`: the
 * light/dark button (no step bars), the heads of all screens (the space kept
 * above the overview) and the overview of the reset.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/components/signin/frame.ts`).
 */
import type { Overview } from '#lib/components/auth/types.ts';
import type { StepHead } from '#lib/auth-layout.ts';
import { m } from '#lib/paraglide/messages.js';
import { signInHeads } from '#lib/signin-heads.ts';

export interface SignInFrame {
  themeToggle: boolean;
  heads: StepHead[];
  overview: Overview;
}

/** The screens of "Forgot password": the overview of the reset; `current` its item (from 1). */
export function resetFrame(current: number): SignInFrame {
  return {
    themeToggle: true,
    heads: signInHeads(),
    overview: {
      label: m.login_reset_flow_label(),
      items: [
        m.login_reset_flow_request(),
        m.login_reset_flow_mail(),
        m.login_reset_flow_new(),
        m.login_reset_flow_signin(),
      ],
      current,
    },
  };
}
