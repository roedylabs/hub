// For the tests of the attachments, which put them on elements without a component.
import { flushSync } from 'svelte';
import type { Attachment } from 'svelte/attachments';

/**
 * Puts `attachment` on `node` as `{@attach …}` does, in an effect: state that it reads there sets it up anew when it
 * changes. The returned function takes it off again.
 */
export function attach(node: HTMLElement, attachment: Attachment<HTMLElement>): () => void {
  const detach = $effect.root(() => {
    $effect(() => attachment(node));
  });
  flushSync();
  return detach;
}

/** An element that reads state when its `tabindex` changes, as a custom element made with Svelte may. */
export class Stateful extends HTMLElement {
  static readonly observedAttributes = ['tabindex'];
  #value = $state(0);

  attributeChangedCallback(): void {
    void this.#value;
  }

  /** The state changes: an effect that has read it runs again. */
  change(): void {
    this.#value += 1;
    flushSync();
  }
}
customElements.define('x-stateful', Stateful);
