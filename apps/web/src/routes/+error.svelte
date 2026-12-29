<!--
  Error page of the router and of the gateway: an error the gateway answered a
  page load with (`gatewayErrorIn`, docs/app-contract.md › Errors), otherwise
  the router's own (unknown address 404, 500). "Try again" reloads the page.
  When a file of the page did not load as the connection was lost
  (`hooks.client.ts`), the offline page, which reloads it by itself once the
  hub answers.
  It carries the hub's brand (its logo and "Roedy Hub"), and for maintenance
  mode (`maintenance`) the administrators' notice and the expected end below
  its text – both from `GET public/config`, which the layout loads for the
  router's errors and the page itself for the gateway's (the layout loads
  nothing there, not even the session). The banner is the layout's notice bar
  above the page, which leaves maintenance mode out on the maintenance page:
  the card has the notice. The card shows once the configuration is there or
  could not be loaded, so that nothing appears under the eyes; the gateway's
  waits for it five seconds at most (`CONFIG_WAIT_MS`).
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { page } from '$app/state';
  import { errorCodeOf, ErrorView, gatewayErrorIn } from '@roedy/ui';
  import { LOGOS } from '#lib/brand.ts';
  import { maintenanceNote } from '#lib/maintenance-note.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  const gateway = gatewayErrorIn();
  const code = $derived(gateway ?? (page.error?.offline ? 'offline' : errorCodeOf(page.status)));

  /** The gateway's error: the page loaded the configuration (or tried to). */
  let loaded = $state(false);
  $effect(() => {
    if (!gateway) return;
    untrack(() => void session.loadConfig().finally(() => (loaded = true)));
  });

  /** The configuration is there, or could not be loaded: the card shows. */
  const settled = $derived(
    !!session.config || (gateway ? loaded : session.status === 'ready' || session.status === 'error'),
  );
  const note = $derived(code === 'maintenance' ? maintenanceNote(session.maintenance, prefs.lang) : null);
</script>

{#if settled}
  <ErrorView {code} logo={LOGOS.hub} appName={session.appName} {note} />
{/if}
