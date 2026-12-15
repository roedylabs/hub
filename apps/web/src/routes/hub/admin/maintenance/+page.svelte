<!--
  Administration › Maintenance: maintenance mode (switch with status, the
  notice in English and German, the expected end), the backups of the hub's
  database with their schedule, and the storage of the database with
  "Compact". Flow in `#lib/admin-maintenance.svelte.ts`.

  - Until the first response only the header, after a short time the
    skeleton; on failure the card with "Try again" (`FirstLoad`).
  - Notice and end are saved with the "Unsaved changes" bar; the switch
    applies at once (on after a confirmation, taking unsaved inputs along).
  - Field errors: red ring and a text with `role="alert"` below the field,
    which names it via `aria-describedby`.
  - **Download** is a link with `download`: the browser downloads with the
    session's cookie. On mobile the row has no download button, "Restore"
    is an icon there.
  - **Restore** only in maintenance mode: until then it is locked
    (`aria-disabled`, on the desktop with a tooltip), and a notice above the
    list offers to turn maintenance mode on.

  Taken over from Roedy Mail (`apps/web/src/routes/admin/maintenance/+page.svelte`)
  with the notice per language and the expected end, without the older
  backups.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { ago, DirtyBar, FirstLoad, Icon, tooltip, ui, type IconName } from '@roedy/ui';
  import {
    BK_EVERY,
    BK_KEEP,
    downloadHref,
    MaintenancePage,
    MT_LANGS,
    messageErrorText,
    sizeText,
    type BkEvery,
    type MtLang,
  } from '#lib/admin-maintenance.svelte.ts';
  import { timeErrorText, whenText } from '#lib/datetime-input.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { scrollToSection } from '#lib/sections.ts';
  import { pageOf } from '#lib/settings-nav.ts';

  const p = new MaintenancePage();
  const uid = $props.id();
  let root: HTMLElement | undefined = $state();
  const isMobile = $derived(ui.isMobile);
  const info = $derived(pageOf('/hub/admin/maintenance'));

  const tabs = $derived([
    { key: 'mode', label: m.mt_tab_mode() },
    { key: 'backups', label: m.mt_tab_backups() },
    { key: 'storage', label: m.mt_tab_storage() },
  ]);
  const everyLabel = (every: BkEvery): string => (every === 'daily' ? m.mt_bk_daily() : m.mt_bk_weekly());
  const schedule = $derived(p.backupsView);
  const lastBackup = $derived(p.backups[0]);
  const backupSum = $derived(
    lastBackup ? m.mt_bk_last({ ago: ago(Date.parse(lastBackup.at), p.now) }) : m.mt_bk_none_yet(),
  );
  const nextBackup = $derived(
    schedule?.auto && schedule.next_at ? m.mt_bk_next({ when: whenText(schedule.next_at) }) : m.mt_bk_off(),
  );
  const backupsUsage = $derived.by(() => {
    const count = p.storage?.backups?.count ?? 0;
    if (count === 0) return m.mt_st_backups_none();
    return count === 1 ? m.mt_st_backups_one() : m.mt_st_backups_many({ n: count });
  });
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

<!-- A button with "Running …" while `busy`. -->
{#snippet busyContent(busy: boolean, icon: IconName, label: string)}
  <span class="busy-icon" class:spin={busy}><Icon name={busy ? 'ti-loader-2' : icon} /></span>{busy
    ? m.mt_busy()
    : label}
{/snippet}

{#snippet backupButton()}
  <button
    type="button"
    class="now"
    class:busy={p.backingUp}
    aria-disabled={p.backingUp || p.restoring}
    aria-busy={p.backingUp}
    onclick={() => void p.backUp()}
  >
    {@render busyContent(p.backingUp, 'ti-database-plus', m.mt_bk_now())}
  </button>
{/snippet}

<!-- Frequency and retention; without "Back up automatically" locked for the keyboard too. -->
{#snippet segment(label: string, options: { key: string; label: string; on: boolean; pick: () => void }[])}
  <div role="group" aria-label={label} class="seg">
    {#each options as o (o.key)}
      <button type="button" class:on={o.on} aria-pressed={o.on} disabled={!schedule?.auto} onclick={o.pick}>
        {o.label}
      </button>
    {/each}
  </div>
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

    <section data-sec="backups" class="sec">
      <h2 class="sec-title">{m.mt_tab_backups()}</h2>
      <p class="sec-desc">{m.mt_bk_desc()} {backupSum}</p>
      {#if isMobile}
        <div class="bk-now">{@render backupButton()}</div>
      {:else}
        <div class="box">
          <div class="row">
            <div class="row-text">
              <div class="row-label">{m.mt_bk_now()}</div>
              <div class="row-desc">{m.mt_bk_now_desc()}</div>
            </div>
            {@render backupButton()}
          </div>
        </div>
      {/if}

      <div class="box next">
        {#if !p.saved.on && p.backups.length > 0}
          <div class="bk-maint">
            <div class="bk-maint-main">
              <span class="tile"><Icon name="ti-tool" /></span>
              <span class="item-text">
                <span class="item-title">{m.mt_bk_maint_title()}</span>
                <span class="item-sub bk-maint-desc">{m.mt_bk_maint_desc()}</span>
              </span>
              {#if !isMobile}
                <button type="button" class="restore" onclick={() => p.toggle()}>{m.mt_bk_maint_on()}</button>
              {/if}
            </div>
            {#if isMobile}
              <button type="button" class="bk-maint-on" onclick={() => p.toggle()}>{m.mt_bk_maint_on()}</button>
            {/if}
          </div>
          <div class="sep"></div>
        {/if}
        <ul class="bk-list" aria-label={m.mt_bk_list_label()}>
          {#each p.backups as b, i (b.id)}
            {@const at = whenText(b.at)}
            {@const locked = !p.saved.on || p.restoring || p.backingUp}
            <li>
              {#if i > 0}<div class="sep"></div>{/if}
              <div class="bk-row">
                <span class="tile"><Icon name={b.auto ? 'ti-database' : 'ti-database-plus'} /></span>
                <span class="item-text">
                  <span class="item-title clip">{at}</span>
                  <span class="item-sub">{sizeText(b.size)} · {b.auto ? m.mt_bk_auto() : m.mt_bk_manual()}</span>
                </span>
                {#if isMobile}
                  <button
                    type="button"
                    class="icon-btn"
                    class:locked
                    aria-label={m.mt_bk_restore_label({ at })}
                    aria-disabled={locked}
                    onclick={() => p.restore(b, at)}
                  >
                    <Icon name="ti-history" />
                  </button>
                {:else}
                  <!-- eslint-disable svelte/no-navigation-without-resolve -- API path, not a route of the app -->
                  <a
                    class="icon-btn"
                    href={downloadHref(b.id)}
                    download
                    aria-label={m.mt_bk_download_label({ at })}
                    use:tooltip={m.mt_bk_download()}
                  >
                    <Icon name="ti-download" />
                  </a>
                  <!-- eslint-enable svelte/no-navigation-without-resolve -->
                  <button
                    type="button"
                    class="restore"
                    class:locked
                    aria-label={m.mt_bk_restore_label({ at })}
                    aria-disabled={locked}
                    aria-busy={p.restoringId === b.id}
                    use:tooltip={p.saved.on ? undefined : m.mt_bk_maint_tip()}
                    onclick={() => p.restore(b, at)}
                  >
                    {@render busyContent(p.restoringId === b.id, 'ti-history', m.mt_bk_restore())}
                  </button>
                {/if}
                <button
                  type="button"
                  class="icon-btn remove"
                  aria-label={m.mt_bk_remove_label({ at })}
                  use:tooltip={isMobile ? undefined : m.mt_bk_remove_label({ at })}
                  onclick={() => p.remove(b.id)}
                >
                  <Icon name="ti-trash" />
                </button>
              </div>
            </li>
          {/each}
        </ul>
        {#if p.backups.length === 0}<div class="empty">{m.mt_bk_none_yet()}</div>{/if}
      </div>

      {#if p.scheduleUnknown}
        <div class="box next">
          <div class="row">
            <div class="row-text">
              <div class="row-label">{m.mt_bk_auto_title()}</div>
              <div class="row-desc" role="alert">{m.mt_bk_schedule_unknown()}</div>
            </div>
            <button type="button" class="compact" aria-busy={p.scheduling} onclick={() => void p.reloadSchedule()}>
              {m.mt_bk_schedule_retry()}
            </button>
          </div>
        </div>
      {:else if schedule}
        <div class="box next">
          <div class="row toggle">
            <div class="row-text">
              <div class="row-label" id="{uid}-bk-auto">{m.mt_bk_auto_title()}</div>
              <div class="row-desc" id="{uid}-bk-next">{nextBackup}</div>
            </div>
            <button
              type="button"
              role="switch"
              class="switch"
              class:on={schedule.auto}
              aria-checked={schedule.auto}
              aria-labelledby="{uid}-bk-auto"
              aria-describedby="{uid}-bk-next"
              aria-busy={p.scheduling}
              onclick={() => void p.setSchedule({ auto: !schedule.auto })}
            >
              <span class="knob"></span>
            </button>
          </div>
          <div class="sep"></div>
          <!-- Dimmed only while locked: the row carries `aria-disabled`, so that its texts count as part of the
               inactive choice (WCAG 1.4.3). -->
          <div class="row" class:dim={!schedule.auto} role="group" aria-disabled={!schedule.auto || undefined}>
            <div class="row-text">
              <div class="row-label">{m.mt_bk_every_title()}</div>
              {#if !isMobile}<div class="row-desc">{m.mt_bk_every_desc()}</div>{/if}
            </div>
            {@render segment(
              m.mt_bk_every_title(),
              BK_EVERY.map((every) => ({
                key: every,
                label: everyLabel(every),
                on: schedule.every === every,
                pick: () => void p.setSchedule({ every }),
              })),
            )}
          </div>
          <div class="sep"></div>
          <div class="row" class:dim={!schedule.auto} role="group" aria-disabled={!schedule.auto || undefined}>
            <div class="row-text">
              <div class="row-label">{m.mt_bk_keep_title()}</div>
              <div class="row-desc">{m.mt_bk_keep_desc()}</div>
            </div>
            {@render segment(
              m.mt_bk_keep_title(),
              BK_KEEP.map((keep) => ({
                key: String(keep),
                label: m.mt_bk_keep_days({ n: keep }),
                on: schedule.keep === keep,
                pick: () => void p.setSchedule({ keep }),
              })),
            )}
          </div>
        </div>
      {/if}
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
        <div class="st-row">
          <span class="tile st"><Icon name="ti-archive" /></span>
          <span class="item-text">
            <span class="item-title">{m.mt_st_backups()}</span>
            <span class="item-sub">{backupsUsage}</span>
          </span>
          <span class="st-size">{p.storage?.backups ? sizeText(p.storage.backups.size) : '–'}</span>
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
            {@render busyContent(p.compacting, 'ti-arrows-minimize', m.mt_st_compact())}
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

  .box.next,
  .mobile .box.next {
    margin-top: 12px;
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

  /* Dimmed while automatic backups are off */
  .row.dim {
    opacity: 0.5;
    pointer-events: none;
  }

  .mobile .row.toggle {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 14px;
  }

  .mobile .row.toggle .row-text {
    flex: 1;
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

  /* Backups */
  .now {
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 9px;
    padding: 0 20px 0 16px;
    border-radius: 9999px;
    background: var(--ink);
    color: var(--inkfg);
    font-size: 14.5px;
    font-weight: 800;
    white-space: nowrap;
    /* fixed shadow, as in Roedy Mail */
    box-shadow: 0 10px 24px -10px rgba(43, 34, 28, 0.5);
  }

  .now.busy {
    cursor: progress;
  }

  .mobile .now {
    width: 100%;
    height: 48px;
    padding: 0;
    font-size: 15px;
  }

  .bk-now {
    margin-top: 16px;
  }

  .bk-list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .bk-row {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px;
  }

  .mobile .bk-row {
    gap: 12px;
    padding: 8px 4px 8px 10px;
  }

  .bk-row .item-title {
    font-variant-numeric: tabular-nums;
  }

  .clip {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .icon-btn {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 18px;
    transition:
      background-color var(--dur, 220ms),
      color var(--dur, 220ms);
  }

  .icon-btn:hover {
    background: var(--hov);
    color: var(--fg);
  }

  .icon-btn.remove:hover {
    color: var(--danger);
  }

  .mobile .icon-btn {
    width: 44px;
    height: 44px;
    font-size: 19px;
    transition: none;
  }

  .mobile .icon-btn:hover {
    background: none;
    color: var(--mfg);
  }

  .mobile .icon-btn:active {
    background: var(--hov);
    color: var(--fg);
  }

  .mobile .icon-btn.remove:active {
    color: var(--danger);
  }

  .restore {
    height: 38px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 16px;
    border-radius: 9999px;
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 13.5px;
    font-weight: 700;
    white-space: nowrap;
    transition:
      transform var(--dur, 220ms) cubic-bezier(0.3, 1.5, 0.5, 1),
      opacity var(--dur, 220ms);
  }

  .restore .busy-icon {
    font-size: 16px;
  }

  .restore:hover {
    transform: translateY(-2px);
  }

  /* "Restore" outside maintenance mode: dimmed, without hover; on mobile not even tappable */
  .restore.locked {
    opacity: 0.5;
    cursor: default;
  }

  .restore.locked:hover {
    transform: none;
  }

  .mobile .icon-btn.locked {
    opacity: 0.5;
    pointer-events: none;
  }

  /* Notice above the list: restore only in maintenance mode */
  .bk-maint-main {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px;
  }

  .bk-maint-desc {
    text-wrap: pretty;
  }

  .mobile .bk-maint {
    padding: 8px 10px 12px;
  }

  .mobile .bk-maint-main {
    gap: 12px;
    padding: 0;
  }

  .mobile .bk-maint-desc {
    line-height: 1.5;
  }

  .bk-maint-on {
    width: 100%;
    height: 46px;
    margin-top: 12px;
    border-radius: 9999px;
    background: var(--surface);
    box-shadow: var(--sh1);
    font-size: 15px;
    font-weight: 700;
    white-space: nowrap;
  }

  .empty {
    padding: 16px 18px;
    font-size: 14.5px;
    color: var(--mfg);
  }

  .mobile .empty {
    padding: 14px;
    font-size: 14px;
  }

  /* Frequency and retention */
  .seg {
    display: flex;
    gap: 2px;
    padding: 4px;
    border-radius: 9999px;
    background: var(--sunken);
  }

  .mobile .seg {
    margin-top: 12px;
  }

  .seg button {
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

  .mobile .seg button {
    flex: 1;
    min-width: 0;
    padding: 0;
    font-size: 13.5px;
  }

  .mobile .seg button:hover:not(.on) {
    color: var(--mfg);
  }
</style>
