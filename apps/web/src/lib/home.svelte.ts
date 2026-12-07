/**
 * Home page against `GET apps` (docs/app-contract.md › Browser API): the
 * signed-in user's apps as tiles in the administrator's order – of an app
 * with entries, one tile per entry in its place – with the offline state of
 * each (an offline app: all its entries), and the empty state without any.
 *
 * Apps that wait for pairing are never among them, not even for
 * administrators; for them the page also loads `GET admin/apps` and points
 * to Administration › Apps while any app waits (and tells "no apps yet" from
 * "no access to the apps there are"). If that request fails, the hint and
 * the distinction are left out, the tiles stay.
 *
 * The list loads again when the tab becomes visible again (an app may have
 * come back online or access may have changed), quietly: a failure then
 * keeps the tiles. Only the latest request writes; nothing after `dispose`.
 * Without an answer at all (no connection) the page calls `offline` – the
 * page shows "No connection" over everything – instead of the load card;
 * "Try again" of the card keeps it and shows "Loading …" on its button.
 * What loaded is handed to the header's apps menu and the search (`myApps`).
 *
 * Design: canvas "Startseite".
 */
import { api, loadFailText, Loading, NetworkError } from '@roedy/ui';
import { appName, shownEntries, type AdminApp, type HomeApp } from '#lib/apps.ts';
import { normalizeName } from '#lib/name.ts';
import { m } from '#lib/paraglide/messages.js';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';

export type HomeStatus = 'loading' | 'ready' | 'failed';

export class HomePage {
  apps = $state<HomeApp[]>([]);
  status = $state<HomeStatus>('loading');
  /** Reason the first load failed (text of the card). */
  failure = $state('');
  /** "Try again" of the card is running. */
  retrying = $state(false);
  readonly loading = new Loading();
  /** Administrators: names of the apps waiting for pairing (`admin/apps`); otherwise empty. */
  pending = $state<string[]>([]);
  /** Administrators: number of all apps (`admin/apps`); `null` for users or while unknown. */
  total = $state<number | null>(null);

  #seq = 0;
  #adminSeq = 0;
  #disposed = false;
  #offline: () => void;

  /** `offline`: a request got no answer (no connection). */
  constructor(hooks: { offline?: () => void } = {}) {
    this.#offline = hooks.offline ?? (() => {});
  }

  /** First load: the tiles and, for administrators, the apps of the administration. */
  start(): void {
    void this.load();
    if (session.isAdmin) void this.#loadAdmin();
  }

  /** Loads the tiles; after the first load a failure keeps them. */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      const { apps } = await this.loading.run(api<{ apps: HomeApp[] }>('GET', 'apps'));
      if (seq !== this.#seq || this.#disposed) return;
      this.apps = apps;
      this.status = 'ready';
      myApps.set(apps);
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      if (error instanceof NetworkError) {
        this.#offline();
        return;
      }
      if (this.status === 'ready') return;
      this.failure = loadFailText(error);
      this.status = 'failed';
    }
  }

  async #loadAdmin(): Promise<void> {
    const seq = ++this.#adminSeq;
    try {
      const { apps } = await api<{ apps: AdminApp[] }>('GET', 'admin/apps');
      if (seq !== this.#adminSeq || this.#disposed) return;
      this.pending = apps.filter((a) => a.state === 'pending').map(appName);
      this.total = apps.length;
    } catch {
      // Without it the page shows the tiles only.
    }
  }

  /** The tab became visible again: load quietly. */
  refresh(): void {
    if (this.#disposed || this.status === 'loading') return;
    void this.load();
    if (session.isAdmin) void this.#loadAdmin();
  }

  /** "Try again" of the card: the card stays until the answer. */
  async retry(): Promise<void> {
    if (this.retrying) return;
    this.retrying = true;
    try {
      await this.load();
    } finally {
      this.retrying = false;
    }
  }

  dispose(): void {
    this.#disposed = true;
  }
}

/** Tile of an app, or of an entry of one. */
export interface Tile {
  /** Unique among the tiles (`ShownEntry.key`). */
  key: string;
  slug: string;
  name: string;
  desc: string;
  url: string;
  icon: string;
  offline: boolean;
}

export interface HomeValues {
  /** "Hello, Alex". */
  greeting: string;
  lead: string;
  tiles: Tile[];
  empty: boolean;
  emptyTitle: string;
  emptyText: string;
  /** Administrators: to Administration › Apps from the empty state. */
  emptyAction: { label: string; href: string; onClick: () => void } | null;
  /** Administrators while apps wait for pairing (with the tiles or the empty state). */
  pendingHint: { text: string; label: string; href: string; onClick: () => void } | null;
}

export interface HomeContext {
  /** Administration › Apps: its address and the app's navigation to it. */
  appsHref: string;
  openApps: () => void;
}

export function homeValues(p: HomePage, ctx: HomeContext): HomeValues {
  const first = normalizeName(session.userName).split(' ')[0] ?? '';
  const admin = session.isAdmin;
  const empty = p.status === 'ready' && p.apps.length === 0;
  // Administrators: no app at all, or none they have access to.
  const noApps = admin && p.total === 0;
  const n = p.pending.length;
  return {
    greeting: first ? m.home_hello({ name: first }) : m.home_hello_anon(),
    lead: m.home_lead({ org: session.appName }),
    tiles: shownEntries(p.apps).map((e) => ({
      key: e.key,
      slug: e.slug,
      name: e.name,
      desc: e.description,
      url: e.url,
      icon: e.icon,
      offline: e.status === 'offline',
    })),
    empty,
    emptyTitle: noApps ? m.home_empty_admin_title() : m.home_empty_title(),
    emptyText: !admin ? m.home_empty_text() : noApps ? m.home_empty_admin_text() : m.home_empty_access_text(),
    emptyAction: admin && empty ? { label: m.home_open_apps(), href: ctx.appsHref, onClick: ctx.openApps } : null,
    pendingHint:
      admin && n > 0 && p.status === 'ready'
        ? {
            text: n === 1 ? m.home_pending_one({ name: p.pending[0] ?? '' }) : m.home_pending_many({ n }),
            label: m.home_pending_go(),
            href: ctx.appsHref,
            onClick: ctx.openApps,
          }
        : null,
  };
}
