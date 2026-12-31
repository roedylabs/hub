/**
 * What Administration › Apps says about the source code of the hub, and the licenses of everything that the hub and the
 * apps ship. The hub's list is from its build (`vite/licenses.ts`); an app has its own, and the hub asks it for that
 * (`api::licenses` of the server).
 */
import { API_BASE, ApiError, appFetch, LicenseStore } from '@roedy/ui';
import { lostAccess } from '#lib/access.ts';
import type { SourceCode } from '#lib/apps.ts';

/** The source code of the hub. */
export const SOURCE: SourceCode = { url: 'https://github.com/roedylabs/hub', license: 'AGPL-3.0' };

/** The hub's, loaded when the dialog opens for the first time, and kept. */
export const licenses = new LicenseStore({ url: '/_hub/licenses.json', fetch: appFetch });

/** Those of the app `slug`; as everywhere in Administration, 401 and 403 reload the account. */
export function licensesOf(slug: string): LicenseStore {
  return new LicenseStore({
    url: `${API_BASE}/admin/apps/${slug}/licenses`,
    fetch: async (input, init) => {
      const res = await appFetch(input, init);
      if (!res.ok) lostAccess(new ApiError(res.status, {}));
      return res;
    },
  });
}
