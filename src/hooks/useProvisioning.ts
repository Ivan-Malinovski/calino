import { isWriter, trackTabWork } from '@/lib/tabSession'
import { useCallback, useRef, useState } from 'react'
import { classifySyncError } from '@/features/caldav/client/errorMessages'
import { CalDAVConnectionError } from '@/features/caldav/client/errors'
import { WebcalUnreachableError } from '@/features/webcal/fetchWebcal'

type Apply = (retry: ReadonlySet<number> | undefined) => Promise<Map<number, unknown>>

function temporaryFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error instanceof WebcalUnreachableError || error.name === 'AbortError') return true
  if (error.cause instanceof Error && error.cause.name === 'AbortError') return true
  const code =
    error instanceof CalDAVConnectionError && error.code
      ? error.code
      : classifySyncError(error.message)
  // Failed browser fetches can be indistinguishable from CORS failures.
  return ['network', 'timeout', 'cors', 'server'].includes(code)
}

/**
 * A display can start before its calendar servers. Keep only the indices of
 * failed entries, never credentials or raw errors. Normal views call start
 * once. Only the unattended display asks to retry temporary failures.
 */
export function useProvisioning(apply: Apply) {
  const [failed, setFailed] = useState(false)
  const pending = useRef(new Set<number>())
  const permanent = useRef(false)
  const run = useCallback(
    async (retry = false) => {
      if (!isWriter() || (retry && !pending.current.size)) return
      const entries = retry ? pending.current : undefined
      // Claim the batch before awaiting so a simultaneous online event cannot
      // start a second provisioning pass.
      pending.current = new Set()
      const failures = await trackTabWork(apply(entries))
      for (const [index, error] of failures) {
        if (temporaryFailure(error)) {
          pending.current.add(index)
        } else {
          permanent.current = true
        }
      }
      setFailed(permanent.current || pending.current.size > 0)
    },
    [apply]
  )
  const retry = useCallback(() => run(true), [run])
  return { start: run, retry, failed }
}
