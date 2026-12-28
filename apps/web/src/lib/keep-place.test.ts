import { afterEach, describe, expect, it, vi } from 'vitest';
import { zoomPage } from '@roedy/ui/testing';
import { keepPlace } from '#lib/keep-place.ts';

const ROW = 80;

/**
 * A scrolling `main` with a list of rows of `ROW` px, laid out as a browser would (jsdom has no layout); on a page with
 * a `zoom` all of it is that much larger on the screen.
 */
function listOf(ids: string[], scrollTop = 0, zoom = 1) {
  const main = document.body.appendChild(document.createElement('main'));
  const list = main.appendChild(document.createElement('div'));
  main.scrollTop = scrollTop;
  const draw = (next: string[]) => {
    const old = new Map([...list.children].map((row) => [(row as HTMLElement).dataset.row, row]));
    list.replaceChildren(
      ...next.map((id) => {
        const known = old.get(id);
        if (known) return known;
        const row = document.createElement('li');
        row.dataset.row = id;
        row.innerHTML = `<a href="/${id}">${id}</a><button>Remove ${id}</button>`;
        row.getBoundingClientRect = () => {
          const top = [...list.children].indexOf(row) * ROW - main.scrollTop;
          return { top: top * zoom, bottom: (top + ROW) * zoom } as DOMRect;
        };
        return row;
      }),
    );
  };
  main.getBoundingClientRect = () => ({ top: 0, bottom: 400 }) as DOMRect;
  draw(ids);
  const row = (id: string) => list.querySelector<HTMLElement>(`[data-row="${id}"]`)!;
  return { main, list, draw, row, link: (id: string) => row(id).querySelector('a')! };
}

afterEach(() => document.body.replaceChildren());

describe('keepPlace', () => {
  it('leaves what is on screen where it is when rows come or go above it', () => {
    const { main, list, draw, row } = listOf(['a', 'b', 'c', 'd'], 100);
    // `a` has scrolled out, `b` is cut off at the top: it is the first one on screen.
    const before = row('b').getBoundingClientRect().top;
    let settle = keepPlace(list, { hold: true });
    draw(['new', 'a', 'b', 'c', 'd']);
    settle();
    expect(main.scrollTop).toBe(180);
    expect(row('b').getBoundingClientRect().top).toBe(before);
    // The first one on screen goes itself: the next one stays.
    const next = row('c').getBoundingClientRect().top;
    settle = keepPlace(list, { hold: true });
    draw(['a', 'c', 'd']);
    settle();
    expect(row('c').getBoundingClientRect().top).toBe(next);
  });

  it('scrolls by the pixels of a zoomed page', () => {
    const unzoom = zoomPage(1.25);
    const { main, list, draw } = listOf(['a', 'b', 'c', 'd'], 100, 1.25);
    let settle = keepPlace(list, { hold: true });
    draw(['new', 'a', 'b', 'c', 'd']);
    settle();
    expect(main.scrollTop).toBe(180);
    // A head over the first 56 px, 70 on the screen, leaves 4 px of `b`: what comes after it moves nothing.
    const head = document.createElement('div');
    head.getBoundingClientRect = () => ({ bottom: 70 }) as DOMRect;
    settle = keepPlace(list, { head, hold: true });
    draw(['new', 'a', 'b', 'next', 'c', 'd']);
    settle();
    unzoom();
    expect(main.scrollTop).toBe(180);
  });

  it('reckons with a head that covers the first rows', () => {
    const { list, draw, row } = listOf(['a', 'b', 'c'], 10);
    const head = { getBoundingClientRect: () => ({ bottom: 100 }) } as HTMLElement;
    // Under the head `a` is out of sight (its end is at 70 px): `b` is the first one on screen.
    const before = row('b').getBoundingClientRect().top;
    const settle = keepPlace(list, { head, hold: true });
    draw(['b', 'c']);
    settle();
    expect(row('b').getBoundingClientRect().top).toBe(before);
  });

  it('holds nothing at the very top, nor what the user changed', () => {
    const top = listOf(['a', 'b']);
    let settle = keepPlace(top.list, { hold: true });
    top.draw(['new', 'a', 'b']);
    settle();
    expect(top.main.scrollTop).toBe(0);
    const own = listOf(['a', 'b', 'c'], 100);
    settle = keepPlace(own.list, { hold: false });
    own.draw(['b', 'c']);
    settle();
    expect(own.main.scrollTop).toBe(100);
  });

  it('moves the focus on with a row that goes: to the next one, else the one before, else to the empty card', () => {
    const { list, draw, row, link } = listOf(['a', 'b', 'c']);
    const without = (focused: HTMLElement, rows: string[]) => {
      focused.focus();
      const settle = keepPlace(list, { hold: false });
      draw(rows);
      if (!rows.length) list.innerHTML = '<div data-empty tabindex="-1">Nothing here</div>';
      settle();
    };
    without(row('b').querySelector('button')!, ['a', 'c']);
    expect(link('c')).toHaveFocus();
    without(link('c'), ['a']);
    expect(link('a')).toHaveFocus();
    without(link('a'), []);
    expect(list.querySelector('[data-empty]')).toHaveFocus();
  });

  it('leaves the focus alone where it stays, and where it was not in the list', () => {
    const { list, draw, link } = listOf(['a', 'b']);
    link('b').focus();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    let settle = keepPlace(list, { hold: true });
    draw(['new', 'b']);
    settle();
    expect(focus).not.toHaveBeenCalled();
    link('b').blur();
    settle = keepPlace(list, { hold: true });
    draw(['new']);
    settle();
    expect(focus).not.toHaveBeenCalled();
    focus.mockRestore();
  });

  it('takes the first row after something else that goes from the list, as the card of a failed load', () => {
    const { list, draw, link } = listOf([]);
    list.innerHTML = '<button>Try again</button>';
    list.querySelector('button')!.focus();
    const settle = keepPlace(list, { hold: true });
    draw(['a', 'b']);
    settle();
    expect(link('a')).toHaveFocus();
  });
});
