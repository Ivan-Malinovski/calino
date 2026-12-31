import type { JSX } from 'react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useTranslation } from 'react-i18next'
import styles from './CookieConsent.module.css'

const COOKIE_KEY = 'calino_cookie_notice'

export function CookieConsent({ inline = false }: { inline?: boolean }): JSX.Element | null {
  const { t } = useTranslation('common')
  // Read the stored dismissal synchronously so we don't flash-then-show via an
  // effect (which also avoids a set-state-in-effect render).
  const [isVisible, setIsVisible] = useState(() => !localStorage.getItem(COOKIE_KEY))

  const handleDismiss = (): void => {
    localStorage.setItem(COOKIE_KEY, 'dismissed')
    setIsVisible(false)
  }

  if (!isVisible) return null

  return (
    <div className={inline ? styles.inline : styles.banner} data-component="cookie-consent">
      <div className={styles.content}>
        <span className={styles.text}>
          {t('ui.cookie.notice')}{' '}
          <Link to="/privacy" className={styles.link}>
            {t('ui.cookie.privacy')}
          </Link>
        </span>
        <button onClick={handleDismiss} className={styles.dismiss}>
          {t('ui.cookie.dismiss')}
        </button>
      </div>
    </div>
  )
}
