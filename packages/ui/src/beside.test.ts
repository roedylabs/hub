import { fireEvent } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beside, closeOnOutside } from './beside.ts';

const find = (id: string) => document.getElementById(id)!;
afterEach(() => (document.body.innerHTML = ''));

describe('beside', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <main id="page"><div id="popup"><button id="inside"></button></div><button id="next"></button></main>
      <div id="ground"><div role="dialog" aria-modal="true" id="over"><button id="ok"></button></div></div>
      <div id="around">
        <div role="dialog" aria-modal="true" id="form">
          <div id="own"><button id="option"></button></div><button id="save"></button>
        </div>
      </div>`;
  });

  it('is everything on the page outside the popup', () => {
    for (const id of ['next', 'page']) expect(beside(find('popup'), find(id))).toBe(true);
    for (const id of ['popup', 'inside']) expect(beside(find('popup'), find(id))).toBe(false);
  });

  it('is nothing in and around a dialog laid over the popup, and the rest of the dialog the popup is in', () => {
    for (const id of ['over', 'ok', 'ground', 'save']) expect(beside(find('popup'), find(id))).toBe(false);
    for (const id of ['form', 'save', 'around']) expect(beside(find('own'), find(id))).toBe(true);
    for (const id of ['option', 'ok', 'ground']) expect(beside(find('own'), find(id))).toBe(false);
  });

  it('is the ground around a dialog that waits closed in the page', () => {
    // jsdom lays nothing out: the dialog says itself that it does not show.
    find('over').checkVisibility = () => false;
    expect(beside(find('popup'), find('ground'))).toBe(true);
  });

  it('is not where the focus goes nowhere, nor without a popup', () => {
    for (const target of [null, document, window]) expect(beside(find('popup'), target)).toBe(false);
    for (const root of [null, undefined]) expect(beside(root, find('next'))).toBe(false);
  });
});

// What closes a popup with its toggle in one element: `SettingsSelect.test.ts`.
describe('closeOnOutside', () => {
  const close = vi.fn();
  let off: (() => void) | void;
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="popup"><button id="option"></button></div>
      <button id="toggle"><span id="label"></span></button><button id="next"></button>`;
    close.mockClear();
    off = closeOnOutside(close, () => find('toggle'))(find('popup'));
  });
  afterEach(() => off?.());

  it('takes a toggle elsewhere in the page as part of the popup', async () => {
    find('toggle').focus();
    await fireEvent.click(find('label'));
    await fireEvent.contextMenu(find('toggle'));
    expect(close).not.toHaveBeenCalled();
    find('next').focus();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes with a click beside both, which still arrives', async () => {
    const clicked = vi.fn();
    find('next').addEventListener('click', clicked);
    await fireEvent.mouseDown(find('next'));
    find('next').focus();
    expect(close).not.toHaveBeenCalled();
    await fireEvent.click(find('next'));
    expect(close).toHaveBeenCalledTimes(1);
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('listens no more once the popup is gone', async () => {
    off?.();
    find('next').focus();
    await fireEvent.click(find('next'));
    await fireEvent.contextMenu(find('next'));
    expect(close).not.toHaveBeenCalled();
  });
});
