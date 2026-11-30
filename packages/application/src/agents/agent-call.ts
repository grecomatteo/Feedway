import { displayName, effectiveAgentScopes, storedAgentSettings, storedTimeZone } from '@app/domain'
import type { AgentCall } from '../mcp-tool.js'
import type { AgentAccessToken } from '../ports/agent-authorization.js'
import type { Clock } from '../ports/clock.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

/**
 * Why a call is refused before any tool runs. `not_connected`: the token names a connection that
 * ended (revoked, person disabled or removed, agents turned off), or a person or agency that no
 * longer exists for it; the client signs in again. `suspended`: the agency is suspended.
 */
export type AgentCallRefusal = 'not_connected' | 'suspended'

/** «Ultimo uso» is written at most this often: not one write for every call of a busy agent. */
export const CONNECTION_TOUCH_EVERY_MS = 60_000

/**
 * The agent behind a verified token, rebuilt from its connection at every call (ADR 026,
 * Conseguenze): the connection decides the scopes, the membership the role, the agency the
 * ceiling. Nothing is cached: a revocation in the panel counts from the next call.
 */
export async function startAgentCall(
  deps: { uow: UnitOfWork; clock: Clock },
  input: { token: AgentAccessToken; ip: string | null },
): Promise<{ ok: true; call: AgentCall } | { ok: false; reason: AgentCallRefusal }> {
  const { organizationId, userId, clientId } = input.token
  const now = deps.clock.now()
  return deps.uow.run({ organizationId, userId }, async (tx) => {
    const notConnected = { ok: false, reason: 'not_connected' } as const
    const connection = await tx.agentConnections.findActive(organizationId, userId, clientId)
    if (!connection) return notConnected
    const user = await tx.users.findById(userId)
    if (user?.status !== 'active') return notConnected
    const member = await tx.orgMembers.find(organizationId, userId)
    if (member?.status !== 'active') return notConnected
    const organization = await tx.organizations.findById(organizationId)
    if (!organization) return notConnected
    if (organization.status !== 'active') return { ok: false, reason: 'suspended' } as const
    const agents = storedAgentSettings(organization.settings)
    if (!agents.enabled) return notConnected

    const lastUsed = connection.lastUsedAt?.getTime() ?? 0
    if (now.getTime() - lastUsed >= CONNECTION_TOUCH_EVERY_MS || connection.lastIp !== input.ip)
      await tx.agentConnections.touch(organizationId, connection.id, { at: now, ip: input.ip })

    const call: AgentCall = {
      actor: {
        userId,
        platformRole: user.platformRole,
        organizationId,
        orgRole: member.role,
        memberships: await tx.workspaceMembers.rolesOf(organizationId, userId),
      },
      person: { id: userId, displayName: displayName(user) },
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        timeZone: storedTimeZone(organization.settings),
        settings: organization.settings,
      },
      connection: {
        id: connection.id,
        clientId: connection.clientId,
        clientName: connection.clientName,
      },
      scopes: effectiveAgentScopes(input.token.scopes, connection.scopes, agents.maxScope),
      maxScope: agents.maxScope,
      request: {
        ip: input.ip,
        source: 'mcp',
        agent: { via: connection.clientName, connectionId: connection.id },
      },
    }
    return { ok: true, call } as const
  })
}
