export const SETTINGS_TABS = ["general", "layout", "team", "statuses", "labels", "work-categories", "user-rates", "integrations", "agents", "webhooks"] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

export const settingsHref = (tab: SettingsTab): string => `/settings?tab=${tab}`
