<!--
  In place of a page of Account that shows the account's settings, when those
  did not load: the page's own heading and what it is for, then one card that
  says so, with "Try again". The defaults would look like a choice, and what
  is changed on them stays in this browser. While the settings load again the
  button stays where it is, says so and keeps the focus. The frame decides
  when it shows and loads them (`routes/+layout.svelte`).
-->
<script lang="ts">
  import { SettingsButton, SettingsCard, SettingsEmpty, SettingsPage, ui, type SettingsCardSlot } from '@roedy/ui';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    /** The page's name and what it is for, as on the page itself. */
    title: string;
    lead: string;
    /** They are being loaded again. */
    busy: boolean;
    onretry: () => void;
  }

  let { title, lead, busy, onretry }: Props = $props();

  const isMobile = $derived(ui.isMobile);
  const cards: SettingsCardSlot[] = [{ key: 'err', col: 'full', card: failed }];
</script>

{#snippet failed()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.settings_load_failed()}
      titleId="st-err-title"
      text={m.prof_load_failed_text()}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={busy ? m.prof_retrying() : m.prof_retry()}
          icon="ti-refresh"
          {busy}
          {isMobile}
          onclick={onretry}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

<SettingsPage {title} {lead} {cards} {busy} {isMobile} />
