import type { CollectionSelection } from '@/features/caldav/sync/collectionSelection'
import { ListChecks } from 'lucide-react'
import type { JSX } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { CalDAVConnectionError } from '@/features/caldav/client/errors'
import {
  probeConnection,
  suggestCalDAVUrl,
  expandProviderUrl,
} from '@/features/caldav/client/discovery'
import { getCredentialById } from '@/features/caldav/client/credentials'
import type { DiagnosticsOptions } from '@/features/caldav/client/diagnostics'
import {
  classifySyncError,
  connectionErrorMessage,
  type SyncErrorCode,
} from '@/features/caldav/client/errorMessages'
import { isCleartextUrl, cleartextWarning } from '@/features/caldav/client/insecureUrl'
import { DiagnosticsPanel } from '@/features/settings/components/DiagnosticsPanel'
import type { CalDAVAccount } from '@/features/caldav/types'
import { CustomHeadersEditor } from '@/features/caldav/components/CustomHeadersEditor'
import { connectionNudgeFor } from '@/features/caldav/components/connectionNudge'
import { rowsToHeaders, type HeaderRow } from '@/features/caldav/components/headerRows'
import { useProgressStore, selectActiveTask } from '@/store/progressStore'
import { useAnimatedClose } from '@/hooks/useAnimatedClose'
import { useModalDismiss } from '@/hooks/useModalDismiss'
import styles from './AddCalendarModal.module.css'

type DiagnosticsTarget = Omit<DiagnosticsOptions, 'includeWriteTest' | 'onProgress'>

interface AddCalendarModalProps {
  isOpen: boolean
  onClose: () => void
  /** 'edit' prefills the form and keeps the current password when left blank. */
  mode?: 'add' | 'edit'
  /** The account being edited. Required when mode is 'edit'. */
  account?: CalDAVAccount
}

export function AddCalendarModal({
  isOpen,
  onClose,
  mode = 'add',
  account,
}: AddCalendarModalProps): JSX.Element | null {
  const { t } = useTranslation('calendar')
  const [forceCalDAV, setForceCalDAV] = useState(false)
  const [connectionProtocol, setConnectionProtocol] = useState<'caldav' | 'jmap' | null>(null)
  const [connectionStatus, setConnectionStatus] = useState<'idle' | 'success' | 'error'>('idle')
  const [connectionError, setConnectionError] = useState<string>('')
  const [connectionHint, setConnectionHint] = useState<string>('')
  const [isTesting, setIsTesting] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [errorCode, setErrorCode] = useState<SyncErrorCode | null>(null)
  const [proxyDraft, setProxyDraft] = useState(account?.proxyUrl ?? '')
  const [headerRows, setHeaderRows] = useState<HeaderRow[]>([])
  const [settingsOpen, setSettingsOpen] = useState<boolean | undefined>(undefined)
  const [hasFailed, setHasFailed] = useState(false)
  // Captured at failure time, so filling in the proxy doesn't rewrite the advice mid-edit.
  const [nudge, setNudge] = useState<ReturnType<typeof connectionNudgeFor>>(null)
  /** Mirrors the (uncontrolled) URL field, only so the cleartext warning can react to it. */
  const [urlDraft, setUrlDraft] = useState(account?.serverUrl ?? '')
  // Captured on failure so "Run diagnostics" probes exactly what was attempted,
  // including the password we resolved out of the credential store in edit mode.
  const [diagnoseTarget, setDiagnoseTarget] = useState<DiagnosticsTarget | null>(null)
  const [showDiagnostics, setShowDiagnostics] = useState(false)

  const { addAccount, updateAccount } = useCalDAV()
  // The connect narrates its own stages (probe → calendars → per-calendar
  // import); show them here so a slow first sync doesn't look like a hang.
  const progressTask = useProgressStore(selectActiveTask)
  const isEdit = mode === 'edit' && account !== undefined
  // Diagnostics should test what connecting would use: an existing account's
  // stored protocol, otherwise auto-detect unless the user forced CalDAV.
  const diagnosticsProtocol: DiagnosticsOptions['protocol'] = isEdit
    ? (account?.protocol ?? 'caldav')
    : forceCalDAV
      ? 'caldav'
      : 'auto'
  const formRef = useRef<HTMLFormElement>(null)
  const isSavingRef = useRef(false)

  useEffect(() => {
    if (!account) return
    let active = true
    void getCredentialById(account.credentialId).then((credential) => {
      if (active)
        setHeaderRows(
          Object.entries(credential?.customHeaders ?? {}).map(([name, value]) => ({ name, value }))
        )
    })
    return () => {
      active = false
    }
  }, [account])

  type Choice = { url: string; name: string }
  const [discovery, setDiscovery] = useState('')
  const busy = isSaving || isTesting || Boolean(discovery)
  const [choices, setChoices] = useState<{ calendars: Choice[]; books?: Choice[] }>()
  const [selection, setSelection] = useState<CollectionSelection>()
  const resetChoices = (): void => {
    setChoices(undefined)
    setSelection(undefined)
  }
  const doClose = useCallback((): void => {
    setConnectionStatus('idle')
    setConnectionProtocol(null)
    resetChoices()
    setForceCalDAV(false)
    setConnectionError('')
    setConnectionHint('')
    setDiagnoseTarget(null)
    setShowDiagnostics(false)
    setErrorCode(null)
    setNudge(null)
    setHasFailed(false)
    setSettingsOpen(undefined)
    setProxyDraft(account?.proxyUrl ?? '')
    if (!account) setHeaderRows([])
    onClose()
  }, [onClose, account])

  /** Record a failure's category and decide whether to point at Connection settings. */
  const recordFailure = (code: SyncErrorCode, proxyUrl: string | null | undefined): void => {
    setHasFailed(true)
    setErrorCode(code)
    setNudge(
      connectionNudgeFor(
        code,
        Boolean(proxyUrl),
        headerRows.some((row) => row.name.trim())
      )
    )
  }

  const clearFailure = (): void => {
    setConnectionStatus('idle')
    setConnectionError('')
    setConnectionHint('')
    setErrorCode(null)
    setNudge(null)
  }

  /** "Set up a proxy ↓" / "Add a header ↓": open the card at the relevant field. */
  const followNudge = (): void => {
    if (!nudge) return
    if (nudge.target === 'headers' && !headerRows.length) {
      setHeaderRows([{ name: '', value: '' }])
    }
    setSettingsOpen(true)
  }

  const { rendered, closing, requestClose } = useAnimatedClose(isOpen, doClose, 200)
  const dialogRef = useRef<HTMLDivElement>(null)
  useModalDismiss(dialogRef, rendered && !closing, requestClose)

  /** Run the shared probe and map its result onto this modal's status state. */
  const handleTestConnection = async (
    serverUrl: string,
    username: string,
    password: string,
    proxyUrl?: string,
    originalUrl?: string,
    customHeaders: Record<string, string> = {}
  ): Promise<boolean> => {
    setIsTesting(true)
    clearFailure()
    setShowDiagnostics(false)

    try {
      const result = await probeConnection(
        serverUrl,
        username,
        password,
        proxyUrl,
        originalUrl,
        customHeaders,
        isEdit ? { protocol: account.protocol ?? 'caldav' } : { forceCalDAV }
      )

      setConnectionStatus(result.ok ? 'success' : 'error')
      setConnectionProtocol(result.protocol)
      if (!result.ok) {
        setConnectionError(
          result.error
            ? connectionErrorMessage(result.error, result.code, proxyUrl ? undefined : serverUrl)
            : t('ui.calModal.connectionFailed')
        )
        recordFailure(
          result.code ?? (result.error ? classifySyncError(result.error) : 'unknown'),
          proxyUrl
        )
        if (result.hint) {
          setConnectionHint(result.hint)
        }
        setDiagnoseTarget({
          serverUrl,
          username,
          password,
          proxyUrl,
          originalUrl,
          customHeaders,
          protocol: diagnosticsProtocol,
        })
      } else {
        setDiagnoseTarget(null)
      }
      return result.ok
    } finally {
      setIsTesting(false)
    }
  }

  /**
   * Read the form. In edit mode a blank password means "keep the current one",
   * so we resolve it to undefined rather than an empty string.
   */
  const readForm = (
    form: HTMLFormElement
  ): {
    serverUrl: string
    username: string
    password: string
    accountName: string
    proxyUrl: string | undefined
  } => {
    const formData = new FormData(form)
    const username = formData.get('username') as string
    return {
      serverUrl: formData.get('serverUrl') as string,
      username,
      password: formData.get('password') as string,
      accountName: (formData.get('accountName') as string) || username,
      proxyUrl: (formData.get('proxyUrl') as string) || undefined,
    }
  }

  const discoverCollections = async (): Promise<void> => {
    const form = formRef.current
    if (!form?.reportValidity()) return
    const { serverUrl, username, password, proxyUrl } = readForm(form)
    clearFailure()
    setDiscovery(t('caldav:progress.checkingConnection'))
    try {
      const customHeaders = rowsToHeaders(headerRows, proxyUrl)
      const secret =
        password || (account && (await getCredentialById(account.credentialId))?.password)
      if (!secret) throw new Error(t('ui.calModal.enterPassword'))
      const url = expandProviderUrl(serverUrl, username) || serverUrl
      const probe = await probeConnection(
        url,
        username,
        secret,
        proxyUrl,
        serverUrl,
        customHeaders,
        isEdit ? { protocol: account.protocol ?? 'caldav' } : { forceCalDAV }
      )
      if (!probe.ok) throw new Error(probe.error || t('ui.calModal.connectionFailed'))
      const resolved = probe.resolvedUrl ?? url
      const credential = {
        id: 'discovery',
        serverUrl: resolved,
        username,
        password: secret,
        customHeaders,
      }
      setDiscovery(t('caldav:progress.lookingForCalendars'))
      const { createCalendarBackend } = await import('@/features/caldav/client/createBackend')
      const client = await createCalendarBackend(resolved, credential, proxyUrl, probe.protocol, {
        fresh: true,
      })
      const calendars = await client.fetchCalendars()
      let books: Choice[] | undefined
      try {
        setDiscovery(t('caldav:progress.checkingForContacts'))
        const { createContactsBackend } = await import('@/features/carddav/client/createBackend')
        books = await (
          await createContactsBackend(resolved, credential, proxyUrl, probe.protocol)
        ).fetchAddressBooks()
      } catch {
        /* Optional service. Preserve any previous book selection. */
      }
      const current = readForm(form)
      if (
        formRef.current !== form ||
        current.serverUrl !== serverUrl ||
        current.username !== username ||
        current.password !== password ||
        current.proxyUrl !== proxyUrl
      )
        return
      setChoices({ calendars, books })
      setSelection(
        account?.serverUrl === resolved && account.username === username
          ? (account.collections ?? {})
          : {}
      )
    } catch (error) {
      setConnectionStatus('error')
      setConnectionError((error as Error).message)
    } finally {
      setDiscovery('')
    }
  }

  /** Test button (edit mode) — probes the values currently in the form, saves nothing. */
  const handleTestClick = async (): Promise<void> => {
    if (!formRef.current) return
    const { serverUrl, username, password, proxyUrl } = readForm(formRef.current)
    let customHeaders: Record<string, string>
    try {
      customHeaders = rowsToHeaders(headerRows, proxyUrl)
    } catch (error) {
      setConnectionStatus('error')
      setConnectionError((error as Error).message)
      return
    }

    // A blank password means "keep the current one", so test with the stored one.
    let effectivePassword = password
    if (!effectivePassword && account) {
      const credential = await getCredentialById(account.credentialId)
      effectivePassword = credential?.password ?? ''
    }
    if (!effectivePassword) {
      setConnectionStatus('error')
      setConnectionError(t('ui.calModal.enterPassword'))
      return
    }

    const expanded = expandProviderUrl(serverUrl, username)
    await handleTestConnection(
      expanded || serverUrl,
      username,
      effectivePassword,
      proxyUrl,
      serverUrl,
      customHeaders
    )
  }

  /** Surface a failed add/edit, preferring the probe's hint over a guess. */
  const showFailure = (
    error: unknown,
    serverUrl: string,
    proxyUrl: string | undefined,
    fallback: string
  ): void => {
    setConnectionStatus('error')
    recordFailure(
      error instanceof Error
        ? ((error instanceof CalDAVConnectionError ? error.code : undefined) ??
            classifySyncError(error.message))
        : 'unknown',
      proxyUrl
    )
    setConnectionError(
      error instanceof Error
        ? connectionErrorMessage(
            error.message,
            error instanceof CalDAVConnectionError ? error.code : undefined,
            proxyUrl ? undefined : serverUrl
          )
        : fallback
    )
    const hint =
      (error instanceof CalDAVConnectionError ? error.hint : undefined) ??
      suggestCalDAVUrl(serverUrl) ??
      undefined
    if (hint) {
      setConnectionHint(hint)
    }
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault()

    // Synchronous re-entrancy guard. React state lands a tick too late to stop
    // a double-tap from firing two submits, which would add the account twice.
    if (isSavingRef.current || busy) return

    const { serverUrl, username, password, accountName, proxyUrl } = readForm(e.currentTarget)
    let customHeaders: Record<string, string>
    try {
      customHeaders = rowsToHeaders(headerRows, proxyUrl)
    } catch (error) {
      setConnectionStatus('error')
      setConnectionError((error as Error).message)
      return
    }

    if (isEdit) {
      // Re-pointing the account at a different principal invalidates the
      // calendars stored under it, so they get re-fetched and reconciled.
      const principalChanged = serverUrl !== account.serverUrl || username !== account.username
      if (principalChanged && !confirm(t('ui.calModal.confirmResync'))) {
        return
      }
    }

    isSavingRef.current = true
    setIsSaving(true)
    clearFailure()

    try {
      if (isEdit) {
        await updateAccount(account.id, {
          collections: selection,
          name: accountName,
          serverUrl,
          username,
          password: password || undefined,
          proxyUrl: proxyUrl ?? null,
          customHeaders,
        })
      } else {
        // No pre-flight test: addAccount probes as its first step, so testing
        // here would just double the round-trips before anything is saved.
        // Expand known provider URLs (e.g. Fastmail base → principal URL).
        const expanded = expandProviderUrl(serverUrl, username)
        await addAccount(
          expanded || serverUrl,
          username,
          password,
          accountName,
          proxyUrl,
          customHeaders,
          {
            collections: selection,
            forceCalDAV,
            onProtocolDetected: (protocol) => {
              setConnectionProtocol(protocol)
              setConnectionStatus('success')
            },
          }
        )
      }
      requestClose()
    } catch (error) {
      showFailure(
        error,
        serverUrl,
        proxyUrl,
        isEdit ? t('ui.calModal.updateAccountFailed') : t('ui.calModal.addAccountFailed')
      )
      // A blank password in edit mode means "keep the current one", so
      // diagnostics has to test the stored credential, not the empty field.
      let effectivePassword = password
      if (!effectivePassword && account) {
        effectivePassword = (await getCredentialById(account.credentialId))?.password ?? ''
      }
      setDiagnoseTarget({
        serverUrl: expandProviderUrl(serverUrl, username) || serverUrl,
        username,
        password: effectivePassword,
        proxyUrl: proxyUrl ?? null,
        originalUrl: serverUrl,
        customHeaders,
        protocol: diagnosticsProtocol,
      })
    } finally {
      isSavingRef.current = false
      setIsSaving(false)
    }
  }

  const handleBackdropClick = (e: React.MouseEvent): void => {
    if (e.target === e.currentTarget) {
      requestClose()
    }
  }

  if (!rendered) {
    return null
  }

  return createPortal(
    <div
      className={`${styles.modal} ${closing ? styles.closing : ''}`}
      onClick={handleBackdropClick}
    >
      <div
        ref={dialogRef}
        className={styles.modalContent}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <div className={styles.modalHeader}>
          <h3 className={styles.modalTitle} id="modal-title">
            {isEdit ? t('surface.editCaldavAccountTitle') : t('surface.addCaldavCalendarTitle')}
          </h3>
          <button
            className={styles.modalClose}
            onClick={requestClose}
            aria-label={t('surface.close')}
          >
            ✕
          </button>
        </div>
        <form
          ref={formRef}
          key={account?.id ?? 'add'}
          onSubmit={handleSubmit}
          onChange={(e) => {
            if (
              !(e.target as HTMLElement).closest('[data-component="sync-picker"]') &&
              e.target.getAttribute('name') !== 'accountName'
            )
              resetChoices()
          }}
        >
          <div className={styles.formGroup}>
            <label htmlFor="accountName" className={styles.formLabel}>
              {t('ui.calModal.displayName')}{' '}
              <span className={styles.formLabelOptional}>{t('ui.calModal.optional')}</span>
            </label>
            <input
              id="accountName"
              name="accountName"
              className={styles.input}
              placeholder={t('surface.calendarServerPlaceholder')}
              defaultValue={account?.name}
            />
          </div>
          <div className={styles.formGroup}>
            <label htmlFor="serverUrl" className={styles.formLabel}>
              {t('ui.calModal.serverUrl')}
            </label>
            <input
              id="serverUrl"
              name="serverUrl"
              className={styles.input}
              placeholder={t('surface.caldavUrlPlaceholder')}
              defaultValue={account?.serverUrl}
              onChange={(e) => setUrlDraft(e.target.value)}
              required
            />
            {isCleartextUrl(urlDraft) && (
              <div className={styles.formWarn}>{cleartextWarning()}</div>
            )}
          </div>
          <div className={styles.credentialsRow}>
            <div className={styles.formGroup}>
              <label htmlFor="username" className={styles.formLabel}>
                {t('ui.calModal.username')}
              </label>
              <input
                id="username"
                name="username"
                autoComplete="username"
                className={styles.input}
                defaultValue={account?.username}
                required
              />
            </div>
            <div className={styles.formGroup}>
              <label htmlFor="password" className={styles.formLabel}>
                {t('ui.calModal.password')}
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                className={`${styles.input} ${errorCode === 'auth' ? styles.inputInvalid : ''}`}
                aria-invalid={errorCode === 'auth' || undefined}
                aria-describedby={errorCode === 'auth' ? 'connection-error' : undefined}
                required={!isEdit}
              />
              {isEdit && <span className={styles.formHint}>{t('surface.passwordHint')}</span>}
            </div>
          </div>
          {connectionStatus === 'success' && (
            <p className={styles.successMessage}>
              {t('surface.connectionSuccessful')}{' '}
              {connectionProtocol && (
                <span data-component="account-protocol" aria-label={t('surface.accountProtocol')}>
                  {connectionProtocol === 'jmap' ? 'JMAP' : 'CalDAV'}
                </span>
              )}
            </p>
          )}
          {connectionStatus === 'error' && (
            <div className={styles.errorBox} role="alert" data-component="connection-error">
              <p className={styles.errorBoxMessage} id="connection-error">
                {connectionError}
              </p>
              {connectionHint && <p className={styles.errorBoxHint}>{connectionHint}</p>}
              {(nudge || (diagnoseTarget && !showDiagnostics)) && (
                <div className={styles.errorBoxActions}>
                  {nudge && (
                    <button
                      type="button"
                      className={styles.errorBoxNudge}
                      onClick={followNudge}
                      data-action="connection-nudge"
                    >
                      {nudge.action}
                    </button>
                  )}
                  {diagnoseTarget && !showDiagnostics && (
                    <button
                      type="button"
                      className={styles.diagnoseLink}
                      onClick={() => setShowDiagnostics(true)}
                      data-action="show-diagnostics"
                    >
                      {t('ui.calModal.diagnose')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {showDiagnostics && diagnoseTarget && (
            <DiagnosticsPanel options={diagnoseTarget} autoRun />
          )}
          <CustomHeadersEditor
            rows={headerRows}
            onChange={setHeaderRows}
            proxy={{
              value: proxyDraft,
              onChange: setProxyDraft,
              placeholder: t('surface.proxyUrlPlaceholder'),
            }}
            forceCalDAV={
              isEdit
                ? undefined
                : {
                    checked: forceCalDAV,
                    onChange: (checked) => {
                      setForceCalDAV(checked)
                      clearFailure()
                    },
                    disabled: busy,
                    label: t('surface.forceCalDAV'),
                    hint: t('surface.forceCalDAVHint'),
                    summary: t('surface.forceCalDAVSummary'),
                  }
            }
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            nudge={nudge?.target ?? null}
            nudgeLabel={nudge?.label}
          >
            <div className={styles.picker} data-component="sync-picker">
              {!choices ? (
                <button
                  type="button"
                  className={`${styles.button} ${styles.buttonSecondary} ${styles.discover}`}
                  disabled={busy}
                  aria-label={t('collections.choose')}
                  aria-busy={Boolean(discovery)}
                  onClick={discoverCollections}
                >
                  {discovery ? (
                    <span className={styles.buttonSpinner} aria-hidden="true" />
                  ) : (
                    <ListChecks size={17} aria-hidden="true" />
                  )}
                  <span role="status">{discovery || t('collections.choose')}</span>
                </button>
              ) : (
                <>
                  <strong>{t('collections.choose')}</strong>
                  <small>{t('collections.hint')}</small>
                  {(['calendars', 'books'] as const).map((kind) => {
                    const list = choices[kind]
                    if (!list) return <p key={kind}>{t('collections.unavailable')}</p>
                    if (!list.length) return null
                    const selected = selection?.[kind] ?? list.map((item) => item.url)
                    return (
                      <fieldset key={kind} disabled={isSaving} className={styles.collectionGroup}>
                        <legend>{t(`collections.${kind}`)}</legend>
                        <label className={styles.selectAll}>
                          <input
                            type="checkbox"
                            checked={!selection?.[kind]}
                            onChange={(e) =>
                              setSelection({
                                ...selection,
                                [kind]: e.target.checked ? undefined : [],
                              })
                            }
                          />{' '}
                          {t('collections.all')}
                        </label>
                        {list.map((item) => (
                          <label key={item.url} className={styles.collectionRow}>
                            <input
                              type="checkbox"
                              checked={selected.includes(item.url)}
                              onChange={(e) =>
                                setSelection({
                                  ...selection,
                                  [kind]: e.target.checked
                                    ? [...selected, item.url]
                                    : selected.filter((url) => url !== item.url),
                                })
                              }
                            />{' '}
                            <span>{item.name}</span>
                          </label>
                        ))}
                      </fieldset>
                    )
                  })}
                </>
              )}
            </div>
          </CustomHeadersEditor>
          {isSaving && progressTask && (
            <div className={styles.progress} role="status" aria-live="polite">
              <div
                className={styles.progressTrack}
                role="progressbar"
                aria-label={progressTask.label}
                aria-valuemin={progressTask.total ? 0 : undefined}
                aria-valuemax={progressTask.total ? 100 : undefined}
                aria-valuenow={
                  progressTask.total
                    ? Math.round(((progressTask.done ?? 0) / progressTask.total) * 100)
                    : undefined
                }
              >
                {progressTask.total ? (
                  <div
                    className={styles.progressBar}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(((progressTask.done ?? 0) / progressTask.total) * 100)
                      )}%`,
                    }}
                  />
                ) : (
                  <div className={styles.progressIndeterminate} />
                )}
              </div>
              <span className={styles.progressLabel}>{progressTask.label}</span>
            </div>
          )}
          <div className={styles.modalFooter}>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonSecondary}`}
              onClick={requestClose}
              disabled={isSaving}
            >
              {t('actions.cancel', { ns: 'common' })}
            </button>
            {isEdit && (
              <button
                type="button"
                className={`${styles.button} ${styles.buttonSecondary}`}
                onClick={handleTestClick}
                disabled={busy}
                data-action="test-connection"
              >
                {isTesting ? t('ui.calModal.testing') : t('ui.calModal.test')}
              </button>
            )}
            <button
              type="submit"
              className={`${styles.button} ${styles.buttonPrimary}`}
              disabled={busy}
              aria-busy={isSaving}
              data-component="modal-save"
            >
              {isSaving && <span className={styles.buttonSpinner} aria-hidden="true" />}
              <span>
                {isSaving
                  ? isEdit
                    ? t('ui.calModal.saving')
                    : t('ui.calModal.connecting')
                  : isEdit
                    ? t('ui.calModal.saveChanges')
                    : hasFailed
                      ? t('ui.calModal.tryAgain')
                      : t('ui.calModal.connect')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}
