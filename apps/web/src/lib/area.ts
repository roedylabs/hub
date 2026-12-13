/**
 * The accent of a page: the fixed colour of the area it belongs to
 * (`APP_COLORS` of `@roedy/tokens`), the same for everyone. Account
 * (`/settings/…`) is orchid and Administration (`/admin/…`) lavender;
 * everything else – the hub's home, the guest pages (sign-in, setup,
 * invitation, password reset) and the error pages – is the hub's apricot.
 * Nobody chooses an accent, and neither the stored settings nor the branding
 * change it.
 */
import { APP_COLORS, type AccentName } from '@roedy/tokens';
import { sectionOf } from '#lib/settings-nav.ts';

/**
 * The accent at `path`. `error` is a page shown in place of the one at the address (an error of the router or the
 * gateway, "Access denied", the maintenance page, the hub not answering): it is the hub's.
 */
export function areaAccent(path: string, error = false): AccentName {
  if (error) return APP_COLORS.hub;
  const section = sectionOf(path);
  return section === 'account' ? APP_COLORS.account : section === 'admin' ? APP_COLORS.admin : APP_COLORS.hub;
}
