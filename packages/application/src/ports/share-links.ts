import type { ShareLinkOptions } from '@app/domain'

// The client's links (spec §11.10, plan 10 Task 4). Every method but the token's lookup takes
// the agency and filters by it in SQL as well: row level security is the second barrier. The
// lookup by token is the one read without a scope (`sharing/resolve.ts`, system scope).

export interface ShareLinkScope {
  organizationId: string
  workspaceId: string
}

export interface ShareLinkRecord {
  id: string
  organizationId: string
  workspaceId: string
  label: string
  createdBy: string
  /** read field by field with `readShareLinkOptions`: never more than the row says */
  options: ShareLinkOptions
  /** argon2id; null: no password */
  passwordHash: string | null
  /** goes up at every change of the password: the old cookies stop opening the link */
  passwordVersion: number
  expiresAt: Date | null
  revokedAt: Date | null
  lastViewedAt: Date | null
  viewCount: number
  createdAt: Date
  updatedAt: Date
}

export interface NewShareLink {
  id: string
  organizationId: string
  workspaceId: string
  tokenHash: Buffer
  label: string
  createdBy: string
  options: ShareLinkOptions
  passwordHash: string | null
  expiresAt: Date | null
}

/** The fields a change writes; a `passwordHash` given (null removes it) raises the version. */
export interface ShareLinkChange {
  label?: string
  options?: ShareLinkOptions
  expiresAt?: Date | null
  passwordHash?: string | null
}

/** What the lookup by token gives: enough to open the right scope, nothing of the content. */
export interface ShareLinkLocation {
  id: string
  organizationId: string
  workspaceId: string
  expiresAt: Date | null
  revokedAt: Date | null
}

export interface ShareLinksRepository {
  /** Every link of the client, revoked and expired included, newest first. */
  list(scope: ShareLinkScope): Promise<ShareLinkRecord[]>
  /** The links not revoked and not expired at `now`: at most 20 (Scelta 3). */
  countActive(scope: ShareLinkScope, now: Date): Promise<number>
  find(scope: ShareLinkScope, id: string): Promise<ShareLinkRecord | null>
  /** Same, and locks the link until the transaction ends. */
  findForUpdate(scope: ShareLinkScope, id: string): Promise<ShareLinkRecord | null>
  create(link: NewShareLink): Promise<ShareLinkRecord>
  /** false: no such link. */
  update(scope: ShareLinkScope, id: string, change: ShareLinkChange): Promise<boolean>
  /** Revokes a link not yet revoked; false: no such link, or already revoked. */
  revoke(scope: ShareLinkScope, id: string, at: Date): Promise<boolean>
  /** Any agency's link by the token's SHA-256: only in the system scope. */
  findByTokenHash(tokenHash: Buffer): Promise<ShareLinkLocation | null>
  /**
   * One more opening, at most one a minute per link (not one per picture): true if counted.
   */
  recordView(organizationId: string, id: string, now: Date): Promise<boolean>
  /** The links of the agency expired or revoked before `before` (plan 11 Task 3), `limit` at most. */
  purgeEnded(organizationId: string, before: Date, limit: number): Promise<number>
}
