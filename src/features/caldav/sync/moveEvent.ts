import type { CalendarEvent } from '@/types'
import type { SyncEngine } from './syncEngine'
import i18n from '@/lib/i18n'

/**
 * Moving an event between CalDAV collections.
 *
 * CalDAV has no usable atomic move for our purposes, so a move is "write to the
 * destination, then delete the source". `SyncEngine` is bound to a single client
 * and calendar, so orchestration lives here rather than inside it — a
 * cross-account move needs one engine per side.
 */

export interface MoveContext {
  /** Engine bound to the calendar the event is moving TO. */
  targetEngine: SyncEngine
  /** Engine bound to the calendar it is moving FROM; null when the source is local-only. */
  sourceEngine: SyncEngine | null
  /** The resource to remove once the destination write succeeds. */
  sourceHref?: string
  sourceEtag?: string
}

export interface MoveResult {
  /** Href of the newly written resource in the destination collection. */
  url: string
  etag: string
  /**
   * False when the destination write succeeded but the source resource is still
   * there. The caller MUST queue a cleanup delete — otherwise the next sync
   * pulls the leftover back and the event appears in two calendars.
   */
  sourceDeleted: boolean
  /** Ids of every event written as part of this move (master + any overrides). */
  memberIds: string[]
}

/** Thrown when the source was deleted but the destination write then failed. */
export class MoveLostSourceError extends Error {
  readonly events: CalendarEvent[]
  constructor(events: CalendarEvent[], cause: unknown) {
    super(
      i18n.t('errors:ui.moveLostSource', {
        message: cause instanceof Error ? cause.message : String(cause),
      })
    )
    this.name = 'MoveLostSourceError'
    this.events = events
  }
}

function statusOf(err: unknown): number | undefined {
  const maybe = err as { status?: number; statusCode?: number; response?: { status?: number } }
  if (typeof maybe.status === 'number') return maybe.status
  if (typeof maybe.statusCode === 'number') return maybe.statusCode
  if (typeof maybe.response?.status === 'number') return maybe.response.status
  // Last resort: parse an HTTP-ish status out of the message. Deliberately
  // narrow — requires "HTTP" or "status code" next to the number — so a bare
  // 3-digit sequence in an error message (event ids, dates, ports) can never
  // be misread as an HTTP status.
  const match = /\b(?:HTTP|status\s*code)\D{0,20}(\d{3})\b/i.exec(
    err instanceof Error ? err.message : String(err ?? '')
  )
  return match ? Number(match[1]) : undefined
}

/** The source is already gone — for cleanup purposes that counts as success. */
function isAlreadyGone(err: unknown): boolean {
  const status = statusOf(err)
  return status === 404 || status === 410
}

/**
 * Server refuses a second copy of this UID while the first still exists.
 *
 * 409 is the RFC 4791 §5.3.2.1 response for a duplicate UID, but some
 * servers (iCloud, Google) express the same <C:no-uid-conflict/> precondition
 * through a 403. Cyrus/Fastmail instead enforces RFC 6638 §3.2.4.1 for
 * scheduling objects and returns a 403 carrying
 * <C:unique-scheduling-object-resource/>. A bare 403 is far more likely to
 * mean "permission denied" — a read-only or shared destination — and treating
 * that as a UID conflict would DELETE the source event for no benefit, losing
 * data. So 403 counts only when the response body actually carries a
 * duplicate-UID precondition; otherwise the move aborts with the source
 * untouched.
 */
function isUidConflict(err: unknown): boolean {
  const status = statusOf(err)
  if (status === 409) return true
  if (status !== 403) return false
  const maybe = err as { body?: unknown }
  return (
    typeof maybe.body === 'string' &&
    /no-uid-conflict|unique-scheduling-object/i.test(maybe.body)
  )
}

/**
 * Move an event or an entire recurrence group to another collection.
 *
 * Order matters and is not negotiable: the destination is written FIRST. If that
 * fails the source is untouched, so a duplicate is impossible and the caller can
 * simply retry the whole move. Only once the destination is safe do we remove
 * the source, and a failure there is reported rather than thrown — losing the
 * cleanup is recoverable, losing the event is not.
 */
export async function moveEventGroup(
  events: CalendarEvent[],
  ctx: MoveContext
): Promise<MoveResult> {
  const memberIds = events.map((e) => e.id)

  // Same-account move on a backend that can relocate a resource in place (JMAP):
  // one atomic update, no duplicate UID, no window where the event is lost.
  if (
    ctx.sourceEngine &&
    ctx.sourceHref &&
    ctx.targetEngine.supportsAtomicMove &&
    ctx.targetEngine.sharesBackendWith(ctx.sourceEngine)
  ) {
    const moved = await ctx.targetEngine.moveGroupFrom(events, ctx.sourceHref, ctx.sourceEtag ?? '')
    return { ...moved, sourceDeleted: true, memberIds }
  }

  let written: { url: string; etag: string }
  try {
    written = await ctx.targetEngine.putEventGroup(events)
  } catch (err) {
    // Some servers (iCloud, Google) reject a second resource with the same UID
    // while the original still exists. The only way through is to remove the
    // source first, which means a failure after this point loses the event —
    // hence the distinct error type so the caller re-creates rather than
    // re-moves.
    if (!isUidConflict(err) || !ctx.sourceEngine || !ctx.sourceHref) throw err

    await ctx.sourceEngine.deleteEvent(ctx.sourceHref, ctx.sourceEtag ?? '')
    try {
      written = await ctx.targetEngine.putEventGroup(events)
    } catch (retryErr) {
      throw new MoveLostSourceError(events, retryErr)
    }
    return { ...written, sourceDeleted: true, memberIds }
  }

  // Nothing to clean up: the event had no CalDAV resource to begin with.
  // `sourceDeleted` means "no source resource remains", so this is true.
  if (!ctx.sourceEngine || !ctx.sourceHref) {
    return { ...written, sourceDeleted: true, memberIds }
  }

  try {
    await ctx.sourceEngine.deleteEvent(ctx.sourceHref, ctx.sourceEtag ?? '')
    return { ...written, sourceDeleted: true, memberIds }
  } catch (err) {
    if (isAlreadyGone(err)) return { ...written, sourceDeleted: true, memberIds }
    // Never throw once the destination write has landed.
    return { ...written, sourceDeleted: false, memberIds }
  }
}
