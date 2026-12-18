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

function writeShownReminders(history: Map<string, number>): void {
  try {
    localStorage.setItem(SHOWN_REMINDERS_KEY, JSON.stringify([...history]))
  } catch {
    // Storage quota or policy must not prevent notification delivery.
  }
}

export function recordShownReminders(fired: Map<string, number>, cutoff: number): void {
  // Merge just this batch rather than overwriting another tab's entire history.
  const history = readShownReminders(cutoff)
  for (const [id, timestamp] of fired) history.set(id, timestamp)
  writeShownReminders(history)
}

// Current keys end in `-<minutesBefore>-<method>` (see `createNotificationId`).
// Older ones ended in the alarm's `Reminder.id`, a UUID regenerated on every
// CalDAV parse, so they can never match a reminder again.
const CURRENT_KEY = /-\d+-(?:popup|email|audio)$/

/**
 * Drop shown-reminder records written under the old id-based keys. Returns
 * whether any were found, so the caller can avoid announcing, as new, alarms
 * those records had already covered. Storage is only rewritten when needed.
 */
export function purgeLegacyShownReminders(cutoff: number): boolean {
  const history = readShownReminders(cutoff)
  let found = false
  for (const key of [...history.keys()]) {
    if (CURRENT_KEY.test(key)) continue
    history.delete(key)
    found = true
  }
  if (found) writeShownReminders(history)
  return found
}
