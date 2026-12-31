// The plain modules in Node without a bundler: ES modules with their exports – the tokens, and what a page without
// Svelte (an app's frame) imports: the gestures of `@roedy/ui/swipe`, the pixels of a zoomed page, `@roedy/ui/zoom`,
// and where an address may break, `@roedy/ui/email`. And the list of licenses that the build before has written.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DEFAULT_ACCENT, MODES, renderTokensCss } from '@roedy/tokens';
import { emailParts } from '@roedy/ui/email';
import { SHEET_CLOSE_MS, sheetCloses } from '@roedy/ui/swipe';
import { SERVER_PARTS } from '@roedy/ui/vite';
import { rectOf, zoomOf } from '@roedy/ui/zoom';

assert.equal(typeof DEFAULT_ACCENT, 'string');
assert.ok('dark' in MODES && 'light' in MODES);
// The published style sheet is the one the constants render.
const css = readFileSync(createRequire(import.meta.url).resolve('@roedy/tokens/tokens.css'), 'utf8');
assert.equal(css, renderTokensCss());
console.log('@roedy/tokens loads in Node');

// A sheet released past 30 % of its height closes, one released before springs back.
assert.equal(sheetCloses(130, 400, 0), true);
assert.equal(sheetCloses(100, 400, 0), false);
assert.equal(typeof SHEET_CLOSE_MS, 'number');
console.log('@roedy/ui/swipe loads in Node');

// What stands 110 px down the window of a page at 110 % is 100 of its own pixels down.
const zoomed = { currentCSSZoom: 1.1, getBoundingClientRect: () => ({ top: 110 }) };
assert.equal(zoomOf(zoomed), 1.1);
assert.equal(Math.round(rectOf(zoomed).top), 100);
console.log('@roedy/ui/zoom loads in Node');

assert.deepEqual(emailParts('alex@example.com'), ['alex@', 'example.', 'com']);
console.log('@roedy/ui/email loads in Node');

const list = JSON.parse(readFileSync('build/licenses.json', 'utf8'));
for (const name of ['svelte', '@roedy/ui', '@roedy/tokens']) {
  const texts = list.packages.find((pkg) => pkg.name === name)?.texts ?? [];
  assert.ok(texts.length && texts.every((i) => list.texts[i]), `${name} is not in the list with its license text`);
}
assert.ok(!('incomplete' in list));
// The texts for the parts of a server come along in the package.
for (const { texts } of Object.values(SERVER_PARTS)) for (const file of texts) assert.ok(readFileSync(file).length);
console.log('@roedy/ui/vite lists the licenses of the app');
