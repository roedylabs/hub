// Up to two rows on the page of any app: its name, its license and where its source code is. Together with the dialog
// they are tested on the pages (`routes/hub/admin/apps/hub/page.test.ts`, `…/[slug]/page.test.ts`).
import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SourceRows from '#lib/components/SourceRows.svelte';
import type { SourceCode } from '#lib/apps.ts';

const words = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const at = (url: string): SourceCode => ({ url, license: 'MIT' });
function show(source: SourceCode | null = at('https://git.example.com/team/mail'), list = true) {
  const onlicenses = list ? vi.fn() : null;
  return { ...render(SourceRows, { name: 'Mail', source, onlicenses, isMobile: false }), onlicenses };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the source code and the licenses of an app', () => {
  it('names the app, the license of its source code and where that is, and leads there', () => {
    const view = show();
    const rows = [...view.container.querySelectorAll('.row')];
    expect(rows.map((row) => [words(row.querySelector('.lbl')), words(row.querySelector('.desc'))])).toEqual([
      ['Source code', 'Under the MIT license, on git.example.com.'],
      ['Licenses', 'All packages that Mail ships, with their license texts.'],
    ]);
    const source = view.getByRole('link', { name: /^Source code of Mail/ });
    expect(source).toHaveAttribute('href', 'https://git.example.com/team/mail');
    expect(source).toHaveAttribute('target', '_blank');
    expect(source).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it.each([
    ['https://github.com/example/mail', 'GitHub'],
    ['https://www.github.com/example/mail', 'GitHub'],
    ['https://github.com.example.org/mail', 'github.com.example.org'],
    ['https://git.example.com:3000/mail', 'git.example.com:3000'],
  ])('calls the place of %s %s', (url, host) => {
    expect(words(show(at(url)).container.querySelector('.desc'))).toBe(`Under the MIT license, on ${host}.`);
  });

  it('names the whole address if the browser cannot read its host, as Firefox does with "xn--a"', () => {
    vi.stubGlobal(
      'URL',
      class {
        constructor() {
          throw new TypeError('Invalid URL');
        }
      },
    );
    const view = show(at('https://xn--a/mail'));
    expect(words(view.container.querySelector('.desc'))).toBe('Under the MIT license, on https://xn--a/mail.');
  });

  it('has only the row that an app has something for, without a line above it', () => {
    const only = (view: ReturnType<typeof show>) =>
      [...view.container.querySelectorAll('.row')].map((row) => [
        words(row.querySelector('.lbl')),
        row.classList.contains('first'),
      ]);
    expect(only(show(at('https://git.example.com/team/mail'), false))).toEqual([['Source code', true]]);
    expect(only(show(null))).toEqual([['Licenses', true]]);
    expect(only(show())).toEqual([
      ['Source code', true],
      ['Licenses', false],
    ]);
  });

  it('opens the licenses, without leading anywhere', async () => {
    const view = show();
    // The row's address must not change the page's.
    expect(await fireEvent.click(view.getByRole('link', { name: 'Licenses of all packages' }))).toBe(false);
    expect(view.onlicenses).toHaveBeenCalledOnce();
  });
});
