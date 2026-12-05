/**
 * Host of an address, e.g. for a link's text.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/url.ts`), only `hostOf`.
 */

/** Host with port if given; empty for anything that is not an http(s) address with a host. */
export function hostOf(url: string): string {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) && parsed.hostname ? parsed.host : '';
  } catch {
    return '';
  }
}
