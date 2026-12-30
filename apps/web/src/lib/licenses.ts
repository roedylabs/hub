/**
 * What the hub's page in Administration › Apps says about its source code, and the licenses of everything it ships, from
 * the list its build writes (`vite/licenses.ts`).
 */
import { appFetch, LicenseStore } from '@roedy/ui';

/** The source code of the hub. */
export const SOURCE_URL = 'https://github.com/roedylabs/hub';

/** The license it is under. */
export const LICENSE = 'AGPL-3.0';

/** Loaded when the dialog opens for the first time, and kept. */
export const licenses = new LicenseStore({ url: '/_hub/licenses.json', fetch: appFetch });
