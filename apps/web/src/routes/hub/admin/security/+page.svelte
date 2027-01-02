<!--
  Administration › Security: the rules that hold for every account – who
  must use multi-factor authentication. One card, a radio group of three
  options (nobody, administrators, everyone); the whole row picks, and a pick
  is saved at once ("Requirement saved"). "Everyone" asks first, saying how
  many accounts would set up an authenticator app at their next sign-in.
  While somebody must use it, a banner opens the card: the accounts the
  choice covers that have no app yet, by name, or "Everyone's set". If the
  choice or the accounts cannot be loaded the page says so and why, and tries
  again.
  State in `#lib/admin-security.svelte.ts`.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import {
    SettingsButton,
    SettingsCard,
    SettingsEmpty,
    SettingsPage,
    SettingsRow,
    ui,
    type IconName,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { AdminSecurity, MFA_REQUIRED, namesOf, type MfaRequired } from '#lib/admin-security.svelte.ts';
  import { retryOnReturn } from '#lib/load.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';

  const s = new AdminSecurity();
  const isMobile = $derived(ui.isMobile);

  onMount(() => {
    void s.load();
    const stopReturn = retryOnReturn(s);
    return () => {
      stopReturn();
      s.dispose();
    };
  });

  const OPTIONS: Record<MfaRequired, { icon: IconName; label: () => string; desc: () => string }> = {
    none: { icon: 'ti-shield', label: m.adsec_none, desc: m.adsec_none_desc },
    admins: { icon: 'ti-crown', label: m.adsec_admins, desc: m.adsec_admins_desc },
    all: { icon: 'ti-users', label: m.adsec_all, desc: m.adsec_all_desc },
  };

  /** What follows for the accounts the choice covers; none while nobody must use it. */
  const banner = $derived.by(() => {
    if (!s.mfa || s.mfa === 'none') return null;
    const who = namesOf(s.left);
    if (!s.left.length)
      return {
        tone: 'quiet' as const,
        icon: 'ti-shield-check' as const,
        title: m.adsec_set_title(),
        text: m.adsec_set_text(),
        spaced: 'rows' as const,
      };
    return {
      tone: 'info' as const,
      icon: 'ti-shield-plus' as const,
      title: m.adsec_next_title(),
      text: s.left.length === 1 ? m.adsec_next_one({ who }) : m.adsec_next_many({ who }),
      spaced: 'rows' as const,
    };
  });

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (s.status === 'failed') return [{ key: 'err', col: 'full', card: failed }];
    if (s.status !== 'ready') return [];
    return [{ key: 'mfa', col: 'L', card: required }];
  });
</script>

{#snippet failed()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.sec_load_failed()}
      titleId="st-err-title"
      text={s.failure}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={m.prof_retry()}
          icon="ti-refresh"
          busy={s.retrying}
          busyLabel={m.prof_retrying()}
          {isMobile}
          onclick={() => void s.retry()}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet required()}
  <SettingsCard
    id="osec"
    title={m.adsec_title()}
    desc={m.adsec_desc()}
    tile={{ icon: 'ti-shield-lock', bg: 'var(--surface)', fg: 'var(--fg)' }}
    {banner}
    foot={m.adsec_foot()}
    radio
    {isMobile}
  >
    {#each MFA_REQUIRED as value, i (value)}
      {const o = $derived(OPTIONS[value])}
      <SettingsRow
        id="mfa-{value}"
        first={i === 0}
        label={o.label()}
        desc={o.desc()}
        tile={{ icon: o.icon }}
        radio={{
          id: `mfa-r-${value}`,
          checked: s.mfa === value,
          opensDialog: value === 'all',
          onpick: () => s.pick(value),
        }}
        {isMobile}
      />
    {/each}
  </SettingsCard>
{/snippet}

<SettingsPage
  title={m.nav_security()}
  lead={m.nav_admin_security_desc()}
  cards={slots}
  loading={s.status === 'loading'}
  {isMobile}
/>
