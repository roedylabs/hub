// Taken over from Roedy Mail (`apps/web/src/lib/components/auth/AuthShell.svelte.test.ts`).
import { fireEvent, render, within } from '@testing-library/svelte';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { texts } from '../../i18n.ts';
import { BOARD } from '../../logos.test.data.ts';
import { connectSettings, settings, textLang, type Lang } from '../../settings.svelte.ts';
import { SetupFit } from '../../setup-fit.svelte.ts';
import { ui } from '../../state/ui.svelte.ts';
import { violations } from '../../testing/axe.ts';
import { zoomPage } from '../../testing/index.ts';
import SetupShell from './SetupShell.svelte';

afterEach(() => {
  vi.restoreAllMocks();
  connectSettings({});
  ui.reset();
});

/** A desktop window: jsdom has no layout (width 0 is the mobile layout). */
function desktop(w = 1280, h = 860) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(w);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(h);
}

const fields = createRawSnippet(() => ({ render: () => '<input id="f" aria-label="Field" />' }));

/** What every step gets: the app's brand, what its two buttons do, a field and a primary button. */
const step = (props: Record<string, unknown> = {}) => ({
  logo: BOARD,
  appName: 'Roedy Board',
  onlang: () => {},
  onmode: () => {},
  title: 'Heading',
  fields,
  primary: { label: 'Continue' },
  ...props,
});
const shell = (props: Record<string, unknown> = {}) => render(SetupShell, { props: step(props) });

describe('SetupShell', () => {
  it('shows the app’s logo and name', () => {
    const view = shell();
    expect(view.container.querySelector('.logo [data-app]')).toHaveAttribute('data-app', BOARD.key);
    expect(view.getByText('Roedy Board')).toBeInTheDocument();
  });

  it('shows the step bars: the current one long, those up to it in the accent', () => {
    const view = shell({ bars: { n: 2, total: 4, label: 'Step 2 of 4' } });
    const bars = view.getByRole('img', { name: 'Step 2 of 4' });
    const items = [...bars.querySelectorAll('.bar')];
    expect(items).toHaveLength(4);
    expect(items.map((b) => b.classList.contains('long'))).toEqual([false, true, false, false]);
    expect(items.map((b) => b.classList.contains('on'))).toEqual([true, true, false, false]);
  });

  it('puts the bars under the phone’s top bar and in the row of a card with one column, none beside the overview', () => {
    const bars = { n: 1, total: 2, label: 'Step 1 of 2' };
    const place = () => {
      const view = shell({ bars });
      const parent = view.queryByRole('img', { name: 'Step 1 of 2' })?.parentElement?.className.split(' ')[0] ?? null;
      view.unmount();
      return parent;
    };
    expect(place()).toBe('head');
    desktop(640, 1200);
    expect(place()).toBe('tools');
    desktop(1280, 900);
    expect(place()).toBeNull();
  });

  it('has no step bars without them; the language and light/dark buttons always', () => {
    const view = shell();
    expect(view.queryByRole('img')).toBeNull();
    expect(view.getByRole('button', { name: 'EN Auf Deutsch umstellen' })).toBeInTheDocument();
    expect(view.getAllByRole('button', { name: /theme/ }).length).toBeGreaterThan(0);
  });

  it('hands the language to switch to to the app and shows the one its settings say', async () => {
    const onlang = vi.fn((lang: Lang) => connectSettings({ lang: () => lang }));
    const view = shell({ onlang });
    const toGerman = view.getByRole('button', { name: 'EN Auf Deutsch umstellen' });
    expect(toGerman).toHaveAttribute('title', 'Auf Deutsch umstellen');
    // Read out in the language it switches to.
    expect(within(toGerman).getByText('Auf Deutsch umstellen')).toHaveAttribute('lang', 'de');
    await fireEvent.click(toGerman);
    expect(onlang).toHaveBeenLastCalledWith('de');
    const toEnglish = view.getByRole('button', { name: 'DE Switch to English' });
    expect(within(toEnglish).getByText('Switch to English')).toHaveAttribute('lang', 'en');
    await fireEvent.click(toEnglish);
    expect(onlang).toHaveBeenLastCalledWith('en');
  });

  it('hands the scheme to switch to to the app, light or dark', async () => {
    connectSettings({ mode: () => 'light' });
    const onmode = vi.fn((mode: 'light' | 'dark') => connectSettings({ mode: () => mode }));
    const view = shell({ onmode });
    const toDark = view.getByRole('button', { name: 'Dark theme' });
    expect(toDark).toHaveAttribute('title', 'Dark theme');
    await fireEvent.click(toDark);
    expect(onmode).toHaveBeenLastCalledWith('dark');
    const toLight = view.getByRole('button', { name: 'Light theme' });
    expect(toLight).toHaveAttribute('title', 'Light theme');
    await fireEvent.click(toLight);
    expect(onmode).toHaveBeenLastCalledWith('light');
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

  it('lists the overview with checks before the current item, which is marked as the current step', async () => {
    desktop();
    const view = shell({ overview: { label: 'Sign-in steps', items: ['One', 'Two', 'Three'], current: 2 } });
    const list = view.getByRole('list', { name: 'Sign-in steps' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.textContent?.trim())).toEqual(['One', '2 Two', '3 Three']);
    expect(items[0]).toHaveClass('past');
    expect(items[0]!.querySelector('svg')).not.toBeNull();
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[2]).not.toHaveAttribute('aria-current');
    expect(await violations(view)).toEqual([]);
  });

  it('runs "Back" and locks it while the primary button is busy', async () => {
    const onback = vi.fn();
    const view = shell({ back: { label: 'Back', onback } });
    const back = view.getAllByRole('button', { name: 'Back' }).at(-1)!;
    await fireEvent.click(back);
    expect(onback).toHaveBeenCalledOnce();

    await view.rerender({ primary: { label: 'Continue', busy: true, busyLabel: 'Checking …' } });
    expect(back).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(back);
    expect(onback).toHaveBeenCalledOnce();
    expect(view.getByRole('button', { name: 'Checking …' })).toHaveAttribute('aria-busy', 'true');
    // Without a text of its own the button keeps its label.
    await view.rerender({ primary: { label: 'Continue', busy: true } });
    expect(view.getByRole('button', { name: 'Continue' })).toHaveAttribute('aria-busy', 'true');
  });

  it('gives the primary button the full width without "Back"', () => {
    desktop();
    const view = shell();
    const actions = view.container.querySelector('.actions')!;
    expect(within(actions as HTMLElement).getAllByRole('button')).toHaveLength(1);
  });

  it('submits on Enter in a field; incomplete it says so instead, busy it does nothing', async () => {
    const onsubmit = vi.fn();
    const onblocked = vi.fn();
    const view = shell({ onsubmit, onblocked });
    const enter = () => fireEvent.keyDown(view.getByLabelText('Field'), { key: 'Enter' });
    await enter();
    expect([onsubmit.mock.calls.length, onblocked.mock.calls.length]).toEqual([1, 0]);
    await view.rerender({ primary: { label: 'Continue', disabled: true } });
    await enter();
    expect([onsubmit.mock.calls.length, onblocked.mock.calls.length]).toEqual([1, 1]);
    await view.rerender({ primary: { label: 'Continue', busy: true } });
    await enter();
    expect([onsubmit.mock.calls.length, onblocked.mock.calls.length]).toEqual([1, 1]);
  });

  it('puts a text intro in place', () => {
    const view = shell({ intro: 'Long intro' });
    expect(view.container.querySelector('.intro')).toHaveTextContent('Long intro');
  });

  it('keeps the room of every step’s heading and intro in two columns, out of sight, with the short intro at a denser level', () => {
    const heads = [
      { title: 'One', long: 'Long intro', short: 'Short intro' },
      { title: 'Two', long: 'The same everywhere' },
    ];
    const room = (w: number, h: number) => {
      desktop(w, h);
      const view = shell({ intro: 'Intro', heads });
      const kept = [...view.container.querySelectorAll('.head-ghost')].map((ghost) => [
        ghost.getAttribute('aria-hidden'),
        ...[...ghost.querySelectorAll('[data-text]')].map((el) => el.getAttribute('data-text')),
      ]);
      view.unmount();
      return kept;
    };
    expect(room(1280, 900)).toEqual([
      ['true', 'One', 'Long intro'],
      ['true', 'Two', 'The same everywhere'],
    ]);
    expect(room(1280, 600)).toEqual([
      ['true', 'One', 'Short intro'],
      ['true', 'Two', 'The same everywhere'],
    ]);
    // No intro at the densest level, no second column in a narrower window.
    expect(room(1280, 400)).toEqual([
      ['true', 'One'],
      ['true', 'Two'],
    ]);
    expect(room(640, 1200)).toEqual([]);
  });

  it('holds Back and the primary button in one row of the mobile bottom bar', () => {
    const back = { label: 'Back', onback: () => {} };
    // jsdom has no layout: the mobile layout, with the bottom bar.
    const row = shell({ back });
    const bar = row.container.querySelector('.bottom')!;
    expect([...bar.children].map((el) => el.textContent?.trim())).toEqual(['Back', 'Continue']);
  });

  it('tells the fields to leave their hints out where the level has no room for them', () => {
    const hint = (h: number) => {
      desktop(1280, h);
      const view = shell();
      const value = view.container.querySelector('form')!.style.getPropertyValue('--f-hint');
      view.unmount();
      return value;
    };
    expect([900, 660, 600].map(hint)).toEqual(['', '', 'none']);
  });

  // As with `...rest` in a component around it, or a derived object: reading `reg` there follows everything in it.
  it.each([
    ['the same function', false],
    ['a new function each time', true],
  ])('registers the heading and the card once, whatever else the props follow: %s', async (_, anew) => {
    const calls: string[] = [];
    const reg = (key: string) => () => {
      calls.push(`${key} on`);
      return () => calls.push(`${key} off`);
    };
    const target = document.body.appendChild(document.createElement('div'));
    const app = mount(SetupShell, {
      target,
      props: {
        ...step(),
        get reg() {
          void settings().density();
          return anew ? (key: string) => reg(key) : reg;
        },
      } as never,
    });
    flushSync();
    connectSettings({ density: () => 'compact' });
    flushSync();
    expect(calls.splice(0).sort()).toEqual(['card on', 'heading on']);
    await unmount(app);
    expect(calls.sort()).toEqual(['card off', 'heading off']);
    target.remove();
  });

  it('settles with a content key in the language: measuring the other language is no content change', async () => {
    desktop();
    // Capped, so that a loop fails the test instead of freezing it.
    const relayout = Reflect.get(SetupFit.prototype, 'relayout');
    let calls = 0;
    vi.spyOn(SetupFit.prototype, 'relayout').mockImplementation(function (this: SetupFit, w, h) {
      calls += 1;
      if (calls <= 50) relayout.call(this, w, h);
    });
    const measured: Lang[] = [];
    const t = texts({ en: { message: 'Not a name.' }, de: { message: 'Kein Name.' } });
    // `mount` keeps the getter (`render` reads props once): the key follows the language as a component's would.
    const target = document.body.appendChild(document.createElement('div'));
    const app = mount(SetupShell, {
      target,
      props: {
        ...step(),
        // Like a field's message: a text that follows the language the fit measures in.
        get contentKey() {
          measured.push(textLang());
          return t.message();
        },
      } as never,
    });
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toBeLessThan(10);
    expect(new Set(measured)).toEqual(new Set(['en', 'de']));
    expect(textLang()).toBe('en');
    await unmount(app);
    target.remove();
  });
});
