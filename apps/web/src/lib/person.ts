/**
 * Administration › Users › a person (canvas "Administration", board `verwaltung-benutzer`, a person's page): the
 * values of the page from the users state (`UsersPage.show`). The hero (the avatar on the person's colour, grey
 * while suspended; "Account" or "Invitation", the name, the address, the chips), the role as radio rows (the own
 * one locked), app access as a menu per paired app, and on the right for an account "Sign-in & security" (devices,
 * multi-factor, recovery codes, password link – one the browser refused to copy opens under its row) and "Account"
 * (suspend or reactivate, remove; not for the own one), for an invitation its validity, what needs doing (a banner
 * with its buttons), its link and "Revoke".
 */
import { ago, avatarColors, ui, type IconName } from '@roedy/ui';
import { accessOptions, appName, textIn, type AdminApp } from '#lib/apps.ts';
import { m } from '#lib/paraglide/messages.js';
import { initialsOf, session } from '#lib/state/session.svelte.ts';
import {
  atOf,
  avatarOf,
  dayMonth,
  displayName,
  expiryOf,
  ROLES,
  roleDesc,
  roleIcon,
  roleLabel,
  statusLabel,
  type ListedUser,
  type Role,
  type UsersPage,
} from '#lib/users.svelte.ts';

/** A chip of the hero. */
export interface PersonFact {
  label: string;
  icon: IconName;
}

/** An option of the role card: a radio row. */
export interface PersonRole {
  role: Role;
  label: string;
  desc: string;
  icon: IconName;
  checked: boolean;
  pick: () => void;
}

/** Access to one paired app: its menu, applied at once. */
export interface PersonAccess {
  slug: string;
  name: string;
  desc: string;
  /** The app's icon; without one the row shows the apps' symbol. */
  icon: string | null;
  /** The chosen option; `''` is "No access". */
  value: string;
  options: { value: string; label: string; sub?: string }[];
  pick: (value: string) => void;
}

/** A button of the invitation's banner or its link's row. */
export interface PersonButton {
  label: string;
  icon: IconName;
  tone: 'ink' | 'quiet';
  busy: boolean;
  disabled: boolean;
  onclick: () => void;
}

/** What needs doing about an invitation, above its rows. */
export interface PersonBanner {
  tone: 'info' | 'err' | 'quiet';
  icon: IconName;
  title: string;
  text: string;
  buttons: PersonButton[];
}

/** "Sign-in & security" of an account (`GET users/:id`). */
export interface PersonSecurity {
  /** The details load without earlier ones: one row "Loading devices…". */
  loading: boolean;
  /** They failed: the card's error with "Try again", without rows. */
  failed: boolean;
  /** "Signed in on 2 devices · last active 5 min ago". */
  devices: string;
  mfa: boolean;
  /** "Reset multi-factor": multi-factor on, not the own account. */
  canReset: boolean;
  /** "8 of 10 recovery codes left" or "No recovery codes". */
  codes: string;
  /** The recovery codes as slots; `null` without codes. */
  slots: { left: number; total: number } | null;
  /** "Password link": an active account other than the own. */
  canLink: boolean;
  /** "A link with which ‹name› sets a new password". */
  pwDesc: string;
  /** A password link the browser refused to copy, kept on the page to copy from there, with how to pass it on. */
  kept: { url: string; note: string } | null;
  retry: () => void;
  reset: () => void;
  link: () => void;
  copyKept: () => void;
}

/** The invitation's card. */
export interface PersonInvitation {
  expired: boolean;
  /** "Valid until 13 December" or "Expired on 2 December". */
  valid: string;
  /** "Invited 2 days ago". */
  invited: string;
  banner: PersonBanner | null;
  /** Without a banner: the link's row with "Copy link" and "Resend". */
  linkButtons: PersonButton[];
  revoke: () => void;
}

/** The account's card (not the own one). */
export interface PersonAccount {
  locked: boolean;
  /** What suspending or reactivating does. */
  lockDesc: string;
  removeDesc: string;
  lock: () => void;
  unlock: () => void;
  remove: () => void;
}

export interface PersonValues {
  id: string;
  name: string;
  isMe: boolean;
  invited: boolean;
  /** "Account" or "Invitation". */
  eyebrow: string;
  /** Under the name: the address, or "Invitation pending" for an invitation without a name. */
  sub: string;
  avatar: { initials: string; photo: string | null; bg: string; fg: string };
  facts: PersonFact[];
  /** What the role is for, or for the own account that only another administrator changes it. */
  roleDesc: string;
  roles: PersonRole[];
  /** Empty without paired apps: then there is no card. */
  access: PersonAccess[];
  security: PersonSecurity | null;
  invitation: PersonInvitation | null;
  account: PersonAccount | null;
}

/** The page: the list loads, it failed (`text`), the person is not (any more) in it, or the person. */
export type PersonPage =
  | { state: 'loading' }
  | { state: 'failed'; text: string; retry: () => void }
  | { state: 'gone' }
  | { state: 'ready'; person: PersonValues };

const STATUS_ICONS: Record<'active' | 'invited' | 'expired' | 'locked', IconName> = {
  active: 'ti-circle-check',
  invited: 'ti-mail-forward',
  expired: 'ti-clock-x',
  locked: 'ti-lock',
};

/** `grayscale(.9)` of a colour `#rrggbb` (the filter's matrix): a suspended account's avatar, as in the canvas. */
export function greyed(hex: string, amount = 0.9): string {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const;
  const s = 1 - amount;
  const matrix = [
    [0.2126 + 0.7874 * s, 0.7152 - 0.7152 * s, 0.0722 - 0.0722 * s],
    [0.2126 - 0.2126 * s, 0.7152 + 0.2848 * s, 0.0722 - 0.0722 * s],
    [0.2126 - 0.2126 * s, 0.7152 - 0.7152 * s, 0.0722 + 0.9278 * s],
  ] as const;
  const channel = ([r, g, b]: readonly [number, number, number]) =>
    Math.round(Math.min(255, Math.max(0, r * rgb[0] + g * rgb[1] + b * rgb[2])))
      .toString(16)
      .padStart(2, '0');
  return `#${matrix.map(channel).join('')}`;
}

/** The avatar: the own one as everywhere (photo or its colour), an invitation without a name quiet, else by ID. */
function avatar(u: ListedUser, isMe: boolean, name: string): PersonValues['avatar'] {
  const initials = initialsOf(name);
  if (isMe) {
    const colors = avatarColors(session.avatar.color, ui.dark);
    return { initials, photo: session.avatar.photo, bg: colors.bg, fg: colors.fg };
  }
  if (u.status === 'invited' && !u.name) return { initials, photo: null, bg: 'var(--sunken)', fg: 'var(--mfg)' };
  const [bg, fg] = avatarOf(u.id);
  return u.status === 'locked'
    ? { initials, photo: null, bg: greyed(bg), fg: greyed(fg) }
    : { initials, photo: null, bg, fg };
}

/** "No access" and the app's roles, its default marked; `''` stands for no access. */
function accessMenu(p: UsersPage, u: ListedUser, app: AdminApp): PersonAccess {
  const current = u.apps?.[app.slug] ?? null;
  return {
    slug: app.slug,
    name: appName(app),
    desc: textIn(app.description),
    icon: app.icon,
    value: current ?? '',
    options: accessOptions(app, current).map((o) => ({
      value: o.value ?? '',
      label: o.isDefault ? `${o.label} ${m.access_default_mark()}` : o.label,
      ...(o.desc ? { sub: o.desc } : {}),
    })),
    pick: (value) => p.setAccess(u, app.slug, value === '' ? null : value),
  };
}

function security(p: UsersPage, u: ListedUser, isMe: boolean, name: string, now: number): PersonSecurity {
  const d = p.details?.id === u.id ? p.details : null;
  const data = d?.data ?? null;
  let devices = '';
  if (data) {
    const n = data.sessions.length;
    const last = Math.max(0, ...data.sessions.map((s) => Date.parse(s.last_seen_at ?? s.created_at) || 0));
    devices =
      n === 0
        ? m.users_devices_none()
        : n === 1
          ? m.users_devices_one({ ago: ago(last, now) })
          : m.users_devices_many({ n, ago: ago(last, now) });
  }
  const rc = data?.recovery_codes ?? null;
  const mfa = !!u.mfa;
  const kept = p.pwKept?.id === u.id ? { url: p.pwKept.url, note: m.users_pw_link_kept({ name }) } : null;
  return {
    loading: !data && d?.status !== 'failed',
    failed: d?.status === 'failed',
    devices,
    mfa,
    canReset: mfa && !isMe,
    codes: rc ? m.users_codes_left({ unused: rc.unused, total: rc.total }) : m.users_codes_none(),
    slots: rc ? { left: rc.unused, total: rc.total } : null,
    canLink: u.status === 'active' && !isMe,
    pwDesc: m.users_pw_desc({ name }),
    kept,
    retry: () => void p.loadDetails(u.id),
    reset: () => p.resetMfa(u),
    link: () => p.passwordLink(u),
    copyKept: () => void p.copyKept(u),
  };
}

function invitation(p: UsersPage, u: ListedUser, now: number): PersonInvitation {
  const exp = expiryOf(u);
  const expired = exp === null ? !!u.expired : exp <= now;
  const until = exp === null ? '' : dayMonth(exp);
  const off = !p.hasMail;
  const running = p.busy.get(u.id);
  const button = (kind: 'resend' | 'extend' | 'copy', tone: PersonButton['tone']): PersonButton =>
    kind === 'copy'
      ? {
          label: m.users_copy_link(),
          icon: 'ti-link',
          tone,
          busy: false,
          disabled: false,
          onclick: () => void p.copyLink(u),
        }
      : kind === 'resend'
        ? {
            label: m.users_resend(),
            icon: 'ti-send',
            tone,
            busy: running === 'resend',
            disabled: !!running,
            onclick: () => void p.resend(u),
          }
        : {
            label: m.users_extend(),
            icon: 'ti-calendar-plus',
            tone,
            busy: running === 'extend',
            disabled: !!running,
            onclick: () => void p.extend(u),
          };
  // An expired invitation is renewed: sent again (with mail) or extended.
  const renew = off ? [button('extend', 'ink')] : [button('resend', 'ink'), button('extend', 'quiet')];
  const failed = p.sendFail === u.id;
  let banner: PersonBanner | null = null;
  if (expired && failed) {
    // A failed "Resend" leaves it expired: its link no longer works, "Extend" does.
    banner = {
      tone: 'err',
      icon: 'ti-alert-circle',
      title: m.users_res_failed(),
      text: m.users_note_resend_failed_expired(),
      buttons: [button('extend', 'ink'), button('resend', 'quiet')],
    };
  } else if (expired && u.requested_at) {
    const when = ago(Date.parse(u.requested_at) || now, now);
    banner = {
      tone: 'info',
      icon: 'ti-mail-question',
      title: m.users_requested(),
      text: off ? m.users_note_requested_off({ ago: when }) : m.users_note_requested({ ago: when }),
      buttons: renew,
    };
  } else if (expired) {
    banner = {
      tone: 'info',
      icon: 'ti-clock-x',
      title: m.users_expired_long({ date: until }),
      text: off ? m.users_note_expired_off() : m.users_note_expired(),
      buttons: renew,
    };
  } else if (off) {
    banner = {
      tone: 'quiet',
      icon: 'ti-mail-off',
      title: m.users_no_mail_title(),
      text: m.users_note_off(),
      buttons: [button('copy', 'ink')],
    };
  } else if (failed || !u.mail_sent_at) {
    banner = {
      tone: 'err',
      icon: 'ti-alert-circle',
      title: m.users_res_failed(),
      text: failed ? m.users_note_resend_failed() : m.users_note_failed(),
      buttons: [button('copy', 'ink'), button('resend', 'quiet')],
    };
  }
  return {
    expired,
    valid: expired ? m.users_expired_long({ date: until }) : m.users_valid_until({ date: until }),
    invited: m.users_invited_long({ ago: ago(atOf(u), now) }),
    banner,
    linkButtons: banner ? [] : [button('copy', 'quiet'), button('resend', 'quiet')],
    revoke: () => p.remove(u),
  };
}

function person(p: UsersPage, u: ListedUser, now: number): PersonValues {
  const isMe = u.id === p.me;
  const name = displayName(u);
  const invited = u.status === 'invited';
  const exp = expiryOf(u);
  const expired = invited && (exp === null ? !!u.expired : exp <= now);
  const when = ago(atOf(u), now);
  const long = isMe
    ? m.users_last_now_long()
    : u.status === 'locked'
      ? m.users_last_locked({ ago: when })
      : expired
        ? m.users_expired_long({ date: exp === null ? '' : dayMonth(exp) })
        : invited
          ? m.users_invited_long({ ago: when })
          : m.users_last_long({ ago: when });
  const facts: PersonFact[] = [
    { label: roleLabel(u.role), icon: roleIcon(u.role) },
    { label: expired ? m.users_expired() : statusLabel(u.status), icon: STATUS_ICONS[expired ? 'expired' : u.status] },
    ...(u.mfa ? [{ label: m.users_mfa_on(), icon: 'ti-shield-check' as const }] : []),
    { label: long, icon: invited ? 'ti-calendar-time' : 'ti-clock' },
    ...(isMe ? [{ label: m.users_me(), icon: 'ti-user-check' as const }] : []),
  ];
  return {
    id: u.id,
    name,
    isMe,
    invited,
    eyebrow: invited ? m.users_invitation() : m.users_account(),
    sub: u.name ? u.email : m.users_pending(),
    avatar: avatar(u, isMe, name),
    facts,
    roleDesc: isMe ? m.users_own_role() : m.users_role_desc(),
    roles: ROLES.map((r) => ({
      role: r,
      label: roleLabel(r),
      desc: roleDesc(r),
      icon: roleIcon(r),
      checked: u.role === r,
      pick: () => p.setRole(u, r),
    })),
    access: p.paired.map((a) => accessMenu(p, u, a)),
    security: invited ? null : security(p, u, isMe, name, now),
    invitation: invited ? invitation(p, u, now) : null,
    account:
      invited || isMe
        ? null
        : {
            locked: u.status === 'locked',
            lockDesc: u.status === 'locked' ? m.users_unlock_desc({ name }) : m.users_lock_desc({ name }),
            removeDesc: m.users_remove_desc({ name, app: session.appName }),
            lock: () => p.lock(u),
            unlock: () => p.unlock(u),
            remove: () => p.remove(u),
          },
  };
}

/** The values of the page for the row `id`. */
export function personValues(p: UsersPage, id: string, now = Date.now()): PersonPage {
  if (p.status === 'loading') return { state: 'loading' };
  if (p.status === 'failed') return { state: 'failed', text: p.failure, retry: () => void p.retry() };
  const u = p.rows.find((r) => r.id === id);
  return u ? { state: 'ready', person: person(p, u, now) } : { state: 'gone' };
}
