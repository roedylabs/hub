import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import AppIcon from './AppIcon.svelte';
import { BOARD, TASKS } from '../logos.test.data.ts';
import { violations } from '../testing/axe.ts';

const icon = (container: HTMLElement) => container.querySelector<HTMLElement>('.app-icon')!;

describe('AppIcon', () => {
  it.each([BOARD, TASKS])(
    'draws the logo it gets ($key): on its plate the mark’s shapes, each on its layer',
    (logo) => {
      const { container } = render(AppIcon, { logo });
      const drawn = icon(container);
      expect(drawn).toHaveAttribute('data-app', logo.key);
      // The plate's colour and the ink on it.
      expect(drawn.style.getPropertyValue('--plate')).toBe(logo.plate.base);
      expect(drawn).toHaveStyle({ color: logo.plate.ink });
      const svg = drawn.querySelector('svg')!;
      expect(svg).toHaveAttribute('viewBox', '0 0 48 48');
      expect(svg).toHaveAttribute('focusable', 'false');
      const paths = [...svg.querySelectorAll('path')];
      expect(paths.map((path) => path.getAttribute('d'))).toEqual(logo.mark.map((shape) => shape.d));
      for (const [index, shape] of logo.mark.entries()) {
        expect(paths[index]).toHaveClass(shape.layer);
        // Only a line carries its width; the other layers have theirs from the styles.
        if ('width' in shape) expect(paths[index]).toHaveAttribute('stroke-width', String(shape.width));
        else expect(paths[index]).not.toHaveAttribute('stroke-width');
      }
    },
  );

  it('is decoration: hidden from screen readers, without words', () => {
    const { container } = render(AppIcon, { logo: TASKS });
    expect(icon(container)).toHaveAttribute('aria-hidden', 'true');
    expect(icon(container)).not.toHaveAttribute('role');
    expect(icon(container)).toHaveTextContent('');
    expect(container.querySelector('title')).toBeNull();
  });

  it('is an image with a name when it has a label', () => {
    const { getByRole, container } = render(AppIcon, { logo: BOARD, label: 'Board' });
    expect(getByRole('img', { name: 'Board' })).toBe(icon(container));
    expect(icon(container)).not.toHaveAttribute('aria-hidden');
    // The drawing itself stays out of the tree.
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it.each([
    ['the header on a phone', 38],
    ['the header', 40],
    ['the apps menu and a tile', 44],
    ['a row of the sidebar and of the search', 34],
    ['a row of Apps on a phone', 40],
    ['an entry of an app', 18],
    ['a person\u2019s app access', 26],
  ])('takes the size of %s (%d px), the corners following it', (_place, px) => {
    const { container } = render(AppIcon, { logo: BOARD, size: px });
    expect(icon(container).style.getPropertyValue('--size')).toBe(`${px}px`);
  });

  it('takes any CSS length as its size, and fills its frame when asked', async () => {
    const view = render(AppIcon, { logo: TASKS, size: '2rem' });
    expect(icon(view.container).style.getPropertyValue('--size')).toBe('2rem');
    expect(icon(view.container)).not.toHaveClass('framed');
    // In a frame the frame gives the size: none of its own.
    await view.rerender({ logo: TASKS, size: '32px', fill: true });
    expect(icon(view.container)).toHaveClass('framed');
    expect(icon(view.container).style.getPropertyValue('--size')).toBe('');
    // Without a size: 44 px from the styles.
    await view.rerender({ logo: TASKS, size: undefined, fill: false });
    expect(icon(view.container).style.getPropertyValue('--size')).toBe('');
  });

  it('draws the mark alone, in the colour of its text (`bare`)', () => {
    const { container } = render(AppIcon, { logo: BOARD, size: 16, bare: true });
    const mark = icon(container);
    expect(mark).toHaveClass('bare');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    // No plate and no ink of its own: `currentColor` is the text's.
    expect(mark.style.getPropertyValue('--plate')).toBe('');
    expect(mark.style.color).toBe('');
    expect(mark.style.getPropertyValue('--size')).toBe('16px');
    const paths = [...mark.querySelectorAll('path')];
    expect(paths.map((path) => path.getAttribute('d'))).toEqual(BOARD.mark.map((shape) => shape.d));
  });

  it('shows a paired app\u2019s icon as an image, without plate or mark', () => {
    const { container } = render(AppIcon, { src: '/api/v1/apps/mail/icon.svg?v=1', size: 36 });
    const tile = icon(container);
    expect(tile).toHaveClass('image');
    expect(tile).not.toHaveClass('pending');
    expect(tile).not.toHaveAttribute('data-app');
    expect(tile.style.getPropertyValue('--plate')).toBe('');
    expect(tile.style.color).toBe('');
    expect(tile.style.getPropertyValue('--size')).toBe('36px');
    const img = tile.querySelector('img')!;
    expect(img).toHaveAttribute('src', '/api/v1/apps/mail/icon.svg?v=1');
    // Decoration beside the app's name.
    expect(img).toHaveAttribute('alt', '');
    expect(tile).toHaveAttribute('aria-hidden', 'true');
    expect(tile.querySelector('svg')).toBeNull();
  });

  it('fills its tile with that image, cut to its corners', () => {
    const source = readFileSync(join(import.meta.dirname, 'AppIcon.svelte'), 'utf8');
    const rule = (selector: string) => source.split(`\n  ${selector} {\n`)[1]?.split('}')[0];
    expect(rule('img')).toMatch(/ width: 100%;\n +height: 100%;\n +object-fit: cover;/);
    expect(rule('.app-icon')).toMatch(/ overflow: hidden;\n +border-radius: var\(--radius-plate\);/);
  });

  it('shows a plug while the app has no icon yet', () => {
    const { container } = render(AppIcon, { src: null });
    const tile = icon(container);
    expect(tile).toHaveClass('image', 'pending');
    expect(tile.querySelector('img')).toBeNull();
    expect(tile.querySelector('.tabler-icon-plug')).not.toBeNull();
    expect(tile).toHaveAttribute('aria-hidden', 'true');
  });

  it('names a paired app\u2019s icon when it has a label', () => {
    const { getByRole } = render(AppIcon, { src: '/api/v1/apps/mail/icon.svg', label: 'Mail' });
    expect(getByRole('img', { name: 'Mail' })).toHaveClass('app-icon');
  });

  it('has no axe violations, decorative or named, logo, image or plug', async () => {
    for (const props of [
      { logo: BOARD },
      { logo: TASKS, label: 'Tasks' },
      { src: '/api/v1/apps/mail/icon.svg' },
      { src: '/api/v1/apps/mail/icon.svg', label: 'Mail' },
      { src: null },
      { src: null, label: 'Mail, waiting for pairing' },
    ] as const) {
      const view = render(AppIcon, props);
      expect(await violations(view), JSON.stringify(props)).toEqual([]);
      view.unmount();
    }
  });
});
