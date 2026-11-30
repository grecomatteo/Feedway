import type { AgentScope } from '@app/domain'

// The agents connected to an agency (plan 10 Task M2, spec agenti e MCP §7). Every method takes
// the agency and filters by it in SQL as well: row level security is the second barrier.

/** Why a connection ended; the activity log and the panel say it in words. */
export const AGENT_REVOKE_REASONS = [
  'panel',
  'password_changed',
  'signed_out_everywhere',
  'security_lock',
  'member_disabled',
  'member_removed',
  'account_deleted',
  'agents_off',
  'scopes_reduced',
] as const
export type AgentRevokeReason = (typeof AGENT_REVOKE_REASONS)[number]

export interface AgentConnectionRecord {
  id: string
  organizationId: string
  userId: string
  clientId: string
  clientName: string
  clientHost: string
  scopes: AgentScope[]
  createdAt: Date
  updatedAt: Date
  lastUsedAt: Date | null
  lastIp: string | null
  revokedAt: Date | null
  revokedReason: AgentRevokeReason | null
}

export interface NewAgentConnection {
  id: string
  organizationId: string
  userId: string
  clientId: string
  clientName: string
  clientHost: string
  scopes: AgentScope[]
}

/**
 * Whose connections: an agency's (in its scope), one person's in an agency, or one person's in
 * every agency (in the person's own scope, where row level security shows only theirs).
 */
export type AgentConnectionFilter = (
  { organizationId: string; userId?: string } | { organizationId?: undefined; userId: string }
) & { clientId?: string }

export interface AgentConnectionEnd {
  at: Date
  /** the person who revoked it; null when the system did (a password change, a lock) */
  by: string | null
  reason: AgentRevokeReason
}

export interface AgentConnectionsRepository {
  /** The connection in use for this client, person and agency, locked; null if none. */
  findActiveForUpdate(
    organizationId: string,
    userId: string,
    clientId: string,
  ): Promise<AgentConnectionRecord | null>
  /** The connection in use for this client, person and agency, without a lock: every call. */
  findActive(
    organizationId: string,
    userId: string,
    clientId: string,
  ): Promise<AgentConnectionRecord | null>
  /** When and from where it was last used (the panel's «ultimo uso»). */
  touch(organizationId: string, id: string, use: { at: Date; ip: string | null }): Promise<void>
  findById(organizationId: string, id: string): Promise<AgentConnectionRecord | null>
  create(connection: NewAgentConnection): Promise<void>
  /** A new consent of a connection still in use: name, address and scopes as given now. */
  update(
    organizationId: string,
    id: string,
    change: { clientName: string; clientHost: string; scopes: AgentScope[] },
  ): Promise<void>
  /** In use only, the most recent first. */
  listActive(filter: AgentConnectionFilter): Promise<AgentConnectionRecord[]>
  /** Ends one; false if it was not in use. */
  revoke(organizationId: string, id: string, end: AgentConnectionEnd): Promise<boolean>
  /** Ends every one in use that the filter names; answers those ended. */
  revokeAll(
    filter: AgentConnectionFilter,
    end: AgentConnectionEnd,
  ): Promise<AgentConnectionRecord[]>
}

/**
 * The grants of the authorization server (consents, refresh and access tokens), in its own
 * tables, outside row level security like the sessions. Revoked in the same transaction as the
 * connection, so a connection never ends while its tokens still work.
 */
export interface AgentGrantsRepository {
  /**
   * Removes the consents and revokes the tokens of an agency, of a person (in an agency or in
   * all), or of one client of theirs; answers how many tokens stopped working.
   */
  revoke(filter: AgentConnectionFilter): Promise<number>
}
