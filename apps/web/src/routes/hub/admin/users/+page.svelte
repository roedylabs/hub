<!--
  Administration › Users (canvas "Administration", board `verwaltung-benutzer`):
  everyone with an account and every open invitation in one list. Without
  system email a notice above it leads to Administration › Email. The list is
  one card named by the page's heading: the search and the status filter
  (`SettingsFilterChips`, one status at a time, each with how many of the
  search's hits it holds) on top,
  on the desktop the head with "Select all" and the sortable columns Name,
  Role and Status, then one row per person – the check box, the avatar (the
  own account with the green dot), name and address, the role with the shield
  for multi-factor, the status and under it when last active or what an
  invitation needs. The row opens the person's page; on the phone and on the
  smallest desktop (`folded`) the avatar is the check box, and role and status
  share a line. Where the columns have less room than drawn, a text takes two
  lines. "Invite" is the page's main action (`ui.pageAction`), not while the
  list failed to load. A slow first load shows the list's skeleton, a failed
  one its card with "Try again", busy until the answer.

  A selection shows its bar at the bottom (`SettingsSelectionBar`): Change
  role (a list above the bar: arrows move, Escape closes, a click elsewhere
  too; it stays open under "No connection"), App access, Suspend or
  Reactivate, Remove; Escape clears it. Invite, its result (each address not
  sent by email with "Copy link") and the selection's app access are form
  dialogs (`SettingsFormDialog` through `ui.pageDialog`); each app's access is
  a menu, the last of more than two opening upwards. When the connection
  returns (`network.onReturn`) the page loads again. Flow and values in
  `#lib/users.svelte.ts`.
-->
<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    closeOnOutside,
    emailParts,
    Icon,
    network,
    radiogroup,
    SettingsButton,
    SettingsCard,
    SettingsEmpty,
    SettingsField,
    SettingsFilterChips,
    SettingsFormDialog,
    SettingsPage,
    SettingsRow,
    SettingsSelect,
    SettingsSelectionBar,
    Skeleton,
    tooltip,
    ui,
    type SettingsAction,
    type SettingsCardSlot,
    type SettingsSelectionAction,
  } from '@roedy/ui';
  import { tiltOf } from '#lib/apps.ts';
  import { m } from '#lib/paraglide/messages.js';
  import {
    rowsValues,
    UsersPage,
    usersValues,
    type AccessMenu,
    type RoleCard,
    type UserRow,
  } from '#lib/users.svelte.ts';

  const p = new UsersPage();
  /** Clock for the rows' times and the expiry of invitations, every 30 seconds. */
  let now = $state(Date.now());
  // The rows separately: typing in a dialog or in the search's field does not rebuild them.
  const rows = $derived(rowsValues(p, now));
  const v = $derived(usersValues(p));
  const sel = $derived(v.selection);
  const isMobile = $derived(ui.isMobile);
  /** The rows as on the phone: the smallest desktop has no room for the columns either. */
  const folded = $derived(isMobile || ui.isSmallDesktop);
  const failed = $derived(p.status === 'failed');

  const action = $derived<SettingsAction | null>(
    failed ? null : { id: 'ad-invite', label: m.users_invite(), icon: 'ti-user-plus', onclick: () => p.openInvite() },
  );

  onMount(() => {
    p.start();
    const clock = setInterval(() => (now = Date.now()), 30_000);
    ui.pageAction = () => action;
    const stopReturn = network.onReturn(() => p.reload());
    return () => {
      clearInterval(clock);
      stopReturn();
      ui.pageAction = null;
      p.dispose();
    };
  });

  /** The columns' head goes when the window is made smaller: a focus in it goes to the page's heading, not to `body`. */
  let head = $state<HTMLElement>();
  $effect.pre(() => {
    if (!folded || !untrack(() => head)?.contains(document.activeElement)) return;
    void tick().then(() => document.getElementById('st-h1')?.focus({ preventScroll: true }));
  });

  /** The dialog over the page: "Invite people", its result, or the selection's app access. */
  const dialog = $derived(v.invite ? 'invite' : v.result ? 'result' : v.bulkAccess ? 'access' : null);
  $effect(() => {
    const kind = dialog;
    if (!kind) return;
    untrack(() => {
      ui.pageDialog = () => ({
        title:
          kind === 'invite'
            ? m.users_invite_title()
            : kind === 'result'
              ? (v.result?.title ?? '')
              : (v.bulkAccess?.title ?? ''),
        close:
          kind === 'invite'
            ? () => p.closeInvite()
            : kind === 'result'
              ? () => p.closeResult()
              : () => p.closeBulkAccess(),
        content: kind === 'invite' ? inviteDialog : kind === 'result' ? resultDialog : accessDialog,
        bare: true,
      });
    });
    return () => {
      ui.pageDialog = null;
    };
  });

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (failed) return [{ key: 'err', col: 'full', card: failedCard }];
    // The list's skeleton only once the first load takes longer than the skeleton's delay.
    if (p.status !== 'ready') return p.loading.slow ? [{ key: 'load', col: 'full', card: skeleton }] : [];
    return [
      ...(v.noMail ? [{ key: 'nomail', col: 'full' as const, card: noMail }] : []),
      { key: 'people', col: 'full', card: list },
    ];
  });

  const barActions = $derived.by((): SettingsSelectionAction[] => {
    if (!sel) return [];
    const out: SettingsSelectionAction[] = [
      {
        id: 'ad-sel-role',
        icon: 'ti-user-cog',
        label: m.users_role_change(),
        short: m.users_head_role(),
        popup: 'listbox',
        expanded: sel.rolesOpen,
        onclick: sel.toggleRoles,
      },
    ];
    if (sel.canAccess) {
      out.push({
        id: 'ad-sel-acc',
        icon: 'ti-grid-dots',
        label: m.users_access_bulk(),
        short: m.users_access_bulk_short(),
        onclick: sel.access,
      });
    }
    if (sel.canLock) out.push({ id: 'st-dlgo-lockMany', icon: 'ti-lock', label: m.users_lock(), onclick: sel.lock });
    if (sel.canUnlock)
      out.push({ id: 'ad-sel-unlock', icon: 'ti-lock-open', label: m.users_unlock(), onclick: sel.unlock });
    out.push({ id: 'st-dlgo-removeMany', icon: 'ti-user-minus', label: m.users_remove(), onclick: sel.remove });
    return out;
  });

  // ---- The search ----

  let search = $state<HTMLInputElement>();

  function searchKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !v.q) return;
    event.preventDefault();
    event.stopPropagation();
    v.setQuery('');
  }

  function clearSearch() {
    v.setQuery('');
    search?.focus();
  }

  // ---- The selection's list of roles ----

  let roles = $state<HTMLElement>();
  const roleButton = () => document.getElementById('ad-sel-role');

  // Opened, the list takes the focus on the chosen role (the first while the selection's roles differ): at once, any
  // later it could take it from "No connection", under which the list stays open.
  $effect(() => {
    const list = roles;
    if (!list) return;
    untrack(() => {
      const options = list.querySelectorAll<HTMLElement>('[role="option"]');
      (list.querySelector<HTMLElement>('[aria-selected="true"]') ?? options[0])?.focus();
    });
  });

  function pickRole(role: RoleCard) {
    role.pick();
    roleButton()?.focus();
  }

  function rolesKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      p.closeRoles();
      roleButton()?.focus();
      return;
    }
    const options = [...(roles?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const at = options.indexOf(document.activeElement as HTMLElement);
    const n = options.length;
    let to: number | null = null;
    if (event.key === 'ArrowDown') to = at < 0 ? 0 : (at + 1) % n;
    else if (event.key === 'ArrowUp') to = at < 0 ? n - 1 : (at - 1 + n) % n;
    else if (event.key === 'Home') to = 0;
    else if (event.key === 'End') to = n - 1;
    if (to === null) return;
    event.preventDefault();
    options[to]?.focus();
  }

  // ---- "Invite people" ----

  let emails = $state<HTMLInputElement>();

  /** A click into the addresses' frame (beside the chips) focuses the field. */
  function boxClick(event: MouseEvent) {
    if (event.target === event.currentTarget) emails?.focus();
  }
</script>

{#snippet avatar(r: UserRow)}
  <span class={['av', { locked: r.state === 'locked' }]} style:background={r.bg} style:color={r.fg} aria-hidden="true">
    {#if r.photo}<img src={r.photo} alt="" />{:else}{r.initials}{/if}
    {#if r.online}<span class="online"></span>{/if}
  </span>
{/snippet}

{#snippet meChip(r: UserRow)}
  {#if r.isMe}<span class="me">{m.users_me()}</span>{/if}
{/snippet}

<!-- A name or an address: where it has no room in one line, it breaks after "@" and ".". -->
{#snippet whole(text: string)}
  {#each emailParts(text) as part, i (i)}{#if i}<wbr aria-hidden="true" />{/if}{part}{/each}
{/snippet}

{#snippet row(r: UserRow)}
  <li class={['row', { sel: r.sel, mob: folded }]}>
    <a class="go" href={resolve('/hub/admin/users/[id]', { id: r.id })} aria-label={r.aria}></a>
    <!-- One check box in both forms: it keeps the focus while the window is made smaller or wider. -->
    <span class="ck">
      <button
        type="button"
        class={folded ? 'mck' : 'chk'}
        role="checkbox"
        aria-checked={r.sel}
        aria-disabled={r.isMe ? 'true' : undefined}
        aria-label={r.ckLabel}
        {@attach tooltip(() => (r.isMe && !isMobile ? r.ckLabel : undefined))}
        onclick={(event) => {
          // Safari gives a button no focus for a click, and the selection's bar keeps clear of what has it.
          event.currentTarget.focus();
          r.togSel();
        }}
      >
        {#if folded}
          <span
            class={['mav', { on: r.sel, locked: r.state === 'locked' && !r.sel }]}
            style:background={r.sel ? undefined : r.bg}
            style:color={r.sel ? undefined : r.fg}
            aria-hidden="true"
          >
            {#if r.sel}<Icon name="ti-check" />{:else if r.photo}<img src={r.photo} alt="" />{:else}{r.initials}{/if}
            {#if r.online}<span class="online"></span>{/if}
          </span>
        {:else}
          <span class={['box', { on: r.sel }]} aria-hidden="true"><Icon name="ti-check" /></span>
        {/if}
      </button>
    </span>
    {#if !folded}
      <div class="who">
        {@render avatar(r)}
        <span class="names">
          <span class="nline"><span class="name">{@render whole(r.name)}</span>{@render meChip(r)}</span>
          <span class="sub">{@render whole(r.sub)}</span>
        </span>
      </div>
      <span class="role">
        <span class="ricon" aria-hidden="true"><Icon name={r.roleIcon} /></span>
        <span class="rl">{r.role}</span>
        {#if r.mfa}
          <span class="mfa" {@attach tooltip(() => m.users_mfa_on())}>
            <Icon name="ti-shield-check" /><span class="sr-only">{m.users_mfa_on()}</span>
          </span>
        {/if}
      </span>
      <span class="status">
        <span class="st {r.state}">
          {#if r.state === 'locked'}<Icon name="ti-lock" />{:else}<span class="dot" aria-hidden="true"
            ></span>{/if}{r.st}
        </span>
        <span class="last {r.lastTone}">{r.last}</span>
      </span>
    {:else}
      <div class="mtext">
        <span class="nline"><span class="name">{@render whole(r.name)}</span>{@render meChip(r)}</span>
        <span class="mline">
          {r.role}{#if r.mfa}<span class="mmfa">
              <Icon name="ti-shield-check" /><span class="sr-only">{m.users_mfa_on()}</span>
            </span>{/if}&nbsp;· <span class="mst {r.state}">{r.st}</span>{#if r.extra}<span class="mx {r.lastTone}">
              {`\u00a0· ${r.extra}`}
            </span>{/if}
        </span>
      </div>
    {/if}
    <span class="chev" aria-hidden="true"><Icon name="ti-chevron-right" /></span>
  </li>
{/snippet}

{#snippet resetFilter()}
  <SettingsButton label={m.users_reset_filter()} icon="ti-x" {isMobile} onclick={() => v.empty?.reset()} />
{/snippet}

{#snippet list()}
  <SettingsCard id="people" labelledby="st-h1" pad="none" {isMobile}>
    <div class={['people', { mob: isMobile }]}>
      <div class="tools">
        <div class={['search', { q: !!v.q }]}>
          <label for="ad-q" class="sr-only">{m.users_search_label()}</label>
          <span class="sicon" aria-hidden="true"><Icon name="ti-search" /></span>
          <input
            bind:this={search}
            id="ad-q"
            type="search"
            value={v.q}
            placeholder={isMobile ? m.users_search_placeholder_mobile() : m.users_search_placeholder()}
            autocomplete="off"
            spellcheck="false"
            oninput={(event) => v.setQuery(event.currentTarget.value)}
            onkeydown={searchKey}
          />
          {#if v.q}
            <button
              type="button"
              class="qx"
              aria-label={m.users_search_clear()}
              {@attach tooltip(() => m.users_search_clear())}
              onclick={clearSearch}
            >
              <Icon name="ti-x" />
            </button>
          {/if}
        </div>
        <div class="flt">
          <SettingsFilterChips single label={m.users_filter_label()} {...v.filter} {isMobile} />
        </div>
      </div>
      {#if v.hasRows && !folded}
        <div class="thead" bind:this={head}>
          <span class="ck">
            <button
              type="button"
              class="chk"
              role="checkbox"
              aria-checked={v.all.on}
              aria-disabled={v.all.disabled ? 'true' : undefined}
              aria-label={m.users_select_all()}
              {@attach tooltip(() => m.users_select_all())}
              onclick={v.all.toggle}
            >
              <span class={['box', { on: v.all.on !== false }]} aria-hidden="true"><Icon name={v.all.icon} /></span>
            </button>
          </span>
          {#each v.heads as h (h.key)}
            <span class="hcell">
              <button
                type="button"
                class={['sort', { on: h.on, asc: h.asc, first: h.key === 'name' }]}
                aria-pressed={h.on}
                aria-label={h.aria}
                onclick={h.sort}
              >
                <span>{h.label}</span><Icon name="ti-arrow-down" />
              </button>
            </span>
          {/each}
          <span></span>
        </div>
      {/if}
      {#if v.empty}
        <SettingsEmpty
          icon={v.empty.query ? 'ti-user-search' : 'ti-users'}
          title={v.empty.title}
          text={v.empty.text}
          actions={v.empty.canReset ? resetFilter : undefined}
          {isMobile}
        />
      {:else}
        <ul class="rows" aria-label={m.nav_users()}>
          {#each rows as r (r.id)}
            {@render row(r)}
          {/each}
        </ul>
      {/if}
    </div>
  </SettingsCard>
{/snippet}

{#snippet noMailGo()}
  <SettingsButton
    id="ad-nomail"
    label={m.users_no_mail_go()}
    icon="ti-mail-cog"
    tone="ink"
    href={resolve('/hub/admin/email')}
    {isMobile}
  />
{/snippet}

{#snippet noMail()}
  <SettingsCard
    id="nomail"
    plain
    banner={{
      tone: 'info',
      icon: 'ti-mail-off',
      title: m.users_no_mail_title(),
      text: m.users_no_mail_text(),
      actions: noMailGo,
    }}
    {isMobile}
  />
{/snippet}

{#snippet skeleton()}
  <Skeleton set="list" {isMobile} />
{/snippet}

{#snippet failedCard()}
  <!-- In a card without a head, named by its title. -->
  <SettingsCard id="err" labelledby="st-err-title" {isMobile}>
    <SettingsEmpty
      icon="ti-cloud-off"
      tone="var(--danger)"
      title={m.users_load_failed()}
      titleId="st-err-title"
      text={p.failure}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={p.retrying ? m.users_retrying() : m.error_retry()}
          icon="ti-refresh"
          busy={p.retrying}
          {isMobile}
          onclick={() => void p.retryList()}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

<!--
  The apps' menus of a dialog, on its sunken box: per app its tile, name and description, the menu beside them (under
  them on the phone); the light pill on the phone too, there without its shadow.
-->
{#snippet accessBox(menus: AccessMenu[], mobile: boolean)}
  <div class={['abox', { mob: mobile }]}>
    {#each menus as a, i (a.slug)}
      <div class="arow">
        <div class="aapp">
          <span class="atile" aria-hidden="true" style:transform="rotate({tiltOf(i)}deg)">
            {#if a.icon}<img src={a.icon} alt="" />{:else}<Icon name="ti-apps" />{/if}
          </span>
          <span class="atext">
            <span id="st-l-fm-{a.slug}" class="aname">{a.name}</span>
            {#if a.desc}<span class="adesc">{a.desc}</span>{/if}
            {#if a.err}<span class="aerr" role="alert">{a.err}</span>{/if}
          </span>
        </div>
        <div class="apick">
          <SettingsSelect
            id="st-pk-fm-{a.slug}"
            labelledby="st-l-fm-{a.slug}"
            options={a.options}
            value={a.value}
            muted={a.muted}
            up={a.up}
            wide
            isMobile={false}
            onchange={a.pick}
          />
        </div>
      </div>
    {/each}
  </div>
{/snippet}

{#snippet inviteDialog(mobile: boolean)}
  {#if v.invite}
    {const f = $derived(v.invite)}
    <SettingsFormDialog
      icon="ti-user-plus"
      title={m.users_invite_title()}
      text={f.text}
      ok={f.ok}
      okIcon={f.okIcon}
      disabled={f.disabled}
      busy={f.busy}
      busyLabel={m.users_invite_sending()}
      focus="ad-em"
      onconfirm={f.send}
      oncancel={f.cancel}
      isMobile={mobile}
    >
      <div class="fgroup">
        <label id="ad-em-l" for="ad-em" class="flabel">{m.users_invite_emails()}</label>
        <!-- The frame only forwards a click beside the chips to the field, which has the keyboard. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class={['emails', { bad: f.errs.length > 0, mob: mobile }]} onclick={boxClick}>
          {#each f.chips as c (c.email)}
            <span class={['chip', { bad: c.bad }]}>
              {#if c.bad}<Icon name="ti-alert-circle" />{/if}
              <span class="ctext">{c.email}</span>
              <button
                type="button"
                class="cx"
                aria-label={c.rmLabel}
                {@attach tooltip(() => c.rmLabel)}
                onclick={() => {
                  c.remove();
                  emails?.focus();
                }}
              >
                <Icon name="ti-x" />
              </button>
            </span>
          {/each}
          <!-- Its blur may come once the dialog is gone (the focus goes back to "Invite"): through the page's values. -->
          <input
            bind:this={emails}
            id="ad-em"
            type="text"
            inputmode="email"
            bind:value={() => f.email, f.onEmail}
            placeholder={f.placeholder}
            aria-invalid={f.errs.length ? 'true' : undefined}
            aria-describedby={f.errs.length ? 'ad-em-h ad-em-e' : 'ad-em-h'}
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            onkeydown={f.key}
            onblur={() => v.invite?.blur()}
          />
        </div>
        <span id="ad-em-h" class="fhint">{mobile ? f.hintMobile : f.hint}</span>
        {#if f.errs.length}
          <div id="ad-em-e" role="alert">
            <ul class="ferrs">
              {#each f.errs as e (e)}
                <li><Icon name="ti-x" /><span>{e}</span></li>
              {/each}
            </ul>
          </div>
        {/if}
      </div>
      <div class="fname">
        <SettingsField
          id="ad-nm"
          label={m.users_invite_name()}
          optional
          value={f.name}
          oninput={f.onName}
          placeholder={f.namePlaceholder}
          disabled={f.nameOff}
          onenter={f.send}
          isMobile={mobile}
        />
      </div>
      <div class="fgroup boxed">
        <span id="ad-r-l" class="flabel">{m.users_invite_role()}</span>
        <div class={['roles', { mob: mobile }]} role="radiogroup" aria-labelledby="ad-r-l" {@attach radiogroup()}>
          {#each f.roles as r (r.role)}
            <SettingsRow
              id="inv-r-{r.role}"
              label={r.label}
              desc={r.desc}
              weight={800}
              tile={{ icon: r.icon, size: 38, radius: 13, shadow: 'var(--sh-edge)' }}
              radio={{ id: `ad-r-${r.role}`, checked: r.on, card: true, onpick: r.pick }}
              isMobile={mobile}
            />
          {/each}
        </div>
      </div>
      {#if f.access.length}
        <div class="fgroup boxed" role="group" aria-labelledby="ad-acc-l">
          <div class="ahead">
            <span id="ad-acc-l" class="flabel">{m.users_invite_access()}</span>
            <span class="fhint">{m.users_invite_access_hint()} {m.users_access_hub()}</span>
          </div>
          {@render accessBox(f.access, mobile)}
        </div>
      {/if}
      {#if f.err}
        <p class="ferr" role="alert"><Icon name="ti-alert-circle" /><span>{f.err}</span></p>
      {/if}
    </SettingsFormDialog>
  {/if}
{/snippet}

{#snippet resultDialog(mobile: boolean)}
  {#if v.result}
    {const r = $derived(v.result)}
    <SettingsFormDialog
      icon={r.icon}
      tile={r.off ? { bg: 'var(--surface2)', fg: 'var(--fg)' } : { bg: 'var(--honey)', fg: 'var(--honey-ink)' }}
      title={r.title}
      text={r.text}
      ok={m.users_res_done()}
      okIcon="ti-check"
      single
      onconfirm={r.close}
      oncancel={r.close}
      isMobile={mobile}
    >
      <div class="fgroup boxed">
        <span id="ad-res-l" class="flabel">{m.users_res_label()}</span>
        <ul class="res" aria-labelledby="ad-res-l">
          {#each r.rows as x (x.id)}
            <li class={{ mob: mobile }}>
              <div class="rmain">
                <span class={['rtile', { off: r.off }]} aria-hidden="true">
                  <Icon name={r.off ? 'ti-mail-off' : 'ti-alert-circle'} />
                </span>
                <span class="rtext">
                  <span class="remail">{x.email}</span>
                  <span class={['rst', { off: r.off }]}>{r.off ? m.users_res_not_mailed() : m.users_unsent()}</span>
                </span>
              </div>
              <div class="rbtns">
                <SettingsButton
                  label={x.copied ? m.users_copied() : m.users_copy_link()}
                  icon={x.copied ? 'ti-check' : 'ti-link'}
                  tone={mobile ? 'tok' : 'quiet'}
                  small
                  isMobile={mobile}
                  onclick={x.copy}
                />
              </div>
            </li>
          {/each}
        </ul>
      </div>
    </SettingsFormDialog>
  {/if}
{/snippet}

{#snippet accessDialog(mobile: boolean)}
  {#if v.bulkAccess}
    {const b = $derived(v.bulkAccess)}
    <SettingsFormDialog
      icon="ti-grid-dots"
      title={b.title}
      text="{m.users_access_bulk_hint()} {m.users_access_hub()}"
      ok={m.users_access_apply()}
      okIcon="ti-check"
      disabled={!b.canApply}
      busy={b.busy}
      busyLabel={m.users_access_applying()}
      onconfirm={b.apply}
      oncancel={b.cancel}
      isMobile={mobile}
    >
      <div class="fgroup" role="group" aria-labelledby="ad-acc-l">
        <span id="ad-acc-l" class="sr-only">{m.users_access_bulk()}</span>
        {@render accessBox(b.access, mobile)}
      </div>
    </SettingsFormDialog>
  {/if}
{/snippet}

{#snippet rolesList()}
  {#if sel}
    <!-- The focus going elsewhere (Tab, Shift+Tab) closes the list, too: Escape would no longer reach it. Its own button
         toggles it, and the bar has Escape close it from there; the window losing the focus leaves it open. -->
    <div
      bind:this={roles}
      id="ad-roles"
      role="listbox"
      aria-label={sel.rolesTitle}
      tabindex="-1"
      onkeydown={rolesKey}
      {@attach closeOnOutside(() => p.closeRoles(), roleButton)}
    >
      <span class="rtitle" aria-hidden="true">{sel.rolesTitle}</span>
      {#each sel.roles as o, i (o.role)}
        <button
          id="ad-rl-{i}"
          type="button"
          class={['ropt', { on: o.on }]}
          role="option"
          aria-selected={o.on}
          onclick={() => pickRole(o)}
        >
          <span class="otile" aria-hidden="true"><Icon name={o.icon} /></span>
          <span class="otext"><span class="olbl">{o.label}</span><span class="odesc">{o.desc}</span></span>
          <span class="ock" aria-hidden="true">
            {#if o.on}<Icon name="ti-check" />{/if}
          </span>
        </button>
      {/each}
    </div>
  {/if}
{/snippet}

<SettingsPage
  title={m.nav_users()}
  lead={m.nav_users_desc()}
  cards={slots}
  {action}
  bar={sel ? 'selection' : null}
  {isMobile}
/>
{#if sel}
  <SettingsSelectionBar
    count={sel.count}
    actions={barActions}
    onclear={sel.clear}
    above={sel.rolesOpen ? rolesList : undefined}
    {isMobile}
  />
{/if}

<style>
  /* ---- The list's card ---- */

  .people {
    container-type: inline-size;
    padding: 8px;
  }

  .people.mob {
    padding: 6px;
  }

  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    padding: 6px 6px 8px;
  }

  .mob .tools {
    flex-direction: column;
    align-items: stretch;
    padding: 6px 4px 10px;
  }

  .search {
    position: relative;
    flex: 1 1 280px;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .mob .search {
    flex: 0 0 auto;
  }

  .sicon {
    position: absolute;
    left: 17px;
    display: inline-flex;
    color: var(--mfg);
    font-size: 19px;
    pointer-events: none;
  }

  .search input {
    width: 100%;
    height: 48px;
    padding: 0 18px 0 48px;
    border: 1.5px solid var(--bdhi);
    border-radius: var(--radius-pill);
    outline: none;
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 15px;
    font-weight: 600;
    transition:
      border-color 220ms,
      box-shadow 220ms,
      background-color 300ms;
  }

  .search.q input {
    padding-right: 50px;
  }

  .mob .search input {
    background: var(--surface2);
  }

  .search input:focus {
    border-color: var(--deep);
    background: var(--surface);
    box-shadow: 0 0 0 4px var(--accsoft);
  }

  .search input::-webkit-search-cancel-button {
    display: none;
  }

  .qx {
    position: absolute;
    right: 5px;
    width: 38px;
    height: 38px;
    border-radius: var(--radius-pill);
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 18px;
    transition:
      background-color 220ms,
      color 220ms;
  }

  .qx:active {
    background: var(--hov);
  }

  .flt {
    flex-shrink: 0;
  }

  /* ---- Head and rows: check box, name, role, status, chevron ---- */

  .thead,
  .row {
    display: grid;
    grid-template-columns: 44px minmax(0, 1.7fr) minmax(0, 1fr) minmax(0, 1.2fr) 20px;
    column-gap: 14px;
    align-items: center;
    padding: 0 16px 0 4px;
  }

  .thead {
    min-height: 46px;
    margin: 2px 0 4px;
    box-shadow: inset 0 -1px 0 var(--bd);
  }

  .hcell {
    min-width: 0;
    display: flex;
  }

  .sort {
    height: 34px;
    margin-left: -10px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 10px;
    border-radius: var(--radius-pill);
    color: var(--mfg);
    font-size: 12.5px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    transition:
      background-color 200ms,
      color 200ms;
  }

  .sort.first {
    margin-left: 42px;
  }

  .sort.on {
    color: var(--fg);
  }

  .sort :global(svg) {
    font-size: 14px;
    opacity: 0;
    transition:
      transform 220ms,
      opacity 200ms;
  }

  .sort.on :global(svg) {
    opacity: 1;
  }

  .sort.asc :global(svg) {
    transform: rotate(180deg);
  }

  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .row {
    position: relative;
    min-height: 68px;
    padding-top: 6px;
    padding-bottom: 6px;
    border-radius: 20px;
    transition: background-color 200ms;
  }

  .row.mob {
    grid-template-columns: 48px minmax(0, 1fr) 20px;
    min-height: 70px;
    padding: 6px 8px 6px 6px;
  }

  .row.sel {
    background: var(--accsoft);
  }

  .row:active {
    background: var(--hov);
  }

  /* The row's link lies under its content; the check box lies above it. */
  .go {
    position: absolute;
    inset: 0;
    z-index: 1;
    border-radius: inherit;
  }

  .go:focus-visible {
    outline-width: var(--ring-w-l);
    outline-offset: 0;
  }

  .ck {
    position: relative;
    z-index: 2;
    display: grid;
    place-items: center;
  }

  /* Scrolled into view, its whole row shows: a selection's bar may lie right below it. */
  .ck > button {
    scroll-margin-block: 18px;
  }

  .chk {
    width: 40px;
    height: 40px;
    border-radius: 12px;
    display: grid;
    place-items: center;
    transition: background-color 200ms;
  }

  .chk[aria-disabled='true'] {
    opacity: 0.4;
    cursor: default;
  }

  .chk[aria-disabled='true']:focus-visible {
    opacity: 0.55;
  }

  .chk:not([aria-disabled='true']):active .box {
    transform: scale(0.9);
  }

  .box {
    width: 22px;
    height: 22px;
    border-radius: 7px;
    display: grid;
    place-items: center;
    background: var(--surface);
    color: var(--accink);
    box-shadow: inset 0 0 0 1.5px var(--bdcheck);
    font-size: 15px;
    transition:
      background-color 200ms,
      box-shadow 200ms,
      transform 200ms;
  }

  .box :global(svg) {
    opacity: 0;
    transition: opacity 160ms;
  }

  .box.on {
    background: var(--acc);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.08);
  }

  .box.on :global(svg) {
    opacity: 1;
  }

  .who {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .av,
  .mav {
    position: relative;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    font-weight: 800;
  }

  .av {
    width: 40px;
    height: 40px;
    border-radius: 14px;
    font-size: 14px;
    box-shadow: var(--sh-edge);
    transition:
      transform 260ms var(--ease-spring),
      background-color 300ms;
  }

  /* A suspended account's avatar: grey, on desktop also faded (the phone's is the checkbox, only grey). */
  .av.locked,
  .mav.locked {
    filter: grayscale(0.9);
  }

  .av.locked {
    opacity: 0.85;
  }

  .av img,
  .mav img {
    width: 100%;
    height: 100%;
    border-radius: inherit;
    object-fit: cover;
  }

  /* The green dot of the own account, ringed in the row's colour. */
  .online {
    position: absolute;
    right: -3px;
    bottom: -3px;
    width: 13px;
    height: 13px;
    border-radius: var(--radius-pill);
    background: var(--okfg);
    box-shadow: 0 0 0 3px var(--surface2);
  }

  .people.mob .online {
    box-shadow: 0 0 0 3px var(--surface);
  }

  .row.sel .online {
    box-shadow: 0 0 0 3px var(--accsoft);
  }

  .names,
  .mtext {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .mtext {
    gap: 2px;
  }

  .nline {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .name {
    min-width: 0;
    font-size: 15px;
    font-weight: 800;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mob .name {
    font-size: 15.5px;
    white-space: normal;
    overflow-wrap: anywhere;
    text-wrap: balance;
  }

  .me {
    flex-shrink: 0;
    height: 22px;
    display: inline-flex;
    align-items: center;
    padding: 0 9px;
    border-radius: var(--radius-pill);
    background: var(--accsoft);
    color: var(--deep);
    font-size: 11.5px;
    font-weight: 800;
  }

  .sub {
    font-size: 13.5px;
    color: var(--mfg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* The longest role with its shield takes some of the gap after it before it is cut off. */
  .role {
    min-width: 0;
    margin-right: -12px;
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 700;
  }

  .ricon {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--mfg);
    font-size: 17px;
  }

  .rl {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mfa {
    position: relative;
    z-index: 2;
    display: grid;
    flex-shrink: 0;
    color: var(--okfg);
    font-size: 16px;
  }

  .status {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  .st {
    height: 26px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 11px 0 9px;
    border-radius: var(--radius-pill);
    font-size: 12.5px;
    font-weight: 800;
    white-space: nowrap;
  }

  .st :global(svg) {
    flex-shrink: 0;
    font-size: 13px;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
  }

  .st.active {
    background: color-mix(in oklab, var(--sage) 18%, var(--surface));
    color: var(--okfg);
  }

  .st.active .dot {
    background: var(--okfg);
  }

  .st.invited {
    background: var(--accsoft);
    color: var(--deep);
  }

  .st.invited .dot {
    background: var(--acc);
  }

  .st.expired {
    background: var(--errsoft);
    color: var(--errfg);
  }

  .st.expired .dot {
    box-shadow: inset 0 0 0 2px var(--errfg);
  }

  .st.locked {
    background: var(--sunken);
    color: var(--mfg);
  }

  .last {
    max-width: 100%;
    padding: 0 2px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--mfg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .last.ok,
  .last.err,
  .last.deep {
    font-weight: 800;
  }

  .row:not(.mob) wbr {
    display: none;
  }

  /* The desktop's columns with less room than drawn: closer, and what does not fit one line takes two */
  @container (width < 640px) {
    .flt {
      flex-shrink: 1;
      min-width: 0;
    }

    .thead,
    .row:not(.mob) {
      grid-template-columns: 40px minmax(0, 1.7fr) minmax(0, 1.15fr) minmax(0, 1.2fr) 20px;
      column-gap: 8px;
    }

    .row:not(.mob) wbr {
      display: inline;
    }

    .row:not(.mob) :is(.name, .sub, .rl, .last) {
      white-space: normal;
      overflow-wrap: anywhere;
      text-wrap: balance;
    }

    .row:not(.mob) :is(.nline, .role) {
      flex-wrap: wrap;
      gap: 2px 5px;
    }

    .role {
      margin-right: 0;
    }
  }

  .ok {
    color: var(--okfg);
  }

  .err {
    color: var(--errfg);
  }

  .deep {
    color: var(--deep);
  }

  .chev {
    display: grid;
    color: var(--dim);
    font-size: 19px;
    transition: transform 220ms;
  }

  /* The phone: the avatar is the check box. */
  .mck {
    width: 48px;
    height: 48px;
    border-radius: 17px;
    display: grid;
    place-items: center;
  }

  .mck[aria-disabled='true'] {
    cursor: default;
  }

  .mav {
    width: 44px;
    height: 44px;
    border-radius: 15px;
    font-size: 15px;
    transition:
      background-color 220ms,
      color 220ms,
      transform 260ms var(--ease-spring);
  }

  .mav.on {
    background: var(--acc);
    color: var(--accink);
    box-shadow: var(--sh-edge);
    transform: rotate(-6deg);
    font-size: 22px;
  }

  .mline {
    min-width: 0;
    color: var(--mfg);
    font-size: 13.5px;
    font-weight: 700;
    text-wrap: balance;
  }

  /* The shield for multi-factor after the role, as on the desktop; beneath the row's link, which
     takes the tap. */
  .mmfa {
    position: relative;
    display: inline-grid;
    margin-left: 5px;
    vertical-align: -3px;
    color: var(--okfg);
    font-size: 15px;
  }

  .mst.active {
    color: var(--okfg);
  }

  .mst.invited {
    color: var(--deep);
  }

  .mst.expired {
    color: var(--errfg);
  }

  .mst.locked {
    color: var(--mfg);
  }

  /* What is paler in a row, on the tone of a ticked one; the pill of the status has a ground of its own. */
  .row.sel :is(.sub, .last:not(.ok, .err, .deep), .mline, .mst.locked) {
    color: var(--softmfg);
  }

  @media (hover: hover) {
    .qx:hover {
      background: var(--hov);
      color: var(--fg);
    }

    .sort:hover {
      background: var(--hov);
      color: var(--fg);
    }

    .chk:not([aria-disabled='true']):hover {
      background: var(--hov);
    }

    .row:hover {
      background: var(--hov);
    }

    .row.sel:hover {
      background: color-mix(in oklab, var(--acc) 30%, var(--surface));
    }

    .row:hover .av {
      transform: rotate(-6deg);
    }

    .row:hover .chev {
      transform: translateX(3px);
    }

    .mck:not([aria-disabled='true']):hover .mav {
      transform: rotate(-6deg);
    }
  }

  /* ---- The dialogs ---- */

  /* The name as typed, as strong as the addresses beside it. */
  .fname :global(input) {
    font-weight: 600;
  }

  .fgroup {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  /* A group whose choices lie in a box: a little more room under its label. */
  .fgroup.boxed {
    gap: 8px;
  }

  .flabel {
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
  }

  .fhint {
    padding: 0 4px;
    font-size: 13px;
    line-height: 1.45;
    color: var(--mfg);
  }

  .emails {
    min-height: 54px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 8px 10px 8px 8px;
    border: 1.5px solid var(--bdhi);
    border-radius: var(--radius-field);
    background: var(--surface2);
    cursor: text;
    transition:
      border-color 220ms,
      box-shadow 220ms,
      background-color 220ms;
  }

  .emails:has(input:focus) {
    border-color: var(--deep);
    background: var(--surface);
    box-shadow: 0 0 0 4px var(--accsoft);
  }

  .emails.bad {
    border-color: var(--errfg);
  }

  .emails.bad:has(input:focus) {
    border-color: var(--errfg);
    box-shadow: 0 0 0 4px var(--errsoft);
  }

  .emails input {
    flex: 1 1 160px;
    min-width: 120px;
    height: 36px;
    padding: 0 6px;
    border: none;
    outline: none;
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 15px;
    font-weight: 600;
  }

  .chip {
    max-width: 100%;
    height: 34px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 3px 0 13px;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--fg);
    box-shadow:
      0 0 0 1px var(--bd),
      var(--sh1);
    font-size: 14px;
    font-weight: 700;
    cursor: default;
    animation: suPop 240ms var(--ease-pop);
  }

  .chip.bad {
    padding-left: 9px;
    background: var(--errsoft);
    color: var(--errfg);
    box-shadow: inset 0 0 0 1.5px var(--errfg);
  }

  .chip > :global(svg) {
    flex-shrink: 0;
    font-size: 16px;
  }

  .ctext {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cx {
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    border-radius: var(--radius-pill);
    display: grid;
    place-items: center;
    color: inherit;
    font-size: 15px;
    transition: background-color 200ms;
  }

  .ferrs {
    margin: 0;
    padding: 0 4px;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .ferrs li,
  .ferr {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    color: var(--errfg);
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1.45;
    animation: suPop 300ms var(--ease-pop);
  }

  .ferr {
    margin: 0;
    padding: 0 4px;
  }

  .ferrs :global(svg),
  .ferr :global(svg) {
    flex-shrink: 0;
    margin-top: 2px;
    font-size: 16px;
  }

  @keyframes suPop {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  .roles {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .roles.mob {
    grid-template-columns: minmax(0, 1fr);
  }

  .ahead {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 0 4px;
  }

  .ahead .flabel,
  .ahead .fhint {
    padding: 0;
  }

  .abox {
    display: flex;
    flex-direction: column;
    padding: 4px;
    border-radius: 20px;
    background: var(--surface2);
  }

  .abox.mob :global([aria-haspopup='listbox']:not([aria-expanded='true'])) {
    box-shadow: none;
  }

  /* An app: its menu beside it, on the phone under it; the row whose list is open lies above the others. */
  .arow {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 10px 14px;
    padding: 10px 10px 10px 12px;
  }

  .arow + .arow {
    box-shadow: inset 0 1px 0 var(--bd);
  }

  .arow:has(:global([aria-expanded='true'])) {
    z-index: 30;
  }

  .mob .arow {
    flex-direction: column;
    align-items: stretch;
  }

  .aapp {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .atile {
    width: 38px;
    height: 38px;
    flex-shrink: 0;
    overflow: hidden;
    border-radius: 13px;
    display: grid;
    place-items: center;
    background: var(--surface);
    color: var(--mfg);
    box-shadow: var(--sh-edge);
    font-size: 19px;
  }

  .atile img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .atext {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .aname {
    font-size: 15px;
    font-weight: 800;
    overflow-wrap: anywhere;
  }

  .adesc {
    font-size: 13px;
    color: var(--mfg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .apick {
    flex-shrink: 0;
    min-width: 200px;
    display: flex;
  }

  .mob .apick {
    min-width: 0;
  }

  .aerr {
    color: var(--errfg);
    font-size: 13px;
    font-weight: 700;
  }

  .res {
    margin: 0;
    padding: 4px;
    list-style: none;
    display: flex;
    flex-direction: column;
    border-radius: 20px;
    background: var(--surface2);
  }

  .res li {
    display: flex;
    align-items: center;
    gap: 10px 14px;
    padding: 10px 10px 10px 12px;
  }

  .res li + li {
    box-shadow: inset 0 1px 0 var(--bd);
  }

  .res li.mob {
    flex-direction: column;
    align-items: stretch;
  }

  /* Its buttons keep their width on the phone too, under the address. */
  .rbtns {
    flex-shrink: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .rmain {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .rtile {
    width: 38px;
    height: 38px;
    flex-shrink: 0;
    border-radius: 13px;
    display: grid;
    place-items: center;
    background: var(--errsoft);
    color: var(--errfg);
    font-size: 19px;
    transform: rotate(-6deg);
  }

  .rtile.off {
    background: var(--surface);
    color: var(--mfg);
  }

  .rtext {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .remail {
    font-size: 15px;
    font-weight: 800;
    overflow-wrap: anywhere;
  }

  .rst {
    font-size: 13px;
    font-weight: 700;
    color: var(--errfg);
  }

  .rst.off {
    color: var(--mfg);
  }

  @media (hover: hover) {
    .cx:hover {
      background: var(--hov);
      color: var(--fg);
    }
  }

  .cx:active {
    background: var(--hov);
  }

  /* ---- The selection's list of roles, above its bar ---- */

  .rtitle {
    display: block;
    padding: 10px 12px 8px;
    color: var(--mfg);
    font-size: 12.5px;
    font-weight: 800;
  }

  .ropt {
    width: 100%;
    min-height: 62px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px 8px 10px;
    border-radius: 18px;
    text-align: left;
    transition: background-color 160ms;
  }

  .ropt.on,
  .ropt:focus-visible {
    background: var(--hov);
    outline-offset: calc(-1 * var(--ring-w));
  }

  .otile {
    width: 38px;
    height: 38px;
    flex-shrink: 0;
    border-radius: 13px;
    display: grid;
    place-items: center;
    background: var(--surface2);
    color: var(--fg);
    font-size: 19px;
    transition: transform 260ms var(--ease-spring);
  }

  .ropt.on .otile {
    background: var(--acc);
    color: var(--accink);
    transform: rotate(-6deg);
  }

  .otext {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .olbl {
    font-size: 14.5px;
    font-weight: 800;
  }

  .odesc {
    color: var(--mfg);
    font-size: 12.5px;
    line-height: 1.4;
  }

  .ock {
    width: 17px;
    height: 17px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    color: var(--deep);
    font-size: 17px;
  }

  @media (hover: hover) {
    .ropt:hover {
      background: var(--hov);
    }
  }
</style>
