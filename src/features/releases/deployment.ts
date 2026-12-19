import { valid, gt } from 'semver'
import { config } from '@/config'
import { withBase } from '@/lib/basePath'

export function isChunkError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css|loading chunk .* failed/i.test(
      error.message
    )
  )
}

// A successful HTTP response alone isn't evidence of an update: reverse
// proxies and SPA fallbacks can return HTML for an unavailable manifest.
export async function deployedVersion(): Promise<string | null> {
  if (!navigator.onLine) return null
  try {
    const response = await fetch(withBase('/calino-version.json'), {
      cache: 'no-store',
      redirect: 'error',
      mode: 'same-origin',
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return null
    const data = await response.json()
    return typeof data?.version === 'string' ? valid(data.version) : null
  } catch {
    return null
  }
}

export function isUpgrade(version: string | null): version is string {
  return !!version && gt(version, config.appVersion)
}
