/**
 * Accounts for the tests of Administration › Security: two administrators (one without an authenticator app), a
 * member with and two without one (one suspended) and an invitation.
 */
import { TEST_USER } from '#lib/test/signed-in.ts';
import type { SecurityAccount } from '#lib/admin-security.svelte.ts';

export const ME: SecurityAccount = {
  id: TEST_USER.id,
  status: 'active',
  name: TEST_USER.name,
  email: TEST_USER.email,
  role: 'admin',
  mfa: true,
};
export const JORDAN: SecurityAccount = {
  id: 'u1',
  status: 'active',
  name: 'Jordan Hale',
  email: 'jordan@example.com',
  role: 'admin',
  mfa: false,
};
export const SAM: SecurityAccount = {
  id: 'u2',
  status: 'active',
  name: 'Sam Rivera',
  email: 'sam@example.com',
  role: 'user',
  mfa: false,
};
export const ROBIN: SecurityAccount = {
  id: 'u3',
  status: 'locked',
  name: null,
  email: 'robin@example.com',
  role: 'user',
  mfa: false,
};
export const KIM: SecurityAccount = {
  id: 'u4',
  status: 'active',
  name: 'Kim Novak',
  email: 'kim@example.com',
  role: 'user',
  mfa: true,
};
/** An invitation as an administrator: it sets its app up when it is accepted and never counts. */
export const INVITED: SecurityAccount = {
  id: 'i1',
  status: 'invited',
  name: null,
  email: 'casey@example.com',
  role: 'admin',
};

export const ACCOUNTS: SecurityAccount[] = [ME, JORDAN, SAM, ROBIN, KIM, INVITED];
/** Everybody who can sign in uses an authenticator app. */
export const ALL_SET: SecurityAccount[] = [ME, KIM, INVITED];
