/**
 * Whom to credit for the places from GeoIP: `place_sources` of `GET auth/sessions` and `GET admin/audit`
 * (`geoip::Attribution` on the server), the makers of the databases the places shown came from. DB-IP's free
 * database is licensed under CC BY 4.0, which asks for the credit where the places appear; MaxMind asks for it for
 * GeoLite2.
 */
export interface PlaceSource {
  name: string;
  url: string;
}

/** One checked credit: a name and an `https://` link; anything else is left out. */
function placeSource(value: unknown): PlaceSource | null {
  if (typeof value !== 'object' || value === null) return null;
  const { name, url } = value as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim() || typeof url !== 'string') return null;
  try {
    return new URL(url).protocol === 'https:' ? { name: name.trim(), url } : null;
  } catch {
    return null;
  }
}

/** The checked credits of a response; `known` (earlier pages) first, each name once. */
export function placeSources(value: unknown, known: readonly PlaceSource[] = []): PlaceSource[] {
  const found = Array.isArray(value) ? value.map(placeSource).filter((s): s is PlaceSource => s !== null) : [];
  const all = [...known];
  for (const source of found) if (!all.some((s) => s.name === source.name)) all.push(source);
  return all;
}
