/**
 * The invitation page in tests: answers of the invitation API and a walk
 * through its steps as a person would take it. Not a test file: imported by
 * the page, adoption and accessibility tests.
 */
import { fireEvent, screen } from '@testing-library/svelte';
import { expect, vi } from 'vitest';
import type { InviteInfo } from '#lib/invite.svelte.ts';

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

async function click(name: string | RegExp) {
  await fireEvent.click(screen.getByRole('button', { name }));
}

async function type(label: string | RegExp, value: string) {
  await fireEvent.input(screen.getByLabelText(label), { target: { value } });
}

/**
 * From the loaded invitation through the steps up to `until` (2 account, 3 password, 4 multi-factor with the key
 * there, 5 recovery codes, 6 review; `done` presses "Activate account" too). `later`: "Set up later" on step 4 (an
 * invitation with `mfa_required: false`) leads straight to the review.
 */
export async function throughInvite(until: 2 | 3 | 4 | 5 | 6 | 'done', { later = false } = {}): Promise<void> {
  const at = (n: number) => until === 'done' || until >= n;
  await vi.waitFor(() =>
    expect(screen.getByRole('button', { name: 'Accept invitation' })).toHaveAttribute('aria-disabled', 'false'),
  );
  await click('Accept invitation');
  await vi.waitFor(() => expect(heading()).toHaveTextContent('Create your account'));
  if (!at(3)) return;
  await click('Continue');
  await vi.waitFor(() => expect(heading()).toHaveTextContent('Set password'));
  await type(/^Password$/, 'Safe-enough1');
  await type('Confirm password', 'Safe-enough1');
  if (!at(4)) return;
  await click('Continue');
  await vi.waitFor(() => expect(screen.getByLabelText('Verification code')).toBeEnabled());
  if (!at(5)) return;
  if (later) {
    await click('Set up later');
    await vi.waitFor(() => expect(heading()).toHaveTextContent('All set?'));
    if (until === 'done') await click('Activate account');
    return;
  }
  await type('Name', 'iPhone');
  await type('Verification code', '123456');
  await vi.waitFor(() => expect(heading()).toHaveTextContent('Recovery codes'));
  if (!at(6)) return;
  await fireEvent.click(screen.getByRole('checkbox', { name: 'I’ve saved the codes in a safe place' }));
  await click('Continue');
  await vi.waitFor(() => expect(heading()).toHaveTextContent('All set?'));
  if (until !== 'done') return;
  await click('Activate account');
}
