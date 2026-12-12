/**
 * Initials of a name: the first letters of its first and last word, in upper case (`?` without a word). A letter is
 * a code point, not a UTF-16 unit: one outside the basic plane stays whole. Plain TypeScript without Svelte: the hub's
 * frame (`src/frame/`, the app switcher's Account) shows them too.
 */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '?';
  const last = words.length > 1 ? (words.at(-1) ?? '') : '';
  return (letter(first) + letter(last)).toUpperCase();
}

/** The first code point of a word. */
function letter(word: string): string {
  return [...word][0] ?? '';
}
