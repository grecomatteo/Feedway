import { can, displayName, DomainError, type AgentScope, type OrgActor } from '@app/domain'
import type { AgentConnectionRecord } from '../ports/agent-connections.js'
import type { Tx } from '../ports/tx.js'
import { auditOrigin, type RequestContext } from '../request-context.js'
import type { AgentsDeps } from './agents-deps.js'
import { endAgentConnections } from './end-connections.js'

// «Impostazioni → Agenti collegati» and «Il mio account → Agenti» (plan 10 Task M2): who connected
// which agent, with what permissions, when it was last used; «Revoca» ends it at once.

export interface AgentConnectionDto {
  id: string
  /** «Claude Code», «ChatGPT» */
  clientName: string
  /** «claude.ai», or `localhost` for a program on the person's computer */
  clientHost: string
  scopes: AgentScope[]
  person: { id: string; displayName: string }
  /** whether it is the person asking: their own connection */
  mine: boolean
  /** ISO 8601 */
  createdAt: string
  lastUsedAt: string | null
}

export interface MyAgentConnectionDto extends Omit<AgentConnectionDto, 'person' | 'mine'> {
  organization: { id: string; name: string; slug: string }
}

const notFound = () => new DomainError('NOT_FOUND', 'Collegamento non trovato')

async function withPeople(
  tx: Tx,
  connections: readonly AgentConnectionRecord[],
  me: string,
): Promise<AgentConnectionDto[]> {
  const people = new Map(
    (await tx.users.summaries([...new Set(connections.map((c) => c.userId))])).map((u) => [
      u.id,
      u,
    ]),
  )
  return connections.map((c) => {
    const person = people.get(c.userId)
    return {
      id: c.id,
      clientName: c.clientName,
      clientHost: c.clientHost,
      scopes: c.scopes,
      person: { id: c.userId, displayName: person ? displayName(person) : '' },
      mine: c.userId === me,
      createdAt: c.createdAt.toISOString(),
      lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
    }
  })
}

/**
 * The agents in use in the agency: every person's for who manages the users (Owner, Admin, spec
 * §8.2), only their own for the others.
 */
export async function listAgentConnections(
  deps: Pick<AgentsDeps, 'uow'>,
  actor: OrgActor,
): Promise<AgentConnectionDto[]> {
  const { organizationId, userId } = actor
  const everyone = can(actor, 'users.manage', { organizationId })
  return deps.uow.run({ organizationId, userId }, async (tx) =>
    withPeople(
      tx,
      await tx.agentConnections.listActive(
        everyone ? { organizationId } : { organizationId, userId },
      ),
      userId,
    ),
  )
}

/** «Revoca»: the person's own, or anyone's for who manages the users. */
export async function revokeAgentConnection(
  deps: Pick<AgentsDeps, 'uow' | 'clock'>,
  actor: OrgActor,
  connectionId: string,
  request: RequestContext,
): Promise<void> {
  const { organizationId, userId } = actor
  await deps.uow.run({ organizationId, userId }, async (tx) => {
    const connection = await tx.agentConnections.findById(organizationId, connectionId)
    // someone else's, for who cannot see it, is «not found» like one of another agency
    if (
      !connection ||
      (connection.userId !== userId && !can(actor, 'users.manage', { organizationId }))
    )
      throw notFound()
    if (connection.revokedAt !== null) return
    await endAgentConnections(tx, {
      filter: { organizationId, userId: connection.userId, clientId: connection.clientId },
      reason: 'panel',
      actorId: userId,
      at: deps.clock.now(),
      origin: auditOrigin(request),
    })
  })
}

/** «Il mio account»: the person's agents in every agency where they still work. */
export async function listMyAgentConnections(
  deps: Pick<AgentsDeps, 'uow'>,
  user: { id: string },
): Promise<MyAgentConnectionDto[]> {
  const userId = user.id
  return deps.uow.run({ userId }, async (tx) => {
    const agencies = new Map(
      (await tx.orgMembers.listForUser(userId))
        .filter((m) => m.status === 'active' && m.organizationStatus === 'active')
        .map((m) => [m.organizationId, m]),
    )
    return (await tx.agentConnections.listActive({ userId })).flatMap((c) => {
      const agency = agencies.get(c.organizationId)
      if (!agency) return []
      return [
        {
          id: c.id,
          clientName: c.clientName,
          clientHost: c.clientHost,
          scopes: c.scopes,
          createdAt: c.createdAt.toISOString(),
          lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
          organization: { id: agency.organizationId, name: agency.name, slug: agency.slug },
        },
      ]
    })
  })
}

/** «Revoca» from «Il mio account»: one of the person's own, in whichever agency it is. */
export async function revokeMyAgentConnection(
  deps: Pick<AgentsDeps, 'uow' | 'clock'>,
  user: { id: string },
  connectionId: string,
  request: RequestContext,
): Promise<void> {
  const userId = user.id
  const found = await deps.uow.run({ userId }, async (tx) =>
    (await tx.agentConnections.listActive({ userId })).find((c) => c.id === connectionId),
  )
  if (!found) throw notFound()
  const { organizationId, clientId } = found
  await deps.uow.run({ organizationId, userId }, (tx) =>
    endAgentConnections(tx, {
      filter: { organizationId, userId, clientId },
      reason: 'panel',
      actorId: userId,
      at: deps.clock.now(),
      origin: auditOrigin(request),
    }),
  )
}
