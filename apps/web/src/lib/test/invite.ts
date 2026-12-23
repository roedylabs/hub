/**
 * The invitation page in tests: answers of the invitation API and a walk
 * through its steps as a person would take it. Not a test file: imported by
 * the page, adoption and accessibility tests.
 */
import { fireEvent, screen } from '@testing-library/svelte';
import { expect, vi } from 'vitest';
import type { InviteInfo } from '#lib/invite.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

export const INVITE_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
export const INVITE_CODES = Array.from({ length: 10 }, (_, i) => `ABCD-EF${String(i + 2)}A`);

/**
 * An invitation for `email` from Alex Example; the organization requires multi-factor authentication for its role
 * (`mfa_required: false` offers "Set up later").
 */
export function inviteInfo(email = 'jordan@example.com', more: Partial<InviteInfo> = {}): InviteInfo {
  return {
    email,
    name: 'Jordan Hale',
    role: 'user',
    inviter: 'Alex Example',
    expires_at: '2026-12-03T10:00:00Z',
    expired: false,
    mfa_required: true,
    ...more,
  };
}

/** Answers of a whole invitation for `token`: loading, the key, its confirmation and the acceptance. */
export function inviteRoutes(token: string, info: InviteInfo = inviteInfo()) {
  return {
    [`GET invites/${token}`]: [{ body: info }],
    [`POST invites/${token}/totp`]: [
      { body: { secret: INVITE_SECRET, uri: `otpauth://totp/x?secret=${INVITE_SECRET}` } },
    ],
    [`POST invites/${token}/totp/verify`]: [{ body: { recovery_codes: INVITE_CODES, key: 'K1' } }],
    [`POST invites/${token}/accept`]: [
      {
        status: 201,
        body: { user: { id: token, email: info.email, display_name: 'Jordan Hale', role: 'user' } },
      },
    ],
  };
}

/** The step's heading. */
export function heading(): HTMLElement {
  return screen.getByRole('heading', { level: 1 });
}

async function click(name: string) {
  await fireEvent.click(screen.getByRole('button', { name }));
}

async function type(label: string, value: string) {
  await fireEvent.input(screen.getByLabelText(label), { target: { value } });
}

/** Waits as `vi.waitFor`, but looks more often: a way through six steps waits many times. */
export const soon = (check: () => void) => vi.waitFor(check, { interval: 5 });

/** The step with this heading shows. */
async function shows(title: string) {
  await soon(() => expect(heading()).toHaveTextContent(title));
}

/**
 * From the loaded invitation through the steps up to `until` (2 account, 3 password, 4 multi-factor with the key
 * there, 5 recovery codes, 6 review; `done` presses "Activate account" too), in the language that is on. `later`:
 * "Set up later" on step 4 (an invitation with `mfa_required: false`) leads straight to the review.
 */
export async function throughInvite(until: 2 | 3 | 4 | 5 | 6 | 'done', { later = false } = {}): Promise<void> {
  const at = (n: number) => until === 'done' || until >= n;
  await soon(() =>
    expect(screen.getByRole('button', { name: m.invite_accept() })).toHaveAttribute('aria-disabled', 'false'),
  );
  await click(m.invite_accept());
  await shows(m.invite_account_title());
  if (!at(3)) return;
  await click(m.setup_next());
  await shows(m.setup_pw_title());
  await type(m.setup_pw_label(), 'Safe-enough1');
  await type(m.setup_pw2_label(), 'Safe-enough1');
  if (!at(4)) return;
  await click(m.setup_next());
  await soon(() => expect(screen.getByLabelText(m.invite_otp_label())).toBeEnabled());
  if (!at(5)) return;
  if (later) {
    await click(m.invite_mfa_later());
    await shows(m.setup_review_title());
    if (until === 'done') await click(m.invite_activate());
    return;
  }
  await type(m.setup_app_label(), 'iPhone');
  await type(m.invite_otp_label(), '123456');
  await shows(m.setup_codes_title());
  if (!at(6)) return;
  await fireEvent.click(screen.getByRole('checkbox', { name: m.invite_saved() }));
  await click(m.setup_next());
  await shows(m.setup_review_title());
  if (until !== 'done') return;
  await click(m.invite_activate());
}
