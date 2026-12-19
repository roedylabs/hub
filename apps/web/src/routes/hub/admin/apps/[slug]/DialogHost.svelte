<!--
  Test host (`page.test.ts`, `a11y.test.ts`): the page of an app with its
  dialog (`ui.pageDialog`, the new pairing code) and the confirmation
  (`ui.confirm`, before switching off and removing) rendered next to it, as
  the layout does.
-->
<script lang="ts">
  import { confirmValues, SettingsDialog, ui } from '@roedy/ui';
  import Page from './+page.svelte';

  const dialog = $derived(ui.pageDialog?.() ?? null);
</script>

<Page />
{#if dialog}{@render dialog.content(ui.isMobile)}{/if}
{#if ui.confirm}
  {@const request = ui.confirm}
  {@const cf = confirmValues(request, true)}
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
