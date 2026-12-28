<!--
  The version of an app, or of the hub: two rows of a card on their pages in
  Administration › Apps. What runs, with what the update check found as a chip
  (and why, if it knows nothing); with a newer version a second row for it,
  its release notes and the way to "How to update" on Administration ›
  Updates. Without one an arrow leads to the releases, if the source has a
  page with them.
-->
<script lang="ts">
  import { resolve } from '$app/paths';
  import { SettingsButton, SettingsRow, ui } from '@roedy/ui';
  import { HOW_TO_UPDATE } from '#lib/admin-updates.svelte.ts';
  import type { VersionValues } from '#lib/app-page.ts';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    v: VersionValues;
    /** No row stands above them in their card. */
    first?: boolean;
    isMobile: boolean;
  }

  let { v, first = false, isMobile }: Props = $props();
</script>

{#snippet releases()}
  <SettingsButton
    label={m.up_source_label({ name: v.name })}
    tone="icon"
    icon="ti-arrow-up-right"
    iconOnly
    href={v.releases}
    external
    {isMobile}
  />
{/snippet}

{#snippet update()}
  {#if v.newer?.notes}
    <SettingsButton
      label={m.up_notes()}
      name={m.up_notes_label({ name: v.name, version: v.newer.version })}
      icon="ti-arrow-up-right"
      href={v.newer.notes}
      external
      small
      {isMobile}
    />
  {/if}
  <SettingsButton
    id="ap-upd"
    label={m.apps_update_how()}
    icon="ti-terminal-2"
    href={resolve('/hub/admin/updates') + HOW_TO_UPDATE}
    small
    {isMobile}
  />
{/snippet}

<SettingsRow
  id="af-ver"
  {first}
  label={m.apps_fact_version()}
  chips={v.chip ? [v.chip] : []}
  desc={v.desc}
  val={v.version}
  valStyle="plain"
  minHeight={58}
  controls={v.releases ? releases : undefined}
  {isMobile}
/>
{#if v.newer}
  <SettingsRow
    id="af-new"
    label={m.apps_fact_latest()}
    val={v.newer.version}
    valStyle="plain"
    minHeight={58}
    stack={ui.isTight ? 'always' : true}
    controls={update}
    {isMobile}
  />
{/if}
