/**
 * Links of the organisation (`org` from `public/config`): check and short form
 * for the footers (the error pages' links, the privacy policy on Settings ›
 * Profile). The backend only accepts `http(s)://` addresses with a host; the check
 * here also keeps unexpected values away from foreign schemes.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/links.ts`).
 */

/**
 * Address of a link (without the scheme `https://`), but only
 * `http(s)`; otherwise `null`. The checked, complete address is returned –
 * `https:example.com`, for example, would otherwise mean a path in the app in `href`.
 */
export function linkHref(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  const href = /^[a-z]+:/i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Banner link check: only `https://` with a dot in the host – like the backend. */
export function urlOk(value: string): boolean {
  return /^https:\/\/[^\s/]+\.[^\s/]+/.test(value.trim());
}

/** Short address: without the scheme, `www.` and the trailing slash. */
export function shortHref(value: string): string {
  return value
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/^www\./, '')
    .replace(/\/$/, '');
}

/** An address for `mailto:` like `is_address` of the mail templates – without whitespace, `?` and control characters, with parts before and after the `@`. */
export function isAddress(value: string): boolean {
  return /^[^\s?@\p{Cc}]+@[^\s?@\p{Cc}]+$/u.test(value);
}

/** Help center, legal notice, privacy policy and terms of use for the footers (`href`, otherwise `null`). */
export interface LegalLinks {
  help: string | null;
  imprint: string | null;
  privacy: string | null;
  terms: string | null;
}

/** Footers: only checked links of the organisation. */
export function legalLinksOf(org: Partial<Record<keyof LegalLinks, string | null>> | null | undefined): LegalLinks {
  const href = (value: string | null | undefined) => (value ? linkHref(value) : null);
  return { help: href(org?.help), imprint: href(org?.imprint), privacy: href(org?.privacy), terms: href(org?.terms) };
}
