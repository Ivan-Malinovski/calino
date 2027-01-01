/**
 * In-flight syncs keyed by account id. syncAccount snapshots the store's events
 * before its network fetch and then runs an authoritative delete-reconciliation
 * pass against that snapshot, so two overlapping runs for the same account each
 * reconcile against stale state. Callers get the existing promise instead of
 * starting a second run. An entry lasts until the settings pull and the queue
 * replay at the end of a sync have settled, which is after the UI turns idle.
 */
export const inFlightSyncs = new Map<string, Promise<void>>()

/**
 * The one replay of queued edits that can run at a time. `independent` is set
 * when a caller other than an automatic sync asks for a replay meanwhile. The
 * running replay then finishes the queue on that caller's behalf.
 */
export const replay = { running: false, independent: false }

/** Whether any account sync or queue replay still has work to settle. */
export function hasSyncInFlight(): boolean {
  return inFlightSyncs.size > 0 || replay.running
}
