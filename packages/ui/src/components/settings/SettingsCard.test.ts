// A card's tile: a symbol, a logo or an app's icon; a card without a head: the box alone, named by the page's heading
// (the users' list), and a banner on its own; what stands under the box.
import { render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppLogo } from '../../logo.ts';
import { TASKS } from '../../logos.test.data.ts';
import { violations } from '../../testing/axe.ts';
import SettingsCard from './SettingsCard.svelte';

const html = (markup: string) => createRawSnippet(() => ({ render: () => markup }));

afterEach(() => {
  document.body.innerHTML = '';
});

describe('SettingsCard tile', () => {
  const symbol = { icon: 'ti-apps', bg: 'var(--rose)', fg: 'var(--rose-ink)' } as const;
  const shown = (tile: (typeof symbol & { img?: string | null }) | { logo: AppLogo }) => {
    const { container } = render(SettingsCard, { id: 'acc', title: 'Account', tile, isMobile: false });
    return container.querySelector<HTMLElement>('.htile')!;
  };

  it('shows a symbol on the colour given', () => {
    const tile = shown(symbol);
    expect(tile.querySelector('.tabler-icon-apps')).not.toBeNull();
    expect(tile.style.background).toBe('var(--rose)');
    expect(tile.style.color).toBe('var(--rose-ink)');
    expect(tile).not.toHaveClass('flat');
  });

  it('lets a logo fill it, flat and without a colour behind it', () => {
    const tile = shown({ logo: TASKS });
    expect(tile.querySelector('[data-app="tasks"]')).toHaveClass('framed');
    expect(tile).toHaveClass('flat');
    expect(tile.style.background).toBe('');
  });

  it('lets another app’s icon fill it the same way, and shows the symbol for an app without one', () => {
    const tile = shown({ ...symbol, img: '/icon.svg' });
    expect(tile.querySelector('img')).toHaveAttribute('src', '/icon.svg');
    expect(tile).toHaveClass('flat');
    expect(tile.style.background).toBe('');
    expect(tile.querySelector('.tabler-icon-apps')).toBeNull();
    const without = shown({ ...symbol, img: null });
    expect(without.querySelector('.tabler-icon-apps')).not.toBeNull();
    expect(without.style.background).toBe('var(--rose)');
  });
});

describe('SettingsCard without a head', () => {
  it('keeps its head by default, named by its title', () => {
    const view = render(SettingsCard, { id: 'acc', title: 'Account', isMobile: false, children: html('<p>Rows</p>') });
    expect(view.getByRole('region', { name: 'Account' })).toHaveClass('card');
    expect(view.getByRole('heading', { level: 2, name: 'Account' })).toBeInTheDocument();
  });

  it('drops the head with `labelledby` and is named by the page’s heading', async () => {
    document.body.insertAdjacentHTML('afterbegin', '<main><h1 id="st-h1">Users</h1></main>');
    const view = render(SettingsCard, {
      id: 'people',
      labelledby: 'st-h1',
      pad: 'none',
      isMobile: false,
      children: html('<ul aria-label="People"><li>Alex</li></ul>'),
    });
    const card = view.getByRole('region', { name: 'Users' });
    expect(card.querySelector('.head')).toBeNull();
    expect(view.queryByRole('heading', { level: 2 })).toBeNull();
    expect(card.querySelector('.box')).toHaveStyle({ padding: '0px' });
    expect(view.getByRole('list', { name: 'People' })).toBeInTheDocument();
    expect(await violations(view)).toEqual([]);
  });

  it('shows a banner on its own with `plain`, named by the banner’s title', async () => {
    for (const isMobile of [false, true]) {
      const view = render(SettingsCard, {
        id: 'nomail',
        plain: true,
        banner: {
          tone: 'info',
          icon: 'ti-mail-off',
          title: 'No system email',
          text: 'Invitations are not sent.',
          actions: html('<button type="button">Set up email</button>'),
        },
        isMobile,
      });
      const card = view.getByRole('region', { name: 'No system email' });
      expect(card).toHaveClass('plain');
      expect(card.querySelector('.head')).toBeNull();
      expect(card.querySelector('.box')).toHaveStyle({ padding: '0px' });
      expect(view.getByRole('status')).toHaveTextContent('Invitations are not sent.');
      expect(view.getByRole('button', { name: 'Set up email' })).toBeInTheDocument();
      expect(await violations(view)).toEqual([]);
      view.unmount();
    }
  });
});

describe('SettingsCard banner', () => {
  it('leaves 4 px under the banner, 8 px before tiles, 6 px before a card’s options and none alone in its box', () => {
    const banner = { tone: 'quiet' as const, icon: 'ti-shield-check' as const, title: 'Everyone’s set', text: 'Done.' };
    for (const [spaced, cls] of [
      [undefined, []],
      [true, ['spaced']],
      ['rows', ['rows']],
      ['none', ['alone']],
    ] as const) {
      const view = render(SettingsCard, {
        id: 'sec',
        title: 'Security',
        banner: { ...banner, spaced },
        isMobile: false,
      });
      const note = view.getByRole('note');
      expect(['spaced', 'rows', 'alone'].filter((c) => note.classList.contains(c))).toEqual(cls);
      view.unmount();
    }
  });
});

describe('SettingsCard under its box', () => {
  it('has the button for more, the credit and the foot note in this order, each only when given', async () => {
    const more = html('<button type="button">Load more</button>');
    const credit = html('<p>Places by Example</p>');
    const view = render(SettingsCard, { id: 'day', title: 'Today', foot: 'A note.', more, credit, isMobile: false });
    const card = view.getByRole('region', { name: 'Today' });
    const under = () =>
      [...card.children].slice(2).map((el) => [...el.classList].find((c) => !c.startsWith('svelte-')));
    expect(under()).toEqual(['more', 'credit', 'foot']);
    expect(view.getByRole('button', { name: 'Load more' })).toBeInTheDocument();
    expect(await violations(view)).toEqual([]);
    await view.rerender({ foot: undefined });
    expect(under()).toEqual(['more', 'credit']);
    await view.rerender({ more: undefined, credit: undefined });
    expect(under()).toEqual([]);
  });
});
