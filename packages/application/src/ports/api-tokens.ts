import type { AgentScope } from '@app/domain'
import type { AgentRevokeReason } from './agent-connections.js'

// Personal tokens (plan 10 Task M9, spec agenti e MCP §7 and §8.3). Every method but the lookup
// by hash takes the agency, or the person in their own scope, and filters by it in SQL as well:
// row level security is the second barrier.

export interface ApiTokenRecord {
  id: string
  organizationId: string
  userId: string
  name: string
  scopes: AgentScope[]
  expiresAt: Date | null
  createdAt: Date
  lastUsedAt: Date | null
  lastIp: string | null
  revokedAt: Date | null
  revokedReason: AgentRevokeReason | null
}

export interface NewApiToken {
  id: string
  organizationId: string
  userId: string
  name: string
  tokenHash: Buffer
  scopes: AgentScope[]
  expiresAt: Date | null
}

/**
 * Whose tokens: one person's in an agency (in its scope), an agency's, or one person's in every
 * agency (in the person's own scope, where row level security shows only theirs).
 */
export type ApiTokenFilter =
  { organizationId: string; userId?: string } | { organizationId?: undefined; userId: string }

export interface ApiTokenEnd {
  at: Date
  /** the person who revoked it; null when the system did (a password change, a lock) */
  by: string | null
  reason: AgentRevokeReason
}

export interface ApiTokensRepository {
  /** The token of a hash, whatever its state: only in the system scope (`resolveApiToken`). */
  findByHash(tokenHash: Buffer): Promise<ApiTokenRecord | null>
  findById(organizationId: string, id: string): Promise<ApiTokenRecord | null>
  create(token: NewApiToken): Promise<void>
  /** Not revoked, newest first; with `now`, not expired either (null: expired ones too). */
  listActive(filter: ApiTokenFilter, now: Date | null): Promise<ApiTokenRecord[]>
  /** When and from where it was last used («ultimo uso»). */
  touch(organizationId: string, id: string, use: { at: Date; ip: string | null }): Promise<void>
  /** Ends the tokens not yet revoked that the filter names; answers the ones ended. */
  revokeAll(filter: ApiTokenFilter & { id?: string }, end: ApiTokenEnd): Promise<ApiTokenRecord[]>
}
