/**
 * Whom to credit for the places from GeoIP: `place_source` of `GET auth/sessions` and `GET admin/audit`
 * (`geoip::Attribution` on the server). DB-IP's free database is licensed under CC BY 4.0, which asks for the
 * credit where the places appear; MaxMind asks for it for GeoLite2.
 */
export interface PlaceSource {
  name: string;
  url: string;
}

/** The checked credit: a name and an `https://` link; anything else shows nothing. */
export function placeSource(value: unknown): PlaceSource | null {
  if (typeof value !== 'object' || value === null) return null;
  const { name, url } = value as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim() || typeof url !== 'string') return null;
  try {
    return new URL(url).protocol === 'https:' ? { name: name.trim(), url } : null;
  } catch {
    return null;
  }
}
