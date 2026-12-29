/**
 * The parts of an address, to be set with a `<wbr aria-hidden="true">` between them: where a line has no room for all
 * of it, it goes on in the next one after "@", ".", "-" or "_", not in the middle of a word. Hidden from screen
 * readers, since a name put together from the parts would have a space at each.
 *
 * Taken over from the hub's web app (`apps/web/src/lib/email.ts`).
 */
export function emailParts(value: string): string[] {
  return value.split(/(?<=[@._-])/);
}
