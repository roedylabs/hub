// A menu of a settings row: a value that changes nothing ("Unchanged" of the selection's app access) muted on the
// button only, the page scrolled no further than the chosen option needs, and what closes the list from outside.
import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { violations } from '../../testing/axe.ts';
import SettingsSelect from './SettingsSelect.svelte';

const options = [
  { value: '*', label: 'Unchanged' },
  { value: '', label: 'No access' },
  { value: 'user', label: 'User (default)', sub: 'Uses the app' },
];

const menu = (value: string, muted = false) => {
  const onchange = vi.fn();
  const view = render(SettingsSelect, {
    id: 'st-pk-fm-mail',
    labelledby: 'st-l-fm-mail',
    options,
    value,
    muted,
    isMobile: false,
    onchange,
  });
  return { view, onchange, button: view.container.querySelector<HTMLButtonElement>('#st-pk-fm-mail-b') };
};

describe('SettingsSelect muted', () => {
  it('mutes the button while its value changes nothing', async () => {
    const { view, button } = menu('*', true);
    expect(button).toHaveClass('muted');
    expect(button).toHaveTextContent('Unchanged');
    expect(await violations(view)).toEqual([]);
  });

  it('keeps the button as it is without', () => {
    const { button } = menu('user', false);
    expect(button).not.toHaveClass('muted');
    expect(button).toHaveTextContent('User (default)');
  });

  it('still picks from its list', async () => {
    const { view, button, onchange } = menu('*', true);
    await fireEvent.click(button!);
    await fireEvent.click(await view.findByRole('option', { name: /No access/ }));
    expect(onchange).toHaveBeenCalledWith('');
  });
});

describe('SettingsSelect opening', () => {
  const proto = HTMLElement.prototype as { scrollIntoView?: unknown };
  const own = Object.getOwnPropertyDescriptor(proto, 'scrollIntoView');
  afterEach(() => {
    vi.restoreAllMocks();
    if (own) Object.defineProperty(proto, 'scrollIntoView', own);
    else delete proto.scrollIntoView;
  });

  it('focuses the chosen option and scrolls only as far as it needs', async () => {
    const scroll = vi.fn();
    proto.scrollIntoView = scroll;
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const { view, button } = menu('user');
    await fireEvent.click(button!);
    const chosen = view.getByRole('option', { selected: true });
    await vi.waitFor(() => expect(chosen).toHaveFocus());
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
    expect(scroll.mock.contexts[0]).toBe(chosen);
  });
});

describe('SettingsSelect closing from outside', () => {
  let next: HTMLButtonElement;
  beforeEach(() => (next = document.body.appendChild(document.createElement('button'))));
  afterEach(() => next.remove());

  const lists = () => [...document.querySelectorAll<HTMLElement>('[role="listbox"]')];
  /** The menu with its list open and the focus on the chosen option. */
  async function opened() {
    const { view, button, onchange } = menu('user');
    await fireEvent.click(button!);
    const chosen = view.getByRole('option', { selected: true });
    await vi.waitFor(() => expect(chosen).toHaveFocus());
    return { list: view.getByRole('listbox'), chosen, onchange };
  }

  it('closes with a click elsewhere, and only with the click, not on the press before it', async () => {
    const { list, onchange } = await opened();
    await fireEvent.mouseDown(next);
    // The press takes the focus along.
    next.focus();
    await tick();
    expect(list).toBeInTheDocument();
    await fireEvent.mouseUp(next);
    await fireEvent.click(next);
    expect(list).not.toBeInTheDocument();
    expect(next).toHaveFocus();
    expect(onchange).not.toHaveBeenCalled();
  });

  it('stays open with a click on the list itself, between its options', async () => {
    const { list } = await opened();
    await fireEvent.mouseDown(list);
    await fireEvent.click(list);
    expect(list).toBeInTheDocument();
  });

  it('leaves one list open: the one opened last', async () => {
    const { list } = await opened();
    const other = menu('*');
    await fireEvent.click(other.button!);
    expect(list).not.toBeInTheDocument();
    expect(lists()).toHaveLength(1);
    expect(other.view.container).toContainElement(lists()[0]!);
  });

  it('closes with the context menu beside it, not on the press before it', async () => {
    const { list } = await opened();
    await fireEvent.contextMenu(list);
    expect(list).toBeInTheDocument();
    await fireEvent.mouseDown(next, { button: 2 });
    next.focus();
    await tick();
    expect(list).toBeInTheDocument();
    await fireEvent.contextMenu(next);
    expect(list).not.toBeInTheDocument();
  });

  it('closes when the focus goes on without a press, and stays when it goes nowhere', async () => {
    const { list, chosen } = await opened();
    // Another window.
    chosen.blur();
    await tick();
    expect(list).toBeInTheDocument();
    // "/": the search.
    next.focus();
    await tick();
    expect(list).not.toBeInTheDocument();
    expect(next).toHaveFocus();
  });

  it.each(['the list', 'beside it'])(
    'closes when the focus goes on after a press on %s without a click',
    async (where) => {
      const { list, chosen } = await opened();
      // The middle button, or a drag: neither its release nor a click comes.
      const pressed = where === 'the list' ? chosen : next;
      await fireEvent.mouseDown(pressed, { button: 1 });
      pressed.focus();
      await tick();
      expect(list).toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve));
      const further = document.body.appendChild(document.createElement('button'));
      further.focus();
      await tick();
      expect(list).not.toBeInTheDocument();
      further.remove();
    },
  );

  it('waits under a dialog laid over the page, which gives the focus back to its option', async () => {
    const { list, chosen } = await opened();
    const over = document.body.appendChild(document.createElement('div'));
    over.setAttribute('aria-modal', 'true');
    const retry = over.appendChild(document.createElement('button'));
    retry.focus();
    await fireEvent.click(retry);
    expect(list).toBeInTheDocument();
    over.remove();
    chosen.focus();
    await tick();
    expect(list).toBeInTheDocument();
    expect(chosen).toHaveFocus();
  });
});
