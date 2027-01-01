/**
 * In-flight syncs keyed by account id. syncAccount snapshots the store's events
 * before its network fetch and then runs an authoritative delete-reconciliation
 * pass against that snapshot, so two overlapping runs for the same account each
 * reconcile against stale state. Callers get the existing promise instead of
 * starting a second run. An entry lasts until the settings pull and the queue
 * replay at the end of a sync have settled, which is after the UI turns idle.
 */
export interface AccountRun {
  manual: boolean
  fetchOnly: boolean
  done: Promise<void>
}

export const inFlightSyncs = new Map<string, AccountRun>()

export const replay = { running: false }

/** Whether any account sync or queue replay still has work to settle. */
export function hasSyncInFlight(): boolean {
  return inFlightSyncs.size > 0 || replay.running
}
