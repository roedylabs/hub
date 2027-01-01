// "No connection" lies over the page: it has the focus until the connection is back, and then gives it back.
import { fireEvent, render, within } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { focustrap } from '../actions/focustrap.ts';
import { Reconnect } from '../no-connection.svelte.ts';
import { connectSettings } from '../settings.svelte.ts';
import { violations } from '../testing/axe.ts';
import NoConnection from './NoConnection.svelte';

/** The message's own texts; the page passes the one under the title. */
const TEXTS = {
  en: {
    title: 'No connection',
    kept: 'Your details are kept.',
    next: 'Trying again in 5 seconds',
    now: 'Try now',
    checking: 'Checking the connection …',
  },
  de: {
    title: 'Keine Verbindung',
    kept: 'Ihre Angaben bleiben erhalten.',
    next: 'Neuer Versuch in 5 Sekunden',
    now: 'Jetzt versuchen',
    checking: 'Verbindung wird geprüft …',
  },
};

/** The message over the page, once it has the focus. */
async function covered() {
  const net = new Reconnect({ probe: () => Promise.resolve(false) });
  const view = render(NoConnection, { net, text: 'Check your connection.' });
  const box = view.getByRole('alertdialog', { name: 'No connection' });
  const button = within(box).getByRole('button', { name: 'Try now' });
  await vi.waitFor(() => expect(button).toHaveFocus());
  return { view, box, button, ground: box.parentElement! };
}

/** The message as its page opens it, the countdown running; an attempt gets no answer until the message closes. */
function opened() {
  const net = new Reconnect({ probe: () => new Promise(() => {}) });
  net.show();
  onTestFinished(() => net.close());
  const view = render(NoConnection, { net, text: 'Check your connection.' });
  const box = view.getByRole('alertdialog');
  return { view, box, status: () => box.querySelector('.panel-status')!.textContent.trim() };
}

/** A press of the mouse as in a browser: unless it is prevented, the focus goes to the button there, else nowhere. */
async function press(target: Element) {
  if (await fireEvent.mouseDown(target)) {
    const button = target.closest('button');
    if (button) button.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }
  await fireEvent.mouseUp(target);
  await fireEvent.click(target);
}

/** The focus moves while another window has it, so nothing says what it leaves. */
function unsaid(move: () => void) {
  const silent = (event: Event) => event.stopImmediatePropagation();
  addEventListener('focusout', silent, { capture: true });
  move();
  removeEventListener('focusout', silent, { capture: true });
}

/** A button with the focus inside a custom element, which is all the document says of it. */
function inside() {
  const host = document.body.appendChild(document.createElement('div'));
  const button = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('button'));
  button.focus();
  return { host, button };
}

describe('NoConnection', () => {
  afterEach(() => {
    document.body.replaceChildren();
    connectSettings({});
  });

  it.each(['en', 'de'] as const)('says what is going on in the language of the settings (%s)', async (lang) => {
    const t = TEXTS[lang];
    connectSettings({ lang: () => lang });
    const { box, status } = opened();
    expect(box).toHaveAccessibleName(t.title);
    expect(box).toHaveAccessibleDescription(`Check your connection. ${t.kept}`);
    expect(box.querySelector('.kept-line')).toHaveTextContent(t.kept);
    expect(status()).toBe(t.next);
    const button = within(box).getByRole('button', { name: t.now });
    await fireEvent.click(button);
    expect(button).toHaveAccessibleName(t.checking);
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(status()).toBe(t.checking);
  });

  it('follows the language while it lies over the page, and takes what is kept in the page’s own words', async () => {
    connectSettings({ lang: () => 'en' });
    const { view, box, status } = opened();
    connectSettings({ lang: () => 'de' });
    flushSync();
    expect(box).toHaveAccessibleName(TEXTS.de.title);
    expect(box).toHaveAccessibleDescription(`Check your connection. ${TEXTS.de.kept}`);
    expect(status()).toBe(TEXTS.de.next);
    await view.rerender({ kept: 'Nothing is lost.' });
    expect(box).toHaveAccessibleDescription('Check your connection. Nothing is lost.');
    expect(box.querySelector('.kept-line')).toHaveTextContent('Nothing is lost.');
  });

  it('has no axe violations, waiting and checking', async () => {
    const { view, box } = opened();
    expect(await violations(view.baseElement)).toEqual([]);
    await fireEvent.click(within(box).getByRole('button'));
    expect(await violations(view.baseElement)).toEqual([]);
  });

  it.each(['ground', 'text'])('keeps the focus, and the keys from the page, when its %s is pressed', async (where) => {
    const { box, button, ground } = await covered();
    const reached = vi.fn();
    document.body.addEventListener('keydown', reached, { once: true });
    await press(where === 'ground' ? ground : within(box).getByRole('heading'));
    expect(button).toHaveFocus();
    // The search of the page behind it.
    await fireEvent.keyDown(document.activeElement!, { key: '/' });
    expect(reached).not.toHaveBeenCalled();
  });

  it('leaves a press on "Try now" to the browser', async () => {
    const { button } = await covered();
    for (const target of [button, button.firstElementChild!]) expect(await fireEvent.mouseDown(target)).toBe(true);
  });

  it('keeps Tab on "Try now", focused anew while it has no ring, which Firefox shows once the focus moves', async () => {
    const { button } = await covered();
    const focused = vi.fn();
    button.addEventListener('focus', focused);
    const ring = vi.spyOn(button, 'matches').mockReturnValue(false);
    expect(await fireEvent.keyDown(button, { key: 'Tab' })).toBe(false);
    expect(focused).toHaveBeenCalledTimes(1);
    ring.mockReturnValue(true);
    expect(await fireEvent.keyDown(button, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(focused).toHaveBeenCalledTimes(1);
    expect(button).toHaveFocus();
  });

  it('has the focus back when a change of page ends behind it, which leaves it on the document', async () => {
    const link = document.body.appendChild(document.createElement('button'));
    link.focus();
    const { view, button } = await covered();
    // As SvelteKit does it: first off whatever has it, then onto the document.
    button.blur();
    await vi.waitFor(() => expect(button).toHaveFocus());
    button.blur();
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
    await vi.waitFor(() => expect(button).toHaveFocus());
    view.unmount();
    expect(link).toHaveFocus();
  });

  it('takes the focus back from a menu that opens in the same moment, and gives it to that in the end', async () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const { view, button } = await covered();
    const { host, button: entry } = inside();
    await vi.waitFor(() => expect(button).toHaveFocus());
    view.unmount();
    expect(document.activeElement).toBe(host);
    expect(host.shadowRoot!.activeElement).toBe(entry);
  });

  it('stays usable when a dialog opens only after it, which has the focus in the end', async () => {
    const { view, button, ground } = await covered();
    const page = document.body.appendChild(document.createElement('main'));
    const dialog = document.body.appendChild(document.createElement('div'));
    const field = dialog.appendChild(document.createElement('input'));
    onTestFinished(focustrap(dialog) as () => void);
    field.focus();
    expect([page, ground].map((el) => !!el.inert)).toEqual([true, false]);
    await vi.waitFor(() => expect(button).toHaveFocus());
    view.unmount();
    expect(field).toHaveFocus();
  });

  it('has the focus when the window gets it back, in which something had dropped it meanwhile', async () => {
    const { button } = await covered();
    unsaid(() => button.blur());
    await Promise.resolve();
    expect(document.body).toHaveFocus();
    dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(button).toHaveFocus());
  });

  it('takes the focus back from what Tab reaches first in the page from the address bar', async () => {
    const first = document.body.appendChild(document.createElement('button'));
    const { button } = await covered();
    unsaid(() => first.focus());
    await vi.waitFor(() => expect(button).toHaveFocus());
  });

  it('leaves the focus to a second message in front of it', async () => {
    await covered();
    const net = new Reconnect({ probe: () => Promise.resolve(false) });
    const front = render(NoConnection, { net, text: 'Check your connection.' });
    const other = front.getAllByRole('button', { name: 'Try now' }).at(-1);
    await vi.waitFor(() => expect(other).toHaveFocus());
    await new Promise((resolve) => setTimeout(resolve));
    expect(other).toHaveFocus();
  });

  it('gives the focus back to what had it inside a custom element', async () => {
    const { host, button } = inside();
    const { view } = await covered();
    view.unmount();
    expect(document.activeElement).toBe(host);
    expect(host.shadowRoot!.activeElement).toBe(button);
  });

  it('gives it to the dialog in front when that custom element lies inert behind it', async () => {
    const { host } = inside();
    host.inert = true;
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('aria-modal', 'true');
    dialog.tabIndex = -1;
    const { view } = await covered();
    view.unmount();
    expect(dialog).toHaveFocus();
  });

  it('scrolls in a window too low for it, with "Try now" in what scrolls so that the arrow keys do too', async () => {
    let measure = (): void => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(run: () => void) {
          measure = run;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const { box, button } = await covered();
      const room = box.querySelector<HTMLElement>('.scroll')!;
      expect(room).not.toHaveClass('tight');
      expect(room).toContainElement(button);
      expect(room).toContainElement(within(box).getByRole('heading'));
      vi.spyOn(room.firstElementChild as HTMLElement, 'offsetHeight', 'get').mockReturnValue(392);
      vi.spyOn(room, 'clientHeight', 'get').mockReturnValue(312);
      measure();
      await vi.waitFor(() => expect(room).toHaveClass('tight'));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
