import { createRoot } from 'react-dom/client'
import i18n from 'i18next'
import { invoke } from './tauri'
import { TitleBar } from './TitleBar'

// Runs before the app has the storage lock. Do not initialize i18n or import
// stores here. The foreground and waiting screens both set the language.
export async function mountTitleBar(): Promise<void> {
  if ((await invoke?.('plugin:window|is_decorated', {})) !== false) return
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = () => root.render(<TitleBar />)
  i18n.on('languageChanged', render)
  document.documentElement.dataset.desktopFrame = ''
  render()
}
