/**
 * Heading and intro of every invitation step in every language, for the
 * space the shell keeps for them in two columns: the step overview below
 * them stays in the same place on every step and in both languages. Step 1
 * names the inviter (or "Your administrator" when their account is deleted).
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/invite-heads.ts`) in the
 * setup's six steps (`#lib/setup-heads.ts`).
 */
import type { IntroParts, StepHead } from '#lib/auth-layout.ts';
import { m } from '#lib/paraglide/messages.js';
import { locales } from '#lib/paraglide/runtime.js';
import { MFA_TITLE_CQI } from '#lib/setup-heads.ts';

export function invitationHeads(app: string, inviter: string | null): StepHead[] {
  return locales.flatMap((locale) => {
    const o = { locale };
    const plain = (text: string): IntroParts => [text, '', ''];
    const from = inviter || m.invite_from_fallback_subject({}, o);
    return [
      {
        title: m.invite_join_title({ app }, o),
        long: plain(m.invite_join_intro({ from }, o)),
        short: plain(m.invite_join_intro_short({ from }, o)),
      },
      {
        title: m.invite_account_title({}, o),
        long: plain(m.invite_account_intro({}, o)),
        short: plain(m.invite_account_intro_short({}, o)),
      },
      {
        title: m.setup_pw_title({}, o),
        long: plain(m.invite_pw_intro({}, o)),
        short: plain(m.setup_pw_intro_short({}, o)),
      },
      {
        title: m.setup_mfa_title({}, o),
        // Never breaks inside a word: "Authentifizierung" fits one line of the column.
        cqi: MFA_TITLE_CQI,
        long: plain(m.invite_mfa_intro({}, o)),
        short: plain(m.setup_mfa_intro_short({}, o)),
      },
      {
        title: m.setup_codes_title({}, o),
        long: plain(m.setup_codes_intro({}, o)),
        short: plain(m.setup_codes_intro_short({}, o)),
      },
      {
        title: m.setup_review_title({}, o),
        long: plain(m.invite_review_intro({}, o)),
        short: plain(m.setup_review_intro_short({}, o)),
      },
    ];
  });
}
