export const config = {
  appName: 'Calino',
  appDescription: 'An easy, private, local web calendar with CalDAV sync. Your data on your terms.',
  appVersion: __APP_VERSION__,
  githubRepo: import.meta.env.CALINO_GITHUB_REPO || 'ivan-malinovski/Calino',
  contactEmail: import.meta.env.CALINO_CONTACT_EMAIL || 'calendar@malinov.ski',
  websiteUrl: import.meta.env.VITE_SITE_URL || 'https://calino.io',
  privacyPolicyUrl: '/privacy',
  defaultView: 'month' as const,
  defaultLightTheme: 'built-in',
  defaultDarkTheme: 'plein',
  enableServiceWorker: import.meta.env.CALINO_ENABLE_SW === 'true',
}

export const DEFAULT_CALENDAR_COLOR = '#258723'

export const CALENDAR_COLORS = [
  '#258723',
  '#415df0',
  '#f78400',
  '#b54138',
  '#424141',
  '#9941b2',
  '#14a39a',
  '#e0a100',
  '#d64f8a',
] as const

export const EVENT_COLORS = [...CALENDAR_COLORS] as const

export const MOBILE_BREAKPOINT = 768
export const COMPACT_MOBILE_BREAKPOINT = 500
export const TOAST_DURATION_MS = 5000

export type AppConfig = typeof config
