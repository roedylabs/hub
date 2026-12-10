/**
 * Heading and intro of every setup step in every language, for the space the
 * shell keeps for them on desktop: the step overview below them stays in the
 * same place on every step and in both languages. No intro holds anything
 * typed, so the space never changes while typing.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/setup-heads.ts`).
 */
import type { IntroParts, StepHead } from '#lib/auth-layout.ts';
import { m } from '#lib/paraglide/messages.js';
import { locales } from '#lib/paraglide/runtime.js';

/** Largest size of the multi-factor step's heading in `cqi` of its column (the other steps: 13.7). */
export const MFA_TITLE_CQI = 11.2;

export function setupHeads(app: string): StepHead[] {
  return locales.flatMap((locale) => {
    const o = { locale };
    const plain = (text: string): IntroParts => [text, '', ''];
    return [
      {
        title: m.setup_token_title({ app }, o),
        long: plain(m.setup_token_intro({}, o)),
        short: plain(m.setup_token_intro_short({}, o)),
      },
      {
        title: m.setup_admin_title({}, o),
        long: plain(m.setup_admin_intro({}, o)),
        short: plain(m.setup_admin_intro_short({ app }, o)),
      },
      {
        title: m.setup_pw_title({}, o),
        long: plain(m.setup_pw_intro({}, o)),
        short: plain(m.setup_pw_intro_short({}, o)),
      },
      {
        // The step's own heading is capped at `MFA_TITLE_CQI` and never breaks inside a word; the room kept for it is
        // that of the common size with soft hyphens, so the overview stays where it is on every step.
        title: m.setup_mfa_title_hyphenated({}, o),
        long: plain(m.setup_mfa_intro({}, o)),
        short: plain(m.setup_mfa_intro_short({}, o)),
      },
      {
        title: m.setup_codes_title({}, o),
        long: plain(m.setup_codes_intro({}, o)),
        short: plain(m.setup_codes_intro_short({}, o)),
      },
      {
        title: m.setup_review_title({}, o),
        long: plain(m.setup_review_intro({}, o)),
        short: plain(m.setup_review_intro_short({}, o)),
      },
    ];
  });
}
