/**
 * The notice bars on this page (`<roedy-notice-bar>` of the frame, docs/app-contract.md › Notice bar) fetch the
 * notices again: after Administration › Maintenance or Banner saved a change, so that the bar shows it at once
 * instead of with its next fetch. Other tabs and the apps follow within their own interval.
 */
export function refreshNotices(doc: Pick<Document, 'querySelectorAll'> | undefined = globalThis.document): void {
  for (const bar of doc?.querySelectorAll('roedy-notice-bar') ?? []) {
    if ('refresh' in bar && typeof bar.refresh === 'function') void bar.refresh();
  }
}
