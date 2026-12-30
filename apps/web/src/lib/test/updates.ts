/** Responses of `admin/updates` and a list of licenses, for the tests of the page and its flow. */
import type { UpdateItem, UpdatesView } from '#lib/admin-updates.svelte.ts';

export const HUB: UpdateItem = {
  kind: 'hub',
  slug: null,
  name: { en: 'Roedy Hub', de: 'Roedy Hub' },
  icon: null,
  enabled: true,
  version: '0.1.0',
  source: { github: 'roedylabs/hub' },
  source_url: 'https://github.com/roedylabs/hub/releases',
  latest: '0.1.0',
  available: false,
  notes_url: 'https://github.com/roedylabs/hub/releases/tag/v0.1.0',
  checked_at: '2026-11-28T08:00:00Z',
  reason: null,
};

/** The hub at 0.1.0 with 0.2.0 out. */
export const HUB_BEHIND: UpdateItem = {
  ...HUB,
  latest: '0.2.0',
  available: true,
  notes_url: 'https://github.com/roedylabs/hub/releases/tag/v0.2.0',
};

export function app(slug: string, patch: Partial<UpdateItem> = {}): UpdateItem {
  return {
    kind: 'app',
    slug,
    name: { en: slug === 'mail' ? 'Mail' : 'Notes', de: slug === 'mail' ? 'Mail' : 'Notizen' },
    icon: null,
    enabled: true,
    version: '1.0.0',
    source: { github: `roedylabs/${slug}` },
    source_url: `https://github.com/roedylabs/${slug}/releases`,
    latest: '1.0.0',
    available: false,
    notes_url: null,
    checked_at: '2026-11-28T08:00:00Z',
    reason: null,
    ...patch,
  };
}

export function updatesView(patch: Partial<UpdatesView> = {}): UpdatesView {
  const items = patch.items ?? [HUB, app('mail')];
  return {
    enabled: true,
    interval_hours: 24,
    checked_at: '2026-11-28T08:00:00Z',
    next_at: '2026-11-29T08:00:00Z',
    ...patch,
    items,
    available: patch.available ?? items.filter((i) => i.available).length,
  };
}

/** Mail at 1.0.0 with 1.1.0 out. */
export const MAIL_BEHIND = app('mail', {
  latest: '1.1.0',
  available: true,
  notes_url: 'https://github.com/roedylabs/mail/releases/tag/v1.1.0',
});

/** `licenses.json` as the build writes it, with one package of the web app and one of the server. */
export const LICENSES = {
  version: 1,
  packages: [
    { name: 'little-helper', version: '0.4.2', license: 'MIT', origin: 'web', texts: [0] },
    { name: 'net-core', version: '3.0.1', license: 'Apache-2.0', origin: 'server', texts: [1] },
  ],
  texts: ['MIT License …', 'Apache License 2.0 …'],
};
