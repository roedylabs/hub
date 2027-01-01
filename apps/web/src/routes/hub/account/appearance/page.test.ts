// Account › Appearance on the frame's cards: the colour scheme as three cards, Text & motion and Layout as rows,
// every choice saved through `PUT settings`, "Saved" once the server saved font size, animations or density.
import { fireEvent, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefs, type Settings } from '#lib/state/prefs.svelte.ts';
import { ui } from '@roedy/ui';
import { zoomPage } from '@roedy/ui/testing';
import { renderSignedIn, resetSignedIn, setPhone, setWidth, type ApiRoutes } from '#lib/test/signed-in.ts';
import Page from './+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));

const STORED: { version: number; settings: Partial<Settings> } = { version: 3, settings: { lang: 'en', mode: null } };
const saved = (version: number, settings: Record<string, unknown>) => ({
  body: { version, settings: { ...STORED.settings, ...settings } },
});
const NOT_SAVED = { status: 500, body: { error: 'internal' } };

/** An answer that waits until `answer()`. */
function waiting<T>(value: T) {
  let resolve = (): void => {};
  const route = () => new Promise<T>((done) => (resolve = () => done(value)));
  return { route, answer: () => resolve() };
}

function group(name: string) {
  return within(screen.getByRole('radiogroup', { name }));
}

function checked(name: string) {
  return group(name).getByRole('radio', { checked: true });
}

/** The page with the account's stored settings loaded, as after sign-in. */
async function loaded(api: ApiRoutes = {}, stored = STORED) {
  const view = renderSignedIn(Page, { role: 'user', api: { 'GET settings': [{ body: stored }], ...api } });
  await prefs.load();
  return view;
}

/**
 * The page in the layout's `main`, scrolled to its end, 200 px, with the font size's row 500 px down it. With a smaller
 * font the end is further up: the browser moves the page there before anything else can. With another size Firefox keeps
 * how far it is scrolled in the window's pixels, the other browsers in the page's.
 */
function atEnd(view: { container: HTMLElement }, firefox = false) {
  const main = document.body.appendChild(document.createElement('main'));
  main.append(view.container);
  const ends = { small: 130, medium: 200, large: 272 };
  const zooms = { small: 0.92, medium: 1, large: 1.1 };
  const kept = () => (firefox ? zooms[prefs.values.font_size] : 1);
  let top = 200;
  Object.defineProperty(main, 'scrollTop', {
    get: () => (top = Math.min(top, ends[prefs.values.font_size] * kept())) / kept(),
    set: (to: number) => (top = Math.min(to, ends[prefs.values.font_size]) * kept()),
  });
  screen.getByRole('radiogroup', { name: 'Font size' }).getBoundingClientRect = () =>
    new DOMRect(0, (500 - main.scrollTop) * zooms[prefs.values.font_size], 240, 44);
  return main;
}

const puts = (view: { calls: { method: string; body?: unknown }[] }) =>
  view.calls.filter((c) => c.method === 'PUT').map((c) => c.body);

afterEach(() => {
  resetSignedIn();
});

describe('Appearance page', () => {
  it('shows its heading and three cards: colour scheme, text & motion, layout', () => {
    const view = renderSignedIn(Page, { role: 'user' });
    expect(view.getByRole('heading', { level: 1 })).toHaveTextContent('Appearance');
    expect(view.getByText('Color scheme, text size and layout.')).toBeInTheDocument();
    expect(view.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Color scheme',
      'Text & motion',
      'Layout',
    ]);
    const scheme = view.getByRole('region', { name: 'Color scheme' });
    expect(scheme).toHaveTextContent('Light, dark, or matching your device.');
    // The two cards of rows have no line under their titles.
    expect(view.getByRole('region', { name: 'Text & motion' }).querySelector('.htext p')).toBeNull();
    expect(view.getByRole('region', { name: 'Layout' }).querySelector('.htext p')).toBeNull();
    // Nothing of the earlier page: no tabs to jump, no column of its own.
    expect(view.queryByRole('button', { name: 'Text & motion' })).toBeNull();
    expect(view.container.querySelector('[data-sec]')).toBeNull();
  });

  it('offers the colour schemes as cards, without a choice the system’s', () => {
    renderSignedIn(Page, { role: 'user' });
    const radios = group('Color scheme').getAllByRole('radio');
    expect(radios.map((r) => r.textContent.trim())).toEqual(['Light', 'Dark', 'System']);
    expect(checked('Color scheme')).toHaveTextContent('System');
    // One tab stop: the chosen card.
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
  });

  it('draws each card’s picture in its scheme’s own colours, System half light, half dark', () => {
    renderSignedIn(Page);
    const prev = (name: string, part: string) =>
      group('Color scheme').getByRole('radio', { name }).querySelector<HTMLElement>(part)?.style.background;
    expect(prev('Light', '.prev')).toBe('rgb(243, 238, 231)');
    expect(prev('Light', '.p-card')).toBe('rgb(255, 253, 250)');
    expect(prev('Light', '.p-line')).toBe('rgb(214, 202, 189)');
    expect(prev('Light', '.p-line.short')).toBe('rgb(230, 221, 210)');
    expect(prev('Dark', '.prev')).toBe('rgb(24, 20, 17)');
    expect(prev('Dark', '.p-card')).toBe('rgb(34, 29, 25)');
    expect(prev('System', '.prev')).toContain('linear-gradient(90deg');
    // The picture is decoration: the card is named by its word.
    const light = group('Color scheme').getByRole('radio', { name: 'Light' });
    expect(light.querySelector('.prev')).toHaveAttribute('aria-hidden', 'true');
    // Below it the dot, the scheme's symbol and its name.
    expect(light.querySelector('.foot .check')).not.toBeNull();
    expect(light.querySelector('.foot .icon .tabler-icon-sun')).not.toBeNull();
  });

  it('sets the cards closer where there is less room than drawn, not beside a second column', async () => {
    prefs.set({ font_size: 'large' });
    setPhone(true);
    renderSignedIn(Page);
    const cards = screen.getByRole('radiogroup', { name: 'Color scheme' });
    expect(cards).toHaveClass('mob', 'tight');
    prefs.set({ font_size: 'medium' });
    await tick();
    expect(cards).not.toHaveClass('tight');
    setWidth(320);
    await tick();
    expect(cards).toHaveClass('mob', 'tight');
    prefs.set({ font_size: 'large' });
    vi.stubGlobal('innerWidth', 1440);
    window.dispatchEvent(new Event('resize'));
    await tick();
    expect(cards).not.toHaveClass('tight');
  });

  it('has no accent to choose and nothing set by an administrator', () => {
    const view = renderSignedIn(Page, { role: 'user' });
    expect(view.queryByRole('radiogroup', { name: 'Accent color' })).toBeNull();
    expect(view.queryByText('Set by your administrator')).toBeNull();
    expect(view.queryByText('Set for everyone')).toBeNull();
    expect(view.queryByText(/accent/i)).toBeNull();
    expect(ui.pageDialog).toBeNull();
    expect(Object.hasOwn(prefs.values, 'accent')).toBe(false);
  });

  it('picks a colour scheme with a click or the arrow keys, saved without "Saved"', async () => {
    const view = await loaded({
      'PUT settings': [saved(4, { mode: 'light' }), saved(5, { mode: 'dark' })],
    });
    await fireEvent.click(group('Color scheme').getByRole('radio', { name: 'Light' }));
    expect(prefs.values.mode).toBe('light');
    expect(checked('Color scheme')).toHaveTextContent('Light');
    await fireEvent.keyDown(checked('Color scheme'), { key: 'ArrowRight' });
    expect(prefs.values.mode).toBe('dark');
    expect(checked('Color scheme')).toHaveFocus();
    await prefs.settled();
    expect(puts(view)).toEqual([
      { version: 3, settings: { mode: 'light' } },
      { version: 4, settings: { mode: 'dark' } },
    ]);
    // The scheme shows itself: no toast.
    expect(ui.toast).toBeNull();
    // The chosen card again changes nothing.
    await fireEvent.click(checked('Color scheme'));
    await prefs.settled();
    expect(puts(view)).toHaveLength(2);
  });

  it('saves font size, animations and density and says "Saved" once the server did', async () => {
    const view = await loaded({
      'PUT settings': [
        saved(4, { font_size: 'large' }),
        saved(5, { font_size: 'large', animations: false }),
        saved(6, { font_size: 'large', animations: false, density: 'compact' }),
      ],
    });
    expect(
      group('Font size')
        .getAllByRole('radio')
        .map((r) => r.textContent.trim()),
    ).toEqual(['Small', 'Medium', 'Large']);
    expect(checked('Font size')).toHaveTextContent('Medium');
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    expect(prefs.values.font_size).toBe('large');
    expect(checked('Font size')).toHaveTextContent('Large');
    // Without its own symbol: the toast's check.
    await vi.waitFor(() => expect(ui.toast).toMatchObject({ text: 'Saved', error: false }));
    expect(ui.toast?.icon).toBeUndefined();
    ui.toasts.dismiss();

    const anim = view.getByRole('switch', { name: 'Animations' });
    expect(anim).toHaveAccessibleDescription('Springy transitions and floating elements');
    expect(anim).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(anim);
    expect(prefs.values.animations).toBe(false);
    expect(anim).toHaveAttribute('aria-checked', 'false');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    ui.toasts.dismiss();

    expect(
      group('Density')
        .getAllByRole('radio')
        .map((r) => r.textContent.trim()),
    ).toEqual(['Compact', 'Normal', 'Comfortable']);
    await fireEvent.click(group('Density').getByRole('radio', { name: 'Compact' }));
    expect(prefs.values.density).toBe('compact');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    expect(puts(view)).toEqual([
      { version: 3, settings: { font_size: 'large' } },
      { version: 4, settings: { animations: false } },
      { version: 5, settings: { density: 'compact' } },
    ]);
  });

  it('keeps the font size’s row where it is in the window while the page grows and shrinks, and the focus', async () => {
    const view = await loaded({
      'PUT settings': [saved(4, { font_size: 'large' }), saved(5, { font_size: 'small' })],
    });
    // The page scrolls in the layout's `main`, as here; the row is 500 px down it.
    const main = document.body.appendChild(document.createElement('main'));
    main.append(view.container);
    main.scrollTop = 200;
    const zoom = () => ({ small: 0.92, medium: 1, large: 1.1 })[prefs.values.font_size];
    const row = screen.getByRole('radiogroup', { name: 'Font size' });
    row.getBoundingClientRect = () => new DOMRect(0, (500 - main.scrollTop) * zoom(), 240, 44);
    for (const [name, size] of [
      ['Large', 1.1],
      ['Small', 0.92],
    ] as const) {
      const unzoom = zoomPage(size);
      const button = group('Font size').getByRole('radio', { name });
      button.focus();
      await fireEvent.click(button);
      await vi.waitFor(() => expect(row.getBoundingClientRect().top).toBeCloseTo(300));
      // Saved, it stays there.
      await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
      ui.toasts.dismiss();
      await new Promise((resolve) => setTimeout(resolve));
      unzoom();
      expect(main.scrollTop).toBeCloseTo(500 - 300 / size);
      expect(button).toHaveFocus();
    }
    main.remove();
  });

  it('keeps it there also where the browser has no `currentCSSZoom` and gives the page’s own pixels', async () => {
    const view = await loaded({ 'PUT settings': [saved(4, { font_size: 'large' })] });
    const main = document.body.appendChild(document.createElement('main'));
    main.append(view.container);
    main.scrollTop = 200;
    const zoom = () => (prefs.values.font_size === 'large' ? 1.1 : 1);
    const style = window.getComputedStyle.bind(window);
    const styles = vi
      .spyOn(window, 'getComputedStyle')
      .mockImplementation((el, pseudo) =>
        el === document.body ? ({ zoom: String(zoom()) } as unknown as CSSStyleDeclaration) : style(el, pseudo),
      );
    const row = screen.getByRole('radiogroup', { name: 'Font size' });
    row.getBoundingClientRect = () => new DOMRect(0, 500 - main.scrollTop, 240, 44);
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    // 300 px down the window before and after.
    await vi.waitFor(() => expect(row.getBoundingClientRect().top * zoom()).toBeCloseTo(300));
    styles.mockRestore();
    main.remove();
  });

  it('scrolls back when a font size is not saved and goes back', async () => {
    const view = await loaded({ 'PUT settings': [{ status: 500, body: { error: 'internal' } }] });
    const main = document.body.appendChild(document.createElement('main'));
    main.append(view.container);
    main.scrollTop = 200;
    const row = screen.getByRole('radiogroup', { name: 'Font size' });
    row.getBoundingClientRect = () =>
      new DOMRect(0, (500 - main.scrollTop) * (prefs.values.font_size === 'large' ? 1.1 : 1), 240, 44);
    const unzoom = zoomPage(1.1);
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    await vi.waitFor(() => expect(main.scrollTop).toBeCloseTo(500 - 300 / 1.1));
    unzoom();
    await vi.waitFor(() => expect(prefs.values.font_size).toBe('medium'));
    await vi.waitFor(() => expect(main.scrollTop).toBeCloseTo(200));
    main.remove();
  });

  it.each([
    { browser: 'Chrome', name: 'Large', waits: false, chosen: 500 - 300 / 1.1, back: 200 },
    { browser: 'Chrome', name: 'Small', waits: false, chosen: 130, back: 200 },
    { browser: 'Chrome', name: 'Large', waits: true, chosen: 500 - 300 / 1.1, back: 150 },
    { browser: 'Chrome', name: 'Small', waits: true, chosen: 130, back: 150 },
    { browser: 'Firefox', name: 'Large', waits: true, chosen: 500 - 300 / 1.1, back: 150 },
    { browser: 'Firefox', name: 'Small', waits: true, chosen: 130, back: 150 },
  ])('goes back to the end of the page at once in $browser: $name, scrolled and more to save: $waits', async (one) => {
    const { browser, name, waits, chosen, back } = one;
    let fail = (): void => {};
    const view = await loaded({
      'PUT settings': [
        () => new Promise<typeof NOT_SAVED>((resolve) => (fail = () => resolve(NOT_SAVED))),
        () => new Promise<never>(() => {}),
      ],
    });
    const main = atEnd(view, browser === 'Firefox');
    const unzoom = zoomPage(name === 'Large' ? 1.1 : 0.92);
    await fireEvent.click(group('Font size').getByRole('radio', { name }));
    await vi.waitFor(() => expect(main.scrollTop).toBeCloseTo(chosen));
    unzoom();
    if (waits) {
      await fireEvent.click(group('Density').getByRole('radio', { name: 'Compact' }));
      main.scrollTop -= 50;
      await fireEvent.scroll(main);
    }
    fail();
    await vi.waitFor(() => expect(prefs.values.font_size).toBe('medium'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(main.scrollTop).toBeCloseTo(back);
    main.remove();
  });

  it('stays where it is when another tab changes the size once the one chosen here is saved', async () => {
    const view = await loaded({
      'GET settings': [{ body: STORED }, saved(5, { font_size: 'medium' })],
      'PUT settings': [saved(4, { font_size: 'small' })],
    });
    const main = atEnd(view);
    const unzoom = zoomPage(0.92);
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Small' }));
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    unzoom();
    expect(main.scrollTop).toBe(130);
    main.scrollTop = 0;
    await fireEvent.scroll(main);
    await prefs.follow();
    await tick();
    expect(checked('Font size')).toHaveTextContent('Medium');
    expect(main.scrollTop).toBe(0);
    main.remove();
  });

  // The first answer comes once the sizes are chosen. Those that waited for it are sent as one, the last.
  it.each([
    {
      when: 'something else before two sizes is not saved',
      before: 'Compact',
      choices: ['Large', 'Small'],
      answers: [NOT_SAVED, saved(4, { font_size: 'small' })],
      left: 'small',
    },
    {
      when: 'the size left is one chosen twice',
      before: 'Compact',
      choices: ['Large', 'Small', 'Large'],
      answers: [NOT_SAVED, saved(4, { font_size: 'large' })],
      left: 'large',
    },
    {
      when: 'only the first of two sizes is saved',
      before: null,
      choices: ['Large', 'Small'],
      answers: [saved(4, { font_size: 'large' }), NOT_SAVED],
      left: 'large',
    },
  ] as const)('stays where the size that is left was chosen: $when', async ({ before, choices, answers, left }) => {
    let answer = (): void => {};
    const first = new Promise<(typeof answers)[0]>((resolve) => (answer = () => resolve(answers[0])));
    const view = await loaded({ 'PUT settings': [() => first, answers[1]] });
    const main = document.body.appendChild(document.createElement('main'));
    main.append(view.container);
    main.scrollTop = 200;
    const zooms = { small: 0.92, medium: 1, large: 1.1 };
    const row = screen.getByRole('radiogroup', { name: 'Font size' });
    row.getBoundingClientRect = () => new DOMRect(0, (500 - main.scrollTop) * zooms[prefs.values.font_size], 240, 44);
    if (before) await fireEvent.click(group('Density').getByRole('radio', { name: before }));
    let unzoom = (): void => {};
    for (const name of choices) {
      const zoom = name === 'Large' ? zooms.large : zooms.small;
      unzoom = zoomPage(zoom);
      await fireEvent.click(group('Font size').getByRole('radio', { name }));
      await vi.waitFor(() => expect(main.scrollTop).toBeCloseTo(500 - 300 / zoom));
    }
    answer();
    await prefs.settled();
    await new Promise((resolve) => setTimeout(resolve));
    unzoom();
    expect(prefs.values).toMatchObject({ font_size: left, density: 'normal' });
    expect(main.scrollTop).toBeCloseTo(500 - 300 / zooms[left]);
    main.remove();
  });

  it('does not scroll the next page when a font size is not saved after this one was left', async () => {
    let fail = (): void => {};
    const view = await loaded({
      'PUT settings': [
        () =>
          new Promise<{ status: number; body: unknown }>((resolve) => {
            fail = () => resolve({ status: 500, body: { error: 'internal' } });
          }),
      ],
    });
    const main = document.body.appendChild(document.createElement('main'));
    main.append(view.container);
    main.scrollTop = 200;
    const row = screen.getByRole('radiogroup', { name: 'Font size' });
    row.getBoundingClientRect = () =>
      new DOMRect(0, (500 - main.scrollTop) * (prefs.values.font_size === 'small' ? 0.92 : 1), 240, 44);
    const unzoom = zoomPage(0.92);
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Small' }));
    await vi.waitFor(() => expect(main.scrollTop).toBeCloseTo(500 - 300 / 0.92));
    unzoom();
    // The layout keeps its `main` for the next page, which starts at the top.
    view.unmount();
    main.scrollTop = 0;
    fail();
    await vi.waitFor(() => expect(prefs.values.font_size).toBe('medium'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(main.scrollTop).toBe(0);
    main.remove();
  });

  it('says "Saved" only once the server answered', async () => {
    const put = waiting(saved(4, { density: 'comfortable' }));
    await loaded({ 'PUT settings': [put.route] });
    await fireEvent.click(group('Density').getByRole('radio', { name: 'Comfortable' }));
    expect(checked('Density')).toHaveTextContent('Comfortable');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ui.toast).toBeNull();
    put.answer();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
  });

  it('keeps the last choice when it changes again while the first is being saved', async () => {
    const first = waiting(saved(4, { density: 'compact' }));
    const second = waiting(saved(5, { density: 'comfortable' }));
    const view = await loaded({ 'PUT settings': [first.route, second.route] });
    await fireEvent.click(group('Density').getByRole('radio', { name: 'Compact' }));
    await fireEvent.click(group('Density').getByRole('radio', { name: 'Comfortable' }));
    expect(checked('Density')).toHaveTextContent('Comfortable');
    first.answer();
    // The first answer is taken over once the second change goes out: it does not bring the earlier choice back, not
    // even until the second answer, and nothing is "Saved" yet.
    await vi.waitFor(() => expect(puts(view)).toHaveLength(2));
    await tick();
    expect(checked('Density')).toHaveTextContent('Comfortable');
    expect(ui.toast).toBeNull();
    second.answer();
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    expect(checked('Density')).toHaveTextContent('Comfortable');
    expect(prefs.values.density).toBe('comfortable');
    expect(puts(view)).toEqual([
      { version: 3, settings: { density: 'compact' } },
      { version: 4, settings: { density: 'comfortable' } },
    ]);
  });

  it('takes a newer state over on a version conflict and sends the own choice on top of it', async () => {
    const view = await loaded({
      'PUT settings': [
        {
          status: 409,
          body: { error: 'version_conflict', version: 7, settings: { ...STORED.settings, mode: 'light' } },
        },
        saved(8, { mode: 'light', font_size: 'small' }),
      ],
    });
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Small' }));
    await prefs.settled();
    expect(puts(view)).toEqual([
      { version: 3, settings: { font_size: 'small' } },
      { version: 7, settings: { font_size: 'small' } },
    ]);
    // The other device's colour scheme shows up too.
    expect(checked('Color scheme')).toHaveTextContent('Light');
    expect(checked('Font size')).toHaveTextContent('Small');
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
  });

  it('goes back to the saved choice when saving fails, without "Saved"', async () => {
    await loaded(
      {
        'PUT settings': [
          { status: 500, body: { error: 'internal' } },
          { status: 500, body: { error: 'internal' } },
        ],
      },
      { ...STORED, settings: { ...STORED.settings, mode: 'dark' } },
    );
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    expect(checked('Font size')).toHaveTextContent('Large');
    await prefs.settled();
    // The layout shows the error for `prefs.error`.
    expect(prefs.error).not.toBeNull();
    await vi.waitFor(() => expect(checked('Font size')).toHaveTextContent('Medium'));
    expect(ui.toast).toBeNull();
    // The scheme goes back as well.
    await fireEvent.click(group('Color scheme').getByRole('radio', { name: 'Light' }));
    await prefs.settled();
    await vi.waitFor(() => expect(checked('Color scheme')).toHaveTextContent('Dark'));
  });

  it('does not say "Saved" when a choice failed and one waiting behind it was saved', async () => {
    let answer = (): void => {};
    const view = await loaded({
      'PUT settings': [
        () =>
          new Promise<{ status: number; body: unknown }>((resolve) => {
            answer = () => resolve({ status: 500, body: { error: 'internal' } });
          }),
        saved(4, { mode: 'dark' }),
      ],
    });
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    await fireEvent.click(group('Color scheme').getByRole('radio', { name: 'Dark' }));
    answer();
    await prefs.settled();
    await new Promise((resolve) => setTimeout(resolve));
    expect(puts(view)).toEqual([
      { version: 3, settings: { font_size: 'large' } },
      { version: 3, settings: { mode: 'dark' } },
    ]);
    expect(checked('Font size')).toHaveTextContent('Medium');
    expect(checked('Color scheme')).toHaveTextContent('Dark');
    // The saved one cleared the error; the font size went back all the same.
    expect(prefs.error).toBeNull();
    expect(ui.toast).toBeNull();
  });

  it('does not say "Saved" when the account’s settings did not load: the choice stays in this browser', async () => {
    const view = renderSignedIn(Page, {
      role: 'user',
      api: { 'GET settings': [{ status: 500, body: { error: 'internal' } }] },
    });
    await expect(prefs.load()).rejects.toThrow();
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    expect(checked('Font size')).toHaveTextContent('Large');
    await prefs.settled();
    await new Promise((resolve) => setTimeout(resolve));
    expect(puts(view)).toEqual([]);
    expect(ui.toast).toBeNull();
  });

  it('keeps a choice made while the account’s settings still load, and says "Saved" once it is stored', async () => {
    let answer = (): void => {};
    const view = renderSignedIn(Page, {
      role: 'user',
      api: {
        'GET settings': [
          () =>
            new Promise<ReturnType<typeof saved>>((resolve) => {
              answer = () => resolve(saved(3, { font_size: 'small', density: 'compact' }));
            }),
        ],
        'PUT settings': [saved(4, { font_size: 'large', density: 'compact' })],
      },
    });
    const loading = prefs.load();
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    expect(ui.toast).toBeNull();
    answer();
    await loading;
    await vi.waitFor(() => expect(ui.toast?.text).toBe('Saved'));
    expect(checked('Font size')).toHaveTextContent('Large');
    expect(checked('Density')).toHaveTextContent('Compact');
    expect(puts(view)).toEqual([{ version: 3, settings: { font_size: 'large' } }]);
  });

  it('does not say "Saved" after a sign-out while it was being saved', async () => {
    let answer = (): void => {};
    await loaded({
      'PUT settings': [
        () =>
          new Promise<ReturnType<typeof saved>>((resolve) => {
            answer = () => resolve(saved(4, { font_size: 'large' }));
          }),
      ],
    });
    await fireEvent.click(group('Font size').getByRole('radio', { name: 'Large' }));
    prefs.reset();
    answer();
    await new Promise((resolve) => setTimeout(resolve));
    expect(ui.toast).toBeNull();
  });

  it('shows the stored choices of the account', async () => {
    await loaded(
      {},
      {
        version: 9,
        settings: { lang: 'en', mode: 'dark', font_size: 'small', density: 'comfortable', animations: false },
      },
    );
    expect(checked('Color scheme')).toHaveTextContent('Dark');
    expect(checked('Font size')).toHaveTextContent('Small');
    expect(checked('Density')).toHaveTextContent('Comfortable');
    expect(screen.getByRole('switch', { name: 'Animations' })).toHaveAttribute('aria-checked', 'false');
  });

  it('lays the cards out on the phone: the three schemes side by side, the segments across their rows', () => {
    setPhone(true);
    const view = renderSignedIn(Page, { role: 'user' });
    // The bar above names the page: the heading is for screen readers.
    expect(view.getByRole('heading', { level: 1 })).toHaveClass('sr-only');
    expect(view.container.querySelector('.modes')).toHaveClass('mob');
    expect(group('Color scheme').getAllByRole('radio')).toHaveLength(3);
    // Dot and name without the symbol, so that the names fit whole.
    for (const card of group('Color scheme').getAllByRole('radio')) {
      expect(card.querySelector('.foot .check')).not.toBeNull();
      expect(card.querySelector('.foot .icon')).toBeNull();
    }
    for (const name of ['Font size', 'Density']) {
      expect(screen.getByRole('radiogroup', { name })).toHaveClass('wide');
    }
    // The switch stays beside its words.
    expect(view.getByRole('switch', { name: 'Animations' }).closest('.row')).not.toHaveClass('stack');
  });

  it('says it in German', async () => {
    await loaded({}, { version: 1, settings: { lang: 'de', mode: null } });
    await vi.waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Darstellung'));
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Farbschema',
      'Text & Bewegung',
      'Layout',
    ]);
    expect(screen.getByText('Hell, dunkel oder wie Ihr Gerät.')).toBeInTheDocument();
    expect(screen.getByText('Abstände in der Oberfläche')).toBeInTheDocument();
    expect(
      group('Farbschema')
        .getAllByRole('radio')
        .map((r) => r.textContent.trim()),
    ).toEqual(['Hell', 'Dunkel', 'System']);
  });
});
