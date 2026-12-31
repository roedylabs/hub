<!--
  Administration › Apps › the hub itself: the hero (its logo, what it holds,
  chips for "Built in", the address, how many people use it and the version),
  on the left its entries – Start, Account and, for administrators, Admin – and
  its address with the version and what the update check found, on the right who
  has access – everyone with an account or an open invitation, by role – and its
  source code with the licenses of what it ships. It is built in, so there is
  nothing to switch, pair or remove, and the role in Users decides who opens
  Admin.

  "Apps" leads back on the desktop; on the phone the frame's bar does and shows
  the hub's name (`ui.pageName`). Who has access may still be loading when the
  rest shows, or have failed: its card says which. Flow in
  `#lib/hub-page.svelte.ts`, values in `#lib/app-page.ts`. The paired apps have
  their pages in `../[slug]`.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    LicenseDialogState,
    network,
    SettingsButton,
    SettingsCard,
    SettingsHero,
    SettingsPage,
    SettingsRow,
    Skeleton,
    ui,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { hubValues } from '#lib/app-page.ts';
  import { LOGOS } from '#lib/brand.ts';
  import LoadingRow from '#lib/components/LoadingRow.svelte';
  import PageLicenses from '#lib/components/PageLicenses.svelte';
  import SourceRows from '#lib/components/SourceRows.svelte';
  import VersionRows from '#lib/components/VersionRows.svelte';
  import { HubPage } from '#lib/hub-page.svelte.ts';
  import { LICENSE, licenses, SOURCE_URL } from '#lib/licenses.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  const p = new HubPage();
  const packages = new LicenseDialogState(licenses);
  const isMobile = $derived(ui.isMobile);
  const v = $derived(p.status === 'ready' ? hubValues(p) : null);

  onMount(() => {
    void p.start();
    ui.pageName = () => session.appName;
    const stopReturn = network.onReturn(() => p.reload());
    return () => {
      ui.pageName = null;
      stopReturn();
      p.dispose();
    };
  });

  const slots = $derived.by((): SettingsCardSlot[] => {
    // The skeleton only once the first load takes longer than its delay.
    if (!v) return p.loading.slow ? [{ key: 'load', col: 'full', card: skeleton }] : [];
    return [
      { key: 'ahero', col: 'full', card: hero },
      { key: 'aent', col: 'L', card: entries },
      { key: 'aconn', col: 'L', card: address },
      { key: 'awho', col: 'R', card: people },
      { key: 'asrc', col: 'R', card: source },
    ];
  });

  const PLAIN = { bg: 'var(--surface)', fg: 'var(--fg)' };
</script>

{#snippet skeleton()}
  <Skeleton set="ueb" {isMobile} />
{/snippet}

{#snippet hero()}
  {#if v}
    <SettingsCard id="ahero" bare {isMobile}>
      <SettingsHero
        id="ahero"
        eyebrowLogo={LOGOS.hub}
        eyebrow={m.apps_app()}
        title={session.appName}
        text={m.apps_hub_desc()}
        app={{ logo: LOGOS.hub }}
        facts={v.facts}
        {isMobile}
      />
    </SettingsCard>
  {/if}
{/snippet}

{#snippet entries()}
  {#if v}
    <SettingsCard
      id="aent"
      title={m.apps_sec_entries()}
      desc={m.apps_hub_entries_desc()}
      tile={{ icon: 'ti-layout-dashboard', ...PLAIN }}
      foot={m.apps_hub_entries_note()}
      {isMobile}
    >
      {#each v.entries as e, i (e.app)}
        <SettingsRow
          id="ae-{e.app}"
          first={i === 0}
          label={e.name}
          desc={e.desc}
          chips={e.chips}
          val={e.path}
          valStyle="mono"
          tile={{ logo: LOGOS[e.app] }}
          {isMobile}
        />
      {/each}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet openHub()}
  <SettingsButton
    label={m.apps_open({ name: session.appName })}
    tone="icon"
    icon="ti-arrow-up-right"
    iconOnly
    href={resolve('/hub/start')}
    {isMobile}
  />
{/snippet}

{#snippet address()}
  {#if v}
    <SettingsCard
      id="aconn"
      title={m.apps_hub_address()}
      desc={m.apps_hub_address_desc()}
      tile={{ icon: 'ti-server', ...PLAIN }}
      {isMobile}
    >
      <SettingsRow
        id="af-addr"
        first
        label={m.apps_fact_address()}
        val="/hub"
        valStyle="plain"
        minHeight={58}
        controls={openHub}
        {isMobile}
      />
      <VersionRows v={v.version} {isMobile} />
    </SettingsCard>
  {/if}
{/snippet}

{#snippet manage()}
  <SettingsButton label={m.apps_manage_access()} icon="ti-users" href={resolve('/hub/admin/users')} {isMobile} />
{/snippet}

{#snippet peopleRetry()}
  <SettingsButton
    label={m.prof_retry()}
    icon="ti-refresh"
    busy={p.people.busy}
    busyLabel={m.prof_retrying()}
    {isMobile}
    onclick={() => void p.people.load()}
  />
{/snippet}

{#snippet people()}
  {#if v}
    <SettingsCard
      id="awho"
      title={m.apps_sec_users()}
      desc={m.apps_hub_users_desc()}
      tile={{ icon: 'ti-user-check', bg: 'var(--acc)', fg: 'var(--accink)' }}
      head={manage}
      banner={p.people.status === 'failed'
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
      {#if v.people}
        <SettingsRow
          id="ah-user"
          first
          label={m.users_role_user()}
          desc={m.apps_hub_user_desc()}
          val={v.people.users}
          valStyle="plain"
          tile={{ icon: 'ti-user' }}
          {isMobile}
        />
        <SettingsRow
          id="ah-admin"
          label={m.users_role_admin()}
          desc={v.people.adminsDesc}
          val={v.people.admins}
          valStyle="plain"
          tile={{
            icon: 'ti-crown',
            bg: 'var(--lavender)',
            fg: 'var(--lavender-ink)',
            shadow: 'var(--sh-edge)',
          }}
          {isMobile}
        />
      {:else if p.people.status === 'loading'}
        <LoadingRow id="ah-load" icon="ti-user" {isMobile} />
      {/if}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet source()}
  <SettingsCard
    id="asrc"
    title={m.apps_sec_source()}
    desc={m.apps_hub_source_desc()}
    tile={{ icon: 'ti-info-circle', ...PLAIN }}
    {isMobile}
  >
    <SourceRows name={session.appName} source={SOURCE_URL} license={LICENSE} onlicenses={packages.show} {isMobile} />
  </SettingsCard>
{/snippet}

<PageLicenses name={session.appName} {packages} />
<SettingsPage
  title={session.appName}
  cards={slots}
  crumb={{ label: m.nav_apps(), href: resolve('/hub/admin/apps') }}
  titleHidden
  {isMobile}
/>
