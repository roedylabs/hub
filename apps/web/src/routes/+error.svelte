<!--
  Error page of the router and of the gateway: an error the gateway answered a
  page load with (`gatewayErrorIn`, docs/app-contract.md › Errors), otherwise
  the router's own (unknown address 404, 500). "Try again" reloads the page.
  For maintenance mode (`maintenance`) it shows the administrators' notice and
  the expected end from `GET public/config` below its text.
-->
<script lang="ts">
  import { page } from '$app/state';
  import { api, errorCodeOf, ErrorView, gatewayErrorIn } from '@roedy/ui';
  import { maintenanceNote } from '#lib/maintenance-note.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session, type PublicConfig } from '#lib/state/session.svelte.ts';

  const code = $derived(gatewayErrorIn() ?? errorCodeOf(page.status));

  let config = $state<PublicConfig | null>(null);
  $effect(() => {
    if (code !== 'maintenance' || session.config) return;
    // Without it the page's own text is enough.
    api<PublicConfig>('GET', 'public/config').then(
      (loaded) => (config = loaded),
      () => {},
    );
  });
  const note = $derived(
    code === 'maintenance' ? maintenanceNote((session.config ?? config)?.maintenance, prefs.lang) : null,
  );
</script>

<ErrorView
  {code}
  appName={(session.config ?? config)?.name || session.appName}
  support={(session.config ?? config)?.org.email ?? null}
  {note}
/>
