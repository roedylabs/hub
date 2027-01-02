// Svelte keeps the keyframes of a component to it: an `animation` that names those of another component does nothing,
// and nothing says so. Every component therefore brings its own or takes those of the design tokens, which are global
// (packages/tokens/src/tokens.ts).

import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { KEYFRAMES } from '../packages/tokens/src/tokens.ts';

const root = join(import.meta.dirname, '..');
const WORDS = new Set(
  (
    'none both forwards backwards normal reverse alternate alternate-reverse infinite running paused ' +
    'linear ease ease-in ease-out ease-in-out step-start step-end'
  ).split(' '),
);

/** The keyframes that the values of `animation` and `animation-name` in this CSS call for. */
function animations(css) {
  return [...css.matchAll(/(?<![\w-])animation(?:-name)?:\s*([^;}"`]+)/g)].flatMap(([, value]) => {
    // Without functions (`cubic-bezier(…)`, `var(…)`), also nested ones.
    for (let before; before !== value;) [before, value] = [value, value.replace(/[\w-]+\([^()]*\)/g, '')];
    return value.split(/[\s,]+/).filter((word) => /^-?[a-z_][\w-]*$/i.test(word) && !WORDS.has(word));
  });
}

test('the animations of a stylesheet are found by name', () => {
  const css = `
    a { animation: pop 240ms var(--ease-pop, cubic-bezier(0.2, 1.2, 0.3, 1)) both, fade 1s linear infinite; }
    b { animation: none; transition: transform 1s; }
    c { animation-name: glide; animation-duration: 2s; animation-delay: var(--card-delay, 0ms); }`;
  assert.deepEqual(animations(css), ['pop', 'fade', 'glide']);
});

test('every animation of a component has its keyframes', () => {
  const files = globSync(['apps/*/src/**/*.svelte', 'packages/*/src/**/*.svelte'], { cwd: root });
  assert.ok(files.length > 100, `only ${files.length} components found`);
  const missing = files.flatMap((file) => {
    const source = readFileSync(join(root, file), 'utf8').replace(/<!--[^]*?-->|\/\*[^]*?\*\//g, '');
    const css = /<style[^>]*>([^]*)<\/style>/.exec(source)?.[1] ?? '';
    const own = new Set([...css.matchAll(/@keyframes\s+([\w-]+)/g)].map(([, name]) => name));
    return animations(css)
      .filter((name) => !own.has(name) && !(name in KEYFRAMES))
      .map((name) => `${file}: ${name}`);
  });
  assert.deepEqual(missing, []);
});
