import { createRoot } from 'react-dom/client'
import { initI18nAsync } from '@/lib/i18n'
import { normalizeLanguage } from '@/lib/languages'
import { TabNotice } from './components/TabNotice'

// Runs BEFORE hydration: even importing a store here can start a migration.
function preferences() {
  try {
    const { language, themeMode } = JSON.parse(
      localStorage.getItem('calino-settings') ?? '{}'
    ).state
    return {
      language: typeof language === 'string' ? normalizeLanguage(language) : null,
      themeMode,
    }
  } catch {
    return { language: null, themeMode: undefined }
  }
}

export async function prepareNotice(failed: boolean) {
  const { language, themeMode } = preferences()
  const dark =
    themeMode === 'dark' ||
    (themeMode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
  const { t, language: lang } = await initI18nAsync(language ?? undefined).catch(() =>
    initI18nAsync('en')
  )
  const title = failed ? t('common:ui.errorBoundary.title') : t('common:ui.waitingForTab')
  const sceneDay = new Date().toISOString().slice(0, 10)
  return (node: HTMLElement) => {
    const root = createRoot(node)
    const previous = document.title
    document.title = `${title} · Calino`
    root.render(
      <TabNotice lang={lang} title={title} failed={failed} dark={dark} sceneDay={sceneDay} />
    )
    return () => {
      root.unmount()
      document.title = previous
    }
  }
}
