<!--
  A card whose contents are still on their way when its page already shows: one
  quiet row in their place, until they are there or could not be loaded.
-->
<script lang="ts">
  import { SettingsRow, type IconName } from '@roedy/ui';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    id: string;
    /** The icon of the rows to come. */
    icon: IconName;
    /** What is on its way, where "Loading data …" says too little ("Loading devices…"). */
    label?: string | undefined;
    isMobile: boolean;
  }

  let { id, icon, label, isMobile }: Props = $props();
</script>

<div class="loading">
  <SettingsRow {id} first label={label ?? m.loading_data()} tile={{ icon }} {isMobile} />
</div>

<style>
  /* As pale as its text may be: below 0.64 the contrast in the light theme falls under 4.5:1. */
  .loading {
    opacity: 0.65;
  }
</style>
