import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beside } from './beside.ts';

describe('beside', () => {
  const find = (id: string) => document.getElementById(id)!;
  beforeEach(() => {
    document.body.innerHTML = `
      <main id="page"><div id="popup"><button id="inside"></button></div><button id="next"></button></main>
      <div role="dialog" aria-modal="true" id="over"><button id="ok"></button></div>
      <div role="dialog" aria-modal="true" id="form">
        <div id="own"><button id="option"></button></div><button id="save"></button>
      </div>`;
  });
  afterEach(() => (document.body.innerHTML = ''));

  it('is everything on the page outside the popup', () => {
    for (const id of ['next', 'page']) expect(beside(find('popup'), find(id))).toBe(true);
    for (const id of ['popup', 'inside']) expect(beside(find('popup'), find(id))).toBe(false);
  });

  it('is nothing in a dialog laid over the popup, and the rest of the dialog the popup is in', () => {
    for (const id of ['over', 'ok', 'save']) expect(beside(find('popup'), find(id))).toBe(false);
    for (const id of ['form', 'save']) expect(beside(find('own'), find(id))).toBe(true);
    expect(beside(find('own'), find('option'))).toBe(false);
    expect(beside(find('own'), find('ok'))).toBe(false);
  });

  it('is not where the focus goes nowhere, nor without a popup', () => {
    for (const target of [null, document, window]) expect(beside(find('popup'), target)).toBe(false);
    for (const root of [null, undefined]) expect(beside(root, find('next'))).toBe(false);
  });
});
