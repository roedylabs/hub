// Administration › Updates: up to date, updates with failures and an app switched off, the check switched off.
export default ({ mock }) => {
  const at = '2026-11-28T08:00:00Z';
  const item = (slug, name, patch = {}) => ({
    kind: 'app',
    slug,
    name: { en: name, de: name },
    icon: null,
    enabled: true,
    version: '1.0.0',
    source: { github: `roedylabs/${slug}` },
    source_url: `https://github.com/roedylabs/${slug}/releases`,
    latest: '1.0.0',
    available: false,
    notes_url: null,
    checked_at: at,
    reason: null,
    ...patch,
  });
  const HUB = {
    ...item('hub', 'Roedy Hub', { latest: '0.1.0', version: '0.1.0' }),
    kind: 'hub',
    slug: null,
  };
  const view = (items, patch = {}) => ({
    enabled: true,
    interval_hours: 24,
    checked_at: at,
    next_at: '2099-01-01T08:00:00Z',
    available: items.filter((i) => i.available).length,
    items,
    ...patch,
  });
  const CURRENT = view([HUB, item('mail', 'Mail')]);
  const UPDATES = view([
    { ...HUB, latest: '0.2.0', available: true, notes_url: 'https://github.com/roedylabs/hub/releases/tag/v0.2.0' },
    item('mail', 'Mail', { latest: '1.1.0', available: true, reason: 'rate_limited' }),
    item('notes', 'Notes', { reason: 'not_found' }),
    item('plain', 'Plain', { source: null, source_url: null, latest: null, checked_at: null }),
    item('off', 'Archive', { enabled: false }),
  ]);
  const OFF = view([HUB, item('mail', 'Mail')], { enabled: false, next_at: null });
  const routes = (body) => mock({ signedIn: true, routes: { 'GET admin/updates': { body } } });
  const path = '/hub/admin/updates';
  const ready = (page) => page.getByRole('heading', { level: 2, name: 'Versions' }).waitFor();
  return [
    { id: 'updates current', path, opts: routes(CURRENT), prepare: ready },
    { id: 'updates available', path, opts: routes(UPDATES), prepare: ready },
    { id: 'updates off', path, opts: routes(OFF), prepare: ready },
  ];
};
