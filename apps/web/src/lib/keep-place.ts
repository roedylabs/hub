/**
 * A list that changes while someone reads it, as the page Notifications: rows that come or go further up leave what is
 * on screen where it is (not every browser anchors the scroll position by itself; the list turns that off, it would
 * count twice), and the focus does not get lost with a row or a button that goes.
 *
 * A row carries its ID in `data-row`, its first link or button is the one that takes the focus; what stands in for an
 * empty list is marked `data-empty` and can take it (`tabindex="-1"`).
 */

export interface PlaceOptions {
  /** A head that stays at the top while the rows scroll under it: what it covers is not on screen. */
  head?: HTMLElement | null | undefined;
  /** The change comes from outside: hold the first row on screen in its place. Otherwise only the focus is kept. */
  hold: boolean;
}

const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('[data-row]')];

/**
 * Notes, before the rows in `list` change, where they are and which one has the focus; returns what puts both back once
 * they have. At the very top nothing is held: what is new shows there.
 */
export function keepPlace(list: HTMLElement, { head, hold }: PlaceOptions): () => void {
  const scroller = list.closest<HTMLElement>('main');
  const before = rowsOf(list);
  const ids = before.map((row) => row.dataset.row);

  const places: { id: string | undefined; top: number }[] = [];
  if (hold && scroller && scroller.scrollTop > 0) {
    const edge = Math.max(scroller.getBoundingClientRect().top, head?.getBoundingClientRect().bottom ?? -Infinity);
    for (const row of before) {
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom > edge) places.push({ id: row.dataset.row, top });
    }
  }

  const active = document.activeElement;
  const focused = active instanceof HTMLElement && list.contains(active) ? active : null;
  const at = focused ? before.findIndex((row) => row.contains(focused)) : -1;

  return () => {
    const after = new Map(rowsOf(list).map((row) => [row.dataset.row, row]));

    // The first row that was on screen and is still there goes back to where it was.
    const place = places.find(({ id }) => after.has(id));
    const row = place && after.get(place.id);
    if (scroller && place && row) scroller.scrollTop += row.getBoundingClientRect().top - place.top;

    if (!focused || focused.isConnected) return;
    // The same row if it only moved, else the next one, else the one before, else the first or what stands for none.
    const near = at < 0 ? [] : [...ids.slice(at), ...ids.slice(0, at).reverse()];
    const next = near.map((id) => after.get(id)).find((one) => one) ?? after.values().next().value;
    const target = next
      ? next.querySelector<HTMLElement>('a, button')
      : list.querySelector<HTMLElement>('[data-empty]');
    target?.focus({ preventScroll: hold });
  };
}
