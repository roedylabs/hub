/**
 * Start and end of a session in the browser: load the account after sign-in
 * or accepting an invitation, sign out, and a password that the link from the
 * mail has reset (then the server has already ended all sessions). Also what
 * the hub's open tabs tell each other: sign-in, sign-out, saved settings and a
 * change of the account's name, photo or colour. A tab that missed another
 * one's sign-in finds out by itself: every request of a page names the account
 * it shows (`connectAccount`), and once the hub refuses one for that, the tab
 * catches up (`resync`). That is all there is to do about it: nothing of the
 * request happened, and nobody sends it again. Once a lost connection is back,
 * account and settings are read again: the hub may have saved a change whose
 * answer got lost.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/state/account.ts`) without
 * the state of mail accounts; push registers this browser again after every
 * sign-in.
 */
import { api, ApiError, connectAccount, isApiError, network, ui } from '@roedy/ui';
import { push } from '#lib/push.svelte.ts';
import { isGuestPath } from '#lib/routes.ts';
import { prefs } from '#lib/state/prefs.svelte.ts';
import { guest } from '#lib/state/guest.svelte.ts';
import { session } from '#lib/state/session.svelte.ts';
import { forgetRecent } from '#lib/search.svelte.ts';
import { inbox } from '#lib/state/inbox.svelte.ts';
import { myApps } from '#lib/state/my-apps.svelte.ts';
import { hubSearch } from '#lib/state/search.svelte.ts';
import { newLanguage, onNewLanguage, onReplaced } from '../../frame/base.ts';

/** So often in a row `resync` reads: when someone else has signed in once more meanwhile, or the settings did not come. */
const MAX_ROUNDS = 3;
/** Someone else is signed in, as this tab has learned, and it has not read yet who and with which settings. */
let behind = false;
/** The `resync` that runs, for all who ask meanwhile, and whether anyone has since its last round began. */
let resyncing: Promise<void> | null = null;
let asked = false;
/** The `loadSession`s that run: each reads both itself, and a request for the session beside it would void its answer. */
let reading = 0;
/** What `loadSession` finds: why the account is not there, if it is not. */
type Loaded = 'in' | 'out' | 'failed';
/** Counts them, and the newest: whoever waits for one before it gets its answer, too. */
let loads = 0;
let newest: Promise<Loaded>;

/** The account, its settings or both are to be read again. */
const outdated = () => behind || prefs.mismatched;

/** The account the page shows. The pages for guests show none: they are for whoever opens them, a sign-in above all. */
const shown = () => (isGuestPath(location.pathname) ? undefined : session.user?.id);

/**
 * Someone else has signed in, and this tab learns of it without a word from theirs: the hub has refused a request in
 * the name of the account shown here (409 `account_mismatch`), or the account and the settings that loaded are not the
 * same person's. Reads both again, the account first: for another one `onEnd` starts afresh. For the same one – it may
 * have been the settings that were out of date – they follow. Without an answer it waits until the connection is back.
 * Neither of the two names an account: they tell whose they are.
 */
function resync(): Promise<void> {
  behind = asked = true;
  return (resyncing ??= Promise.resolve().then(catchUp));
}

async function catchUp(): Promise<void> {
  try {
    for (let round = 1; outdated() && !reading && session.user && round <= MAX_ROUNDS; round++) {
      behind = asked = false;
      if (await readRound(session.user.id)) continue;
      // Whoever asked since may have meant the account shown by now, which this round was not about.
      if (!asked) return;
    }
  } finally {
    resyncing = null;
  }
}

/** Reads both once; `false` if it ended early: someone else is shown by then than `account`, or there was no answer. */
async function readRound(account: string): Promise<boolean> {
  try {
    await session.refreshUser();
  } catch {
    behind = true;
    return false;
  }
  if (session.user?.id !== account) return false;
  if (!(await prefs.follow())) behind = true;
  return true;
}

/**
 * Loads the account's settings: at the start, with "Try again", once the hub answers again and once more after a
 * sign-in. A failure stays silent here, what is missing says so itself. After 401 the session has ended, and the frame
 * leads to the sign-in; but only while this attempt counts: one that another replaced, such as the previous account's,
 * says nothing about it, and asking for the session again would discard the answer that a sign-in waits for.
 */
export async function loadSettings(): Promise<void> {
  try {
    await prefs.load();
  } catch (error) {
    const missing = session.authed && prefs.loaded && !prefs.remote && !prefs.loading;
    if (missing && error instanceof ApiError && error.status === 401) void session.refreshUser().catch(() => {});
  }
}

/**
 * After a new session (sign-in, invitation accepted, setup): first the settings (the account's theme), then the
 * account. `false` if the account is not signed in afterwards (cookie rejected, session ended in the meantime).
 */
export async function loadSignedIn(): Promise<boolean> {
  return (await loadSession()) === 'in';
}

/**
 * `loadSignedIn` telling why the account is not there: `out` the server answered without a session (it ended in the
 * meantime), `failed` the account did not load (no answer, server error), so trying again may help. Called again while
 * one runs, as when somebody signs in here right after someone else did elsewhere, the newest counts for all.
 */
export function loadSession(): Promise<Loaded> {
  reading++;
  behind = false;
  newest = readBoth(++loads).finally(() => {
    reading--;
    // Someone else signed in between the two answers: the settings are still those of the account before.
    if (!reading && outdated()) void resync();
  });
  return newest;
}

async function readBoth(own: number): Promise<Loaded> {
  let lost = false;
  try {
    await prefs.load();
  } catch {
    // Without settings the defaults apply.
    lost = network.offline;
  }
  // The newer one asks for the session itself, and a request beside it would void the answer it waits for.
  if (own !== loads) return newest;
  try {
    await session.loadUser();
  } catch {
    return own === loads ? 'failed' : newest;
  }
  if (own !== loads) return newest;
  if (!session.authed) return 'out';
  session.announce();
  if (session.user) push.resume(session.user.id).catch(() => {});
  // The settings are missing. Either the hub answers again: the frame, which loads them then, heard of it before the
  // account was there. Or an answer from before the sign-in, that nobody is signed in, took them along (`onEnd`).
  if (!prefs.remote && !prefs.loading && (lost || !prefs.loaded)) void loadSettings();
  return 'in';
}

// The session ended without signing out in this tab, or another tab signed in a different account.
session.onEnd((next) => {
  // The error message that revealed the end (e.g. 401 on save) stays on the sign-in page.
  const failure = ui.toast?.error ? ui.toast.text : null;
  forgetAccount(!next);
  if (failure) ui.toasts.error(failure);
  // A different account: its settings as after sign-in.
  if (next) void loadSignedIn();
});

// Settings saved in one tab show in the others at once, and so do the account's name, photo and colour
// (`#lib/profile.svelte.ts` announces them): the message does not say which, so each reads both again. Reading announces
// nothing itself. Until a sign-in knows whose the settings are, it names no account; `loadSession` announces it right
// after.
prefs.onSaved(() => {
  if (session.authed) session.announce();
});
session.onAnnounced(() => {
  void prefs.follow();
  // A failure leaves the account as it was here.
  void session.refreshUser().catch(() => {});
});
// The hub writes in the language that is stored. Once that is another one, whoever shows something in its words asks for
// it once more: the bell, the pages, and for all of them the apps and the search.
prefs.onNewLanguage(newLanguage);
onNewLanguage(() => {
  myApps.renew();
  hubSearch.renew();
});
// That someone else has signed in shows here also without a message: from a tab that is closed by then, say, or one that
// had not read the account yet.
connectAccount({ id: shown, refused: () => void resync() });
// The bell is part of the frame, which sends its requests itself.
onReplaced((account) => {
  if (account === shown()) void resync();
});
prefs.onMismatch(
  () => session.user?.id,
  () => void resync(),
);
// The hub may have saved a name, photo, colour or setting here whose answer got lost with the connection: both once more,
// as after a message. What is under way reads them itself, and settings that are missing altogether are the layout's.
network.onReturn(() => {
  if (reading || resyncing) return;
  if (outdated()) void resync();
  else if (session.user) {
    if (prefs.remote) void prefs.follow();
    void session.refreshUser().catch(() => {});
  }
});

// The hub had nothing but errors for the tab when it last caught up: once more when somebody looks at it. An account that
// is out of date shows with the next request, which the hub refuses, but settings that are someone else's do not.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && outdated() && !reading) void resync();
});

/**
 * Discards the account's state: toasts, settings, the apps, the notifications, the search and its recent searches, and
 * the account. `signedOut`: the pages without sign-in follow; otherwise another account is signed in already
 * (`prefs.reset`).
 */
export function forgetAccount(signedOut = true): void {
  ui.reset();
  guest.reset();
  prefs.reset(signedOut);
  push.reset();
  myApps.reset();
  inbox.reset();
  hubSearch.reset();
  forgetRecent();
  session.forget();
  // Other tabs of the same account ask the server and discard their state as well.
  session.announce();
}

/**
 * Sends pending settings, signs out at the server (docs/app-contract.md › Signing out) and discards the state: `out`,
 * also when nobody was signed in any more. `failed`: everything stays as it is. `switched`: someone else has signed in
 * since, whose session stays, and this tab shows them.
 *
 * `account` is the one who signs out: by default the one shown here now, as the tab may show someone else by the time
 * the settings are through. The sign-in shows none and names whose session it has just created.
 */
export async function signOut(account = shown()): Promise<'out' | 'failed' | 'switched'> {
  await prefs.settled();
  try {
    await api('POST', 'auth/logout', undefined, { account: account ?? null });
  } catch (error) {
    if (isApiError(error, 409, 'account_mismatch')) {
      // Until the tab has caught up, unless it had before.
      await resyncing;
      // Nobody is signed in here any more (`onEnd` has discarded the state), or was not yet: the sign-in.
      if (!session.user) return 'out';
      return session.user.id === account ? 'failed' : 'switched';
    }
    if (!(error instanceof ApiError && error.status === 401)) return 'failed';
  }
  forgetAccount();
  return 'out';
}
