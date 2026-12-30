<!--
  Step 2: name and email address of the administrator. A live preview of
  the new account sits above the fields (avatar with the initials, name,
  address, the role as a chip and what the account may do). The name
  (`NameField`) is checked while typing.
  Continue stays greyed out until the name and the address are valid; Enter
  then moves to the first empty or invalid field (`SetupFlow.submitAdmin`).

  Taken over from Roedy Mail (`apps/web/src/lib/components/setup/StepAdmin.svelte`).
-->
<script lang="ts">
  import AuthShell from '#lib/components/auth/AuthShell.svelte';
  import PreviewCard from '#lib/components/auth/PreviewCard.svelte';
  import { TextField } from '@roedy/ui';
  import { setupFrame } from '#lib/components/setup/frame.ts';
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import NameField from '#lib/components/setup/NameField.svelte';
  import { initials, normalizeName } from '#lib/name.ts';
  import { m } from '#lib/paraglide/messages.js';
  import type { Look } from '#lib/auth-layout.ts';
  import { deskLevels, mobLevels } from '#lib/components/setup/frame.ts';
  import { errorText, nameMessages, type SetupFlow } from '#lib/setup.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';

  let { flow, targets, hidden = false }: { flow: SetupFlow; targets: SetupTargets; hidden?: boolean } = $props();

  /** Per level: the rights row of the preview and the avatar's size in px. */
  type Extra = { rights: boolean; av: number };
  const DESK_X: Extra[] = [
    { rights: true, av: 56 },
    { rights: true, av: 54 },
    { rights: true, av: 50 },
    { rights: false, av: 48 },
    { rights: false, av: 44 },
    { rights: false, av: 42 },
    { rights: false, av: 40 },
  ];
  const MOB_X: Extra[] = [
    { rights: true, av: 52 },
    { rights: true, av: 48 },
    { rights: false, av: 44 },
    { rights: false, av: 40 },
  ];
  /** In one column the preview starts one section gap (`gap`) below the intro. */
  const desk = deskLevels(DESK_X).map((l) => ({ ...l, fieldsTop: l.gap }));
  const mob = mobLevels(MOB_X).map((l) => ({ ...l, fieldsTop: l.gap }));

  const name = $derived(normalizeName(flow.name));
  const email = $derived(flow.email.trim());
  const ini = $derived(initials(flow.name));
  /** The name's messages, one per problem (they change the content's height). */
  const nameErrs = $derived(nameMessages(flow.name));
  /** Only from the server (`setup/complete`): while typing the address shows no message. */
  const emailErr = $derived(errorText(flow.err.email));
</script>

{#snippet intro(short: boolean)}{short
    ? m.setup_admin_intro_short({ app: session.appName })
    : m.setup_admin_intro()}{/snippet}

<AuthShell
  {...setupFrame(flow, 2)}
  docTitle={m.setup_doc_title({ step: m.setup_step_admin() })}
  title={m.setup_admin_title()}
  {intro}
  {desk}
  {mob}
  contentKey={[nameErrs.join('\u0001'), emailErr ? 'e' : ''].join('|')}
  {hidden}
  primary={{ label: m.setup_next(), icon: 'ti-arrow-right', disabled: !flow.adminReady }}
  onsubmit={() => flow.submitAdmin()}
  onblocked={() => flow.submitAdmin()}
  reg={targets.reg}
>
  {#snippet fields(look: Look, level: number)}
    {@const table = look.mobile ? mob : desk}
    {@const x = table[Math.min(level, table.length - 1)]!}
    <!-- How the new account will look, filled live while typing (the fields say the same to screen readers). -->
    <PreviewCard
      avatar={{ initials: ini, icon: 'ti-user' }}
      first={{ text: name || m.setup_admin_preview_name(), empty: !name }}
      second={{ text: email || m.setup_email_placeholder(), empty: !email }}
      chip={{ icon: 'ti-shield-check', label: m.setup_admin_role() }}
      lower={x.rights
        ? [
            { icon: 'ti-users', text: m.setup_admin_right_users() },
            { icon: 'ti-settings', text: m.setup_admin_right_settings() },
          ]
        : undefined}
      size={x.av}
      narrow={look.mobile}
    />

    <div class="flds">
      <NameField {flow} {targets} />
      <TextField
        id="su-email"
        {@attach targets.reg('email')}
        label={m.setup_email_label()}
        icon="ti-mail"
        type="email"
        inputmode="email"
        name="email"
        autocomplete="username"
        placeholder={m.setup_email_placeholder()}
        value={flow.email}
        oninput={(value: string) => flow.edit('email', value)}
        error={emailErr}
      />
    </div>
  {/snippet}
</AuthShell>

<style>
  /* Fields */
  .flds {
    margin-top: var(--f-gap-m);
    display: flex;
    flex-direction: column;
    gap: var(--f-gap-f);
  }
</style>
