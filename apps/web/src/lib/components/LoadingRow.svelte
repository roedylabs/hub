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
    isMobile: boolean;
  }

  let { id, icon, isMobile }: Props = $props();
</script>

<div class="loading">
  <SettingsRow {id} first label={m.loading_data()} tile={{ icon }} {isMobile} />
</div>

<style>
  .loading {
    opacity: 0.6;
  }
</style>
