// Notifications as the hub sends them (`GET notifications`), for the tests of the page that lists them.
import { ALL } from '../../frame/notifications.ts';

const HOUR = 3_600_000;

/** A notification as `GET notifications` sends it. */
export interface Sent {
  id: string;
  app: { slug: string; name: string; icon: string | null } | null;
  topic: string;
  title: string;
  body: string | null;
  link: string | null;
  created_at: string;
  read: boolean;
}

/** `hours` before now; the tests run at noon, so that the last hours are today. */
export const sent = (id: string, hours: number, more: Partial<Sent> = {}): Sent => ({
  id,
  app: null,
  topic: 'security',
  title: `Title ${id}`,
  body: `Text ${id}`,
  link: '/hub/account/security',
  created_at: new Date(Date.now() - hours * HOUR).toISOString(),
  read: false,
  ...more,
});

/** The session the list comes from; what is read in it names it. */
export const INBOX_SESSION = 'S1';

export const inboxBody = (notifications: Sent[], unread = notifications.filter((n) => !n.read).length) => ({
  notifications,
  unread,
  more: false,
  session: INBOX_SESSION,
});

/** The request of the page: everything the hub keeps. */
export const INBOX = `GET notifications?limit=${ALL}`;

/**
 * One of each kind: today one of an app with its icon and one of the hub's own topics without a link, both unread;
 * earlier two that have been read, the older one without a text.
 */
export const mixed = (): Sent[] => [
  sent('N4', 1, {
    app: { slug: 'calendar', name: 'Calendar', icon: '/api/v1/apps/calendar/icon.svg?v=1' },
    topic: 'reminders',
    title: 'Team meeting at 14:00',
    body: 'Room 2',
    link: '/calendar/event/1',
  }),
  sent('N3', 3, { topic: 'users', title: 'Robin Example has joined', body: 'As a user', link: null }),
  sent('N2', 27, { title: 'New sign-in', body: 'Firefox on Linux', read: true }),
  sent('N1', 24 * 4, { topic: 'updates', title: 'Update available', body: null, read: true }),
];
