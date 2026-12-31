<!--
  Test host (`page.test.ts`, `a11y.test.ts`): the hub's page with its dialog
  (`ui.pageDialog`, the licenses) rendered next to it, on the phone in a
  sheet, as the layout does.
-->
<script lang="ts">
  import { Sheet, ui } from '@roedy/ui';
  import Page from './+page.svelte';

  const dialog = $derived(ui.pageDialog?.() ?? null);
</script>

<Page />
{#if dialog && ui.isMobile}
  <Sheet label={dialog.title} onclose={dialog.close} tall={dialog.tall}>{@render dialog.content(true)}</Sheet>
{:else if dialog}
  {@render dialog.content(false)}
{/if}
