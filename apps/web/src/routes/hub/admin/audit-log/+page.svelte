<!--
  Administration › Audit log: what happened in the whole hub, for everyone
  (`GET admin/audit`, `#lib/audit.svelte.ts`).
  Desktop: the entries on the left, one card per day; on the right the
  filters – search and areas as chips (several at once, All clears them, each
  with its count) – and the retention. Phone: filters, entries, retention.
  "Export as CSV" is the page's main action (`ui.pageAction`) and takes the
  same filters. Below the last day "Load more entries" brings the next page,
  then comes the credit for the places.

  A slow first load shows the skeleton; if it fails, its card takes the whole
  page. If a later search fails, the card stands in the entries' place, and a
  retention that could not be loaded says so on its own card. Times in the
  account's time zone and format; "Today" and "Yesterday" move on at midnight
  while the page stays open.

  Taken over from Roedy Mail (`apps/web/src/routes/admin/audit-log/+page.svelte`)
  with the area "Apps" and several areas at once.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    formatNumber,
    network,
    SettingsButton,
    SettingsCard,
    SettingsEmpty,
    SettingsField,
    SettingsFilterChips,
    SettingsPage,
    SettingsRow,
    SettingsSegments,
    Skeleton,
    ui,
    type SettingsAction,
    type SettingsCardSlot,
    type SettingsFilterChip,
  } from '@roedy/ui';
  import { onNewLanguage } from '../../../../frame/base.ts';
  import { untilNextDay } from '#lib/audit-time.ts';
  import {
    AUDIT_CATS,
    AUDIT_KEEP,
    AuditPage,
    auditDays,
    entriesText,
    type AuditCat,
    type AuditDay,
    type AuditRow,
    type KeepDays,
  } from '#lib/audit.svelte.ts';
  import LoadingRow from '#lib/components/LoadingRow.svelte';
  import PlaceSource from '#lib/components/PlaceSource.svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { prefs } from '#lib/state/prefs.svelte.ts';

  const p = new AuditPage();
  const isMobile = $derived(ui.isMobile);

  /** Counts up at midnight: `Date.now()` alone does not make the days change. */
  let midnights = $state(0);
  $effect(() => {
    const tz = prefs.timeZone;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      timer = setTimeout(
        () => {
          midnights++;
          wait();
        },
        untilNextDay(Date.now(), tz),
      );
    };
    wait();
    return () => clearTimeout(timer);
  });
  // `now` lives here so that "Today" and "Yesterday" are right for every new list and after midnight.
  const days = $derived.by(() => {
    void midnights;
    return auditDays(p.entries, { now: Date.now(), tz: prefs.timeZone, lang: prefs.lang });
  });

  const action = $derived<SettingsAction | null>(
    p.ready
      ? {
          id: 'al-export',
          label: m.audit_export(),
          icon: 'ti-download',
          tone: 'quiet',
          busy: p.exporting,
          busyLabel: m.audit_export_busy(),
          onclick: () => void p.exportCsv(prefs.timeZone),
        }
      : null,
  );

  onMount(() => {
    p.open();
    ui.pageAction = () => action;
    const stopReturn = network.onReturn(() => p.reload());
    const stopLanguage = onNewLanguage(() => void p.renew());
    return () => {
      stopReturn();
      stopLanguage();
      ui.pageAction = null;
      p.dispose();
    };
  });

  /** The count at a chip; without one (the list could not be loaded) the chip has no badge. */
  const countOf = (n: number | null) => ({ count: n, countLabel: n === null ? '' : entriesText(n) });
  const chips = $derived(
    AUDIT_CATS.map(({ cat, label, icon }): SettingsFilterChip<AuditCat> => ({
      value: cat,
      label: label(),
      icon,
      ...countOf(p.counts?.[cat] ?? null),
    })),
  );
  /** "14 of 1,284 entries"; a line without text keeps the height of the card's head. */
  const summary = $derived(
    p.found === null ? '\u00a0' : m.log_count({ n: formatNumber(p.found), t: formatNumber(p.total) }),
  );
  const kept = $derived(AUDIT_KEEP.find((k) => k.days === p.keep.value));

  /** Under an entry: its time and what it is about, on the phone with the area between them. */
  const detail = (e: AuditRow) => [e.time, isMobile ? e.area : '', e.meta].filter((part) => part !== '').join(' · ');

  /** "Reset filters" disappears with the filters: the focus goes on to the areas, where "All" is on now. */
  async function reset(): Promise<void> {
    p.reset();
    await tick();
    document.querySelector<HTMLElement>('[aria-labelledby="st-l-alc"] [role="checkbox"]')?.focus();
  }

  /** Whether "Load more entries" had the focus just before the new page came (afterwards the focus may be lost). */
  let moreHadFocus = false;
  // Runs before the DOM update that moves the button to another day's card, or removes it.
  $effect.pre(() => {
    void p.entries;
    moreHadFocus = document.activeElement?.id === 'al-more';
  });

  /**
   * "Load more entries". The button moves on to the last day's card and keeps the focus, the view stays where it is;
   * on the last page it disappears, and the focus goes to the first new entry. Whoever has moved on in the meantime
   * (also to the page itself) keeps their focus.
   */
  async function more(): Promise<void> {
    const from = p.entries.length;
    moreHadFocus = false;
    await p.more();
    await tick();
    const first = p.entries[from];
    if (!first || !moreHadFocus) return;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    const button = document.getElementById('al-more');
    if (button) {
      button.focus({ preventScroll: true });
      return;
    }
    const entry = document.getElementById(`st-l-al-${first.id}`);
    if (!entry) return;
    // An entry takes the focus from a script only.
    entry.tabIndex = -1;
    entry.focus();
  }

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (!p.ready) {
      if (p.error !== null) return [{ key: 'err', col: 'full', card: failed }];
      // The skeleton only once the first load takes longer than its delay.
      return p.pace.slow ? [{ key: 'load', col: 'full', card: skeleton }] : [];
    }
    const list: SettingsCardSlot[] = [{ key: 'alf', col: 'R', card: filters }];
    if (p.error !== null) list.push({ key: 'err', col: 'L', card: failed });
    else if (days.length === 0) list.push({ key: 'alnone', col: 'L', card: none });
    else {
      days.forEach((d, i) =>
        list.push({ key: `al-d-${d.key}`, col: 'L', card: day, arg: { d, last: i === days.length - 1 } }),
      );
    }
    list.push({ key: 'alkeep', col: 'R', card: retention });
    return list;
  });
</script>

{#snippet skeleton()}
  <Skeleton set="list" {isMobile} />
{/snippet}

{#snippet failed()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.audit_load_failed()}
      titleId="st-err-title"
      text={p.error ?? ''}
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

{#snippet filters()}
  <SettingsCard
    id="alf"
    title={m.audit_filter()}
    desc={summary}
    tile={{ icon: 'ti-filter', bg: 'var(--acc)', fg: 'var(--accink)' }}
    {isMobile}
  >
    {#snippet head()}
      {#if p.filtered}
        <SettingsButton
          id="al-reset"
          label={m.log_reset()}
          tone="ghost"
          icon="ti-x"
          {isMobile}
          onclick={() => void reset()}
        />
      {/if}
    {/snippet}
    <SettingsRow
      id="alq"
      label={m.audit_search_label()}
      first
      bare
      {isMobile}
      editorPad={isMobile ? '12px 12px 4px' : '12px 14px 6px'}
    >
      {#snippet editor()}
        <SettingsField
          id="st-f-al-q"
          type="search"
          label={m.audit_search_label()}
          placeholder={m.audit_search_ph()}
          value={p.q}
          oninput={(q: string) => p.setQuery(q)}
          {isMobile}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow id="alc" label={m.audit_area()} size={14} {isMobile}>
      {#snippet extra()}
        <SettingsFilterChips
          labelledby="st-l-alc"
          all={{ label: m.audit_all(), icon: 'ti-list', ...countOf(p.counts?.all ?? null) }}
          {chips}
          value={[...p.cats]}
          onchange={(cats: AuditCat[]) => p.setCats(cats)}
          {isMobile}
        />
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

{#snippet none()}
  <!-- In a card without a head as well. -->
  <SettingsCard id="alnone" labelledby="st-alnone-title" {isMobile}>
    <SettingsEmpty
      icon="ti-search-off"
      title={m.audit_empty()}
      titleId="st-alnone-title"
      text={m.audit_empty_text()}
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton label={m.log_reset()} icon="ti-x" {isMobile} onclick={() => void reset()} />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet moreButton()}
  <SettingsButton
    id="al-more"
    label={m.audit_more()}
    icon="ti-chevron-down"
    busy={p.loadingMore}
    busyLabel={m.audit_more_busy()}
    {isMobile}
    onclick={() => void more()}
  />
{/snippet}

{#snippet placeCredit()}<PlaceSource sources={p.placeSources} />{/snippet}

{#snippet day({ d, last }: { d: AuditDay; last: boolean })}
  <SettingsCard
    id="al-d-{d.key}"
    title={d.label}
    desc={entriesText(d.rows.length)}
    tile={{ icon: d.today ? 'ti-calendar-event' : 'ti-calendar', bg: 'var(--surface)', fg: 'var(--fg)' }}
    more={last && p.next !== null ? moreButton : undefined}
    credit={last && p.placeSources.length ? placeCredit : undefined}
    {isMobile}
  >
    {#each d.rows as e, i (e.id)}
      <SettingsRow
        id="al-{e.id}"
        first={i === 0}
        label={e.text}
        size={14.5}
        weight={600}
        desc={detail(e)}
        val={isMobile ? '' : e.area}
        minHeight={isMobile ? 62 : 58}
        tile={{
          icon: e.icon,
          size: 38,
          radius: 13,
          bg: e.warn ? 'var(--errsoft)' : 'var(--surface)',
          fg: e.warn ? 'var(--errfg)' : 'var(--fg)',
          shadow: e.warn ? 'none' : 'var(--sh1)',
        }}
        {isMobile}
      />
    {/each}
  </SettingsCard>
{/snippet}

{#snippet keepRetry()}
  <SettingsButton
    label={m.prof_retry()}
    icon="ti-refresh"
    busy={p.keep.busy}
    busyLabel={m.prof_retrying()}
    {isMobile}
    onclick={() => void p.keep.load()}
  />
{/snippet}

{#snippet retention()}
  <SettingsCard
    id="alkeep"
    title={m.audit_keep_title()}
    desc={isMobile ? m.audit_keep_desc_mobile() : m.audit_keep_desc()}
    tile={{ icon: 'ti-history', bg: 'var(--surface)', fg: 'var(--fg)' }}
    banner={p.keep.status === 'failed'
      ? {
          tone: 'err',
          icon: 'ti-cloud-off',
          title: m.audit_keep_load_failed(),
          text: m.error_act(),
          actions: keepRetry,
          spaced: 'none',
        }
      : null}
    {isMobile}
  >
    {#if kept}
      <SettingsRow
        id="alkeepr"
        first
        label={m.audit_keep_row()}
        desc={m.audit_keep_sum({ period: kept.period() })}
        stack="wide"
        {isMobile}
      >
        {#snippet controls()}
          <SettingsSegments
            labelledby="st-l-alkeepr"
            options={AUDIT_KEEP.map((k) => ({ value: String(k.days), label: k.label() }))}
            value={String(kept.days)}
            wide={isMobile}
            onchange={(value: string) => void p.setKeep(Number(value) as KeepDays)}
          />
        {/snippet}
      </SettingsRow>
    {:else if p.keep.status === 'loading'}
      <LoadingRow id="alkeep-load" icon="ti-history" {isMobile} />
    {/if}
  </SettingsCard>
{/snippet}

<SettingsPage title={m.nav_audit()} lead={m.nav_audit_desc()} cards={slots} {action} {isMobile} />
