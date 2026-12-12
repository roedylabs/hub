import { render } from '@testing-library/svelte';
import { APP_ICONS, PALETTE, type AppIconName } from '@roedy/tokens';
import { describe, expect, it } from 'vitest';
import AppIcon from './AppIcon.svelte';
import { contrast, hex } from '../testing/index.ts';

const icon = (container: HTMLElement) => container.querySelector<HTMLElement>('.app-icon')!;

describe('AppIcon', () => {
  it.each([
    ['account', 'orchid'],
    ['admin', 'lavender'],
  ] as const)('draws the logo of %s on %s: the mark’s shapes, each on its layer', (app, plate) => {
    const { container } = render(AppIcon, { app });
    const logo = icon(container);
    expect(logo).toHaveAttribute('data-app', app);
    // The plate's colour of the palette and the ink on it.
    expect(logo.style.getPropertyValue('--plate')).toBe(`var(--${plate})`);
    expect(logo.style.color).toBe(`var(--${plate}-ink)`);
    const svg = logo.querySelector('svg')!;
    expect(svg).toHaveAttribute('viewBox', '0 0 48 48');
    expect(svg).toHaveAttribute('focusable', 'false');
    const paths = [...svg.querySelectorAll('path')];
    const mark = APP_ICONS[app].mark;
    expect(paths.map((path) => path.getAttribute('d'))).toEqual(mark.map((shape) => shape.d));
    for (const [index, shape] of mark.entries()) {
      expect(paths[index]).toHaveClass(shape.layer);
      // Only a line carries its width; the other layers have theirs from the styles.
      if ('width' in shape) expect(paths[index]).toHaveAttribute('stroke-width', String(shape.width));
      else expect(paths[index]).not.toHaveAttribute('stroke-width');
    }
  });

  it('is decoration: hidden from screen readers, without words', () => {
    const { container } = render(AppIcon, { app: 'account' });
    expect(icon(container)).toHaveAttribute('aria-hidden', 'true');
    expect(icon(container)).toHaveTextContent('');
    expect(container.querySelector('title')).toBeNull();
  });

  it('takes a size, and fills its frame when asked', async () => {
    const view = render(AppIcon, { app: 'admin', size: '32px' });
    expect(icon(view.container)).toHaveInlineStyle({ width: '32px', height: '32px' });
    expect(icon(view.container)).not.toHaveClass('framed');
    // In a frame the frame gives the size: none of its own.
    await view.rerender({ app: 'admin', size: '32px', fill: true });
    expect(icon(view.container)).toHaveClass('framed');
    expect(icon(view.container).style.width).toBe('');
    expect(icon(view.container).style.height).toBe('');
  });

  it('has a mark in two layers for every logo, readable on its plate', () => {
    for (const app of Object.keys(APP_ICONS) as AppIconName[]) {
      const { plate, mark } = APP_ICONS[app];
      const layers = new Set<string>(mark.map((shape) => shape.layer));
      expect(layers.has('back')).toBe(true);
      expect(layers.has('fill') || layers.has('front')).toBe(true);
      // The ink on the plate: far above what a graphic needs (WCAG 1.4.11, 3:1).
      const [fill, ink] = PALETTE[plate];
      expect(contrast(hex(ink), hex(fill))).toBeGreaterThan(7);
    }
  });
});
