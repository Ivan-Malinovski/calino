import type { JSX, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettingsStore } from '@/store/settingsStore'
import { buildMapUrl, locationWebUrl } from '@/lib/mapProvider'

interface LocationLinkProps {
  location: string
  className?: string
  /**
   * Custom content to render inside the link. When omitted, the location
   * string is rendered as a span.
   */
  children?: ReactNode
  /**
   * When true, renders only the external-link icon (no text). Use when the
   * location text is already shown separately (e.g. in a click-to-edit field)
   * and you just want a small icon button to open the destination.
   */
  iconOnly?: boolean
  /** ARIA label override; defaults to the destination-specific label. */
  ariaLabel?: string
}

const externalLinkIcon = (
  <svg
    aria-hidden="true"
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    <polyline points="15 3 21 3 21 9" />
    <line x1="10" y1="14" x2="21" y2="3" />
  </svg>
)

/**
 * Renders a standalone web URL directly; other locations open a maps search.
 * Click propagation is stopped so embedding this inside an event card doesn't
 * trigger the card's own click handler.
 */
export function LocationLink({
  location,
  className,
  children,
  iconOnly = false,
  ariaLabel,
}: LocationLinkProps): JSX.Element {
  const { t } = useTranslation('calendar')
  const mapProvider = useSettingsStore((s) => s.mapProvider)
  const webUrl = locationWebUrl(location)
  const href = webUrl ?? buildMapUrl(mapProvider, location)
  const labelKey = webUrl
    ? 'ui.location.openLink'
    : iconOnly
      ? 'modals.eventPreview.openInMaps'
      : 'ui.location.openInMaps'
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      onClick={(e) => e.stopPropagation()}
      aria-label={ariaLabel ?? t(labelKey, { location })}
      title={t(webUrl ? 'ui.location.openLinkTitle' : 'ui.location.openInMapsTitle', { location })}
    >
      {iconOnly ? externalLinkIcon : (children ?? <span>{location}</span>)}
    </a>
  )
}
