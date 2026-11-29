import { afterEach, describe, expect, it, vi } from 'vitest';
import { openSection, scrollToSection } from './sections.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

/** A scrolling card with two sections; jsdom lays nothing out, so the card is the `offsetParent` by hand. */
function page(second = '<h2>Second</h2><p>Text</p>') {
  const card = document.createElement('div');
  card.innerHTML = `<div class="root"><section data-sec="a"><h2>First</h2></section><section data-sec="b">${second}</section></div>`;
  document.body.append(card);
  const scrollTo = vi.fn();
  card.scrollTo = scrollTo as typeof card.scrollTo;
  const root = card.querySelector<HTMLElement>('.root') as HTMLElement;
  for (const [i, s] of [...root.querySelectorAll<HTMLElement>('[data-sec]')].entries()) {
    Object.defineProperty(s, 'offsetParent', { value: card });
    Object.defineProperty(s, 'offsetTop', { value: 10 + i * 400 });
  }
  return { root, scrollTo };
}

describe('scrollToSection', () => {
  it('scrolls the section 24 px below the top edge, smoothly only with animations', () => {
    const { root, scrollTo } = page();
    scrollToSection(root, 'b', true);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 386, behavior: 'smooth' });
    scrollToSection(root, 'a', false);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });
  });

  it('leaves the focus where it is', () => {
    const { root } = page();
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    scrollToSection(root, 'b', false);
    expect(button).toHaveFocus();
  });

  it('does nothing for an unknown section or without a page', () => {
    const { root, scrollTo } = page();
    scrollToSection(root, 'x', false);
    scrollToSection(undefined, 'a', false);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('openSection', () => {
  it('scrolls and focuses the heading without scrolling again', () => {
    const { root, scrollTo } = page();
    const heading = root.querySelector<HTMLElement>('[data-sec="b"] h2') as HTMLElement;
    const focus = vi.spyOn(heading, 'focus');
    openSection(root, 'b', true);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 386, behavior: 'smooth' });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('keeps a tabindex the heading already has', () => {
    const { root } = page('<h2 tabindex="0">Second</h2>');
    openSection(root, 'b', false);
    const heading = root.querySelector('[data-sec="b"] h2');
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('tabindex', '0');
  });

  it('focuses the section itself without a heading', () => {
    const { root } = page('<p>Text</p>');
    openSection(root, 'b', false);
    expect(root.querySelector('[data-sec="b"]')).toHaveFocus();
  });

  it('does nothing for an unknown section', () => {
    const { root } = page();
    openSection(root, 'x', false);
    expect(document.body).toHaveFocus();
  });
});
