/**
 * The licenses of everything the hub ships, from the list its build writes (`vite/licenses.ts`), and where its own
 * source code is.
 */
import { appFetch, LicenseStore } from '@roedy/ui';

/** The source code of the hub. */
export const SOURCE_URL = 'https://github.com/roedylabs/hub';

/** Loaded when the dialog opens for the first time, and kept. */
export const licenses = new LicenseStore({ url: '/_hub/licenses.json', fetch: appFetch });
