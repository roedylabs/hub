/**
 * `@roedy/ui`: the Svelte 5 components, attachments and helpers that every Roedy
 * app shares, with their own English and German texts. Apps connect the hub's
 * shared settings once (`connectHub`; the hub's web app its own state with
 * `connectSettings`); see README.md.
 */

// Components
export { default as AccountMenu } from './components/AccountMenu.svelte';
export { default as AppIcon } from './components/AppIcon.svelte';
export { default as AppsMenu } from './components/AppsMenu.svelte';
export { default as CommandPalette } from './components/CommandPalette.svelte';
export { default as ConfirmDialog } from './components/ConfirmDialog.svelte';
export { default as DebugBar } from './components/DebugBar.svelte';
export { default as DirtyBar } from './components/DirtyBar.svelte';
export { default as ErrorView } from './components/ErrorView.svelte';
export { default as FirstLoad } from './components/FirstLoad.svelte';
export { default as Header } from './components/Header.svelte';
export { default as Icon } from './components/Icon.svelte';
export { default as LicensesDialog } from './components/LicensesDialog.svelte';
export { default as LoadCard } from './components/LoadCard.svelte';
export { default as NoConnection } from './components/NoConnection.svelte';
export { default as PickerList } from './components/PickerList.svelte';
export { default as SettingsNav } from './components/SettingsNav.svelte';
export { default as SettingsBar } from './components/settings/SettingsBar.svelte';
export { default as SettingsButton } from './components/settings/SettingsButton.svelte';
export { default as SettingsCard } from './components/settings/SettingsCard.svelte';
export { default as SettingsChips } from './components/settings/SettingsChips.svelte';
export { default as SettingsChoices } from './components/settings/SettingsChoices.svelte';
export { default as SettingsCode } from './components/settings/SettingsCode.svelte';
export { default as SettingsCodeSlots } from './components/settings/SettingsCodeSlots.svelte';
export { default as SettingsDialog } from './components/settings/SettingsDialog.svelte';
export { default as SettingsEmpty } from './components/settings/SettingsEmpty.svelte';
export { default as SettingsField } from './components/settings/SettingsField.svelte';
export { default as SettingsFilterChips } from './components/settings/SettingsFilterChips.svelte';
export { default as SettingsFormDialog } from './components/settings/SettingsFormDialog.svelte';
export { default as SettingsHero } from './components/settings/SettingsHero.svelte';
export { default as SettingsIndex } from './components/settings/SettingsIndex.svelte';
export { default as SettingsPage } from './components/settings/SettingsPage.svelte';
export { default as SettingsRow } from './components/settings/SettingsRow.svelte';
export { default as SettingsSegments } from './components/settings/SettingsSegments.svelte';
export { default as SettingsSelect } from './components/settings/SettingsSelect.svelte';
export { default as SettingsSelectionBar } from './components/settings/SettingsSelectionBar.svelte';
export { default as SettingsSidebar } from './components/settings/SettingsSidebar.svelte';
export { default as SettingsSwitch } from './components/settings/SettingsSwitch.svelte';
export { default as CardFrame } from './components/setup/CardFrame.svelte';
export { default as FieldMessage } from './components/setup/FieldMessage.svelte';
export { default as SetupShell } from './components/setup/SetupShell.svelte';
export { default as SetupSummary } from './components/setup/SetupSummary.svelte';
export { default as TextField } from './components/setup/TextField.svelte';
export { default as Sheet } from './components/Sheet.svelte';
export { sheetClose } from './sheet-close.ts';
export { default as ShortcutsDialog } from './components/ShortcutsDialog.svelte';
export { default as Skeleton } from './components/Skeleton.svelte';
export { default as TabBar, type Tab } from './components/TabBar.svelte';
export { default as TimePicker } from './components/TimePicker.svelte';
export { default as Toast } from './components/Toast.svelte';
export { default as Tooltip } from './components/Tooltip.svelte';

// Attachments
export * from './actions/focustrap.ts';
export * from './actions/radiogroup.ts';
export * from './actions/scrollbar.ts';
export * from './actions/tablist.ts';
export * from './actions/tooltip.svelte.ts';
export { closeOnOutside } from './beside.ts';

// State, texts and helpers
export { ACCOUNT_HEADER, connectAccount, pageAccount, type PageAccount } from './account.ts';
export * from './ago.ts';
export * from './api.ts';
export * from './app-worker.ts';
export * from './bytes.ts';
export * from './color.ts';
export * from './date.ts';
export * from './developer.ts';
export * from './dialog-drag.ts';
export * from './dialog-room.svelte.ts';
export * from './email.ts';
export * from './errors.ts';
export * from './focus.ts';
export * from './i18n.ts';
export * from './hub.svelte.ts';
export * from './icons.ts';
export * from './keys.ts';
export * from './landmark.ts';
export * from './licenses.svelte.ts';
export * from './links.ts';
export * from './logo.ts';
export * from './no-connection.svelte.ts';
export * from './prefs.ts';
export * from './settings.svelte.ts';
export * from './settings-frame.ts';
export type * from './setup-frame.ts';
export {
  deskLevels,
  isSetupMobile,
  mobLevels,
  SETUP_FIT,
  stepLook,
  SUMMARY_DESK,
  SUMMARY_MOB,
  type SetupDeskLevel,
  type SetupFitTable,
  type SetupHead,
  type SetupLook,
  type SetupMobLevel,
} from './setup-layout.ts';
export * from './shake.ts';
export * from './shell.ts';
export * from './state/devlog.svelte.ts';
export * from './state/network.svelte.ts';
export * from './state/ui.svelte.ts';
export * from './swipe.ts';
export * from './theme.ts';
export * from './time-picker.ts';
export * from './toast-lift.svelte.ts';
export * from './undo.ts';
export * from './wait.ts';
