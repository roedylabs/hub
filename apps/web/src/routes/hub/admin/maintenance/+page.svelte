<!--
  Administration › Maintenance: what keeps the hub running. Four cards:
  maintenance mode (the switch with what it does now, the notice in English
  and German, the expected end), the backups of the hub's database ("Back up
  now" and the list, newest first), their schedule, and the storage of the
  database with "Compact". On a wide desktop mode and storage stand on the
  left, the rest on the right. Flow and values in
  `#lib/admin-maintenance.svelte.ts`.

  The switch applies at once: on after a confirmation, which takes unsaved
  inputs along, off without one. Unsaved inputs bring up the bar "Unsaved
  changes"; saving with an error shows it at the field and jumps to the card.
  **Restore** works only in maintenance mode: until then it is locked, and a
  banner in the card offers to turn the mode on. **Download** is a link with
  `download`: the browser downloads with the session's cookie. The schedule
  applies at once; while it is off, its choices are locked and dimmed.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    ago,
    DirtyBar,
    network,
    SettingsButton,
    SettingsCard,
    SettingsEmpty,
    SettingsField,
    SettingsPage,
    SettingsRow,
    SettingsSegments,
    SettingsSwitch,
    ui,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import {
    BK_EVERY,
    BK_KEEP,
    downloadHref,
    MaintenancePage,
    messageErrorText,
    MT_LANGS,
    sizeText,
    type BackupRow,
    type BkEvery,
    type BkKeep,
    type MtLang,
  } from '#lib/admin-maintenance.svelte.ts';
  import { cardTime, timeErrorText } from '#lib/datetime-input.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { trimWs } from '#lib/trim.ts';

  const p = new MaintenancePage(() => void toFields());
  const isMobile = $derived(ui.isMobile);
  const failed = $derived(p.status === 'failed');
  const dirty = $derived(p.status === 'ready' && p.dirty);
  const on = $derived(p.saved.on);
  const schedule = $derived(p.backupsView);
  const storage = $derived(p.storage);
  const editorPad = $derived(isMobile ? '14px 14px 16px' : '14px 16px 18px');

  const everyLabel = (every: BkEvery): string => (every === 'daily' ? m.mt_bk_daily() : m.mt_bk_weekly());
  const msgLabel = (lang: MtLang): string => (lang === 'en' ? m.mt_msg_en() : m.mt_msg_de());
  /** What people of this language read while its notice is empty: the other language's, without one the default text. */
  const msgInstead = (lang: MtLang): string =>
    trimWs(p.draft[lang === 'en' ? 'de' : 'en']) || m.mt_msg_ph({}, { locale: lang });
  const status = $derived(on && p.saved.since ? m.mt_status_on({ time: cardTime(p.saved.since) }) : m.mt_status_off());
  const lastBackup = $derived.by(() => {
    const last = p.backups[0];
    return last ? m.mt_bk_last({ ago: ago(Date.parse(last.at), p.now) }) : m.mt_bk_none_yet();
  });
  const nextBackup = $derived(
    schedule?.auto && schedule.next_at ? m.mt_bk_next({ when: cardTime(schedule.next_at) }) : m.mt_bk_off(),
  );
  const backupCount = $derived(storage?.backups?.count ?? 0);
  const backupsUsage = $derived(
    backupCount === 0
      ? m.mt_st_backups_none()
      : backupCount === 1
        ? m.mt_st_backups_one()
        : m.mt_st_backups_many({ n: backupCount }),
  );
  const compacted = $derived(
    storage?.compacted_at ? m.mt_st_last({ ago: ago(Date.parse(storage.compacted_at), p.now) }) : m.mt_st_never(),
  );

  onMount(() => {
    void p.load();
    const clock = setInterval(() => (p.now = Date.now()), 30_000);
    const stopReturn = network.onReturn(() => p.reload());
    return () => {
      clearInterval(clock);
      stopReturn();
      p.dispose();
    };
  });

  /** To the card with the fields, once their errors show: its title at the top, instantly without animations. */
  async function toFields() {
    await tick();
    const title = document.getElementById('st-g-mmode');
    title?.scrollIntoView?.({ block: 'start', behavior: ui.motion ? 'smooth' : 'auto' });
  }

  /** Empties a field; the button that did it goes with the value, so the field takes the focus. */
  function clear(key: MtLang | 'until') {
    p.set(key, '');
    document.getElementById(`mt-${key}`)?.focus();
  }

  function discard() {
    p.discard();
    // An incomplete entry keeps the value `""`, which Svelte then does not write again: reset the field itself.
    const field = document.getElementById('mt-until');
    if (field instanceof HTMLInputElement) field.value = p.draft.until;
  }

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (failed) return [{ key: 'err', col: 'full', card: failedCard }];
    if (p.status !== 'ready') return [];
    return [
      { key: 'mmode', col: 'L', card: modeCard },
      { key: 'mbackup', col: 'R', card: backupsCard },
      { key: 'msched', col: 'R', card: scheduleCard },
      { key: 'mstore', col: 'L', card: storageCard },
    ];
  });
</script>

{#snippet failedCard()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.mt_load_failed()}
      titleId="st-err-title"
      text={p.failure}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={m.prof_retry()}
          icon="ti-refresh"
          busy={p.retrying}
          busyLabel={m.prof_retrying()}
          {isMobile}
          onclick={() => void p.retry()}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet modeCard()}
  <SettingsCard
    id="mmode"
    title={m.mt_tab_mode()}
    desc={m.mt_mode_desc()}
    tile={on
      ? { icon: 'ti-tool', bg: 'var(--acc)', fg: 'var(--accink)' }
      : { icon: 'ti-tool', bg: 'var(--surface)', fg: 'var(--fg)' }}
    pill={on
      ? { label: m.mt_pill_on(), icon: 'ti-lock' }
      : { label: m.mt_pill_off(), icon: 'ti-lock-open', bg: 'var(--sunken)', fg: 'var(--mfg)' }}
    {isMobile}
  >
    <SettingsRow
      id="mton"
      first
      label={m.mt_switch()}
      desc={status}
      tile={on
        ? { icon: 'ti-lock', bg: 'var(--acc)', fg: 'var(--accink)', shadow: 'var(--sh-edge)', rotate: -6 }
        : { icon: 'ti-lock-open' }}
      {isMobile}
    >
      {#snippet controls()}
        <SettingsSwitch
          {on}
          labelledby="st-l-mton"
          describedby="st-d-mton"
          busy={p.switching}
          onchange={() => p.toggle()}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow id="mtmsg" bare label={m.mt_msg_title()} {editorPad} {isMobile}>
      {#snippet editor()}
        <p class="note">{m.mt_msg_desc()}</p>
        <div class={['fields', { two: !isMobile }]}>
          {#each MT_LANGS as lang (lang)}
            {const err = $derived(p.errors[lang])}
            <SettingsField
              id="mt-{lang}"
              multiline
              label={msgLabel(lang)}
              value={p.draft[lang]}
              oninput={(value: string) => p.set(lang, value)}
              placeholder={msgInstead(lang)}
              error={err ? messageErrorText(err) : null}
              link={p.draft[lang]
                ? {
                    label: m.mt_msg_clear(),
                    name: m.mt_msg_clear_label({ field: msgLabel(lang) }),
                    onclick: () => clear(lang),
                  }
                : null}
              {isMobile}
            />
          {/each}
        </div>
      {/snippet}
    </SettingsRow>
    <SettingsRow id="mtuntil" bare label={m.mt_until_title()} {editorPad} {isMobile}>
      {#snippet editor()}
        <SettingsField
          id="mt-until"
          type="datetime-local"
          label={m.mt_until_title()}
          value={p.draft.until}
          oninput={(value: string, bad?: true) => p.set('until', value, bad)}
          hint={p.errors.until ? undefined : on ? m.mt_until_desc() : m.mt_until_desc_off()}
          error={p.errors.until ? timeErrorText(p.errors.until) : null}
          {isMobile}
        />
        {#if p.draft.until}
          <div class="btns">
            <SettingsButton
              label={m.mt_until_clear()}
              name={m.mt_until_clear_label()}
              tone="ghost"
              icon="ti-x"
              small
              {isMobile}
              onclick={() => clear('until')}
            />
          </div>
        {/if}
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet maintenanceOn()}
  <SettingsButton label={m.mt_bk_maint_on()} icon="ti-tool" small {isMobile} onclick={() => p.toggle()} />
{/snippet}

{#snippet backupsCard()}
  <SettingsCard
    id="mbackup"
    title={m.mt_tab_backups()}
    desc={m.mt_bk_desc()}
    tile={{ icon: 'ti-database', bg: 'var(--surface)', fg: 'var(--fg)' }}
    banner={!on && p.backups.length > 0
      ? {
          tone: 'quiet',
          icon: 'ti-lock',
          title: m.mt_bk_maint_title(),
          text: m.mt_bk_maint_desc(),
          spaced: 'rows',
          actions: maintenanceOn,
        }
      : null}
    {isMobile}
  >
    <SettingsRow
      id="bknow"
      first
      label={lastBackup}
      desc={m.mt_bk_now_desc()}
      tile={{ icon: 'ti-database' }}
      stack
      {isMobile}
    >
      {#snippet controls()}
        <SettingsButton
          label={m.mt_bk_now()}
          icon="ti-database"
          small
          disabled={p.restoring}
          busy={p.backingUp}
          busyLabel={m.mt_busy()}
          {isMobile}
          onclick={() => void p.backUp()}
        />
      {/snippet}
    </SettingsRow>
    {#if p.backups.length > 0}
      <ul class="list" aria-label={m.mt_bk_list_label()}>
        {#each p.backups as backup (backup.id)}
          <li>{@render backupRow(backup, cardTime(backup.at))}</li>
        {/each}
      </ul>
    {/if}
  </SettingsCard>
{/snippet}

{#snippet backupRow(backup: BackupRow, at: string)}
  <!-- On a small phone the three buttons stand under the backup, so that its time and size keep the line. -->
  <SettingsRow
    id="bk-{backup.id}"
    label={at}
    size={14.5}
    desc="{sizeText(backup.size)} · {backup.auto ? m.mt_bk_auto() : m.mt_bk_manual()}"
    tile={{ icon: backup.auto ? 'ti-calendar-time' : 'ti-user', size: 38, radius: 13 }}
    stack={ui.isSmallPhone}
    {isMobile}
  >
    {#snippet controls()}
      <SettingsButton
        label={m.mt_bk_download_label({ at })}
        tone="icon"
        icon="ti-download"
        iconOnly
        href={downloadHref(backup.id)}
        download
        {isMobile}
      />
      {const restore = $derived({
        disabled: !on || p.backingUp || (p.restoring && p.restoringId !== backup.id),
        busy: p.restoringId === backup.id,
        onclick: () => p.restore(backup, at),
      })}
      {#if isMobile}
        <SettingsButton
          label={m.mt_bk_restore_label({ at })}
          tone="icon"
          icon="ti-restore"
          iconOnly
          {isMobile}
          {...restore}
        />
      {:else}
        <SettingsButton
          label={m.mt_bk_restore()}
          name={m.mt_bk_restore_label({ at })}
          icon="ti-restore"
          small
          busyLabel={m.mt_busy()}
          {...restore}
        />
      {/if}
      <SettingsButton
        label={m.mt_bk_remove_label({ at })}
        tone="icon"
        icon="ti-trash"
        iconOnly
        {isMobile}
        onclick={() => p.remove(backup.id)}
      />
    {/snippet}
  </SettingsRow>
{/snippet}

{#snippet scheduleCard()}
  <SettingsCard
    id="msched"
    title={m.mt_bk_sched_title()}
    desc={m.mt_bk_sched_desc()}
    tile={{ icon: 'ti-calendar-time', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {isMobile}
  >
    {#if p.scheduleUnknown}
      <!-- What the server holds is not known: neither switch nor choices, only the way to ask again. -->
      <SettingsRow id="bkauto" first label={m.mt_bk_auto_title()} tile={{ icon: 'ti-calendar-off' }} stack {isMobile}>
        {#snippet extra()}
          <span class="unknown" role="alert">{m.mt_bk_schedule_unknown()}</span>
        {/snippet}
        {#snippet controls()}
          <SettingsButton
            label={m.mt_bk_schedule_retry()}
            icon="ti-refresh"
            small
            busy={p.scheduling}
            {isMobile}
            onclick={() => void p.retrySchedule()}
          />
        {/snippet}
      </SettingsRow>
    {:else if schedule}
      {const off = $derived(!schedule.auto)}
      <SettingsRow
        id="bkauto"
        first
        label={m.mt_bk_auto_title()}
        desc={nextBackup}
        tile={{ icon: off ? 'ti-calendar-off' : 'ti-calendar-time' }}
        {isMobile}
      >
        {#snippet controls()}
          <SettingsSwitch
            on={!off}
            labelledby="st-l-bkauto"
            describedby="st-d-bkauto"
            busy={p.scheduling}
            onchange={() => void p.setSchedule({ auto: off })}
          />
        {/snippet}
      </SettingsRow>
      <SettingsRow id="bkevery" label={m.mt_bk_every_title()} desc={m.mt_bk_every_desc()} {off} stack="wide" {isMobile}>
        {#snippet controls()}
          <SettingsSegments
            labelledby="st-l-bkevery"
            options={BK_EVERY.map((every) => ({ value: every, label: everyLabel(every) }))}
            value={schedule.every}
            disabled={off}
            wide={isMobile}
            onchange={(value) => void p.setSchedule({ every: value as BkEvery })}
          />
        {/snippet}
      </SettingsRow>
      <SettingsRow id="bkkeep" label={m.mt_bk_keep_title()} desc={m.mt_bk_keep_desc()} {off} stack="wide" {isMobile}>
        {#snippet controls()}
          <SettingsSegments
            labelledby="st-l-bkkeep"
            options={BK_KEEP.map((keep) => ({ value: String(keep), label: m.mt_bk_keep_days({ n: keep }) }))}
            value={String(schedule.keep)}
            disabled={off}
            wide={isMobile}
            onchange={(value) => void p.setSchedule({ keep: Number(value) as BkKeep })}
          />
        {/snippet}
      </SettingsRow>
    {/if}
  </SettingsCard>
{/snippet}

{#snippet storageCard()}
  <SettingsCard
    id="mstore"
    title={m.mt_tab_storage()}
    desc={m.mt_st_desc()}
    tile={{ icon: 'ti-chart-pie', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {isMobile}
  >
    <SettingsRow
      id="st-db"
      first
      label={m.mt_st_db()}
      desc={m.mt_st_db_sub()}
      val={storage ? sizeText(storage.database) : '–'}
      valStyle="plain"
      tile={{ icon: 'ti-database' }}
      minHeight={58}
      {isMobile}
    />
    <SettingsRow
      id="st-free"
      label={m.mt_st_free()}
      desc={m.mt_st_free_sub()}
      val={storage ? sizeText(storage.free) : '–'}
      valStyle="plain"
      tile={{ icon: 'ti-chart-pie' }}
      minHeight={58}
      {isMobile}
    />
    <SettingsRow
      id="st-bk"
      label={m.mt_st_backups()}
      desc={backupsUsage}
      val={storage?.backups && backupCount > 0 ? sizeText(storage.backups.size) : '–'}
      valStyle="plain"
      tile={{ icon: 'ti-folders' }}
      minHeight={58}
      {isMobile}
    />
    <SettingsRow
      id="st-comp"
      label={m.mt_st_compact()}
      desc="{m.mt_st_compact_desc()} {compacted}"
      tile={{ icon: 'ti-wand' }}
      stack
      {isMobile}
    >
      {#snippet controls()}
        <SettingsButton
          label={m.mt_st_compact()}
          icon="ti-wand"
          small
          disabled={!storage?.free}
          busy={p.compacting}
          busyLabel={m.mt_busy()}
          {isMobile}
          onclick={() => p.compact()}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

<SettingsPage
  title={m.nav_maintenance()}
  lead={m.nav_maintenance_desc()}
  cards={slots}
  loading={p.status === 'loading'}
  bar={dirty ? 'unsaved' : null}
  {isMobile}
/>
{#if dirty}
  <DirtyBar pill onDiscard={discard} onSave={() => void p.save()} saving={p.saving} {isMobile} />
{/if}

<style>
  .note {
    margin: 0;
    font-size: 14px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  .fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }

  .fields.two {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .btns {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* As a row's description, announced when it appears */
  .unknown {
    font-size: 13.5px;
    line-height: 1.45;
    color: var(--mfg);
    text-wrap: pretty;
  }
</style>
