<!--
  Root layout of the hub's web app: loads the public configuration and the
  session, applies theme and language, and redirects – without an
  administrator to the setup, without sign-in from the pages that need a user
  to the sign-in (with `next`), signed in from the sign-in to `next`
  (`#lib/routes.ts`). Until the session is there the page stays empty; if it
  cannot be loaded, the error page shows: after a server error "Something
  went wrong" with "Try again", without an answer the offline page, which
  loads it again by itself and opens the page asked for once the hub answers.

  Account (`/hub/account/…`) and administration (`/hub/admin/…`) share the settings'
  frame (canvas "Account" and "Administration"): on the desktop
  the header, the area's sidebar and the panel with the page. ≡ in the header
  or "[" (`ui.toggleSidebar`) folds the sidebar into the rail of its tiles and
  out again, the page moving with it; on the narrow desktop (a window under
  1000 px, `ui.isNarrow`) it is the rail anyway, and ≡ or "[" lay it over the
  page – "[" with the focus on the open page's row – and Escape closes it,
  wherever the focus is. The shortcuts ("/", "[") only with the
  settings' keyboard shortcuts on (`ui.shortcuts`). On the phone a
  bar with Back, the title and the page's main action (`ui.pageAction`) over
  the area's list (on `/hub/account` and `/hub/admin`) or the page. A sub-page
  (`/hub/admin/apps/[slug]`) marks the page it belongs to, and the phone's Back
  leads there.

  The hub's own pages – the dashboard (`/hub/start`; `/` and `/hub` lead
  there, `routes/+page.ts`) and Notifications (`/hub/start/notifications`) –
  have the same frame on the desktop, their sidebar lists the two with the
  number of unread ones (`#lib/hub-nav.ts`). On the phone they have Start's
  plate, the bell – there the way to Notifications, without a panel of its own
  (`HubBell`) – and the avatar over the page on its panel and the tabs under
  it: the two pages, Search, whose screen takes the place of all of it, and
  Apps, which opens the app switcher as a sheet and is the current tab
  meanwhile. The plate, and the row, tab or bell of the open page, lead back to
  its top.

  Start (these two), Account (`/hub/account`) and Administration (`/hub/admin`)
  are entries of the hub (decided on 2026-12-09, Start's name and logo on
  2026-12-22): their header starts, after ≡, with their plate and name ("Roedy
  Start", "Roedy Account", "Roedy Admin"), and no page of the
  hub has a gear – it opens the settings of the app that is open, and the hub
  has none of its own. "Manage account", the apps menu and Account's plate
  lead to Profile, Account's first page (it has no overview). On the
  desktop `/hub/account` and `/hub/admin` lead on to their first page. A user who is
  no administrator sees "Access denied" in place of an administration page,
  without the sidebar, under the brand, "Roedy Hub". Exactly one `main` per route: the
  shell's, otherwise the page's own (`#lib/landmark.ts`).

  In the administration and in Account "No connection" covers the frame when
  the browser goes offline or the hub no longer answers, and tries again by
  itself (`Reconnect`); what is entered stays.

  When the account's settings did not load, the pages of Account that show
  them would have only the defaults, as if they were set. The frame says so in
  their place, with "Try again" (`SettingsMissing`), and the phone's list
  leaves their lines out. On every page they load again by themselves once the
  hub answers after a lost connection.

  The frame's notice bar (`<roedy-notice-bar>`: maintenance mode, banner) sits
  at the top of every page, the error pages included. In maintenance mode a
  signed-in account without administrator rights sees the maintenance page in
  place of everything else, with the administrators' notice, "Try again" and
  "Sign out". On the maintenance pages, the hub's and the gateway's, the bar
  leaves maintenance mode out (`omit`): the card shows the notice; a banner
  still shows. When the bar shows maintenance mode and the loaded
  configuration does not (or the other way round), the configuration is
  loaded again, every 30 s until both agree; the maintenance page asks every
  minute itself.

  Toasts, the confirmation (`ui.ask`: the settings' dialog in the danger tone
  or, for what is not dangerous, the accent; it stays open and busy while an
  action that returns a promise runs), a page's dialog (`ui.pageDialog`), the
  account menu and tooltips sit above every page. A click outside a popover
  and Escape close it.

  Taken over from Roedy Mail (`apps/web/src/routes/+layout.svelte`) without
  the mailbox (sidebar, tab bar, search, notifications, apps, mail accounts),
  the splash screen, the push dialog, the command palette and keyboard
  shortcuts, and the swipe gestures of the shell. With a session, a browser
  with push registers again (`#lib/push.svelte.ts`).
-->
<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte';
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
    api,
    applyAccent,
    applyTheme,
    AppsMenu,
    confirmValues,
    ErrorView,
    failText,
    gatewayErrorIn,
    Header,
    type HeaderBrand,
    type HeaderValues,
    network,
    NetworkError,
    Reconnect,
    avatarColors,
    scrollbar,
    setInMain,
    SettingsBar,
    SettingsDialog,
    SettingsIndex,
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
  import { subscribe } from '../frame/live.ts';
  import { navBadge, refreshUpdatesBadge, updatesBadge } from '#lib/admin-updates.svelte.ts';
  import { shownEntries } from '#lib/apps.ts';
  import { areaAccent } from '#lib/area.ts';
  import { LOGOS, type HubEntryKey } from '#lib/brand.ts';
  import NoConnection from '#lib/components/auth/NoConnection.svelte';
  import HubBell from '#lib/components/HubBell.svelte';
  import HubSearchField from '#lib/components/search/HubSearchField.svelte';
  import HubSearchScreen from '#lib/components/search/HubSearchScreen.svelte';
  import SettingsMissing from '#lib/components/SettingsMissing.svelte';
  import { hubGroups, hubTabs } from '#lib/hub-nav.ts';
  import { langChoices } from '#lib/language.ts';
  import { maintenanceNote } from '#lib/maintenance-note.ts';
  import { logout } from '#lib/logout.ts';
  import { leaveTo } from '#lib/navigate.ts';
  import { isReauth, loginHref, nextOf } from '#lib/next.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { hubPageOf, pageTitle, redirectFor, type HubPage } from '#lib/routes.ts';
  import type { HubLinks } from '#lib/search.svelte.ts';
  import {
    FIRST_PAGE,
    SECTION_HOME,
    isSectionHome,
    pageOf,
    parentOf,
    sectionEntry,
    sectionName,
    sectionOf,
  } from '#lib/settings-nav.ts';
  import { pausedUntil } from '#lib/notifications-page.svelte.ts';
  import {
    SETTINGS_PAGES,
    settingsFrame,
    settingsGroups,
    settingsHints,
    settingsSubs,
  } from '#lib/settings-frame.svelte.ts';
  // Also registers what happens when the session ends in another tab or from outside.
  import { loadSettings } from '#lib/state/account.ts';
  import { push } from '#lib/push.svelte.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session } from '#lib/state/session.svelte.ts';
  import { guest } from '#lib/state/guest.svelte.ts';
  import { inbox } from '#lib/state/inbox.svelte.ts';
  import { myApps } from '#lib/state/my-apps.svelte.ts';
  import { hubSearch } from '#lib/state/search.svelte.ts';

  let { children }: { children: Snippet } = $props();

  // An error the gateway answered with: the page shows it without loading anything else.
  const gatewayError = gatewayErrorIn();

  /** The account's settings did not load: what `prefs` has are the defaults, and what was changed on them since. */
  const settingsMissing = $derived(session.authed && prefs.loaded && !prefs.remote);

  /**
   * Session, then the account's settings (theme, language); without them the defaults apply, and Account says so
   * (`settingsMissing`). A browser with push registers again for this session (`push.resume`). A session whose recovery
   * codes the required setup showed and Continue has not confirmed counts as signed out (the server answers 401
   * `codes_unconfirmed`). `signal` ends the loading early (an attempt of the offline page that hangs); `false` when the
   * hub did not answer, so that the offline page waits for its next attempt.
   */
  async function start(signal?: AbortSignal): Promise<boolean> {
    await session.load(signal);
    if (session.status === 'error') return session.failure !== 'offline';
    if (session.authed) await loadSettings();
    if (session.authed && session.user) push.resume(session.user.id).catch(() => {});
    return true;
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
          void goto(resolve('/hub/start'), { replace: true });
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
    applyTheme(document.documentElement, themeOf(prefs.values, ui.systemDark.current, accent));
  });

  // The first page shows as soon as the session is there, with the font size that the session names: not with the one
  // this browser has stored, if any, until the settings follow and the whole page changes its size.
  $effect.pre(() => {
    const { fontSize } = session;
    untrack(() => {
      if (fontSize && !prefs.remote) prefs.values.font_size = fontSize;
    });
  });

  // Font size, density and animations on `<html>` (`@roedy/tokens`), before anything is drawn or measured: the size
  // zooms the whole page.
  $effect.pre(() => {
    const { font_size, density, animations } = prefs.values;
    applyDisplay(document.documentElement, { fontSize: font_size, density, animations });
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
  /**
   * The maintenance pages, the hub's and the gateway's: their card shows the administrators' notice, so the notice bar
   * above leaves maintenance mode out (a banner still shows).
   */
  const maintenanceCard = $derived(maintenancePage || gatewayError === 'maintenance');
  /** Every so often on the maintenance page: whether maintenance mode has ended (sooner than the notice bar asks). */
  const MAINTENANCE_POLL_MS = 60_000;
  $effect(() => {
    if (!maintenancePage) return;
    const timer = setInterval(() => void session.refreshConfig(), MAINTENANCE_POLL_MS);
    return () => clearInterval(timer);
  });

  /**
   * Whether the notice bar showed maintenance mode at its last fetch, and which bar it was (`null` before the first
   * one). When it differs from the configuration – maintenance mode began or ended, also before the bar's first fetch
   * – the configuration is loaded again, every 30 s until both agree. Only with the session loaded: the error pages
   * without it (the gateway's, a failed start) keep what they have, and what the bar showed before the session came
   * counts once it is there. Only while that bar is there (another part of the layout has its own), and not on the
   * maintenance pages: their bar leaves maintenance mode out, and the hub's asks every minute itself.
   */
  let barShown: { bar: Element; maintenance: boolean } | null = null;
  let reconcileTimer: ReturnType<typeof setTimeout> | null = null;
  const RECONCILE_RETRY_MS = 30_000;

  async function reconcile(): Promise<void> {
    if (reconcileTimer) clearTimeout(reconcileTimer);
    reconcileTimer = null;
    const agrees = () =>
      session.status !== 'ready' ||
      maintenanceCard ||
      !barShown?.bar.isConnected ||
      barShown.maintenance === (session.maintenance !== null);
    if (agrees()) return;
    await session.refreshConfig();
    // Failed, or answered before the mode switched once more: again until both agree.
    if (!agrees() && !reconcileTimer) reconcileTimer = setTimeout(() => void reconcile(), RECONCILE_RETRY_MS);
  }

  // The session is there: the router's error pages show before it, and their bar may have fetched already.
  $effect(() => {
    if (ready) untrack(() => void reconcile());
  });

  $effect(() => () => {
    if (reconcileTimer) clearTimeout(reconcileTimer);
  });

  /**
   * The notice bar fetched other notices (`change`, `detail.maintenance`). Not on the maintenance pages: the bar leaves
   * maintenance mode out there, so what it shows says nothing about it.
   */
  function onNoticesChange(event: Event) {
    if (!(event instanceof CustomEvent) || !(event.target instanceof Element)) return;
    if (event.target.localName !== 'roedy-notice-bar' || maintenanceCard) return;
    const maintenance = (event.detail as { maintenance?: unknown } | null)?.maintenance === true;
    barShown = { bar: event.target, maintenance };
    void reconcile();
  }

  // ---- The frame: Account and the administration (the settings' frame), and the hub's own pages ----

  /** Area of the address (`/hub/account/…`, `/hub/admin/…`); `null` for the other pages and the guest pages. */
  const section = $derived(sectionOf(path));
  /** A signed-in account on a page of its own: no error page of the router or the gateway, nothing that redirects. */
  const inside = $derived(!gatewayError && !page.error && ready && !target && !maintenancePage && session.authed);
  /** The settings' frame: a page of an area. */
  const shell = $derived(inside && section !== null);
  /** The hub's own page that is open: the dashboard or Notifications. */
  const hubPage = $derived(inside ? hubPageOf(path) : null);
  const framed = $derived(shell || hubPage !== null);
  /** An administration page for an account without administrator rights: "Access denied" (the server says 403 too). */
  const forbidden = $derived(shell && section === 'admin' && !session.isAdmin);
  /**
   * The accent: the fixed colour of the area – Start honey, Account orchid, Administration lavender, everything else
   * the hub's apricot, as are the pages shown in place of the one at the address (errors, "Access denied",
   * maintenance).
   */
  const accent = $derived(
    areaAccent(path, !!gatewayError || !!page.error || session.status === 'error' || maintenancePage || forbidden),
  );
  // Already now, before the first paint: the effect that applies the theme runs only once the layout is mounted.
  untrack(() => applyAccent(document.documentElement, accent));
  /** The administration's badge next to "Updates": loaded on entering the administration. */
  const inAdmin = $derived(shell && section === 'admin' && session.isAdmin);
  $effect(() => {
    if (inAdmin) untrack(() => void refreshUpdatesBadge());
  });
  /** Mobile: the area's list on its start (`/hub/account`, `/hub/admin`) instead of a page. */
  const panelList = $derived(shell && !forbidden && ui.isMobile && isSectionHome(path));
  /** Phone, the hub's own pages: the search screen is open in place of the page and the bars around it. */
  const searching = $derived(ui.isMobile && hubPage !== null && hubSearch.screen);
  // Exactly one `main` per route: the shell's around the page (`#lib/landmark.ts`).
  setInMain(() => framed);

  // The number of unread notifications in the sidebar and on the phone's tab, also while the search screen is open.
  const counting = $derived(hubPage !== null);
  $effect(() => {
    if (counting) return untrack(() => inbox.connect({}));
  });

  // On the desktop the start of an area leads on to its first page, in place of its address.
  $effect(() => {
    if (shell && !forbidden && section && !ui.isMobile && isSectionHome(path)) {
      const to = FIRST_PAGE[section];
      untrack(() => void goto(resolve(to), { replace: true }));
    }
  });

  // Another page closes the open menu (account menu, apps menu).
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

  const HOME = resolve('/hub/start');

  /** The address of one of the hub's own pages. */
  function hubHref(to: HubPage): string {
    return to === 'dashboard' ? HOME : resolve('/hub/start/notifications');
  }

  /** One of the hub's own pages from the sidebar, the tabs, the phone's bell or the plate; the open one goes back to its top. */
  function openHubPage(to: HubPage): void {
    if (to === hubPage) {
      ui.closeMenu();
      scroller?.scrollTo({ top: 0, behavior: 'smooth' });
    } else go(hubHref(to));
  }

  /** Start's plate and the brand: home; on the home page itself back to its top. */
  const brandHome = () => openHubPage('dashboard');

  /**
   * Where Account opens – its plate, its item in the apps menu, "Manage account": its first page, Profile (it has no
   * overview), on the phone its list of pages.
   */
  const accountHref = $derived(resolve(sectionEntry('account', ui.isMobile)));
  /** Where the administration opens – its plate, its item in the apps menu, its row in the account menu: the same. */
  const adminHref = $derived(resolve(sectionEntry('admin', ui.isMobile)));
  /** The sidebar's id: ≡ in the header controls it (`aria-controls`). */
  const SIDEBAR_ID = 'settings-sidebar';
  /** The page a sub-page belongs to (`/hub/admin/apps/[slug]` → Apps); `null` on a page itself. */
  const parent = $derived(shell && !forbidden ? parentOf(path) : null);
  /** The phone's Back leads home: from the area's list and from "Access denied". */
  const backHome = $derived(panelList || forbidden);
  /** The phone's Back: from a sub-page to its page, from a page to its area's list, otherwise home. */
  function panelBack() {
    if (parent) back(resolve(parent.route));
    else if (section && !backHome) back(resolve(SECTION_HOME[section]));
    else back(HOME);
  }
  /** Back, named after where it leads. */
  const backLabel = $derived(
    backHome
      ? m.shell_back_home()
      : section === 'admin'
        ? m.admin_back_to({ to: parent?.label ?? m.shell_admin() })
        : m.settings_back_list(),
  );

  /** The settings themselves (`/hub/account/…`): what is set and what needs a look, for the sidebar and the list. */
  const settingsArea = $derived(shell && section === 'account');
  /** The open page when it shows the account's settings and they are missing: the frame says so in its place. */
  const missingPage = $derived.by(() => {
    const open = settingsArea && settingsMissing ? pageOf(path) : null;
    return open && SETTINGS_PAGES.includes(open.id) ? open : null;
  });
  /** The account by its id: read again, also with a new name or avatar, it is the same one for the effects below. */
  const accountId = $derived(session.user?.id);
  // Another account (or none): nothing of the previous one stays. Before the loading below, so that on the first
  // page the reset doesn't discard what that loads.
  $effect(() => {
    void accountId;
    untrack(() => settingsFrame.reset());
  });
  /** Now, for the lists' pause: fresh on every page and when a pause ends (as on the notifications page). */
  let frameNow = $state(Date.now());
  // Multi-factor for the lists, fresh on every page of the settings and for another account.
  $effect(() => {
    void path;
    void accountId;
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
          missing: settingsMissing,
          zone: prefs.timeZone,
          mfa: settingsFrame.mfa,
          failed: settingsFrame.failed,
          now: frameNow,
        })
      : {},
  );
  const hints = $derived(
    settingsArea
      ? settingsHints({
          values: prefs.values,
          missing: settingsMissing,
          zone: prefs.timeZone,
          mfa: settingsFrame.mfa,
          mfaRequired: settingsFrame.mfaRequired,
          recoveryUnused: settingsFrame.recoveryUnused,
          now: frameNow,
        })
      : undefined,
  );
  /**
   * The sidebar's and the list's groups: the settings with what is set, the administration with its counts, the hub's
   * own pages with the unread notifications.
   */
  const groups = $derived(
    section
      ? settingsGroups({
          section,
          path,
          list: panelList,
          subs: section === 'admin' ? undefined : subs,
          hints: section === 'admin' ? undefined : hints,
          badges: section === 'admin' ? { updates: navBadge(updatesBadge.count) } : undefined,
          href: (route) => resolve(route as '/hub/account/profile'),
          open: (route) => go(resolve(route as '/hub/account/profile')),
        })
      : hubGroups({ current: hubPage, unread: inbox.unread, href: hubHref, open: openHubPage }),
  );
  /** The area's name: the sidebar's for screen readers, the list's heading and its bar; on the hub's pages Start's. */
  const areaName = $derived(section ? sectionName(section) : m.apps_hub_start_name());
  /** The phone's tabs on the hub's own pages. */
  const tabs = $derived(
    hubTabs({
      current: hubPage,
      unread: inbox.unread,
      open: openHubPage,
      openSearch,
      appsOpen: ui.menu === 'apps',
      toggleApps,
    }),
  );
  /**
   * Phone: the bar's title – the area on its list (and over "Access denied"), otherwise the open page; a sub-page
   * shows its own name once the page has registered it (`ui.pageName`: an app's name).
   */
  const barTitle = $derived(backHome ? areaName : (parent && ui.pageName?.()) || (pageOf(path)?.label ?? areaName));
  /** The page's main action (`ui.pageAction`), for the phone's bar; the page shows it beside its title. */
  const pageAction = $derived(backHome ? null : (ui.pageAction?.() ?? null));

  // ---- "No connection" over the settings: the administration's and Account's pages, each in its own words ----

  /** An attempt: any answer of the hub counts, an error too. */
  async function probe(signal: AbortSignal): Promise<boolean> {
    try {
      await api('GET', 'public/config', undefined, { signal });
      return true;
    } catch (error) {
      return !(error instanceof NetworkError);
    }
  }
  const net = new Reconnect({ probe });
  /** Where the frame shows "No connection": the administration (for administrators) and Account, its list too. */
  const netArea = $derived(inAdmin ? 'admin' : settingsArea ? 'account' : null);
  // A lost connection (`network`, which every request of `api()` reports to) opens the message; leaving both areas
  // closes it. One effect for both, so that entering one while offline keeps the message open.
  $effect(() => {
    if (!netArea) untrack(() => net.close());
    else if (network.offline) untrack(() => net.show());
  });
  // Any answer of the hub closes it at once, not only the one to the message's own attempt. An offline phase can also
  // end without an answer (`reached` is empty then); the message stays until there is one.
  $effect(() =>
    network.onReturn(() => {
      if (network.reached.size) net.close();
    }),
  );
  // Only when the layout goes.
  $effect(() => () => net.close());

  // What the bell's stream brings is an answer, too, and often the first one after an outage. The bell does not tell:
  // the apps get it from the frame, without `network`. Listened to where there is a bell, which opens the stream. Told
  // once everyone has the count: whoever loads for it has begun by then, and does not load for the return as well.
  const belled = $derived(framed && (!ui.isMobile || hubPage !== null));
  $effect(() => {
    if (belled) return subscribe(() => queueMicrotask(() => network.record(location.origin, true)));
  });

  // ---- The account's settings once the connection is back, on every page ----

  // The settings load again when they are missing. Not while they load: often it is their own answer that ends the
  // offline phase, and a new attempt would discard it. When they are there, the device may have moved to another time
  // zone meanwhile. What the sidebar and the list say of multi-factor may be missing as well.
  $effect(() =>
    network.onReturn(() => {
      if (prefs.remote) void prefs.followZone();
      else if (settingsMissing && !prefs.loading) void loadSettings();
      if (settingsArea && settingsFrame.failed) void settingsFrame.load();
    }),
  );

  /**
   * The hub's entry that is open: Start on the hub's own pages, Account and Administration on theirs – for an account
   * without the rights ("Access denied") no entry at all (`null`): the apps menu marks none, its Start leads home.
   */
  const entry: HubEntryKey | null = $derived(
    section === 'account' ? 'account' : section === 'admin' ? (forbidden ? null : 'admin') : 'home',
  );
  /**
   * The header's plate, that of the open entry: "Roedy Start" (to the home page) and, on the desktop, "Roedy Account"
   * (to Profile) or "Roedy Admin" (to Users); where none is open the hub's brand (asked on 2026-12-10: the canvas does
   * not draw it).
   */
  const brand: HeaderBrand = $derived.by(() => {
    switch (entry) {
      case 'home':
        return { logo: LOGOS.start, name: m.apps_hub_start_name(), open: brandHome };
      case 'account':
        return { logo: LOGOS.account, name: m.apps_hub_account_name(), href: accountHref, open: () => go(accountHref) };
      case 'admin':
        return { logo: LOGOS.admin, name: m.apps_hub_admin_name(), href: adminHref, open: () => go(adminHref) };
      default:
        return { logo: LOGOS.hub, name: m.app_name(), open: brandHome };
    }
  });

  /** What the avatar and its menu call the account: by its name, without one by its address. */
  const accountName = $derived(session.userName || (session.user?.email ?? ''));
  const header: HeaderValues = $derived({
    isMobile: ui.isMobile,
    isTablet: ui.isTablet,
    brand,
    accountOpen: ui.menu === 'account',
    userName: accountName,
    initials: session.initials,
    avatarPhoto: session.avatar.photo,
    avatarSoft: avatar.soft,
    avatarSoftFg: avatar.softFg,
    appsOpen: ui.menu === 'apps',
    // The hub's entries: Start, Account and, for administrators, Admin.
    entries: [
      {
        key: 'home',
        name: m.switcher_hub(),
        logo: LOGOS.start,
        href: HOME,
        current: entry === 'home',
        open: brandHome,
      },
      {
        key: 'account',
        name: m.switcher_account(),
        logo: LOGOS.account,
        href: accountHref,
        current: entry === 'account',
        open: () => go(accountHref),
      },
      ...(session.isAdmin
        ? [
            {
              key: 'admin',
              name: m.switcher_admin(),
              logo: LOGOS.admin,
              href: adminHref,
              current: entry === 'admin',
              open: () => go(adminHref),
            },
          ]
        : []),
    ],
    apps: shownEntries(myApps.apps).map((e) => ({
      key: e.key,
      slug: e.slug,
      name: e.name,
      url: e.url,
      icon: e.icon,
      offline: e.status === 'offline',
    })),
  });

  /** The hub's entries and pages as the search finds them. */
  const hubLinks: HubLinks = $derived({
    current: entry,
    homeHref: HOME,
    accountHref,
    adminHref: session.isAdmin ? adminHref : null,
    pageHref: (route) => resolve(route),
  });

  /** The apps menu: its apps, fresh when it opens. */
  function toggleApps() {
    if (ui.menu !== 'apps') void myApps.load();
    ui.toggleMenu('apps');
  }

  /** Phone: the search screen in place of the page. */
  function openSearch() {
    ui.closeMenu();
    hubSearch.screen = true;
  }

  // The search is the signed-in user's: closed and empty on every other page.
  $effect(() => {
    void path;
    untrack(() => hubSearch.reset());
  });
  $effect(() => () => hubSearch.dispose());

  let searchInput = $state<HTMLInputElement | undefined>();

  /**
   * "/" anywhere outside a field: the search (desktop: its field; phone, the hub's own pages: the search screen); "["
   * the sidebar (desktop, as ≡). No "," – it is the gear's, the settings of the app that is open, and the hub's
   * pages have none. Only with the keyboard shortcuts of the settings on (`ui.shortcuts`, General: "Keys like / or
   * Ctrl K trigger commands in the apps"), as Roedy Mail's `gKeys`; the buttons and the search field stay. Not with ⌘
   * or Ctrl alone, but with Alt or AltGr (Ctrl+Alt on Windows): German keyboards type "[" so (AltGr+8, Option+5) – as
   * Roedy Mail's shortcuts (`keys.ts`).
   */
  function onShortcut(event: KeyboardEvent) {
    const altGr = (event.ctrlKey && event.altKey) || event.getModifierState('AltGraph');
    if (!framed || !ui.shortcuts || event.defaultPrevented) return;
    if (event.metaKey || (event.ctrlKey && !altGr)) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))
      return;
    if (ui.confirm || pageDialog) return;
    if (event.key === '/') {
      if (!ui.isMobile && searchInput) {
        event.preventDefault();
        ui.closeMenu();
        searchInput.focus();
      } else if (ui.isMobile && hubPage) {
        event.preventDefault();
        openSearch();
      }
    } else if (event.key === '[' && !forbidden && !ui.isMobile) {
      event.preventDefault();
      ui.toggleSidebar();
      // Laid over the page (the narrow desktop), the sidebar takes the focus as Roedy Mail's drawer does (asked on
      // 2026-12-10): it would stay on what the sidebar covers now. An open menu closes first, as on a click on ≡: the
      // focus leaves it, and Escape in the sidebar closes only the sidebar. Folding from NARROW on, and ≡ (the focus
      // stays on it), leave the focus where it is.
      if (ui.isNarrow && ui.sidebarOpen) {
        ui.closeMenu();
        void tick().then(focusSidebar);
      }
    }
  }

  /** The sidebar laid over the page by "[": the focus on the open page's row, else on its first. */
  function focusSidebar() {
    const side = document.getElementById(SIDEBAR_ID);
    (side?.querySelector<HTMLElement>('[aria-current="page"]') ?? side?.querySelector<HTMLElement>('a'))?.focus();
  }

  const account: AccountMenuValues = $derived({
    isMobile: ui.isMobile,
    initials: session.initials,
    avatarPhoto: session.avatar.photo,
    avatarBg: avatar.bg,
    avatarFg: avatar.fg,
    userName: accountName,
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
    // The menu offers the codes only; "System" stays a choice under Account › Language.
    langSeg: langChoices(prefs.values.lang, prefs.browserLang, (patch) => prefs.set(patch)).filter((l) => l.code),
    accountHref,
    openAccountSettings: () => go(accountHref),
    adminHref: session.isAdmin ? adminHref : undefined,
    openAdmin: session.isAdmin ? () => go(adminHref) : undefined,
    logout: () => void logout(),
  });

  /** Open dialog of the page (`ui.pageDialog`). */
  const pageDialog = $derived(ui.pageDialog?.() ?? null);
  /** Mobile sheet of the shell: the account menu or the app switcher. */
  const sheet = $derived(ui.isMobile && framed ? ui.menu : null);

  /**
   * A click outside a popover closes it. `[data-pop]` marks the popovers and their toggles, and "No connection", which
   * lies over them.
   */
  function onDocDown(event: MouseEvent) {
    if (!ui.menu || ui.isMobile) return;
    if (event.target instanceof Element && event.target.closest('[data-pop]')) return;
    ui.closeMenu();
  }

  /**
   * Escape closes the topmost open thing: the confirmation, the page's dialog, the open menu, the sidebar laid over
   * the page (the focus on ≡; with the focus in it, the sidebar has closed itself). A popover has already put the
   * focus back on its toggle (`Header`), a sheet closes itself.
   */
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (ui.confirm) {
      event.preventDefault();
      ui.confirmCancel();
    } else if (event.defaultPrevented) return;
    else if (pageDialog) pageDialog.close();
    else if (ui.menu) ui.closeMenu();
    else if (ui.sidebarOpen) {
      ui.sidebarOpen = false;
      document.querySelector<HTMLElement>('[data-sb-toggle]')?.focus();
    }
  }

  /** The content card (desktop) and the panel (mobile) start at the top on every other page or list. */
  let scroller = $state<HTMLElement | null>(null);
  $effect(() => {
    void path;
    void panelList;
    if (scroller) scroller.scrollTop = 0;
  });

  // The page and "Couldn't load your settings" take each other's place, at the same address, and so do the pages of two
  // accounts (`opened`): the control that had the focus goes, also one in a sheet that the page put on the body, and the
  // focus would fall back on the document. The heading, which each has, takes it; a control that stays keeps it. "No
  // connection" can lie over them meanwhile and gives the focus back when it closes; when that control is gone, the same
  // applies.
  let contentFocus: { path: string; covered: boolean; focused: boolean } | null = null;
  $effect.pre(() => {
    void missingPage;
    void accountId;
    const covered = net.open;
    const at = path;
    const before = contentFocus?.path === at ? contentFocus : null;
    // Under the message it is where it was when that opened.
    const focused = before?.covered ? before.focused : (document.activeElement ?? document.body) !== document.body;
    contentFocus = { path: at, covered, focused };
    if (!before || !focused) return;
    void tick().then(() => {
      const now = document.activeElement;
      if (at !== path || (now && now !== document.body && now.isConnected)) return;
      const heading = scroller?.querySelector('h1');
      // The headings of Start's pages take no focus by themselves.
      if (heading && !heading.hasAttribute('tabindex')) heading.tabIndex = -1;
      heading?.focus({ preventScroll: true });
    });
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
<svelte:window
  onkeydown={onKey}
  onoffline={() => {
    if (netArea) net.show();
  }}
  ononline={() => net.online()}
/>
<svelte:body onkeydown={onShortcut} />

<!-- The page at the address, for another account an instance of its own: nothing of the one before stays. -->
{#snippet opened()}{#key accountId}{@render children()}{/key}{/snippet}

<!-- Page content; administration without admin rights "Access denied"; settings that did not load say so. -->
{#snippet content()}
  {#if forbidden}<ErrorView code="403" logo={LOGOS.hub} appName={session.appName} />
  {:else if missingPage}
    <!-- Its own instance per page: each of them announces it. -->
    {#key missingPage.id}
      <SettingsMissing
        title={missingPage.label}
        lead={missingPage.desc}
        busy={prefs.loading}
        onretry={() => void loadSettings()}
      />
    {/key}
  {:else}{@render opened()}{/if}
{/snippet}

{#snippet notices()}<roedy-notice-bar
    theme={ui.dark ? 'dark' : 'light'}
    lang={prefs.lang}
    omit={maintenanceCard ? 'maintenance' : undefined}
  ></roedy-notice-bar>{/snippet}

{#snippet search()}<HubSearchField s={hubSearch} hub={hubLinks} {go} bind:input={searchInput} />{/snippet}

{#snippet bell()}<roedy-notification-bell theme={ui.dark ? 'dark' : 'light'} lang={prefs.lang}
  ></roedy-notification-bell>{/snippet}
{#snippet hubBell()}<HubBell
    href={hubHref('notifications')}
    open={() => openHubPage('notifications')}
    current={hubPage === 'notifications'}
    unread={inbox.unread}
  />{/snippet}
{#snippet accountPop(id: string)}<AccountMenu {...account} {id} />{/snippet}

<!-- Toast and confirmation, in the shell and above the pages without it. -->
{#snippet overlays()}
  {#if ui.toast}
    {#key ui.toast.id}
      <Toast toast={ui.toast} isMobile={ui.isMobile} lift={toastLift.bottom} />
    {/key}
  {/if}
  {#if ui.confirm}
    {@const request = ui.confirm}
    {@const cf = confirmValues(request, true)}
    <!-- Its own instance per request: the typed word and the focus start anew. -->
    {#key request}
      <SettingsDialog
        icon={cf.icon}
        title={cf.title}
        text={cf.text}
        ok={cf.ok}
        tone={request.danger ? 'danger' : 'accent'}
        busy={ui.confirmBusy}
        word={request.word ? { word: request.word, label: m.confirm_word({ word: request.word }) } : null}
        bind:typed={ui.confirmIn}
        onconfirm={() => ui.confirmOk()}
        oncancel={() => ui.confirmCancel()}
        isMobile={ui.isMobile}
      />
    {/key}
  {/if}
{/snippet}

{#if session.status === 'error' && !gatewayError && !page.error}
  <div class="page">
    {@render notices()}
    <ErrorView code={session.failure ?? '500'} logo={LOGOS.hub} appName={session.appName} retry={start} />
  </div>
{:else if maintenancePage}
  <div class="page">
    {@render notices()}
    <ErrorView
      code="maintenance"
      logo={LOGOS.hub}
      appName={session.appName}
      note={maintenanceNote(session.maintenance, prefs.lang)}
      retry={start}
      signOut={logout}
    />
  </div>
{:else if framed}
  <!--
    The frame of a signed-in account's pages: on the desktop the header, the area's (or the hub's own) sidebar and
    the panel with the page. On the phone the settings have a bar with Back, the title and the page's main action over
    the area's list or the page, the hub's own pages Start's plate over their panel and the tabs under it. One tree for
    both: the page stays mounted across the breakpoint (unsaved inputs stay). "Access denied" comes without the
    sidebar, Back leads home.
  -->
  <div class="app" class:mobile={ui.isMobile}>
    {@render notices()}
    {#if !ui.isMobile}
      <Header
        {...header}
        {accountPop}
        {search}
        tools={bell}
        toggleAccount={() => ui.toggleMenu('account')}
        {toggleApps}
        toggleSidebar={forbidden ? undefined : () => ui.toggleSidebar()}
        sidebarExpanded={ui.sidebarExpanded}
        sidebarId={SIDEBAR_ID}
      />
    {:else if hubPage && !searching}
      <Header {...header} tools={hubBell} openAccountSheet={() => ui.toggleMenu('account')} />
    {/if}
    <div class={ui.isMobile ? 'm-page' : 'body'}>
      {#if ui.isMobile}
        {#if section}
          <SettingsBar
            title={barTitle}
            {backLabel}
            backHref={backHome ? HOME : null}
            onback={(event: MouseEvent) => {
              event.preventDefault();
              panelBack();
            }}
            action={pageAction}
          />
        {/if}
      {:else if !forbidden}
        <SettingsSidebar id={SIDEBAR_ID} label={areaName} {groups} />
      {/if}
      <main
        class={[
          'no-scrollbar',
          !ui.isMobile ? 'st-panel' : hubPage && !searching ? 'hub-panel' : 'st-m',
          ui.isMobile && forbidden && 'm-panel',
          !ui.isMobile && forbidden && 'wide',
        ]}
        bind:this={scroller}
        {@attach !ui.isMobile && scrollbar}
      >
        {#if hubPage}
          <!-- The phone's search screen takes the page's place in the one `main`. -->
          {#if searching}<HubSearchScreen s={hubSearch} hub={hubLinks} {go} />{:else}{@render opened()}{/if}
        {:else if panelList}
          <SettingsIndex
            label={areaName}
            account={section === 'account'
              ? {
                  name: session.userName,
                  email: session.user?.email ?? '',
                  initials: session.initials,
                  photo: session.avatar.photo,
                  bg: avatar.bg,
                  fg: avatar.fg,
                  href: resolve('/hub/account/profile'),
                  onclick: (event: MouseEvent) => {
                    event.preventDefault();
                    go(resolve('/hub/account/profile'));
                  },
                }
              : null}
            {groups}
            version={session.version ? m.settings_version({ app: session.appName, v: session.version }) : ''}
          />
        {:else}
          {@render content()}
        {/if}
      </main>
    </div>
    {#if !ui.isMobile}
      {#if pageDialog}{@render pageDialog.content(false)}{/if}
    {:else}
      {#if hubPage && !searching}<TabBar label={m.tabs_label()} {tabs} />{/if}
      {#if sheet === 'account'}
        <Sheet label={accountName} onclose={() => ui.closeMenu()}>
          <AccountMenu {...account} />
        </Sheet>
      {:else if sheet === 'apps'}
        <Sheet label={m.tab_apps()} onclose={() => ui.closeMenu()}>
          <AppsMenu
            isMobile
            entries={header.entries}
            apps={header.apps ?? []}
            close={() => ui.closeMenu()}
            dismiss={() => ui.closeMenu()}
          />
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
    {#if net.open}
      <NoConnection
        {net}
        text={netArea === 'account' ? m.account_net_text() : m.admin_net_text()}
        kept={netArea === 'account' ? m.account_net_kept() : m.admin_net_kept()}
        device={ui.isMobile ? 'ti-device-mobile' : 'ti-device-desktop'}
      />
    {/if}
    {@render overlays()}
  </div>
{:else if showPage}
  <div class="page">{@render notices()}{@render children()}</div>
{/if}

{#if !framed}<div class="layer">{@render overlays()}</div>{/if}

{#if ui.tip}
  <Tooltip tip={ui.tip} onplace={(tip: TipState) => (ui.tip = tip)} />
{/if}

<style>
  /* Reserves the insets itself: a page taller than the window (its own minimum height) still scrolls clear of them */
  .page {
    min-height: var(--window-h);
    padding: var(--sat) var(--sar) var(--sab) var(--sal);
    display: flex;
    flex-direction: column;
  }

  /* Toasts and the confirmation above pages that scroll themselves */
  .layer {
    position: fixed;
    inset: var(--sat) var(--sar) var(--sab) var(--sal);
    z-index: var(--z-toast);
    pointer-events: none;
  }

  .layer > :global(*) {
    pointer-events: auto;
  }

  /* The shell fills the window inside its insets; the panel scrolls. */
  .app {
    position: relative;
    height: calc(var(--window-h) - var(--sat) - var(--sab));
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

  /* The phone's page on the canvas: the settings, whose cards carry their own surface, and the search screen */
  .st-m {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  /* "Access denied" without the sidebar: the panel takes the whole width and centres the message */
  .st-panel.wide {
    margin-left: 16px;
    display: flex;
    flex-direction: column;
  }

  /* The hub's own pages on the phone: the page on a panel between the header and the tabs, as Roedy Mail's list */
  .hub-panel {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden auto;
    margin: 6px 12px 0;
    border-radius: 30px;
    background: var(--surface);
    box-shadow: var(--sh2);
    transition: background-color 300ms;
  }

  /* Around a panel there is room for its focus ring: outside, nothing that scrolls lies over it */
  .st-panel:focus-visible,
  .hub-panel:focus-visible,
  .m-panel:focus-visible {
    outline-offset: 2px;
  }

  .m-page {
    position: relative;
    z-index: 1;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  /* "Access denied" on the phone: the message on a panel of its own */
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
