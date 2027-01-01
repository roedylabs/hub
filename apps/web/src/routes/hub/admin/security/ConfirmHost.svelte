<!--
  Test host (`a11y.test.ts`): the page with its confirmation (`ui.confirm`)
  rendered next to it, as the layout does.
-->
<script lang="ts">
  import { confirmValues, SettingsDialog, ui } from '@roedy/ui';
  import Page from './+page.svelte';
</script>

<Page />
{#if ui.confirm}
  {const request = $derived(ui.confirm)}
  {const cf = $derived(confirmValues(request, true))}
  <SettingsDialog
    icon={cf.icon}
    title={cf.title}
    text={cf.text}
    ok={cf.ok}
    tone={request.danger ? 'danger' : 'accent'}
    busy={ui.confirmBusy}
    onconfirm={() => ui.confirmOk()}
    oncancel={() => ui.confirmCancel()}
    isMobile={ui.isMobile}
  />
{/if}
