/**
 * The account menu of the hub's frame (`frame.ts`, served as `GET /api/v1/frame.js`; docs/app-contract.md › Account
 * menu).
 *
 * ```html
 * <script type="module" src="/api/v1/frame.js"></script>
 * <roedy-account-menu></roedy-account-menu>
 * ```
 *
 * The avatar of the signed-in person and the menu behind it, the same in every Roedy app and in the hub's header
 * (there `AccountMenu` of `@roedy/ui`): their picture or initials, name and address and "Manage account";
 * "Administration" for administrators; colour scheme and language, which change the user's settings for every app;
 * and the sign-out. Who is signed in and what a choice sets off is in `account.ts`. Plain DOM in a shadow root without
 * dependencies, with a constructed style sheet and no inline script or style, so that it works under an app's strict
 * CSP. Only same-origin requests.
 *
 * Not a menu in the ARIA sense, since it holds radio groups, but a named group behind a button with `aria-expanded`
 * (disclosure pattern): on the desktop the focus stays on the avatar and Tab goes on into the menu; narrower than
 * 640 px it is a sheet, a modal dialog that takes the focus. How it opens, closes and lies at the button is that of
 * every panel of the frame (`layer.ts`). The arrow keys choose the colour scheme, but only move between the languages,
 * since a choice there may load the app anew: Space or Enter chooses.
 *
 * What is marked applies: the scheme the page shows while the user leaves it to the system, and no language while
 * they leave it to the browser. A choice shows at once and goes back if the hub does not store it, and a message at the
 * lower edge of the window says so, as it does when the sign-out fails.
 *
 * Attributes: `theme` (`light`, `dark`; default: the system's), `lang` (default: the closest `lang` in the page, then
 * the browser's language), `align` (`end` (default) or `start`: which edge of the avatar the menu lines up with).
 * Property `open`, methods `show(opener?)`, `close()`, `refresh()` and `signOut()`. Events: `toggle` (does not bubble)
 * when the menu opens or closes, `change` (bubbles, `detail.prefs`: the shared settings) once the hub has stored a
 * choice, `signout` (bubbles, cancelable) before the menu signs out. Parts: `button`, `menu`, `toast` (the message).
 */
import { avatarColors } from '@roedy/tokens';
import { emailParts } from '@roedy/ui/email';
import { AccountState, type Account, type Choice } from './account.ts';
import { ACCOUNT_CSS } from './account-styles.ts';
import { adoptStyles, plainClick, signInPath } from './base.ts';
import { icon, type IconName } from './icons.ts';
import { Layer } from './layer.ts';
import { ACCOUNT_MESSAGES, localeOf, type Locale } from './messages.ts';
import { owned } from './styles.ts';

export const TAG = 'roedy-account-menu';

/** How long the message shows that something did not work, as in the hub (`ERROR_TOAST_MS` of `@roedy/ui`). */
export const TOAST_MS = 4600;

export class RoedyAccountMenu extends HTMLElement {
  static readonly observedAttributes = ['theme', 'lang', 'align'];

  readonly #shadow: ShadowRoot;
  readonly #root = el('div', 'root');
  readonly #layer: Layer;
  readonly #state = new AccountState(
    () => this.#render(),
    (prefs) => {
      // If the app has taken the menu out of the page by then, the event does not bubble there: `document` gets it too.
      for (const target of this.isConnected ? [this] : [this, this.ownerDocument]) {
        target.dispatchEvent(new CustomEvent('change', { bubbles: true, composed: true, detail: { prefs } }));
      }
    },
  );

  // The avatar: the picture, and the name for screen readers.
  readonly #me = el('button', 'me');
  readonly #face = el('span', 'face');
  readonly #who = el('span', 'sr');

  readonly #pop = el('div', 'pop');
  readonly #body = el('div', 'body');
  // The menu, built once: what changes does so in its place, and the focus stays where it is.
  readonly #card = el('div', 'card');
  readonly #picture = el('span', 'face');
  readonly #name = el('div', 'name');
  readonly #email = el('div', 'email');
  readonly #manage = el('a', 'manage');
  readonly #rows = el('div', 'rows');
  readonly #admin = row('a', 'shield', icon(document, 'chevronRight'));
  readonly #themes = new Segments(
    { light: icon(document, 'sun'), dark: icon(document, 'moon') },
    (mode) => void this.#choose({ mode }),
  );
  readonly #design = row('div', 'palette', this.#themes.group);
  readonly #languages = new Segments({ de: 'DE', en: 'EN' }, (lang) => void this.#choose({ lang }), false);
  readonly #language = row('div', 'language', this.#languages.group);
  readonly #out = row('button', 'signOut');
  // In its place without an account: what there is to say, and what to do about it.
  readonly #message = el('p', 'msg');
  readonly #retry = row('button', 'retry');
  readonly #signIn = row('a', 'signIn');
  readonly #toast = new Toast();

  /** The view that the menu is made of now. */
  #shown = '';
  /** The photo that does not load: the initials take its place. */
  #broken: string | null = null;
  #scheme: MediaQueryList | null = null;
  #leave: (() => void) | null = null;

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: 'open' });
    adoptStyles(this.#shadow, ACCOUNT_CSS);
    const online = el('span', 'online');
    for (const decoration of [this.#face, this.#picture, online]) decoration.setAttribute('aria-hidden', 'true');
    this.#me.type = 'button';
    this.#me.part.add('button');
    this.#me.setAttribute('aria-controls', 'panel');
    this.#me.append(this.#face, this.#who, online);
    this.#card.append(this.#picture, this.#name, this.#email, this.#manage);
    this.#message.setAttribute('role', 'status');
    this.#out.row.classList.add('out');
    this.#rows.append(this.#admin.row, this.#design.row, this.#language.row, this.#out.row);
    this.#pop.id = 'panel';
    this.#pop.part.add('menu');
    this.#pop.append(this.#body);
    this.#root.append(this.#me, this.#pop, this.#toast.element);
    this.#shadow.append(this.#root);

    this.#layer = new Layer({
      host: this,
      root: this.#root,
      button: this.#me,
      panel: this.#pop,
      body: this.#body,
      at: this.#root,
      gap: 12,
      over: 0,
      joined: true,
      build: () => this.#render(),
      height: () => this.#pop.scrollHeight,
      turned: () => this.#role(),
    });
    this.#role();
    this.#me.addEventListener('click', () => {
      if (this.open) this.close();
      else this.show();
    });
    for (const link of [this.#manage, this.#admin.row, this.#signIn.row]) {
      link.addEventListener('click', (event) => {
        if (plainClick(event)) this.#layer.dismiss();
      });
    }
    this.#out.row.addEventListener('click', () => this.#askToSignOut());
    this.#retry.row.addEventListener('click', () => void this.refresh());
  }

  /** Whether the menu is open. */
  get open(): boolean {
    return this.#layer.open;
  }

  connectedCallback() {
    this.#scheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    this.#scheme?.addEventListener('change', this.#applyTheme);
    this.#layer.connect();
    this.#leave = this.#state.connect();
    this.#applyTheme();
  }

  disconnectedCallback() {
    this.#scheme?.removeEventListener('change', this.#applyTheme);
    this.#leave?.();
    this.#leave = null;
    this.#layer.disconnect();
    this.#toast.hide();
  }

  attributeChangedCallback() {
    this.#applyTheme();
  }

  /** The avatar takes the focus for the element: an app gives it back here after a dialog of its own. */
  override focus(options?: FocusOptions) {
    this.#me.focus(options);
  }

  /** Reads the account and its settings again. */
  refresh(): Promise<void> {
    return this.#state.load();
  }

  /** Closes the menu; focus stays where it is (Escape returns it to the avatar itself). */
  close() {
    this.#layer.close();
  }

  /**
   * Opens the menu, also from a button of the app's own, e.g. in its bar on the phone: with this `opener` the focus
   * moves into the menu, and Escape returns it there. Without one it stays on the avatar, as after a click on it, and
   * only the sheet takes it.
   */
  show(opener?: HTMLElement) {
    const opened = this.#layer.show(opener, () => (opener || this.#layer.sheet ? this.#pop : this.#me).focus());
    if (!opened) return;
    this.#toast.raise();
    this.#state.freshen();
  }

  /**
   * Signs out and leads to the sign-in, without asking the app (`signout`), which calls this itself once it is ready.
   * `false` if that failed or its answer was lost: the menu stays as it is, and a message says so. Where someone else has
   * signed in meanwhile, in another tab, they stay signed in: the page loads anew, for them.
   */
  async signOut(): Promise<boolean> {
    this.#toast.hide();
    const outcome = await this.#state.signOut();
    if (outcome === 'failed') {
      this.#say('notSignedOut');
      return false;
    }
    if (outcome === 'out') location.replace('/login');
    else location.reload();
    return true;
  }

  /** "Sign out": an app may hold it back, to ask first. The menu then makes room for its question. */
  #askToSignOut() {
    const event = new Event('signout', { bubbles: true, composed: true, cancelable: true });
    if (this.dispatchEvent(event)) void this.signOut();
    else if (this.#pop.contains(this.#shadow.activeElement)) this.#layer.dismiss();
    else this.close();
  }

  async #choose(choice: Choice) {
    this.#toast.hide();
    const stored = await this.#state.choose(choice);
    // Where the session has ended meanwhile, the menu itself says so.
    if (!stored && this.#state.view.kind === 'ready') this.#say('notSaved');
  }

  /** Says what did not work, unless the menu is out of the page by now. */
  #say(failure: 'notSaved' | 'notSignedOut') {
    if (!this.isConnected) return;
    const locale = this.#locale();
    this.#layer.still();
    this.#toast.show(ACCOUNT_MESSAGES[locale][failure], locale);
  }

  /** At the avatar a group, as the sheet a dialog. */
  #role() {
    const { sheet } = this.#layer;
    this.#pop.setAttribute('role', sheet ? 'dialog' : 'group');
    if (sheet) this.#me.setAttribute('aria-haspopup', 'dialog');
    else this.#me.removeAttribute('aria-haspopup');
  }

  readonly #applyTheme = () => {
    const theme = this.getAttribute('theme');
    const dark = theme === 'dark' || (theme !== 'light' && !!this.#scheme?.matches);
    this.#root.classList.toggle('dark', dark);
    // The system's scheme is also what is marked where the user leaves it to that.
    this.#render();
  };

  #locale(): Locale {
    const tag = this.closest('[lang]')?.getAttribute('lang') || this.ownerDocument.defaultView?.navigator.language;
    return localeOf(tag);
  }

  /** Brings the avatar and the menu up to date. */
  #render() {
    const locale = this.#locale();
    const t = ACCOUNT_MESSAGES[locale];
    const { view } = this.#state;
    const account = view.kind === 'ready' ? view.account : null;
    const name = account?.name ?? t.account;
    this.#me.classList.toggle('none', !account);
    this.#me.title = name;
    this.#who.textContent = name;
    this.#pop.lang = locale;
    this.#pop.setAttribute('aria-label', name);
    if (account) this.#fill(account);
    else {
      // Nobody in particular; while it is not known yet who it is, nothing that would only flash up.
      this.#face.replaceChildren(...(view.kind === 'loading' ? [] : [icon(document, 'user')]));
      this.#message.textContent = view.kind === 'loading' ? t.loading : view.kind === 'failed' ? t.failed : t.signedOut;
      this.#retry.label.textContent = t.retry;
      this.#signIn.label.textContent = t.signIn;
      this.#signIn.row.href = signInPath(location);
    }
    if (view.kind !== this.#shown) {
      this.#shown = view.kind;
      const focused = this.#body.contains(this.#shadow.activeElement);
      if (account) this.#body.replaceChildren(this.#card, this.#rows);
      else {
        const rows = el('div', 'rows');
        if (view.kind === 'failed') rows.append(this.#retry.row);
        if (view.kind === 'signed-out') rows.append(this.#signIn.row);
        this.#body.replaceChildren(this.#message, rows);
      }
      // What had it is gone.
      if (focused) this.#pop.focus();
    }
    this.#layer.place();
  }

  /** The menu of an account. */
  #fill(account: Account) {
    const t = ACCOUNT_MESSAGES[this.#locale()];
    const { bg, fg, soft, softFg } = avatarColors(account.color, this.#root.classList.contains('dark'));
    const colors = { '--_av': bg, '--_av-ink': fg, '--_av-soft': soft, '--_av-softfg': softFg };
    for (const [name, value] of Object.entries(colors)) this.#root.style.setProperty(name, owned(value));
    for (const face of [this.#face, this.#picture]) this.#paint(face, account);
    this.#name.replaceChildren(...whole(account.name));
    this.#email.replaceChildren(...whole(account.email));
    this.#manage.textContent = t.manage;
    this.#manage.href = account.links.account;
    this.#admin.label.textContent = t.admin;
    this.#admin.row.hidden = !account.links.admin;
    this.#admin.row.href = account.links.admin ?? '';
    this.#design.label.textContent = t.design;
    this.#themes.name(t.design, { light: t.light, dark: t.dark });
    this.#themes.mark(account.theme === 'system' ? (this.#scheme?.matches ? 'dark' : 'light') : account.theme);
    this.#language.label.textContent = t.language;
    this.#languages.name(t.language, { de: `DE ${t.german}`, en: `EN ${t.english}` });
    this.#languages.mark(account.language);
    this.#out.label.textContent = t.signOut;
  }

  /** The person's photo, or their initials without one that loads. */
  #paint(face: HTMLElement, { photo, initials }: Account) {
    if (!photo || photo === this.#broken) {
      face.textContent = initials;
      return;
    }
    if (face.querySelector('img')?.getAttribute('src') === photo) return;
    const img = document.createElement('img');
    img.alt = '';
    img.addEventListener('error', () => {
      this.#broken = photo;
      this.#render();
    });
    img.src = photo;
    face.replaceChildren(img);
  }
}

/** An element, with its class. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}

/** A text that is shown whole: an address goes on in the next line after "@", ".", "-" or "_". */
function whole(text: string): (Node | string)[] {
  const parts = text.includes('@') ? emailParts(text) : [text];
  return parts.flatMap((part, i) => {
    if (i === 0) return [part];
    const chance = el('wbr');
    chance.setAttribute('aria-hidden', 'true');
    return [chance, part];
  });
}

/** A row of the menu: its icon, its label and what stands at its end. A link or a button is all of the row. */
function row<K extends 'a' | 'button' | 'div'>(tag: K, glyph: IconName, end?: Node) {
  const row = el(tag, tag === 'div' ? 'row' : 'row go');
  if (row instanceof HTMLButtonElement) row.type = 'button';
  const label = el('span', 'label');
  row.append(icon(document, glyph), label);
  if (end) row.append(end);
  return { row, label };
}

/**
 * A choice between a few, side by side: a radio group with one tab stop, on what is marked or else on its first
 * option. The arrow keys go round, Home and End to the ends; they choose at once unless `arrowsChoose` is off. As
 * `radiogroup` of `@roedy/ui`, which the frame does not load.
 */
class Segments<T extends string> {
  readonly group = el('div', 'seg');
  readonly #options: [T, HTMLButtonElement][];

  constructor(options: Record<T, SVGElement | string>, choose: (value: T) => void, arrowsChoose = true) {
    this.group.setAttribute('role', 'radiogroup');
    this.#options = (Object.entries(options) as [T, SVGElement | string][]).map(([value, content]) => {
      const option = el('button', typeof content === 'string' ? 'code' : undefined);
      option.type = 'button';
      option.setAttribute('role', 'radio');
      option.append(content);
      option.addEventListener('click', () => choose(value));
      return [value, option];
    });
    const buttons = this.#options.map(([, option]) => option);
    this.group.append(...buttons);
    this.group.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const from = buttons.findIndex((button) => button === event.target);
      const { length } = buttons;
      const steps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: length - 1, ArrowUp: length - 1 };
      const to = event.key === 'Home' ? 0 : event.key === 'End' ? length - 1 : from + (steps[event.key] ?? NaN);
      const next = buttons[to % length];
      if (!next) return;
      // Nor do the page's own shortcuts see the key.
      event.preventDefault();
      event.stopPropagation();
      next.focus();
      if (arrowsChoose && next.getAttribute('aria-checked') !== 'true') next.click();
    });
  }

  /** The names of the group and its options; for the eye the options have their icon or code, and the name on hover. */
  name(group: string, options: Record<T, string>) {
    this.group.setAttribute('aria-label', group);
    for (const [value, option] of this.#options) {
      option.setAttribute('aria-label', options[value]);
      if (option.className) option.lang = value;
      else option.title = options[value];
    }
  }

  /** Marks what applies, if it is among the options. */
  mark(applies: string) {
    const marked = this.#options.find(([value]) => value === applies)?.[1];
    for (const [, option] of this.#options) {
      option.setAttribute('aria-checked', String(option === marked));
      option.tabIndex = option === (marked ?? this.#options[0]?.[1]) ? 0 : -1;
    }
  }
}

/**
 * A message that something did not work, at the lower edge of the window for a few seconds: the hub's own (`Toast` of
 * `@roedy/ui`, which the frame does not load). It lies above the menu, and shows without it as well.
 */
class Toast {
  readonly element = el('div', 'toast');
  readonly #text = el('span', 'text');
  /** In the top layer, as the menu is where the browser has one; else it comes after the menu in the page. */
  readonly #popover = typeof this.element.showPopover === 'function';
  /** Runs while the message shows. */
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const { element } = this;
    const tile = el('span', 'tile');
    tile.append(icon(document, 'ti-alert-triangle'));
    element.append(tile, this.#text);
    element.setAttribute('role', 'alert');
    element.part.add('toast');
    if (this.#popover) element.popover = 'manual';
    else element.hidden = true;
    // A press on it leaves the focus in the menu, and with it Escape.
    element.addEventListener('mousedown', (event) => event.preventDefault());
  }

  /** Shows `text`, in the place of what is there. */
  show(text: string, lang: string) {
    this.hide();
    const { element } = this;
    this.#timer = setTimeout(() => this.hide(), TOAST_MS);
    this.#text.textContent = text;
    element.lang = lang;
    element.style.removeProperty('animation');
    if (this.#popover) element.showPopover();
    else element.hidden = false;
  }

  hide() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!this.#popover) this.element.hidden = true;
    // Removed from the page, the browser has already hidden it.
    else if (this.element.matches(':popover-open')) this.element.hidePopover();
  }

  /** Puts it above what has opened since, without popping in once more. */
  raise() {
    if (this.#timer === undefined || !this.#popover) return;
    this.element.style.setProperty('animation', 'none');
    this.element.hidePopover();
    this.element.showPopover();
  }
}

if (!customElements.get(TAG)) customElements.define(TAG, RoedyAccountMenu);

declare global {
  interface HTMLElementTagNameMap {
    [TAG]: RoedyAccountMenu;
  }
}
