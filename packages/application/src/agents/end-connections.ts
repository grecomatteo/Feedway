import type {
  AgentConnectionFilter,
  AgentConnectionRecord,
  AgentRevokeReason,
} from '../ports/agent-connections.js'
import type { ApiTokenFilter, ApiTokenRecord } from '../ports/api-tokens.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import type { AuditSource } from '../ports/audit-log.js'
import type { AgentOrigin } from '../request-context.js'

/** Where the ending comes from, as the log writes it: `auditOrigin(request)`, or the system's. */
export interface EndOrigin {
  source: AuditSource
  ip: string | null
  agent?: AgentOrigin
}

/**
 * Ends the agents' connections the filter names, in the caller's transaction: the rows the panel
 * shows, and the consents and tokens of the authorization server with them, so a connection
 * never ends while its tokens still work (spec agenti e MCP §8.2, F0 point 2). One entry in the
 * activity log for each connection ended. Repeatable: nothing in use, nothing recorded.
 *
 * `actorId`: who ended them (the person, an administrator); the person whose connection it was
 * when the system did it for them (a lock, a password change).
 */
export async function endAgentConnections(
  tx: Tx,
  input: {
    filter: AgentConnectionFilter
    reason: AgentRevokeReason
    actorId: string | null
    at: Date
    origin: EndOrigin
  },
): Promise<AgentConnectionRecord[]> {
  const { filter, reason, actorId, at, origin } = input
  const ended = await tx.agentConnections.revokeAll(filter, { at, by: actorId, reason })
  await tx.agentGrants.revoke(filter)
  // a person's personal tokens end with their agents (plan 10 Task M9); one client is not a token
  if (filter.clientId === undefined) await endApiTokens(tx, { filter, reason, actorId, at, origin })
  for (const connection of ended)
    await tx.audit.record({
      organizationId: connection.organizationId,
      actorId: actorId ?? connection.userId,
      ...origin,
      action: 'agent.revoked',
      entity: 'agent_connection',
      entityId: connection.id,
      workspaceId: null,
      data: { client: connection.clientName, userId: connection.userId, reason },
    })
  return ended
}

/**
 * Ends the personal tokens the filter names (plan 10 Task M9), in the caller's transaction, with
 * one entry in the activity log for each token ended. Repeatable.
 */
export async function endApiTokens(
  tx: Tx,
  input: {
    filter: ApiTokenFilter & { id?: string }
    reason: AgentRevokeReason
    actorId: string | null
    at: Date
    origin: EndOrigin
  },
): Promise<ApiTokenRecord[]> {
  const { filter, reason, actorId, at, origin } = input
  const ended = await tx.apiTokens.revokeAll(filter, { at, by: actorId, reason })
  for (const token of ended)
    await tx.audit.record({
      organizationId: token.organizationId,
      actorId: actorId ?? token.userId,
      ...origin,
      action: 'api_token.revoked',
      entity: 'api_token',
      entityId: token.id,
      workspaceId: null,
      data: { name: token.name, userId: token.userId, reason },
    })
  return ended
}

/**
 * Ends every agent of a person, in every agency (a password change, «Esci da tutti i
 * dispositivi», an account deleted): each agency in its own scope, so each writes its own log
 * entries, then whatever grant is left in the person's scope. Repeatable.
 */
export async function endAgentConnectionsOfPerson(
  uow: UnitOfWork,
  input: {
    userId: string
    reason: AgentRevokeReason
    actorId: string | null
    at: Date
    origin: EndOrigin
  },
): Promise<number> {
  const { userId } = input
  const agencies = await uow.run({ userId }, async (tx) => [
    ...new Set([
      ...(await tx.agentConnections.listActive({ userId })).map((c) => c.organizationId),
      ...(await tx.apiTokens.listActive({ userId }, null)).map((t) => t.organizationId),
    ]),
  ])
  let ended = 0
  for (const organizationId of agencies)
    ended += (
      await uow.run({ organizationId, userId }, (tx) =>
        endAgentConnections(tx, { ...input, filter: { organizationId, userId } }),
      )
    ).length
  await uow.run({ userId }, (tx) => tx.agentGrants.revoke({ userId }))
  return ended
}
