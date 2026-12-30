<!--
  Administration › Updates: what the last check for new versions found, how to
  update, and what the hub is made of. Its cards, one below the other at every
  width:

  - "Status": the state of the check in its colours, when it ran last and
    runs next, and a row that names the apps with an update and leads to
    Apps, where each one's version stands on its page. If a source did not
    answer, a red row names whose it is; it leads to the reason on that page.
    With `ROEDY_UPDATE_CHECK=off` the card says how to turn the check back on
    instead of the times.
  - "How to update", while there is an update: the hub installs none by
    itself. The steps go by what has one – the hub, apps, or both –, the
    commands can be copied. The page of an app leads here
    (`#how-to-update`): once the card is there, its title comes to the top
    and takes the focus.
  - "About Roedy Hub", at the end: its source code, and the licenses of
    everything it ships, in a dialog over the page (`ui.pageDialog`) with the
    list that its build wrote (`#lib/licenses.ts`). It is there after a
    failed load too.

  "Check now" is the page's main action (`ui.pageAction`) while the check is
  on; a toast says what it found. A slow first load shows the skeleton, a
  failed one its card with "Try again", busy until the answer. Flow and words
  in `#lib/admin-updates.svelte.ts`.

  Taken over from Roedy Mail (`apps/web/src/routes/admin/updates/+page.svelte`)
  without the schedule, the source's token and the display setting.
-->
<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    ago,
    LicenseDialogState,
    LicensesDialog,
    network,
    SettingsButton,
    SettingsCard,
    SettingsEmpty,
    SettingsPage,
    SettingsRow,
    Skeleton,
    ui,
    type SettingsAction,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import {
    HOW_TO_UPDATE,
    howTo,
    intervalText,
    itemName,
    nextText,
    statusOf,
    UpdatesPage,
    withoutAnswer,
    withUpdate,
    type StatusKind,
  } from '#lib/admin-updates.svelte.ts';
  import { listText } from '#lib/apps.ts';
  import { copyText } from '#lib/clipboard.svelte.ts';
  import { cardTime } from '#lib/datetime-input.ts';
  import { licenses, SOURCE_URL } from '#lib/licenses.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  /** Colours of the status: its row's tile (ground and symbol), then the card's. */
  interface Tone {
    row: readonly [string, string];
    card: readonly [string, string];
  }
  const QUIET: Tone = { row: ['var(--sunken)', 'var(--mfg)'], card: ['var(--surface)', 'var(--fg)'] };
  const ERR = ['var(--errsoft)', 'var(--errfg)'] as const;
  const TONES: Record<StatusKind, Tone> = {
    off: QUIET,
    busy: QUIET,
    never: QUIET,
    avail: { row: ['var(--accsoft)', 'var(--deep)'], card: ['var(--acc)', 'var(--accink)'] },
    failed: { row: ERR, card: ERR },
    ok: {
      row: ['color-mix(in oklab, var(--sage) 18%, var(--surface))', 'var(--okfg)'],
      card: ['var(--sage)', 'var(--sage-ink)'],
    },
  };

  const p = new UpdatesPage();
  /** Clock for "Last checked" and "Next check", every 30 seconds. */
  let now = $state(Date.now());
  const isMobile = $derived(ui.isMobile);
  const failed = $derived(p.status === 'failed');
  const st = $derived(p.view && statusOf(p.view, p.checking));
  const facts = $derived(
    p.view?.enabled
      ? [
          {
            id: 'up-at',
            label: m.up_row_checked(),
            value: p.view.checked_at ? ago(Date.parse(p.view.checked_at), now) : m.up_never(),
          },
          { id: 'up-next', label: m.up_row_next(), value: nextText(p.view.next_at, now, cardTime) },
          { id: 'up-int', label: m.up_row_interval(), value: intervalText(p.view.interval_hours) },
        ]
      : [],
  );
  const updates = $derived(p.view ? withUpdate(p.view) : []);
  const how = $derived(updates.length ? howTo(updates) : null);

  /** The red row: whose source did not answer. A single one leads to its page, which says why, several to the list. */
  const silent = $derived.by(() => {
    const items = p.view ? withoutAnswer(p.view) : [];
    const [first, ...more] = items;
    if (!first) return null;
    return {
      names: listText(items.map(itemName)),
      href: more.length
        ? resolve('/hub/admin/apps')
        : first.slug === null
          ? resolve('/hub/admin/apps/hub')
          : resolve('/hub/admin/apps/[slug]', { slug: first.slug }),
    };
  });

  const action = $derived<SettingsAction | null>(
    p.view?.enabled
      ? {
          id: 'up-check',
          label: m.up_check(),
          icon: 'ti-refresh',
          tone: 'quiet',
          busy: p.checking,
          busyLabel: m.up_check_busy(),
          onclick: () => void p.check(),
        }
      : null,
  );

  onMount(() => {
    void p.retry();
    const clock = setInterval(() => (now = Date.now()), 30_000);
    ui.pageAction = () => action;
    const stopReturn = network.onReturn(() => p.reload());
    return () => {
      clearInterval(clock);
      stopReturn();
      ui.pageAction = null;
      p.dispose();
    };
  });

  let toHow = page.url.hash === HOW_TO_UPDATE;
  $effect(() => {
    if (!toHow || p.status !== 'ready') return;
    toHow = false;
    void tick().then(() => {
      const title = document.getElementById('st-g-uhow');
      if (!title) return;
      // A heading takes the focus from a script only.
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
      title.scrollIntoView?.({ block: 'start', behavior: ui.motion ? 'smooth' : 'auto' });
    });
  });

  /** The dialog behind "Licenses", over the page. */
  const packages = new LicenseDialogState(licenses);
  $effect(() => {
    if (!packages.open) return;
    untrack(() => {
      ui.pageDialog = () => ({
        title: packages.values(session.appName).title,
        close: packages.close,
        content: licensesDialog,
        tall: true,
      });
    });
    return () => {
      ui.pageDialog = null;
    };
  });

  async function copy(command: string) {
    if (await copyText(command)) ui.toasts.show(m.users_copied(), 'ti-copy');
    else ui.toasts.error(m.error_copy());
  }

  const slots = $derived.by((): SettingsCardSlot[] => {
    // About the hub: not from the server's answer, so it stays when that fails.
    const about: SettingsCardSlot = { key: 'uabout', col: 'full', card: aboutCard };
    if (failed) return [{ key: 'err', col: 'full', card: failedCard }, about];
    // The skeleton only once the first load takes longer than its delay.
    if (p.status !== 'ready') return p.loading.slow ? [{ key: 'load', col: 'full', card: skeleton }] : [];
    return [
      { key: 'ustatus', col: 'full', card: statusCard },
      ...(how ? [{ key: 'uhow', col: 'full' as const, card: howCard }] : []),
      about,
    ];
  });
</script>

{#snippet statusCard()}
  {#if st}
    {@const tone = TONES[st.kind]}
    <SettingsCard
      id="ustatus"
      title={m.up_status_title()}
      desc={m.up_status_desc()}
      tile={{ icon: st.icon, bg: tone.card[0], fg: tone.card[1] }}
      banner={st.kind === 'off'
        ? { tone: 'quiet', icon: 'ti-terminal-2', title: m.up_on_title(), text: m.up_on_text(), spaced: 'rows' }
        : null}
      {isMobile}
    >
      <SettingsRow
        id="upstat"
        first
        label={st.title}
        desc={st.sub}
        tile={{ icon: st.icon, bg: tone.row[0], fg: tone.row[1], shadow: 'none' }}
        {isMobile}
      />
      {#each facts as fact (fact.id)}
        <SettingsRow id={fact.id} label={fact.label} val={fact.value} valStyle="plain" minHeight={58} {isMobile} />
      {/each}
      <SettingsRow
        id="up-apps"
        label={updates.length ? m.up_apps_with() : m.up_apps_installed()}
        desc={updates.length ? listText(updates.map((i) => `${itemName(i)} ${i.latest}`)) : m.up_apps_installed_sub()}
        tile={{ icon: 'ti-grid-dots' }}
        nav={{ href: resolve('/hub/admin/apps'), label: m.up_apps_open() }}
        {isMobile}
      />
      {#if silent}
        <SettingsRow
          id="up-silent"
          label={m.up_item_failed()}
          desc={silent.names}
          tile={{ icon: 'ti-alert-circle', bg: ERR[0], fg: ERR[1], shadow: 'none' }}
          nav={{ href: silent.href, label: `${m.up_item_failed()}: ${silent.names}` }}
          {isMobile}
        />
      {/if}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet command(n: number, label: string, text: string)}
  <SettingsRow
    id="uhow-{n}"
    {label}
    val={text}
    valStyle="code"
    tile={{ text: String(n), size: 36, radius: 12 }}
    {isMobile}
  >
    {#snippet controls()}
      <SettingsButton
        id="up-cp-{n}"
        label={m.up_copy({ command: text })}
        tone="icon"
        icon="ti-copy"
        iconOnly
        {isMobile}
        onclick={() => void copy(text)}
      />
    {/snippet}
  </SettingsRow>
{/snippet}

{#snippet maintenance()}
  <SettingsButton
    id="up-maint"
    label={m.up_how_maintenance()}
    icon="ti-tool"
    href={resolve('/hub/admin/maintenance')}
    small
    {isMobile}
  />
{/snippet}

{#snippet howCard()}
  {#if how}
    <SettingsCard
      id="uhow"
      title={m.up_how_title()}
      desc={how.desc}
      tile={{ icon: 'ti-terminal-2', bg: 'var(--acc)', fg: 'var(--accink)' }}
      foot={how.foot}
      {isMobile}
    >
      <SettingsRow
        id="uhow-1"
        first
        label={m.up_how_backup()}
        desc={how.backup}
        tile={{ text: '1', size: 36, radius: 12 }}
        stack
        controls={how.maintenance ? maintenance : undefined}
        {isMobile}
      />
      <SettingsRow
        id="uhow-2"
        label={m.up_how_notes()}
        desc={how.notes}
        tile={{ text: '2', size: 36, radius: 12 }}
        {isMobile}
      />
      {@render command(3, m.up_how_pull(), 'docker compose pull')}
      {@render command(4, m.up_how_recreate(), 'docker compose up -d')}
      {#if how.then}
        <SettingsRow
          id="uhow-5"
          label={m.up_how_then()}
          desc={how.then}
          tile={{ text: '5', size: 36, radius: 12 }}
          {isMobile}
        />
      {/if}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet aboutCard()}
  <SettingsCard
    id="uabout"
    title={m.up_about_title()}
    desc={m.up_about_desc()}
    tile={{ icon: 'ti-info-circle', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {isMobile}
  >
    <SettingsRow
      id="up-source"
      first
      label={m.up_about_source()}
      desc={m.up_about_source_desc()}
      tile={{ icon: 'ti-code' }}
      nav={{ href: SOURCE_URL, label: m.up_about_source_open(), icon: 'ti-arrow-up-right', external: true }}
      {isMobile}
    />
    <SettingsRow
      id="up-licenses"
      label={m.up_about_licenses()}
      desc={m.up_about_licenses_desc()}
      tile={{ icon: 'ti-license' }}
      nav={{
        href: '#',
        label: m.up_about_licenses_open(),
        onclick: (event: MouseEvent) => {
          event.preventDefault();
          packages.show();
        },
      }}
      {isMobile}
    />
  </SettingsCard>
{/snippet}

{#snippet licensesDialog(mobile: boolean)}
  <LicensesDialog lic={packages.values(session.appName)} {mobile} />
{/snippet}

{#snippet skeleton()}
  <Skeleton set="list" {isMobile} />
{/snippet}

{#snippet failedCard()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.up_load_failed()}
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

<SettingsPage title={m.nav_updates()} lead={m.nav_updates_desc()} cards={slots} {action} {isMobile} />
