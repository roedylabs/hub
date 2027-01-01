<!--
  The source code of an app, or of the hub, and the licenses of what it
  ships: up to two rows of a card on its page in Administration › Apps, as an
  app may name only one of them. The first says under which license the source
  code is and where, and leads there in a new tab. The second opens "All
  licenses", which the page has beside its cards (`PageLicenses`).
-->
<script lang="ts">
  import { SettingsRow } from '@roedy/ui';
  import type { SourceCode } from '#lib/apps.ts';
  import SourceRow from '#lib/components/SourceRow.svelte';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    /** The app's name. */
    name: string;
    source: SourceCode | null;
    /** Opens the licenses of what the app ships; `null` without a list of them. */
    onlicenses: (() => void) | null;
    isMobile: boolean;
  }

  let { name, source, onlicenses, isMobile }: Props = $props();
</script>

{#if source}
  <SourceRow id="as-code" first label={m.apps_source()} {name} {source} tile={{ icon: 'ti-code' }} {isMobile} />
{/if}
{#if onlicenses}
  <SettingsRow
    id="as-lic"
    first={!source}
    label={m.apps_licenses()}
    desc={m.apps_licenses_desc({ name })}
    tile={{ icon: 'ti-license' }}
    nav={{
      id: 'st-dlgo-licenses',
      href: '#',
      label: m.apps_licenses_open(),
      onclick: (event: MouseEvent) => {
        event.preventDefault();
        onlicenses();
      },
    }}
    {isMobile}
  />
{/if}
