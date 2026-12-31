import { isWriter } from './tabSession'
import { toast as sonner } from 'sonner'
import i18n from './i18n'
import { withBase } from './basePath'

export interface ShowToastOptions {
  onUndo?: () => void
  duration?: number
  linkText?: string
  onLinkClick?: () => void
  cancelText?: string
  onCancelClick?: () => void
  /** Stable id: showing a toast with the same id replaces it instead of stacking. */
  id?: string
}

/**
 * Show a transient notification.
 * Wraps sonner's `toast()` and adds an Undo action button when `onUndo` is
 * provided, or a generic action button when `linkText`/`onLinkClick` are set.
 * Undo takes precedence — when both are set, only the Undo button is shown.
 */
export function showToast(message: string, options?: ShowToastOptions): void {
  const opts: Parameters<typeof sonner>[1] = {
    duration: options?.duration,
    className: 'sonner-toast',
  }
  if (options?.id) opts.id = options.id

  if (options?.cancelText && options.onCancelClick) {
    opts.cancel = {
      label: options.cancelText,
      onClick: () => {
        options.onCancelClick?.()
      },
    }
  }

  if (options?.onUndo) {
    opts.action = {
      label: i18n.t('common:actions.undo'),
      onClick: () => {
        if (isWriter()) options.onUndo?.()
      },
    }
  } else if (options?.linkText && options.onLinkClick) {
    opts.action = {
      label: options.linkText,
      onClick: () => {
        options.onLinkClick?.()
      },
    }
  }

  sonner(message, opts)
}

export function showBrokenEventsNotification(count: number): void {
  const message = i18n.t('errors:broken.foundEvents', { count })

  showToast(message, {
    duration: 8000,
    linkText: i18n.t('common:actions.view'),
    onLinkClick: () => {
      window.location.href = withBase('/settings?tab=data')
    },
  })
}

export function showDuplicateUidNotification(count: number): void {
  const message = i18n.t('errors:broken.foundDuplicateUids', { count })

  showToast(message, {
    duration: 8000,
    linkText: i18n.t('common:actions.view'),
    onLinkClick: () => {
      window.location.href = withBase('/settings?tab=data')
    },
  })
}

/** A resource the server returned but Calino could not parse; kept as it was. */
export function showUnreadableResourcesNotification(count: number): void {
  showToast(i18n.t('errors:broken.unreadableResources', { count }), { duration: 8000 })
}
