import { ICONS } from '../apps-data.mjs';

// Settings › Notifications: every state of the artboard "Notifications" – loaded (administrator, two apps, quiet
// hours, unread notices), paused, the bell off, only security left, the daily digest with quiet weekends, the pause's
// choices open, the test email sent, no system mail (also with the bell off), no notices at the bell, and loading failed.
export default ({ mock, button, NO_MAIL }) => {
  const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const icon = (slug) => `/api/v1/apps/${slug}/icon.svg?v=0123456789abcdef`;
  const topic = (id, name, description, channels, defaults = channels, locked = []) => ({
    id,
    name,
    description,
    channels,
    defaults,
    locked,
  });
  const SOURCES = [
    {
      app: null,
      topics: [
        topic(
          'security',
          'Security',
          'Sign-ins, password, second factor and email address',
          ['app', 'email'],
          ['app', 'email'],
          ['app', 'email'],
        ),
        topic('apps', 'Apps', 'When an app isn’t responding or is waiting for pairing', ['app', 'email']),
        topic('updates', 'Updates', 'When a new version of Roedy Hub is ready', ['app']),
        topic('users', 'Users', 'When someone accepts an invitation, or an invitation expires', ['app']),
      ],
    },
    {
      app: { slug: 'mail', name: 'Mail', icon: icon('mail') },
      topics: [topic('new', 'New email', 'In your inbox, not in other folders', ['app', 'push'])],
    },
    {
      app: { slug: 'calendar', name: 'Calendar', icon: icon('calendar') },
      topics: [
        topic('invitations', 'Invitations', 'New invitations and changes to events you’re invited to', [
          'app',
          'email',
          'push',
        ]),
        topic('reminders', 'Reminders', 'Before an event starts, as set on the event', ['app', 'push']),
      ],
    },
  ];
  const OFF = SOURCES.map((s) => ({
    ...s,
    topics: s.topics.map((t) => (t.locked.length ? t : { ...t, channels: [] })),
  }));
  const NOTICES = {
    notifications: [
      {
        id: 'n1',
        app: { slug: 'mail', name: 'Mail', icon: icon('mail') },
        topic: 'new',
        title: 'New email from Sam Example',
        body: 'Quarterly figures',
        link: '/mail/',
        created_at: at(0.2),
        read: false,
      },
      {
        id: 'n2',
        app: { slug: 'calendar', name: 'Calendar', icon: icon('calendar') },
        topic: 'invitations',
        title: 'Invitation: Design review',
        body: 'Tomorrow, 10:00–11:00',
        link: '/calendar/',
        created_at: at(1),
        read: false,
      },
      {
        id: 'n3',
        app: null,
        topic: 'security',
        title: 'New sign-in to your account',
        body: 'Chrome on Android',
        link: '/hub/account/security',
        created_at: at(26),
        read: true,
      },
    ],
    unread: 2,
    more: false,
  };
  const settings = (extra = {}) => ({
    body: {
      version: 1,
      settings: {
        lang: 'en',
        mode: null,
        time_zone: 'Europe/Berlin',
        quiet_hours: true,
        quiet_from: '22:00',
        quiet_to: '07:00',
        ...extra,
      },
    },
  });
  const api = (routes = {}, sources = SOURCES, extra = {}) =>
    mock({
      signedIn: true,
      routes: {
        'GET settings': settings(extra),
        'GET notifications/settings': { body: { sources } },
        'GET notifications': { body: NOTICES },
        'PUT settings': { body: { version: 2, settings: {} } },
        ...ICONS,
        ...routes,
      },
    });
  const loaded = (page) => page.getByText('Do not disturb').first().waitFor();
  const path = '/hub/account/notifications';
  return [
    { id: 'notifications', path, opts: api(), prepare: loaded },
    {
      id: 'notifications paused',
      path,
      opts: api({}, SOURCES, { pause_until: new Date(Date.now() + 3 * 3_600_000).toISOString() }),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('Paused until', { exact: false }).first().waitFor();
      },
    },
    {
      id: 'notifications bell off',
      path,
      opts: api({}, SOURCES, { bell: false }),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('The bell is off').first().waitFor();
      },
    },
    {
      id: 'notifications only security',
      path,
      opts: api({}, OFF, { quiet_hours: false }),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('Only security notices').first().waitFor();
      },
    },
    {
      id: 'notifications daily digest',
      path,
      opts: api({}, SOURCES, { email_digest: 'daily', quiet_weekend: 'day' }),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('Quiet all day on weekends').first().waitFor();
      },
    },
    {
      id: 'notifications pause choices',
      path,
      opts: api(),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Pause');
        await page.getByText('For how long?').first().waitFor();
      },
    },
    {
      id: 'notifications test email',
      path,
      opts: api({ 'POST notifications/test-email': { body: { sent: true } } }),
      prepare: async (page) => {
        await loaded(page);
        await button(page, 'Send test email');
        await page.getByText('Sent just now.', { exact: false }).first().waitFor();
      },
    },
    {
      id: 'notifications without a system mail',
      path,
      opts: api(NO_MAIL),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('System email isn’t set up:').first().waitFor();
      },
    },
    {
      id: 'notifications bell off without a system mail',
      path,
      // No device with push either: nothing arrives.
      opts: api({ ...NO_MAIL, 'GET push/subscriptions': { body: { subscriptions: [] } } }, SOURCES, { bell: false }),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('so no notices reach you right now', { exact: false }).first().waitFor();
      },
    },
    {
      id: 'notifications no notices',
      path,
      opts: api({ 'GET notifications': { body: { notifications: [], unread: 0, more: false } } }),
      prepare: async (page) => {
        await loaded(page);
        await page.getByText('No notices').first().waitFor();
      },
    },
    {
      id: 'notifications load failed',
      path,
      opts: api({ 'GET notifications/settings': { status: 500, body: { error: 'internal' } } }),
      prepare: (page) => page.getByText('Couldn’t load the notification settings').first().waitFor(),
    },
  ];
};
