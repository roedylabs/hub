/**
 * Icon registry: the Roedy apps' Tabler icons by the class name of the icon
 * font (`ti-…`), so that only these end up in the bundle. Names in data must
 * mean the same icon in every app: the logo icons of the hub's branding
 * (`crate::logo`), the apps' icons in their manifests, the icons of the
 * hub's audit log texts (`api::audit::texts`); plus the icons of the
 * package's components and the hub's pages. An app shows an icon outside the
 * set by passing the Tabler component to `<Icon>` instead of a name.
 *
 * Taken over from Roedy Mail (`apps/web/src/lib/icons.ts`), trimmed to the
 * icons the hub uses.
 */
import type { Icon } from '@tabler/icons-svelte-runes';
import IconAddressBook from '@tabler/icons-svelte-runes/icons/address-book';
import IconAdjustmentsHorizontal from '@tabler/icons-svelte-runes/icons/adjustments-horizontal';
import IconAlertCircle from '@tabler/icons-svelte-runes/icons/alert-circle';
import IconAlertOctagon from '@tabler/icons-svelte-runes/icons/alert-octagon';
import IconAlertTriangle from '@tabler/icons-svelte-runes/icons/alert-triangle';
import IconAlignLeft from '@tabler/icons-svelte-runes/icons/align-left';
import IconApps from '@tabler/icons-svelte-runes/icons/apps';
import IconArchive from '@tabler/icons-svelte-runes/icons/archive';
import IconArrowBackUp from '@tabler/icons-svelte-runes/icons/arrow-back-up';
import IconArrowBackUpDouble from '@tabler/icons-svelte-runes/icons/arrow-back-up-double';
import IconArrowBigUpLines from '@tabler/icons-svelte-runes/icons/arrow-big-up-lines';
import IconArrowDown from '@tabler/icons-svelte-runes/icons/arrow-down';
import IconArrowForwardUp from '@tabler/icons-svelte-runes/icons/arrow-forward-up';
import IconArrowLeft from '@tabler/icons-svelte-runes/icons/arrow-left';
import IconArrowRight from '@tabler/icons-svelte-runes/icons/arrow-right';
import IconArrowUp from '@tabler/icons-svelte-runes/icons/arrow-up';
import IconArrowUpRight from '@tabler/icons-svelte-runes/icons/arrow-up-right';
import IconArrowsDiagonal from '@tabler/icons-svelte-runes/icons/arrows-diagonal';
import IconArrowsMinimize from '@tabler/icons-svelte-runes/icons/arrows-minimize';
import IconAt from '@tabler/icons-svelte-runes/icons/at';
import IconBeach from '@tabler/icons-svelte-runes/icons/beach';
import IconBell from '@tabler/icons-svelte-runes/icons/bell';
import IconBellCheck from '@tabler/icons-svelte-runes/icons/bell-check';
import IconBellOff from '@tabler/icons-svelte-runes/icons/bell-off';
import IconBan from '@tabler/icons-svelte-runes/icons/ban';
import IconBellRinging from '@tabler/icons-svelte-runes/icons/bell-ringing';
import IconBolt from '@tabler/icons-svelte-runes/icons/bolt';
import IconBrandDocker from '@tabler/icons-svelte-runes/icons/brand-docker';
import IconBrandGithub from '@tabler/icons-svelte-runes/icons/brand-github';
import IconBrandRust from '@tabler/icons-svelte-runes/icons/brand-rust';
import IconBrandSvelte from '@tabler/icons-svelte-runes/icons/brand-svelte';
import IconBrush from '@tabler/icons-svelte-runes/icons/brush';
import IconBug from '@tabler/icons-svelte-runes/icons/bug';
import IconBuilding from '@tabler/icons-svelte-runes/icons/building';
import IconCalendar from '@tabler/icons-svelte-runes/icons/calendar';
import IconCalendarEvent from '@tabler/icons-svelte-runes/icons/calendar-event';
import IconCalendarPlus from '@tabler/icons-svelte-runes/icons/calendar-plus';
import IconCalendarTime from '@tabler/icons-svelte-runes/icons/calendar-time';
import IconCalendarWeek from '@tabler/icons-svelte-runes/icons/calendar-week';
import IconChartPie from '@tabler/icons-svelte-runes/icons/chart-pie';
import IconCheck from '@tabler/icons-svelte-runes/icons/check';
import IconChecks from '@tabler/icons-svelte-runes/icons/checks';
import IconChevronDown from '@tabler/icons-svelte-runes/icons/chevron-down';
import IconChevronLeft from '@tabler/icons-svelte-runes/icons/chevron-left';
import IconChevronRight from '@tabler/icons-svelte-runes/icons/chevron-right';
import IconChevronUp from '@tabler/icons-svelte-runes/icons/chevron-up';
import IconCircleCheck from '@tabler/icons-svelte-runes/icons/circle-check';
import IconCircleDashed from '@tabler/icons-svelte-runes/icons/circle-dashed';
import IconCircleX from '@tabler/icons-svelte-runes/icons/circle-x';
import IconClock from '@tabler/icons-svelte-runes/icons/clock';
import IconClockExclamation from '@tabler/icons-svelte-runes/icons/clock-exclamation';
import IconClockHour4 from '@tabler/icons-svelte-runes/icons/clock-hour-4';
import IconClockOff from '@tabler/icons-svelte-runes/icons/clock-off';
import IconClockX from '@tabler/icons-svelte-runes/icons/clock-x';
import IconCloud from '@tabler/icons-svelte-runes/icons/cloud';
import IconCloudCheck from '@tabler/icons-svelte-runes/icons/cloud-check';
import IconCloudDownload from '@tabler/icons-svelte-runes/icons/cloud-download';
import IconCloudOff from '@tabler/icons-svelte-runes/icons/cloud-off';
import IconCloudUpload from '@tabler/icons-svelte-runes/icons/cloud-upload';
import IconCode from '@tabler/icons-svelte-runes/icons/code';
import IconColorSwatch from '@tabler/icons-svelte-runes/icons/color-swatch';
import IconCommand from '@tabler/icons-svelte-runes/icons/command';
import IconCompass from '@tabler/icons-svelte-runes/icons/compass';
import IconCopy from '@tabler/icons-svelte-runes/icons/copy';
import IconCrown from '@tabler/icons-svelte-runes/icons/crown';
import IconCut from '@tabler/icons-svelte-runes/icons/cut';
import IconDatabase from '@tabler/icons-svelte-runes/icons/database';
import IconDatabaseOff from '@tabler/icons-svelte-runes/icons/database-off';
import IconDatabasePlus from '@tabler/icons-svelte-runes/icons/database-plus';
import IconDatabaseX from '@tabler/icons-svelte-runes/icons/database-x';
import IconDeviceDesktop from '@tabler/icons-svelte-runes/icons/device-desktop';
import IconDeviceDesktopOff from '@tabler/icons-svelte-runes/icons/device-desktop-off';
import IconDeviceMobile from '@tabler/icons-svelte-runes/icons/device-mobile';
import IconDeviceMobileMessage from '@tabler/icons-svelte-runes/icons/device-mobile-message';
import IconDeviceMobileShare from '@tabler/icons-svelte-runes/icons/device-mobile-share';
import IconDeviceTablet from '@tabler/icons-svelte-runes/icons/device-tablet';
import IconDevices from '@tabler/icons-svelte-runes/icons/devices';
import IconDiamond from '@tabler/icons-svelte-runes/icons/diamond';
import IconDots from '@tabler/icons-svelte-runes/icons/dots';
import IconDotsVertical from '@tabler/icons-svelte-runes/icons/dots-vertical';
import IconDownload from '@tabler/icons-svelte-runes/icons/download';
import IconEraser from '@tabler/icons-svelte-runes/icons/eraser';
import IconExternalLink from '@tabler/icons-svelte-runes/icons/external-link';
import IconEye from '@tabler/icons-svelte-runes/icons/eye';
import IconEyeOff from '@tabler/icons-svelte-runes/icons/eye-off';
import IconFeather from '@tabler/icons-svelte-runes/icons/feather';
import IconFile from '@tabler/icons-svelte-runes/icons/file';
import IconFileAlert from '@tabler/icons-svelte-runes/icons/file-alert';
import IconFileCode from '@tabler/icons-svelte-runes/icons/file-code';
import IconFilePencil from '@tabler/icons-svelte-runes/icons/file-pencil';
import IconFileSpreadsheet from '@tabler/icons-svelte-runes/icons/file-spreadsheet';
import IconFileText from '@tabler/icons-svelte-runes/icons/file-text';
import IconFileTypeDoc from '@tabler/icons-svelte-runes/icons/file-type-doc';
import IconFileTypePdf from '@tabler/icons-svelte-runes/icons/file-type-pdf';
import IconFilter from '@tabler/icons-svelte-runes/icons/filter';
import IconFilterOff from '@tabler/icons-svelte-runes/icons/filter-off';
import IconFilterPause from '@tabler/icons-svelte-runes/icons/filter-pause';
import IconFingerprint from '@tabler/icons-svelte-runes/icons/fingerprint';
import IconFingerprintOff from '@tabler/icons-svelte-runes/icons/fingerprint-off';
import IconFlame from '@tabler/icons-svelte-runes/icons/flame';
import IconFolder from '@tabler/icons-svelte-runes/icons/folder';
import IconFolderCog from '@tabler/icons-svelte-runes/icons/folder-cog';
import IconFolderOff from '@tabler/icons-svelte-runes/icons/folder-off';
import IconFolderOpen from '@tabler/icons-svelte-runes/icons/folder-open';
import IconFolderPlus from '@tabler/icons-svelte-runes/icons/folder-plus';
import IconFolderSymlink from '@tabler/icons-svelte-runes/icons/folder-symlink';
import IconFolderX from '@tabler/icons-svelte-runes/icons/folder-x';
import IconFolders from '@tabler/icons-svelte-runes/icons/folders';
import IconForms from '@tabler/icons-svelte-runes/icons/forms';
import IconGift from '@tabler/icons-svelte-runes/icons/gift';
import IconGridDots from '@tabler/icons-svelte-runes/icons/grid-dots';
import IconHandClick from '@tabler/icons-svelte-runes/icons/hand-click';
import IconHandFinger from '@tabler/icons-svelte-runes/icons/hand-finger';
import IconHeading from '@tabler/icons-svelte-runes/icons/heading';
import IconHeadset from '@tabler/icons-svelte-runes/icons/headset';
import IconHeart from '@tabler/icons-svelte-runes/icons/heart';
import IconHelpCircle from '@tabler/icons-svelte-runes/icons/help-circle';
import IconHistory from '@tabler/icons-svelte-runes/icons/history';
import IconHome from '@tabler/icons-svelte-runes/icons/home';
import IconHourglass from '@tabler/icons-svelte-runes/icons/hourglass';
import IconIcons from '@tabler/icons-svelte-runes/icons/icons';
import IconId from '@tabler/icons-svelte-runes/icons/id';
import IconIdBadge2 from '@tabler/icons-svelte-runes/icons/id-badge-2';
import IconIdOff from '@tabler/icons-svelte-runes/icons/id-off';
import IconInbox from '@tabler/icons-svelte-runes/icons/inbox';
import IconInfinity from '@tabler/icons-svelte-runes/icons/infinity';
import IconInfoCircle from '@tabler/icons-svelte-runes/icons/info-circle';
import IconKey from '@tabler/icons-svelte-runes/icons/key';
import IconKeyOff from '@tabler/icons-svelte-runes/icons/key-off';
import IconKeyboard from '@tabler/icons-svelte-runes/icons/keyboard';
import IconLanguage from '@tabler/icons-svelte-runes/icons/language';
import IconLayoutDashboard from '@tabler/icons-svelte-runes/icons/layout-dashboard';
import IconLayoutList from '@tabler/icons-svelte-runes/icons/layout-list';
import IconLayoutRows from '@tabler/icons-svelte-runes/icons/layout-rows';
import IconLayoutSidebar from '@tabler/icons-svelte-runes/icons/layout-sidebar';
import IconLayoutSidebarRightCollapse from '@tabler/icons-svelte-runes/icons/layout-sidebar-right-collapse';
import IconLeaf from '@tabler/icons-svelte-runes/icons/leaf';
import IconLicense from '@tabler/icons-svelte-runes/icons/license';
import IconLifebuoy from '@tabler/icons-svelte-runes/icons/lifebuoy';
import IconLink from '@tabler/icons-svelte-runes/icons/link';
import IconLinkOff from '@tabler/icons-svelte-runes/icons/link-off';
import IconList from '@tabler/icons-svelte-runes/icons/list';
import IconListCheck from '@tabler/icons-svelte-runes/icons/list-check';
import IconListDetails from '@tabler/icons-svelte-runes/icons/list-details';
import IconListSearch from '@tabler/icons-svelte-runes/icons/list-search';
import IconLoader2 from '@tabler/icons-svelte-runes/icons/loader-2';
import IconLock from '@tabler/icons-svelte-runes/icons/lock';
import IconLockCheck from '@tabler/icons-svelte-runes/icons/lock-check';
import IconLockOpen from '@tabler/icons-svelte-runes/icons/lock-open';
import IconLockX from '@tabler/icons-svelte-runes/icons/lock-x';
import IconLogin from '@tabler/icons-svelte-runes/icons/login';
import IconLogin2 from '@tabler/icons-svelte-runes/icons/login-2';
import IconLogout from '@tabler/icons-svelte-runes/icons/logout';
import IconMail from '@tabler/icons-svelte-runes/icons/mail';
import IconMailCheck from '@tabler/icons-svelte-runes/icons/mail-check';
import IconMailCog from '@tabler/icons-svelte-runes/icons/mail-cog';
import IconMailForward from '@tabler/icons-svelte-runes/icons/mail-forward';
import IconMailOff from '@tabler/icons-svelte-runes/icons/mail-off';
import IconMailX from '@tabler/icons-svelte-runes/icons/mail-x';
import IconMailOpened from '@tabler/icons-svelte-runes/icons/mail-opened';
import IconMailPlus from '@tabler/icons-svelte-runes/icons/mail-plus';
import IconMailQuestion from '@tabler/icons-svelte-runes/icons/mail-question';
import IconMailbox from '@tabler/icons-svelte-runes/icons/mailbox';
import IconMapQuestion from '@tabler/icons-svelte-runes/icons/map-question';
import IconMenu2 from '@tabler/icons-svelte-runes/icons/menu-2';
import IconMessages from '@tabler/icons-svelte-runes/icons/messages';
import IconMinus from '@tabler/icons-svelte-runes/icons/minus';
import IconMoodSmile from '@tabler/icons-svelte-runes/icons/mood-smile';
import IconMoon from '@tabler/icons-svelte-runes/icons/moon';
import IconMountain from '@tabler/icons-svelte-runes/icons/mountain';
import IconNote from '@tabler/icons-svelte-runes/icons/note';
import IconNumber123 from '@tabler/icons-svelte-runes/icons/number-123';
import IconPackageOff from '@tabler/icons-svelte-runes/icons/package-off';
import IconPalette from '@tabler/icons-svelte-runes/icons/palette';
import IconPaperclip from '@tabler/icons-svelte-runes/icons/paperclip';
import IconPencil from '@tabler/icons-svelte-runes/icons/pencil';
import IconPencilPlus from '@tabler/icons-svelte-runes/icons/pencil-plus';
import IconPhoto from '@tabler/icons-svelte-runes/icons/photo';
import IconPhotoOff from '@tabler/icons-svelte-runes/icons/photo-off';
import IconPlaneOff from '@tabler/icons-svelte-runes/icons/plane-off';
import IconPlanet from '@tabler/icons-svelte-runes/icons/planet';
import IconPlayerPlay from '@tabler/icons-svelte-runes/icons/player-play';
import IconPlug from '@tabler/icons-svelte-runes/icons/plug';
import IconPlugConnected from '@tabler/icons-svelte-runes/icons/plug-connected';
import IconPlugConnectedX from '@tabler/icons-svelte-runes/icons/plug-connected-x';
import IconPlugOff from '@tabler/icons-svelte-runes/icons/plug-off';
import IconPlus from '@tabler/icons-svelte-runes/icons/plus';
import IconQrcode from '@tabler/icons-svelte-runes/icons/qrcode';
import IconQuestionMark from '@tabler/icons-svelte-runes/icons/question-mark';
import IconQuote from '@tabler/icons-svelte-runes/icons/quote';
import IconRefresh from '@tabler/icons-svelte-runes/icons/refresh';
import IconRefreshAlert from '@tabler/icons-svelte-runes/icons/refresh-alert';
import IconReplace from '@tabler/icons-svelte-runes/icons/replace';
import IconRestore from '@tabler/icons-svelte-runes/icons/restore';
import IconRocket from '@tabler/icons-svelte-runes/icons/rocket';
import IconScale from '@tabler/icons-svelte-runes/icons/scale';
import IconSearch from '@tabler/icons-svelte-runes/icons/search';
import IconSearchOff from '@tabler/icons-svelte-runes/icons/search-off';
import IconSelector from '@tabler/icons-svelte-runes/icons/selector';
import IconSend from '@tabler/icons-svelte-runes/icons/send';
import IconServer from '@tabler/icons-svelte-runes/icons/server';
import IconServer2 from '@tabler/icons-svelte-runes/icons/server-2';
import IconServerBolt from '@tabler/icons-svelte-runes/icons/server-bolt';
import IconServerCog from '@tabler/icons-svelte-runes/icons/server-cog';
import IconServerOff from '@tabler/icons-svelte-runes/icons/server-off';
import IconSettings from '@tabler/icons-svelte-runes/icons/settings';
import IconShield from '@tabler/icons-svelte-runes/icons/shield';
import IconShieldCheck from '@tabler/icons-svelte-runes/icons/shield-check';
import IconShieldLock from '@tabler/icons-svelte-runes/icons/shield-lock';
import IconShieldMinus from '@tabler/icons-svelte-runes/icons/shield-minus';
import IconShieldOff from '@tabler/icons-svelte-runes/icons/shield-off';
import IconShieldPlus from '@tabler/icons-svelte-runes/icons/shield-plus';
import IconShieldX from '@tabler/icons-svelte-runes/icons/shield-x';
import IconSignature from '@tabler/icons-svelte-runes/icons/signature';
import IconSparkles from '@tabler/icons-svelte-runes/icons/sparkles';
import IconSpeakerphone from '@tabler/icons-svelte-runes/icons/speakerphone';
import IconStar from '@tabler/icons-svelte-runes/icons/star';
import IconStarFilled from '@tabler/icons-svelte-runes/icons/star-filled';
import IconStarOff from '@tabler/icons-svelte-runes/icons/star-off';
import IconStethoscope from '@tabler/icons-svelte-runes/icons/stethoscope';
import IconSun from '@tabler/icons-svelte-runes/icons/sun';
import IconSunMoon from '@tabler/icons-svelte-runes/icons/sun-moon';
import IconSunrise from '@tabler/icons-svelte-runes/icons/sunrise';
import IconTag from '@tabler/icons-svelte-runes/icons/tag';
import IconTagOff from '@tabler/icons-svelte-runes/icons/tag-off';
import IconTags from '@tabler/icons-svelte-runes/icons/tags';
import IconTemplate from '@tabler/icons-svelte-runes/icons/template';
import IconTerminal2 from '@tabler/icons-svelte-runes/icons/terminal-2';
import IconTextSize from '@tabler/icons-svelte-runes/icons/text-size';
import IconTool from '@tabler/icons-svelte-runes/icons/tool';
import IconTrash from '@tabler/icons-svelte-runes/icons/trash';
import IconTrashX from '@tabler/icons-svelte-runes/icons/trash-x';
import IconTypography from '@tabler/icons-svelte-runes/icons/typography';
import IconUpload from '@tabler/icons-svelte-runes/icons/upload';
import IconUser from '@tabler/icons-svelte-runes/icons/user';
import IconUserCheck from '@tabler/icons-svelte-runes/icons/user-check';
import IconUserCog from '@tabler/icons-svelte-runes/icons/user-cog';
import IconUserEdit from '@tabler/icons-svelte-runes/icons/user-edit';
import IconUserMinus from '@tabler/icons-svelte-runes/icons/user-minus';
import IconUserOff from '@tabler/icons-svelte-runes/icons/user-off';
import IconUserPlus from '@tabler/icons-svelte-runes/icons/user-plus';
import IconUserQuestion from '@tabler/icons-svelte-runes/icons/user-question';
import IconUserSearch from '@tabler/icons-svelte-runes/icons/user-search';
import IconUserShare from '@tabler/icons-svelte-runes/icons/user-share';
import IconUserShield from '@tabler/icons-svelte-runes/icons/user-shield';
import IconUserX from '@tabler/icons-svelte-runes/icons/user-x';
import IconUsers from '@tabler/icons-svelte-runes/icons/users';
import IconVolume from '@tabler/icons-svelte-runes/icons/volume';
import IconWand from '@tabler/icons-svelte-runes/icons/wand';
import IconWifiOff from '@tabler/icons-svelte-runes/icons/wifi-off';
import IconWorld from '@tabler/icons-svelte-runes/icons/world';
import IconWorldOff from '@tabler/icons-svelte-runes/icons/world-off';
import IconWorldWww from '@tabler/icons-svelte-runes/icons/world-www';
import IconX from '@tabler/icons-svelte-runes/icons/x';

/**
 * A Tabler icon component (`@tabler/icons-svelte-runes/icons/…`). Named by the
 * package's own type, so that the published declarations can name it (the
 * icons' `Props` are private to each component's module).
 */
export type TablerIcon = Icon;

/** Keeps the registry's names as literal keys with a type the declarations can name. */
function registry<const K extends `ti-${string}`>(map: Record<K, TablerIcon>): Readonly<Record<K, TablerIcon>> {
  return map;
}

/**
 * Tabler icons under their webfont class names (`ti-…`). Only registered
 * icons end up in the bundle; add new icons here (one import per icon).
 */
export const icons = registry({
  // "123" is called "number-123" in @tabler/icons-svelte-runes.
  'ti-123': IconNumber123,
  'ti-address-book': IconAddressBook,
  'ti-adjustments-horizontal': IconAdjustmentsHorizontal,
  'ti-alert-circle': IconAlertCircle,
  'ti-alert-octagon': IconAlertOctagon,
  'ti-alert-triangle': IconAlertTriangle,
  'ti-align-left': IconAlignLeft,
  'ti-apps': IconApps,
  'ti-archive': IconArchive,
  'ti-arrow-back-up': IconArrowBackUp,
  'ti-arrow-back-up-double': IconArrowBackUpDouble,
  'ti-arrow-big-up-lines': IconArrowBigUpLines,
  'ti-arrow-down': IconArrowDown,
  'ti-arrow-forward-up': IconArrowForwardUp,
  'ti-arrow-left': IconArrowLeft,
  'ti-arrow-right': IconArrowRight,
  'ti-arrow-up': IconArrowUp,
  'ti-arrow-up-right': IconArrowUpRight,
  'ti-arrows-diagonal': IconArrowsDiagonal,
  'ti-arrows-minimize': IconArrowsMinimize,
  'ti-at': IconAt,
  'ti-beach': IconBeach,
  'ti-ban': IconBan,
  'ti-bell': IconBell,
  'ti-bell-check': IconBellCheck,
  'ti-bell-off': IconBellOff,
  'ti-bell-ringing': IconBellRinging,
  'ti-bolt': IconBolt,
  'ti-brand-docker': IconBrandDocker,
  'ti-brand-github': IconBrandGithub,
  'ti-brand-rust': IconBrandRust,
  'ti-brand-svelte': IconBrandSvelte,
  'ti-brush': IconBrush,
  'ti-bug': IconBug,
  'ti-building': IconBuilding,
  'ti-calendar': IconCalendar,
  'ti-calendar-event': IconCalendarEvent,
  'ti-calendar-plus': IconCalendarPlus,
  'ti-calendar-time': IconCalendarTime,
  'ti-calendar-week': IconCalendarWeek,
  'ti-chart-pie': IconChartPie,
  'ti-check': IconCheck,
  'ti-checks': IconChecks,
  'ti-chevron-down': IconChevronDown,
  'ti-chevron-left': IconChevronLeft,
  'ti-chevron-right': IconChevronRight,
  'ti-chevron-up': IconChevronUp,
  'ti-circle-check': IconCircleCheck,
  'ti-circle-dashed': IconCircleDashed,
  'ti-circle-x': IconCircleX,
  'ti-clock': IconClock,
  'ti-clock-exclamation': IconClockExclamation,
  'ti-clock-hour-4': IconClockHour4,
  'ti-clock-off': IconClockOff,
  'ti-clock-x': IconClockX,
  'ti-cloud': IconCloud,
  'ti-cloud-check': IconCloudCheck,
  'ti-cloud-download': IconCloudDownload,
  'ti-cloud-off': IconCloudOff,
  'ti-cloud-upload': IconCloudUpload,
  'ti-code': IconCode,
  'ti-color-swatch': IconColorSwatch,
  'ti-command': IconCommand,
  'ti-compass': IconCompass,
  'ti-copy': IconCopy,
  'ti-crown': IconCrown,
  'ti-cut': IconCut,
  'ti-database': IconDatabase,
  'ti-database-off': IconDatabaseOff,
  'ti-database-plus': IconDatabasePlus,
  'ti-database-x': IconDatabaseX,
  'ti-device-desktop': IconDeviceDesktop,
  'ti-device-desktop-off': IconDeviceDesktopOff,
  'ti-device-mobile': IconDeviceMobile,
  'ti-device-mobile-message': IconDeviceMobileMessage,
  'ti-device-mobile-share': IconDeviceMobileShare,
  'ti-device-tablet': IconDeviceTablet,
  'ti-devices': IconDevices,
  'ti-diamond': IconDiamond,
  'ti-dots': IconDots,
  'ti-dots-vertical': IconDotsVertical,
  'ti-download': IconDownload,
  'ti-eraser': IconEraser,
  'ti-external-link': IconExternalLink,
  'ti-eye': IconEye,
  'ti-eye-off': IconEyeOff,
  'ti-feather': IconFeather,
  'ti-file': IconFile,
  'ti-file-alert': IconFileAlert,
  'ti-file-code': IconFileCode,
  'ti-file-pencil': IconFilePencil,
  'ti-file-spreadsheet': IconFileSpreadsheet,
  'ti-file-text': IconFileText,
  'ti-file-type-doc': IconFileTypeDoc,
  'ti-file-type-pdf': IconFileTypePdf,
  'ti-filter': IconFilter,
  'ti-filter-off': IconFilterOff,
  'ti-filter-pause': IconFilterPause,
  'ti-fingerprint': IconFingerprint,
  'ti-fingerprint-off': IconFingerprintOff,
  'ti-flame': IconFlame,
  'ti-folder': IconFolder,
  'ti-folder-cog': IconFolderCog,
  'ti-folder-off': IconFolderOff,
  'ti-folder-open': IconFolderOpen,
  'ti-folder-plus': IconFolderPlus,
  'ti-folder-symlink': IconFolderSymlink,
  'ti-folder-x': IconFolderX,
  'ti-folders': IconFolders,
  'ti-forms': IconForms,
  'ti-gift': IconGift,
  'ti-grid-dots': IconGridDots,
  'ti-hand-click': IconHandClick,
  'ti-hand-finger': IconHandFinger,
  'ti-heading': IconHeading,
  'ti-headset': IconHeadset,
  'ti-heart': IconHeart,
  'ti-help-circle': IconHelpCircle,
  'ti-history': IconHistory,
  'ti-home': IconHome,
  'ti-hourglass': IconHourglass,
  'ti-icons': IconIcons,
  'ti-id': IconId,
  'ti-id-badge-2': IconIdBadge2,
  'ti-id-off': IconIdOff,
  'ti-inbox': IconInbox,
  'ti-infinity': IconInfinity,
  'ti-info-circle': IconInfoCircle,
  'ti-key': IconKey,
  'ti-key-off': IconKeyOff,
  'ti-keyboard': IconKeyboard,
  'ti-language': IconLanguage,
  'ti-layout-dashboard': IconLayoutDashboard,
  'ti-layout-list': IconLayoutList,
  'ti-layout-rows': IconLayoutRows,
  'ti-layout-sidebar': IconLayoutSidebar,
  'ti-layout-sidebar-right-collapse': IconLayoutSidebarRightCollapse,
  'ti-leaf': IconLeaf,
  'ti-license': IconLicense,
  'ti-lifebuoy': IconLifebuoy,
  'ti-link': IconLink,
  'ti-link-off': IconLinkOff,
  'ti-list': IconList,
  'ti-list-check': IconListCheck,
  'ti-list-details': IconListDetails,
  'ti-list-search': IconListSearch,
  'ti-loader-2': IconLoader2,
  'ti-lock': IconLock,
  'ti-lock-check': IconLockCheck,
  'ti-lock-open': IconLockOpen,
  'ti-lock-x': IconLockX,
  'ti-login': IconLogin,
  'ti-login-2': IconLogin2,
  'ti-logout': IconLogout,
  'ti-mail': IconMail,
  'ti-mail-check': IconMailCheck,
  'ti-mail-cog': IconMailCog,
  'ti-mail-forward': IconMailForward,
  'ti-mail-off': IconMailOff,
  'ti-mail-opened': IconMailOpened,
  'ti-mail-plus': IconMailPlus,
  'ti-mail-question': IconMailQuestion,
  'ti-mailbox': IconMailbox,
  // "mails" is missing in @tabler/icons-svelte-runes; closest icon.
  'ti-mail-x': IconMailX,
  'ti-mails': IconMailOpened,
  'ti-map-question': IconMapQuestion,
  'ti-menu-2': IconMenu2,
  'ti-messages': IconMessages,
  'ti-minus': IconMinus,
  'ti-mood-smile': IconMoodSmile,
  'ti-moon': IconMoon,
  'ti-mountain': IconMountain,
  'ti-note': IconNote,
  'ti-package-off': IconPackageOff,
  'ti-palette': IconPalette,
  'ti-paperclip': IconPaperclip,
  'ti-pencil': IconPencil,
  'ti-pencil-plus': IconPencilPlus,
  'ti-photo': IconPhoto,
  'ti-photo-off': IconPhotoOff,
  'ti-plane-off': IconPlaneOff,
  'ti-planet': IconPlanet,
  'ti-player-play': IconPlayerPlay,
  'ti-plug': IconPlug,
  'ti-plug-connected': IconPlugConnected,
  'ti-plug-connected-x': IconPlugConnectedX,
  'ti-plug-off': IconPlugOff,
  'ti-plus': IconPlus,
  'ti-qrcode': IconQrcode,
  'ti-question-mark': IconQuestionMark,
  'ti-quote': IconQuote,
  'ti-refresh': IconRefresh,
  'ti-refresh-alert': IconRefreshAlert,
  'ti-replace': IconReplace,
  'ti-restore': IconRestore,
  'ti-rocket': IconRocket,
  'ti-scale': IconScale,
  'ti-search': IconSearch,
  'ti-search-off': IconSearchOff,
  'ti-selector': IconSelector,
  'ti-send': IconSend,
  'ti-server': IconServer,
  'ti-server-2': IconServer2,
  'ti-server-bolt': IconServerBolt,
  'ti-server-cog': IconServerCog,
  'ti-server-off': IconServerOff,
  'ti-settings': IconSettings,
  'ti-shield': IconShield,
  'ti-shield-check': IconShieldCheck,
  'ti-shield-lock': IconShieldLock,
  'ti-shield-minus': IconShieldMinus,
  'ti-shield-off': IconShieldOff,
  'ti-shield-plus': IconShieldPlus,
  'ti-shield-x': IconShieldX,
  'ti-signature': IconSignature,
  'ti-sparkles': IconSparkles,
  'ti-speakerphone': IconSpeakerphone,
  'ti-star': IconStar,
  'ti-star-filled': IconStarFilled,
  'ti-star-off': IconStarOff,
  'ti-stethoscope': IconStethoscope,
  'ti-sun': IconSun,
  'ti-sun-moon': IconSunMoon,
  'ti-sunrise': IconSunrise,
  'ti-tag': IconTag,
  'ti-tag-off': IconTagOff,
  'ti-tags': IconTags,
  'ti-template': IconTemplate,
  'ti-terminal-2': IconTerminal2,
  'ti-text-size': IconTextSize,
  'ti-tool': IconTool,
  'ti-trash': IconTrash,
  'ti-trash-x': IconTrashX,
  'ti-typography': IconTypography,
  'ti-upload': IconUpload,
  'ti-user': IconUser,
  'ti-user-check': IconUserCheck,
  'ti-user-cog': IconUserCog,
  'ti-user-edit': IconUserEdit,
  'ti-user-minus': IconUserMinus,
  'ti-user-off': IconUserOff,
  'ti-user-plus': IconUserPlus,
  'ti-user-question': IconUserQuestion,
  'ti-user-search': IconUserSearch,
  'ti-user-share': IconUserShare,
  'ti-user-shield': IconUserShield,
  'ti-user-x': IconUserX,
  'ti-users': IconUsers,
  'ti-volume': IconVolume,
  'ti-wand': IconWand,
  'ti-wifi-off': IconWifiOff,
  'ti-world': IconWorld,
  'ti-world-off': IconWorldOff,
  'ti-world-www': IconWorldWww,
  'ti-x': IconX,
});

export type IconName = keyof typeof icons;

/** Checks names from data (e.g. the audit log's entries) before they go to `<Icon>`. */
export function isIconName(name: string): name is IconName {
  return Object.hasOwn(icons, name);
}
