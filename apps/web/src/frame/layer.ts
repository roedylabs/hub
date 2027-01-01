/**
 * The panel behind a button of the hub's frame, the same for the notification bell, the app switcher and the account
 * menu: at the button on the desktop, narrower than 640 px Roedy Webmail's bottom sheet over a scrim. The elements
 * build what is in it; its look is `layerCss` (`styles.ts`).
 *
 * It lies in the top layer where the browser has one, so that no header of an app cuts it off. The sheet follows the
 * finger down and closes past 30 % of its height or when flicked, springs back otherwise, and what scrolls in it
 * scrolls first; the scrim and Escape let it glide down before it closes, without taking taps or keys meanwhile
 * (`@roedy/ui/swipe`). Without animations (the system's reduced motion, or `--dur: 0ms` from the page) it closes at
 * once.
 *
 * One panel is open at a time: the next one closes it. So do a press outside, the focus going on to something else
 * (Tab, at the button) and Escape, which gives the focus back to what opened it (`show(opener)`), else to the button.
 * The sheet is a modal dialog: Tab goes round in it, and for screen readers there is nothing but it (`aria-modal`), so
 * that a panel whose button has the focus takes it when the window becomes narrow.
 * The page behind it stays untouched, as it is an app's. Under a modal dialog that comes over it in the top layer
 * ("No connection") the panel stays open as it is, and the keyboard is the dialog's. With such a dialog there already
 * it does not open, as it would lie above it, unless the opener is in that popover.
 */
import { MOBILE_BP } from '@roedy/tokens';
import { closeSheet, dragSheet, stopClosing } from '@roedy/ui/swipe';
import { rectOf, zoomOf } from '@roedy/ui/zoom';

/** Distance of the panel from the edge of the window, in px. */
const EDGE = 12;

/**
 * The modal dialogs that can lie over the open panel, all in the top layer as the panel is: the browser's own
 * (`showModal()`), and those in an open popover.
 */
const MODAL_ON_TOP = 'dialog:modal, [aria-modal="true"]:popover-open, :popover-open [aria-modal="true"]';
/**
 * The browser's own alone, outside which nothing can be used. A browser that does not know `:modal` ignores it in
 * `:is()`, and not the whole list that it stands in.
 */
const MODAL_ALONE = ':is(dialog:modal)';
/** All of them without popovers, where the panel lies in the page and every modal dialog covers it. */
const MODAL_IN_PAGE = `${MODAL_ALONE}, [aria-modal="true"]`;

/** Whether an element shows; a dialog does not while it waits closed in the page (as in `beside` of `@roedy/ui`). */
const shows = (el: Element) =>
  typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true });

/** Whether `el` lies in `dialog`, also in a web component there, into which `contains` does not look. */
const holds = (dialog: Element, el: Element | null): boolean => {
  const root = el?.getRootNode();
  return dialog.contains(el) || (root instanceof ShadowRoot && holds(dialog, root.host));
};

/** The one that is open in this page, if any. */
const shown = new Set<Layer>();

export interface LayerOptions {
  /** The element of the frame: a press or the focus in it keeps the panel open. Gets the event `toggle`. */
  host: HTMLElement;
  /** Holds the button and the panel in its shadow root; `.still` on it while nothing may move. */
  root: HTMLElement;
  button: HTMLElement;
  /** The panel, already in `root`; it gets the sheet's handle, and its scrim before it. */
  panel: HTMLElement;
  /** What scrolls in the sheet. */
  body: HTMLElement;
  /** What the panel lies at, where the button itself changes its size (under the pointer). */
  at?: HTMLElement;
  /** Distance of the panel from the button, and how far it reaches past the button's edge, in px. */
  gap: number;
  over: number;
  /** At the button, both count as one for the focus: it may go back and forth between them, and stay on the button. */
  joined?: boolean;
  /** Builds the panel's content before it opens. */
  build: () => void;
  /** The height the panel takes where nothing limits it, in px. */
  height: () => number;
  /** The panel is the sheet from now on, or no longer (`sheet`), open or closed. */
  turned?: () => void;
  closed?: () => void;
}

export class Layer {
  /** Whether the panel is open. */
  open = false;
  /** The window is narrower than 640 px: the panel is the sheet at the bottom. */
  sheet = false;
  readonly #o: LayerOptions;
  /** The sheet's scrim, opened and closed with the panel. */
  readonly #scrim: HTMLElement;
  readonly #popover: boolean;
  /** The pointer is down on the button. */
  #pressing = false;
  /** What opened the panel through `show(opener)`: Escape returns the focus there instead of to the button. */
  #opener: HTMLElement | null = null;
  /** The page behind the open panel is laid out anew without another window: its zoom changed ("Font size"). */
  readonly #page = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.place()) : null;

  constructor(options: LayerOptions) {
    this.#o = options;
    const { host, root, button, panel } = options;
    const doc = host.ownerDocument;
    const grip = doc.createElement('div');
    grip.className = 'grip';
    grip.setAttribute('aria-hidden', 'true');
    panel.prepend(grip);
    panel.tabIndex = -1;
    this.#scrim = doc.createElement('div');
    this.#scrim.className = 'scrim';
    this.#scrim.setAttribute('aria-hidden', 'true');
    panel.before(this.#scrim);
    this.#popover = typeof panel.showPopover === 'function';
    for (const layer of [this.#scrim, panel]) {
      if (this.#popover) layer.popover = 'manual';
      else layer.hidden = true;
    }
    button.setAttribute('aria-expanded', 'false');

    // The sheet: a tap on the scrim lets it glide down (the focus stays in the panel meanwhile), and it follows
    // the finger when dragged down, closing like Escape.
    this.#scrim.addEventListener('mousedown', (event) => event.preventDefault());
    this.#scrim.addEventListener('click', () => this.glideOut());
    dragSheet(() =>
      this.open && this.sheet ? { animations: this.#motion(), scrim: this.#scrim, close: this.dismiss } : null,
    )(panel);

    // A press on the button moves focus to it before its click: the click
    // closes the panel then, not the focus change (which would reopen it).
    // Only the primary button clicks; the press ends with its release.
    button.addEventListener('pointerdown', (event) => (this.#pressing = event.button === 0));
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'click'])
      button.addEventListener(type, () => (this.#pressing = false));
    // Tab out of the panel closes it, also back to the button unless they are joined.
    panel.addEventListener('focusout', ({ relatedTarget: to }) => {
      if (to === button ? !this.#pressing && !this.#joined() : this.#beside(to)) this.close();
    });
    button.addEventListener('focusout', ({ relatedTarget: to }) => {
      if (this.#joined() && this.#beside(to)) this.close();
    });
    root.addEventListener('keydown', (event) => {
      this.#goRound(event);
      if (event.key !== 'Escape' || !this.open || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      this.glideOut();
    });
  }

  /** While the element is in the page: panel or sheet, as the window's width says. */
  connect(): void {
    addEventListener('resize', this.#follow, { passive: true });
    this.#measure();
  }

  disconnect(): void {
    removeEventListener('resize', this.#follow);
    this.close();
  }

  /**
   * Opens the panel, and `enter` moves the focus to where it belongs. With `opener`, Escape returns the focus to it
   * instead of to the button. Open already, it stays as it is: the newest opener gets the focus back. Returns whether
   * it opened with this.
   */
  show(opener: HTMLElement | undefined, enter: () => void): boolean {
    const { host, button, panel, body, build } = this.#o;
    // Still gliding out, or closed another way while it did: back into place, and nothing closes it later.
    stopClosing(panel);
    if (this.open) {
      if (opener) this.#opener = opener;
      enter();
      return false;
    }
    if (this.under(host.ownerDocument.body, opener)) return false;
    for (const other of shown) other.close();
    shown.add(this);
    this.#measure();
    this.#opener = opener ?? null;
    this.open = true;
    this.still();
    build();
    // The scrim first: the panel lies above it.
    for (const layer of [this.#scrim, panel]) {
      if (this.#popover) layer.showPopover();
      else layer.hidden = false;
    }
    button.setAttribute('aria-expanded', 'true');
    this.place();
    panel.scrollTop = body.scrollTop = 0;
    enter();
    addEventListener('scroll', this.place, { passive: true, capture: true });
    this.#page?.observe(host.ownerDocument.body);
    host.ownerDocument.addEventListener('pointerdown', this.#onOutside, true);
    host.ownerDocument.addEventListener('keydown', this.#onLost);
    host.dispatchEvent(new Event('toggle'));
    return true;
  }

  /** Closes the panel; the focus stays where it is (Escape returns it itself). */
  close(): void {
    if (!this.open) return;
    const { host, button, panel, closed } = this.#o;
    this.open = false;
    this.#opener = null;
    shown.delete(this);
    for (const layer of [panel, this.#scrim]) {
      if (!this.#popover) layer.hidden = true;
      // Removed from the page, the browser has already hidden it.
      else if (layer.matches(':popover-open')) layer.hidePopover();
    }
    button.setAttribute('aria-expanded', 'false');
    removeEventListener('scroll', this.place, true);
    this.#page?.disconnect();
    host.ownerDocument.removeEventListener('pointerdown', this.#onOutside, true);
    host.ownerDocument.removeEventListener('keydown', this.#onLost);
    closed?.();
    host.dispatchEvent(new Event('toggle'));
  }

  /** Closes the panel at once and gives the focus back to what opened it, or to the button. */
  readonly dismiss = () => {
    if (!this.open) return;
    const opener = this.#opener;
    this.close();
    (opener?.isConnected ? opener : this.#o.button).focus();
  };

  /** The same for Escape and the scrim: as a sheet it glides down first, without taking taps or keys meanwhile. */
  glideOut(): void {
    closeSheet(this.sheet ? this.#o.panel : null, this.#scrim, this.#motion(), this.dismiss);
  }

  /** Before the panel shows, or a message without it. Without animations nothing pops in or glides (`.still`). */
  still(): void {
    this.#o.root.classList.toggle('still', !this.#motion());
    this.#zoomed();
  }

  /**
   * How much the page is zoomed, or the part of it that holds the frame. The frame is as large as what is around it,
   * only the phone's insets are the window's (`--_zoom` in the style sheets).
   */
  #zoomed(): number {
    const { host, root } = this.#o;
    const zoom = zoomOf(host);
    root.style.setProperty('--_zoom', String(zoom));
    return zoom;
  }

  /** The window's width, without a scrollbar that takes room. */
  #width(): number {
    const { documentElement: page, defaultView: view } = this.#o.host.ownerDocument;
    return page.clientWidth || view?.innerWidth || 0;
  }

  /**
   * The modal dialog over the panel that `target` lies in, or on the ground around: the focus or a press there does not
   * close the panel (as `beside` of `@roedy/ui`, which the frame does not load). The panel is in the top layer; it
   * would cover a dialog that is not, so it closes for that. One with `opener` in it does not count, if the panel can be
   * used from there.
   */
  under(target: EventTarget | null, opener: Element | null = null): Element | null {
    if (!(target instanceof Element)) return null;
    const modal = this.#popover ? MODAL_ON_TOP : MODAL_IN_PAGE;
    const dialogs = [target.closest(modal), ...target.querySelectorAll(modal)];
    const around = (dialog: Element) =>
      holds(dialog, this.#o.host) || (holds(dialog, opener) && !dialog.matches(MODAL_ALONE));
    return dialogs.find((dialog) => dialog && !around(dialog) && shows(dialog)) ?? null;
  }

  /** Places the open panel at the button (below it, or above when there is more room), or as a sheet. */
  readonly place = () => {
    const { host, button, panel, gap, over, height } = this.#o;
    const view = host.ownerDocument.defaultView;
    if (!this.open || !view) return;
    this.#measure();
    // All of this is in the panel's own pixels.
    const zoom = this.#zoomed();
    const { style } = panel;
    if (this.sheet) {
      for (const name of ['left', 'top', 'bottom', 'max-height', 'transform-origin']) style.removeProperty(name);
      return;
    }
    const at = rectOf(this.#o.at ?? button);
    const width = panel.offsetWidth;
    const viewWidth = this.#width() / zoom;
    const viewHeight = view.innerHeight / zoom;
    const start = host.getAttribute('align') === 'start';
    const wanted = start ? at.left - over : at.right + over - width;
    const left = Math.max(EDGE, Math.min(wanted, viewWidth - width - EDGE));
    const below = viewHeight - at.bottom - gap - EDGE;
    const above = at.top - gap - EDGE;
    const up = height() > below && above > below;
    // Whole pixels. On a zoomed page they are not whole on the screen, and it lies exactly where the hub's menus do.
    const px = (value: number) => `${zoom === 1 ? Math.round(value) : value}px`;
    style.setProperty('left', px(left));
    style.setProperty('max-height', `${Math.max(0, Math.floor(up ? above : below))}px`);
    if (up) {
      style.setProperty('top', 'auto');
      style.setProperty('bottom', px(viewHeight - at.top + gap));
    } else {
      style.setProperty('top', px(at.bottom + gap));
      style.setProperty('bottom', 'auto');
    }
    style.setProperty('transform-origin', `${up ? 'bottom' : 'top'} ${start ? 'left' : 'right'}`);
  };

  /** The window has another size. */
  readonly #follow = () => {
    if (this.open) this.place();
    else this.#measure();
  };

  /**
   * Tab in the sheet: on to its next stop, or the one before, and from the last to the first. Every step is taken here,
   * not only those at the ends: Safari passes over links and buttons unless it is told not to, and would leave the
   * sheet for the page with the first Tab.
   */
  #goRound(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || !this.open || !this.sheet || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const { panel } = this.#o;
    // From the panel itself, the button or nowhere it is the first one, or the last.
    const from = event.target instanceof Node && panel.contains(event.target) ? event.target : panel;
    const stops = [...panel.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)')].filter(
      (el) => el.tabIndex >= 0 && !el.closest('[hidden]') && shows(el),
    );
    const { DOCUMENT_POSITION_FOLLOWING: after, DOCUMENT_POSITION_PRECEDING: before } = Node;
    const lies = (side: number) => (el: HTMLElement) => (from.compareDocumentPosition(el) & side) !== 0;
    const next = event.shiftKey
      ? (stops.findLast(lies(before)) ?? stops.at(-1))
      : (stops.find(lies(after)) ?? stops[0]);
    (next ?? panel).focus();
  }

  /** The same where nothing has the focus, unless a dialog lies over the sheet. */
  readonly #onLost = (event: KeyboardEvent) => {
    const { body } = this.#o.host.ownerDocument;
    if (event.target === body && !this.under(body)) this.#goRound(event);
  };

  /** Panel or sheet by the window's width; the scrim shows only under the sheet, and only that is modal. */
  #measure(): void {
    const { button, panel, turned } = this.#o;
    const width = this.#width();
    const sheet = width > 0 && width < MOBILE_BP;
    if (sheet === this.sheet) return;
    this.sheet = sheet;
    for (const layer of [panel, this.#scrim]) layer.classList.toggle('sheet', sheet);
    if (sheet) panel.setAttribute('aria-modal', 'true');
    else panel.removeAttribute('aria-modal');
    turned?.();
    // The button is behind the open sheet now. What else has the focus is in the panel, or in a dialog over it.
    const { activeElement } = button.getRootNode() as Document | ShadowRoot;
    if (sheet && this.open && activeElement === button) panel.focus({ preventScroll: true });
  }

  #joined(): boolean {
    return !!this.#o.joined && !this.sheet;
  }

  /** The focus goes on from the open panel to something else in the page, and not nowhere, as with another window. */
  #beside(to: EventTarget | null): boolean {
    const { host, root } = this.#o;
    return this.open && to instanceof Node && !root.contains(to) && !host.contains(to) && !this.under(to);
  }

  readonly #onOutside = (event: Event) => {
    if (!event.composedPath().includes(this.#o.host) && !this.under(event.target)) this.close();
  };

  /** Animations on: not reduced by the system, nor turned off by the page (`--dur: 0ms`, the hub's "Animations"). */
  #motion(): boolean {
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    return getComputedStyle(this.#o.host).getPropertyValue('--dur').trim() !== '0ms';
  }
}
