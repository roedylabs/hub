// The plain modules in Node without a bundler: ES modules with their exports – the tokens, and the gestures of
// `@roedy/ui/swipe` that a page without Svelte (an app's frame) imports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DEFAULT_ACCENT, MODES, renderTokensCss } from '@roedy/tokens';
import { SHEET_CLOSE_MS, sheetCloses } from '@roedy/ui/swipe';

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
