/**
 * Administration › Banner against `GET/PUT admin/banner`: the switch with status, content in English and German
 * (title, text, button label; the link for both), appearance (tone, icon), whether people may close it, its end,
 * the preview and the "Unsaved changes" bar.
 *
 * The switch applies at once: on after a check (a title in one language at least, no field errors) and a
 * confirmation, with the unsaved inputs; off without one. "Save" sends the changed fields; switched off it stays off.
 * Every change raises the banner's revision on the server, so that people who closed it see it again.
 *
 * Field errors are checked live like the server (`api::banner`): title at most 40, text 140, label 24 characters,
 * no control characters, the link `https://` with a dot in the host, the end in the future, and a title in one
 * language at least while the banner is on. A 422 from the server shows at the field until it changes. Saving or
 * turning on with one brings its language forward and jumps to the card of the field. "Closed in this browser" is the
 * notice bar's `roedy.hub.banner.closed`; "Show again" removes it.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/banner.svelte.ts`) without the deferred saving with undo (the hub's
 * toasts only inform) and the account setting of the closed banner, with texts per language and the end.
 */
import { api, failText, fieldsOf, isApiError, ui, type IconName } from '@roedy/ui';
import { CLOSED_KEY, readClosed, reopenBanner } from '../frame/notice-bar.ts';
import { TONES as BAR_TONES } from '../frame/notice-styles.ts';
import { refreshNotices } from '#lib/notices.ts';
import { lostAccess } from '#lib/access.ts';
import { fromLocalInput, INVALID, timeError, toLocalInput, type TimeError } from '#lib/datetime-input.ts';
import { Failure } from '#lib/load.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { serial } from '#lib/serial.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { trimWs } from '#lib/trim.ts';
import { hostOf } from '#lib/url.ts';

export type BnLang = 'en' | 'de';
export const BN_LANGS: readonly BnLang[] = ['en', 'de'];

export interface Texts {
  en: string;
  de: string;
}

export type Tone = 'accent' | 'soft' | 'dark' | 'warning';
export const TONES: readonly Tone[] = ['accent', 'soft', 'dark', 'warning'];

/** Response of `admin/banner`. */
export interface AdminBanner {
  on: boolean;
  title: Texts;
  text: Texts;
  link: string;
  link_label: Texts;
  tone: string;
  icon: string;
  closable: boolean;
  ends_at: string | null;
  revision: number;
}

export const BANNER0: AdminBanner = {
  on: false,
  title: { en: '', de: '' },
  text: { en: '', de: '' },
  link: '',
  link_label: { en: '', de: '' },
  tone: 'accent',
  icon: 'ti-speakerphone',
  closable: true,
  ends_at: null,
  revision: 0,
};

/** Inputs: texts per language, link, look, closable and the end as a `datetime-local` value. */
export interface BnDraft {
  title_en: string;
  title_de: string;
  text_en: string;
  text_de: string;
  link: string;
  label_en: string;
  label_de: string;
  tone: string;
  icon: string;
  closable: boolean;
  ends: string;
}
export type BnKey = keyof BnDraft;
const TEXT_KEYS = ['title_en', 'title_de', 'text_en', 'text_de', 'label_en', 'label_de'] as const;
type TextKey = (typeof TEXT_KEYS)[number];
const KEYS: readonly BnKey[] = [...TEXT_KEYS, 'link', 'tone', 'icon', 'closable', 'ends'];

const isText = (k: BnKey): k is TextKey => (TEXT_KEYS as readonly BnKey[]).includes(k);
const isLabel = (k: BnKey): boolean => k === 'label_en' || k === 'label_de';

/** The server's limits in characters. */
export const BN_MAX = { title: 40, text: 140, label: 24, link: 2048 } as const;

export type BnError = 'too_long' | 'invalid' | 'required' | TimeError;
export type BnErrors = Partial<Record<BnKey, BnError>>;

/** The banner's icons (the server's `banner::ICONS`) with their names. */
export const BN_ICONS: readonly [IconName, () => string][] = [
  ['ti-speakerphone', m.bn_icon_speakerphone],
  ['ti-info-circle', m.bn_icon_info],
  ['ti-alert-triangle', m.bn_icon_warning],
  ['ti-calendar-event', m.bn_icon_event],
  ['ti-sparkles', m.bn_icon_new],
  ['ti-tool', m.bn_icon_tool],
  ['ti-gift', m.bn_icon_gift],
  ['ti-heart', m.bn_icon_heart],
];

export const TONE_LABELS: Record<Tone, () => string> = {
  accent: m.bn_tone_accent,
  soft: m.bn_tone_soft,
  dark: m.bn_tone_dark,
  warning: m.bn_tone_warning,
};

/** Where the notice bar remembers the closed banner's revision (`apps/web/src/frame/notice-bar.ts`). */
export { CLOSED_KEY };

const CONTROL = /\p{Cc}/u;

/** The link as the server checks it: `https://` only, with a dot in the host (`hostOf`: host and port). */
export function isBannerLink(value: string): boolean {
  return /^https:\/\//i.test(value) && !/\s/.test(value) && (hostOf(value).split(':')[0] ?? '').includes('.');
}

const maxOf = (key: TextKey): number => BN_MAX[key.split('_')[0] as 'title' | 'text' | 'label'];

/** Error of a field like the server (empty is never one; whether a title is needed is checked on switching on). */
export function fieldError(key: BnKey, value: string | boolean, now = Date.now()): BnError | null {
  if (typeof value === 'boolean' || key === 'tone' || key === 'icon') return null;
  if (key === 'ends') return timeError(value, now);
  const t = trimWs(value);
  if (!t) return null;
  if (key === 'link') return Array.from(t).length > BN_MAX.link ? 'too_long' : isBannerLink(t) ? null : 'invalid';
  if (Array.from(t).length > maxOf(key as TextKey)) return 'too_long';
  return CONTROL.test(t) ? 'invalid' : null;
}

export function errorText(key: BnKey, code: BnError): string {
  if (code === 'required') return m.bn_err_title_required();
  if (code === 'past') return m.time_err_past();
  if (key === 'ends') return m.time_err_invalid();
  if (key === 'link') return code === 'too_long' ? m.bn_err_long({ max: BN_MAX.link }) : m.bn_err_link();
  if (code === 'too_long' && isText(key)) return m.bn_err_long({ max: maxOf(key) });
  return m.bn_err_invalid();
}

export function draftOf(b: AdminBanner): BnDraft {
  return {
    title_en: b.title.en,
    title_de: b.title.de,
    text_en: b.text.en,
    text_de: b.text.de,
    link: b.link,
    label_en: b.link_label.en,
    label_de: b.link_label.de,
    tone: b.tone,
    icon: b.icon,
    closable: b.closable,
    ends: toLocalInput(b.ends_at),
  };
}

/** A value as the server stores it, for comparing. */
function norm(key: BnKey, value: string | boolean): string | boolean {
  return typeof value === 'string' && key !== 'ends' ? trimWs(value) : value;
}

/** Field errors of a 422 (`title.en`, `link`, `ends_at`, `title` …); unknown fields do not count. */
export function errorsOf(error: unknown): BnErrors {
  if (!isApiError(error, 422)) return {};
  const out: BnErrors = {};
  for (const [field, detail] of Object.entries(fieldsOf(error))) {
    const code = detail.code as BnError;
    if (field === 'title' && code === 'required') {
      out.title_en = code;
      out.title_de = code;
    } else if (field === 'ends_at') out.ends = code;
    else {
      const key = field.replace('link_label', 'label').replace('.', '_') as BnKey;
      if (KEYS.includes(key)) out[key] = code;
    }
  }
  return out;
}

/** The revision closed in this browser, or in this page where storage refused it (the notice bar's). */
export function closedRevision(): number | null {
  return readClosed();
}

const queue = serial();

/** The cards with fields: how it shows (its end) and what it says. */
export type BannerSection = 'status' | 'content';

export interface BannerContext {
  /** Shows the card of a field with an error. */
  scrollTo: (section: BannerSection) => void;
}

export class BannerPage {
  status = $state<'loading' | 'ready' | 'failed'>('loading');
  readonly #failure = new Failure();
  readonly failure = $derived(this.#failure.text);
  /** "Try again" after a failed load is under way; its card stays, with the button busy. */
  retrying = $state(false);
  saved = $state.raw<AdminBanner>(BANNER0);
  base = $derived(draftOf(this.saved));
  edits = $state.raw<Partial<BnDraft>>({});
  draft = $derived<BnDraft>({ ...this.base, ...this.edits });
  /** The date field holds an incomplete entry (`validity.badInput`), which its value shows as empty. */
  endsBad = $state(false);
  /** Changed inputs, also an incomplete end; the label's count only with a link (hidden and not sent without one). */
  dirty = $derived(
    this.endsBad ||
      KEYS.some((k) => !(isLabel(k) && !trimWs(this.draft.link)) && norm(k, this.draft[k]) !== norm(k, this.base[k])),
  );
  /** The language of the content fields and the preview, once picked or typed in; until then the interface's. */
  #picked = $state<BnLang | null>(null);
  saving = $state(false);
  switching = $state(false);
  serverErrors = $state.raw<BnErrors>({});
  /** Clock for the end's check and status; set by the page. */
  now = $state(Date.now());
  /** Revision closed in this browser (the notice bar's). */
  closed = $state<number | null>(closedRevision());
  /** "Enter a title" also while the banner is off: after an attempt to switch on without one. */
  needTitle = $state(false);
  readonly #titled = $derived(!!trimWs(this.draft.title_en) || !!trimWs(this.draft.title_de));
  errors = $derived.by((): BnErrors => {
    const out: BnErrors = {};
    // Without a link the label's fields are hidden and not sent: their errors do not count either.
    const noLink = !trimWs(this.draft.link);
    for (const k of KEYS) {
      if (noLink && isLabel(k)) continue;
      // An unchanged end that passed meanwhile is the server's business (it hides the banner).
      const live = k === 'ends' && this.draft.ends === this.base.ends ? null : fieldError(k, this.draft[k], this.now);
      const code = live ?? this.serverErrors[k];
      if (code) out[k] = code;
    }
    if (this.endsBad) out.ends = 'invalid';
    // One language is enough: the error stands at the title being edited.
    if ((this.saved.on || this.needTitle) && !this.#titled) out[`title_${this.lang}`] = 'required';
    return out;
  });
  /** Languages with an error in their fields. */
  badLangs = $derived(BN_LANGS.filter((l) => TEXT_KEYS.some((k) => k.endsWith(`_${l}`) && this.errors[k])));

  #ctx: BannerContext;
  #seq = 0;
  #disposed = false;

  constructor(ctx: BannerContext) {
    this.#ctx = ctx;
  }

  /** Language of the content fields and the preview. */
  get lang(): BnLang {
    return this.#picked ?? prefs.lang;
  }

  set lang(lang: BnLang) {
    this.#picked = lang;
  }

  async load(): Promise<void> {
    const seq = ++this.#seq;
    try {
      // Behind the writes of an earlier visit of the page, so that it never shows a banner older than they set.
      const banner = await queue(() => api<AdminBanner>('GET', 'admin/banner'));
      if (seq !== this.#seq || this.#disposed) return;
      this.saved = banner;
      this.status = 'ready';
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      lostAccess(error);
      this.#failure.error = error;
      this.status = 'failed';
    }
  }

  async retry(): Promise<void> {
    if (this.retrying || this.#disposed) return;
    this.retrying = true;
    try {
      await this.load();
    } finally {
      this.retrying = false;
    }
  }

  /** An input; `bad` for the date field while its entry is incomplete (its value is empty then). */
  set<K extends BnKey>(key: K, value: BnDraft[K], bad = false): void {
    if (key === 'ends') this.endsBad = bad;
    // Whoever types a text stays in it when the interface changes its language.
    if (isText(key)) this.#picked ??= prefs.lang;
    this.edits = { ...this.edits, [key]: value };
    if (this.serverErrors[key]) {
      const rest = { ...this.serverErrors };
      delete rest[key];
      this.serverErrors = rest;
    }
  }

  discard(): void {
    if (this.saving) return;
    this.endsBad = false;
    this.edits = {};
    this.serverErrors = {};
    this.needTitle = false;
  }

  /** "Show again": the banner closed in this browser shows again. */
  unhide(): void {
    // In storage and in this page; the bars of this page fetch again (they get no `storage` event of this tab).
    reopenBanner();
    this.closed = null;
  }

  /** The changed fields as the server takes them. */
  #body(): { body: Record<string, unknown>; sent: Partial<BnDraft> } {
    const d = this.draft;
    const body: Record<string, unknown> = {};
    const sent: Partial<BnDraft> = {};
    const changed = (keys: readonly BnKey[]): boolean => keys.some((k) => norm(k, d[k]) !== norm(k, this.base[k]));
    const pair = (field: string, en: TextKey, de: TextKey) => {
      if (!changed([en, de])) return;
      body[field] = { en: trimWs(d[en]), de: trimWs(d[de]) };
      sent[en] = d[en];
      sent[de] = d[de];
    };
    pair('title', 'title_en', 'title_de');
    pair('text', 'text_en', 'text_de');
    // The label belongs to a link; without one it stays as it was.
    if (trimWs(d.link)) pair('link_label', 'label_en', 'label_de');
    if (changed(['link'])) {
      body.link = trimWs(d.link);
      sent.link = d.link;
    }
    for (const k of ['tone', 'icon', 'closable'] as const) {
      if (d[k] !== this.base[k]) {
        body[k] = d[k];
        Object.assign(sent, { [k]: d[k] });
      }
    }
    if (d.ends !== this.base.ends) {
      const ends = fromLocalInput(d.ends);
      body.ends_at = ends === INVALID ? d.ends : ends;
      sent.ends = d.ends;
    }
    return { body, sent };
  }

  /** Field errors block sending: toast, the language and card of the first one. */
  #blocked(): boolean {
    const e = this.errors;
    const first = KEYS.find((k) => e[k]);
    if (!first) return false;
    ui.toasts.error(m.bn_check());
    const bad = this.badLangs;
    if (bad.length && !bad.includes(this.lang)) this.lang = bad[0] as BnLang;
    this.#ctx.scrollTo(first === 'ends' || first === 'closable' ? 'status' : 'content');
    return true;
  }

  #adopt(banner: AdminBanner, sent: Partial<BnDraft>): void {
    this.saved = banner;
    const rest: Partial<BnDraft> = {};
    for (const k of KEYS) {
      const value = this.edits[k];
      if (value !== undefined && value !== sent[k]) Object.assign(rest, { [k]: value });
    }
    this.edits = rest;
    this.needTitle = false;
  }

  #failed(error: unknown, sent: Partial<BnDraft>): void {
    if (lostAccess(error)) return;
    const found = errorsOf(error);
    const fields: BnErrors = {};
    for (const k of KEYS) {
      // Only while the field still holds what was sent. Without a title: as after the switch, below.
      if (found[k] && found[k] !== 'required' && sent[k] !== undefined && this.draft[k] === sent[k])
        fields[k] = found[k];
    }
    // The banner went on elsewhere meanwhile, and no title was typed since.
    const untitled = found.title_en === 'required' && !this.#titled;
    if (untitled) this.needTitle = true;
    if ((Object.keys(fields).length || untitled) && !this.#disposed) {
      this.serverErrors = { ...this.serverErrors, ...fields };
      const bad = this.badLangs;
      if (bad.length && !bad.includes(this.lang)) this.lang = bad[0] as BnLang;
      this.#ctx.scrollTo(fields.ends ? 'status' : 'content');
      return;
    }
    ui.toasts.error(failText(error, m.error_act()));
  }

  async save(): Promise<void> {
    // Not while the switch runs: turning on sends the same inputs.
    if (!this.dirty || this.saving || this.switching || this.#blocked()) return;
    this.serverErrors = {};
    const { body, sent } = this.#body();
    this.saving = true;
    this.#seq++;
    try {
      const banner = await queue(() => api<AdminBanner>('PUT', 'admin/banner', body));
      refreshNotices();
      this.#adopt(banner, sent);
      ui.toasts.show(m.bn_saved());
    } catch (error) {
      this.#failed(error, sent);
    } finally {
      this.saving = false;
    }
  }

  /** The switch: off at once, on after the check and a confirmation, with the unsaved inputs. */
  toggle(): void {
    // Not while a save runs: the confirmation compares the inputs with what is saved, which the save still changes.
    if (this.switching || this.saving) return;
    if (this.saved.on) {
      void this.#switch(false);
      return;
    }
    if (!this.#titled) this.needTitle = true;
    if (this.#blocked()) return;
    ui.ask({
      title: m.bn_on_title(),
      text: this.dirty ? m.bn_on_text_save() : m.bn_on_text(),
      icon: 'ti-speakerphone',
      ok: m.bn_on_ok(),
      run: () => {
        if (!this.saving && !this.switching) void this.#switch(true);
      },
    });
  }

  async #switch(on: boolean): Promise<void> {
    const { body, sent } = on ? this.#body() : { body: {}, sent: {} };
    this.switching = true;
    this.#seq++;
    try {
      const banner = await queue(() => api<AdminBanner>('PUT', 'admin/banner', { ...body, on }));
      refreshNotices();
      this.#adopt(banner, sent);
      if (on) ui.toasts.show(m.bn_on_done(), 'ti-speakerphone');
      else ui.toasts.show(m.bn_off_done(), 'ti-eye-off');
    } catch (error) {
      this.#failed(error, sent);
    } finally {
      this.switching = false;
    }
  }

  dispose(): void {
    this.#disposed = true;
  }

  /**
   * Follows the closed revision: the notice bar on this page (`dismiss`) and other tabs (`storage`). Returns the
   * cleanup.
   */
  watchClosed(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = globalThis.window): () => void {
    const update = (event: Event) => {
      if (event instanceof StorageEvent && event.key !== null && event.key !== CLOSED_KEY) return;
      this.closed = closedRevision();
    };
    target.addEventListener('storage', update);
    target.addEventListener('dismiss', update);
    return () => {
      target.removeEventListener('storage', update);
      target.removeEventListener('dismiss', update);
    };
  }
}

/** A text of the draft in `lang`, else the other language's (as the notice bar shows it). */
export function shownText(d: BnDraft, field: 'title' | 'text' | 'label', lang: BnLang): string {
  return trimWs(d[`${field}_${lang}`]) || otherText(d, field, lang);
}

/** The other language's text: what readers of `lang` see while theirs is empty. */
export function otherText(d: BnDraft, field: 'title' | 'text' | 'label', lang: BnLang): string {
  return trimWs(d[`${field}_${lang === 'en' ? 'de' : 'en'}`]);
}

/** The tone of a stored value; unknown as the accent colour (as the notice bar does). */
export function toneOf(value: string): Tone {
  return (TONES as readonly string[]).includes(value) ? (value as Tone) : 'accent';
}

/**
 * A tone's colours as the notice bar draws them (`frame/notice-styles.ts`), with the page's own tokens in place of the
 * bar's private names: the background, the text, the fainter text of the description, the link's background.
 */
export function toneColors(tone: Tone): { bg: string; ink: string; sub: string; link: string } {
  const [bg, ink, sub, share] = BAR_TONES[tone].map((value) => value.replaceAll('--_', '--')) as [
    string,
    string,
    string,
    string,
  ];
  return { bg, ink, sub, link: `color-mix(in oklab, ${ink} ${share}, transparent)` };
}

/** The icon of a stored value; unknown as the megaphone. */
export function iconOf(value: string): IconName {
  return BN_ICONS.find(([icon]) => icon === value)?.[0] ?? 'ti-speakerphone';
}
