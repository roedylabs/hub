/**
 * The signed-in user's notifications for the hub's own pages, as Svelte state: the list and the number of unread ones
 * that the bell in the header shows as well – one of each per document (`frame/notifications.ts`), so that the bell,
 * the page Notifications, the sidebar and the phone's tab always agree. Who shows them connects.
 *
 * The bell is part of the frame, which the apps get as well, and fetches the list without `network`: that the hub has
 * answered, `network` hears from here, whoever shows the list.
 */
import { network } from '@roedy/ui';
import {
  notifications,
  type LoadFailure,
  type NotificationsNeed,
  type NotificationsView,
} from '../../frame/notifications.ts';

/** What the page Notifications shows of the list. */
export type InboxFilter = 'all' | 'unread';

export class Inbox {
  /** The list, or why there is none (yet). The rows are copies: the shared ones turn read where they are. */
  view = $state.raw<NotificationsView>({ kind: 'loading' });
  /** How many are unread. */
  unread = $state(0);
  /** Why the latest fetch failed, also while the list before it stays. */
  failure = $state.raw<LoadFailure | null>(null);
  /** The page's filter: kept for the way back from what a notification opened. */
  filter = $state<InboxFilter>('all');

  constructor() {
    this.#follow();
    notifications.listen((change) => {
      const { view, failure } = this;
      this.#follow();
      const refused = this.failure !== failure && !!this.failure?.status;
      // Every answer brings its own; what goes back here after a change was refused shows the one there is.
      const signedOut = this.view !== view && this.view.kind === 'signed-out';
      if (change.fresh || refused || signedOut) network.record(location.origin, true);
    });
  }

  #follow(): void {
    const { view, unread, failure } = notifications;
    this.view = view.kind === 'ready' ? { ...view, items: view.items.map((item) => ({ ...item })) } : view;
    this.unread = unread;
    this.failure = failure;
  }

  /** Keeps the notifications up to date for one who shows them; returns how to leave. */
  connect(need: NotificationsNeed): () => void {
    return notifications.connect(need);
  }

  /** Fetches the list again. */
  refresh(): Promise<void> {
    return notifications.refresh();
  }

  /** After an outage that was noticed at `since`: fetches the list again, unless that has happened by itself. */
  recover(since: number): Promise<void> {
    return notifications.recover(since);
  }

  markRead(id: string): void {
    notifications.markRead(id);
  }

  markAll(): Promise<void> {
    return notifications.markAll();
  }

  remove(id: string): Promise<void> {
    return notifications.remove(id);
  }

  /** Signed out or another account: nothing of the previous one stays. */
  reset(): void {
    this.filter = 'all';
    notifications.reset();
  }
}

export const inbox = new Inbox();
