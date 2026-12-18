<!--
  Administration › Apps: what people find on the home page and in the app
  switcher, and in which order. First the hub itself in a card of its own,
  built in: its logo, how many people use it and its entries, without a
  switch and without a place to move to. Below it one card with what the
  order means and a row per app: its icon (a dashed outline while it waits
  for pairing, grey while switched off or offline), its name with a newer
  version as a chip, its address with the number of people and its entries,
  the status as a pill with what it means under it (a warning while its
  events wait), the switch "Switched on" (off asks first) and "Move up" and
  "Move down" – buttons, so the keyboard and screen readers move an app too:
  the new position is announced, the row lights up and the focus stays. The
  row opens the app's page. On the phone the status stands in the app's
  lines, the switch with its label and the two buttons in a line of their own.

  "Add app" is the page's main action (`ui.pageAction`), not while the list
  failed to load. Its dialog turns into the app's pairing code, shown this
  once. A slow first load shows the list's skeleton, a failed one its card
  with "Try again", busy until the answer. Flow in `#lib/admin-apps.svelte.ts`,
  status texts in `#lib/apps.ts`.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    AppIcon,
    formatTime,
    Icon,
    network,
    SettingsButton,
    SettingsCard,
    SettingsEmpty,
    SettingsFormDialog,
    SettingsPage,
    SettingsSwitch,
    Skeleton,
    tooltip,
    ui,
    type SettingsAction,
    type SettingsCardSlot,
  } from '@roedy/ui';
  import { AppsPage, slugErrorText, urlErrorText } from '#lib/admin-apps.svelte.ts';
  import { appName, appStatus, entryNames, eventsProblem, textIn, type AppStatus } from '#lib/apps.ts';
  import AddressField from '#lib/components/AddressField.svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { session } from '#lib/state/session.svelte.ts';

  const p = new AppsPage();
  const isMobile = $derived(ui.isMobile);
  const failed = $derived(p.status === 'failed');
  /** Clock for the status details (pairing code validity, last contact), every 30 seconds. */
  let now = $state(Date.now());

  /** The tilt of the apps' tiles, as on the home page. */
  const TILT = [-6, 5, -3, 6];

  /** What a row says about an app, and about the hub. */
  interface Lines {
    name: string;
    sub: string;
    /** A newer version. */
    update: string | null;
    /** The names of the entries. */
    names: string;
    status: { kind: AppStatus['kind'] | 'hub'; label: string; detail: string };
    /** Why its events wait. */
    problem: string;
  }

  const usersOf = (n: number) => (n === 1 ? m.apps_users_one() : m.apps_users_many({ n }));
  const pathOf = (slug: string, n: number | null) =>
    n === null ? `/${slug}/` : m.apps_row_sub({ slug, users: usersOf(n) });

  const rows = $derived(
    p.rows.map((a, i) => {
      const paired = a.state === 'paired';
      const status = appStatus(a, now);
      const entries = a.entries ?? [];
      const lines: Lines = {
        name: appName(a),
        sub: pathOf(a.slug, paired ? p.usersOf(a) : null),
        update: a.update?.latest ?? null,
        names: entryNames(a).join(', '),
        status: { ...status, detail: a.enabled ? status.detail : m.apps_hidden() },
        problem: paired ? eventsProblem(a, now) : '',
      };
      return {
        slug: a.slug,
        lines,
        aria: [
          lines.name,
          lines.sub,
          lines.names && m.apps_entries({ list: lines.names }),
          status.label,
          lines.update && m.apps_update_label({ version: lines.update }),
        ]
          .filter(Boolean)
          .join(', '),
        paired,
        icon: a.icon,
        tilt: paired ? (TILT[i % TILT.length] ?? 0) : 0,
        entries,
        grey: !a.enabled || status.kind === 'offline',
        on: a.enabled,
        switching: p.switching.includes(a.slug),
        first: i === 0,
        last: i === p.rows.length - 1,
      };
    }),
  );
  type AppRow = (typeof rows)[number];

  /** The hub's entries, each with its logo. */
  const hubEntries = $derived([
    { app: 'hub', name: m.switcher_hub() },
    { app: 'account', name: m.switcher_account() },
    { app: 'admin', name: m.switcher_admin() },
  ] as const);
  const hub = $derived<Lines>({
    name: session.appName,
    sub: pathOf('hub', p.peopleCount),
    update: p.hubUpdate,
    names: hubEntries.map((e) => e.name).join(', '),
    status: { kind: 'hub', label: m.apps_hub_builtin(), detail: m.apps_hub_always() },
    problem: '',
  });

  const action = $derived<SettingsAction | null>(
    failed ? null : { id: 'ad-add', label: m.apps_add(), icon: 'ti-plus', onclick: openAdd },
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

  const slots = $derived.by((): SettingsCardSlot[] => {
    if (failed) return [{ key: 'err', col: 'full', card: failedCard }];
    // The list's skeleton only once the first load takes longer than the skeleton's delay.
    if (p.status !== 'ready') return p.loading.slow ? [{ key: 'load', col: 'full', card: skeleton }] : [];
    return [
      { key: 'hubapp', col: 'full', card: hubCard },
      rows.length ? { key: 'applist', col: 'full', card: listCard } : { key: 'apps', col: 'full', card: emptyCard },
    ];
  });

  /** Moves the app and keeps the focus on the pressed button (or the other one at the end of the list). */
  async function move(slug: string, delta: -1 | 1) {
    p.move(slug, delta);
    await tick();
    const button = (dir: 'up' | 'down') => document.getElementById(`ap-mv-${slug}-${dir}`);
    const pressed = button(delta < 0 ? 'up' : 'down');
    const target = pressed?.ariaDisabled === 'true' ? button(delta < 0 ? 'down' : 'up') : pressed;
    target?.focus();
  }

  // ---- "Add app" and the pairing code ----

  /**
   * "Add app", from the empty list too, whose button is gone once an app is there: the focus always comes back to the
   * page's main action.
   */
  function openAdd() {
    document.getElementById('ad-add')?.focus({ preventScroll: true });
    p.openAdd();
  }

  /** Close, Escape, the backdrop and "Cancel": the dialog is gone, with the pairing code and a form opened since. */
  function close() {
    p.closeShown();
    p.closeAdd();
  }

  /** "Done": the pairing code is gone. A form opened while its app was still being added is back as it was left. */
  function done() {
    p.closeShown();
    if (p.add) void tick().then(() => document.getElementById('ap-slug')?.focus());
  }

  /** "Add": the focus goes to the first field with an error, or to "Copy" once the dialog shows the code. */
  async function submit() {
    await p.submitAdd();
    await tick();
    const id = p.shown ? 'ap-copy' : p.add?.slugErr ? 'ap-slug' : p.add?.urlErr ? 'ap-int' : null;
    if (id) document.getElementById(id)?.focus();
  }

  const dialogOpen = $derived(!!p.add || !!p.shown);
  $effect(() => {
    if (!dialogOpen) return;
    ui.pageDialog = () => ({
      title: p.shown ? m.apps_code_title({ name: p.shown.name }) : m.apps_add_title(),
      close,
      content: addDialog,
      bare: true,
    });
    return () => {
      ui.pageDialog = null;
    };
  });
</script>

{#snippet warning(text: string)}
  <Icon name="ti-alert-triangle" /><span class="sr-only">{text}</span>
{/snippet}

<!-- What the row says, as the link's name does: the entries and the newer version are read there only. -->
{#snippet lines(r: Lines, id?: string)}
  <span class="nline">
    <span class="name" {id}>{r.name}</span>
    {#if r.update}
      <span class="upd">
        <Icon name="ti-cloud-download" />
        <span aria-hidden="true">{ui.isSmallPhone ? r.update : m.apps_update_chip({ version: r.update })}</span>
      </span>
    {/if}
  </span>
  <span class="sub">{r.sub}</span>
{/snippet}

<!-- The phone: a line with the dot, under the entries. -->
{#snippet statusLine(r: Lines)}
  {#if isMobile}
    <span class="sline">
      <span class="dot" aria-hidden="true"></span>
      <span class="cut">{r.status.label}</span>
      {#if r.problem}<span class="warn">{@render warning(r.problem)}</span>{/if}
    </span>
  {/if}
{/snippet}

<!-- The desktop: a pill, under it what the status means. -->
{#snippet statusCell(r: Lines)}
  {#if !isMobile}
    <span class="status">
      <span class="pill"><span class="dot" aria-hidden="true"></span><span class="cut">{r.status.label}</span></span>
      <span class="detail">
        {#if r.problem}<span class="warn" use:tooltip={r.problem}>{@render warning(r.problem)}</span>{/if}
        <span>{r.status.detail}</span>
      </span>
    </span>
  {/if}
{/snippet}

{#snippet hubCard()}
  <SettingsCard id="hubapp" labelledby="ap-hub" pad="none" {isMobile}>
    <div class="apps" class:mob={isMobile}>
      <div class="row hub st-hub">
        <span class="logo" aria-hidden="true"><AppIcon app="hub" size={44} /></span>
        <span class="text">
          {@render lines(hub, 'ap-hub')}
          <span class="sr-only">{m.apps_entries({ list: hub.names })}</span>
          <span class="ents" aria-hidden="true">
            {#each hubEntries as e (e.app)}
              <span class="ent"><AppIcon app={e.app} size={18} />{e.name}</span>
            {/each}
          </span>
          {#if hub.update}<span class="sr-only">{m.apps_update_label({ version: hub.update })}</span>{/if}
          {@render statusLine(hub)}
        </span>
        {@render statusCell(hub)}
      </div>
    </div>
  </SettingsCard>
{/snippet}

{#snippet mover(r: AppRow, up: boolean)}
  {@const edge = up ? r.first : r.last}
  <button
    type="button"
    id="ap-mv-{r.slug}-{up ? 'up' : 'down'}"
    class="mv"
    aria-label={up ? m.apps_move_up({ name: r.lines.name }) : m.apps_move_down({ name: r.lines.name })}
    aria-disabled={edge ? 'true' : undefined}
    use:tooltip={isMobile ? undefined : up ? m.apps_move_up_short() : m.apps_move_down_short()}
    onclick={() => {
      if (!edge) void move(r.slug, up ? -1 : 1);
    }}
  >
    <Icon name={up ? 'ti-chevron-up' : 'ti-chevron-down'} />
  </button>
{/snippet}

{#snippet row(r: AppRow)}
  {@const onText = r.on ? m.apps_switch() : m.apps_status_disabled()}
  <li class="row app st-{r.lines.status.kind}" class:lit={p.lit === r.slug}>
    <a class="go" href={resolve('/hub/admin/apps/[slug]', { slug: r.slug })} aria-label={r.aria}></a>
    <span
      class="tile"
      class:waiting={!r.paired}
      class:grey={r.grey}
      style:transform="rotate({r.tilt}deg)"
      aria-hidden="true"
    >
      {#if r.icon}<img src={r.icon} alt="" draggable="false" />{:else}<Icon
          name={r.paired ? 'ti-apps' : 'ti-plug'}
        />{/if}
    </span>
    <span class="text">
      {@render lines(r.lines)}
      {#if r.entries.length}
        <span class="ents" aria-hidden="true">
          {#each r.entries as e (e.id)}
            <span class="ent">
              <img src={e.icon} alt="" draggable="false" /><span class="cut">{textIn(e.name, e.id)}</span>
            </span>
          {/each}
        </span>
      {/if}
      {@render statusLine(r.lines)}
    </span>
    {@render statusCell(r.lines)}
    <span class="sw">
      <SettingsSwitch
        id="ap-sw-{r.slug}"
        on={r.on}
        label={m.apps_switch_label({ name: r.lines.name })}
        tip={isMobile ? undefined : onText}
        busy={r.switching}
        onchange={() => p.setEnabled(r.slug, !r.on)}
      />
    </span>
    {#if isMobile}
      <span class="line" aria-hidden="true"></span>
      <span class="swtext" aria-hidden="true">{onText}</span>
    {/if}
    <span class="moves">{@render mover(r, true)}{@render mover(r, false)}</span>
    {#if !isMobile}<span class="chev" aria-hidden="true"><Icon name="ti-chevron-right" /></span>{/if}
  </li>
{/snippet}

{#snippet listCard()}
  <SettingsCard id="applist" labelledby="st-h1" pad="none" {isMobile}>
    <div class="apps" class:mob={isMobile}>
      <p class="hint"><Icon name="ti-home" /><span>{m.apps_order_hint()}</span></p>
      <ol aria-label={m.apps_list_label()}>
        {#each rows as r (r.slug)}
          {@render row(r)}
        {/each}
      </ol>
    </div>
  </SettingsCard>
{/snippet}

{#snippet emptyCard()}
  <SettingsCard id="apps" labelledby="st-h1" {isMobile}>
    <SettingsEmpty icon="ti-grid-dots" title={m.apps_empty_title()} text={m.apps_empty_text()} {isMobile}>
      {#snippet actions()}
        <SettingsButton id="ad-add-e" label={m.apps_add()} icon="ti-plus" tone="primary" {isMobile} onclick={openAdd} />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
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
      title={m.apps_load_failed()}
      titleId="st-err-title"
      text={p.failure}
      alert
      {isMobile}
    >
      {#snippet actions()}
        <SettingsButton
          label={m.prof_retry()}
          icon="ti-refresh"
          busy={p.retrying}
          busyLabel={m.prof_retrying()}
          {isMobile}
          onclick={() => void p.retry()}
        />
      {/snippet}
    </SettingsEmpty>
  </SettingsCard>
{/snippet}

<!-- One dialog: "Add app" and then, in its place, the app's pairing code. -->
{#snippet addDialog(mobile: boolean)}
  {@const f = p.add}
  {@const code = p.shown}
  {#if f || code}
    <SettingsFormDialog
      icon={code ? 'ti-key' : 'ti-plus'}
      title={code ? m.apps_code_title({ name: code.name }) : m.apps_add_title()}
      text={code ? m.apps_code_text() : m.apps_add_hint()}
      ok={code ? m.sec_done() : m.apps_add_submit()}
      okIcon={code ? 'ti-check' : 'ti-plus'}
      single={!!code}
      busy={!code && !!f?.busy}
      busyLabel={m.sec_adding()}
      focus={code ? 'ap-copy' : 'ap-slug'}
      onconfirm={code ? done : () => void submit()}
      oncancel={close}
      isMobile={mobile}
    >
      {#if code}
        <div class="cgroup" class:mob={mobile} role="group" aria-labelledby="ap-code-l">
          <span id="ap-code-l" class="clabel">{m.apps_code_label()}</span>
          <div class="code">
            <code>{code.pairing.display}</code>
            <SettingsButton
              id="ap-copy"
              label={code.copied ? m.users_copied() : m.apps_code_copy()}
              icon={code.copied ? 'ti-check' : 'ti-copy'}
              height={44}
              onclick={() => void p.copyShown()}
            />
          </div>
          <span class="until">
            <Icon name="ti-clock" /><span>
              {m.apps_code_until({ time: formatTime(Date.parse(code.pairing.expires_at)) })}
            </span>
          </span>
        </div>
      {:else if f}
        <AddressField
          id="ap-slug"
          label={m.apps_slug()}
          prefix="/"
          value={f.slug}
          oninput={(value: string) => p.setSlug(value)}
          placeholder={m.apps_slug_placeholder()}
          hint={m.apps_slug_hint()}
          error={f.slugErr && slugErrorText(f.slugErr)}
          onenter={() => void submit()}
        />
        <AddressField
          id="ap-int"
          label={m.apps_internal()}
          value={f.internal}
          oninput={(value: string) => p.setInternal(value)}
          placeholder={m.apps_internal_placeholder()}
          inputmode="url"
          hint={m.apps_internal_hint()}
          error={f.urlErr && urlErrorText(f.urlErr)}
          onenter={() => void submit()}
        />
      {/if}
    </SettingsFormDialog>
  {/if}
{/snippet}

<SettingsPage
  title={m.nav_apps()}
  lead={m.nav_apps_desc()}
  cards={slots}
  busy={p.status === 'loading' || p.retrying}
  {action}
  {isMobile}
/>
<!-- The new position of an app just moved. -->
<div class="sr-only" aria-live="polite" aria-atomic="true">{p.moved}</div>

<style>
  .apps {
    container-type: inline-size;
    padding: 8px;
  }

  .apps.mob {
    padding: 6px;
  }

  .hint {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px 12px;
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1.45;
    color: var(--mfg);
  }

  .mob .hint {
    padding: 8px 10px 10px;
  }

  .hint :global(svg) {
    flex-shrink: 0;
    font-size: 16px;
  }

  ol {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .row {
    position: relative;
    display: grid;
    grid-template-columns: 44px minmax(0, 1.5fr) minmax(0, 1fr) 54px 88px 20px;
    column-gap: 16px;
    align-items: center;
    min-height: 78px;
    padding: 6px 14px 6px 8px;
    border-radius: 20px;
    transition: background-color 400ms;
  }

  /* While the page has one column of cards, the status gets more of the row: it is not cut off. */
  @container (width < 720px) {
    .row {
      grid-template-columns: 44px minmax(0, 1.1fr) minmax(0, 1fr) 54px 88px 20px;
      column-gap: 12px;
    }
  }

  /* The texts take the whole width beside the icon; the switch and the two buttons stand in a line of their own. */
  .mob .row {
    grid-template-columns: 44px minmax(0, 1fr) auto;
    gap: 26px 12px;
    min-height: 0;
    padding: 12px 8px;
  }

  .row.lit {
    background: var(--accsoft);
  }

  .row:has(> .go:active) {
    background: var(--hov);
  }

  /* The row's link lies over its texts; the warning, the switch and the two buttons lie above it. */
  .go {
    position: absolute;
    inset: 0;
    z-index: 1;
    border-radius: inherit;
  }

  .go:focus-visible {
    outline: none;
  }

  .row:has(> .go:focus-visible) {
    box-shadow: 0 0 0 3px var(--acc);
  }

  /* ---- The icon ---- */

  .logo {
    display: grid;
    transform: rotate(-4deg);
  }

  .tile {
    width: 44px;
    height: 44px;
    border-radius: var(--radius-plate);
    overflow: hidden;
    display: grid;
    place-items: center;
    background: var(--surface);
    color: var(--mfg);
    font-size: 22px;
    box-shadow: var(--sh1);
    transition:
      transform 260ms var(--ease-pop),
      filter 300ms;
  }

  .tile.waiting {
    border-radius: 15px;
    box-shadow: none;
    outline: 1.5px dashed var(--bdhi);
    outline-offset: -1.5px;
  }

  .tile.grey {
    filter: saturate(0.15);
  }

  .mob :is(.logo, .tile) {
    align-self: start;
  }

  .tile img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  /* ---- Name, address, entries ---- */

  .text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .mob .text {
    grid-column: 2 / -1;
    gap: 3px;
  }

  .nline {
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 3px 8px;
  }

  .name,
  .sub,
  .cut,
  .swtext {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-size: 15.5px;
    font-weight: 800;
  }

  .mob .name {
    font-size: 16.5px;
  }

  .upd {
    flex-shrink: 0;
    height: 22px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 9px 0 7px;
    border-radius: 9999px;
    background: var(--accsoft);
    color: var(--deep);
    font-size: 11.5px;
    font-weight: 800;
    white-space: nowrap;
  }

  .upd :global(svg) {
    font-size: 13px;
  }

  .sub {
    font-family: var(--font-mono);
    font-size: 13px;
    color: var(--mfg);
  }

  .ents {
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    margin-top: 4px;
  }

  .ent {
    min-width: 0;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12.5px;
    font-weight: 700;
    color: var(--mfg);
    white-space: nowrap;
  }

  .ent img {
    display: block;
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    border-radius: var(--radius-plate);
    object-fit: cover;
    background: var(--surface);
    box-shadow: var(--sh1);
  }

  /* This small, the plate's 3 px edge would be a sixth of it. */
  .ent :global(.app-icon) {
    box-shadow: var(--sh1);
  }

  /* ---- Status ---- */

  .row {
    --st-bg: var(--sunken);
    --st-fg: var(--mfg);
    --st-dot: var(--mfg);
  }

  .st-hub {
    --st-bg: var(--surface);
    --st-fg: var(--fg);
    --st-dot: var(--acc);
  }

  .st-online {
    --st-bg: color-mix(in oklab, var(--sage) 18%, var(--surface));
    --st-fg: var(--okfg);
    --st-dot: var(--okfg);
  }

  .st-offline {
    --st-bg: var(--errsoft);
    --st-fg: var(--errfg);
    --st-dot: var(--errfg);
  }

  .st-pending {
    --st-bg: var(--accsoft);
    --st-fg: var(--deep);
    --st-dot: var(--acc);
  }

  .status {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  .pill {
    max-width: 100%;
    height: 26px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 11px 0 9px;
    border-radius: 9999px;
    background: var(--st-bg);
    color: var(--st-fg);
    font-size: 12.5px;
    font-weight: 800;
  }

  .dot {
    width: 8px;
    height: 8px;
    flex-shrink: 0;
    border-radius: 9999px;
    background: var(--st-dot);
  }

  .detail {
    max-width: 100%;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    padding: 0 2px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--mfg);
    text-wrap: balance;
  }

  .warn {
    position: relative;
    z-index: 2;
    display: grid;
    flex-shrink: 0;
    color: var(--errfg);
    font-size: 15px;
  }

  .sline {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 2px;
    font-size: 12.5px;
    font-weight: 800;
    color: var(--st-fg);
  }

  /* In the middle of the first line. */
  .detail .warn {
    margin-top: 1px;
  }

  .sline .warn {
    font-size: 14px;
  }

  /* ---- Switch and order ---- */

  .sw {
    position: relative;
    z-index: 2;
    display: grid;
    justify-self: start;
  }

  .mob .sw {
    grid-area: 2 / 1 / auto / span 2;
  }

  .line {
    grid-area: 2 / 1 / auto / -1;
    align-self: start;
    height: 1px;
    margin-top: -13px;
    background: var(--bd);
  }

  .swtext {
    grid-area: 2 / 1 / auto / span 2;
    margin-left: 66px;
    font-size: 14px;
    font-weight: 700;
    color: var(--mfg);
  }

  .moves {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .mob .moves {
    grid-area: 2 / 3;
  }

  .mv {
    width: 42px;
    height: 42px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    color: var(--mfg);
    font-size: 20px;
    transition:
      background-color 220ms,
      color 220ms,
      opacity 220ms;
  }

  .mob .mv {
    width: 40px;
    height: 40px;
    background: var(--surface2);
  }

  .mv[aria-disabled] {
    opacity: 0.35;
    cursor: default;
  }

  .mv:not([aria-disabled]):active {
    background: var(--hov);
  }

  .chev {
    display: grid;
    color: var(--dim);
    font-size: 19px;
    transition: transform 220ms;
  }

  @media (hover: hover) {
    .row.app:hover {
      background: var(--hov);
    }

    .row.app:hover .chev {
      transform: translateX(3px);
    }

    .mv:not([aria-disabled]):hover {
      background: var(--hov);
      color: var(--fg);
    }
  }

  /* ---- The pairing code ---- */

  .cgroup {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .clabel {
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
  }

  .code {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 14px 14px 18px;
    border-radius: 20px;
    background: var(--accsoft);
  }

  .mob .code {
    flex-direction: column;
    align-items: stretch;
  }

  code {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 19px;
    font-weight: 700;
    line-height: 1.5;
    letter-spacing: 0.06em;
    overflow-wrap: anywhere;
    user-select: all;
  }

  .mob code {
    font-size: 17px;
  }

  .until {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 4px;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--deep);
  }

  .until :global(svg) {
    flex-shrink: 0;
    font-size: 16px;
  }
</style>
