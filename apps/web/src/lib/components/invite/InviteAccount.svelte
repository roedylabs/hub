<!--
  Step 2 of the invitation: the account. A live preview of the new account
  above the name field (avatar with the initials, the name, the invitation's
  address – it can't be changed, so it has no field –, the role as a chip and,
  at the roomier levels, "Roedy Hub" and who invited). The name comes
  from the invitation or what was typed before in this tab and is checked
  while typing (`NameField`). Continue stays greyed out until the name is
  valid; Enter then moves to the field or shows its messages
  (`InviteFlow.submitName`).

  Design: the "Roedy Hub" design canvas, page "Invitation", step 2.
-->
<script lang="ts">
  import AuthShell from '#lib/components/auth/AuthShell.svelte';
  import PreviewCard from '#lib/components/auth/PreviewCard.svelte';
  import NameField from '#lib/components/setup/NameField.svelte';
  import { setupFrame } from '#lib/components/setup/frame.ts';
  import type { SetupTargets } from '#lib/components/setup/targets.ts';
  import { type SetupLook, deskLevels, mobLevels } from '@roedy/ui';
  import type { InviteFlow } from '#lib/invite.svelte.ts';
  import { initials, normalizeName } from '#lib/name.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';
  import { nameMessages } from '#lib/wizard.svelte.ts';

  let { flow, targets, hidden = false }: { flow: InviteFlow; targets: SetupTargets; hidden?: boolean } = $props();

  /** Per level: the lower row of the preview and the avatar's size in px (as the setup's administrator). */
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
  const ini = $derived(initials(flow.name));
  /** The name's messages (they change the content's height). */
  const nameErrs = $derived(nameMessages(flow.name));
  /** "Invited by …": the inviter, or "your administrator" when their account is deleted. */
  const invitedBy = $derived(m.invite_invited_by({ from: flow.info?.inviter || m.invite_from_fallback() }));
</script>

{#snippet intro(short: boolean)}{short ? m.invite_account_intro_short() : m.invite_account_intro()}{/snippet}

<AuthShell
  {...setupFrame(flow, 2)}
  docTitle={m.invite_doc_title({ step: m.invite_step_account() })}
  title={m.invite_account_title()}
  {intro}
  {desk}
  {mob}
  contentKey={[nameErrs.join('\u0001'), flow.err.name ? 'e' : ''].join('|')}
  {hidden}
  primary={{ label: m.setup_next(), icon: 'ti-arrow-right', disabled: !flow.accountReady }}
  onsubmit={() => flow.submitName()}
  onblocked={() => flow.submitName()}
  reg={targets.reg}
>
  {#snippet fields(look: SetupLook, level: number)}
    {const table = $derived(look.mobile ? mob : desk)}
    {const x = $derived(table[Math.min(level, table.length - 1)]!)}
    <!-- How the new account will look, filled live while typing (the field says the same to screen readers). -->
    <PreviewCard
      avatar={{ initials: ini, icon: 'ti-user' }}
      first={{ text: name || m.setup_admin_preview_name(), empty: !name }}
      second={{ text: flow.email }}
      chip={flow.admin
        ? { icon: 'ti-shield-check', label: m.invite_role_admin() }
        : { icon: 'ti-user-check', label: m.invite_role_user() }}
      lower={x.rights
        ? [
            { icon: 'ti-building', text: session.appName },
            { icon: 'ti-mail-forward', text: invitedBy },
          ]
        : undefined}
      size={x.av}
      narrow={look.mobile}
    />
    <!-- The card is hidden from screen readers (the field says the name): the address and role it shows, said once. -->
    <p class="sr-only">{m.invite_account_sr({ email: flow.email, role: flow.roleName })}</p>

    <div class="flds">
      <NameField {flow} {targets} />
    </div>
  {/snippet}
</AuthShell>

<style>
  .flds {
    margin-top: var(--f-gap-m);
    display: flex;
    flex-direction: column;
    gap: var(--f-gap-f);
  }
</style>
