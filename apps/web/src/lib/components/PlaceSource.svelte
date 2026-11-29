<!--
  Credit for the places from GeoIP below the signed-in devices (Account › Security) and the audit log
  (`#lib/place-source.ts`): "IP geolocation by DB-IP" with a link to the database's maker.
-->
<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import type { PlaceSource } from '#lib/place-source.ts';

  let { source }: { source: PlaceSource } = $props();
</script>

<p class="place-source">
  {m.place_source()}
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the database maker's site, outside the hub -->
  <a href={source.url} target="_blank" rel="noopener noreferrer">{source.name}</a>
</p>

<style>
  .place-source {
    margin: 10px 4px 0;
    font-size: 12.5px;
    color: var(--mfg);
  }

  .place-source a {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .place-source a:hover {
    color: var(--fg);
  }
</style>
