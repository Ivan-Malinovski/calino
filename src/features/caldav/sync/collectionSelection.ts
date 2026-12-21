/** Missing list = sync all (including future discoveries). Empty list = sync none. */
export interface CollectionSelection {
  calendars?: string[]
  books?: string[]
}

export function selectedCollections<T extends { url: string }>(items: T[], urls?: string[]): T[] {
  if (!urls) return items
  const selected = new Set(urls)
  return items.filter((item) => selected.has(item.url))
}

// A settings change must not race a contact download that could restore its cache.
export const contactSyncs = new Map<string, Promise<void>>()
