import { connectTabStores } from './lib/tabStores'
import { isWriter } from './lib/tabSession'
import { saveDiscovery } from './features/releases/discovery'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
// Must run before App renders so the first paint is already translated.
import { startI18n } from './lib/i18nBridge'
import { cacheBlocked } from './lib/cacheStorage'
import i18n, { initI18n } from './lib/i18n'
import App from './App.tsx'
import { config } from './config'
import { withBase } from './lib/basePath'
import { startDynamicFavicon } from './lib/dynamicFavicon'
import { calendarStoreHydrated } from './store/calendarStore'
import { contactStoreHydrated } from './store/contactStore'

// Browser tab icon: current local day. No-ops on Capacitor; index.html keeps
// /calino-icon.svg as the no-JavaScript fallback.
startDynamicFavicon()

// Register service worker when enabled (requires self-hosting with proper CSP headers)
if (config.enableServiceWorker && 'serviceWorker' in navigator) {
  const register = (): void => {
    navigator.serviceWorker.register(withBase('/sw.js')).catch(() => {
      // SW registration failed — silently ignore
    })
  }
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}

const renderApp = (): void => {
  if (!cacheBlocked()) connectTabStores()
  if (isWriter()) saveDiscovery()
  createRoot(document.getElementById('root')!).render(
    cacheBlocked() ? (
      <main role="alert">
        <p>{i18n.t('errors:toast.storage.error')}</p>
        <button type="button" onClick={() => location.reload()}>
          {i18n.t('common:ui.errorBoundary.retry')}
        </button>
      </main>
    ) : (
      <StrictMode>
        <App />
      </StrictMode>
    )
  )
}

void startI18n()
  .catch((error: unknown) => {
    console.error('[i18n] startup catalog failed; falling back to English:', error)
    initI18n('en')
  })
  // The event and contact caches load from IndexedDB, and nothing may read or
  // sync against the stores before they have.
  .then(() => Promise.all([calendarStoreHydrated, contactStoreHydrated]))
  .then(renderApp)
