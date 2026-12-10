/**
 * Initials of a name: the first letters of its first and last word, in upper case (`?` without a word). Plain
 * TypeScript without Svelte: the hub's frame (`src/frame/`, the app switcher's Account) shows them too.
 */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '?';
  const last = words.length > 1 ? (words.at(-1) ?? '') : '';
  return (first.charAt(0) + last.charAt(0)).toUpperCase();
}
