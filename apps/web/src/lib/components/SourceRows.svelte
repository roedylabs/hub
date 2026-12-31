<!--
  The source code of an app, or of the hub, and the licenses of what it
  ships: two rows of a card on its page in Administration › Apps. The first
  says under which license the source code is and where, and leads there in a
  new tab. The second opens "All licenses", which the page has beside its cards
  (`PageLicenses`).
-->
<script lang="ts">
  import { SettingsRow } from '@roedy/ui';
  import { m } from '#lib/paraglide/messages.js';

  interface Props {
    /** The app's name. */
    name: string;
    /** The address of its source code. */
    source: string;
    /** The license that is under, e.g. "AGPL-3.0". */
    license: string;
    /** Opens the licenses of what the app ships. */
    onlicenses: () => void;
    isMobile: boolean;
  }

  let { name, source, license, onlicenses, isMobile }: Props = $props();

  /** Where the source code is: "GitHub", elsewhere the host of its address. */
  const host = $derived(new URL(source).host.replace(/^(www\.)?github\.com$/, 'GitHub'));
</script>

<SettingsRow
  id="as-code"
  first
  label={m.apps_source()}
  desc={m.apps_source_desc({ license, host })}
  tile={{ icon: 'ti-code' }}
  nav={{ href: source, label: m.apps_source_open({ name }), icon: 'ti-arrow-up-right', external: true }}
  {isMobile}
/>
<SettingsRow
  id="as-lic"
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
