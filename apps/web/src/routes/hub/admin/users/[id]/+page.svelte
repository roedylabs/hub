<!--
  Administration › Users › a person (canvas "Administration", board
  `verwaltung-benutzer`, a person's page): the hero (the avatar on the
  person's colour, grey while suspended; "Account" or "Invitation", name,
  address, chips for role, status, multi-factor, the last activity or the
  validity, "You"), the role (radio rows; the own one locked, with "Edit your
  account"), app access (the hub's entries by the role, then a menu per paired
  app, applied at once), and on the
  right for an account "Sign-in & security" (devices, multi-factor with
  "Reset", the recovery codes as slots, "Password link"; a link the browser
  refused to copy opens under its row) and "Account" (suspend or reactivate,
  remove; not for the own one), for an invitation its validity, what needs
  doing (requested, expired, no system email, not sent) with its buttons, its
  link and "Revoke". "Users" leads back on the desktop;
  on the phone the frame's bar does and shows the person's name
  (`ui.pageName`). After removing or revoking the list opens with the toast.
  An ID the list does not have says so, with the way back. Flow in
  `#lib/users.svelte.ts` (`UsersPage.show`), values in `#lib/person.ts`.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    network,
    SettingsButton,
    SettingsCard,
    SettingsCodeSlots,
    SettingsEmpty,
    SettingsHero,
    SettingsPage,
    SettingsRow,
    SettingsSelect,
    ui,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { tiltOf } from '#lib/apps.ts';
  import { LOGOS } from '#lib/brand.ts';
  import LoadingRow from '#lib/components/LoadingRow.svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { personValues, type PersonButton, type PersonPage } from '#lib/person.ts';
  import { UsersPage } from '#lib/users.svelte.ts';

  const LIST = resolve('/hub/admin/users');
  const id = $derived(page.params.id ?? '');
  let p = $state.raw<UsersPage | null>(null);
  const isMobile = $derived(ui.isMobile);
  let now = $state(Date.now());

  // One state per person: another ID (history) starts afresh.
  $effect(() => {
    const up = new UsersPage();
    const shown = id;
    p = up;
    untrack(() => up.show(shown, () => void goto(LIST)));
    return () => up.dispose();
  });

  $effect(() => {
    const clock = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(clock);
  });
  onMount(() => network.onReturn(() => p?.reload()));

  const v = $derived<PersonPage>(p ? personValues(p, id, now) : { state: 'loading' });
  const u = $derived(v.state === 'ready' ? v.person : null);

  onMount(() => {
    // The phone's bar names this page in place of "Users"; while it loads or failed, "Users" stays.
    ui.pageName = () => (v.state === 'ready' ? v.person.name : v.state === 'gone' ? m.users_gone_title() : '');
    return () => {
      ui.pageName = null;
    };
  });

  const title = $derived(
    u
      ? u.name
      : v.state === 'gone'
        ? m.users_gone_title()
        : v.state === 'failed'
          ? m.users_load_failed()
          : m.nav_users(),
  );

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (v.state === 'failed') return [{ key: 'err', col: 'full', card: failed }];
    if (v.state === 'gone') return [{ key: 'gone', col: 'full', card: gone }];
    if (!u) return [];
    return [
      { key: 'hero', col: 'full', card: hero },
      { key: 'role', col: 'L', card: role },
      { key: 'access', col: 'L', card: access },
      ...(u.security ? [{ key: 'sec', col: 'R' as const, card: security }] : []),
      ...(u.invitation ? [{ key: 'inv', col: 'R' as const, card: invitation }] : []),
      ...(u.account ? [{ key: 'acct', col: 'R' as const, card: account }] : []),
    ];
  });
</script>

{#snippet buttons(list: PersonButton[])}
  {#each list as b (b.label)}
    <SettingsButton
      label={b.label}
      icon={b.icon}
      tone={b.tone}
      busy={b.busy}
      disabled={b.disabled}
      {isMobile}
      onclick={b.onclick}
    />
  {/each}
{/snippet}

{#snippet failed()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.users_load_failed()}
      titleId="st-err-title"
      text={v.state === 'failed' ? v.text : ''}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={m.error_retry()}
          icon="ti-refresh"
          {isMobile}
          onclick={() => {
            if (v.state === 'failed') v.retry();
          }}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet gone()}
  <SettingsCard id="gone" labelledby="st-h1" {isMobile}>
    <SettingsEmpty icon="ti-map-question" title={m.users_gone_title()} text={m.users_gone_text()} {isMobile}>
      {#snippet actions()}
        <SettingsButton label={m.users_gone_back()} icon="ti-arrow-left" href={LIST} {isMobile} />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

{#snippet hero()}
  {#if u}
    <SettingsCard id="uhero" bare {isMobile}>
      <SettingsHero
        id="uhero"
        eyebrowLogo={LOGOS.hub}
        eyebrow={u.eyebrow}
        title={u.name}
        text={u.sub}
        avatar={u.avatar}
        facts={u.facts}
        {isMobile}
      />
    </SettingsCard>
  {/if}
{/snippet}

{#snippet editMe()}
  <SettingsButton label={m.users_edit_me()} icon="ti-user-edit" href={resolve('/hub/account/profile')} {isMobile} />
{/snippet}

{#snippet role()}
  {#if u}
    <SettingsCard
      id="urole"
      title={m.users_role()}
      desc={u.roleDesc}
      tile={{ icon: 'ti-user-cog', bg: 'var(--acc)', fg: 'var(--accink)' }}
      head={u.isMe ? editMe : undefined}
      radio
      {isMobile}
    >
      {#each u.roles as r, i (r.role)}
        <SettingsRow
          id="role-{r.role}"
          first={i === 0}
          label={r.label}
          desc={r.desc}
          tile={{ icon: r.icon }}
          radio={{ checked: r.checked, disabled: u.isMe, onpick: r.pick }}
          {isMobile}
        />
      {/each}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet access()}
  {#if u}
    <SettingsCard
      id="uacc"
      title={m.users_access()}
      desc="{m.users_access_desc()} {m.users_access_hub()}"
      tile={{ icon: 'ti-grid-dots', bg: 'var(--surface)', fg: 'var(--fg)' }}
      {isMobile}
    >
      <!-- The hub's entries: the role decides, no menu. -->
      {#each u.hub as h, i (h.app)}
        <div class={{ no: !h.open }}>
          <SettingsRow
            id="acc-hub-{h.app}"
            first={i === 0}
            label={h.name}
            desc={h.desc}
            tile={{ logo: LOGOS[h.app] }}
            val={h.value}
            valStyle={h.open ? 'plain' : 'muted'}
            {isMobile}
          />
        </div>
      {/each}
      {#each u.access as a, i (a.slug)}
        <SettingsRow
          id="acc-{a.slug}"
          label={a.name}
          desc={a.desc}
          tile={{
            icon: 'ti-apps',
            img: a.icon ?? undefined,
            bg: 'var(--surface)',
            fg: 'var(--mfg)',
            shadow: 'var(--sh-edge)',
            rotate: tiltOf(i),
          }}
          stack="wide"
          {isMobile}
        >
          {#snippet controls()}
            <SettingsSelect
              id="st-pk-acc-{a.slug}"
              labelledby="st-l-acc-{a.slug}"
              options={a.options}
              value={a.value}
              wide={isMobile}
              {isMobile}
              onchange={a.pick}
            />
          {/snippet}
        </SettingsRow>
      {/each}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet detailsRetry()}
  <SettingsButton
    label={m.users_details_retry()}
    icon="ti-refresh"
    busy={u?.security?.retrying}
    busyLabel={m.prof_retrying()}
    {isMobile}
    onclick={() => u?.security?.retry()}
  />
{/snippet}

{#snippet mfaReset()}
  <SettingsButton
    id="st-dlgo-mfa"
    label={m.users_mfa_reset()}
    tone="dsoft"
    icon="ti-shield-off"
    {isMobile}
    onclick={() => u?.security?.reset()}
  />
{/snippet}

{#snippet codeSlots()}
  {#if u?.security?.slots}
    <SettingsCodeSlots
      left={u.security.slots.left}
      total={u.security.slots.total}
      label={u.security.codes}
      tone="accent"
    />
  {/if}
{/snippet}

{#snippet pwLink()}
  <SettingsButton
    id="st-dlgo-pwl"
    label={m.users_pw_link()}
    icon="ti-link"
    {isMobile}
    onclick={() => u?.security?.link()}
  />
{/snippet}

<!-- A password link the browser refused to copy: to copy with a new click, or to select by hand. -->
{#snippet keptLink()}
  {#if u?.security?.kept}
    <p class="note">{u.security.kept.note}</p>
    <div class="kept">
      <input
        type="text"
        readonly
        value={u.security.kept.url}
        aria-label={m.users_pw_link()}
        style:height="{isMobile ? 46 : 42}px"
        onfocus={(event) => event.currentTarget.select()}
      />
      <SettingsButton
        label={m.users_copy_link()}
        icon="ti-copy"
        tone="ink"
        {isMobile}
        onclick={() => u?.security?.copyKept()}
      />
    </div>
  {/if}
{/snippet}

{#snippet security()}
  {#if u?.security}
    {const s = $derived(u.security)}
    <SettingsCard
      id="usec"
      title={m.users_sec_title()}
      desc={m.users_sec_desc()}
      tile={{ icon: 'ti-shield-lock', bg: 'var(--sage)', fg: 'var(--sage-ink)' }}
      banner={s.failed
        ? {
            tone: 'err',
            icon: 'ti-cloud-off',
            title: m.users_details_failed(),
            text: m.error_act(),
            actions: detailsRetry,
          }
        : null}
      {isMobile}
    >
      {#if s.loading}
        <LoadingRow id="uload" icon="ti-devices" label={m.users_details_loading()} {isMobile} />
      {:else if !s.failed}
        <SettingsRow
          id="udev"
          first
          label={m.users_devices()}
          desc={s.devices}
          tile={{ icon: 'ti-devices' }}
          {isMobile}
        />
        <SettingsRow
          id="umfa"
          label={m.users_mfa()}
          desc={s.mfa ? m.users_mfa_on() : m.users_mfa_off()}
          tile={{ icon: s.mfa ? 'ti-shield-check' : 'ti-shield-off', fg: s.mfa ? 'var(--okfg)' : 'var(--mfg)' }}
          stack
          controls={s.canReset ? mfaReset : undefined}
          {isMobile}
        />
        <SettingsRow
          id="ucodes"
          label={s.codes}
          tile={{ icon: 'ti-key' }}
          extra={s.slots ? codeSlots : undefined}
          {isMobile}
        />
        {#if s.canLink}
          <SettingsRow
            id="upw"
            label={m.users_pw()}
            desc={s.pwDesc}
            tile={{ icon: 'ti-lock' }}
            stack
            controls={pwLink}
            editor={keptLink}
            editorOpen={!!s.kept}
            {isMobile}
          />
        {/if}
      {/if}
    </SettingsCard>
  {/if}
{/snippet}

{#snippet bannerButtons()}
  {@render buttons(u?.invitation?.banner?.buttons ?? [])}
{/snippet}

{#snippet linkButtons()}
  {@render buttons(u?.invitation?.linkButtons ?? [])}
{/snippet}

{#snippet revokeButton()}
  <SettingsButton
    id="st-dlgo-revoke"
    label={m.users_revoke_ok()}
    tone="dsoft"
    icon="ti-link-off"
    {isMobile}
    onclick={() => u?.invitation?.revoke()}
  />
{/snippet}

{#snippet invitation()}
  {#if u?.invitation}
    {const inv = $derived(u.invitation)}
    <SettingsCard
      id="uinv"
      title={m.users_invitation()}
      desc={m.users_invitation_desc()}
      tile={{ icon: 'ti-mail-forward', bg: 'var(--acc)', fg: 'var(--accink)' }}
      banner={inv.banner
        ? {
            tone: inv.banner.tone,
            icon: inv.banner.icon,
            title: inv.banner.title,
            text: inv.banner.text,
            actions: bannerButtons,
          }
        : null}
      {isMobile}
    >
      <SettingsRow
        id="uvalid"
        first
        label={inv.valid}
        desc={inv.invited}
        tile={{
          icon: inv.expired ? 'ti-clock-x' : 'ti-calendar-time',
          fg: inv.expired ? 'var(--errfg)' : 'var(--fg)',
        }}
        {isMobile}
      />
      {#if !inv.banner}
        <SettingsRow
          id="ulink"
          label={m.users_link()}
          desc={m.users_link_desc()}
          tile={{ icon: 'ti-link' }}
          stack
          controls={linkButtons}
          {isMobile}
        />
      {/if}
      <SettingsRow
        id="urevoke"
        label={m.users_revoke()}
        desc={m.users_revoke_desc()}
        tile={{ icon: 'ti-link-off', bg: 'var(--errsoft)', fg: 'var(--errfg)', shadow: 'none' }}
        stack
        controls={revokeButton}
        {isMobile}
      />
    </SettingsCard>
  {/if}
{/snippet}

{#snippet lockButton()}
  {#if u?.account?.locked}
    <SettingsButton label={m.users_unlock()} icon="ti-lock-open" {isMobile} onclick={() => u?.account?.unlock()} />
  {:else}
    <SettingsButton
      id="st-dlgo-lock"
      label={m.users_lock()}
      icon="ti-lock"
      {isMobile}
      onclick={() => u?.account?.lock()}
    />
  {/if}
{/snippet}

{#snippet removeButton()}
  <SettingsButton
    id="st-dlgo-remove"
    label={m.users_remove()}
    tone="danger"
    icon="ti-user-minus"
    {isMobile}
    onclick={() => u?.account?.remove()}
  />
{/snippet}

{#snippet account()}
  {#if u?.account}
    {const a = $derived(u.account)}
    <SettingsCard
      id="uacct"
      title={m.users_account()}
      desc={m.users_account_desc()}
      tile={{ icon: 'ti-user-x', bg: 'var(--errfg)', fg: 'var(--surface)' }}
      danger
      {isMobile}
    >
      <SettingsRow
        id="ulock"
        first
        label={a.locked ? m.users_unlock() : m.users_lock()}
        desc={a.lockDesc}
        tile={{ icon: a.locked ? 'ti-lock-open' : 'ti-lock' }}
        stack
        controls={lockButton}
        {isMobile}
      />
      <SettingsRow
        id="urm"
        label={m.users_remove()}
        desc={a.removeDesc}
        tile={{ icon: 'ti-user-minus', bg: 'var(--errsoft)', fg: 'var(--errfg)', shadow: 'none' }}
        stack
        controls={removeButton}
        {isMobile}
      />
    </SettingsCard>
  {/if}
{/snippet}

<SettingsPage
  {title}
  cards={slots}
  loading={v.state === 'loading'}
  crumb={{ label: m.nav_users(), href: LIST }}
  titleHidden
  {isMobile}
/>

<style>
  /* An entry the role doesn't open: its logo greyed, its text legible. */
  .no :global(.tile) {
    opacity: 0.5;
  }

  .note {
    margin: 0;
    font-size: 14px;
    line-height: 1.5;
    color: var(--mfg);
    text-wrap: pretty;
  }

  /* A password link the browser refused to copy, to select by hand: like the authenticator's key in Security. */
  .kept {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .kept input {
    flex: 1;
    min-width: 0;
    padding: 0 14px;
    border: none;
    border-radius: 14px;
    outline: none;
    background: var(--sunken);
    color: var(--fg);
    font-family: var(--font-mono);
    font-size: 13.5px;
    text-overflow: ellipsis;
    transition: box-shadow 220ms;
  }

  .kept input:focus {
    box-shadow:
      inset 0 0 0 1.5px var(--deep),
      0 0 0 4px var(--accsoft);
  }
</style>
