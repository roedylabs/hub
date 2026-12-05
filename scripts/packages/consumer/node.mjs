// The plain package in Node without a bundler: an ES module with its exports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DEFAULT_ACCENT, MODES, renderTokensCss } from '@roedy/tokens';

assert.equal(typeof DEFAULT_ACCENT, 'string');
assert.ok('dark' in MODES && 'light' in MODES);
// The published style sheet is the one the constants render.
const css = readFileSync(createRequire(import.meta.url).resolve('@roedy/tokens/tokens.css'), 'utf8');
assert.equal(css, renderTokensCss());
console.log('@roedy/tokens loads in Node');
