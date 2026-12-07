<!--
  Root layout of the hub's web app: loads the public configuration and the
  session, applies theme and language, and redirects – without an
  administrator to the setup, without sign-in from the pages that need a user
  to the sign-in (with `next`), signed in from the sign-in to `next`
  (`#lib/routes.ts`). Until the session is there the page stays empty; if it
  cannot be loaded, the error page shows ("offline" or 500) with "Try again".

  Settings (`/settings/…`) and administration (`/admin/…`) get the shell: on
  the desktop the header, the area's navigation and the content card; on
  mobile a "Back" header and a panel with the area's list (on `/settings` and
  `/admin`) or the page. The home page gets the shell's header (brand,
  administration, settings, account menu; on mobile brand and avatar) above
  the page, without navigation and card. On the desktop `/settings` and `/admin` lead on to
  their first page. A user who is no administrator sees "Access denied" in
  place of an administration page. Exactly one `main` per route: the shell's,
  otherwise the page's own (`#lib/landmark.ts`).

  The frame's notice bar (`<roedy-notice-bar>`: maintenance mode, banner) sits
  at the top of every page but the error pages. In maintenance mode a signed-in
  account without administrator rights sees the maintenance page in place of
  everything else, with the administrators' notice, "Try again" and "Sign out".
  When the bar shows maintenance mode and the configuration does not (or the
  other way round), the configuration is loaded again, every 30 s until both
  agree; the maintenance page, which has no bar, asks every minute.

  Toasts, the confirmation (`ui.ask`), a page's dialog (`ui.pageDialog`) and
  select list (`ui.pick`, mobile), the account menu and tooltips sit above
  every page. A click outside a popover and Escape close it.

  Taken over from Roedy Mail (`apps/web/src/routes/+layout.svelte`) without
  the mailbox (sidebar, tab bar, search, notifications, apps, mail accounts),
  the splash screen, the push dialog, the command palette and keyboard
  shortcuts, and the swipe gestures of the shell. With a session, a browser
  with push registers again (`#lib/push.svelte.ts`).
-->
<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import '@fontsource-variable/nunito-sans/opsz.css';
  import '@fontsource/young-serif/400.css';
  import '../app.css';
  import { afterNavigate, goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    AccountMenu,
    type AccountMenuValues,
    applyDisplay,
    applyTheme,
    ConfirmDialog,
    confirmValues,
    ErrorView,
    failText,
    gatewayErrorIn,
    Header,
    type HeaderValues,
    Icon,
    overlayClose,
    PickerList,
    avatarColors,
    scrollbar,
    setInMain,
    SettingsBar,
    SettingsIndex,
    SettingsNav,
    SettingsSidebar,
    Sheet,
    TabBar,
    themeOf,
    type TipState,
    Toast,
    toastLift,
    Tooltip,
    ui,
  } from '@roedy/ui';
  // Defines `<roedy-notice-bar>`, the same element the apps get from the frame.
  import '../frame/notice-bar.ts';
  // Defines `<roedy-notification-bell>`, the bell the apps get from the frame.
  import '../frame/bell.ts';
  import { navBadge, refreshUpdatesBadge, updatesBadge } from '#lib/admin-updates.svelte.ts';
  import { shownEntries } from '#lib/apps.ts';
  import HubSearchField from '#lib/components/search/HubSearchField.svelte';
  import HubSearchScreen from '#lib/components/search/HubSearchScreen.svelte';
  import { langChoices } from '#lib/language.ts';
  import { maintenanceNote } from '#lib/maintenance-note.ts';
  import { logout } from '#lib/logout.ts';
  import { leaveTo } from '#lib/navigate.ts';
  import { isReauth, loginHref, nextOf } from '#lib/next.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { HOME_PATH, pageTitle, redirectFor } from '#lib/routes.ts';
  import {
    FIRST_PAGE,
    SECTION_HOME,
    isSectionHome,
    navGroupValues,
    pageOf,
    sectionName,
    sectionOf,
    type PanelPage,
    type SettingsNavValues,
  } from '#lib/settings-nav.ts';
  import { pausedUntil } from '#lib/notifications-page.svelte.ts';
  import { settingsFrame, settingsGroups, settingsHints, settingsSubs } from '#lib/settings-frame.svelte.ts';
  // Registers what happens when the session ends in another tab or from outside.
  import '#lib/state/account.ts';
  import { push } from '#lib/push.svelte.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';
  import { guest } from '#lib/state/guest.svelte.ts';
  import { myApps } from '#lib/state/my-apps.svelte.ts';
  import { hubSearch } from '#lib/state/search.svelte.ts';
  import { codesPending, endUnconfirmedSetup } from '#lib/codes-pending.ts';

  let { children }: { children: Snippet } = $props();

  // An error the gateway answered with: the page shows it without loading anything else.
  const gatewayError = gatewayErrorIn();

  /**
   * Session, then the account's settings (theme, language); without them the defaults apply. A browser with push
   * registers again for this session (`push.resume`). Before it, a required setup left with its recovery codes
   * unconfirmed ends its session (`#lib/codes-pending.ts`).
   */
  async function start(): Promise<void> {
    // The sign-out failed, or another tab shows its recovery codes meanwhile: that session does not open the hub here
    // (signing in again clears the mark).
    const unconfirmed = await endUnconfirmedSetup();
    await session.load(undefined, () => unconfirmed || codesPending());
    if (session.authed) await prefs.load().catch(() => {});
    if (session.authed && session.user) push.resume(session.user.id).catch(() => {});
  }

  $effect(() => {
    if (gatewayError) return;
    untrack(() => void start());
    return session.watchTabs();
  });

  /**
   * Path of the page before the current history entry as far as the app saw it (`null` at the start or unknown):
   * after browser Back or a jump of several entries the page left is not the one before, nor after a replacement
   * (a redirect) of its entry.
   */
  let cameFrom: string | null = null;
  /** `history.length` after the last navigation. */
  let historyLength = 0;

  // In the SPA `from.url` is `null` at the start, unlike in SvelteKit's type.
  afterNavigate((navigation) => {
    const { from } = navigation;
    if (from) ui.navigated = true;
    // SvelteKit does not say whether a navigation pushed or replaced the entry. A replacement keeps the length; a
    // push makes it grow, or shrink when it drops several entries ahead. Unchanged = possibly a replacement.
    const pushed = history.length !== historyLength;
    historyLength = history.length;
    const known = navigation.type === 'popstate' ? navigation.delta === 1 : pushed;
    cameFrom = known ? (from?.url?.pathname ?? null) : null;
  });

  /** Navigation API (where the browser has it): the history entries of the app and the current one. */
  interface NavigationLike {
    currentEntry?: { index: number } | null;
    entries?: () => { url: string | null }[];
  }

  /** Path of the history entry before the current one, `null` if unknown or not in the app. */
  function predecessor(): string | null {
    const nav = (globalThis as { navigation?: NavigationLike }).navigation;
    if (!nav?.currentEntry || typeof nav.entries !== 'function') return cameFrom;
    const url = nav.entries()[nav.currentEntry.index - 1]?.url;
    if (!url) return null;
    const prev = new URL(url);
    return prev.origin === location.origin ? prev.pathname : null;
  }

  const path = $derived(page.url.pathname);
  const ready = $derived(session.status === 'ready');
  const target = $derived(
    ready && !gatewayError && !page.error
      ? redirectFor(path, {
          setupRequired: session.setupRequired,
          authed: session.authed,
          reauth: isReauth(page.url),
          leavingSetup: guest.setupLeaving,
          here: path + page.url.search + page.url.hash,
        })
      : null,
  );

  $effect(() => {
    if (!target) return;
    untrack(() => {
      switch (target.to) {
        case 'setup':
          void goto(resolve('/setup'), { replace: true });
          break;
        case 'home':
          void goto(resolve('/'), { replace: true });
          break;
        case 'login':
          // eslint-disable-next-line svelte/no-navigation-without-resolve -- `/login` with the checked `next`
          void goto(loginHref(target.next), { replace: true });
          break;
        case 'next':
          leaveTo(nextOf(page.url));
          break;
      }
    });
  });

  $effect(() => {
    applyTheme(document.documentElement, themeOf(prefs.values, session.branding, ui.systemDark.current));
  });

  // Font size, density and animations on `<html>` (`@roedy/tokens`).
  $effect(() => {
    const { font_size, density, animations } = prefs.values;
    applyDisplay(document.documentElement, { fontSize: font_size, density, animations });
  });

  // The accent the apps get depends on the branding (`userAccent`): renew the shared preferences when it changes.
  $effect(() => {
    void session.branding.userAccent;
    if (untrack(() => prefs.remote)) untrack(() => prefs.share());
  });

  // Language on `<html lang>` (WCAG 3.1.1).
  $effect(() => {
    document.documentElement.lang = prefs.lang;
  });

  // Report failed saving of the settings; the fields are already reset.
  $effect(() => {
    if (prefs.error) untrack(() => ui.toasts.error(failText(prefs.error, m.error_pref())));
  });

  /** The page shows while nothing redirects; the error pages always. */
  const showPage = $derived(!!gatewayError || !!page.error || (ready && !target));

  /** Maintenance mode for a signed-in account without administrator rights: the maintenance page only. */
  const maintenancePage = $derived(
    !gatewayError && !page.error && ready && session.authed && !session.isAdmin && session.maintenance !== null,
  );
  /** The notice bar: on every page but the error pages and the maintenance page. */
  const noticeBar = $derived(!gatewayError && !page.error && !maintenancePage && session.status !== 'error');

  /** Every so often on the maintenance page: whether maintenance mode has ended (the page has no notice bar). */
  const MAINTENANCE_POLL_MS = 60_000;
  $effect(() => {
    if (!maintenancePage) return;
    const timer = setInterval(() => void session.refreshConfig(), MAINTENANCE_POLL_MS);
    return () => clearInterval(timer);
  });

  /**
   * Whether the notice bar last showed maintenance mode (`null` before its first fetch). When it differs from the
   * configuration – maintenance mode began or ended, also before the bar's first fetch – the configuration is loaded
   * again, every 30 s until both agree.
   */
  let barMaintenance: boolean | null = null;
  let reconcileTimer: ReturnType<typeof setTimeout> | null = null;
  const RECONCILE_RETRY_MS = 30_000;

  async function reconcile(): Promise<void> {
    if (reconcileTimer) clearTimeout(reconcileTimer);
    reconcileTimer = null;
    const agrees = () => barMaintenance === null || barMaintenance === (session.maintenance !== null);
    if (agrees()) return;
    await session.refreshConfig();
    // Failed, or answered before the mode switched once more: again until both agree.
    if (!agrees() && !reconcileTimer) reconcileTimer = setTimeout(() => void reconcile(), RECONCILE_RETRY_MS);
  }

  $effect(() => () => {
    if (reconcileTimer) clearTimeout(reconcileTimer);
  });

  /** The notice bar fetched other notices (`change`, `detail.maintenance`). */
  function onNoticesChange(event: Event) {
    if (!(event instanceof CustomEvent) || !(event.target instanceof Element)) return;
    if (event.target.localName !== 'roedy-notice-bar') return;
    barMaintenance = (event.detail as { maintenance?: unknown } | null)?.maintenance === true;
    void reconcile();
  }

  // ---- Shell of settings and administration ----

  /** Area of the address (`/settings/…`, `/admin/…`); `null` for the other pages and the guest pages. */
  const section = $derived(sectionOf(path));
  /** The shell: a signed-in account on a page of the area, no error page of the router or the gateway. */
  const shell = $derived(
    !gatewayError && !page.error && ready && !target && !maintenancePage && session.authed && section !== null,
  );
  /** An administration page for an account without administrator rights: "Access denied" (the server says 403 too). */
  const forbidden = $derived(shell && section === 'admin' && !session.isAdmin);
  /** The administration's badge next to "Updates": loaded on entering the administration. */
  const inAdmin = $derived(shell && section === 'admin' && session.isAdmin);
  $effect(() => {
    if (inAdmin) untrack(() => void refreshUpdatesBadge());
  });
  /** Mobile: the area's list on its start (`/settings`, `/admin`) instead of a page. */
  const panelList = $derived(shell && !forbidden && ui.isMobile && isSectionHome(path));
  /** The home page of a signed-in account: the shell's header above the page. */
  const home = $derived(
    !gatewayError && !page.error && ready && !target && !maintenancePage && session.authed && path === HOME_PATH,
  );
  // Exactly one `main` per route: the shell's around the page (`#lib/landmark.ts`).
  setInMain(() => shell || home);

  // On the desktop the start of an area leads on to its first page, in place of its address.
  $effect(() => {
    if (shell && !forbidden && section && !ui.isMobile && isSectionHome(path)) {
      const to = FIRST_PAGE[section];
      untrack(() => void goto(resolve(to), { replace: true }));
    }
  });

  // Another page closes the open menu (account menu, select list).
  $effect(() => {
    void path;
    untrack(() => ui.closeMenu());
  });

  /** Opens `to` (resolved with `resolve()`) and closes the open menu; the open address itself replaces its entry. */
  function go(to: string): void {
    ui.closeMenu();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass resolve() results
    void (to === path ? goto(to, { replace: true }) : goto(to));
  }

  /** Back to `to`: through the history when the entry before is `to`, so that it does not grow with every "Back". */
  function back(to: string): void {
    if (predecessor() === to && ui.canGoBack()) {
      ui.closeMenu();
      history.back();
    } else go(to);
  }

  const HOME = resolve('/');
  const openPage = (p: PanelPage) => go(resolve(p.route));
  /** Mobile "Back": from a page to its area's list, from the list (and "Access denied") home. */
  function panelBack() {
    if (section && !panelList && !forbidden) back(resolve(SECTION_HOME[section]));
    else back(HOME);
  }
  const mBackLabel = $derived(section && !panelList && !forbidden ? sectionName(section) : m.shell_back_home());

  const settingsNav: SettingsNavValues = $derived({
    isMobile: ui.isMobile,
    appName: session.appName,
    logo: session.logo,
    backLabel: m.shell_back_home(),
    panelBack: () => back(HOME),
    mPanelH: sectionName(section ?? 'account'),
    settingsGroups: navGroupValues({
      path,
      open: openPage,
      badges: { updates: navBadge(updatesBadge.count) },
    }),
  });

  // ---- The settings' frame (canvas "Settings › Account") ----

  /** The settings (`/settings/…`): the new frame; the administration keeps its own. */
  const settingsArea = $derived(shell && section === 'account');
  /**
   * Settings not yet in the new design: their content keeps its 780 px column (on the phone its card) inside the
   * new frame.
   */
  const LEGACY = new Set(['appearance', 'language', 'general']);
  const legacy = $derived(LEGACY.has(pageOf(path)?.id ?? ''));
  // Another account (or none): nothing of the previous one stays. Before the loading below, so that on the first
  // page the reset doesn't discard what that loads.
  $effect(() => {
    void session.user?.id;
    untrack(() => settingsFrame.reset());
  });
  /** Now, for the lists' pause: fresh on every page and when a pause ends (as on the notifications page). */
  let frameNow = $state(Date.now());
  // Multi-factor for the lists, fresh on every page of the settings and for another account.
  $effect(() => {
    void path;
    void session.user?.id;
    if (!settingsArea) return;
    untrack(() => {
      frameNow = Date.now();
      void settingsFrame.load();
    });
  });
  // A new pause: its text from the current day (e.g. "tomorrow" across midnight).
  $effect(() => {
    void prefs.values.pause_until;
    untrack(() => (frameNow = Date.now()));
  });
  const pauseEnd = $derived(settingsArea ? pausedUntil(prefs.values.pause_until, frameNow) : null);
  $effect(() => {
    if (pauseEnd === null) return;
    const timer = setTimeout(() => (frameNow = Date.now()), Math.min(pauseEnd - Date.now() + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  });
  const avatar = $derived(avatarColors(session.avatar.color, ui.dark));
  const subs = $derived(
    settingsArea
      ? settingsSubs({
          name: session.userName,
          email: session.user?.email ?? '',
          values: prefs.values,
          lang: prefs.lang,
          mfa: settingsFrame.mfa,
          now: frameNow,
        })
      : {},
  );
  const hints = $derived(
    settingsArea
      ? settingsHints({
          values: prefs.values,
          mfa: settingsFrame.mfa,
          mfaRequired: settingsFrame.mfaRequired,
          recoveryUnused: settingsFrame.recoveryUnused,
          now: frameNow,
        })
      : undefined,
  );
  const groups = $derived(
    settingsGroups({
      path,
      list: panelList,
      subs,
      hints,
      href: (route) => resolve(route as '/settings/profile'),
      open: (route) => go(resolve(route as '/settings/profile')),
    }),
  );
  /** Phone: the bar's title – the open setting, or "Settings" on the list. */
  const barTitle = $derived(panelList ? m.shell_settings() : (pageOf(path)?.label ?? m.shell_settings()));

  const header: HeaderValues = $derived({
    isMobile: ui.isMobile,
    isTablet: ui.isTablet,
    appName: session.appName,
    logo: session.logo,
    accountOpen: ui.menu === 'account',
    userName: session.userName,
    initials: session.initials,
    avatarPhoto: session.avatar.photo,
    avatarSoft: avatar.soft,
    avatarSoftFg: avatar.softFg,
    showAdmin: session.isAdmin,
    adminOn: section === 'admin',
    settingsOn: section === 'account',
    adminHref: resolve(FIRST_PAGE.admin),
    settingsHref: resolve(FIRST_PAGE.account),
    appsOpen: ui.menu === 'apps',
    apps: shownEntries(myApps.apps).map((e) => ({
      key: e.key,
      slug: e.slug,
      name: e.name,
      url: e.url,
      icon: e.icon,
      offline: e.status === 'offline',
    })),
  });

  /** The apps menu: its apps, fresh when it opens. */
  function toggleApps() {
    if (ui.menu !== 'apps') void myApps.load();
    ui.toggleMenu('apps');
  }

  /** The brand: home; on the home page itself back to its top. */
  function brandHome() {
    if (path === HOME_PATH) {
      ui.closeMenu();
      scroller?.scrollTo({ top: 0, behavior: 'smooth' });
    } else go(HOME);
  }

  // The search is the signed-in user's: closed and empty on every other page.
  $effect(() => {
    void path;
    untrack(() => {
      hubSearch.close();
      if (hubSearch.screen) hubSearch.closeScreen();
    });
  });
  $effect(() => () => hubSearch.dispose());

  let searchInput = $state<HTMLInputElement | undefined>();

  /** "/" anywhere outside a field: the search (desktop: its field; phone, home page: the search screen); "," the settings. */
  function onShortcut(event: KeyboardEvent) {
    if (!(shell || home) || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))
      return;
    if (ui.confirm || pageDialog) return;
    if (event.key === '/') {
      if (!ui.isMobile && searchInput) {
        event.preventDefault();
        ui.closeMenu();
        searchInput.focus();
      } else if (ui.isMobile && home) {
        event.preventDefault();
        ui.closeMenu();
        hubSearch.screen = true;
      }
    } else if (event.key === ',') {
      event.preventDefault();
      go(resolve(FIRST_PAGE.account));
    }
  }

  const account: AccountMenuValues = $derived({
    isMobile: ui.isMobile,
    initials: session.initials,
    avatarPhoto: session.avatar.photo,
    avatarBg: avatar.bg,
    avatarFg: avatar.fg,
    userName: session.userName,
    userEmail: session.user?.email ?? '',
    modeSeg: (
      [
        ['light', 'ti-sun', m.account_light(), !ui.dark],
        ['dark', 'ti-moon', m.account_dark(), ui.dark],
      ] as const
    ).map(([mode, icon, label, on]) => ({
      label,
      icon,
      on,
      onClick: () => {
        if (prefs.values.mode !== mode) prefs.set({ mode });
      },
    })),
    // The menu offers the codes only; "System" stays a choice under Settings › Language.
    langSeg: langChoices(prefs.values.lang, prefs.browserLang, (patch) => prefs.set(patch)).filter((l) => l.code),
    accountHref: resolve('/settings/profile'),
    openAccountSettings: () => go(resolve('/settings/profile')),
    adminHref: resolve(FIRST_PAGE.admin),
    openAdmin: ui.isMobile && session.isAdmin ? () => go(resolve(FIRST_PAGE.admin)) : undefined,
    settingsHref: resolve(FIRST_PAGE.account),
    openSettings: ui.isMobile ? () => go(resolve(FIRST_PAGE.account)) : undefined,
    logout: () => void logout(),
  });

  /** Open dialog of the page (`ui.pageDialog`). */
  const pageDialog = $derived(ui.pageDialog?.() ?? null);
  /** Mobile sheet of the shell: the account menu or a page's select list. */
  const sheet = $derived(ui.isMobile && (shell || home) ? ui.menu : null);

  /** A click outside a popover closes it (`[data-pop]` marks the popovers and their toggles). */
  function onDocDown(event: MouseEvent) {
    if (!ui.menu || ui.isMobile) return;
    if (event.target instanceof Element && event.target.closest('[data-pop]')) return;
    ui.closeMenu();
  }

  /**
   * Escape closes the topmost open thing: the confirmation, the page's dialog, the open menu. A popover has
   * already put the focus back on its toggle (`Header`), a sheet closes itself.
   */
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (ui.confirm) {
      event.preventDefault();
      ui.confirmCancel();
    } else if (event.defaultPrevented) return;
    else if (pageDialog) pageDialog.close();
    else if (ui.menu) ui.closeMenu();
  }

  /** The content card (desktop) and the panel (mobile) start at the top on every other page or list. */
  let scroller = $state<HTMLElement | null>(null);
  $effect(() => {
    void path;
    void panelList;
    if (scroller) scroller.scrollTop = 0;
  });

  /** Document title per route (WCAG 2.4.2). */
  const title = $derived(
    pageTitle({ path, appName: session.appName, auth: guest.title, error: forbidden ? '403' : null }),
  );
</script>

<svelte:head>
  {#if !gatewayError && !page.error}<title>{title}</title>{/if}
</svelte:head>

<svelte:document onmousedown={onDocDown} onchange={onNoticesChange} />
<svelte:window onkeydown={onKey} />
<svelte:body onkeydown={onShortcut} />

<!-- Page content; administration without admin rights "Access denied". -->
{#snippet content()}
  {#if forbidden}<ErrorView
      code="403"
      appName={session.appName}
      support={session.config?.org.email ?? null}
    />{:else}{@render children()}{/if}
{/snippet}

{#snippet notices()}
  {#if noticeBar}<roedy-notice-bar theme={ui.dark ? 'dark' : 'light'}></roedy-notice-bar>{/if}
{/snippet}

{#snippet search()}<HubSearchField s={hubSearch} bind:input={searchInput} />{/snippet}

{#snippet bell()}<roedy-notification-bell theme={ui.dark ? 'dark' : 'light'} lang={prefs.lang}
  ></roedy-notification-bell>{/snippet}
{#snippet accountPop(id: string)}<AccountMenu {...account} {id} />{/snippet}

<!-- Toast and confirmation, in the shell and above the pages without it. -->
{#snippet overlays()}
  {#if ui.toast}
    {#key ui.toast.id}
      <Toast toast={ui.toast} isMobile={ui.isMobile} lift={toastLift.bottom} />
    {/key}
  {/if}
  {#if ui.confirm}
    <ConfirmDialog
      isMobile={ui.isMobile}
      cf={confirmValues(ui.confirm, ui.confirmReady)}
      confirmIn={ui.confirmIn}
      onConfirmIn={(e: Event & { currentTarget: HTMLInputElement }) => (ui.confirmIn = e.currentTarget.value)}
      confirmKey={(e: KeyboardEvent) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          ui.confirmOk();
        }
      }}
      confirmOk={() => ui.confirmOk()}
      confirmCancel={() => ui.confirmCancel()}
      onConfirmOverlay={overlayClose(() => ui.confirmCancel())}
    />
  {/if}
{/snippet}

{#if session.status === 'error' && !gatewayError && !page.error}
  <ErrorView
    code={session.failure ?? '500'}
    appName={session.appName}
    support={session.config?.org.email ?? null}
    retry={start}
  />
{:else if maintenancePage}
  <div class="page">
    <ErrorView
      code="maintenance"
      appName={session.appName}
      support={session.config?.org.email ?? null}
      note={maintenanceNote(session.maintenance, prefs.lang)}
      retry={start}
      signOut={logout}
    />
  </div>
{:else if settingsArea}
  <!--
    The settings (canvas "Settings › Account"): on the desktop the header, the sidebar and the panel with the page;
    on the phone a bar with Back and the title over the list of settings or the page. One tree for both: the page
    stays mounted across the breakpoint.
  -->
  <div class="app" class:mobile={ui.isMobile}>
    {@render notices()}
    {#if !ui.isMobile}
      <Header
        {...header}
        {accountPop}
        {search}
        tools={bell}
        homeHref={HOME}
        goHome={brandHome}
        openAdmin={() => go(resolve(FIRST_PAGE.admin))}
        openSettingsBtn={() => go(resolve(FIRST_PAGE.account))}
        toggleAccount={() => ui.toggleMenu('account')}
        {toggleApps}
      />
    {/if}
    <div class={ui.isMobile ? 'm-page' : 'body'}>
      {#if !ui.isMobile}
        <SettingsSidebar
          label={m.shell_settings()}
          backLabel={m.shell_back_home()}
          homeHref={HOME}
          goHome={(event: MouseEvent) => {
            event.preventDefault();
            back(HOME);
          }}
          {groups}
        />
      {:else}
        <SettingsBar
          title={barTitle}
          backLabel={panelList ? m.shell_back_home() : m.settings_back_list()}
          backHref={panelList ? HOME : null}
          onback={(event: MouseEvent) => {
            event.preventDefault();
            panelBack();
          }}
        />
      {/if}
      <main
        class={['no-scrollbar', ui.isMobile ? 'st-m' : 'st-panel', ui.isMobile && legacy && 'm-panel']}
        bind:this={scroller}
        {@attach !ui.isMobile && scrollbar}
      >
        {#if panelList}
          <SettingsIndex
            label={m.shell_settings()}
            account={{
              name: session.userName,
              email: session.user?.email ?? '',
              initials: session.initials,
              photo: session.avatar.photo,
              bg: avatar.bg,
              fg: avatar.fg,
              href: resolve('/settings/profile'),
              onclick: (event: MouseEvent) => {
                event.preventDefault();
                go(resolve('/settings/profile'));
              },
            }}
            {groups}
            version={session.version ? m.settings_version({ app: session.appName, v: session.version }) : ''}
          />
        {:else if legacy}
          <!-- One place in both layouts, so that crossing the breakpoint keeps the page mounted. -->
          <div class={['content', !ui.isMobile && 'panel']}>{@render content()}</div>
        {:else}
          {@render content()}
        {/if}
      </main>
    </div>
    {#if !ui.isMobile}
      {#if pageDialog}{@render pageDialog.content(false)}{/if}
    {:else}
      {#if sheet === 'account'}
        <Sheet label={session.userName} onclose={() => ui.closeMenu()}>
          <AccountMenu {...account} />
        </Sheet>
      {:else if sheet === 'pick' && ui.pick}
        {@const pick = ui.pick()}
        <Sheet label={pick.title} onclose={() => ui.closeMenu()}>
          <PickerList {pick} closeSheet={() => ui.closeMenu()} />
        </Sheet>
      {/if}
      {#if pageDialog?.bare}
        {@render pageDialog.content(true)}
      {:else if pageDialog}
        <Sheet label={pageDialog.title} onclose={pageDialog.close}>
          {@render pageDialog.content(true)}
        </Sheet>
      {/if}
    {/if}
    {@render overlays()}
  </div>
{:else if shell}
  <!-- One tree for desktop and mobile: the page in `main` stays mounted across the breakpoint (unsaved inputs stay). -->
  <div class="app" class:mobile={ui.isMobile}>
    {@render notices()}
    {#if !ui.isMobile}
      <Header
        {...header}
        {accountPop}
        {search}
        tools={bell}
        homeHref={HOME}
        goHome={brandHome}
        openAdmin={() => go(resolve(FIRST_PAGE.admin))}
        openSettingsBtn={() => go(resolve(FIRST_PAGE.account))}
        toggleAccount={() => ui.toggleMenu('account')}
        {toggleApps}
      />
    {/if}
    <div class={ui.isMobile ? 'm-page' : 'body'}>
      {#if !ui.isMobile}
        {#if !forbidden}<SettingsNav {...settingsNav} />{/if}
      {:else if panelList}
        <!-- The area's list: brand (home) and avatar (account menu with sign-out and, for administrators, administration). -->
        <Header {...header} tools={bell} goHome={brandHome} openAccountSheet={() => ui.toggleMenu('account')} />
      {:else}
        <header class="m-back">
          <button type="button" onclick={panelBack}>
            <span class="m-back-icon"><Icon name="ti-arrow-left" /></span>
            <span class="m-back-label">{mBackLabel}</span>
          </button>
        </header>
      {/if}
      <main
        class={['no-scrollbar', ui.isMobile ? 'm-panel' : 'card', !ui.isMobile && forbidden && 'wide']}
        bind:this={scroller}
        {@attach !ui.isMobile && scrollbar}
      >
        {#if panelList}<SettingsNav {...settingsNav} />{:else}<div
            class={['content', !ui.isMobile && !forbidden && 'panel']}
          >
            {@render content()}
          </div>{/if}
      </main>
    </div>
    {#if !ui.isMobile}
      {#if pageDialog}{@render pageDialog.content(false)}{/if}
    {:else}
      {#if sheet === 'account'}
        <Sheet label={session.userName} onclose={() => ui.closeMenu()}>
          <AccountMenu {...account} />
        </Sheet>
      {:else if sheet === 'pick' && ui.pick}
        {@const pick = ui.pick()}
        <Sheet label={pick.title} onclose={() => ui.closeMenu()}>
          <PickerList {pick} closeSheet={() => ui.closeMenu()} />
        </Sheet>
      {/if}
      {#if pageDialog?.bare}
        {@render pageDialog.content(true)}
      {:else if pageDialog}
        <Sheet label={pageDialog.title} onclose={pageDialog.close}>
          {@render pageDialog.content(true)}
        </Sheet>
      {/if}
    {/if}
    {@render overlays()}
  </div>
{:else if home}
  <div class="app" class:mobile={ui.isMobile}>
    {@render notices()}
    {#if !ui.isMobile}
      <Header
        {...header}
        {accountPop}
        {search}
        tools={bell}
        homeHref={HOME}
        goHome={brandHome}
        openAdmin={() => go(resolve(FIRST_PAGE.admin))}
        openSettingsBtn={() => go(resolve(FIRST_PAGE.account))}
        toggleAccount={() => ui.toggleMenu('account')}
        {toggleApps}
      />
    {:else if !hubSearch.screen}
      <Header {...header} tools={bell} goHome={brandHome} openAccountSheet={() => ui.toggleMenu('account')} />
    {/if}
    <!-- The phone's search screen takes the page's place in the one `main`. -->
    <main class="home no-scrollbar" bind:this={scroller} {@attach !ui.isMobile && scrollbar}>
      {#if ui.isMobile && hubSearch.screen}<HubSearchScreen s={hubSearch} />{:else}{@render children()}{/if}
    </main>
    {#if ui.isMobile && !hubSearch.screen}
      <TabBar
        label={m.tabs_label()}
        tabs={[
          { id: 'home', label: m.tab_home(), icon: 'ti-home', current: true, onClick: brandHome },
          {
            id: 'search',
            label: m.tab_search(),
            icon: 'ti-search',
            current: false,
            onClick: () => {
              ui.closeMenu();
              hubSearch.screen = true;
            },
          },
          { id: 'more', label: m.tab_more(), icon: 'ti-dots', current: false, onClick: () => ui.toggleMenu('account') },
        ]}
      />
    {/if}
    {#if sheet === 'account'}
      <Sheet label={session.userName} onclose={() => ui.closeMenu()}>
        <AccountMenu {...account} />
      </Sheet>
    {/if}
    {@render overlays()}
  </div>
{:else if showPage}
  <div class="page">{@render notices()}{@render children()}</div>
{/if}

{#if !shell && !home}<div class="layer">{@render overlays()}</div>{/if}

{#if ui.tip}
  <Tooltip tip={ui.tip} onplace={(tip: TipState) => (ui.tip = tip)} />
{/if}

<style>
  /* Reserves the insets itself: a page taller than the window (its own minimum height) still scrolls clear of them */
  .page {
    min-height: 100dvh;
    padding: var(--sat) var(--sar) var(--sab) var(--sal);
    display: flex;
    flex-direction: column;
  }

  /* Toasts and the confirmation above pages that scroll themselves */
  .layer {
    position: fixed;
    inset: var(--sat) var(--sar) var(--sab) var(--sal);
    z-index: 95;
    pointer-events: none;
  }

  .layer > :global(*) {
    pointer-events: auto;
  }

  /* The shell fills the window inside its insets; the card and the panel scroll. */
  .app {
    position: relative;
    height: calc(100dvh - var(--sat) - var(--sab));
    margin: var(--sat) var(--sar) 0 var(--sal);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    font-size: 15px;
  }

  .body {
    position: relative;
    z-index: 1;
    flex: 1;
    min-height: 0;
    display: flex;
  }

  /* The settings' panel (desktop): the page on the surface, its own scrollbar */
  .st-panel {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden auto;
    margin: 0 16px 16px 0;
    border-radius: 32px;
    background: var(--surface);
    box-shadow: var(--sh1);
    transition: background-color 300ms;
  }

  /* The settings on the phone: the page on the canvas (the cards carry their own surface) */
  .st-m {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  .card {
    flex: 1;
    min-width: 0;
    position: relative;
    margin: 0 16px 16px 0;
    display: block;
    border-radius: 32px;
    background: var(--surface);
    box-shadow: var(--sh2);
    overflow: hidden auto;
  }

  /* "Access denied" without the navigation: the card takes the whole width */
  .card.wide {
    margin-left: 16px;
    display: flex;
    flex-direction: column;
  }

  /* Holds the page in every layout; without `.panel` (mobile, "Access denied") it takes no box of its own. */
  .content:not(.panel) {
    display: contents;
  }

  .panel {
    max-width: 780px;
    margin: 0 auto;
    padding: 44px 40px 96px;
  }

  /* Home page: below the header, scrolling on its own */
  .home {
    position: relative;
    z-index: 1;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  .m-page {
    position: relative;
    z-index: 1;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .m-back {
    flex-shrink: 0;
    height: 60px;
    display: flex;
    align-items: center;
    padding: 0 12px;
  }

  .m-back button {
    height: 46px;
    max-width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 16px 0 5px;
    border-radius: 9999px;
    font-size: 15px;
    font-weight: 700;
    text-align: left;
    transition: background-color var(--dur, 220ms);
  }

  .m-back button:hover {
    background: var(--hov);
  }

  .m-back-icon {
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    border-radius: 9999px;
    background: var(--surface);
    box-shadow: var(--sh1);
    display: grid;
    place-items: center;
    font-size: 18px;
  }

  .m-back-label {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .m-panel {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    margin: 0 8px 8px;
    border-radius: 28px;
    background: var(--surface);
    box-shadow: var(--sh2);
    padding: 26px 18px 36px;
  }
</style>
