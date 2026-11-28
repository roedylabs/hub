/**
 * Administration › Updates against `GET admin/updates` and `POST admin/updates/check` (docs/ops.md › Update check):
 * the state of the check (on or off, last and next check, interval) and per item – the hub, then the paired apps –
 * the installed and the newest version with its release notes.
 *
 * "Check now" asks every source at once; the toast says whether something new turned up. With
 * `ROEDY_UPDATE_CHECK=off` the page shows that and offers no button. The number of updates also goes to the badge
 * next to "Updates" in the administration's navigation ([`updatesBadge`]), which the layout loads on entering the
 * administration.
 *
 * Taken over from Roedy Mail (`apps/web/src/routes/admin/updates/+page.svelte`) without the schedule, the token
 * and the display setting, with the apps' versions.
 */
import { api, failText, isApiError, loadFailText, Loading, ui } from '@roedy/ui';
import { lostAccess } from '#lib/access.ts';
import type { Texts } from '#lib/apps.ts';
import { m } from '#lib/paraglide/messages.js';
import { serial } from '#lib/serial.ts';
import type { NavBadge } from '#lib/settings-nav.ts';

export type UpdateReason = 'not_found' | 'rate_limited' | 'unreachable' | 'invalid' | 'blocked';

/** Where an app's releases come from (`updates` in its manifest). */
export type UpdateSource = { github: string } | { url: string };

/** One row: the hub or a paired app. */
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
  available: number;
  items: UpdateItem[];
}

/** The number of updates for the navigation's badge; `0` shows none. */
export const updatesBadge = $state({ count: 0 });

/** The badge next to "Updates", if something is newer. */
export function navBadge(count: number): NavBadge | undefined {
  if (count <= 0) return undefined;
  return {
    text: String(count),
    label: count === 1 ? m.nav_updates_badge_one() : m.nav_updates_badge_many({ n: count }),
  };
}

/** Requests one after another. */
const queue = serial();

/** Loads the count for the badge (administrators only); a failure keeps the last one. */
export async function refreshUpdatesBadge(): Promise<void> {
  try {
    const view = await queue(() => api<UpdatesView>('GET', 'admin/updates'));
    updatesBadge.count = view.available;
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

/** State of a row: a short label and, where it helps, a line below. */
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

export type StatusKind = 'off' | 'busy' | 'avail' | 'failed' | 'never' | 'ok';

export interface StatusValues {
  kind: StatusKind;
  icon: 'ti-cloud-off' | 'ti-refresh' | 'ti-cloud-download' | 'ti-alert-circle' | 'ti-cloud' | 'ti-cloud-check';
  title: string;
  sub: string;
}

/** The status card: off, checking, updates, a failed source, not checked yet, up to date. */
export function statusOf(view: UpdatesView, busy: boolean): StatusValues {
  if (!view.enabled) return { kind: 'off', icon: 'ti-cloud-off', title: m.up_st_off(), sub: m.up_st_off_sub() };
  if (busy) return { kind: 'busy', icon: 'ti-refresh', title: m.up_st_busy(), sub: m.up_st_busy_sub() };
  if (view.available > 0) {
    return {
      kind: 'avail',
      icon: 'ti-cloud-download',
      title: view.available === 1 ? m.up_st_avail_one() : m.up_st_avail_many({ n: view.available }),
      sub: m.up_st_avail_sub(),
    };
  }
  const checked = view.items.filter((i) => i.source && i.enabled);
  if (checked.some((i) => i.reason)) {
    return { kind: 'failed', icon: 'ti-alert-circle', title: m.up_st_failed(), sub: m.up_st_failed_sub() };
  }
  if (!view.checked_at) return { kind: 'never', icon: 'ti-cloud', title: m.up_st_never(), sub: m.up_st_never_sub() };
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

/** The next check as text: off, soon, or a date and time (`when`). */
export function nextText(view: UpdatesView, now: number, when: (iso: string) => string): string {
  if (!view.enabled || !view.next_at) return m.up_next_off();
  const at = Date.parse(view.next_at);
  return at - now <= SOON_MS ? m.up_next_soon() : when(view.next_at);
}

export class UpdatesPage {
  status = $state<'loading' | 'ready' | 'failed'>('loading');
  failure = $state('');
  readonly loading = new Loading();
  view = $state.raw<UpdatesView | null>(null);
  checking = $state(false);
  #seq = 0;
  #disposed = false;

  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      const view = await this.loading.run(queue(() => api<UpdatesView>('GET', 'admin/updates')));
      if (seq !== this.#seq || this.#disposed) return;
      this.#adopt(view);
      this.status = 'ready';
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      lostAccess(error);
      this.failure = loadFailText(error);
      this.status = 'failed';
    }
  }

  retry(): Promise<void> {
    this.status = 'loading';
    return this.load();
  }

  #adopt(view: UpdatesView): void {
    this.view = view;
    updatesBadge.count = view.available;
  }

  /** "Check now": the toast says whether a new version turned up. */
  async check(): Promise<void> {
    if (this.checking || !this.view?.enabled) return;
    this.checking = true;
    this.#seq++;
    try {
      const view = await queue(() => api<UpdatesView>('POST', 'admin/updates/check'));
      if (this.#disposed) return;
      this.#adopt(view);
      ui.toasts.show(
        view.available === 0
          ? m.up_toast_none()
          : view.available === 1
            ? m.up_st_avail_one()
            : m.up_st_avail_many({ n: view.available }),
      );
    } catch (error) {
      // Left the page meanwhile: no toast and no reload there.
      if (this.#disposed || lostAccess(error)) return;
      if (isApiError(error, 409, 'updates_off')) {
        ui.toasts.error(m.up_err_off());
        void this.load();
      } else ui.toasts.error(isApiError(error, 429) ? loadFailText(error) : failText(error, m.error_act()));
    } finally {
      this.checking = false;
    }
  }

  dispose(): void {
    this.#disposed = true;
  }
}
