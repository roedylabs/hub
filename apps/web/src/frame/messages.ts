/**
 * Texts of the frame in English and German, from the web app's message files
 * (`switcher_*` and `notice_*` keys), so that they are translated in one
 * place. Named imports: the build keeps only these keys, not the whole files.
 */
import {
  notice_close as enNoticeClose,
  notice_maint_admin_text as enMaintAdminText,
  notice_maint_admin_title as enMaintAdminTitle,
  notice_maint_text as enMaintText,
  notice_maint_title as enMaintTitle,
  notice_maint_until as enMaintUntil,
  notice_manage as enManage,
  notice_more as enMore,
  notice_region as enRegion,
  switcher_account as enAccount,
  switcher_admin as enAdmin,
  switcher_empty as enEmpty,
  switcher_failed as enFailed,
  switcher_home as enHome,
  switcher_loading as enLoading,
  switcher_offline as enOffline,
  switcher_retry as enRetry,
  switcher_sign_in as enSignIn,
  switcher_signed_out as enSignedOut,
  switcher_toggle as enToggle,
} from '../../messages/en.json';
import {
  notice_close as deNoticeClose,
  notice_maint_admin_text as deMaintAdminText,
  notice_maint_admin_title as deMaintAdminTitle,
  notice_maint_text as deMaintText,
  notice_maint_title as deMaintTitle,
  notice_maint_until as deMaintUntil,
  notice_manage as deManage,
  notice_more as deMore,
  notice_region as deRegion,
  switcher_account as deAccount,
  switcher_admin as deAdmin,
  switcher_empty as deEmpty,
  switcher_failed as deFailed,
  switcher_home as deHome,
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
  empty: string;
  failed: string;
  home: string;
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
    empty: enEmpty,
    failed: enFailed,
    home: enHome,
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
    empty: deEmpty,
    failed: deFailed,
    home: deHome,
    loading: deLoading,
    offline: deOffline,
    retry: deRetry,
    signIn: deSignIn,
    signedOut: deSignedOut,
    toggle: deToggle,
  },
};

/** German for every `de…` tag, otherwise English (the hub's base language). */
export function localeOf(tag: string | null | undefined): Locale {
  return tag?.trim().toLowerCase().split(/[-_]/)[0] === 'de' ? 'de' : 'en';
}
