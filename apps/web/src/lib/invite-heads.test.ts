import { describe, expect, it } from 'vitest';
import { invitationHeads } from '#lib/invite-heads.ts';
import { m } from '#lib/paraglide/messages.js';
import { setupHeads } from '#lib/setup-heads.ts';

const german = { locale: 'de' } as const;
/** Without the soft hyphens of the German headings. */
const plain = (text: string) => text.replaceAll('\u00ad', '');

describe('invitationHeads', () => {
  it('lists the headings of the six steps in English, then in German', () => {
    expect(invitationHeads('Roedy Hub', 'Alex Example').map((h) => plain(h.title))).toEqual([
      'Join Roedy Hub',
      'Create your account',
      'Set password',
      'Multi-factor authentication',
      'Recovery codes',
      'All set?',
      m.invite_join_title({ app: 'Roedy Hub' }, german),
      m.invite_account_title({}, german),
      m.setup_pw_title({}, german),
      m.setup_mfa_title({}, german),
      plain(m.setup_codes_title({}, german)),
      m.setup_review_title({}, german),
    ]);
  });

  it('names who invited in the first step’s intro, or the administration', () => {
    const intros = (inviter: string | null) => {
      const heads = invitationHeads('Roedy Hub', inviter);
      return [heads[0]!, heads[6]!].map((h) => h.short.join(''));
    };
    expect(intros('Alex Example')).toEqual([
      'Alex Example has invited you.',
      m.invite_join_intro_short({ from: 'Alex Example' }, german),
    ]);
    expect(intros(null)).toEqual([
      'Your administrator has invited you.',
      m.invite_join_intro_short({ from: m.invite_from_fallback_subject({}, german) }, german),
    ]);
  });

  it('keeps the same room for the multi-factor heading as the setup: the common size, with soft hyphens', () => {
    const mfa = (heads: { title: string; cqi?: number | undefined }[]) =>
      heads.filter((h) => h.title.startsWith('Multi')).map((h) => [h.title, h.cqi]);
    expect(mfa(invitationHeads('Roedy Hub', null))).toEqual(mfa(setupHeads('Roedy Hub')));
    expect(mfa(invitationHeads('Roedy Hub', null)).map(([, cqi]) => cqi)).toEqual([undefined, undefined]);
  });
});
