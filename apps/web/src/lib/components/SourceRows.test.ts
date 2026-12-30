// Two rows on the page of any app: its name, its license and where its source code is. Together with the dialog they
// are tested on the hub's page (`routes/hub/admin/apps/hub/page.test.ts`).
import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SourceRows from '#lib/components/SourceRows.svelte';

const words = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
function show(source = 'https://git.example.com/team/mail') {
  const onlicenses = vi.fn();
  return { ...render(SourceRows, { name: 'Mail', source, license: 'MIT', onlicenses, isMobile: false }), onlicenses };
}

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
    ['http://git.example.com:3000/mail', 'git.example.com:3000'],
  ])('calls the place of %s %s', (source, host) => {
    expect(words(show(source).container.querySelector('.desc'))).toBe(`Under the MIT license, on ${host}.`);
  });

  it('opens the licenses, without leading anywhere', async () => {
    const view = show();
    // The row's address must not change the page's.
    expect(await fireEvent.click(view.getByRole('link', { name: 'Licenses of all packages' }))).toBe(false);
    expect(view.onlicenses).toHaveBeenCalledOnce();
  });
});
