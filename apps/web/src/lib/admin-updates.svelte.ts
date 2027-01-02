/**
 * Administration › Updates against `GET admin/updates` and `POST admin/updates/check` (docs/ops.md › Update check):
 * the state of the check (on or off, last and next check, interval), for which of the hub and its apps there is an
 * update, whose source the last check could not ask, and how to update them. What each of them runs and what the
 * check knows about it stands on its own page (`itemState`, `#lib/app-page.ts`).
 *
 * An update counts only while the check is on and the app switched on – also as the chip in the list of the apps
 * (`#lib/admin-apps.svelte.ts`) and in the number next to "Updates" in the administration's sidebar and list
 * (`updatesBadge`). The layout loads it on entering the administration, and switching or removing an app loads it again.
 *
 * "Check now" asks every source at once; the toast says how many updates there are now, or that a source did not
 * answer. With `ROEDY_UPDATE_CHECK=off` the page shows that and offers no button.
 *
 * Taken over from Roedy Mail (`apps/web/src/routes/admin/updates/+page.svelte`) without the schedule, the token
 * and the display setting, with the apps' versions.
 */
import { api, failText, isApiError, loadFailText, Loading, network, type SettingsNavBadge, ui } from '@roedy/ui';
import { lostAccess } from '#lib/access.ts';
import { listText, textIn, type Texts } from '#lib/apps.ts';
import { Failure, Retry } from '#lib/load.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { serial } from '#lib/serial.ts';

export type UpdateReason = 'not_found' | 'rate_limited' | 'unreachable' | 'invalid' | 'blocked';

/** Where an app's releases come from (`updates` in its manifest). */
export type UpdateSource = { github: string } | { url: string };

/** The hub or a paired app. */
export interface UpdateItem {
  kind: 'hub' | 'app';
  slug: string | null;
  name: Texts;
  icon: string | null;
  /** `false` for an app that is switched off: its source is not checked. */
  enabled: boolean;
  version: string;
  source: UpdateSource | null;
  source_url: string | null;
  latest: string | null;
  available: boolean;
  notes_url: string | null;
  checked_at: string | null;
  reason: UpdateReason | null;
}

/** Response of `admin/updates` and `admin/updates/check`. */
export interface UpdatesView {
  enabled: boolean;
  interval_hours: number;
  checked_at: string | null;
  next_at: string | null;
  /** Every newer version the hub knows: also one found before the check or the app was switched off (`updateCount`). */
  available: number;
  items: UpdateItem[];
}

/** The number of updates for the navigation's badge; `0` shows none. */
export const updatesBadge = $state({ count: 0 });

/** "2 updates available". */
const countText = (n: number) => (n === 1 ? m.nav_updates_badge_one() : m.nav_updates_badge_many({ n }));

/** The badge next to "Updates", if something is newer. */
export function navBadge(count: number): SettingsNavBadge | undefined {
  return count > 0 ? { count, label: countText(count) } : undefined;
}

/**
 * How many updates there are: those of a check that is on, without the apps switched off. Taken off the hub's own
 * count, so an answer that has nothing but that is enough.
 */
export function updateCount({
  available,
  enabled = true,
  items = [],
}: Pick<UpdatesView, 'available'> & Partial<UpdatesView>): number {
  return enabled ? available - items.filter((i) => i.available && !i.enabled).length : 0;
}

/** The hub and the apps with an update. */
export function withUpdate(view: UpdatesView): UpdateItem[] {
  return view.enabled ? view.items.filter((i) => i.available && i.enabled) : [];
}

/** The hub and the apps whose source the last check could not ask; what it found for them before still counts. */
export function withoutAnswer(view: UpdatesView): UpdateItem[] {
  return view.enabled ? view.items.filter((i) => i.reason && i.source && i.enabled) : [];
}

/** The hub and the apps the check can say nothing about: without a source of releases, or without a release there. */
export function uncheckable(view: UpdatesView): UpdateItem[] {
  const kinds: ItemKind[] = ['none', 'no_release'];
  return view.enabled ? view.items.filter((i) => i.enabled && kinds.includes(itemState(i).kind)) : [];
}

export const itemName = (item: UpdateItem) => textIn(item.name, item.slug ?? '');

/** Leads to the card "How to update" of the page. */
export const HOW_TO_UPDATE = '#how-to-update';

/** Requests one after another. */
const queue = serial();

/** Loads the count for the badge (administrators only); a failure keeps the last one. */
export async function refreshUpdatesBadge(): Promise<void> {
  try {
    updatesBadge.count = updateCount(await queue(() => api<UpdatesView>('GET', 'admin/updates')));
  } catch {
    // The badge is a hint; the page itself shows errors.
  }
}

export function reasonText(reason: UpdateReason): string {
  switch (reason) {
    case 'not_found':
      return m.up_reason_not_found();
    case 'rate_limited':
      return m.up_reason_rate_limited();
    case 'unreachable':
      return m.up_reason_unreachable();
    case 'invalid':
      return m.up_reason_invalid();
    case 'blocked':
      return m.up_reason_blocked();
  }
}

export type ItemKind = 'avail' | 'ok' | 'none' | 'off' | 'pending' | 'no_release' | 'failed';

/** What the check knows about an item: a short label and, where it helps, a line below. */
export interface ItemState {
  kind: ItemKind;
  label: string;
  desc: string;
}

export function itemState(item: UpdateItem): ItemState {
  if (!item.source) return { kind: 'none', label: m.up_item_none(), desc: m.up_item_none_desc() };
  const failed = item.reason ? reasonText(item.reason) : '';
  // A version found before still holds after a failed check.
  if (item.available && item.latest)
    return { kind: 'avail', label: m.up_item_avail({ version: item.latest }), desc: failed };
  if (!item.enabled) return { kind: 'off', label: m.up_item_off(), desc: m.up_item_off_desc() };
  if (item.reason) return { kind: 'failed', label: m.up_item_failed(), desc: failed };
  if (!item.checked_at) return { kind: 'pending', label: m.up_item_pending(), desc: '' };
  if (!item.latest) return { kind: 'no_release', label: m.up_item_no_release(), desc: '' };
  return { kind: 'ok', label: m.up_item_ok(), desc: '' };
}

export type StatusKind = 'off' | 'busy' | 'never' | 'avail' | 'failed' | 'ok';

export interface StatusValues {
  kind: StatusKind;
  icon: 'ti-cloud-off' | 'ti-refresh' | 'ti-clock' | 'ti-cloud-download' | 'ti-alert-circle' | 'ti-cloud-check';
  title: string;
  sub: string;
}

/**
 * The status: off, checking, not checked yet, updates, a source that did not answer, nothing found, up to date. Nobody
 * knows whether an app is up to date that cannot be checked, so with one it only says that no updates were found, and
 * how many apps cannot be checked. The hub does not count as one: it names a source, so all it can lack is a release.
 */
export function statusOf(view: UpdatesView, busy: boolean): StatusValues {
  if (!view.enabled) return { kind: 'off', icon: 'ti-cloud-off', title: m.up_st_off(), sub: m.up_st_off_sub() };
  if (busy) return { kind: 'busy', icon: 'ti-refresh', title: m.up_st_busy(), sub: m.up_st_busy_sub() };
  if (!view.checked_at) return { kind: 'never', icon: 'ti-clock', title: m.up_st_never(), sub: m.up_st_never_sub() };
  const n = withUpdate(view).length;
  if (n) {
    return {
      kind: 'avail',
      icon: 'ti-cloud-download',
      title: n === 1 ? m.up_st_avail_one() : m.up_st_avail_many({ n }),
      sub: m.up_st_avail_sub(),
    };
  }
  if (withoutAnswer(view).length) {
    return { kind: 'failed', icon: 'ti-alert-circle', title: m.up_st_failed(), sub: m.up_st_failed_sub() };
  }
  const unknown = uncheckable(view);
  if (unknown.length) {
    const apps = unknown.filter((i) => i.kind === 'app').length;
    const sentences = [
      apps < unknown.length ? m.up_st_none_hub() : '',
      !apps ? '' : apps === 1 ? m.up_st_none_one() : m.up_st_none_many({ n: apps }),
    ];
    return {
      kind: 'ok',
      icon: 'ti-cloud-check',
      title: m.up_st_none(),
      sub: sentences.filter(Boolean).join(' '),
    };
  }
  return { kind: 'ok', icon: 'ti-cloud-check', title: m.up_st_ok(), sub: m.up_st_ok_sub() };
}

/** `ROEDY_UPDATE_CHECK_INTERVAL` as text. */
export function intervalText(hours: number): string {
  if (hours === 1) return m.up_every_hour();
  if (hours % 24 !== 0) return m.up_every_hours({ n: hours });
  const days = hours / 24;
  return days === 1 ? m.up_every_day() : m.up_every_days({ n: days });
}

/** Soon after "now" the job catches up within its few minutes. */
const SOON_MS = 10 * 60_000;

/** The next check as text: soon, or a date and time (`when`). */
export function nextText(at: string | null, now: number, when: (iso: string) => string): string {
  return !at || Date.parse(at) - now <= SOON_MS ? m.up_next_soon() : when(at);
}

/** The words of "How to update". */
export interface HowTo {
  desc: string;
  /** What to back up. */
  backup: string;
  /** "Back up now" for it stands under Maintenance. */
  maintenance: boolean;
  /** What the release notes may ask for. */
  notes: string;
  /** The step after the hub's: the apps. `''` without one. */
  then: string;
  foot: string;
}

/**
 * How to update `items` (`withUpdate`; docs/ops.md › Updates): every app has a compose file of its own. With the hub
 * among them the steps are the hub's, and one more names the apps with what to do for them; otherwise they are the
 * apps'.
 */
export function howTo(items: readonly UpdateItem[]): HowTo {
  const apps = items.filter((i) => i.kind === 'app');
  const one = apps.length === 1;
  if (apps.length === items.length) {
    return {
      desc: one ? m.up_how_desc_app_one() : m.up_how_desc_app_many(),
      backup: one ? m.up_how_backup_app_one() : m.up_how_backup_app_many(),
      maintenance: false,
      notes: m.up_how_notes_app(),
      then: '',
      foot: '',
    };
  }
  const names = listText(apps.map(itemName));
  return {
    desc: m.up_how_desc(),
    backup: m.up_how_backup_desc(),
    maintenance: true,
    notes: m.up_how_notes_desc(),
    then: !apps.length ? '' : one ? m.up_how_then_one({ names }) : m.up_how_then_many({ names }),
    foot: m.up_how_foot(),
  };
}

export class UpdatesPage {
  status = $state<'loading' | 'ready' | 'failed'>('loading');
  readonly #failure = new Failure();
  readonly failure = $derived(this.#failure.text);
  readonly loading = new Loading();
  view = $state.raw<UpdatesView | null>(null);
  checking = $state(false);
  readonly #retry = new Retry();
  #seq = 0;
  #disposed = false;

  /** `quiet`: says nothing when it fails, as `check()` has just said something. */
  async load(quiet = false): Promise<void> {
    const seq = ++this.#seq;
    try {
      const view = await this.loading.run(queue(() => api<UpdatesView>('GET', 'admin/updates')));
      if (seq !== this.#seq || this.#disposed) return;
      this.#adopt(view);
      this.status = 'ready';
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      lostAccess(error);
      if (this.status !== 'ready') {
        this.#failure.error = error;
        this.status = 'failed';
      } else if (!quiet) ui.toasts.error(failText(error, m.up_load_failed()));
    }
  }

  /** The failed card's "Try again" is waiting for the answer: the card stays until then. */
  get retrying(): boolean {
    return this.status === 'failed' && this.#retry.running;
  }

  /** The first load, and "Try again" on the failed card. */
  async retry(): Promise<void> {
    if (this.#disposed) return;
    await this.#retry.run(
      () => this.load(),
      () => !this.#disposed && this.status === 'failed',
    );
  }

  /**
   * The connection is back (`network.onReturn`): everything loads again. A page that failed to load keeps its card;
   * the first load or "Try again", while on its way, is not dropped for a new one.
   */
  reload(): void {
    if (this.#disposed) return;
    if (this.#retry.running) this.#retry.again();
    else if (this.status === 'failed') void this.retry();
    else void this.load();
  }

  #adopt(view: UpdatesView): void {
    this.view = view;
    updatesBadge.count = updateCount(view);
  }

  /** "Check now": the toast says how many updates there are, or that a source did not answer. */
  async check(): Promise<void> {
    if (this.checking || !this.view?.enabled) return;
    this.checking = true;
    // A load still on its way is older than the check's answer.
    this.#seq++;
    try {
      const view = await queue(() => api<UpdatesView>('POST', 'admin/updates/check'));
      if (this.#disposed) return;
      this.#adopt(view);
      const n = updateCount(view);
      if (n) ui.toasts.show(countText(n), 'ti-cloud-download');
      else if (withoutAnswer(view).length) ui.toasts.error(m.up_st_failed());
      else ui.toasts.show(m.up_toast_none(), 'ti-cloud-check');
    } catch (error) {
      // Left the page meanwhile: no toast and no reload there.
      if (this.#disposed || lostAccess(error)) return;
      if (isApiError(error, 409, 'updates_off')) ui.toasts.error(m.up_err_off());
      else ui.toasts.error(isApiError(error, 429) ? loadFailText(error) : failText(error, m.error_act()));
      // The hub may have checked all the same, and only its answer got lost. A lost connection loads on its return.
      if (!network.offline) void this.load(true);
    } finally {
      this.checking = false;
    }
  }

  dispose(): void {
    this.#disposed = true;
  }
}
