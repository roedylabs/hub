<script lang="ts">
  import '@roedy/tokens/tokens.css';
  import '@roedy/ui/base.css';
  import { connectSettings } from '@roedy/ui';
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();

  connectSettings({ lang: () => 'de', mode: () => 'dark' });
</script>

{@render children()}

<style>
  /* The app's own colour, which wins over the tokens' default wherever this style sheet stands. */
  :global(:root) {
    --acc: #8fb8de;
    --accink: #0d2438;
  }
</style>
