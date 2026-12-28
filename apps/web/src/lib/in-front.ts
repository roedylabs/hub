/**
 * The focus a page moves by itself, once nothing lies in front of it: a dialog, a sheet or "No connection"
 * (`aria-modal`) keeps the focus until it closes, and gives it back itself where it can.
 */
import { untrack } from 'svelte';

/** Between two looks whether something is still in front, in ms. */
const LOOK_MS = 40;

/** Runs `act` as soon as nothing is in front – at once, if nothing is – and returns how to call that off. */
export function whenInFront(act: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    if (document.querySelector('[aria-modal="true"]')) timer = setTimeout(look, LOOK_MS);
    else act();
  };
  // For an effect: it does not follow what `act` reads.
  untrack(look);
  return () => clearTimeout(timer);
}
