import { describe, expect, it } from 'vitest';
import { setupHeads } from '#lib/setup-heads.ts';

describe('setupHeads', () => {
  it('lists the headings of the six steps in English, then in German', () => {
    expect(setupHeads('Example Org').map((h) => h.title.replaceAll('­', ''))).toEqual([
      'Set up Example Org',
      'Create administrator',
      'Set password',
      'Multi-factor authentication',
      'Recovery codes',
      'All set?',
      'Example Org einrichten',
      'Administrator anlegen',
      'Passwort festlegen',
      'Multi-Faktor-Authentifizierung',
      'Wiederherstellungscodes',
      'Alles bereit?',
    ]);
  });

  it('keeps the room of the multi-factor heading at the common size, with soft hyphens', () => {
    // The step's own heading is smaller (`MFA_TITLE_CQI`); the room above the overview is the same on every step.
    const mfa = setupHeads('Example Org').filter((h) => h.title.startsWith('Multi'));
    expect(mfa.map((h) => h.title)).toEqual(['Multi-factor authen­tication', 'Multi-Faktor-Authenti­fizierung']);
    expect(mfa.map((h) => h.cqi)).toEqual([undefined, undefined]);
  });
});
