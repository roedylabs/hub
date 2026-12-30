/**
 * The notification bell of the hub's frame (`frame.ts`, served as `GET
 * /api/v1/frame.js`; docs/app-contract.md › Notification bell). Its texts
 * are the `bell_*` keys of `messages/{en,de}.json`, its data and what happens
 * to them `notifications.ts`.
 *
 * ```html
 * <script type="module" src="/api/v1/frame.js"></script>
 * <roedy-notification-bell></roedy-notification-bell>
 * ```
 *
 * A 40 × 40 px button with the number of unread notifications that opens a
 * panel (design variant A of 2026-11-28, like the app switcher's menu):
 * title with "3 new", "Mark all as read" and the settings, the
 * notifications grouped by "Today" and "Earlier" – the sending app's icon
 * and name (of the hub's own the topic's icon, its entry and the topic:
 * "Account · Security"), title, text, time; unread ones marked with a dot.
 * A row opens its link and marks it read; its × removes it. It lists the
 * newest 30; the link "All notifications" below the list, which stays in
 * sight, leads to the hub's page with the older ones as well – on that page
 * itself it only closes the panel, and signed out it is not there. Narrower
 * than 640 px the panel is a bottom sheet over a scrim. How it opens, closes
 * and lies at the button is that of every panel of the frame (`layer.ts`).
 *
 * Data: `GET /api/v1/notifications` when it is placed, when the panel
 * opens with data older than 30 s and after every change the live count
 * reports (`live.ts`: one stream per browser) while the panel is open;
 * closed, a change only updates the number and marks the list stale. A
 * notification that arrives while the page is open is announced politely
 * (live region).
 *
 * Accessibility: a dialog (`role="dialog"`, not a menu, since every row has
 * two actions) labelled by its title, modal only as the sheet; the button
 * says how many are unread. Escape closes it and returns focus to the button,
 * a click outside closes it, and so does Tab out of the panel at the button;
 * in the sheet Tab goes round. ↑/↓ move between the rows. Under a modal
 * dialog that comes over it ("No connection") it stays open as it is, and
 * shows what is new after it.
 *
 * Plain DOM in a shadow root without dependencies at runtime, like the app
 * switcher (the gestures come from `@roedy/ui/swipe`, plain DOM as well): a
 * constructed style sheet, no inline script or style, only same-origin
 * requests – it works under an app's strict CSP.
 *
 * Attributes: `theme` (`light`, `dark`; default: the system's), `lang`
 * (default: the closest `lang` in the page, then the browser's language),
 * `align` (`end` (default) or `start`). Properties `open` and `unread`,
 * methods `show(opener?)`, `close()` and `refresh()`, events `toggle` (does not bubble) and
 * `change` (bubbles, `detail.unread`) when the number changes. Parts:
 * `button`, `badge`, `panel`.
 */
import { adoptStyles, plainClick, signInPath } from './base.ts';
import { BELL_CSS, LIST_MAX } from './bell-styles.ts';
import { icon, type IconName } from './icons.ts';
import { Layer } from './layer.ts';
import { BELL_MESSAGES, fill, localeOf, type BellMessages, type Locale } from './messages.ts';
import {
  byDay,
  newest,
  notifications,
  PAGE,
  sourceOf,
  when,
  type NotificationItem,
  type NotificationsChange,
  type NotificationsNeed,
  type NotificationsView,
} from './notifications.ts';
import { dateTime, onTimeFormat } from './time.ts';

export const TAG = 'roedy-notification-bell';
export const SETTINGS_PATH = '/hub/account/notifications';
/** The hub's page with all of them. */
export const ALL_PATH = '/hub/start/notifications';
/** How long the page has to put the focus back into the panel once a dialog over it is gone, in ms. */
const BACK = 100;

// A `Map`: an app's topic `constructor` must not find `Object`'s.
const TOPIC_ICONS = new Map<string, IconName>([
  ['security', 'shieldCheck'],
  ['updates', 'download'],
  ['apps', 'plug'],
  ['users', 'userPlus'],
]);

export class RoedyNotificationBell extends HTMLElement {
  static readonly observedAttributes = ['theme', 'lang', 'align'];

  readonly #shadow: ShadowRoot;
  readonly #root: HTMLDivElement;
  readonly #toggle: HTMLButtonElement;
  readonly #badge: HTMLSpanElement;
  readonly #pop: HTMLDivElement;
  /** The panel's head and list: they stay while their content is built anew, so the list keeps its position. */
  readonly #head: HTMLDivElement;
  readonly #body: HTMLDivElement;
  /** "All notifications" below the list. */
  readonly #all: HTMLAnchorElement;
  readonly #live: HTMLDivElement;
  readonly #layer: Layer;
  /** The bell needs the newest notifications, and shows them while its panel is open. */
  readonly #need: NotificationsNeed = { shown: () => this.open };
  /** The dialog over the panel that has the focus: the panel stays as it is until that is back (`#redraw`). */
  #cover: Element | null = null;
  /** Something new waits for that. */
  #late = false;
  /** Tells when the dialog goes, however it does (closed, hidden, removed): its size changes then. */
  readonly #watch = new ResizeObserver(() => this.#look());
  /** Runs once the dialog is gone: the page still has this moment to put the focus back. */
  #moment: ReturnType<typeof setTimeout> | undefined;
  #leave: (() => void) | null = null;
  #scheme: MediaQueryList | null = null;

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: 'open' });
    adoptStyles(this.#shadow, BELL_CSS);
    const doc = this.ownerDocument;
    this.#root = doc.createElement('div');
    this.#root.className = 'root';
    this.#toggle = doc.createElement('button');
    this.#toggle.type = 'button';
    this.#toggle.className = 'toggle';
    this.#toggle.part.add('button');
    this.#toggle.setAttribute('aria-haspopup', 'dialog');
    this.#toggle.setAttribute('aria-controls', 'panel');
    this.#badge = doc.createElement('span');
    this.#badge.className = 'badge';
    this.#badge.part.add('badge');
    this.#badge.setAttribute('aria-hidden', 'true');
    this.#badge.hidden = true;
    this.#toggle.append(icon(doc, 'bell'), this.#badge);
    this.#pop = doc.createElement('div');
    this.#pop.className = 'pop';
    this.#pop.id = 'panel';
    this.#pop.part.add('panel');
    this.#pop.setAttribute('role', 'dialog');
    this.#pop.setAttribute('aria-labelledby', 'title');
    this.#head = doc.createElement('div');
    this.#head.className = 'head';
    // The list below the head: it scrolls on its own.
    this.#body = doc.createElement('div');
    this.#body.className = 'body';
    this.#all = doc.createElement('a');
    this.#all.className = 'all';
    this.#all.href = ALL_PATH;
    this.#all.dataset.key = 'all';
    this.#all.addEventListener('click', (event) => this.#openAll(event));
    this.#pop.append(this.#head, this.#body, this.#all);
    this.#live = doc.createElement('div');
    this.#live.className = 'sr';
    this.#live.setAttribute('role', 'status');
    this.#live.setAttribute('aria-live', 'polite');
    this.#root.append(this.#toggle, this.#pop, this.#live);
    this.#shadow.append(this.#root);

    this.#layer = new Layer({
      host: this,
      root: this.#root,
      button: this.#toggle,
      panel: this.#pop,
      body: this.#body,
      gap: 14,
      over: 6,
      build: () => this.#render('none'),
      // The window may have shortened its list already.
      height: () => this.#pop.offsetHeight - this.#body.offsetHeight + Math.min(this.#body.scrollHeight, LIST_MAX),
      closed: () => {
        this.ownerDocument.removeEventListener('focusin', this.#onFocus, true);
        this.#late = false;
        this.#wait(null);
      },
    });
    this.#toggle.addEventListener('click', () => {
      if (this.open) this.close();
      else this.show();
    });
    this.#pop.addEventListener('keydown', (event) => this.#onKey(event));
    this.#pop.addEventListener('focusin', () => this.#wait(null));
  }

  /** Whether the panel is open. */
  get open(): boolean {
    return this.#layer.open;
  }

  /** How many notifications are unread. */
  get unread(): number {
    return notifications.unread;
  }

  connectedCallback() {
    this.#scheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    this.#scheme?.addEventListener('change', this.#applyTheme);
    this.#applyTheme();
    const leave = notifications.connect(this.#need);
    const unlisten = notifications.listen(this.#onChange);
    const unfollow = onTimeFormat(() => this.#times());
    this.#leave = () => {
      unfollow();
      unlisten();
      leave();
    };
    this.#layer.connect();
    this.#label();
  }

  disconnectedCallback() {
    this.#scheme?.removeEventListener('change', this.#applyTheme);
    this.#leave?.();
    this.#leave = null;
    this.#layer.disconnect();
  }

  attributeChangedCallback() {
    this.#applyTheme();
    this.#label();
    if (this.open) this.#redraw(true);
  }

  /** Fetches the newest notifications again (a call during a fetch fetches once more after it). */
  refresh(): Promise<void> {
    return notifications.refresh();
  }

  /** Closes the panel; focus stays where it is (Escape returns it to the button itself). */
  close() {
    this.#layer.close();
  }

  /**
   * Opens the panel and moves the focus into it (Settings › Notifications: "Open the bell"). With `opener`, Escape
   * returns the focus to it instead of to the bell's own button.
   */
  show(opener?: HTMLElement) {
    if (!this.#layer.show(opener, () => this.#pop.focus())) return;
    this.ownerDocument.addEventListener('focusin', this.#onFocus, true);
    notifications.freshen();
  }

  /** A dialog that takes the focus makes the panel wait, also the next one within the moment after the one before. */
  readonly #onFocus = () => this.#look();

  /** The notifications changed, here or on the hub's page: the number, and the panel while it is open. */
  readonly #onChange = ({ list, count, fresh }: NotificationsChange) => {
    if (fresh) this.#announce(fresh);
    this.#label();
    if (this.open) this.#redraw(!!list);
    if (count) {
      this.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { unread: notifications.unread } }));
    }
  };

  readonly #applyTheme = () => {
    const theme = this.getAttribute('theme');
    const dark = theme === 'dark' || (theme !== 'light' && !!this.#scheme?.matches);
    this.#root.classList.toggle('dark', dark);
  };

  #locale(): Locale {
    const tag = this.closest('[lang]')?.getAttribute('lang') || this.ownerDocument.defaultView?.navigator.language;
    return localeOf(tag);
  }

  #messages(): BellMessages {
    return BELL_MESSAGES[this.#locale()];
  }

  #label() {
    const t = this.#messages();
    const { unread } = notifications;
    const text = unread > 0 ? fill(t.toggleUnread, { count: unread }) : t.toggle;
    this.#toggle.setAttribute('aria-label', text);
    this.#toggle.title = text;
    this.#badge.textContent = unread > 99 ? '99+' : String(unread);
    if (this.#badge.hidden && unread > 0) this.#layer.still();
    this.#badge.hidden = unread === 0;
  }

  /** Announces notifications that arrived since the last fetch. */
  #announce(fresh: NotificationItem[]) {
    const t = this.#messages();
    if (fresh.length === 1 && fresh[0]) this.#live.textContent = fill(t.announce, { title: fresh[0].title });
    else if (fresh.length > 1) this.#live.textContent = fill(t.announceMany, { count: fresh.length });
  }

  /** The panel's control with this `data-key`, if it can have the focus. */
  #byKey(key: string): HTMLElement | undefined {
    return [...this.#pop.querySelectorAll<HTMLElement>('[data-key]:not([hidden], :disabled)')].find(
      (el) => el.dataset.key === key,
    );
  }

  #openItems(): HTMLElement[] {
    return [...this.#pop.querySelectorAll<HTMLElement>('.open')];
  }

  /**
   * The open panel's content changed: built anew in its place, or without a new `list` only what `#update` changes.
   * Under a dialog that has the focus the panel stays as it is: what is to get the focus back must not go meanwhile.
   */
  #redraw(list: boolean) {
    this.#look();
    if (this.#cover) this.#late = true;
    else if (list) {
      this.#render('keep');
      this.#layer.place();
    } else this.#update();
  }

  /** Looks for the dialog that has the focus. With none left the page has a moment to put it back, until it is `over`. */
  #look(over = false) {
    const cover = this.#layer.under(this.ownerDocument.activeElement);
    if (cover || over) this.#wait(cover);
    else if (this.#cover) this.#moment ??= setTimeout(() => this.#look(true), BACK);
  }

  /** The panel waits for the focus that this dialog has. With `null` it no longer does, and shows what is new. */
  #wait(cover: Element | null) {
    clearTimeout(this.#moment);
    this.#moment = undefined;
    if (cover !== this.#cover) {
      this.#cover = cover;
      this.#watch.disconnect();
      if (cover) this.#watch.observe(cover);
    }
    if (cover || !this.#late) return;
    this.#late = false;
    this.#redraw(true);
  }

  /** The number in the head, and the rows that turned read, where they are. */
  #update() {
    const { unread, view } = notifications;
    const pill = this.#pop.querySelector<HTMLElement>('.pill');
    const markAll = this.#pop.querySelector<HTMLButtonElement>('.mark-all');
    if (pill) {
      pill.textContent = fill(this.#messages().new, { count: unread });
      pill.hidden = unread === 0;
    }
    if (markAll) {
      // Read all of them, here or on another device: disabled it cannot keep the focus.
      if (unread === 0 && markAll === this.#shadow.activeElement) this.#pop.focus();
      markAll.disabled = unread === 0;
    }
    const read = new Set(view.kind === 'ready' ? view.items.filter((n) => n.read).map((n) => n.id) : []);
    for (const row of this.#pop.querySelectorAll<HTMLElement>('.row.unread')) {
      if (read.has(row.dataset.id ?? '')) this.#markRow(row);
    }
  }

  /** The rows' times in full, again: the time format may be another one. */
  #times() {
    for (const time of this.#body.querySelectorAll('time')) this.#fullTime(time);
  }

  /** Day and time of a row in full, on its short time. */
  #fullTime(time: HTMLTimeElement) {
    time.title = dateTime(Date.parse(time.dateTime), this.#locale(), 'full');
  }

  /** Builds the panel; `keep` puts focus back on the same row if it is still there. */
  #render(focus: 'keep' | 'none') {
    const doc = this.ownerDocument;
    const t = this.#messages();
    const locale = this.#locale();
    const { unread, view } = notifications;
    const active = this.#shadow.activeElement;
    const activeKey = active instanceof HTMLElement ? active.dataset.key : undefined;
    // A focus from the keyboard comes back into view; otherwise the list stays where it was scrolled to.
    const preventScroll = !active?.matches(':focus-visible');
    this.#pop.lang = locale;

    const title = doc.createElement('h2');
    title.className = 'title';
    title.id = 'title';
    title.textContent = t.toggle;
    const pill = doc.createElement('span');
    pill.className = 'pill';
    pill.textContent = fill(t.new, { count: unread });
    pill.hidden = unread === 0;
    const acts = doc.createElement('span');
    acts.className = 'acts';
    if (view.kind === 'ready') {
      const markAll = doc.createElement('button');
      markAll.type = 'button';
      markAll.className = 'ib mark-all';
      markAll.dataset.key = 'mark-all';
      markAll.setAttribute('aria-label', t.markAll);
      markAll.title = t.markAll;
      markAll.disabled = unread === 0;
      markAll.append(icon(doc, 'checks'));
      markAll.addEventListener('click', () => void notifications.markAll());
      acts.append(markAll);
    }
    const settings = doc.createElement('a');
    settings.className = 'ib';
    settings.href = SETTINGS_PATH;
    settings.dataset.key = 'settings';
    settings.setAttribute('aria-label', t.settings);
    settings.title = t.settings;
    settings.append(icon(doc, 'settings'));
    settings.addEventListener('click', this.#follow);
    acts.append(settings);
    this.#head.replaceChildren(title, pill, acts);
    this.#all.hidden = view.kind === 'signed-out';
    this.#all.replaceChildren(t.all, icon(doc, 'arrowRight'));
    if (this.#onPage()) this.#all.setAttribute('aria-current', 'page');
    else this.#all.removeAttribute('aria-current');

    const parts: Node[] = [];
    // The shared list may hold more of them, for the hub's page.
    const items = newest(view, PAGE) ?? [];
    if (items.length > 0) {
      const now = Date.now();
      const [today, earlier] = byDay(items, now);
      const groups: [string, NotificationItem[]][] = [
        [t.today, today],
        [t.earlier, earlier],
      ];
      groups.forEach(([label, items], g) => {
        if (items.length === 0) return;
        const heading = doc.createElement('h3');
        heading.className = 'label';
        heading.id = `group-${g}`;
        heading.textContent = label;
        const list = doc.createElement('ul');
        list.className = 'list';
        list.setAttribute('aria-labelledby', heading.id);
        for (const item of items) list.append(this.#row(item, now, t, locale));
        parts.push(heading, list);
      });
    } else {
      parts.push(this.#state(view, t));
    }
    this.#body.replaceChildren(...parts);

    if (focus === 'keep' && activeKey !== undefined) {
      (this.#byKey(activeKey) ?? this.#pop).focus({ preventScroll });
    }
  }

  #state(view: NotificationsView, t: BellMessages): HTMLElement {
    const doc = this.ownerDocument;
    const box = doc.createElement('div');
    box.className = 'state';
    const text = (tag: 'p', className: string, content: string) => {
      const el = doc.createElement(tag);
      el.className = className;
      el.textContent = content;
      return el;
    };
    const art = (glyph: IconName) => {
      const el = doc.createElement('div');
      el.className = 'art';
      el.setAttribute('aria-hidden', 'true');
      el.append(icon(doc, glyph));
      return el;
    };
    if (view.kind === 'loading') {
      const status = text('p', 's-text', t.loading);
      status.setAttribute('role', 'status');
      box.append(status);
    } else if (view.kind === 'failed') {
      const retry = doc.createElement('button');
      retry.type = 'button';
      retry.className = 'btn';
      retry.dataset.key = 'retry';
      retry.append(icon(doc, 'retry'), doc.createTextNode(t.retry));
      retry.addEventListener('click', () => void notifications.retry().then(() => this.#pop.focus()));
      box.append(art('bellOff'), text('p', 's-title', t.failed), retry);
    } else if (view.kind === 'signed-out') {
      const signIn = doc.createElement('a');
      signIn.className = 'btn';
      signIn.dataset.key = 'sign-in';
      signIn.href = signInPath(doc.location);
      signIn.append(icon(doc, 'signIn'), doc.createTextNode(t.signIn));
      signIn.addEventListener('click', this.#follow);
      box.append(art('bell'), text('p', 's-title', t.signedOut), signIn);
    } else {
      box.append(art('bell'), text('p', 's-title', t.emptyTitle), text('p', 's-text', t.emptyText));
    }
    return box;
  }

  #row(item: NotificationItem, now: number, t: BellMessages, locale: Locale): HTMLLIElement {
    const doc = this.ownerDocument;
    const row = doc.createElement('li');
    row.className = item.read ? 'row' : 'row unread';
    row.dataset.id = item.id;

    const open = item.link ? doc.createElement('a') : doc.createElement('button');
    if (open instanceof HTMLAnchorElement && item.link) open.href = item.link;
    if (open instanceof HTMLButtonElement) open.type = 'button';
    open.className = 'open';
    open.dataset.key = `open:${item.id}`;
    open.addEventListener('click', () => this.#openItem(item));

    const tile = doc.createElement('span');
    tile.className = item.app ? 'tile' : `tile ${item.topic}`;
    tile.setAttribute('aria-hidden', 'true');
    if (item.app?.icon) {
      const img = doc.createElement('img');
      img.src = item.app.icon;
      img.alt = '';
      img.width = 26;
      img.height = 26;
      img.decoding = 'async';
      tile.append(img);
    } else {
      tile.append(icon(doc, TOPIC_ICONS.get(item.topic) ?? 'bell'));
    }
    if (!item.read) {
      const dot = doc.createElement('span');
      dot.className = 'dot';
      tile.append(dot);
    }

    const text = doc.createElement('span');
    text.className = 'text';
    const line = doc.createElement('span');
    line.className = 'line';
    const title = doc.createElement('span');
    title.className = 't';
    title.textContent = item.title;
    const time = doc.createElement('time');
    time.className = 'time';
    time.dateTime = new Date(item.createdAt).toISOString();
    time.textContent = when(item.createdAt, now, t, locale);
    this.#fullTime(time);
    line.append(title, time);
    text.append(line);
    if (item.body) {
      const body = doc.createElement('span');
      body.className = 'b';
      body.textContent = item.body;
      text.append(body);
    }
    const source = doc.createElement('span');
    source.className = 'src';
    source.textContent = sourceOf(item, t);
    if (source.textContent) text.append(source);
    if (!item.read) {
      const unread = doc.createElement('span');
      unread.className = 'sr state-unread';
      unread.textContent = `${t.unread}: `;
      text.prepend(unread);
    }
    open.append(tile, text);

    const remove = doc.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.dataset.key = `remove:${item.id}`;
    const label = `${t.remove}: ${item.title}`;
    remove.setAttribute('aria-label', label);
    remove.title = t.remove;
    remove.append(icon(doc, 'close'));
    remove.addEventListener('click', () => this.#remove(item, row));
    row.append(open, remove);
    return row;
  }

  /** Shows the row as read. */
  #markRow(row: HTMLElement) {
    row.classList.remove('unread');
    row.querySelector('.dot')?.remove();
    row.querySelector('.state-unread')?.remove();
  }

  #openItem(item: NotificationItem) {
    notifications.markRead(item.id);
    if (item.link) this.close();
  }

  #remove(item: NotificationItem, row: HTMLElement) {
    // Focus moves to the next row (else the previous one, else the panel): the row goes at once.
    const rows = this.#openItems();
    const at = rows.findIndex((open) => row.contains(open));
    const key = (rows[at + 1] ?? rows[at - 1])?.dataset.key;
    const hadFocus = row.contains(this.#shadow.activeElement);
    void notifications.remove(item.id);
    if (hadFocus) ((key && this.#byKey(key)) || this.#pop).focus();
  }

  /** The hub's page with all notifications is the one that is open. */
  #onPage(): boolean {
    return this.ownerDocument.location.pathname.replace(/\/$/, '') === ALL_PATH;
  }

  /** The settings and the sign-in: the panel closes, as the page may open the link without being loaded anew. */
  readonly #follow = (event: MouseEvent) => {
    if (plainClick(event)) this.#layer.dismiss();
  };

  /** "All notifications": the link opens the page, where that is open already the panel only closes. */
  #openAll(event: MouseEvent) {
    if (!plainClick(event) || !this.#onPage()) return this.close();
    event.preventDefault();
    this.#layer.glideOut();
  }

  #onKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = this.#openItems();
    if (items.length === 0) return;
    const active = this.#shadow.activeElement;
    const index = items.findIndex((item) => item === active || item.parentElement?.contains(active));
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next =
      index < 0 ? (step === 1 ? items[0] : items.at(-1)) : items[(index + step + items.length) % items.length];
    event.preventDefault();
    next?.focus();
  }
}

if (!customElements.get(TAG)) customElements.define(TAG, RoedyNotificationBell);

declare global {
  interface HTMLElementTagNameMap {
    [TAG]: RoedyNotificationBell;
  }
}
