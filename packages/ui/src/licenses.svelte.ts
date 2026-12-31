/**
 * All licenses: the third-party packages an app ships, with their license
 * texts, from the list its build writes (docs/app-contract.md § 7.3, the hub's
 * by its plugin `apps/web/vite/licenses.ts`), opened from a row (the hub's on
 * the page of an app, and its own, in Administration › Apps).
 *
 * `LicenseStore` loads the list on the first open and keeps it; only after an
 * error does the next open or "Try again" reload it. `LicenseDialogState`
 * holds search, section and expanded row of the open dialog,
 * `licenseValues()` builds the values `lic` for the dialog from them.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/licenses.svelte.ts`) with its
 * own texts; the list's address and `fetch` are parameters of `LicenseStore`
 * (Mail used `/licenses.json` and its `appFetch`), there is no module-wide
 * store, and Mail's `linkHref` (`links.ts`) is inlined.
 */
import { texts } from './i18n.ts';
import type { IconName } from './icons.ts';
import { network } from './state/network.svelte.ts';

const t = texts({
  en: {
    all: 'All',
    empty_text: 'Check the spelling or try a different search term.',
    empty_title: 'No packages found',
    expr: 'License:',
    fail_act: 'That didn’t work. Please try again.',
    fail_app: 'The app isn’t answering. Please try again.',
    fail_offline: 'No connection. Please try again.',
    fail_title: 'Couldn’t load the license list',
    loading: 'Loading licenses …',
    no_server_text: 'This build was created without it. The published image includes it.',
    no_server_title: 'The list of server packages is missing',
    no_text: 'This package has no license text of its own.',
    search: 'Search packages or licenses',
    server: 'Server',
    site: 'Project page',
    sub: ({ count, app }: { count: number; app: string }) => `${count} packages that ${app} ships`,
    sub_one: ({ app }: { app: string }) => `1 package that ${app} ships`,
    text_label: ({ name }: { name: string }) => `License text of ${name}`,
    text_label_of: ({ name, i, n }: { name: string; i: number; n: number }) => `License text of ${name} (${i} of ${n})`,
    title: 'All licenses',
    web: 'Web app',
  },
  de: {
    all: 'Alle',
    empty_text: 'Prüfen Sie die Schreibweise oder versuchen Sie einen anderen Suchbegriff.',
    empty_title: 'Keine Pakete gefunden',
    expr: 'Lizenz:',
    fail_act: 'Das hat nicht geklappt. Bitte versuchen Sie es erneut.',
    fail_app: 'Die App antwortet nicht. Bitte versuchen Sie es erneut.',
    fail_offline: 'Keine Verbindung. Bitte versuchen Sie es erneut.',
    fail_title: 'Die Lizenzliste konnte nicht geladen werden',
    loading: 'Lizenzen werden geladen …',
    no_server_text: 'Dieser Build wurde ohne sie erstellt. Im veröffentlichten Image ist sie enthalten.',
    no_server_title: 'Die Liste der Server-Pakete fehlt',
    no_text: 'Das Paket enthält keinen eigenen Lizenztext.',
    search: 'Paket oder Lizenz suchen',
    server: 'Server',
    site: 'Projektseite',
    sub: ({ count, app }) => `${count} Pakete, die ${app} mitliefert`,
    sub_one: ({ app }) => `1 Paket, das ${app} mitliefert`,
    text_label: ({ name }) => `Lizenztext von ${name}`,
    text_label_of: ({ name, i, n }) => `Lizenztext von ${name} (${i} von ${n})`,
    title: 'Alle Lizenzen',
    web: 'Web-App',
  },
});

export type LicenseOrigin = 'web' | 'server';

/** Section of the dialog: the packages of both origins or of one. */
export type LicenseSection = 'all' | LicenseOrigin;

/** Package as in `licenses.json` (`LicensePackage` in `vite/licenses.ts`). */
export interface LicensePackage {
  name: string;
  version: string;
  /** SPDX expression as given in the package. */
  license: string;
  url?: string;
  origin: LicenseOrigin;
  /** Indices into `LicenseList.texts`; equal texts appear only once in the file. */
  texts: number[];
}

export interface LicenseList {
  packages: LicensePackage[];
  texts: string[];
  /** Built without the packages of the server, which the dialog then says. */
  incomplete: boolean;
}

/**
 * Loading: never, running, loaded, failed (response without a list), the hub had no answer from the app
 * (`app_unavailable`) or without a connection.
 */
export type LicenseStatus = 'idle' | 'busy' | 'ok' | 'fail' | 'unavailable' | 'offline';

/**
 * Address of a link, but only `http(s)` (without a scheme `https://` is assumed); otherwise `null`. The checked,
 * complete address is returned – `https:example.com`, for example, would otherwise mean a path in the app in `href`.
 */
function linkHref(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  const href = /^[a-z]+:/i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Checks the file (`version` 1); `null` if it does not fit. Packages with
 * wrong fields are dropped, as are references to missing texts; a package
 * that already occurs with origin, name and version counts only once (the
 * rows are keyed by it).
 */
export function parseLicenseList(data: unknown): LicenseList | null {
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.packages) || !Array.isArray(data.texts)) return null;
  const texts = data.texts.map((t) => (typeof t === 'string' ? t : ''));
  const packages: LicensePackage[] = [];
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- only during the check, no state
  const seen = new Set<string>();
  for (const p of data.packages) {
    if (!isRecord(p)) continue;
    const { name, version, license, url, origin } = p;
    if (typeof name !== 'string' || typeof version !== 'string' || typeof license !== 'string') continue;
    if (origin !== 'web' && origin !== 'server') continue;
    const key = rowKey({ origin, name, version });
    if (seen.has(key)) continue;
    seen.add(key);
    const refs: unknown[] = Array.isArray(p.texts) ? p.texts : [];
    packages.push({
      name,
      version,
      license,
      ...(typeof url === 'string' && url ? { url } : {}),
      origin,
      texts: refs.filter(
        (i): i is number =>
          typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < texts.length && texts[i] !== '',
      ),
    });
  }
  return { packages, texts, incomplete: data.incomplete === true };
}

/** Key of a row, unique per list (`parseLicenseList`) whatever characters an app's names and versions have. */
function rowKey(p: Pick<LicensePackage, 'origin' | 'name' | 'version'>): string {
  return JSON.stringify([p.origin, p.name, p.version]);
}

/** Loading including the body waits at most this long, then it counts as without a response. */
export const LICENSES_TIMEOUT_MS = 30_000;

export interface LicenseStoreOptions {
  /** Address of the list. */
  url: string;
  /** The app's `fetch` (e.g. one that reports the connection state); without it the browser's. */
  fetch?: typeof fetch;
}

/** The list of an app, loaded once. */
export class LicenseStore {
  status = $state<LicenseStatus>('idle');
  list = $state.raw<LicenseList | null>(null);

  private readonly fetcher: typeof fetch;
  private readonly url: string;
  /** Counts `reset()`; a load from before writes nothing any more. */
  private generation = 0;

  constructor(options: LicenseStoreOptions) {
    // The browser's `fetch` only when loading, so that a replaced `globalThis.fetch` applies.
    this.fetcher = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.url = options.url;
  }

  /**
   * Loads while there is no list and no load is running. Without a response –
   * also if the body aborts or the timeout hits – "offline", a
   * response without a valid list "fail", or "unavailable" if the hub names
   * the app as the reason. If the connection came back meanwhile, it loads
   * once more instead: nobody will say so again.
   */
  async load(): Promise<void> {
    if (this.status === 'ok' || this.status === 'busy') return;
    this.status = 'busy';
    const generation = this.generation;
    const { returns } = network;
    // As a function, not as a method: the native `fetch` requires `this` = window.
    const run = this.fetcher;
    let res: Response;
    let body: string;
    try {
      res = await run(this.url, {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        signal: AbortSignal.timeout(LICENSES_TIMEOUT_MS),
      });
      body = await res.text();
    } catch {
      if (generation !== this.generation) return;
      this.status = 'offline';
      if (network.returns !== returns && !network.offline) await this.load();
      return;
    }
    if (generation !== this.generation) return;
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      // No list and no reason either, such as the page of a proxy.
    }
    const silent = isRecord(data) && data.error === 'app_unavailable';
    this.list = res.ok ? parseLicenseList(data) : null;
    this.status = this.list ? 'ok' : silent ? 'unavailable' : 'fail';
  }

  /** Forgets the list. */
  reset(): void {
    this.generation++;
    this.status = 'idle';
    this.list = null;
  }
}

/** Row of the list (`lic.rows[]`); `on` draws it expanded (surface, rotated chevron). */
export interface LicenseRow {
  key: string;
  name: string;
  version: string;
  /** SPDX expression; the tag shortens it with an ellipsis, the expanded row shows it in full. */
  lic: string;
  /** Project page, only `http(s)`; otherwise empty and `hasUrl` false. */
  url: string;
  hasUrl: boolean;
  site: string;
  /** "License:" before the full SPDX expression in the expanded row. */
  exprLabel: string;
  on: boolean;
  exp: 'true' | 'false';
  toggle: () => void;
  /** One scrollable, focusable field per license text (`label` as name); only for the expanded row. */
  texts: { t: string; label: string }[];
  noText: boolean;
  noTextLabel: string;
}

/** Option of the segment "Origin" (`lic.segs[]`, radio group). */
export interface LicenseSeg {
  id: LicenseSection;
  label: string;
  /** Packages in this section that match the search. */
  n: string;
  on: 'true' | 'false';
  onClick: () => void;
}

/** Values `lic` of the licenses dialog; the component sets style values from `on`. */
export interface LicenseValues {
  title: string;
  /** Count and app name, while loading "Loading licenses …", otherwise empty. */
  sub: string;
  close: () => void;
  /** List loaded: search field and segment visible. */
  ready: boolean;
  busy: boolean;
  loading: string;
  skel: { w: string }[];
  fail: boolean;
  /** Failed without a connection: it loads again once that is back. */
  offline: boolean;
  failTitle: string;
  failText: string;
  retry: () => void;
  /** Card: no matches, or the server list is missing (above the web app's packages under "All"). */
  note: boolean;
  noteIcon: IconName;
  noteTitle: string;
  /** Empty where the title says it all. */
  noteText: string;
  q: string;
  onQ: (q: string) => void;
  ph: string;
  segs: LicenseSeg[];
  rows: LicenseRow[];
}

export interface LicenseInput {
  status: LicenseStatus;
  list: LicenseList | null;
  appName: string;
  q: string;
  seg: LicenseSection;
  /** Key of the expanded row. */
  exp: string | null;
}

export interface LicenseContext {
  close: () => void;
  retry: () => void;
  setQ: (q: string) => void;
  setSeg: (seg: LicenseSection) => void;
  setExp: (key: string | null) => void;
}

/** Widths of the placeholder rows while loading. */
const SKEL = ['46%', '34%', '52%', '28%', '40%', '36%'];

export function licenseValues(input: LicenseInput, ctx: LicenseContext): LicenseValues {
  const { status, list, seg } = input;
  const ready = status === 'ok' && list !== null;
  const busy = status === 'busy' || status === 'idle';
  const all = ready ? list.packages : [];
  // The list says so itself: a server may well have nothing by others, or an app no server of its own.
  const noSrv = ready && list.incomplete;
  const q = input.q.trim().toLowerCase();
  // Search once per computation; rows and the sections' counters take the matches.
  const hits = q ? all.filter((p) => `${p.name} ${p.version} ${p.license}`.toLowerCase().includes(q)) : all;
  const inSection = (id: LicenseSection) => (id === 'all' ? hits : hits.filter((p) => p.origin === id));
  const rows = inSection(seg).map((p): LicenseRow => {
    const key = rowKey(p);
    const on = input.exp === key;
    const href = p.url ? linkHref(p.url) : null;
    return {
      key,
      name: p.name,
      version: p.version,
      lic: p.license,
      url: href ?? '',
      hasUrl: href !== null,
      site: t.site(),
      exprLabel: t.expr(),
      on,
      exp: on ? 'true' : 'false',
      toggle: () => ctx.setExp(on ? null : key),
      // Only the expanded row needs license texts.
      texts: (on ? p.texts : []).map((i, j) => ({
        t: list!.texts[i]!,
        label:
          p.texts.length > 1
            ? t.text_label_of({ name: p.name, i: j + 1, n: p.texts.length })
            : t.text_label({ name: p.name }),
      })),
      noText: p.texts.length === 0,
      noTextLabel: t.no_text(),
    };
  });
  const segs = (
    [
      ['all', t.all()],
      ['web', t.web()],
      ['server', t.server()],
    ] as const
  ).map(([id, label]): LicenseSeg => ({
    id,
    label,
    n: String(inSection(id).length),
    on: seg === id ? 'true' : 'false',
    onClick: () => {
      ctx.setSeg(id);
      ctx.setExp(null);
    },
  }));
  const srvGone = noSrv && seg !== 'web';
  const none = ready && !srvGone && rows.length === 0;
  const count = all.length;

  return {
    title: t.title(),
    sub: ready
      ? count === 1
        ? t.sub_one({ app: input.appName })
        : t.sub({ count, app: input.appName })
      : busy
        ? t.loading()
        : '',
    close: ctx.close,
    ready,
    busy,
    loading: t.loading(),
    skel: SKEL.map((w) => ({ w })),
    fail: status === 'fail' || status === 'unavailable' || status === 'offline',
    offline: status === 'offline',
    failTitle: t.fail_title(),
    failText: status === 'offline' ? t.fail_offline() : status === 'unavailable' ? t.fail_app() : t.fail_act(),
    retry: ctx.retry,
    note: srvGone || none,
    noteIcon: srvGone ? 'ti-server-off' : 'ti-search-off',
    noteTitle: srvGone ? t.no_server_title() : t.empty_title(),
    // Without a search the section is empty, and no other word would help.
    noteText: srvGone ? t.no_server_text() : q ? t.empty_text() : '',
    q: input.q,
    onQ: (value) => {
      ctx.setQ(value);
      ctx.setExp(null);
    },
    ph: t.search(),
    segs,
    rows,
  };
}

/**
 * State of the open dialog: empty when opened, "All" chosen, nothing
 * expanded; loads the list if needed.
 */
export class LicenseDialogState {
  open = $state(false);
  q = $state('');
  seg = $state<LicenseSection>('all');
  exp = $state<string | null>(null);

  /** The loaded list, one store per app. */
  readonly store: LicenseStore;

  constructor(store: LicenseStore) {
    this.store = store;
  }

  show = (): void => {
    this.q = '';
    this.seg = 'all';
    this.exp = null;
    this.open = true;
    void this.store.load();
  };

  close = (): void => {
    this.open = false;
    this.exp = null;
  };

  values(appName: string): LicenseValues {
    return licenseValues(
      { status: this.store.status, list: this.store.list, appName, q: this.q, seg: this.seg, exp: this.exp },
      {
        close: this.close,
        retry: () => void this.store.load(),
        setQ: (q) => (this.q = q),
        setSeg: (seg) => (this.seg = seg),
        setExp: (key) => (this.exp = key),
      },
    );
  }
}
