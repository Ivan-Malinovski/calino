/**
 * Events being composed that have not been sent to the server yet.
 *
 * A full collection listing treats a local event the server does not have as
 * deleted remotely. A draft is not on the server because it has never been sent,
 * so sync has to leave it alone until it is sent or abandoned.
 */
const draftIds = new Set<string>()

export function protectDraft(id: string): void {
  draftIds.add(id)
}

export function releaseDraft(id: string): void {
  draftIds.delete(id)
}

export function protectedDraftIds(): ReadonlySet<string> {
  return draftIds
}
