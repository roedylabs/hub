<!--
  Administration › Banner: preview, display (switch with status, closable,
  end), content in English and German (a language switch above the fields;
  the link is the same for both) and appearance (colour, icon), with the
  "Unsaved changes" bar. Flow in `#lib/admin-banner.svelte.ts`.

  The preview draws the banner as the frame's notice bar does
  (`apps/web/src/frame/notice-styles.ts`): full width, the tone's colours,
  icon, title, text, the button and the close button; a language without a
  text shows the other one's. Field errors: red ring and a text with
  `role="alert"` below the field, which names it via `aria-describedby`; a
  language with an error is marked on its switch.

  Taken over from Roedy Mail (`apps/web/src/routes/admin/banner/+page.svelte`)
  with texts per language and the end.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { DirtyBar, FirstLoad, Icon, radiogroup, ui } from '@roedy/ui';
  import {
    BN_ICONS,
    BN_LANGS,
    BN_MAX,
    BannerPage,
    TONE_LABELS,
    TONES,
    errorText,
    iconOf,
    shownText,
    toneOf,
    type BannerContext,
    type BannerSection,
    type BnKey,
    type BnLang,
  } from '#lib/admin-banner.svelte.ts';
  import { whenText } from '#lib/datetime-input.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { scrollToSection } from '#lib/sections.ts';
  import { pageOf } from '#lib/settings-nav.ts';

  let root: HTMLElement | undefined = $state();
  const ctx: BannerContext = {
    scrollTo: (section: BannerSection) => scrollToSection(root, section, ui.motion),
  };
  const p = new BannerPage(ctx);
  const uid = $props.id();
  const isMobile = $derived(ui.isMobile);
  const info = $derived(pageOf('/hub/admin/banner'));
  const d = $derived(p.draft);

  const tabs: readonly [BannerSection, () => string][] = [
    ['status', m.bn_tab_status],
    ['content', m.bn_tab_content],
    ['look', m.bn_tab_look],
  ];
  const langName = (lang: BnLang): string => (lang === 'en' ? m.bn_lang_en() : m.bn_lang_de());

  const endsAt = $derived(p.saved.ends_at ? Date.parse(p.saved.ends_at) : null);
  const ended = $derived(endsAt !== null && endsAt <= p.now);
  const hidden = $derived(p.saved.on && !ended && p.closed === p.saved.revision);
  const status = $derived(
    !p.saved.on
      ? m.bn_status_off()
      : ended && p.saved.ends_at
        ? m.bn_status_ended({ time: whenText(p.saved.ends_at) })
        : hidden
          ? m.bn_status_hidden()
          : p.saved.ends_at
            ? m.bn_status_until({ time: whenText(p.saved.ends_at) })
            : m.bn_status_on(),
  );

  const preview = $derived({
    tone: toneOf(d.tone),
    icon: iconOf(d.icon),
    title: shownText(d, 'title', p.lang),
    text: shownText(d, 'text', p.lang),
    link: d.link.trim() ? shownText(d, 'label', p.lang) || m.bn_more() : null,
    closable: d.closable,
  });

  interface Field {
    key: BnKey;
    label: string;
    hint: string;
    ph: string;
    type: 'text' | 'url';
    max: number;
  }

  const fields = $derived<Field[]>([
    {
      key: `title_${p.lang}`,
      label: m.bn_field_title(),
      hint: m.bn_field_title_hint(),
      ph: m.bn_field_title_ph(),
      type: 'text',
      max: BN_MAX.title,
    },
    {
      key: `text_${p.lang}`,
      label: m.bn_field_text(),
      hint: m.bn_field_text_hint(),
      ph: m.bn_field_text_ph(),
      type: 'text',
      max: BN_MAX.text,
    },
    {
      key: 'link',
      label: m.bn_field_link(),
      hint: m.bn_field_link_hint(),
      ph: 'https://',
      type: 'url',
      max: BN_MAX.link,
    },
    ...(d.link.trim()
      ? [
          {
            key: `label_${p.lang}` as BnKey,
            label: m.bn_field_label(),
            hint: m.bn_field_label_hint(),
            ph: m.bn_more(),
            type: 'text' as const,
            max: BN_MAX.label,
          },
        ]
      : []),
  ]);

  const errId = (key: BnKey): string => `${uid}-${key}-err`;

  onMount(() => {
    void p.load();
    const clock = setInterval(() => (p.now = Date.now()), 30_000);
    const unwatch = p.watchClosed();
    return () => {
      clearInterval(clock);
      unwatch();
      p.dispose();
    };
  });
</script>

{#snippet fieldError(key: BnKey)}
  {@const code = p.errors[key]}
  {#if code}<div role="alert" id={errId(key)} class="field-error">
      <Icon name="ti-alert-circle" />{errorText(key, code)}
    </div>{/if}
{/snippet}

{#snippet toggle(on: boolean, labelId: string, descId: string, onClick: () => void, busy = false)}
  <button
    type="button"
    role="switch"
    class="switch"
    class:on
    aria-checked={on}
    aria-labelledby={labelId}
    aria-describedby={descId}
    aria-busy={busy}
    onclick={onClick}
  >
    <span class="knob"></span>
  </button>
{/snippet}

<div bind:this={root} class="page" class:mobile={isMobile}>
  {#if !isMobile}
    <h1 class="title">{info?.label}</h1>
    <p class="lead">{info?.desc}</p>
  {:else}
    <h1 class="m-title">{info?.label}</h1>
    <p class="m-lead">{info?.desc}</p>
  {/if}

  <FirstLoad
    status={p.status}
    slow={p.loading.slow}
    title={m.bn_load_failed()}
    text={p.failure}
    onRetry={() => void p.retry()}
    {isMobile}
  >
    <div class="tabs no-scrollbar">
      {#each tabs as [key, label] (key)}
        <button type="button" class="tab" onclick={() => ctx.scrollTo(key)}>{label()}</button>
      {/each}
    </div>

    <div class="preview" role="group" aria-label={m.bn_preview()} lang={p.lang}>
      <div class="bar tone-{preview.tone}" class:closable={preview.closable}>
        <span class="glyph"><Icon name={preview.icon} /></span>
        <p class="body">
          <strong class:faded={!preview.title}>{preview.title || m.bn_prev_title()}</strong>
          {#if preview.text}<span class="sub">{preview.text}</span>{/if}
        </p>
        {#if preview.link}<span class="act">{preview.link}<Icon name="ti-external-link" /></span>{/if}
        {#if preview.closable}<span class="close"><Icon name="ti-x" /></span>{/if}
      </div>
    </div>

    <section data-sec="status" class="sec">
      <h2 class="sec-title">{m.bn_tab_status()}</h2>
      <p class="sec-desc">{m.bn_status_desc()}</p>
      <div class="box">
        <div class="mode-row">
          <span class="tile" class:active={p.saved.on && !ended}><Icon name="ti-speakerphone" /></span>
          <div class="row-text">
            <div class="row-label" id="{uid}-show">{m.bn_show()}</div>
            <div class="row-desc" id="{uid}-status">{status}</div>
          </div>
          {#if hidden}
            <button type="button" class="ghost" onclick={() => p.unhide()}>{m.bn_unhide()}</button>
          {/if}
          {@render toggle(p.saved.on, `${uid}-show`, `${uid}-status`, () => p.toggle(), p.switching)}
        </div>
        <div class="sep"></div>
        <div class="mode-row plain">
          <div class="row-text">
            <div class="row-label" id="{uid}-closable">{m.bn_closable()}</div>
            <div class="row-desc" id="{uid}-closable-desc">{m.bn_closable_desc()}</div>
          </div>
          {@render toggle(d.closable, `${uid}-closable`, `${uid}-closable-desc`, () => p.set('closable', !d.closable))}
        </div>
        <div class="sep"></div>
        <div class="row">
          <div class="row-text">
            <label class="row-label" for="{uid}-ends">{m.bn_ends()}</label>
            <div class="row-desc">{m.bn_ends_desc()}</div>
          </div>
          <div class="when">
            <input
              id="{uid}-ends"
              type="datetime-local"
              value={d.ends}
              class:bad={!!p.errors.ends}
              aria-invalid={p.errors.ends ? 'true' : 'false'}
              aria-describedby={p.errors.ends ? errId('ends') : undefined}
              oninput={(e) => p.set('ends', e.currentTarget.value)}
            />
            {#if d.ends}
              <button
                type="button"
                class="clear"
                aria-label={m.bn_ends_clear_label()}
                onclick={() => p.set('ends', '')}
              >
                <Icon name="ti-x" />
              </button>
            {/if}
          </div>
        </div>
        {@render fieldError('ends')}
      </div>
    </section>

    <section data-sec="content" class="sec">
      <h2 class="sec-title">{m.bn_tab_content()}</h2>
      <p class="sec-desc">{m.bn_content_desc()}</p>
      <div role="radiogroup" use:radiogroup aria-label={m.bn_lang()} class="seg langs">
        {#each BN_LANGS as lang (lang)}
          {@const bad = p.badLangs.includes(lang)}
          <button
            type="button"
            role="radio"
            aria-checked={p.lang === lang}
            class:on={p.lang === lang}
            onclick={() => (p.lang = lang)}
          >
            {langName(lang)}{#if bad}<span class="dot" aria-hidden="true"></span><span class="sr-only">
                ({m.bn_lang_attention()})
              </span>{/if}
          </button>
        {/each}
      </div>
      <div class="box">
        {#each fields as f, i (f.key)}
          {@const code = p.errors[f.key]}
          {#if i > 0}<div class="sep"></div>{/if}
          <div class="row">
            <div class="row-text">
              <label class="row-label" for="{uid}-{f.key}">{f.label}</label>
              <div class="row-desc">{f.hint}</div>
            </div>
            <input
              id="{uid}-{f.key}"
              type={f.type}
              class="text-in"
              lang={f.key === 'link' ? undefined : p.lang}
              value={d[f.key] as string}
              placeholder={f.ph}
              class:bad={!!code}
              aria-invalid={code ? 'true' : 'false'}
              aria-describedby={code ? errId(f.key) : undefined}
              oninput={(e) => p.set(f.key, e.currentTarget.value)}
            />
          </div>
          {@render fieldError(f.key)}
        {/each}
      </div>
    </section>

    <section data-sec="look" class="sec">
      <h2 class="sec-title">{m.bn_tab_look()}</h2>
      <p class="sec-desc">{m.bn_look_desc()}</p>
      <div class="box">
        <div class="pick">
          <div class="row-label">{m.bn_color()}</div>
          <div role="radiogroup" use:radiogroup aria-label={m.bn_color()} class="tones">
            {#each TONES as tone (tone)}
              <button
                type="button"
                role="radio"
                aria-checked={toneOf(d.tone) === tone}
                class="tone tone-{tone}"
                class:on={toneOf(d.tone) === tone}
                onclick={() => p.set('tone', tone)}
              >
                <span class="swatch"><Icon name={toneOf(d.tone) === tone ? 'ti-check' : 'ti-speakerphone'} /></span>
                <span class="tone-label">{TONE_LABELS[tone]()}</span>
              </button>
            {/each}
          </div>
        </div>
        <div class="sep"></div>
        <div class="pick">
          <div class="row-label">{m.bn_symbol()}</div>
          <div role="radiogroup" use:radiogroup aria-label={m.bn_symbol()} class="syms">
            {#each BN_ICONS as [icon, label] (icon)}
              <button
                type="button"
                role="radio"
                aria-checked={iconOf(d.icon) === icon}
                aria-label={label()}
                title={label()}
                class="sym"
                class:on={iconOf(d.icon) === icon}
                onclick={() => p.set('icon', icon)}
              >
                <Icon name={icon} />
              </button>
            {/each}
          </div>
        </div>
      </div>
    </section>

    {#if p.dirty}
      <DirtyBar
        {...p.saved.on ? { text: m.bn_unsaved_on() } : {}}
        onDiscard={() => p.discard()}
        onSave={() => void p.save()}
        {isMobile}
        saving={p.saving}
      />
    {/if}
  </FirstLoad>
</div>

<style>
  .title {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 40px;
    line-height: 1.1;
  }

  .lead {
    margin: 10px 0 0;
    color: var(--mfg);
    font-size: 16px;
  }

  .m-title {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 32px;
    line-height: 1.1;
  }

  .m-lead {
    margin: 8px 0 0;
    font-size: 15px;
    line-height: 1.5;
    color: var(--mfg);
  }

  .tabs {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 22px;
  }

  .mobile .tabs {
    flex-wrap: nowrap;
    margin: 20px -18px 0;
    padding: 0 18px;
    overflow-x: auto;
  }

  .tab {
    height: 40px;
    padding: 0 18px;
    border-radius: 9999px;
    background: var(--surface2);
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    transition: background-color var(--dur, 220ms);
  }

  .tab:hover {
    background: var(--sunken);
  }

  .mobile .tab {
    height: 38px;
    flex-shrink: 0;
    padding: 0 16px;
    font-size: 13.5px;
  }

  /* Preview: the notice bar's look (`frame/notice-styles.ts`) */
  .preview {
    margin-top: 28px;
    overflow: hidden;
    border-radius: 22px;
    background: var(--cnv);
    box-shadow: var(--sh1);
  }

  .bar {
    --n-bg: var(--acc);
    --n-ink: var(--accink);
    --n-sub: color-mix(in oklab, var(--accink) 78%, var(--acc));
    position: relative;
    min-height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 6px 16px;
    background: var(--n-bg);
    color: var(--n-ink);
    font-size: 13.5px;
    line-height: 1.35;
  }

  .bar.tone-soft {
    --n-bg: var(--accsoft);
    --n-ink: var(--fg);
    --n-sub: color-mix(in oklab, var(--fg) 76%, var(--accsoft));
  }

  .bar.tone-dark {
    --n-bg: var(--ink);
    --n-ink: var(--inkfg);
    --n-sub: color-mix(in oklab, var(--inkfg) 72%, var(--ink));
  }

  .bar.tone-warning {
    --n-bg: var(--danger);
    --n-ink: var(--surface);
    --n-sub: color-mix(in oklab, var(--surface) 92%, var(--danger));
  }

  .bar.closable {
    padding-right: 44px;
  }

  .mobile .bar {
    justify-content: flex-start;
    padding: 8px 8px 8px 14px;
  }

  .glyph {
    display: grid;
    flex-shrink: 0;
    font-size: 16px;
  }

  .body {
    min-width: 0;
    margin: 0;
    text-align: center;
    overflow-wrap: anywhere;
  }

  .mobile .body {
    flex: 1;
    text-align: left;
  }

  .body strong {
    font-weight: 800;
  }

  /* The placeholder of an empty title: set apart without losing contrast */
  .faded {
    font-style: italic;
  }

  .sub {
    margin-left: 0.3em;
    font-weight: 600;
    color: var(--n-sub);
  }

  .mobile .sub {
    display: block;
    margin-left: 0;
  }

  .act {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 12px;
    border-radius: 9999px;
    background: color-mix(in oklab, var(--n-ink) 10%, transparent);
    font-size: 12.5px;
    font-weight: 800;
    white-space: nowrap;
  }

  /* Narrow: a long label wraps within its share of the row, as in the notice bar */
  .mobile .act {
    flex-shrink: 1;
    max-width: 40%;
    height: auto;
    min-height: 28px;
    padding: 4px 12px;
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: center;
  }

  .close {
    position: absolute;
    right: 8px;
    top: 50%;
    width: 28px;
    height: 28px;
    margin-top: -14px;
    display: grid;
    place-items: center;
    font-size: 15px;
  }

  .mobile .bar.closable {
    padding-right: 8px;
  }

  .mobile .close {
    position: static;
    margin: 0;
    flex-shrink: 0;
  }

  /* Sections */
  .sec {
    margin-top: 40px;
  }

  .mobile .sec {
    margin-top: 32px;
  }

  .sec-title {
    margin: 0;
    font-family: var(--font-serif);
    font-weight: 400;
    font-size: 24px;
  }

  .mobile .sec-title {
    font-size: 22px;
  }

  .sec-desc {
    margin: 6px 0 0;
    font-size: 14.5px;
    color: var(--mfg);
  }

  .box {
    margin-top: 18px;
    border-radius: 26px;
    background: var(--surface2);
    padding: 6px;
  }

  .mobile .box {
    margin-top: 16px;
    border-radius: 24px;
    padding: 4px;
  }

  .sep {
    height: 1px;
    background: var(--bd);
    margin: 0 18px;
  }

  .mobile .sep {
    margin: 0 14px;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px 24px;
    padding: 16px 18px;
    flex-wrap: wrap;
  }

  .mobile .row {
    display: block;
    padding: 14px 14px 12px;
  }

  .row-text {
    flex: 1 1 200px;
    min-width: 0;
  }

  .mode-row .row-text {
    flex: 1;
  }

  .row-label {
    display: block;
    font-size: 15.5px;
    font-weight: 700;
  }

  .mobile .row-label {
    font-size: 15px;
  }

  .row-desc {
    margin-top: 3px;
    font-size: 14px;
    line-height: 1.45;
    color: var(--mfg);
  }

  .mobile .row-desc {
    margin-top: 2px;
    font-size: 13.5px;
  }

  .mode-row {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 18px 10px 10px;
  }

  .mode-row.plain {
    padding: 16px 18px;
  }

  .mobile .mode-row {
    gap: 12px;
    padding: 10px 12px 10px 10px;
  }

  .mobile .mode-row.plain {
    padding: 14px;
  }

  .tile {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    border-radius: 15px;
    background: var(--surface);
    color: var(--fg);
    box-shadow: var(--sh1);
    display: grid;
    place-items: center;
    font-size: 21px;
    transition:
      background-color var(--dur, 220ms),
      transform var(--dur, 220ms) cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .tile.active {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
  }

  .ghost {
    height: 36px;
    flex-shrink: 0;
    padding: 0 14px;
    border-radius: 9999px;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .ghost:hover {
    background: var(--hov);
    color: var(--fg);
  }

  .switch {
    width: 52px;
    height: 32px;
    border-radius: 9999px;
    background: var(--sunken);
    position: relative;
    flex-shrink: 0;
    transition: background-color var(--dur, 220ms);
  }

  .switch.on {
    background: var(--acc);
  }

  .switch[aria-busy='true'] {
    cursor: progress;
  }

  .knob {
    position: absolute;
    top: 4px;
    left: 4px;
    width: 24px;
    height: 24px;
    border-radius: 9999px;
    /* fixed values (switch) */
    background: #fff;
    box-shadow: 0 2px 4px rgba(60, 35, 10, 0.25);
    transition: transform var(--dur, 220ms) cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  .switch.on .knob {
    transform: translateX(20px);
  }

  /* Fields */
  .when {
    flex: 0 1 300px;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .mobile .when {
    margin-top: 12px;
  }

  input {
    flex: 1;
    min-width: 0;
    height: 44px;
    padding: 0 18px;
    border: 0;
    border-radius: 9999px;
    background: var(--surface);
    color: inherit;
    box-shadow: var(--sh1);
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    outline: none;
    transition: box-shadow var(--dur, 220ms);
  }

  .text-in {
    flex: 0 1 320px;
    width: 100%;
  }

  .mobile input {
    display: block;
    width: 100%;
    height: 46px;
    font-size: 16px;
  }

  .mobile .text-in {
    margin-top: 12px;
  }

  input.bad {
    box-shadow: 0 0 0 2px var(--danger);
  }

  input:focus-visible {
    box-shadow: 0 0 0 3px var(--acc);
  }

  .clear {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 18px;
  }

  .clear:hover {
    background: var(--hov);
    color: var(--fg);
  }

  .field-error {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 0 18px 14px;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.4;
    text-align: right;
    color: var(--danger);
  }

  .mobile .field-error {
    justify-content: flex-start;
    padding: 0 14px 12px;
    font-size: 13.5px;
    text-align: left;
  }

  .field-error :global(svg) {
    flex-shrink: 0;
    font-size: 18px;
  }

  /* Language of the content */
  .seg {
    display: inline-flex;
    gap: 2px;
    margin-top: 16px;
    padding: 4px;
    border-radius: 9999px;
    background: var(--sunken);
  }

  .seg button {
    position: relative;
    height: 36px;
    padding: 0 16px;
    border-radius: 9999px;
    color: var(--mfg);
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  .seg button:hover,
  .seg button.on {
    color: var(--fg);
  }

  .seg button.on {
    background: var(--surface);
    box-shadow: var(--sh1);
  }

  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-left: 6px;
    border-radius: 9999px;
    background: var(--danger);
    vertical-align: middle;
  }

  /* Appearance */
  .pick {
    padding: 16px 18px 18px;
  }

  .mobile .pick {
    padding: 14px;
  }

  .tones {
    margin-top: 14px;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    gap: 10px;
  }

  .tone {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 10px 6px;
    border-radius: 18px;
    transition: background-color var(--dur, 220ms);
  }

  .tone:hover {
    background: var(--hov);
  }

  .swatch {
    width: 100%;
    height: 40px;
    border-radius: 12px;
    display: grid;
    place-items: center;
    background: var(--n-bg);
    color: var(--n-ink);
    font-size: 18px;
    box-shadow: var(--sh1);
  }

  .tone-accent {
    --n-bg: var(--acc);
    --n-ink: var(--accink);
  }

  .tone-soft {
    --n-bg: var(--accsoft);
    --n-ink: var(--fg);
  }

  .tone-dark {
    --n-bg: var(--ink);
    --n-ink: var(--inkfg);
  }

  .tone-warning {
    --n-bg: var(--danger);
    --n-ink: var(--surface);
  }

  .tone.on .swatch {
    box-shadow:
      0 0 0 2px var(--surface2),
      0 0 0 4px var(--fg);
  }

  .tone-label {
    font-size: 13.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .tone.on .tone-label {
    color: var(--fg);
  }

  .syms {
    margin-top: 14px;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(52px, 1fr));
    gap: 8px;
  }

  .sym {
    height: 52px;
    border-radius: 18px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 24px;
    transition:
      background-color var(--dur, 220ms),
      box-shadow var(--dur, 220ms);
  }

  .sym:hover {
    background: var(--hov);
    color: var(--fg);
  }

  .sym.on {
    background: var(--surface);
    color: var(--fg);
    box-shadow:
      var(--sh1),
      0 0 0 2px var(--fg);
  }
</style>
