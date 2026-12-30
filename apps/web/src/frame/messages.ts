/**
 * Texts of the frame in English and German, from the web app's message files
 * (`switcher_*`, `notice_*`, `bell_*` and `account_menu_*` keys, and those of the hub's pages that the account menu
 * shares), so that they are translated in one place. Named imports: the build keeps only these keys, not the whole
 * files.
 */
import {
  account_dark as enDark,
  account_light as enLight,
  account_menu_design as enDesign,
  account_menu_failed as enAccountFailed,
  account_menu_manage as enManageAccount,
  account_menu_sign_out as enSignOut,
  bell_all as enBellAll,
  bell_announce as enBellAnnounce,
  bell_announce_many as enBellAnnounceMany,
  bell_earlier as enBellEarlier,
  bell_empty_text as enBellEmptyText,
  bell_empty_title as enBellEmptyTitle,
  bell_failed as enBellFailed,
  bell_hours as enBellHours,
  bell_loading as enBellLoading,
  bell_mark_all as enBellMarkAll,
  bell_minutes as enBellMinutes,
  bell_new as enBellNew,
  bell_now as enBellNow,
  bell_remove as enBellRemove,
  bell_retry as enBellRetry,
  bell_settings as enBellSettings,
  bell_sign_in as enBellSignIn,
  bell_signed_out as enBellSignedOut,
  bell_today as enBellToday,
  bell_toggle as enBellToggle,
  bell_toggle_unread as enBellToggleUnread,
  bell_topic_security as enBellTopicSecurity,
  bell_topic_apps as enBellTopicApps,
  bell_topic_updates as enBellTopicUpdates,
  bell_topic_users as enBellTopicUsers,
  bell_unread as enBellUnread,
  bell_yesterday as enBellYesterday,
  error_logout as enNotSignedOut,
  error_pref as enNotSaved,
  loading_data as enLoadingData,
  notice_close as enNoticeClose,
  notice_maint_admin_text as enMaintAdminText,
  notice_maint_admin_title as enMaintAdminTitle,
  notice_maint_text as enMaintText,
  notice_maint_title as enMaintTitle,
  notice_maint_until as enMaintUntil,
  notice_manage as enManage,
  notice_more as enMore,
  notice_region as enRegion,
  region_lang_de as enGerman,
  region_lang_en as enEnglish,
  region_tab_lang as enLanguage,
  shell_account as enOwnAccount,
  shell_admin as enAdministration,
  switcher_account as enAccount,
  switcher_admin as enAdmin,
  switcher_failed as enFailed,
  switcher_hub as enHub,
  switcher_loading as enLoading,
  switcher_offline as enOffline,
  switcher_retry as enRetry,
  switcher_sign_in as enSignIn,
  switcher_signed_out as enSignedOut,
  switcher_toggle as enToggle,
} from '../../messages/en.json';
import {
  account_dark as deDark,
  account_light as deLight,
  account_menu_design as deDesign,
  account_menu_failed as deAccountFailed,
  account_menu_manage as deManageAccount,
  account_menu_sign_out as deSignOut,
  bell_all as deBellAll,
  bell_announce as deBellAnnounce,
  bell_announce_many as deBellAnnounceMany,
  bell_earlier as deBellEarlier,
  bell_empty_text as deBellEmptyText,
  bell_empty_title as deBellEmptyTitle,
  bell_failed as deBellFailed,
  bell_hours as deBellHours,
  bell_loading as deBellLoading,
  bell_mark_all as deBellMarkAll,
  bell_minutes as deBellMinutes,
  bell_new as deBellNew,
  bell_now as deBellNow,
  bell_remove as deBellRemove,
  bell_retry as deBellRetry,
  bell_settings as deBellSettings,
  bell_sign_in as deBellSignIn,
  bell_signed_out as deBellSignedOut,
  bell_today as deBellToday,
  bell_toggle as deBellToggle,
  bell_toggle_unread as deBellToggleUnread,
  bell_topic_security as deBellTopicSecurity,
  bell_topic_apps as deBellTopicApps,
  bell_topic_updates as deBellTopicUpdates,
  bell_topic_users as deBellTopicUsers,
  bell_unread as deBellUnread,
  bell_yesterday as deBellYesterday,
  error_logout as deNotSignedOut,
  error_pref as deNotSaved,
  loading_data as deLoadingData,
  notice_close as deNoticeClose,
  notice_maint_admin_text as deMaintAdminText,
  notice_maint_admin_title as deMaintAdminTitle,
  notice_maint_text as deMaintText,
  notice_maint_title as deMaintTitle,
  notice_maint_until as deMaintUntil,
  notice_manage as deManage,
  notice_more as deMore,
  notice_region as deRegion,
  region_lang_de as deGerman,
  region_lang_en as deEnglish,
  region_tab_lang as deLanguage,
  shell_account as deOwnAccount,
  shell_admin as deAdministration,
  switcher_account as deAccount,
  switcher_admin as deAdmin,
  switcher_failed as deFailed,
  switcher_hub as deHub,
  switcher_loading as deLoading,
  switcher_offline as deOffline,
  switcher_retry as deRetry,
  switcher_sign_in as deSignIn,
  switcher_signed_out as deSignedOut,
  switcher_toggle as deToggle,
} from '../../messages/de.json';

export type Locale = 'en' | 'de';

export interface Messages {
  account: string;
  admin: string;
  failed: string;
  /** The home page by its short name, the same in every language: its tile, and its row without the apps. */
  hub: string;
  loading: string;
  offline: string;
  retry: string;
  signIn: string;
  signedOut: string;
  toggle: string;
}

/** Texts of the notice bar; `maintUntil` has the placeholder `{time}`. */
export interface NoticeMessages {
  close: string;
  maintAdminText: string;
  maintAdminTitle: string;
  maintText: string;
  maintTitle: string;
  maintUntil: string;
  manage: string;
  more: string;
  region: string;
}

/**
 * Texts of the notification bell; `{count}` and `{title}` are placeholders
 * ([`fill`]).
 */
export interface BellMessages {
  /** The hub's entries by their short names (the switcher's): where a notification of the hub's own comes from. */
  account: string;
  admin: string;
  all: string;
  announce: string;
  announceMany: string;
  earlier: string;
  emptyText: string;
  emptyTitle: string;
  failed: string;
  hours: string;
  loading: string;
  markAll: string;
  minutes: string;
  new: string;
  now: string;
  remove: string;
  retry: string;
  settings: string;
  signIn: string;
  signedOut: string;
  today: string;
  toggle: string;
  toggleUnread: string;
  topicUpdates: string;
  topicApps: string;
  topicUsers: string;
  topicSecurity: string;
  unread: string;
  yesterday: string;
}

export const BELL_MESSAGES: Record<Locale, BellMessages> = {
  en: {
    account: enAccount,
    admin: enAdmin,
    all: enBellAll,
    announce: enBellAnnounce,
    announceMany: enBellAnnounceMany,
    earlier: enBellEarlier,
    emptyText: enBellEmptyText,
    emptyTitle: enBellEmptyTitle,
    failed: enBellFailed,
    hours: enBellHours,
    loading: enBellLoading,
    markAll: enBellMarkAll,
    minutes: enBellMinutes,
    new: enBellNew,
    now: enBellNow,
    remove: enBellRemove,
    retry: enBellRetry,
    settings: enBellSettings,
    signIn: enBellSignIn,
    signedOut: enBellSignedOut,
    today: enBellToday,
    toggle: enBellToggle,
    toggleUnread: enBellToggleUnread,
    topicUpdates: enBellTopicUpdates,
    topicApps: enBellTopicApps,
    topicUsers: enBellTopicUsers,
    topicSecurity: enBellTopicSecurity,
    unread: enBellUnread,
    yesterday: enBellYesterday,
  },
  de: {
    account: deAccount,
    admin: deAdmin,
    all: deBellAll,
    announce: deBellAnnounce,
    announceMany: deBellAnnounceMany,
    earlier: deBellEarlier,
    emptyText: deBellEmptyText,
    emptyTitle: deBellEmptyTitle,
    failed: deBellFailed,
    hours: deBellHours,
    loading: deBellLoading,
    markAll: deBellMarkAll,
    minutes: deBellMinutes,
    new: deBellNew,
    now: deBellNow,
    remove: deBellRemove,
    retry: deBellRetry,
    settings: deBellSettings,
    signIn: deBellSignIn,
    signedOut: deBellSignedOut,
    today: deBellToday,
    toggle: deBellToggle,
    toggleUnread: deBellToggleUnread,
    topicUpdates: deBellTopicUpdates,
    topicApps: deBellTopicApps,
    topicUsers: deBellTopicUsers,
    topicSecurity: deBellTopicSecurity,
    unread: deBellUnread,
    yesterday: deBellYesterday,
  },
};

/** `text` with its `{name}` placeholders replaced. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

export const NOTICE_MESSAGES: Record<Locale, NoticeMessages> = {
  en: {
    close: enNoticeClose,
    maintAdminText: enMaintAdminText,
    maintAdminTitle: enMaintAdminTitle,
    maintText: enMaintText,
    maintTitle: enMaintTitle,
    maintUntil: enMaintUntil,
    manage: enManage,
    more: enMore,
    region: enRegion,
  },
  de: {
    close: deNoticeClose,
    maintAdminText: deMaintAdminText,
    maintAdminTitle: deMaintAdminTitle,
    maintText: deMaintText,
    maintTitle: deMaintTitle,
    maintUntil: deMaintUntil,
    manage: deManage,
    more: deMore,
    region: deRegion,
  },
};

export const MESSAGES: Record<Locale, Messages> = {
  en: {
    account: enAccount,
    admin: enAdmin,
    failed: enFailed,
    hub: enHub,
    loading: enLoading,
    offline: enOffline,
    retry: enRetry,
    signIn: enSignIn,
    signedOut: enSignedOut,
    toggle: enToggle,
  },
  de: {
    account: deAccount,
    admin: deAdmin,
    failed: deFailed,
    hub: deHub,
    loading: deLoading,
    offline: deOffline,
    retry: deRetry,
    signIn: deSignIn,
    signedOut: deSignedOut,
    toggle: deToggle,
  },
};

/**
 * Texts of the account menu: the same words as in the hub's own, which has them in the package (`AccountMenu` of
 * `@roedy/ui`, which the frame does not load), and what only the frame says.
 */
export interface AccountMessages {
  /** The avatar's name while there is no account to name it after. */
  account: string;
  admin: string;
  dark: string;
  design: string;
  english: string;
  failed: string;
  german: string;
  language: string;
  light: string;
  loading: string;
  manage: string;
  notSaved: string;
  notSignedOut: string;
  retry: string;
  signedOut: string;
  signIn: string;
  signOut: string;
}

export const ACCOUNT_MESSAGES: Record<Locale, AccountMessages> = {
  en: {
    account: enOwnAccount,
    admin: enAdministration,
    dark: enDark,
    design: enDesign,
    english: enEnglish,
    failed: enAccountFailed,
    german: enGerman,
    language: enLanguage,
    light: enLight,
    loading: enLoadingData,
    manage: enManageAccount,
    notSaved: enNotSaved,
    notSignedOut: enNotSignedOut,
    retry: enRetry,
    signedOut: enSignedOut,
    signIn: enSignIn,
    signOut: enSignOut,
  },
  de: {
    account: deOwnAccount,
    admin: deAdministration,
    dark: deDark,
    design: deDesign,
    english: deEnglish,
    failed: deAccountFailed,
    german: deGerman,
    language: deLanguage,
    light: deLight,
    loading: deLoadingData,
    manage: deManageAccount,
    notSaved: deNotSaved,
    notSignedOut: deNotSignedOut,
    retry: deRetry,
    signedOut: deSignedOut,
    signIn: deSignIn,
    signOut: deSignOut,
  },
};

/** German for every `de…` tag, otherwise English (the hub's base language). */
export function localeOf(tag: string | null | undefined): Locale {
  return tag?.trim().toLowerCase().split(/[-_]/)[0] === 'de' ? 'de' : 'en';
}
