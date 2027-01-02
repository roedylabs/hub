import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { network, waitText } from '@roedy/ui';
import { FieldErrors, type Say } from '#lib/field-errors.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { ProfilePage, type ProfileMe } from '#lib/profile.svelte.ts';
import { SecurityPage } from '#lib/security.svelte.ts';
import { mockApi } from '#lib/state/fetch-mock.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { NO_MAIL, SystemMailPage } from '#lib/system-mail.svelte.ts';
import { resetSignedIn, signIn } from '#lib/test/signed-in.ts';

type Locale = 'en' | 'de';

beforeEach(() => {
  signIn('user');
});

afterEach(() => {
  resetSignedIn();
  network.forget();
  vi.unstubAllGlobals();
});

describe('FieldErrors', () => {
  it('shows what it is given, and drops the error of a field that changes', () => {
    const errors = new FieldErrors<'name' | 'pw' | 'code'>();
    expect(errors.texts).toEqual({});
    errors.show({ name: () => 'no name', pw: () => 'no password' });
    expect(errors.texts).toEqual({ name: 'no name', pw: 'no password' });
    errors.clear('name');
    errors.clear('code');
    expect(errors.texts).toEqual({ pw: 'no password' });
    errors.show({ code: () => 'no code' });
    expect(errors.texts).toEqual({ code: 'no code' });
    errors.show({});
    expect(errors.texts).toEqual({});
  });

  it('leaves what it was given as it is', () => {
    const errors = new FieldErrors<'name'>();
    const given: { name?: Say } = { name: () => 'no name' };
    errors.show(given);
    errors.clear('name');
    expect(Object.keys(given)).toEqual(['name']);
  });
});

// Another tab changes the language while the page is open with its errors: they follow.
describe('an error that shows is said in the language there is by now', () => {
  /** The same texts, first in English, then in German. */
  function follows(said: () => unknown, expected: (locale: Locale) => unknown) {
    expect(said()).toEqual(expected('en'));
    prefs.set({ lang: 'de' });
    expect(said()).toEqual(expected('de'));
    expect(expected('de')).not.toEqual(expected('en'));
  }

  it('on Security, in the forms of the password, an authenticator app and the recovery codes', async () => {
    const page = new SecurityPage();
    page.openPassword();
    await page.changePassword();
    page.totpMode = 'setup';
    await page.confirmTotp();
    page.openRegen();
    await page.regenerate();
    follows(
      () => [page.pwErr, page.tErr, page.rcErr],
      (locale) => {
        const pw = m.sec_pw_empty({}, { locale });
        const code = m.sec_code_empty({}, { locale });
        return [
          { nw: m.sec_pw_rules({}, { locale }), cur: pw },
          { name: m.sec_add_name_err({}, { locale }), pw, code },
          { pw, code },
        ];
      },
    );
    page.dispose();
  });

  it('on Security, what the server refuses', async () => {
    const wrong = { status: 422, body: { error: 'invalid_code' } };
    mockApi({
      'PUT auth/password': [{ status: 422, body: { error: 'invalid_password' } }],
      'DELETE auth/totp/devices/t1': [wrong],
      'POST auth/recovery-codes': [{ status: 429, body: { error: 'rate_limited', retry_after: 900 } }],
      'POST auth/passkeys/options': [{ body: { publicKey: { challenge: 'AA', user: { id: 'AA' } } } }],
      'POST auth/tokens': [
        { status: 422, body: { error: 'invalid', fields: { name: { code: 'taken' } } } },
        { status: 409, body: { error: 'too_many_tokens' } },
      ],
    });
    const exists = () => Promise.reject(new DOMException('', 'InvalidStateError'));
    vi.stubGlobal('navigator', { ...navigator, credentials: { create: exists } });
    const page = new SecurityPage({}, true);
    page.devices = [{ id: 't1', name: 'iPhone', created_at: '2026-09-01T10:00:00Z', last_used_at: null }];
    page.openPassword();
    for (const field of ['pwNew', 'pwConf', 'pwCur'] as const) page.setPw(field, 'Secret-12345');
    page.setPwOtp('123456');
    await page.changePassword();
    page.askRemove('t1');
    page.setTPw('Secret-12345');
    page.setTCode('123456');
    await page.confirmTotp();
    page.openRegen();
    page.setRcPw('Secret-12345');
    page.setRcCode('123456');
    await page.regenerate();
    for (const form of [page.passkeys, page.tokens]) {
      form.openAdd();
      form.setName('Example');
      form.setPw('Secret-12345');
      form.setCode('123456');
      await form.add();
    }
    await page.tokens.add();
    const { passkeys, tokens } = page;
    follows(
      () => [page.pwErr, page.tErr, page.rcLocked, passkeys.msg, tokens.err, tokens.msg],
      (locale) => [
        { cur: m.sec_pw_wrong({}, { locale }) },
        { code: m.sec_code_wrong_app({ name: 'iPhone' }, { locale }) },
        m.sec_codes_locked({ wait: waitText(900) }, { locale }),
        m.pk_exists({}, { locale }),
        { name: m.tk_taken({}, { locale }) },
        m.tk_too_many({}, { locale }),
      ],
    );
    page.dispose();
  });

  it('on Profile, for the name, a new address and its link', async () => {
    mockApi({ 'POST auth/me/email/resend': [{ status: 502, body: { error: 'mail_failed' } }] });
    const page = new ProfilePage();
    const me: Partial<ProfileMe> = {
      id: '01JUSER',
      email: 'alex@example.com',
      display_name: 'Alex',
      email_change: { email: 'new@example.com', expires_at: '2026-10-27T12:00:00Z' },
    };
    page.me = me as ProfileMe;
    page.editName();
    page.setName(' ');
    await page.saveName();
    page.openEmail();
    await page.sendLink();
    await page.resend();
    follows(
      () => [page.nameErr, page.emErr, page.pendErr],
      (locale) => [
        m.prof_name_err({}, { locale }),
        { addr: m.prof_em_bad({}, { locale }), pw: m.prof_pw_empty({}, { locale }) },
        m.profile_resend_failed({}, { locale }),
      ],
    );
    page.dispose();
  });

  it('on Email, for why the connection fails: as stored, and as “Test connection” just found', async () => {
    signIn('admin');
    const account = { server_url: 'https://mail.example.com', user: 'noreply@example.com', has_secret: true };
    const checked = { status: 'err', reason: 'auth_failed', checked_at: '2026-10-27T12:00:00Z' };
    mockApi({
      'GET admin/system-mail': [{ body: { ...NO_MAIL, ...account, ...checked } }],
      'POST admin/system-mail/test': [
        { status: 429, body: { error: 'mail_failed', reason: 'auth_locked', retry_after: 600 } },
      ],
    });
    const page = new SystemMailPage(() => {});
    await page.load();
    follows(
      () => page.errText,
      (locale) => m.email_err_auth_password({}, { locale }),
    );
    prefs.set({ lang: 'en' });
    await page.test();
    follows(
      () => page.errText,
      (locale) => m.email_err_locked({ wait: waitText(600) }, { locale }),
    );
    page.dispose();
  });
});
