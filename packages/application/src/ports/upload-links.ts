import type { UploadLinkKind } from '@app/domain'

// The links that bring files from an agent (plan 10 Task M5). Every method but the token's
// lookup takes the agency and filters by it in SQL as well: row level security is the second
// barrier. The lookup by token is the one read without a scope (system scope).

export interface UploadLinkFailure {
  /** the file's name as it arrived, or the address's host */
  name: string
  /** Feedway's code: FILE_TOO_LARGE, UNSUPPORTED_FILE_TYPE, DOWNLOAD_FAILED… */
  code: string
  at: string
}

export interface UploadLinkRecord {
  id: string
  organizationId: string
  workspaceId: string
  folderId: string | null
  createdBy: string
  connectionId: string | null
  clientName: string
  kind: UploadLinkKind
  maxFiles: number
  declared: unknown
  mediaIds: string[]
  failures: UploadLinkFailure[]
  expiresAt: Date
  usedAt: Date | null
  createdAt: Date
}

export type NewUploadLink = Omit<
  UploadLinkRecord,
  'mediaIds' | 'failures' | 'usedAt' | 'createdAt'
> & { tokenHash: Buffer | null }

/** What the lookup by token gives: enough to open the right scope. */
export interface UploadLinkLocation {
  id: string
  organizationId: string
  workspaceId: string
}

export interface UploadLinksRepository {
  create(link: NewUploadLink): Promise<UploadLinkRecord>
  /** `forUpdate`: locked until the transaction ends (one file at a time per link). */
  find(
    organizationId: string,
    id: string,
    opts?: { forUpdate?: boolean },
  ): Promise<UploadLinkRecord | null>
  /** Any agency's link by the token's SHA-256: only in the system scope. */
  findByTokenHash(tokenHash: Buffer): Promise<UploadLinkLocation | null>
  /**
   * Takes a link of one file for the request that brings it: false if another took it first or it
   * is already used. A `PUT` is single-use even when its file is then refused.
   */
  claim(organizationId: string, id: string, at: Date): Promise<boolean>
  /** A file arrived; `used` closes a link of one file. */
  recordArrival(
    organizationId: string,
    id: string,
    mediaId: string,
    opts: { used: boolean },
  ): Promise<void>
  /** A file refused; `used` closes a download, which has one try. */
  recordFailure(
    organizationId: string,
    id: string,
    failure: UploadLinkFailure,
    opts: { used: boolean; at: Date },
  ): Promise<void>
  /** The agency's links expired before `before` (plan 11 Task 3), `limit` at most. */
  purgeExpired(organizationId: string, before: Date, limit: number): Promise<number>
}
