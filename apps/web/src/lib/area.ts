/**
 * The accent of a page: the fixed colour of the area it belongs to
 * (`COLORS` of `brand.ts`), the same for everyone. Start (the hub's
 * own pages: `/hub/start`, `/hub/start/notifications`) is honey, Account
 * (`/hub/account/…`) orchid and Administration (`/hub/admin/…`) lavender;
 * everything else – the guest pages (sign-in, setup, invitation, password
 * reset) and the error pages – belongs to Roedy Hub itself and is its
 * apricot. Nobody chooses an accent, and no stored setting changes it.
 */
import type { Accent } from '@roedy/tokens';
import { COLORS } from '#lib/brand.ts';
import { hubPageOf } from '#lib/routes.ts';
import { sectionOf } from '#lib/settings-nav.ts';

/**
 * The accent at `path`. `error` is a page shown in place of the one at the address (an error of the router or the
 * gateway, "Access denied", the maintenance page, the hub not answering): it is the hub's.
 */
export function areaAccent(path: string, error = false): Accent {
  if (error) return COLORS.hub;
  return COLORS[sectionOf(path) ?? (hubPageOf(path) ? 'start' : 'hub')];
}
