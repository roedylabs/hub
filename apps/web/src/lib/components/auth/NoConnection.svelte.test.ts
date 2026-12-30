// "No connection" lies over the page: it has the focus until the connection is back, and then gives it back.
import { Reconnect } from '@roedy/ui';
import { fireEvent, render, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NoConnection from '#lib/components/auth/NoConnection.svelte';

/** The message over the page, once it has the focus. */
async function covered() {
  const net = new Reconnect({ probe: () => Promise.resolve(false) });
  const view = render(NoConnection, { net, text: 'Check your connection.' });
  const box = view.getByRole('alertdialog', { name: 'No connection' });
  const button = within(box).getByRole('button', { name: 'Try now' });
  await vi.waitFor(() => expect(button).toHaveFocus());
  return { view, box, button, ground: box.parentElement! };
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

/** A button with the focus inside a custom element, which is all the document says of it. */
function inside() {
  const host = document.body.appendChild(document.createElement('div'));
  const button = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('button'));
  button.focus();
  return { host, button };
}

describe('NoConnection', () => {
  afterEach(() => document.body.replaceChildren());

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
