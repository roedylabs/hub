<!--
  "All licenses" of an app, or of the hub, over its page in Administration ›
  Apps while `packages` is open (`SourceRows` opens it): the layout draws it
  (`ui.pageDialog`), on the phone in a sheet. The page has it beside its cards,
  not in one of them: a window that gets wide enough for two columns mounts the
  cards anew, and the dialog stays as it is.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { LicensesDialog, ui, type LicenseDialogState } from '@roedy/ui';

  interface Props {
    /** The app's name. */
    name: string;
    /** The packages it ships, and what the dialog shows of them. */
    packages: LicenseDialogState;
  }

  let { name, packages }: Props = $props();

  $effect(() => {
    const { open, close } = packages;
    if (!open) return;
    const dialog = () => ({ title: packages.values(name).title, close, content: licenses, tall: true });
    untrack(() => (ui.pageDialog = dialog));
    return () => {
      // Another dialog of the page may stand in its place by now.
      if (ui.pageDialog === dialog) ui.pageDialog = null;
    };
  });
</script>

{#snippet licenses(mobile: boolean)}
  <LicensesDialog lic={packages.values(name)} {mobile} />
{/snippet}
