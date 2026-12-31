/**
 * For an app's `vite.config.ts` (`@roedy/ui/vite`): the list of what others wrote in the app, with its license texts.
 * It runs in Node, so from the rest of the package it takes nothing but types.
 */
export { SERVER_PARTS, type FixedPart, type LicenseTexts } from './license-parts.ts';
export { licenses, type LicenseFile, type LicensesOptions, type ServerLicenses } from './licenses.ts';
