// Test data of Settings › Notifications (`GET notifications/settings`).
import type { NotificationSource } from '#lib/notification-settings.svelte.ts';

/** The hub's topic for everyone and the app `calendar` with two topics, the first one's bell on or off. */
export function sourcesOf(bell = true): NotificationSource[] {
  return [
    {
      app: null,
      topics: [
        {
          id: 'security',
          name: 'Security',
          description: 'Sign-ins, password, second factor and email address. Always on in the app and by email.',
          channels: ['app', 'email'],
          defaults: ['app', 'email'],
          locked: ['app', 'email'],
        },
      ],
    },
    {
      app: { slug: 'calendar', name: 'Calendar', icon: '/api/v1/apps/calendar/icon.svg?v=1' },
      topics: [
        {
          id: 'invitations',
          name: 'Invitations',
          description: null,
          channels: bell ? ['app'] : [],
          defaults: ['app'],
          locked: [],
        },
        {
          id: 'reminders',
          name: 'Reminders',
          description: 'Before an event starts.',
          channels: ['app', 'email'],
          defaults: ['app', 'email'],
          locked: [],
        },
      ],
    },
  ];
}
