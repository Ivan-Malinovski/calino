import type { JSX } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  chooseClientCertificate,
  clearClientCertificate,
  getClientCertificateAlias,
} from '@/lib/clientCertificate'
import styles from './Settings.module.css'

/**
 * Android-only: picks the TLS client certificate presented to servers that
 * require one. The certificate is installed in Android settings; this only
 * chooses it (via the system picker) and shows or clears the choice.
 */
export function ClientCertificateSettings(): JSX.Element {
  const { t } = useTranslation('settings')
  const [alias, setAlias] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getClientCertificateAlias()
      .then((current) => {
        if (!cancelled) setAlias(current)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const handleChoose = async (): Promise<void> => {
    setAlias(await chooseClientCertificate())
  }

  const handleClear = async (): Promise<void> => {
    await clearClientCertificate()
    setAlias(null)
  }

  return (
    <div className={styles.group} data-component="client-certificate">
      <div className={styles.groupLabel}>{t('caldav.clientCertificate.groupLabel')}</div>
      <div
        className={styles.row}
        data-component="setting-row"
        data-setting="client-certificate"
        data-value={alias ?? ''}
      >
        <div className={styles.rowInfo}>
          <div className={styles.rowLabel}>{t('caldav.clientCertificate.title')}</div>
          <div className={styles.rowDesc}>
            {alias
              ? t('caldav.clientCertificate.descChosen', { alias })
              : t('caldav.clientCertificate.descNone')}
          </div>
        </div>
        <div className={`${styles.rowControl} ${styles.rowControlGroup}`}>
          <button
            className={styles.actionBtn}
            onClick={() => void handleChoose()}
            data-component="action-button"
            data-action="choose-client-certificate"
            type="button"
          >
            {alias ? t('caldav.clientCertificate.change') : t('caldav.clientCertificate.choose')}
          </button>
          {alias && (
            <button
              className={`${styles.actionBtn} ${styles.actionBtnDanger}`}
              onClick={() => void handleClear()}
              data-component="action-button"
              data-action="clear-client-certificate"
              type="button"
            >
              {t('caldav.clientCertificate.clear')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
