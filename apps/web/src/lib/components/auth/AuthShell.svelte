<!--
  Frame of the steps of the setup and the invitation: a step of `@roedy/ui`
  (`SetupShell`) with the hub's logo and name. Its language and light/dark
  buttons set the settings of this browser (`prefs`), and the step's document
  title is the page's (`guest`).
-->
<script lang="ts">
  import { type ModeName, SetupShell } from '@roedy/ui';
  import type { ComponentProps } from 'svelte';
  import { LOGOS } from '#lib/brand.ts';
  import type { Lang } from '#lib/locale.ts';
  import { guest } from '#lib/state/guest.svelte.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  interface Props extends Omit<ComponentProps<typeof SetupShell>, 'logo' | 'appName' | 'onlang' | 'onmode'> {
    /** Document title of the step ("Setup token · Setup"). */
    docTitle: string;
  }

  let { docTitle, ...step }: Props = $props();

  $effect(() => guest.entitle(docTitle));
</script>

<SetupShell
  {...step}
  logo={LOGOS.hub}
  appName={session.appName}
  onlang={(lang: Lang) => prefs.set({ lang })}
  onmode={(mode: ModeName) => prefs.set({ mode })}
/>
