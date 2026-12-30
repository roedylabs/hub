<!--
  Setup wizard: one route, the step comes from the wizard's state
  (`#lib/setup.svelte.ts`). Each step is its own component inside the shared
  frame (`AuthShell`). Language and theme switch in the frame (`prefs`); the
  page keeps them in this tab's session for `setup/complete`. After
  "Finish setup" the wizard signs in via `session.load()` and opens the home
  page with "‹App› is set up." ("Setting up …" stays until then). "No
  connection" covers every step and the loading of the setup status before
  the first one.

  Design: the "Roedy Hub" design canvas, page "Setup". Taken over from Roedy
  Mail (`apps/web/src/routes/setup/+page.svelte`).
-->
<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import NoConnection from '#lib/components/auth/NoConnection.svelte';
  import StepAdmin from '#lib/components/setup/StepAdmin.svelte';
  import StepCodes from '#lib/components/setup/StepCodes.svelte';
  import StepMfa from '#lib/components/setup/StepMfa.svelte';
  import StepPassword from '#lib/components/setup/StepPassword.svelte';
  import StepReview from '#lib/components/setup/StepReview.svelte';
  import StepToken from '#lib/components/setup/StepToken.svelte';
  import { SetupTargets } from '#lib/components/setup/targets.ts';
  import { api, NET_PROBE_MS, NetworkError, Reconnect, ui } from '@roedy/ui';
  import { isMobileWidth } from '#lib/auth-layout.ts';
  import { choicesOf, SetupFlow, storeChoice, type Focus } from '#lib/setup.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { shake } from '#lib/shake.ts';
  import { prefs } from '#lib/state/prefs.svelte.ts';
  import { session, type PublicConfig } from '#lib/state/session.svelte.ts';
  import { guest } from '#lib/state/guest.svelte.ts';

  const targets = new SetupTargets();
  /** Controls a user may have moved to while a step waits (see `refocus`). */
  const CONTROLS = 'a[href],button,input,select,textarea,[role="button"],[role="radio"],[role="alertdialog"]';
  /** Pending focus timers of entered steps (see `entered`); cleared when the page goes. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping only, no state
  const enterTimers = new Set<ReturnType<typeof setTimeout>>();
  let netBox: HTMLDivElement | undefined = $state();

  const flow = new SetupFlow({
    fail: (field) => {
      void tick().then(() => {
        shake(targets.get('card'), targets.get('tile'));
        if (field) focus(field, false);
      });
    },
    focus: (field) => focus(field, false),
    entered: (_step, target) => {
      if (!target) return;
      // Only after the step has switched; if someone has chosen a field of the
      // card themselves in the meantime (fast typing, autofill), the focus stays
      // there instead of jumping in the middle of the input.
      const before = document.activeElement;
      focusLater(target, (now) => now === before || !targets.get('card')?.contains(now));
    },
    // Same step: only while no control has the focus (the heading, the page; not after a Tab to Back meanwhile).
    refocus: (target) => focusLater(target, (now) => !now?.closest(CONTROLS)),
    error: (text) => ui.toasts.error(text),
    offline: () => net.show(),
    reload: () => session.load(),
    signedIn: () => signIn(),
  });

  /**
   * Focuses `target` 40 ms from now if `may` still allows it with the element that has the focus then. The latest
   * request wins (step 5: the heading on entering, the code field once the key is there).
   */
  function focusLater(target: Focus, may: (now: Element | null) => boolean) {
    for (const timer of enterTimers) clearTimeout(timer);
    enterTimers.clear();
    const timer = setTimeout(() => {
      enterTimers.delete(timer);
      if (may(document.activeElement)) focus(target);
    }, 40);
    enterTimers.add(timer);
  }

  /**
   * Entering a step (`entering`): desktop the step's target without
   * scrolling; on mobile the heading instead of a field, so the on-screen
   * keyboard does not open at once, and instead of step 4's "Try again" (the
   * heading keeps the focus there).
   * A rejected field gets the focus on mobile too.
   */
  function focus(target: Focus, entering = true) {
    // "No connection" keeps the focus until it closes.
    if (net.open) return;
    const mobile = isMobileWidth(ui.width);
    const keyboard = target !== 'heading';
    const el = targets.get(mobile && entering && keyboard ? 'heading' : target) ?? targets.get('heading');
    if (!el || (el instanceof HTMLInputElement && el.disabled)) return;
    el.focus(mobile ? undefined : { preventScroll: true });
  }

  /** Aborts after `ms` (on the page's timers, unlike `AbortSignal.timeout`): no answer in time. */
  function deadline(ms: number): AbortController {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(new DOMException('No answer', 'TimeoutError')), ms);
    return ctrl;
  }

  /** The session load that runs (`loaded`). */
  let loading: { done: Promise<boolean>; ctrl: AbortController } | null = null;
  /**
   * Session load of an attempt or of the sign-in, `true` if the server answered. One at a time: a later caller waits
   * for the running one instead of starting a second one that could finish first. Its own deadline: a request that
   * hangs counts as no answer. An attempt that ends early (`signal`), as another takes its place, takes it along: the
   * other loads anew, and a sign-in that has waited goes on with that one's answer.
   */
  function loaded(signal?: AbortSignal): Promise<boolean> {
    if (!loading) {
      const ctrl = deadline(NET_PROBE_MS);
      const load = {
        ctrl,
        done: session
          .load(ctrl.signal)
          .then(() => !ctrl.signal.aborted && (session.status !== 'error' || session.failure !== 'offline'))
          .finally(() => end(load)),
      };
      loading = load;
    }
    const running = loading;
    signal?.addEventListener('abort', () => {
      end(running);
      running.ctrl.abort(signal.reason);
    });
    return running.done;
  }
  function end(load: typeof loading) {
    if (loading === load) loading = null;
  }

  /** An attempt of "No connection": the setup status; any answer counts, a server error too. */
  async function probe(signal: AbortSignal): Promise<boolean> {
    // The status could not be loaded before the first step: load the session again (a server error then shows the error page).
    if (session.status === 'error') return loaded(signal);
    try {
      const config = await api<PublicConfig>('GET', 'public/config', undefined, { signal });
      // Set up elsewhere in the meantime: the layout redirects to the sign-in.
      return config.setup_required ? true : await loaded(signal);
    } catch (error) {
      return !(error instanceof NetworkError);
    }
  }

  /**
   * After "Finish setup": load the signed-in session and open the home page with "‹App› is set up."; "Setting
   * up …" stays until that page is there. Without an answer (the session or the page's code)
   * "No connection" shows, and the sign-in goes on once the server answers. A run ends when the page goes or a newer
   * run starts.
   */
  let signInRun = 0;
  let gone = false;
  async function signIn(): Promise<void> {
    const run = ++signInRun;
    const owns = () => !gone && run === signInRun;
    const retryOnAnswer = () => {
      signInOnAnswer = true;
      net.show();
    };
    guest.setupLeaving = true;
    const answered = await loaded();
    if (!owns()) return;
    if (!answered) {
      retryOnAnswer();
      return;
    }
    if (!session.authed) {
      // No session (cookie rejected) or a server error: the layout shows the sign-in or the error page.
      guest.setupLeaving = false;
      return;
    }
    try {
      // Settings are optional here: a deadline, so that a request without an answer does not hold "Setting up …".
      await prefs.load(deadline(NET_PROBE_MS).signal);
    } catch {
      // The look chosen in the wizard stays applied.
    }
    if (!owns()) return;
    try {
      await goto(resolve('/hub/start'), { replace: true });
      ui.toasts.show(m.setup_done_text({ app: session.appName }));
    } catch {
      // The page did not load (no answer): stay on the review and try again with the next answer.
      if (owns()) retryOnAnswer();
    }
  }

  /** The wizard opened with "No connection" (no step entered yet): enter it once the server answers. */
  let enterOnAnswer = false;
  /** The sign-in after "Finish setup" got no answer: go on once the server answers. */
  let signInOnAnswer = false;
  const net = new Reconnect({
    probe,
    stayed: () => shake(netBox, undefined),
    answered: () => {
      // Step 4 asks again for a key that got no answer.
      flow.online();
      if (signInOnAnswer) {
        signInOnAnswer = false;
        void signIn();
      }
      if (!enterOnAnswer) return;
      enterOnAnswer = false;
      flow.enter();
    },
  });

  onMount(() => {
    // The stored language and theme apply to every step (this tab's session).
    const { lang, mode } = choicesOf();
    prefs.set({ lang, mode });
    synced = true;
    if (session.status === 'error') {
      enterOnAnswer = true;
      net.show();
    } else flow.enter();
  });
  /**
   * The frame's buttons change `prefs`: kept in the session (reload, `setup/complete`); only once the stored ones are
   * applied, and not once the setup is done.
   */
  let synced = $state(false);
  $effect(() => {
    const lang = prefs.values.lang;
    const mode = prefs.values.mode ?? 'system';
    if (synced && !guest.setupLeaving) storeChoice({ lang, mode });
  });

  onDestroy(() => {
    gone = true;
    for (const timer of enterTimers) clearTimeout(timer);
    flow.dispose();
    net.close();
    guest.setupLeaving = false;
  });
</script>

<svelte:window onoffline={() => net.show()} ononline={() => net.online()} />

{#if flow.step === 1}
  <StepToken {flow} {targets} hidden={net.open} />
{:else if flow.step === 2}
  <StepAdmin {flow} {targets} hidden={net.open} />
{:else if flow.step === 3}
  <StepPassword {flow} {targets} hidden={net.open} />
{:else if flow.step === 4}
  <StepMfa {flow} {targets} hidden={net.open} />
{:else if flow.step === 5}
  <StepCodes {flow} {targets} hidden={net.open} />
{:else if flow.step === 6}
  <StepReview {flow} {targets} hidden={net.open} />
{/if}
{#if net.open}<NoConnection {net} text={m.net_text_setup()} bind:box={netBox} />{/if}
