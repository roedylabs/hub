/**
 * Home page against `GET apps` (docs/app-contract.md › Browser API): the
 * hub's entries Account and, for administrators, Admin as the first tiles,
 * whatever becomes of the request; then the signed-in user's apps in the
 * administrator's order – of an app with entries, one tile per entry in its
 * place – with the offline state of each (an offline app: all its entries),
 * or the empty state without any.
 *
 * Apps that wait for pairing are never among them, not even for
 * administrators; for them the page also loads `GET admin/apps` and points
 * to Administration › Apps while any app waits. That answer also tells "no
 * app is paired yet" from "no access to the apps there are", so without apps
 * of their own administrators see the empty state only after it. If that
 * request fails or takes too long, the hint and the distinction are left out
 * (beside new tiles also those of an earlier answer), the tiles stay.
 *
 * The list loads again when the tab becomes visible again (an app may have
 * come back online or access may have changed), quietly: a failure then
 * keeps the tiles and the hint. Only the latest request writes; nothing
 * after `dispose`. Without an answer at all (no connection) the page calls
 * `offline` – the page shows "No connection" over everything – instead of
 * the load card; "Try again" of the card keeps it and shows "Loading …" on
 * its button. What loaded is handed to the header's apps menu and the search
 * (`myApps`).
 */
import { api, loadFailText, Loading, NetworkError } from '@roedy/ui';
import { appName, shownEntries, type AdminApp, type HomeApp } from '#lib/apps.ts';
import { normalizeName } from '#lib/name.ts';
import { m } from '#lib/paraglide/messages.js';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';

/** Once the user's apps are there the page waits at most this long for `GET admin/apps`, then it goes without. */
export const REASON_WAIT_MS = 5_000;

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
  /** Administrators: number of paired apps (`admin/apps`); `null` for users or while unknown. */
  paired = $state<number | null>(null);

  #seq = 0;
  #disposed = false;
  #offline: () => void;

  /** `offline`: a request got no answer (no connection). */
  constructor(hooks: { offline?: () => void } = {}) {
    this.#offline = hooks.offline ?? (() => {});
  }

  /**
   * Loads the user's apps and, for administrators, what the administration knows of all of them; after the first
   * load a failure keeps the tiles.
   */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    const latest = () => seq === this.#seq && !this.#disposed;
    const admin = session.isAdmin ? this.#loadAdmin(latest) : null;
    try {
      const { apps, told } = await this.loading.run(this.#loadApps(admin));
      if (!latest()) return;
      this.apps = apps;
      this.status = 'ready';
      myApps.set(apps);
      // The tiles are new. Without an answer of the administration this time, what it said before may contradict
      // them (an app paired meanwhile): the page goes without it. Not awaited, the tiles are there.
      void told?.then((answered) => {
        if (answered || !latest()) return;
        this.pending = [];
        this.paired = null;
      });
    } catch (error) {
      if (!latest()) return;
      if (error instanceof NetworkError) {
        this.#offline();
        return;
      }
      if (this.status === 'ready') return;
      this.failure = loadFailText(error);
      this.status = 'failed';
    }
  }

  /**
   * The user's apps and, for administrators, whether the administration answers in time after them (`told`); without
   * any app only once that is known, as it tells why.
   */
  async #loadApps(admin: Promise<boolean> | null): Promise<{ apps: HomeApp[]; told: Promise<boolean> | null }> {
    const { apps } = await api<{ apps: HomeApp[] }>('GET', 'apps');
    const told = admin && inTime(admin);
    if (apps.length === 0) await told;
    return { apps, told };
  }

  /** What the administration knows of all apps; whether it answered. */
  async #loadAdmin(latest: () => boolean): Promise<boolean> {
    try {
      const { apps } = await api<{ apps: AdminApp[] }>('GET', 'admin/apps');
      if (latest()) {
        this.pending = apps.filter((a) => a.state === 'pending').map(appName);
        this.paired = apps.length - this.pending.length;
      }
      return true;
    } catch {
      // Without it the page shows the tiles only.
      return false;
    }
  }

  /** The tab became visible again: load quietly. */
  refresh(): void {
    if (this.#disposed || this.status === 'loading') return;
    void this.load();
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

/**
 * Whether the administration answers within `REASON_WAIT_MS` from now. Only the wait ends, not the request: a late
 * answer still counts, and a request that ran out of time would count as a lost connection, although the hub did
 * answer – "No connection" would stand over the administration next.
 */
async function inTime(answer: Promise<boolean>): Promise<boolean> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<boolean>((resolve) => {
    limit = setTimeout(() => resolve(false), REASON_WAIT_MS);
  });
  const answered = await Promise.race([answer, tooLate]);
  clearTimeout(limit);
  return answered;
}

/** Tile of one of the hub's entries, of an app, or of an entry of one. */
export interface Tile {
  /** Unique among the tiles (`ShownEntry.key`; the hub's entries: `hub:account`, `hub:admin`). */
  key: string;
  name: string;
  desc: string;
  url: string;
  /** The hub's own logo of its entry, or the icon the app brought. */
  icon: { app: 'account' | 'admin' } | { src: string };
  offline: boolean;
}

export interface HomeValues {
  /** "Hello, Alex". */
  greeting: string;
  lead: string;
  /** The hub's entries, then the apps. */
  tiles: Tile[];
  /** There are no apps for the user. */
  empty: boolean;
  emptyTitle: string;
  emptyText: string;
  /** Administrators: to Administration › Apps from the empty state. */
  emptyAction: { label: string; href: string; onClick: () => void } | null;
  /** Administrators while apps wait for pairing (with the tiles or the empty state). */
  pendingHint: { text: string; label: string; href: string; onClick: () => void } | null;
}

export interface HomeContext {
  /** Where the hub's entries open. */
  accountHref: string;
  adminHref: string;
  /** Administration › Apps: its address and the app's navigation to it. */
  appsHref: string;
  openApps: () => void;
}

export function homeValues(p: HomePage, ctx: HomeContext): HomeValues {
  const first = normalizeName(session.userName).split(' ')[0] ?? '';
  const admin = session.isAdmin;
  const empty = p.status === 'ready' && p.apps.length === 0;
  // Administrators: no app is paired, or none they have access to.
  const noApps = admin && p.paired === 0;
  const n = p.pending.length;
  const entry = (app: 'account' | 'admin', name: string, desc: string, url: string): Tile => ({
    key: `hub:${app}`,
    name,
    desc,
    url,
    icon: { app },
    offline: false,
  });
  return {
    greeting: first ? m.home_hello({ name: first }) : m.home_hello_anon(),
    lead: m.home_lead({ app: session.appName }),
    tiles: [
      entry('account', m.switcher_account(), m.search_account_desc(), ctx.accountHref),
      ...(admin ? [entry('admin', m.switcher_admin(), m.search_admin_desc(), ctx.adminHref)] : []),
      ...shownEntries(p.apps).map((e) => ({
        key: e.key,
        name: e.name,
        desc: e.description,
        url: e.url,
        icon: { src: e.icon },
        offline: e.status === 'offline',
      })),
    ],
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
