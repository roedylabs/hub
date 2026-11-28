<!--
  Administration › Maintenance: maintenance mode (switch with status, the
  notice in English and German, the expected end) and the storage of the
  hub's database with "Compact". Flow in `#lib/admin-maintenance.svelte.ts`.

  - Until the first response only the header, after a short time the
    skeleton; on failure the card with "Try again" (`FirstLoad`).
  - Notice and end are saved with the "Unsaved changes" bar; the switch
    applies at once (on after a confirmation, taking unsaved inputs along).
  - Field errors: red ring and a text with `role="alert"` below the field,
    which names it via `aria-describedby`.

  Taken over from Roedy Mail (`apps/web/src/routes/admin/maintenance/+page.svelte`)
  without the backups, with the notice per language and the expected end.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { ago, DirtyBar, FirstLoad, Icon, ui } from '@roedy/ui';
  import { MaintenancePage, MT_LANGS, messageErrorText, sizeText, type MtLang } from '#lib/admin-maintenance.svelte.ts';
  import { timeErrorText, whenText } from '#lib/datetime-input.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { scrollToSection } from '#lib/sections.ts';
  import { pageOf } from '#lib/settings-nav.ts';

  const p = new MaintenancePage();
  const uid = $props.id();
  let root: HTMLElement | undefined = $state();
  const isMobile = $derived(ui.isMobile);
  const info = $derived(pageOf('/admin/maintenance'));

  const tabs = $derived([
    { key: 'mode', label: m.mt_tab_mode() },
    { key: 'storage', label: m.mt_tab_storage() },
  ]);
  const msgLabel = (lang: MtLang): string => (lang === 'en' ? m.mt_msg_en() : m.mt_msg_de());
  const status = $derived(
    p.saved.on && p.saved.since ? m.mt_status_on({ time: whenText(p.saved.since) }) : m.mt_status_off(),
  );
  const compacted = $derived(
    p.storage?.compacted_at ? m.mt_st_last({ ago: ago(Date.parse(p.storage.compacted_at), p.now) }) : m.mt_st_never(),
  );

  onMount(() => {
    void p.load();
    const clock = setInterval(() => (p.now = Date.now()), 30_000);
    return () => {
      clearInterval(clock);
      p.dispose();
    };
  });
</script>

{#snippet fieldError(id: string, text: string)}
  <div role="alert" {id} class="field-error"><Icon name="ti-alert-circle" />{text}</div>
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
    title={m.mt_load_failed()}
    text={p.failure}
    onRetry={() => void p.retry()}
    {isMobile}
  >
    <div class="tabs no-scrollbar">
      {#each tabs as t (t.key)}
        <button type="button" class="tab" onclick={() => scrollToSection(root, t.key, ui.motion)}>{t.label}</button>
      {/each}
    </div>

    <section data-sec="mode" class="sec first">
      <h2 class="sec-title">{m.mt_tab_mode()}</h2>
      <p class="sec-desc">{m.mt_mode_desc()}</p>
      <div class="box">
        <div class="mode-row">
          <span class="tile" class:active={p.saved.on}><Icon name="ti-tool" /></span>
          <div class="row-text">
            <div class="row-label" id="{uid}-mode">{m.mt_tab_mode()}</div>
            <div class="row-desc" id="{uid}-status">{status}</div>
          </div>
          <button
            type="button"
            role="switch"
            class="switch"
            class:on={p.saved.on}
            aria-checked={p.saved.on}
            aria-labelledby="{uid}-mode"
            aria-describedby="{uid}-status"
            aria-busy={p.switching}
            onclick={() => p.toggle()}
          >
            <span class="knob"></span>
          </button>
        </div>
        <div class="sep"></div>
        <div class="msg">
          <div class="row-label">{m.mt_msg_title()}</div>
          <div class="row-desc">{m.mt_msg_desc()}</div>
          {#each MT_LANGS as lang (lang)}
            {@const err = p.errors[lang]}
            {@const id = `${uid}-msg-${lang}`}
            <div class="msg-field">
              <div class="msg-head">
                <label for={id} class="msg-label">{msgLabel(lang)}</label>
                {#if p.draft[lang]}
                  <button
                    type="button"
                    class="reset"
                    aria-label={m.mt_msg_reset_label({ field: msgLabel(lang) })}
                    onclick={() => {
                      p.set(lang, '');
                      // The button goes with the text: the field takes the focus.
                      document.getElementById(id)?.focus();
                    }}
                  >
                    {m.mt_msg_reset()}
                  </button>
                {/if}
              </div>
              <textarea
                {id}
                rows={3}
                placeholder={m.mt_msg_ph()}
                value={p.draft[lang]}
                class:bad={!!err}
                aria-invalid={err ? 'true' : 'false'}
                aria-describedby={err ? `${id}-err` : undefined}
                oninput={(e) => p.set(lang, e.currentTarget.value)}></textarea>
              {#if err}{@render fieldError(`${id}-err`, messageErrorText(err))}{/if}
            </div>
          {/each}
        </div>
        <div class="sep"></div>
        <div class="row">
          <div class="row-text">
            <label class="row-label" for="{uid}-until">{m.mt_until_title()}</label>
            <div class="row-desc">{p.saved.on ? m.mt_until_desc() : m.mt_until_desc_off()}</div>
          </div>
          <div class="when">
            <input
              id="{uid}-until"
              type="datetime-local"
              value={p.draft.until}
              class:bad={!!p.errors.until}
              aria-invalid={p.errors.until ? 'true' : 'false'}
              aria-describedby={p.errors.until ? `${uid}-until-err` : undefined}
              oninput={(e) => p.set('until', e.currentTarget.value, e.currentTarget.validity.badInput)}
            />
            {#if p.draft.until}
              <button
                type="button"
                class="clear"
                aria-label={m.mt_until_clear_label()}
                onclick={() => {
                  p.set('until', '');
                  document.getElementById(`${uid}-until`)?.focus();
                }}
              >
                <Icon name="ti-x" />
              </button>
            {/if}
          </div>
        </div>
        {#if p.errors.until}{@render fieldError(`${uid}-until-err`, timeErrorText(p.errors.until))}{/if}
      </div>
    </section>

    <section data-sec="storage" class="sec">
      <h2 class="sec-title">{m.mt_tab_storage()}</h2>
      <p class="sec-desc">{m.mt_st_desc()}</p>
      <div class="box">
        <div class="st-row">
          <span class="tile st"><Icon name="ti-database" /></span>
          <span class="item-text">
            <span class="item-title">{m.mt_st_db()}</span>
            <span class="item-sub">{m.mt_st_db_sub()}</span>
          </span>
          <span class="st-size">{p.storage ? sizeText(p.storage.database) : '–'}</span>
        </div>
        <div class="sep"></div>
        <div class="st-row">
          <span class="tile st"><Icon name="ti-arrows-minimize" /></span>
          <span class="item-text">
            <span class="item-title">{m.mt_st_free()}</span>
            <span class="item-sub">{m.mt_st_free_sub()}</span>
          </span>
          <span class="st-size">{p.storage ? sizeText(p.storage.free) : '–'}</span>
        </div>
        <div class="sep"></div>
        <div class="row compact-row">
          <div class="row-text">
            <div class="row-label">{m.mt_st_compact()}</div>
            <div class="row-desc">{m.mt_st_compact_desc()} {compacted}</div>
          </div>
          <button
            type="button"
            class="compact"
            class:busy={p.compacting}
            aria-disabled={p.compacting}
            aria-busy={p.compacting}
            onclick={() => p.compact()}
          >
            <span class="busy-icon" class:spin={p.compacting}>
              <Icon name={p.compacting ? 'ti-loader-2' : 'ti-arrows-minimize'} />
            </span>{p.compacting ? m.mt_busy() : m.mt_st_compact()}
          </button>
        </div>
      </div>
    </section>

    {#if p.dirty}
      <DirtyBar
        onDiscard={() => {
          p.discard();
          // An incomplete entry keeps the value `""`, which Svelte then does not write again: reset the field itself.
          const field = document.getElementById(`${uid}-until`);
          if (field instanceof HTMLInputElement) field.value = p.draft.until;
        }}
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

  /* Section tabs */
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

  /* Sections */
  .sec {
    margin-top: 44px;
  }

  .sec.first {
    margin-top: 36px;
  }

  .mobile .sec {
    margin-top: 34px;
  }

  .mobile .sec.first {
    margin-top: 28px;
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

  .mobile .sec-desc {
    margin-top: 5px;
    font-size: 14px;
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
    flex: 1 1 220px;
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

  /* Tile of a row */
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

  .tile.st {
    font-size: 20px;
  }

  .mobile .tile {
    width: 42px;
    height: 42px;
    border-radius: 14px;
    font-size: 20px;
  }

  /* Maintenance mode */
  .mode-row {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 18px 10px 10px;
  }

  .mobile .mode-row {
    gap: 12px;
    padding: 10px 12px 10px 10px;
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

  .msg {
    padding: 16px 18px 18px;
  }

  .mobile .msg {
    padding: 14px 14px 12px;
  }

  .msg-field {
    margin-top: 16px;
  }

  .msg-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12px;
    min-height: 34px;
  }

  .msg-label {
    font-size: 14.5px;
    font-weight: 700;
  }

  .reset {
    height: 34px;
    flex-shrink: 0;
    padding: 0 12px;
    border-radius: 9999px;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--mfg);
  }

  .reset:hover {
    background: var(--hov);
    color: var(--fg);
  }

  textarea {
    display: block;
    width: 100%;
    margin-top: 8px;
    padding: 14px 18px;
    border: 0;
    border-radius: 20px;
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 14.5px;
    font-weight: 600;
    line-height: 1.5;
    resize: vertical;
    outline: none;
    transition: box-shadow var(--dur, 220ms);
  }

  .mobile textarea {
    padding: 14px 16px;
    font-size: 16px;
  }

  /* Expected end */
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

  .mobile input {
    height: 46px;
    font-size: 16px;
  }

  textarea.bad,
  input.bad {
    box-shadow: 0 0 0 2px var(--danger);
  }

  textarea:focus-visible,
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
    padding: 8px 18px 14px;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.4;
    text-align: right;
    color: var(--danger);
  }

  .msg .field-error {
    justify-content: flex-start;
    padding: 8px 0 0;
    text-align: left;
  }

  .mobile .field-error {
    justify-content: flex-start;
    padding: 4px 14px 12px;
    font-size: 13.5px;
    text-align: left;
  }

  .field-error :global(svg) {
    flex-shrink: 0;
    font-size: 18px;
  }

  /* Storage */
  .st-row {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 18px 10px 10px;
  }

  .mobile .st-row {
    gap: 12px;
    padding: 8px 14px 8px 10px;
  }

  .item-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .item-title {
    font-size: 15.5px;
    font-weight: 700;
  }

  .item-sub {
    font-size: 13.5px;
    color: var(--mfg);
  }

  .st-size {
    flex-shrink: 0;
    font-size: 15px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }

  .compact-row .row-text {
    flex-basis: 260px;
  }

  .compact {
    height: 42px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 9px;
    padding: 0 18px 0 14px;
    border-radius: 9999px;
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
  }

  .compact.busy {
    cursor: progress;
  }

  .mobile .compact {
    width: 100%;
    height: 46px;
    margin-top: 12px;
    padding: 0;
    font-size: 15px;
  }

  .busy-icon {
    display: grid;
    font-size: 18px;
  }

  .busy-icon.spin {
    animation: snSpin 900ms linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .busy-icon.spin {
      animation: none;
    }
  }
</style>
