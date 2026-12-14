// The closing of the bottom sheet around a component (`Sheet`): a × in its content lets it glide down first, as its
// backdrop and Escape do.
import { getContext, setContext } from 'svelte';

const KEY = Symbol('sheet-close');

/** For `Sheet` while it starts: how its content closes it. */
export function provideSheetClose(close: () => void): void {
  setContext(KEY, close);
}

/**
 * In a sheet's content: closes the sheet like its backdrop – gliding down first; outside a sheet `undefined`. Call it
 * while the component starts.
 */
export function sheetClose(): (() => void) | undefined {
  return getContext<(() => void) | undefined>(KEY);
}
