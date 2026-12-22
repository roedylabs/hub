import { describe, expect, it } from 'vitest';
import { invitationHeads } from '#lib/invite-heads.ts';
import { setupHeads } from '#lib/setup-heads.ts';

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
      'Roedy Hub beitreten',
      'Konto anlegen',
      'Passwort festlegen',
      'Multi-Faktor-Authentifizierung',
      'Wiederherstellungscodes',
      'Alles bereit?',
    ]);
  });

  it('names who invited in the first step’s intro, or the administration', () => {
    const intros = (inviter: string | null) => {
      const heads = invitationHeads('Roedy Hub', inviter);
      return [heads[0]!, heads[6]!].map((h) => h.short.join(''));
    };
    expect(intros('Alex Example')).toEqual(['Alex Example has invited you.', 'Alex Example hat Sie eingeladen.']);
    expect(intros(null)).toEqual(['Your administrator has invited you.', 'Ihre Administration hat Sie eingeladen.']);
  });

  it('keeps the same room for the multi-factor heading as the setup: the common size, with soft hyphens', () => {
    const mfa = (heads: { title: string; cqi?: number | undefined }[]) =>
      heads.filter((h) => h.title.startsWith('Multi')).map((h) => [h.title, h.cqi]);
    expect(mfa(invitationHeads('Roedy Hub', null))).toEqual(mfa(setupHeads('Roedy Hub')));
    expect(mfa(invitationHeads('Roedy Hub', null)).map(([, cqi]) => cqi)).toEqual([undefined, undefined]);
  });
});
