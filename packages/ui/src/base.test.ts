import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../base.css'), 'utf8');

it('draws the ring of a radio group’s option over the options beside it', () => {
  expect(css).toMatch(/\n\[role='radio'\]:focus-visible \{\s*z-index: 1;\s*\}/);
});

it('draws no focus ring where only a script puts the focus, but keeps it for whatever may be a control', () => {
  const [, list] = /\n(\[tabindex='-1'\][^{]*:focus) \{\s*outline: none;\s*\}/.exec(css)!;
  const bare = (html: string) => {
    const at = document.createElement('div');
    at.innerHTML = html;
    return at.firstElementChild!.matches(list!.replaceAll(':focus', ''));
  };
  for (const html of [
    '<h1 tabindex="-1"></h1>',
    '<main tabindex="-1"></main>',
    '<span role="status" tabindex="-1"></span>',
    '<div role="dialog" aria-modal="true" tabindex="-1"></div>',
  ])
    expect(bare(html), html).toBe(true);
  for (const html of [
    '<button type="button" tabindex="-1"></button>',
    '<a href="/hub/start" role="menuitem" tabindex="-1"></a>',
    '<div role="option" tabindex="-1"></div>',
    '<div role="region" tabindex="0"></div>',
  ])
    expect(bare(html), html).toBe(false);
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
