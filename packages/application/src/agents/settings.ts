import {
  can,
  checkAgentSettings,
  DomainError,
  hasRecentReauth,
  scopesUpTo,
  storedAgentSettings,
  type AgentSettings,
  type OrgActor,
} from '@app/domain'
import type { AuthSessionInfo } from '../ports/auth.js'
import { auditOrigin, type RequestContext } from '../request-context.js'
import type { AgentsDeps } from './agents-deps.js'
import { endAgentConnections, endApiTokens } from './end-connections.js'

// The agency's rules for the agents (plan 10 Task M2, D-132 point 7): on or off, the most they
// may be given, how many posts they may schedule in a day. The Owner chooses, the Admin reads.

const notFound = () => new DomainError('NOT_FOUND', 'Agenzia non trovata')

export async function getAgentSettings(
  deps: Pick<AgentsDeps, 'uow'>,
  actor: OrgActor,
): Promise<AgentSettings> {
  const { organizationId } = actor
  if (!can(actor, 'organization.settings.view', { organizationId }))
    throw new DomainError('FORBIDDEN', 'Non hai i permessi per vedere le impostazioni')
  const organization = await deps.uow.run({ organizationId, userId: actor.userId }, (tx) =>
    tx.organizations.findById(organizationId),
  )
  if (!organization) throw notFound()
  return storedAgentSettings(organization.settings)
}

const PROBLEMS = {
  enabled: 'Valore non valido',
  maxScope: 'Scegli uno dei permessi dell’elenco',
  dailyPostLimit: 'Scrivi un numero da 1 a 1000',
} as const

const cannotManage = () =>
  new DomainError('FORBIDDEN', 'Solo l’Owner può cambiare le regole degli agenti')

/**
 * Only the Owner, with a recent reauth. Turning the agents off ends every connection of the
 * agency; lowering the ceiling ends those that hold more than it allows (their tokens carry the
 * old permissions): the person connects again from the chat.
 */
export async function updateAgentSettings(
  deps: Pick<AgentsDeps, 'uow' | 'clock'>,
  actor: OrgActor,
  session: AuthSessionInfo,
  input: { enabled: unknown; maxScope: unknown; dailyPostLimit: unknown },
  request: RequestContext,
): Promise<AgentSettings> {
  if (session.userId !== actor.userId)
    throw new DomainError('UNAUTHENTICATED', 'Sessione scaduta: accedi di nuovo')
  const { organizationId, userId } = actor
  if (!can(actor, 'organization.settings.manage', { organizationId })) throw cannotManage()
  const checked = checkAgentSettings(input)
  if (!checked.ok)
    throw new DomainError('VALIDATION', PROBLEMS[checked.field], { field: checked.field })
  const now = deps.clock.now()
  if (!hasRecentReauth(session.reauthenticatedAt, now))
    throw new DomainError('REAUTH_REQUIRED', 'Conferma la tua identità per continuare')
  const next = checked.value

  return deps.uow.run({ organizationId, userId }, async (tx) => {
    // the role is read again: a change since the actor was resolved must not pass
    const membership = await tx.orgMembers.find(organizationId, userId)
    if (
      membership?.status !== 'active' ||
      !can({ ...actor, orgRole: membership.role }, 'organization.settings.manage', {
        organizationId,
      })
    )
      throw cannotManage()
    const organization = await tx.organizations.findByIdForUpdate(organizationId)
    if (!organization) throw notFound()
    if (organization.status !== 'active')
      throw new DomainError('ORGANIZATION_SUSPENDED', 'Questa agenzia è sospesa')
    const current = storedAgentSettings(organization.settings)
    const fields = (['enabled', 'maxScope', 'dailyPostLimit'] as const).filter(
      (f) => current[f] !== next[f],
    )
    if (fields.length === 0) return current

    await tx.organizations.update(organizationId, { settings: { agents: next } })
    await tx.audit.record({
      organizationId,
      actorId: userId,
      ...auditOrigin(request),
      action: 'organization.agents_changed',
      entity: 'organization',
      entityId: organizationId,
      workspaceId: null,
      data: Object.fromEntries(fields.map((f) => [f, { from: current[f], to: next[f] }])),
    })
    const end = { actorId: userId, at: now, origin: auditOrigin(request) }
    if (!next.enabled)
      await endAgentConnections(tx, { ...end, filter: { organizationId }, reason: 'agents_off' })
    else if (next.maxScope !== current.maxScope) {
      const allowed = scopesUpTo(next.maxScope)
      for (const c of await tx.agentConnections.listActive({ organizationId }))
        if (c.scopes.some((s) => !allowed.includes(s)))
          await endAgentConnections(tx, {
            ...end,
            filter: { organizationId, userId: c.userId, clientId: c.clientId },
            reason: 'scopes_reduced',
          })
      for (const t of await tx.apiTokens.listActive({ organizationId }, null))
        if (t.scopes.some((s) => !allowed.includes(s)))
          await endApiTokens(tx, {
            ...end,
            filter: { organizationId, id: t.id },
            reason: 'scopes_reduced',
          })
    }
    return next
  })
}
