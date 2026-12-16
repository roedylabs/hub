/**
 * Trimming like Rust's `str::trim`, which the backend applies to inputs: it removes Unicode `White_Space` at both
 * ends. JavaScript's `String.prototype.trim` differs: it keeps U+0085 (next line), which Rust removes, and removes
 * U+FEFF (byte order mark), which Rust keeps.
 */

/** A `White_Space` character; each is a single UTF-16 unit. */
const WS = /\p{White_Space}/u;

/**
 * The value without Unicode `White_Space` at the start and the end (Rust `str::trim`). Goes inwards from both ends: a
 * pattern like `\p{White_Space}+$` would start anew at every space of a gap inside the text, in quadratic time.
 */
export function trimWs(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && WS.test(value.charAt(start))) start++;
  while (end > start && WS.test(value.charAt(end - 1))) end--;
  return value.slice(start, end);
}
