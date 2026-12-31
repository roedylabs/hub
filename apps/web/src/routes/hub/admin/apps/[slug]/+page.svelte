<!--
  Administration › Apps › an app: the hero (its icon, grey while it is
  switched off or offline, the name, the description, chips for the status,
  the address, who has access and the version), on the left the status with
  the switch "Switched on" (off asks first) and a warning while its events
  wait, the version with what the update check found, the connection, "Pair
  again" and its entries, on the right the access of new users (applied at
  once), its roles, who has access – each row opens the person's page, where
  access changes –, where its source code is with the licenses of what it
  ships, as far as its manifest names them, and "Remove app". An app that
  waits for pairing has its status and connection, beside them how long its
  code is valid with the way to a new one, and "Remove app".

  The licenses, and a new pairing code, which shows this once, open in a
  dialog. "Apps" leads back on the desktop; on the phone the frame's bar does
  and shows the app's name (`ui.pageName`). A slow first load shows a
  skeleton, a failed one its card with "Try again", busy until the answer; an
  address without an app says so, with the way back. Who has access may still
  be loading when the rest shows, or have failed on its own: its card says
  which. Flow in `#lib/admin-apps.svelte.ts` (`AppPage`), values in
  `#lib/app-page.ts`. The hub itself has a page of its own (`../hub`).
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    network,
    SettingsButton,
    SettingsCard,
    SettingsEmpty,
    SettingsFormDialog,
    SettingsHero,
    SettingsPage,
    SettingsRow,
    SettingsSwitch,
    Skeleton,
    ui,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { AppPage } from '#lib/admin-apps.svelte.ts';
  import { appValues } from '#lib/app-page.ts';
  import { LOGOS } from '#lib/brand.ts';
  import LoadingRow from '#lib/components/LoadingRow.svelte';
  import PageLicenses from '#lib/components/PageLicenses.svelte';
  import PairingCode from '#lib/components/PairingCode.svelte';
  import SourceRows from '#lib/components/SourceRows.svelte';
  import VersionRows from '#lib/components/VersionRows.svelte';
  import { m } from '#lib/paraglide/messages.js';

  const LIST = resolve('/hub/admin/apps');
  const USERS = resolve('/hub/admin/users');
  const ctx = { leave: () => void goto(LIST) };
  const slug = $derived(page.params.slug ?? '');
  let p = $state.raw<AppPage | null>(null);
  const isMobile = $derived(ui.isMobile);
  /** Clock for the status details (pairing code validity, last contact), every 30 seconds and with a new code. */
  let now = $state(Date.now());

  // One state per app: another slug (history) starts afresh.
  $effect(() => {
    const ap = new AppPage(slug, ctx);
    p = ap;
    untrack(() => ap.start());
    return () => ap.dispose();
  });

  const status = $derived(p?.status ?? 'loading');
  const v = $derived(p && status === 'ready' ? appValues(p, now) : null);
  /** The app's name, or what went wrong; `''` while it loads. */
  const name = $derived(
    v ? v.name : status === 'gone' ? m.apps_gone_title() : status === 'failed' ? m.apps_app_failed() : '',
  );

  onMount(() => {
    const clock = setInterval(() => (now = Date.now()), 30_000);
    // The phone's bar names this page in place of "Apps"; while it loads, "Apps" stays.
    ui.pageName = () => name;
    const stopReturn = network.onReturn(() => p?.reload());
    return () => {
      clearInterval(clock);
      ui.pageName = null;
      stopReturn();
    };
  });

  /** "New pairing code": the page says how long it is valid from now, not from the clock's last tick. */
  async function makeCode() {
    await p?.newCode();
    now = Date.now();
  }

  const shown = $derived(!!p?.shown);
  $effect(() => {
    if (!shown) return;
    const dialog = () => ({
      title: m.apps_code_title({ name: p?.shown?.name ?? '' }),
      close: () => p?.closeShown(),
      content: codeDialog,
      bare: true,
    });
    untrack(() => (ui.pageDialog = dialog));
    return () => {
      // The licenses may stand in its place by now.
      if (ui.pageDialog === dialog) ui.pageDialog = null;
    };
  });

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (status === 'failed') return [{ key: 'err', col: 'full', card: failedCard }];
    if (status === 'gone') return [{ key: 'gone', col: 'full', card: goneCard }];
    // The skeleton only once the first load takes longer than its delay.
    if (!v) return p?.loading.slow ? [{ key: 'load', col: 'full', card: skeleton }] : [];
    if (!v.paired) {
      return [
        { key: 'ahero', col: 'full', card: hero },
        { key: 'astatus', col: 'L', card: statusCard },
        { key: 'aconn', col: 'L', card: connection },
        { key: 'apair', col: 'R', card: waiting },
        { key: 'arm', col: 'R', card: remove },
      ];
    }
    return [
      { key: 'ahero', col: 'full', card: hero },
      { key: 'astatus', col: 'L', card: statusCard },
      { key: 'aver', col: 'L', card: version },
      { key: 'aconn', col: 'L', card: connection },
      { key: 'apair', col: 'L', card: pairing },
      { key: 'aent', col: 'L', card: entries },
      { key: 'aacc', col: 'R', card: access },
      { key: 'aroles', col: 'R', card: roles },
      { key: 'awho', col: 'R', card: people },
      ...(v.source ? [{ key: 'asrc', col: 'R' as const, card: source }] : []),
      { key: 'arm', col: 'R', card: remove },
    ];
  });

  /** The head of a card that is neither the app's status nor a decision. */
  const PLAIN = { bg: 'var(--surface)', fg: 'var(--fg)' };
  const ACCENT = { bg: 'var(--acc)', fg: 'var(--accink)' };
</script>

{#snippet skeleton()}
  <Skeleton set="ueb" {isMobile} />
{/snippet}

{#snippet failedCard()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.apps_app_failed()}
      titleId="st-err-title"
      text={p?.failure ?? ''}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={m.prof_retry()}
          icon="ti-refresh"
          busy={p?.retrying}
          busyLabel={m.prof_retrying()}
          {isMobile}
          onclick={() => void p?.retry()}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet goneCard()}
  <SettingsCard id="gone" labelledby="st-h1" {isMobile}>
    <SettingsEmpty icon="ti-map-question" title={m.apps_gone_title()} text={m.apps_gone_text()} {isMobile}>
      {#snippet actions()}
        <SettingsButton label={m.apps_gone_back()} icon="ti-arrow-left" href={LIST} {isMobile} />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet hero()}
  {#if v}
    <SettingsCard id="ahero" bare {isMobile}>
      <SettingsHero
        id="ahero"
        eyebrowLogo={LOGOS.hub}
        eyebrow={v.eyebrow}
        title={v.name}
        text={v.text}
        app={{ src: v.icon, grey: v.grey }}
        facts={v.facts}
        {isMobile}
      />
    </SettingsCard>
  {/if}
{/snippet}

{#snippet onSwitch()}
  <SettingsSwitch
    id="ap-sw"
    on={!!v?.on}
    labelledby="st-l-aon"
    describedby="st-d-aon"
    busy={p?.switching}
    onchange={() => p?.setEnabled(!v?.on)}
  />
{/snippet}

{#snippet statusCard()}
  {#if v}
    <SettingsCard
      id="astatus"
      title={m.apps_sec_status()}
      desc={m.apps_sec_status_desc()}
      tile={{ icon: v.status.icon, ...v.status.head }}
      banner={v.events
        ? { tone: 'err', icon: 'ti-alert-triangle', title: m.apps_events_title(), text: v.events }
        : null}
      {isMobile}
    >
      <SettingsRow
        id="aon"
        first
        label={m.apps_switch()}
        desc={v.on ? m.apps_switch_on_desc() : m.apps_switch_off_desc()}
        tile={{ icon: v.on ? 'ti-eye' : 'ti-eye-off' }}
        controls={onSwitch}
        {isMobile}
      />
      <SettingsRow
        id="astat"
        label={m.apps_fact_status()}
        desc={v.status.detail}
        chips={[v.status.chip]}
        tile={{ icon: v.status.icon, ...v.status.tile, shadow: 'none' }}
        {isMobile}
      />
    </SettingsCard>
  {/if}
{/snippet}

{#snippet version()}
  {#if v}
    <SettingsCard
      id="aver"
      title={m.apps_fact_version()}
      desc={m.apps_sec_version_desc()}
      tile={{ icon: 'ti-tag', ...PLAIN }}
      {isMobile}
    >
      <VersionRows v={v.version} first {isMobile} />
    </SettingsCard>
  {/if}
{/snippet}

{#snippet openApp()}
  <SettingsButton
    label={m.apps_open({ name: v?.name ?? '' })}
    tone="icon"
    icon="ti-arrow-up-right"
    iconOnly
    href={v?.open}
    {isMobile}
  />
{/snippet}

{#snippet connection()}
  {#if v}
    <SettingsCard
      id="aconn"
      title={m.apps_sec_connection()}
      desc={m.apps_sec_connection_desc()}
      tile={{ icon: 'ti-server', ...PLAIN }}
      {isMobile}
    >
      {#each v.connection as f, i (f.id)}
        <SettingsRow
          id={f.id}
          first={i === 0}
          label={f.label}
          val={f.value}
          valStyle={f.mono ? 'mono' : 'plain'}
          minHeight={58}
          controls={i === 0 && v.open ? openApp : undefined}
          {isMobile}
        />
      {/each}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet newCode()}
  <SettingsButton
    id="ap-newcode"
    label={m.apps_new_code()}
    tone={v?.paired ? 'quiet' : 'ink'}
    icon="ti-key"
    busy={p?.coding}
    busyLabel={m.apps_new_code_busy()}
    {isMobile}
    onclick={() => void makeCode()}
  />
{/snippet}

{#snippet pairing()}
  <SettingsCard
    id="apair"
    title={m.apps_pairing()}
    desc={m.apps_pairing_desc()}
    tile={{ icon: 'ti-key', ...PLAIN }}
    {isMobile}
  >
    <SettingsRow
      id="anew"
      first
      label={m.apps_pair_again()}
      desc={m.apps_pairing_paired_desc()}
      tile={{ icon: 'ti-refresh' }}
      stack
      controls={newCode}
      {isMobile}
    />
  </SettingsCard>
{/snippet}

{#snippet waiting()}
  {#if v}
    <SettingsCard
      id="apair"
      title={m.apps_pairing()}
      desc={m.apps_pairing_desc()}
      tile={{ icon: 'ti-key', ...ACCENT }}
      banner={{
        tone: 'info',
        icon: 'ti-plug',
        title: m.apps_pairing_waiting(),
        text: v.waiting,
        actions: newCode,
        spaced: 'none',
      }}
      {isMobile}
    />
  {/if}
{/snippet}

{#snippet entries()}
  {#if v}
    <SettingsCard
      id="aent"
      title={m.apps_sec_entries()}
      desc={m.apps_sec_entries_desc()}
      tile={{ icon: 'ti-layout-dashboard', ...PLAIN }}
      foot={v.entriesNote}
      {isMobile}
    >
      {#each v.entries as e, i (e.key)}
        <SettingsRow
          id="ae-{i}"
          first={i === 0}
          label={e.name}
          desc={e.desc}
          chips={e.chips}
          val={e.path}
          valStyle="mono"
          tile={{
            icon: 'ti-apps',
            img: e.icon ?? undefined,
            bg: 'var(--surface)',
            fg: 'var(--mfg)',
            shadow: 'none',
            rotate: e.tilt,
          }}
          {isMobile}
        />
      {/each}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet access()}
  {#if v}
    <SettingsCard
      id="aacc"
      title={m.apps_sec_access()}
      desc={m.apps_sec_access_desc()}
      tile={{ icon: 'ti-user-check', ...ACCENT }}
      foot={m.apps_default_note()}
      radio
      {isMobile}
    >
      {#each v.defaults as d, i (d.value)}
        <SettingsRow
          id="adef-{d.value}"
          first={i === 0}
          label={d.label}
          desc={d.desc}
          tile={{ icon: d.icon }}
          radio={{ checked: d.checked, onpick: () => p?.setDefault(d.value) }}
          {isMobile}
        />
      {/each}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet roles()}
  {#if v}
    <SettingsCard
      id="aroles"
      title={m.apps_roles()}
      desc={m.apps_roles_desc()}
      tile={{ icon: 'ti-user-shield', bg: 'var(--lavender)', fg: 'var(--lavender-ink)' }}
      {isMobile}
    >
      {#each v.roles as r, i (r.id)}
        <SettingsRow
          id="ar-{r.id}"
          first={i === 0}
          label={r.name}
          desc={r.desc}
          chips={r.chips}
          tile={{ icon: r.icon }}
          {isMobile}
        />
      {/each}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet manage()}
  <SettingsButton label={m.apps_manage_access()} icon="ti-users" href={USERS} {isMobile} />
{/snippet}

{#snippet peopleRetry()}
  <SettingsButton
    label={m.prof_retry()}
    icon="ti-refresh"
    busy={p?.people.busy}
    busyLabel={m.prof_retrying()}
    {isMobile}
    onclick={() => void p?.people.load()}
  />
{/snippet}

{#snippet people()}
  {#if v}
    {const who = $derived(v.people)}
    <SettingsCard
      id="awho"
      title={m.apps_sec_users()}
      desc={who?.count}
      tile={{ icon: 'ti-users', ...PLAIN }}
      head={manage}
      banner={p?.people.status === 'failed'
        ? {
            tone: 'err',
            icon: 'ti-cloud-off',
            title: m.apps_users_failed(),
            text: m.error_act(),
            actions: peopleRetry,
            spaced: 'none',
          }
        : null}
      {isMobile}
    >
      {#if p?.people.status === 'loading'}
        <LoadingRow id="aw-load" icon="ti-user" {isMobile} />
      {/if}
      {#each who?.rows ?? [] as u, i (u.id)}
        <SettingsRow
          id="aw-{u.id}"
          first={i === 0}
          label={u.name}
          desc={u.sub}
          chips={u.chips}
          val={u.role}
          valStyle="plain"
          tile={{
            text: u.avatar.initials,
            img: u.avatar.photo ?? undefined,
            bg: u.avatar.bg,
            fg: u.avatar.fg,
            shadow: 'var(--sh-edge)',
          }}
          nav={{
            href: resolve('/hub/admin/users/[id]', { id: u.id }),
            label: m.apps_user_open({ name: u.name, role: u.role }),
          }}
          {isMobile}
        />
      {/each}
      {#if who?.without}
        <SettingsRow
          id="awo"
          first={!who.rows.length}
          label={who.without.label}
          desc={who.without.names}
          tile={{ icon: 'ti-user-off', bg: 'var(--sunken)', fg: 'var(--mfg)', shadow: 'none' }}
          {isMobile}
        />
      {/if}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet source()}
  {#if p && v?.source}
    <SettingsCard
      id="asrc"
      title={v.source.title}
      desc={v.source.desc}
      tile={{ icon: 'ti-info-circle', ...PLAIN }}
      {isMobile}
    >
      <SourceRows
        name={v.name}
        source={v.source.code}
        onlicenses={v.source.licenses ? p.showLicenses : null}
        {isMobile}
      />
    </SettingsCard>
  {/if}
{/snippet}

{#snippet removeButton()}
  <SettingsButton
    id="st-dlgo-appRemove"
    label={m.apps_remove()}
    tone="danger"
    icon="ti-trash"
    {isMobile}
    onclick={() => p?.remove()}
  />
{/snippet}

{#snippet remove()}
  <SettingsCard
    id="arm"
    title={m.apps_sec_remove()}
    desc={m.apps_sec_remove_desc()}
    tile={{ icon: 'ti-trash', bg: 'var(--errfg)', fg: 'var(--surface)' }}
    danger
    {isMobile}
  >
    <SettingsRow
      id="armr"
      first
      label={m.apps_remove()}
      desc={m.apps_remove_desc()}
      tile={{ icon: 'ti-trash', bg: 'var(--errsoft)', fg: 'var(--errfg)', shadow: 'none' }}
      stack
      controls={removeButton}
      {isMobile}
    />
  </SettingsCard>
{/snippet}

{#snippet codeDialog(mobile: boolean)}
  {#if p?.shown}
    <SettingsFormDialog
      icon="ti-key"
      title={m.apps_code_title({ name: p.shown.name })}
      text={m.apps_code_text()}
      ok={m.sec_done()}
      okIcon="ti-check"
      single
      focus="ap-copy"
      onconfirm={() => p?.closeShown()}
      oncancel={() => p?.closeShown()}
      isMobile={mobile}
    >
      <PairingCode code={p.shown} oncopy={() => void p?.copyShown()} isMobile={mobile} />
    </SettingsFormDialog>
  {/if}
{/snippet}

{#if p}<PageLicenses {name} packages={p.licenses} />{/if}
<SettingsPage
  title={name || m.nav_apps()}
  cards={slots}
  crumb={{ label: m.nav_apps(), href: LIST }}
  titleHidden
  {isMobile}
/>
