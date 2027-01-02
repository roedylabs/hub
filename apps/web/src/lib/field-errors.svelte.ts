/**
 * The errors of a form, by field. What says each one is kept rather than its text: the language may change while it
 * shows (another tab, the account's settings), and the text goes along, like that of a failed load (`Failure` in
 * `#lib/load.svelte.ts`).
 */

/** What says a message: one of `m` as it is, or a function around one that takes values. */
export type Say = () => string;

/** By field, what says its error. */
export type Says<F extends string> = { [K in F]?: Say };

export class FieldErrors<F extends string> {
  #says = $state.raw<Says<F>>({});
  /** The texts, in the language of the moment. */
  readonly texts = $derived(
    Object.fromEntries(Object.entries(this.#says).map(([field, say]) => [field, (say as Say)()])) as {
      readonly [K in F]?: string;
    },
  );

  /** These show from now on, no others. */
  show(says: Says<F>): void {
    this.#says = says;
  }

  /** The field changes: its error goes. */
  clear(field: F): void {
    if (!this.#says[field]) return;
    const rest = { ...this.#says };
    delete rest[field];
    this.#says = rest;
  }
}
