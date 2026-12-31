<!--
  Where the source code of an app, or of the hub, is: a row of a card that
  says under which license it is and where, and leads there in a new tab. On
  the page of an app in Administration › Apps it is the row "Source code"
  (`SourceRows`), on Account › General there is one for each, named like it.
-->
<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import { SettingsRow } from '@roedy/ui';
  import type { SourceCode } from '#lib/apps.ts';
  import { m } from '#lib/paraglide/messages.js';

  interface Props extends Pick<ComponentProps<typeof SettingsRow>, 'id' | 'first' | 'tile' | 'isMobile'> {
    /** The name of the app whose source code it is. */
    name: string;
    /** What the row says in its place, on a page that is about this app alone. */
    label?: string | undefined;
    source: SourceCode;
  }

  let { name, label = name, source, ...row }: Props = $props();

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

<SettingsRow
  {...row}
  {label}
  desc={m.apps_source_desc({ license: source.license, host: hostOf(source.url) })}
  nav={{ href: source.url, label: m.apps_source_open({ name }), icon: 'ti-arrow-up-right', external: true }}
/>
