// Taken over from Roedy Mail (`apps/web/src/lib/components/auth/AuthShell.svelte.test.ts`).
import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthFit } from '#lib/auth-fit.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { fitLang, prefs } from '#lib/state/prefs.svelte.ts';
import { ui } from '@roedy/ui';
import { zoomPage } from '@roedy/ui/testing';
import AuthShell from '#lib/components/auth/AuthShell.svelte';
import { guest } from '#lib/state/guest.svelte.ts';

afterEach(() => {
  vi.restoreAllMocks();
  prefs.reset();
  ui.reset();
});

/** A desktop window: jsdom has no layout (width 0 is the mobile layout). */
function desktop(w = 1280, h = 860) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(w);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(h);
}

const fields = createRawSnippet(() => ({ render: () => '<input id="f" aria-label="Field" />' }));
const reg = () => () => {};

/** The shell with a field and a primary button. */
function shell(props: Record<string, unknown> = {}) {
  return render(AuthShell, {
    props: {
      docTitle: 'Screen · Test',
      title: 'Heading',
      heads: [],
      reg,
      fields,
      primary: { label: 'Continue', icon: 'ti-arrow-right' },
      ...props,
    },
  });
}

describe('AuthShell', () => {
  it('shows the step bars: the current one long, those up to it in the accent', () => {
    const view = shell({ bars: { n: 2, total: 4, label: 'Step 2 of 4' } });
    const bars = view.getByRole('img', { name: 'Step 2 of 4' });
    const items = [...bars.querySelectorAll('.bar')];
    expect(items).toHaveLength(4);
    expect(items.map((b) => b.classList.contains('long'))).toEqual([false, true, false, false]);
    expect(items.map((b) => b.classList.contains('on'))).toEqual([true, true, false, false]);
  });

  it('has no step bars without them; the language and light/dark buttons always', () => {
    const view = shell();
    expect(view.queryByRole('img')).toBeNull();
    expect(view.getByRole('button', { name: 'EN Auf Deutsch umstellen' })).toBeInTheDocument();
    expect(view.getAllByRole('button', { name: /theme/ }).length).toBeGreaterThan(0);
  });

  it('brings the focused field into view on the phone, to a third of the panel, also on a zoomed page', async () => {
    const view = shell();
    const field = view.getByLabelText('Field');
    const card = view.container.querySelector<HTMLElement>('.card')!;
    const scrollTo = vi.fn<(to: ScrollToOptions) => void>();
    card.scrollTo = scrollTo as typeof card.scrollTo;
    const at = (zoom: number) => {
      vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 80 * zoom, 390 * zoom, 400 * zoom));
      vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 480 * zoom, 340 * zoom, 49 * zoom));
    };
    const top = async () => {
      scrollTo.mockClear();
      field.blur();
      field.focus();
      await vi.waitFor(() => expect(scrollTo).toHaveBeenCalled());
      return Math.round(scrollTo.mock.lastCall![0].top!);
    };
    at(1);
    expect(await top()).toBe(283);
    const unzoom = zoomPage(1.25);
    at(1.25);
    expect(await top()).toBe(283);
    unzoom();
  });

  it('switches between light and dark with the button in the brand row', async () => {
    prefs.set({ mode: 'light' });
    flushSync();
    const view = shell();
    const toDark = view.getByRole('button', { name: 'Dark theme' });
    expect(toDark).toHaveAttribute('title', 'Dark theme');
    await fireEvent.click(toDark);
    expect(prefs.values.mode).toBe('dark');
    const toLight = view.getByRole('button', { name: 'Light theme' });
    expect(toLight).toHaveAttribute('title', 'Light theme');
    await fireEvent.click(toLight);
    expect(prefs.values.mode).toBe('light');
  });

  it('lists the overview with checks before the current item, which is marked as the current step', () => {
    desktop();
    const view = shell({ overview: { label: 'Sign-in steps', items: ['One', 'Two', 'Three'], current: 2 } });
    const list = view.getByRole('list', { name: 'Sign-in steps' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.textContent?.trim())).toEqual(['One', '2 Two', '3 Three']);
    expect(items[0]).toHaveClass('past');
    expect(items[0]!.querySelector('svg')).not.toBeNull();
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[2]).not.toHaveAttribute('aria-current');
  });

  it('runs "Back" and locks it while the primary button is busy', async () => {
    const onback = vi.fn();
    const view = shell({ back: { label: 'Back', onback } });
    const back = view.getAllByRole('button', { name: 'Back' }).at(-1)!;
    await fireEvent.click(back);
    expect(onback).toHaveBeenCalledOnce();

    await view.rerender({
      primary: { label: 'Continue', icon: 'ti-arrow-right', busy: true, busyLabel: 'Checking …' },
    });
    expect(back).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(back);
    expect(onback).toHaveBeenCalledOnce();
  });

  it('gives the primary button the full width without "Back"', () => {
    desktop();
    const view = shell();
    const actions = view.container.querySelector('.actions')!;
    expect(within(actions as HTMLElement).getAllByRole('button')).toHaveLength(1);
  });

  it('submits on Enter in a field and sets the document title', async () => {
    const onsubmit = vi.fn();
    const view = shell({ onsubmit });
    expect(guest.title).toBe('Screen · Test');
    await fireEvent.keyDown(view.getByLabelText('Field'), { key: 'Enter' });
    expect(onsubmit).toHaveBeenCalledOnce();
    view.unmount();
    expect(guest.title).toBeNull();
  });

  it('puts a text intro in place', () => {
    const view = shell({ intro: 'Long intro' });
    expect(view.container.querySelector('.intro')).toHaveTextContent('Long intro');
  });

  it('holds Back and the primary button in one row of the mobile bottom bar', () => {
    const back = { label: 'Back', onback: () => {} };
    // jsdom has no layout: the mobile layout, with the bottom bar.
    const row = shell({ back });
    const bar = row.container.querySelector('.bottom')!;
    expect([...bar.children].map((el) => el.textContent?.trim())).toEqual(['Back', 'Continue']);
  });

  it('settles with a content key in the language: measuring the other language is no content change', async () => {
    desktop();
    // Capped, so that a loop fails the test instead of freezing it.
    const relayout = Reflect.get(AuthFit.prototype, 'relayout');
    let calls = 0;
    vi.spyOn(AuthFit.prototype, 'relayout').mockImplementation(function (this: AuthFit, w, h) {
      calls += 1;
      if (calls <= 50) relayout.call(this, w, h);
    });
    // `mount` keeps the getter (`render` reads props once): the key follows the language as a component's would.
    const target = document.body.appendChild(document.createElement('div'));
    const app = mount(AuthShell, {
      target,
      props: {
        docTitle: 'Screen · Test',
        title: 'Heading',
        heads: [],
        reg,
        fields,
        primary: { label: 'Continue', icon: 'ti-arrow-right' },
        // Like the name's messages: a text that follows the language the fit measures in.
        get contentKey() {
          return m.setup_name_digits();
        },
      },
    });
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toBeLessThan(10);
    expect(fitLang.value).toBeNull();
    await unmount(app);
    target.remove();
  });
});
