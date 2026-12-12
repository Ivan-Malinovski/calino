// Store only reminder ids and trigger times; titles, bodies and guest data aren't needed.
export const SHOWN_REMINDERS_KEY = 'calino-shown-reminders'

export function readShownReminders(cutoff: number): Map<string, number> {
  const history = new Map<string, number>()
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(SHOWN_REMINDERS_KEY) ?? '[]')
    if (Array.isArray(entries)) {
      for (const pair of entries) {
        if (
          Array.isArray(pair) &&
          typeof pair[0] === 'string' &&
          Number.isFinite(pair[1]) &&
          pair[1] > cutoff
        ) {
          history.set(pair[0], pair[1])
        }
      }
    }
  } catch {
    // Private browsing, disabled storage or invalid JSON: keep in-memory deduplication.
  }
  return history
}

export function recordShownReminders(fired: Map<string, number>, cutoff: number): void {
  // Merge just this batch rather than overwriting another tab's entire history.
  const history = readShownReminders(cutoff)
  for (const [id, timestamp] of fired) history.set(id, timestamp)
  try {
    localStorage.setItem(SHOWN_REMINDERS_KEY, JSON.stringify([...history]))
  } catch {
    // Storage quota or policy must not prevent notification delivery.
  }
}
