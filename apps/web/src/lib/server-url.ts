/**
 * The address of a Stalwart server as the backend's `normalize_server_url`
 * (`crates/server/src/mailer/system_mail.rs`) takes it, outside `.svelte.ts`
 * since the parsed `URL` is not state.
 */
import { trimWs } from '#lib/trim.ts';

/** A DNS label of a host name like the backend's `is_dns_label`. */
const DNS_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/**
 * The server address as the backend's `normalize_server_url` takes it: `https://` (`http://` only for `localhost` and
 * `127.0.0.1`), a host name or IPv4 address, an optional port, nothing else. Returns the origin, e.g.
 * `https://mail.example.com`, or the error code.
 */
export function serverOrigin(raw: string): { origin: string } | { error: 'required' | 'invalid' } {
  const value = trimWs(raw).replace(/\/+$/, '');
  if (value === '') return { error: 'required' };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { error: 'invalid' };
  }
  const host = url.hostname;
  const loopback = host === 'localhost' || host === '127.0.0.1';
  const scheme = url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
  const bare =
    url.username === '' && url.password === '' && url.pathname === '/' && !value.includes('?') && !value.includes('#');
  if (!scheme || !bare || !host.split('.').every((label) => DNS_LABEL.test(label))) return { error: 'invalid' };
  return { origin: url.origin };
}

/** Host with port of an origin from `serverOrigin`, e.g. `mail.example.com:8443`. */
export function hostOf(origin: string): string {
  return new URL(origin).host;
}
