<!--
  Settings › Log (canvas "Settings › Account", artboard "Log"): what happened
  in the account in the last 90 days (`GET auth/log`, `#lib/own-log.svelte.ts`).
  Desktop: the entries on the left, one card per period (the last seven days,
  then each month); on the right the filters – search, categories as chips
  (several at once, All clears them, each with its count), period, device,
  only what looks unusual – and what to do when something looks unfamiliar.
  Phone: the filters first (period, device and "unusual" behind "More
  filters"), then the entries, then the help. Security's "Show all" opens it
  filtered to sign-ins and security (`?cat=in,sec`). With more than 1000
  entries the last card says only the newest show.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import {
    SettingsButton,
    SettingsCard,
    SettingsDialog,
    SettingsEmpty,
    SettingsField,
    SettingsPage,
    SettingsRow,
    SettingsSegments,
    SettingsSelect,
    SettingsSwitch,
    Icon,
    ui,
    type IconName,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { m } from '#lib/paraglide/messages.js';
  import { OtherDevices } from '#lib/other-devices.svelte.ts';
  import {
    LOG_CATEGORIES,
    NO_FILTER,
    OwnLog,
    baseOf,
    devicesOf,
    isFiltered,
    logTime,
    periodOf,
    shown,
    type LogCategory,
    type LogEntry,
    type LogFilter,
  } from '#lib/own-log.svelte.ts';

  const log = new OwnLog();
  const devices = new OtherDevices();
  const isMobile = $derived(ui.isMobile);
  // Now, for "Just now", the last seven days and the months: once a minute and when the tab shows again.
  let now = $state(Date.now());
  onMount(() => {
    const tick = () => (now = Date.now());
    const timer = setInterval(tick, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  });

  /** Categories from the address (Security's "Show all"). */
  function catsOf(url: { searchParams: { get: (name: string) => string | null } }): LogCategory[] {
    const raw = url.searchParams.get('cat')?.split(',') ?? [];
    return LOG_CATEGORIES.filter((c) => raw.includes(c));
  }

  let filter = $state<LogFilter>({ ...NO_FILTER, cats: catsOf(page.url) });
  // The page stays mounted when only the address changes: a new `?cat=` sets the categories again.
  const catParam = $derived(page.url.searchParams.get('cat'));
  let seenCat = untrack(() => catParam);
  $effect(() => {
    const cat = catParam;
    if (cat === seenCat) return;
    seenCat = cat;
    untrack(() => (filter = { ...filter, cats: catsOf(page.url) }));
  });
  let more = $state(false);

  onMount(() => {
    void log.load();
    void devices.load();
  });

  const set = (patch: Partial<LogFilter>) => (filter = { ...filter, ...patch });
  const reset = () => (filter = { ...NO_FILTER });

  const base = $derived(baseOf(log.entries, filter, now));
  const seen = $derived(filter.cats.length ? base.filter((e) => filter.cats.includes(e.cat)) : base);
  const changed = $derived(isFiltered(filter));
  /** Period, device or "unusual" set: on the phone they show without "More filters". */
  const extra = $derived(filter.days !== 90 || filter.device !== 'all' || filter.odd);
  const openFilters = $derived(!isMobile || more || extra);

  const CAT_ICON: Record<LogCategory | 'all', IconName> = {
    all: 'ti-list',
    in: 'ti-login-2',
    sec: 'ti-shield-lock',
    prof: 'ti-user',
    acc: 'ti-mail',
    set: 'ti-settings',
  };
  const CAT_LABEL: Record<LogCategory | 'all', () => string> = {
    all: m.log_cat_all,
    in: m.log_cat_in,
    sec: m.log_cat_sec,
    prof: m.log_cat_prof,
    acc: m.log_cat_acc,
    set: m.log_cat_set,
  };
  const count = (n: number) => (n === 1 ? m.log_n1() : m.log_nn({ n }));

  function pick(cat: LogCategory | 'all') {
    if (cat === 'all') return set({ cats: [] });
    const on = filter.cats.includes(cat);
    const next = on ? filter.cats.filter((c) => c !== cat) : [...filter.cats, cat];
    set({ cats: next.length === LOG_CATEGORIES.length ? [] : next });
  }

  const chips = $derived(
    (['all', ...LOG_CATEGORIES] as const).map((cat) => {
      const n = cat === 'all' ? base.length : base.filter((e) => e.cat === cat).length;
      const on = cat === 'all' ? filter.cats.length === 0 : filter.cats.includes(cat);
      return { cat, n, on, label: CAT_LABEL[cat](), icon: CAT_ICON[cat] };
    }),
  );

  const periods = $derived([
    { value: '7', label: m.log_7() },
    { value: '30', label: m.log_30() },
    { value: '90', label: m.log_90() },
  ]);
  const deviceOptions = $derived([
    { value: 'all', label: m.log_device_all() },
    ...devicesOf(log.entries).map((d) => ({ value: d.key, label: d.label })),
    { value: 'unknown', label: m.log_device_unknown_all() },
  ]);

  /** The entries' cards: the last seven days, then each month, newest first. */
  const cards = $derived.by(() => {
    const out: { key: string; title: string; entries: LogEntry[] }[] = [];
    for (const e of seen) {
      const p = periodOf(Date.parse(e.at), now);
      const last = out.at(-1);
      if (last?.key === p.key) last.entries.push(e);
      else out.push({ ...p, entries: [e] });
    }
    return out;
  });

  // The confirmation of "Sign out other devices", above the header (`ui.pageDialog`).
  $effect(() => {
    if (!devices.asking) return;
    untrack(() => {
      ui.pageDialog = () => ({
        title: m.devices_out_title(),
        close: () => (devices.asking = false),
        content: outDialog,
        bare: true,
      });
    });
    return () => {
      ui.pageDialog = null;
    };
  });

  function toPassword(event: MouseEvent) {
    event.preventDefault();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the resolved security page with `?change=password`
    void goto(resolve('/settings/security') + '?change=password');
  }

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (log.status === 'failed') return [{ key: 'err', col: 'full', card: failed }];
    const list: SettingsCardSlot[] = [{ key: 'filters', col: 'R', card: filters }];
    if (log.status === 'ready') {
      if (cards.length === 0) list.push({ key: 'none', col: 'L', card: none });
      cards.forEach((c, i) =>
        list.push({ key: `p-${c.key}`, col: 'L', card: periodSnippet, arg: { c, last: i === cards.length - 1 } }),
      );
    }
    list.push({ key: 'help', col: 'R', card: help });
    return list;
  });
</script>

{#snippet outDialog(mobile: boolean)}
  <SettingsDialog
    icon="ti-logout"
    title={m.devices_out_title()}
    text={m.devices_out_text()}
    ok={m.devices_out_all()}
    busy={devices.busy}
    busyLabel={m.devices_out_busy()}
    onconfirm={() => void devices.signOut()}
    oncancel={() => (devices.asking = false)}
    isMobile={mobile}
  />
{/snippet}

{#snippet failed()}
  <SettingsEmpty
    icon="ti-cloud-off"
    tone="var(--danger)"
    title={m.log_load_failed()}
    text={m.log_load_failed_text()}
    alert
    {isMobile}
  >
    {#snippet actions()}
      <SettingsButton
        label={log.retrying ? m.log_retrying() : m.log_retry()}
        icon="ti-refresh"
        busy={log.retrying}
        {isMobile}
        onclick={() => log.retry()}
      />
    {/snippet}
  </SettingsEmpty>
{/snippet}

{#snippet filters()}
  <SettingsCard
    id="lgf"
    title={m.log_filters()}
    desc={m.log_count({ n: seen.length, t: log.entries.length })}
    tile={{ icon: 'ti-filter', bg: 'var(--acc)', fg: 'var(--accink)' }}
    index={0}
    {isMobile}
  >
    {#snippet head()}
      {#if changed}<SettingsButton label={m.log_reset()} tone="ghost" icon="ti-x" {isMobile} onclick={reset} />{/if}
    {/snippet}
    <SettingsRow
      id="lgq"
      label={m.log_search()}
      first
      bare
      {isMobile}
      editorPad={isMobile ? '12px 12px 4px' : '12px 14px 6px'}
    >
      {#snippet editor()}
        <SettingsField
          id="st-f-lgq"
          type="search"
          label={m.log_search()}
          placeholder={m.log_search_ph()}
          value={filter.q}
          oninput={(q: string) => set({ q })}
          {isMobile}
        />
      {/snippet}
    </SettingsRow>
    <SettingsRow id="lgc" label={m.log_category()} size={14} {isMobile}>
      {#snippet extra()}
        <div class="chips" role="group" aria-labelledby="st-l-lgc">
          {#each chips as c (c.cat)}
            <button
              type="button"
              class="chip"
              class:on={c.on}
              role="checkbox"
              aria-checked={c.on}
              aria-label={m.log_chip_label({ label: c.label, count: count(c.n) })}
              onclick={() => pick(c.cat)}
            >
              <Icon name={c.icon} /><span>{c.label}</span><span class="n" aria-hidden="true">{c.n}</span>
            </button>
          {/each}
        </div>
      {/snippet}
    </SettingsRow>
    {#if openFilters}
      <SettingsRow id="lgp" label={m.log_period()} stack="wide" {isMobile}>
        {#snippet controls()}
          <SettingsSegments
            labelledby="st-l-lgp"
            options={periods}
            value={String(filter.days)}
            wide={isMobile}
            onchange={(v: string) => set({ days: Number(v) })}
          />
        {/snippet}
      </SettingsRow>
      <SettingsRow id="lgd" label={m.log_device()} stack="wide" {isMobile}>
        {#snippet controls()}
          <SettingsSelect
            id="st-pk-lgdev"
            labelledby="st-l-lgd"
            options={deviceOptions}
            value={filter.device}
            {isMobile}
            wide={isMobile}
            onchange={(device: string) => set({ device })}
          />
        {/snippet}
      </SettingsRow>
      <SettingsRow id="lgo" label={m.log_odd()} desc={m.log_odd_desc()} {isMobile}>
        {#snippet controls()}
          <SettingsSwitch
            on={filter.odd}
            labelledby="st-l-lgo"
            describedby="st-d-lgo"
            onchange={() => set({ odd: !filter.odd })}
          />
        {/snippet}
      </SettingsRow>
    {/if}
    {#if isMobile && !extra}
      <SettingsRow
        id="lgm"
        label={more ? m.log_less() : m.log_more()}
        size={14.5}
        desc={[
          periods.find((p) => p.value === String(filter.days))?.label,
          deviceOptions.find((d) => d.value === filter.device)?.label,
        ]
          .filter(Boolean)
          .join(' · ')}
        nav={{
          href: '#',
          label: more ? m.log_less() : m.log_more(),
          icon: more ? 'ti-chevron-up' : 'ti-chevron-down',
          onclick: (event: MouseEvent) => {
            event.preventDefault();
            more = !more;
          },
        }}
        {isMobile}
      />
    {/if}
  </SettingsCard>
{/snippet}

{#snippet none()}
  <SettingsCard id="lgnone" bare {isMobile}>
    <SettingsEmpty icon="ti-search-off" title={m.log_none_title()} text={m.log_none_text()} {isMobile}>
      {#snippet actions()}
        <SettingsButton label={m.log_reset()} icon="ti-x" {isMobile} onclick={reset} />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet periodSnippet({ c, last }: { c: { key: string; title: string; entries: LogEntry[] }; last: boolean })}
  <SettingsCard
    id="lg-{c.key.replace(/\s+/g, '-')}"
    title={c.title}
    desc={count(c.entries.length)}
    tile={{ icon: c.key === 'w' ? 'ti-calendar-week' : 'ti-calendar', bg: 'var(--surface)', fg: 'var(--fg)' }}
    foot={last && log.more ? m.log_cap() : undefined}
    {isMobile}
  >
    {#each c.entries as e, i (e.id)}
      {@const s = shown(e)}
      <SettingsRow
        id="ev-{e.id}"
        first={i === 0}
        label={s.title}
        size={14.5}
        desc={s.detail}
        val={logTime(Date.parse(e.at), now)}
        minHeight={isMobile ? 62 : 58}
        tile={{
          icon: s.icon,
          size: 38,
          radius: 13,
          bg: e.bad ? 'var(--errsoft)' : 'var(--surface)',
          fg: e.bad ? 'var(--errfg)' : 'var(--fg)',
          shadow: e.bad ? 'none' : 'var(--sh1)',
        }}
        {isMobile}
      />
    {/each}
  </SettingsCard>
{/snippet}

{#snippet help()}
  <SettingsCard
    id="lghelp"
    title={m.log_help_title()}
    desc={m.log_help_desc()}
    tile={{ icon: 'ti-alert-triangle', bg: 'var(--honey)', fg: 'var(--honey-ink)' }}
    {isMobile}
  >
    <SettingsRow
      id="lgpw"
      first
      label={m.log_help_pw()}
      desc={m.log_help_pw_desc()}
      tile={{ icon: 'ti-key' }}
      nav={{ href: resolve('/settings/security') + '?change=password', label: m.log_help_pw(), onclick: toPassword }}
      {isMobile}
    />
    <SettingsRow
      id="lgout"
      label={m.log_help_out()}
      desc={devices.count === null
        ? ''
        : devices.count === 0
          ? m.log_help_out_none()
          : devices.count === 1
            ? m.log_help_out_1()
            : m.log_help_out_n({ n: devices.count })}
      tile={{ icon: 'ti-logout' }}
      stack={!!devices.count || devices.failed}
      {isMobile}
    >
      {#snippet controls()}
        {#if devices.count || devices.failed}
          <SettingsButton
            id="st-dlgo-outOthers"
            label={m.devices_out_all()}
            tone="dsoft"
            icon="ti-logout"
            {isMobile}
            onclick={() => (devices.asking = true)}
          />
        {/if}
      {/snippet}
    </SettingsRow>
  </SettingsCard>
{/snippet}

<SettingsPage
  title={m.nav_log()}
  lead={m.nav_log_desc()}
  cards={slots}
  busy={log.status === 'loading' || log.retrying}
  {isMobile}
/>

<style>
  .chips {
    position: relative;
    z-index: 2;
    margin: 10px 0 2px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip {
    position: relative;
    height: 40px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 0 8px 0 11px;
    border-radius: 9999px;
    background: var(--surface);
    color: var(--fg);
    box-shadow: 0 0 0 1px var(--bd);
    font-size: 13.5px;
    font-weight: 800;
    white-space: nowrap;
    transition:
      background-color 220ms,
      color 220ms,
      transform 260ms cubic-bezier(0.3, 1.5, 0.5, 1);
  }

  :global(.mobile) .chip {
    background: var(--surface2);
  }

  .chip :global(svg) {
    font-size: 16px;
  }

  .chip::after {
    content: '';
    position: absolute;
    inset: -2px;
    border-radius: 9999px;
  }

  .chip.on {
    background: var(--acc);
    color: var(--accink);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.08);
  }

  @media (hover: hover) {
    .chip:not(.on):hover {
      background: var(--hov);
    }
  }

  .chip:active {
    transform: scale(0.98);
  }

  .n {
    min-width: 24px;
    height: 24px;
    padding: 0 7px;
    border-radius: 9999px;
    display: inline-grid;
    place-items: center;
    background: var(--sunken);
    font-size: 11.5px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }

  .chip.on .n {
    background: color-mix(in oklab, var(--accink) 14%, transparent);
  }
</style>
