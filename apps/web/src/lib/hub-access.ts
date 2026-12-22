/**
 * The hub's own entries and who opens them: Hub and Account everyone, Admin the administrators. They are no apps and
 * have no menu of access: the role decides. A person's app access in Users lists them first, before the paired apps'
 * menus; a person's own apps (the profile) can list the ones `open`.
 */
import type { AppIconName } from '@roedy/tokens';
import { m } from '#lib/paraglide/messages.js';

/** One of the hub's entries for one person. */
export interface HubAccess {
  /** Its logo, as in the app switcher. */
  app: Extract<AppIconName, 'hub' | 'account' | 'admin'>;
  /** Its short name, as in the app switcher. */
  name: string;
  desc: string;
  /** Whether the person opens it. */
  open: boolean;
  /** What the person has: "Always", "Administrator" or "No access". */
  value: string;
}

/** The hub's entries for a person with the role Administrator (`admin`) or User. */
export function hubAccess(admin: boolean): HubAccess[] {
  const always = m.users_access_always();
  return [
    { app: 'hub', name: m.switcher_hub(), desc: m.search_hub_desc(), open: true, value: always },
    { app: 'account', name: m.switcher_account(), desc: m.search_account_desc(), open: true, value: always },
    {
      app: 'admin',
      name: m.switcher_admin(),
      desc: m.search_admin_desc(),
      open: admin,
      value: admin ? m.users_role_admin() : m.access_none(),
    },
  ];
}
