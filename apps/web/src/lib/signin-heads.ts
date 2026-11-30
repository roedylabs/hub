/**
 * Heading and intro of every form screen of the sign-in page in every
 * language, for the space the shell keeps for them on desktop: the overview
 * below them stays in the same place on every screen and in both languages.
 * The sign-in itself has its own frame now (`SignInShell`); its former heads
 * stay here as they were, so the reset screens keep their look until they
 * follow the new design.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/signin-heads.ts`).
 */
import type { IntroParts, StepHead } from '#lib/auth-layout.ts';
import { m } from '#lib/paraglide/messages.js';
import { locales } from '#lib/paraglide/runtime.js';

export function signInHeads(): StepHead[] {
  return locales.flatMap((locale) => {
    const o = { locale };
    const head = (title: string, intro: string): StepHead => {
      const parts: IntroParts = [intro, '', ''];
      return { title, long: parts, short: parts };
    };
    return [
      head(m.branding_login_title_ph({}, o), m.branding_login_text_ph({}, o)),
      head(m.login_head_otp_title({}, o), m.login_otp_intro({}, o)),
      head(m.login_head_bc_title({}, o), m.login_head_bc_intro({}, o)),
      head(m.login_forgot_title({}, o), m.login_forgot_intro({}, o)),
      head(m.login_newpw_title({}, o), m.login_newpw_intro({}, o)),
    ];
  });
}
