<!--
  Test host (`page.test.ts`, `a11y.test.ts`): the page of an app with its
  dialogs (`ui.pageDialog`, on the phone the licenses in a sheet, the new
  pairing code without one) and the confirmation (`ui.confirm`, before
  switching off and removing) rendered next to it, as the layout does.
-->
<script lang="ts">
  import { confirmValues, SettingsDialog, Sheet, ui } from '@roedy/ui';
  import Page from './+page.svelte';

  const dialog = $derived(ui.pageDialog?.() ?? null);
</script>

<Page />
{#if dialog && ui.isMobile && !dialog.bare}
  <Sheet label={dialog.title} onclose={dialog.close} tall={dialog.tall}>{@render dialog.content(true)}</Sheet>
{:else if dialog}
  {@render dialog.content(ui.isMobile)}
{/if}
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
