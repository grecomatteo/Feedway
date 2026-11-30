import {
  displayName,
  effectiveAgentScopes,
  scopesUpTo,
  storedAgentSettings,
  storedTimeZone,
  type AgentScope,
} from '@app/domain'
import type { AgentCall } from '../mcp-tool.js'
import type { AgentAccessToken } from '../ports/agent-authorization.js'
import type { ApiTokenRecord } from '../ports/api-tokens.js'
import type { Clock } from '../ports/clock.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import type { RequestSource } from '../request-context.js'

/**
 * Why a call is refused before any tool runs. `not_connected`: the token names a connection that
 * ended (revoked, person disabled or removed, agents turned off), or a person or agency that no
 * longer exists for it; the client signs in again. `suspended`: the agency is suspended.
 */
export type AgentCallRefusal = 'not_connected' | 'suspended'

/** «Ultimo uso» is written at most this often: not one write for every call of a busy agent. */
export const CONNECTION_TOUCH_EVERY_MS = 60_000

type Started = { ok: true; call: AgentCall } | { ok: false; reason: AgentCallRefusal }

const notConnected = { ok: false, reason: 'not_connected' } as const

/**
 * The person and the agency behind a call, as the panel would see them now: an active person,
 * an active member, an active agency with the agents on. Shared by the agents' connections and
 * the personal tokens, so both stop the same way.
 */
async function callBase(
  tx: Tx,
  organizationId: string,
  userId: string,
): Promise<
  | { ok: true; base: Omit<AgentCall, 'connection' | 'scopes' | 'request'> }
  | { ok: false; reason: AgentCallRefusal }
> {
  const user = await tx.users.findById(userId)
  if (user?.status !== 'active') return notConnected
  const member = await tx.orgMembers.find(organizationId, userId)
  if (member?.status !== 'active') return notConnected
  const organization = await tx.organizations.findById(organizationId)
  if (!organization) return notConnected
  if (organization.status !== 'active') return { ok: false, reason: 'suspended' }
  const agents = storedAgentSettings(organization.settings)
  if (!agents.enabled) return notConnected
  return {
    ok: true,
    base: {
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
      maxScope: agents.maxScope,
    },
  }
}

/**
 * The agent behind a verified token, rebuilt from its connection at every call (ADR 026,
 * Conseguenze): the connection decides the scopes, the membership the role, the agency the
 * ceiling. Nothing is cached: a revocation in the panel counts from the next call.
 */
export async function startAgentCall(
  deps: { uow: UnitOfWork; clock: Clock },
  input: { token: AgentAccessToken; ip: string | null },
): Promise<Started> {
  const { organizationId, userId, clientId } = input.token
  const now = deps.clock.now()
  return deps.uow.run({ organizationId, userId }, async (tx): Promise<Started> => {
    const connection = await tx.agentConnections.findActive(organizationId, userId, clientId)
    if (!connection) return notConnected
    const started = await callBase(tx, organizationId, userId)
    if (!started.ok) return started
    const { base } = started

    const lastUsed = connection.lastUsedAt?.getTime() ?? 0
    if (now.getTime() - lastUsed >= CONNECTION_TOUCH_EVERY_MS || connection.lastIp !== input.ip)
      await tx.agentConnections.touch(organizationId, connection.id, { at: now, ip: input.ip })

    const scopes = effectiveAgentScopes(input.token.scopes, connection.scopes, base.maxScope)
    return {
      ok: true,
      call: {
        ...base,
        connection: {
          id: connection.id,
          clientId: connection.clientId,
          clientName: connection.clientName,
        },
        scopes,
        request: {
          ip: input.ip,
          source: 'mcp',
          agent: { via: connection.clientName, connectionId: connection.id },
          scopes,
        },
      },
    }
  })
}

/** The `clientId` a personal token stands for, where a connection's would be. */
export const apiTokenClientId = (tokenId: string): string => `api-token:${tokenId}`

/**
 * A call made with a personal token (plan 10 Task M9), on the REST API (`api`) or on `/mcp`
 * (`mcp`): the same person, agency and checks as an agent's, the token's scopes within the
 * agency's ceiling, and the token's name in the activity log («Matteo, con n8n»). The token
 * must already be active (`resolveApiToken`); it is read again here, in the agency's scope, so a
 * revocation between the two still counts.
 */
export async function startApiTokenCall(
  deps: { uow: UnitOfWork; clock: Clock },
  input: { token: ApiTokenRecord; ip: string | null; source: Exclude<RequestSource, 'panel'> },
): Promise<Started> {
  const { organizationId, userId, id } = input.token
  const now = deps.clock.now()
  return deps.uow.run({ organizationId, userId }, async (tx): Promise<Started> => {
    const token = await tx.apiTokens.findById(organizationId, id)
    if (
      !token ||
      token.userId !== userId ||
      token.revokedAt !== null ||
      (token.expiresAt !== null && token.expiresAt.getTime() <= now.getTime())
    )
      return notConnected
    const started = await callBase(tx, organizationId, userId)
    if (!started.ok) return started
    const { base } = started

    const lastUsed = token.lastUsedAt?.getTime() ?? 0
    if (now.getTime() - lastUsed >= CONNECTION_TOUCH_EVERY_MS || token.lastIp !== input.ip)
      await tx.apiTokens.touch(organizationId, token.id, { at: now, ip: input.ip })

    const allowed = scopesUpTo(base.maxScope)
    const scopes: AgentScope[] = token.scopes.filter((s) => allowed.includes(s))
    return {
      ok: true,
      call: {
        ...base,
        connection: { id: token.id, clientId: apiTokenClientId(token.id), clientName: token.name },
        scopes,
        request: {
          ip: input.ip,
          source: input.source,
          agent: { via: token.name, connectionId: token.id },
          scopes,
        },
      },
    }
  })
}
