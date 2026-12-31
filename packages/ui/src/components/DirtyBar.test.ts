// Taken over from Roedy Mail (`apps/web/src/lib/components/DirtyBar.test.ts`).
import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick, type ComponentProps } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DirtyBar from './DirtyBar.svelte';
import { toastLift } from '../toast-lift.svelte.ts';

function setup(props: Partial<ComponentProps<typeof DirtyBar>> = {}) {
  const onDiscard = vi.fn();
  const onSave = vi.fn();
  const view = render(DirtyBar, { onDiscard, onSave, ...props });
  const bar = screen.getByRole('region', { name: 'Unsaved changes' });
  const discard = screen.getByRole('button', { name: 'Discard' });
  const save = bar.querySelector<HTMLButtonElement>('.dirty-save')!;
  return { ...view, bar, discard, save, onDiscard, onSave };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DirtyBar', () => {
  it('shows text, "Discard" and "Save" from one text set on desktop and calls the actions', async () => {
    const { bar, discard, save, onDiscard, onSave } = setup();
    expect(bar).toHaveClass('dirty');
    expect(bar).not.toHaveClass('mobile');
    expect(bar.querySelector('.dirty-text')).toHaveTextContent('Unsaved changes');
    expect(save).toHaveTextContent('Save');
    await fireEvent.click(discard);
    expect(onDiscard).toHaveBeenCalledOnce();
    await fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('shows a different text, the region name stays', () => {
    const { bar } = setup({ text: 'Unsaved changes to the active banner' });
    expect(bar).toHaveAccessibleName('Unsaved changes');
    expect(bar.querySelector('.dirty-text')).toHaveTextContent('Unsaved changes to the active banner');
  });

  it('leaves out the text on mobile', () => {
    const { bar } = setup({ isMobile: true });
    expect(bar).toHaveClass('mobile');
    expect(bar.querySelector('.dirty-text')).toBeNull();
  });

  it('has neither `aria-busy` nor `aria-disabled` without `saving`', () => {
    const { discard, save } = setup();
    expect(save).not.toHaveAttribute('aria-busy');
    expect(save).not.toHaveAttribute('aria-disabled');
    expect(discard).not.toHaveAttribute('aria-disabled');
  });

  it('shows the spinner and "Saving …" while saving', async () => {
    const { discard, save, rerender } = setup({ saving: false });
    expect(save).toHaveAttribute('aria-busy', 'false');
    expect(save).toHaveAttribute('aria-disabled', 'false');
    expect(discard).toHaveAttribute('aria-disabled', 'false');
    expect(save.querySelector('.spin')).toBeNull();

    await rerender({ saving: true });
    expect(save).toHaveAttribute('aria-busy', 'true');
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(discard).toHaveAttribute('aria-disabled', 'true');
    expect(save.querySelector('.spin')).not.toBeNull();
    expect(save).toHaveTextContent('Saving …');
  });

  it('triggers neither "Discard" nor "Save" while saving', async () => {
    const { discard, save, onDiscard, onSave, rerender } = setup({ saving: true });
    await fireEvent.click(discard);
    await fireEvent.click(save);
    expect(onDiscard).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();

    await rerender({ saving: false });
    await fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('keeps "Save" next to the spinner while saving on mobile', () => {
    const { save } = setup({ isMobile: true, saving: true });
    expect(save).toHaveAttribute('aria-busy', 'true');
    expect(save.querySelector('.spin')).not.toBeNull();
    expect(save).toHaveTextContent(/^Save$/);
  });

  it('registers for the toast offset and unregisters on removal', () => {
    const remove = vi.fn();
    const add = vi.spyOn(toastLift, 'add').mockReturnValue(remove);
    const { bar, unmount } = setup();
    expect(add).toHaveBeenCalledWith(bar);
    unmount();
    expect(remove).toHaveBeenCalledOnce();
  });

  it('is the sticky bar without tile and dock unless it is the frame’s pill', () => {
    const { bar, container } = setup();
    expect(bar).not.toHaveClass('pill');
    expect(container.querySelector('.dock')).toBeNull();
    expect(bar.querySelector('.dirty-tile')).toBeNull();
  });
});

describe('DirtyBar as the pill of the settings’ frame', () => {
  it('shows the tilted pencil tile before the text, "Discard" and "Save" in a dock over the page', async () => {
    const { bar, container, discard, save, onDiscard, onSave } = setup({ pill: true });
    expect(bar).toHaveClass('dirty', 'pill');
    expect(bar).not.toHaveClass('mobile');
    expect(bar.parentElement).toBe(container.querySelector('.dock'));
    const tile = bar.querySelector('.dirty-tile')!;
    expect(tile).toHaveAttribute('aria-hidden', 'true');
    expect(tile.querySelector('svg')).not.toBeNull();
    expect(tile.nextElementSibling).toHaveTextContent('Unsaved changes');
    expect(bar.querySelector('.dirty-text')).toHaveTextContent(/^Unsaved changes$/);
    expect(save).toHaveTextContent(/^Save$/);
    await fireEvent.click(discard);
    expect(onDiscard).toHaveBeenCalledOnce();
    await fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('shows a different text beside the tile, the region name stays', () => {
    const { bar } = setup({ pill: true, text: 'Unsaved changes to the active banner' });
    expect(bar).toHaveAccessibleName('Unsaved changes');
    expect(bar.querySelector('.dirty-words')).toHaveTextContent('Unsaved changes to the active banner');
  });

  it('shows the two buttons only on the phone, over the dock’s width', () => {
    const { bar, container } = setup({ pill: true, isMobile: true });
    expect(bar).toHaveClass('pill', 'mobile');
    expect(container.querySelector('.dock')).toHaveClass('mobile');
    expect(bar.querySelector('.dirty-text')).toBeNull();
    expect(bar.querySelector('.dirty-tile')).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Discard', 'Save']);
  });

  it('shows the spinner and "Saving …" while saving and triggers nothing; the phone keeps "Save"', async () => {
    const { discard, save, onDiscard, onSave, unmount } = setup({ pill: true, saving: true });
    expect(save).toHaveAttribute('aria-busy', 'true');
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(discard).toHaveAttribute('aria-disabled', 'true');
    expect(save.querySelector('.spin')).not.toBeNull();
    expect(save).toHaveTextContent('Saving …');
    await fireEvent.click(discard);
    await fireEvent.click(save);
    expect(onDiscard).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
    unmount();

    const phone = setup({ pill: true, isMobile: true, saving: true });
    expect(phone.save.querySelector('.spin')).not.toBeNull();
    expect(phone.save).toHaveTextContent(/^Save$/);
  });

  it('registers the pill itself, not its dock, for the toast offset', () => {
    const remove = vi.fn();
    const add = vi.spyOn(toastLift, 'add').mockReturnValue(remove);
    const { bar, unmount } = setup({ pill: true });
    expect(add).toHaveBeenCalledExactlyOnceWith(bar);
    unmount();
    expect(remove).toHaveBeenCalledOnce();
  });

  describe('keeps what has the focus in the page clear of itself', () => {
    /** A phone's page, 800 px high, with a field in it; the pill covers it from 728 px on, 10 px from the sides. */
    let room: { left: number; right: number; top: number; bottom: number };
    let field: { left: number; right: number; top: number; bottom: number };
    const FIELD = 'textarea, [contenteditable]';
    /** What is watched, and who hears of it when its size changes. */
    let watched: { target: Element; run: (entries: { target: Element }[]) => void }[];
    const measure = (target: Element) => {
      for (const { run } of watched.filter((one) => one.target === target)) run([{ target }]);
    };
    let now: number;
    const scrollIntoView = vi.fn();

    /** The page with the pill in it, the focus in the field, whose place is `field`. */
    function open(focused = true, markup = '<textarea></textarea>') {
      const page = document.body.appendChild(document.createElement('div'));
      page.innerHTML = `<div>${markup}</div>`;
      const text = page.querySelector<HTMLElement>(FIELD)!;
      if (focused) text.focus();
      const view = render(DirtyBar, { target: page, props: { onDiscard: vi.fn(), onSave: vi.fn(), pill: true } });
      return { ...view, page, text, content: page.firstElementChild! };
    }

    beforeEach(() => {
      room = { left: 0, right: 390, top: 0, bottom: 800 };
      field = { left: 24, right: 366, top: 700, bottom: 750 };
      watched = [];
      now = 5_000;
      scrollIntoView.mockReset();
      Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true });
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const at = this.matches(FIELD)
          ? field
          : this.matches('.dock')
            ? { ...room, top: room.bottom - 12, bottom: room.bottom - 12 }
            : this.matches('.dock button')
              ? { left: 290, right: 370, top: 738, bottom: 778 }
              : room;
        return { ...at, width: at.right - at.left, height: at.bottom - at.top } as DOMRect;
      });
      const pill = (px: number) =>
        function (this: HTMLElement) {
          return this.matches('.pill') ? px : 0;
        };
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(pill(60));
      vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(pill(10));
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(pill(370));
      vi.stubGlobal(
        'ResizeObserver',
        class {
          #run: (entries: { target: Element }[]) => void;
          constructor(run: (entries: { target: Element }[]) => void) {
            this.#run = run;
          }
          observe(target: Element) {
            watched.push({ target, run: this.#run });
          }
          unobserve(target: Element) {
            watched = watched.filter((one) => one.run !== this.#run || one.target !== target);
          }
          disconnect() {
            watched = watched.filter(({ run }) => run !== this.#run);
          }
        },
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      document.body.replaceChildren();
    });

    it('scrolls a field into view that stands where it comes, as far as it takes', () => {
      const { text } = open();
      expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
      expect(scrollIntoView.mock.contexts[0]).toBe(text);
    });

    it.each([
      ['above it', { top: 678, bottom: 728 }],
      ['beside it', { left: 382, right: 390 }],
    ])('leaves the page where it is for a field %s', (_, at) => {
      field = { ...field, ...at };
      open();
      expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it.each(['', 'true', 'plaintext-only'])(
      'takes an editor of an app for a field (`contenteditable="%s"`)',
      async (how) => {
        const { page, text } = open(true, `<div contenteditable="${how}"></div>`);
        expect(text).toHaveFocus();
        expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
        expect(scrollIntoView.mock.contexts[0]).toBe(text);
        await fireEvent.input(text);
        await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
        room = { ...room, bottom: 121 };
        measure(page);
        await tick();
        expect(document.querySelector('.dock')).toHaveClass('end');
      },
    );

    it('leaves the page where it is while nothing in it has the focus, or its own buttons have', () => {
      const { content } = open(false);
      measure(content);
      screen.getByRole('button', { name: 'Save' }).focus();
      measure(content);
      expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('follows a field that a message above it moves, also out of sight', () => {
      field = { ...field, top: 660, bottom: 710 };
      const { content } = open();
      measure(content);
      expect(scrollIntoView).not.toHaveBeenCalled();
      field = { ...field, top: 810, bottom: 860 };
      measure(content);
      expect(scrollIntoView).toHaveBeenCalledOnce();
      // Beside the bar there is room down to the page's edge.
      field = { left: 382, right: 390, top: 740, bottom: 790 };
      measure(content);
      expect(scrollIntoView).toHaveBeenCalledOnce();
      field = { ...field, top: 770, bottom: 820 };
      measure(content);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    });

    describe('in a window too low for both', () => {
      const dock = () => document.querySelector('.dock')!;
      /** The page is `px` high from now on: the phone's keyboard comes or goes. */
      const keyboard = async (page: Element, px: number) => {
        room = { ...room, bottom: px };
        measure(page);
        await tick();
      };
      /** The strip that the browser keeps free around the field, for its ring. */
      const strip = (px: number) => {
        const styles = getComputedStyle;
        vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) =>
          el.matches('textarea')
            ? ({ scrollMarginBottom: `${px}px` } as CSSStyleDeclaration)
            : styles.call(window, el, pseudo),
        );
      };

      it('stands at the end of the page instead of over it, and toasts at their usual place, until there is room', async () => {
        const leave = vi.fn();
        const add = vi.spyOn(toastLift, 'add').mockReturnValue(leave);
        const { page, text } = open();
        await keyboard(page, 122);
        expect(dock()).not.toHaveClass('end');
        expect(leave).not.toHaveBeenCalled();
        scrollIntoView.mockReset();
        // The field takes 50 px, the pill and the gap under it 72.
        await keyboard(page, 121);
        expect(dock()).toHaveClass('end');
        expect(leave).toHaveBeenCalledOnce();
        // The field had scrolled clear of the pill, now it is only the page's edge that counts.
        await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' }));
        expect(scrollIntoView.mock.contexts[0]).toBe(text);
        field = { ...field, top: 60, bottom: 110 };
        measure(page);
        expect(scrollIntoView).toHaveBeenCalledOnce();

        await keyboard(page, 122);
        expect(dock()).not.toHaveClass('end');
        expect(add).toHaveBeenCalledTimes(2);
        await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
      });

      it('counts the strip that is kept free around the field, and puts the field in the middle where it is tight', async () => {
        strip(8);
        const { page } = open();
        await keyboard(page, 129);
        expect(dock()).toHaveClass('end');
        await keyboard(page, 130);
        expect(dock()).not.toHaveClass('end');
        await vi.waitFor(() => expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'center' }));
        await keyboard(page, 138);
        expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest' });
      });

      it('makes way for a field that gets the focus there, and leaves what is higher than the page to the browser', async () => {
        const { page, text } = open(false);
        await keyboard(page, 100);
        expect(dock()).not.toHaveClass('end');
        text.focus();
        await tick();
        expect(dock()).toHaveClass('end');
        await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalledOnce());
        // Its cursor counts then, which the browser keeps in view.
        await keyboard(page, 40);
        expect(dock()).toHaveClass('end');
        expect(scrollIntoView).toHaveBeenCalledOnce();
      });

      it('stays there while its own buttons have the focus', async () => {
        const { page } = open();
        await keyboard(page, 121);
        screen.getByRole('button', { name: 'Save' }).focus();
        await keyboard(page, 100);
        expect(dock()).toHaveClass('end');
        await keyboard(page, 800);
        expect(dock()).not.toHaveClass('end');
      });

      it('does not make way for the page itself, which takes the focus as what scrolls', async () => {
        const { page } = open(false);
        page.tabIndex = 0;
        page.focus();
        await keyboard(page, 121);
        expect(page).toHaveFocus();
        expect(dock()).not.toHaveClass('end');
      });
    });

    it('leaves the scrolling to the browser for a field that gets the focus where there is room', async () => {
      const { text } = open(false);
      text.focus();
      await tick();
      expect(scrollIntoView).not.toHaveBeenCalled();
    });

    describe('while the page is being scrolled', () => {
      beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
      afterEach(() => void vi.useRealTimers());
      const wait = (ms: number) => {
        now += ms;
        vi.advanceTimersByTime(ms);
      };
      /** A field above the bar; the page is scrolled a little, and a message above the field then moves it down. */
      const move = async () => {
        field = { ...field, top: 660, bottom: 710 };
        const view = open();
        view.page.scrollTop = 20;
        await fireEvent.scroll(view.page);
        wait(150);
        field = { ...field, top: 810, bottom: 860 };
        measure(view.content);
        expect(scrollIntoView).not.toHaveBeenCalled();
        return view;
      };

      it('follows the field once the page has come to rest, without being measured again', async () => {
        await move();
        wait(49);
        expect(scrollIntoView).not.toHaveBeenCalled();
        wait(1);
        expect(scrollIntoView).toHaveBeenCalledOnce();
        wait(1_000);
        expect(scrollIntoView).toHaveBeenCalledOnce();
      });

      it('waits on while it is scrolled further', async () => {
        const { page } = await move();
        // The field comes into sight, and another message moves it out again.
        field = { ...field, top: 660, bottom: 710 };
        page.scrollTop = 170;
        await fireEvent.scroll(page);
        field = { ...field, top: 810, bottom: 860 };
        wait(199);
        expect(scrollIntoView).not.toHaveBeenCalled();
        wait(1);
        expect(scrollIntoView).toHaveBeenCalledOnce();
      });

      it('leaves a field where it is that is out of sight when somebody scrolls on', async () => {
        const { page, content } = await move();
        page.scrollTop = 40;
        await fireEvent.scroll(page);
        measure(content);
        wait(1_000);
        expect(scrollIntoView).not.toHaveBeenCalled();
      });

      it('no longer waits once the bar has gone', async () => {
        const { unmount } = await move();
        unmount();
        wait(1_000);
        expect(scrollIntoView).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      });
    });

    it('leaves a field where somebody scrolled it until they type on, or the keyboard takes the room', async () => {
      field = { ...field, top: 660, bottom: 710 };
      const { page, text, content } = open();
      field = { ...field, top: 710, bottom: 760 };
      page.scrollTop = 50;
      await fireEvent.scroll(page);
      now += 1_000;
      measure(content);
      expect(scrollIntoView).not.toHaveBeenCalled();
      measure(page);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      await fireEvent.input(text);
      await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
      // From then on it is followed again.
      measure(content);
      expect(scrollIntoView).toHaveBeenCalledTimes(3);
    });

    it('follows a field again that somebody has scrolled back to exactly where the bar had put it', async () => {
      scrollIntoView.mockImplementationOnce(function (this: Element) {
        this.parentElement!.parentElement!.scrollTop = 40;
      });
      const { page, content } = open();
      expect(page.scrollTop).toBe(40);
      // One step of the wheel, which puts the field under the bar again, and one back.
      for (const scrollTop of [0, 40]) {
        field = { ...field, top: 700 - scrollTop, bottom: 750 - scrollTop };
        page.scrollTop = scrollTop;
        await fireEvent.scroll(page);
      }
      now += 1_000;
      expect(scrollIntoView).toHaveBeenCalledOnce();
      field = { ...field, top: 720, bottom: 770 };
      measure(content);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    });

    it('does not take its own scrolling for somebody’s, and ends with the bar', async () => {
      const { page, text, content, unmount } = open();
      await fireEvent.scroll(page);
      measure(content);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      unmount();
      measure(page);
      await fireEvent.input(text);
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    });
  });
});
