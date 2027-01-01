/** Fixed codes only. Browser and provider errors can contain the secret endpoint. */
export type PushIssue =
  | 'unsupported'
  | 'davBlocked'
  | 'auth'
  | 'rejected'
  | 'uncertain'
  | 'providerBlocked'
  | 'provider'
  | 'storage'
  | 'stale'

export class PushError extends Error {
  readonly code: PushIssue
  constructor(code: PushIssue) {
    super('WebDAV Push: ' + code)
    this.code = code
  }
}

export const issueOf = (error: unknown, fallback: PushIssue): PushIssue =>
  error instanceof PushError ? error.code : fallback
