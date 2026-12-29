import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../base.css'), 'utf8');

it('draws the ring of a radio group’s option over the options beside it', () => {
  expect(css).toMatch(/\n\[role='radio'\]:focus-visible \{\s*z-index: 1;\s*\}/);
});

it('draws the focus ring inside what a browser makes a stop only because it scrolls', () => {
  const [, but] = /\n:focus-visible(:not\([^{]*\)) \{\s*outline-offset: calc\(-1 \* var\(--ring-w\)\);/.exec(css)!;
  const inside = (html: string) => {
    const at = document.createElement('div');
    at.innerHTML = html;
    return at.firstElementChild!.matches(but!);
  };
  for (const html of ['<main></main>', '<div class="scroll"></div>', '<div role="radiogroup"></div>'])
    expect(inside(html), html).toBe(true);
  for (const html of [
    '<a href="/hub/start"></a>',
    '<button type="button"></button>',
    '<input />',
    '<div role="region" tabindex="0"></div>',
  ])
    expect(inside(html), html).toBe(false);
});
