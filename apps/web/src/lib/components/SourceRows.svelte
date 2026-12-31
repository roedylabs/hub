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

  /** Where the source code is: "GitHub", elsewhere the host of its address. */
  function hostOf(url: string): string {
    try {
      return new URL(url).host.replace(/^(www\.)?github\.com$/, 'GitHub');
    } catch {
      // Firefox refuses a few hosts that the hub lets an app name, such as "xn--a".
      return url;
    }
  }
</script>

{#if source}
  <SettingsRow
    id="as-code"
    first
    label={m.apps_source()}
    desc={m.apps_source_desc({ license: source.license, host: hostOf(source.url) })}
    tile={{ icon: 'ti-code' }}
    nav={{ href: source.url, label: m.apps_source_open({ name }), icon: 'ti-arrow-up-right', external: true }}
    {isMobile}
  />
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
