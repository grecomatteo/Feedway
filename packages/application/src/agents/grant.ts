import type { AgentScope } from '@app/domain'
import type { Tx } from '../ports/tx.js'

/**
 * The scopes of what an agent's work was started through, as they are now: its connection, or
 * the personal token used on `/mcp` (plan 10 Task M9), whose id stands where a connection's
 * would. Null once it is revoked, or the token expired: what it left behind (an import's rows, an
 * upload link) stops with it.
 */
export async function activeGrantScopes(
  tx: Tx,
  organizationId: string,
  connectionId: string,
  now: Date,
): Promise<readonly AgentScope[] | null> {
  const connection = await tx.agentConnections.findById(organizationId, connectionId)
  if (connection) return connection.revokedAt === null ? connection.scopes : null
  const token = await tx.apiTokens.findById(organizationId, connectionId)
  if (!token || token.revokedAt !== null) return null
  if (token.expiresAt !== null && token.expiresAt.getTime() <= now.getTime()) return null
  return token.scopes
}
