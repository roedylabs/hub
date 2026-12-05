/**
 * Administration › Organization against `GET/PUT admin/org`: name, support,
 * legal and source code, with the "Unsaved changes" bar with save and discard.
 *
 * The saved state has one source: `org` in `session.config` (from
 * `public/config`, the same fields). The page only keeps the inputs on top
 * and loads `admin/org` on opening. "Save" sends the changed fields right
 * away (the bar shows "Saving …"); the response becomes `org` and the hub's
 * name in `session.config` – header, logo initial and the sign-in footers
 * follow – and the toast "Changes saved" confirms it. Inputs made while the
 * request runs stay. If it fails, the draft stays with the bar.
 *
 * Field errors: the page checks live per the backend's rules (`orgError`) and
 * shows the text at the field. Saving with an error shows the toast "Please
 * check the highlighted fields", jumps to the section of the first field and
 * sends nothing. A 422 from the server (`fields.<field>` with
 * `invalid`/`too_long`) shows the same texts at the field instead of the error
 * toast until the field is changed; the page does not add `https://`.
 *
 * Requests are sequenced: a response of `admin/org` that started before a
 * save (or an earlier `load`) never overwrites the newer state; saves run one
 * after another, also across page instances (`serial`), so the session ends
 * with the state the server stored last (saves from another browser aside);
 * nothing writes page state after `dispose`.
 *
 * Security (`GET/PUT admin/org/security`): who must use multi-factor
 * authentication – nobody, administrators or everyone. A choice of its own,
 * not part of the bar: a click saves it at once ("Changes saved"); if that
 * fails, the choice before comes back with the error toast. Until the first
 * answer the choice is not shown.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/org.svelte.ts`) without the
 * deferred save with undo (the hub's toasts only inform) and the link to
 * Settings › About, which the hub does not have.
 */
import { lostAccess } from '#lib/access.ts';
import { api, failText, fieldsOf, isApiError, ui } from '@roedy/ui';
import { m } from '#lib/paraglide/messages.js';
import { serial } from '#lib/serial.ts';
import { session, type Org } from '#lib/state/session.svelte.ts';
import { trimWs } from '#lib/trim.ts';

export type OrgKey = keyof Org;
export type OrgSection = 'firm' | 'support' | 'legal' | 'source' | 'security';
/** Who must use multi-factor authentication (`admin/org/security`). */
export type MfaRequired = 'none' | 'admins' | 'all';
export const MFA_REQUIRED: readonly MfaRequired[] = ['none', 'admins', 'all'];
/** Inputs per field; `''` means "not given". */
export type OrgDraft = Record<OrgKey, string>;

export const ORG_KEYS = [
  'name',
  'website',
  'help',
  'email',
  'imprint',
  'privacy',
  'terms',
  'source',
] as const satisfies readonly OrgKey[];

export const NO_ORG: Org = {
  name: null,
  website: null,
  help: null,
  email: null,
  imprint: null,
  privacy: null,
  terms: null,
  source: null,
};

/** Reasons of a field error like `fields.<field>.code` of `PUT admin/org`. */
export type OrgError = 'invalid' | 'too_long';
export type OrgErrors = Partial<Record<OrgKey, OrgError>>;

/** Maximum lengths in characters like the backend (`MAX_NAME`, `MAX_EMAIL`, `MAX_LINK`). */
export const ORG_MAX = { name: 120, email: 254, link: 2048 } as const;

/** Control characters like Rust `char::is_control` (category Cc). */
const CONTROL = /\p{Cc}/u;
/** Whitespace like Rust `char::is_whitespace`. */
const SPACE = /\p{White_Space}/u;

function hasHost(value: string): boolean {
  try {
    return new URL(value).hostname !== '';
  } catch {
    return false;
  }
}

/**
 * Error of a field, like `org_error` in the backend (`api::organization`): the value is trimmed like Rust
 * `str::trim` (a U+0085 at the edges goes, one inside is a control character), empty is never an error; characters
 * count like Rust `chars()`. Name: over 120 characters `too_long`, control characters `invalid`. Email: over 254
 * `too_long`, `invalid` without `local@domain` at the first `@` or with whitespace, `?` or control characters.
 * Links: over 2048 `too_long`, `invalid` without `http://` or `https://`, with whitespace or control characters or
 * without a host.
 */
export function orgError(key: OrgKey, value: string): OrgError | null {
  const t = trimWs(value);
  if (!t) return null;
  const n = Array.from(t).length;
  const ctl = CONTROL.test(t);
  if (key === 'name') return n > ORG_MAX.name ? 'too_long' : ctl ? 'invalid' : null;
  if (key === 'email') {
    if (n > ORG_MAX.email) return 'too_long';
    const at = t.indexOf('@');
    return at < 1 || at === t.length - 1 || SPACE.test(t) || t.includes('?') || ctl ? 'invalid' : null;
  }
  if (n > ORG_MAX.link) return 'too_long';
  return /^https?:\/\//i.test(t) && !SPACE.test(t) && !ctl && hasHost(t) ? null : 'invalid';
}

/** Text of a field error. */
export function orgErrorText(key: OrgKey, code: OrgError): string {
  if (key === 'name') return code === 'too_long' ? m.org_err_name_long() : m.org_err_name_invalid();
  if (key === 'email') return code === 'too_long' ? m.org_err_email_long() : m.org_err_email();
  return code === 'too_long' ? m.org_err_link_long() : m.org_err_link();
}

/** Field errors from a 422 of `PUT admin/org`; unknown fields and reasons do not count. */
export function orgErrorsOf(error: unknown): OrgErrors {
  if (!isApiError(error, 422)) return {};
  const out: OrgErrors = {};
  for (const [key, detail] of Object.entries(fieldsOf(error))) {
    if ((ORG_KEYS as readonly string[]).includes(key) && (detail.code === 'invalid' || detail.code === 'too_long'))
      out[key as OrgKey] = detail.code;
  }
  return out;
}

/** Placeholder of the links; not text, hence not in `messages`. */
const URL_PH = (): string => 'https://';

interface FieldDef {
  k: OrgKey;
  label: () => string;
  desc: () => string;
  type: 'text' | 'url' | 'email';
  ph: () => string;
}

/** Fields per section (security has a choice instead). */
export const ORG_FIELDS: Record<Exclude<OrgSection, 'security'>, readonly FieldDef[]> = {
  firm: [
    { k: 'name', label: m.org_name, desc: m.org_name_desc, type: 'text', ph: m.org_name_ph },
    { k: 'website', label: m.org_website, desc: m.org_website_desc, type: 'url', ph: URL_PH },
  ],
  support: [
    { k: 'help', label: m.org_help, desc: m.org_help_desc, type: 'url', ph: URL_PH },
    { k: 'email', label: m.org_email, desc: m.org_email_desc, type: 'email', ph: m.org_email_ph },
  ],
  legal: [
    { k: 'imprint', label: m.org_imprint, desc: m.org_imprint_desc, type: 'url', ph: URL_PH },
    { k: 'privacy', label: m.org_privacy, desc: m.org_privacy_desc, type: 'url', ph: URL_PH },
    { k: 'terms', label: m.org_terms, desc: m.org_terms_desc, type: 'url', ph: URL_PH },
  ],
  source: [{ k: 'source', label: m.org_source, desc: m.org_source_desc_field, type: 'url', ph: URL_PH }],
};

/** Section tabs. */
const ORG_TABS: readonly [OrgSection, () => string][] = [
  ['firm', m.org_tab_firm],
  ['support', m.org_tab_support],
  ['legal', m.org_tab_legal],
  ['source', m.org_tab_source],
  ['security', m.org_tab_security],
];

/** Inputs from a saved organization (`null` → `''`). */
export function draftOf(org: Org): OrgDraft {
  return Object.fromEntries(ORG_KEYS.map((k) => [k, org[k] ?? ''])) as OrgDraft;
}

/** Saved form: trimmed like Rust `str::trim`, empty means `null` (like the backend). */
export function orgOf(draft: OrgDraft): Org {
  const org = { ...NO_ORG };
  for (const k of ORG_KEYS) org[k] = trimWs(draft[k]) || null;
  return org;
}

/** Section of the first field with an error in page order. */
export function firstBadSection(errors: OrgErrors): OrgSection | null {
  for (const [section] of ORG_TABS) {
    if (section !== 'security' && ORG_FIELDS[section].some((f) => errors[f.k])) return section;
  }
  return null;
}

/**
 * Takes a saved organization into `session.config`: `org` and the hub's name (`public/config` › `name`, the
 * server's `Org::hub_name`: the organization's name, otherwise "Roedy Hub"), which the header, the logo's initial
 * and the document titles read.
 */
export function applyOrg(org: Org): void {
  const config = session.config;
  if (!config) return;
  session.config = { ...config, org, name: org.name ?? m.app_name() };
}

/**
 * Saves across page instances (each opening creates a new `OrgPage`): counted when they start (a load started
 * before does not apply) and run one after another, so the server stores them in that order and each response goes
 * into the session, also after the page was left; the last one is the state stored last. (The server has no
 * revision to order saves of several browsers.)
 */
const saves = { started: 0, queue: serial() };
/** Saves of the security choice, one after another like those of the fields. */
const securitySaves = serial();

/** Label of a choice of who must use multi-factor authentication. */
export function mfaRequiredLabel(value: MfaRequired): string {
  return value === 'admins' ? m.org_mfa_admins() : value === 'all' ? m.org_mfa_all() : m.org_mfa_none();
}

export class OrgPage {
  /** Saved state: `org` of `session.config` (until the response of `admin/org` the one from `public/config`). */
  saved = $derived(session.config?.org ?? NO_ORG);
  /** Inputs on top of the saved state; fields not named show it. */
  edits = $state.raw<Partial<OrgDraft>>({});
  draft = $derived({ ...draftOf(this.saved), ...this.edits });
  dirty = $derived(ORG_KEYS.some((k) => this.draft[k] !== (this.saved[k] ?? '')));
  /** `PUT admin/org` is running ("Saving …" in the bar). */
  saving = $state(false);
  /** Errors from a 422 of the server; a field loses its error with the next input. */
  serverErrors = $state.raw<OrgErrors>({});
  /** Error per field: the check in the browser, otherwise the server's. */
  errors = $derived.by((): OrgErrors => {
    const out: OrgErrors = {};
    for (const k of ORG_KEYS) {
      const code = orgError(k, this.draft[k]) ?? this.serverErrors[k];
      if (code) out[k] = code;
    }
    return out;
  });

  /** Who must use multi-factor authentication; `null` until `admin/org/security` answered. */
  mfa = $state<MfaRequired | null>(null);

  #ctx: Pick<OrgContext, 'scrollTo'>;
  /** Counts loads and saves: a response of `admin/org` only applies if nothing started after it. */
  #seq = 0;
  /** Counts loads and changes of the security choice: only the newest decides what is shown. */
  #mfaSeq = 0;
  /** The choice the server last confirmed (loaded or saved): what a failed save brings back. */
  #mfaSaved: MfaRequired | null = null;
  #disposed = false;

  constructor(ctx: Pick<OrgContext, 'scrollTo'>) {
    this.#ctx = ctx;
  }

  /** Loads `admin/org` and the security choice; without a response the state from `public/config` stays. */
  async load(): Promise<void> {
    const seq = ++this.#seq;
    const started = saves.started;
    const before = session.config?.org;
    const request = api<Org>('GET', 'admin/org');
    void this.#loadSecurity();
    try {
      const org = await request;
      // Left, loaded again or saved in the meantime (also on another page instance): the newer state applies.
      if (seq !== this.#seq || this.#disposed || this.saving) return;
      if (saves.started !== started || session.config?.org !== before) return;
      applyOrg(org);
    } catch (error) {
      if (seq !== this.#seq || this.#disposed) return;
      // Without a session or role: reload the account, the layout then shows the sign-in or "Access denied".
      // Otherwise the state from `public/config` stays – the same details, the page has no error state.
      lostAccess(error);
    }
  }

  /**
   * `GET admin/org/security`, behind the saves still on their way (also those of a page left meanwhile), so it reads
   * what they stored; an error other than a lost session shows a toast (the choice stays hidden).
   */
  async #loadSecurity(): Promise<void> {
    const seq = ++this.#mfaSeq;
    try {
      const res = await securitySaves(() => api<{ mfa_required: MfaRequired }>('GET', 'admin/org/security'));
      if (seq !== this.#mfaSeq || this.#disposed) return;
      this.mfa = res.mfa_required;
      this.#mfaSaved = res.mfa_required;
    } catch (error) {
      if (seq !== this.#mfaSeq || this.#disposed || lostAccess(error)) return;
      ui.toasts.error(failText(error, m.org_security_failed()));
    }
  }

  /**
   * A choice under Security: shown at once and saved (`PUT admin/org/security`, one after another). "Changes saved"
   * confirms it; if the newest one fails, the choice the server last confirmed comes back with the error (several
   * failed in a row: the one before all of them).
   */
  async setMfa(value: MfaRequired): Promise<void> {
    if (this.mfa === null || value === this.mfa) return;
    const seq = ++this.#mfaSeq;
    this.mfa = value;
    try {
      await securitySaves(() => api('PUT', 'admin/org/security', { mfa_required: value }));
      this.#mfaSaved = value;
      ui.toasts.show(m.org_saved());
    } catch (error) {
      if (seq === this.#mfaSeq && !this.#disposed) this.mfa = this.#mfaSaved;
      if (!lostAccess(error)) ui.toasts.error(failText(error, m.error_act()));
    }
  }

  /** Input into a field. */
  set(key: OrgKey, value: string): void {
    this.edits = { ...this.edits, [key]: value };
    if (this.serverErrors[key]) {
      const rest = { ...this.serverErrors };
      delete rest[key];
      this.serverErrors = rest;
    }
  }

  /** "Discard" (not while saving: the bar blocks it). */
  discard(): void {
    if (this.saving) return;
    this.edits = {};
    this.serverErrors = {};
  }

  /** "Save"; with a field error only toast and jump. */
  async save(): Promise<void> {
    if (!this.dirty || this.saving) return;
    const bad = firstBadSection(this.errors);
    if (bad) {
      ui.toasts.show(m.org_check());
      this.#ctx.scrollTo(bad);
      return;
    }
    this.serverErrors = {};
    const draft = this.draft;
    const sent = this.edits;
    /**
     * The request from the inputs sent on top of the state saved when it goes out: a save still queued before it
     * (another page instance) may have changed fields this one does not touch, and they must stay.
     */
    const bodyNow = (): Partial<Org> => {
      const prev = this.saved;
      const next = orgOf({ ...draftOf(prev), ...sent });
      const out: Partial<Org> = {};
      for (const k of ORG_KEYS) if (next[k] !== prev[k]) out[k] = next[k];
      return out;
    };
    // A load still running started before this save: its response is older.
    this.#seq++;
    saves.started++;
    this.saving = true;
    try {
      // Waits for a save still running on a page left meanwhile. The session state is global: it follows the
      // server even if the page was left.
      // Only whitespace changed (also against a save that went out before): nothing to send.
      // The response goes into the session before the next save in the queue builds its request.
      await saves.queue(async () => {
        const body = bodyNow();
        if (Object.keys(body).length === 0) return;
        applyOrg(await api<Org>('PUT', 'admin/org', body));
      });
      // Inputs made during the request stay; the sent ones are saved now. Compared with what was sent, not with
      // the draft shown at submit: a queued save before this one may have changed a field this one did not send,
      // and an input back to the old value is still unsaved.
      const rest: Partial<OrgDraft> = {};
      for (const k of ORG_KEYS) {
        const value = this.edits[k];
        if (value !== undefined && value !== sent[k]) rest[k] = value;
      }
      this.edits = rest;
      ui.toasts.show(m.org_saved());
    } catch (error) {
      if (lostAccess(error)) return;
      // 422 per field: the text at the field while it shows the sent value.
      const found = orgErrorsOf(error);
      const fields: OrgErrors = {};
      for (const k of ORG_KEYS) if (found[k] && this.draft[k] === draft[k]) fields[k] = found[k];
      const first = ORG_KEYS.find((k) => fields[k]);
      if (first && !this.#disposed) {
        this.serverErrors = { ...this.serverErrors, ...fields };
        const section = firstBadSection(fields);
        if (section) this.#ctx.scrollTo(section);
        return;
      }
      // Page already left: the text would no longer reach the field, so as a toast.
      const code = first && fields[first];
      ui.toasts.error(first && code ? orgErrorText(first, code) : failText(error, m.error_act()));
    } finally {
      this.saving = false;
    }
  }

  dispose(): void {
    this.#disposed = true;
  }
}

export interface OrgField {
  k: OrgKey;
  label: string;
  desc: string;
  type: 'text' | 'url' | 'email';
  ph: string;
  value: string;
  /** Divider before the field (from the second one). */
  sep: boolean;
  /** Field not empty and invalid, or a 422 of the server: red ring, text below. */
  bad: boolean;
  /** `aria-invalid` of the field. */
  badA: 'true' | 'false';
  /** Error text below the field, empty without an error. */
  err: string;
  onChange: (value: string) => void;
}

/** Values of the page. */
export interface OrgValues {
  orgTabs: { label: string; onClick: () => void }[];
  orgFirm: OrgField[];
  orgSupport: OrgField[];
  orgLegal: OrgField[];
  orgSource: OrgField[];
  orgDirty: boolean;
  orgSaving: boolean;
  orgSave: () => void;
  orgDiscard: () => void;
}

export interface OrgContext {
  scrollTo: (section: OrgSection) => void;
}

export function orgValues(p: OrgPage, ctx: OrgContext): OrgValues {
  const errorOf = (k: OrgKey): Pick<OrgField, 'bad' | 'badA' | 'err'> => {
    const code = p.errors[k];
    return { bad: !!code, badA: code ? 'true' : 'false', err: code ? orgErrorText(k, code) : '' };
  };
  const fields = (section: Exclude<OrgSection, 'security'>): OrgField[] =>
    ORG_FIELDS[section].map((f, i) => ({
      k: f.k,
      label: f.label(),
      desc: f.desc(),
      type: f.type,
      ph: f.ph(),
      value: p.draft[f.k],
      sep: i > 0,
      ...errorOf(f.k),
      onChange: (value: string) => p.set(f.k, value),
    }));
  return {
    orgTabs: ORG_TABS.map(([section, label]) => ({ label: label(), onClick: () => ctx.scrollTo(section) })),
    orgFirm: fields('firm'),
    orgSupport: fields('support'),
    orgLegal: fields('legal'),
    orgSource: fields('source'),
    orgDirty: p.dirty,
    orgSaving: p.saving,
    orgSave: () => void p.save(),
    orgDiscard: () => p.discard(),
  };
}
