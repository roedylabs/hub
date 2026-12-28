/** Email address, as checked by `auth::email` in the backend.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/email.ts`).
 */
const EM = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isEmail(value: string): boolean {
  return EM.test(value);
}

/**
 * The parts of an address, to be set with a `<wbr>` between them: a long one wraps after "@", ".", "-" and "_", not in
 * the middle of a word.
 */
export function emailParts(value: string): string[] {
  return value.split(/(?<=[@._-])/);
}
