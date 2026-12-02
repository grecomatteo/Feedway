import { DomainError, type OrgActor } from '@app/domain'
import type { UnitOfWork } from '../ports/unit-of-work.js'

const notFound = () => new DomainError('NOT_FOUND', 'Agenzia non trovata')
const suspended = () => new DomainError('ORGANIZATION_SUSPENDED', 'Questa agenzia è sospesa')

/**
 * Who acts inside an agency. Only an active membership counts: a platform administrator who
 * is not a member gets no actor (spec §5.1), and the agency's existence is not revealed.
 */
/**
 * What the request's session already read about the person, in this same request
 * (`resolveSessionUser`): an active person, their active memberships. With it the first read
 * below is not done again; the second, inside the agency, always is.
 */
export interface SessionView {
  platformRole: 'admin' | null
  lastOrganizationSlug: string | null
  organizations: readonly { id: string; slug: string; status: 'active' | 'suspended' }[]
}

export async function resolveOrgActor(
  deps: { uow: UnitOfWork },
  input: { userId: string; organizationSlug: string; session?: SessionView },
): Promise<OrgActor> {
  const { userId, organizationSlug, session } = input
  const found = session
    ? fromSession(session, organizationSlug)
    : await deps.uow.run({ userId }, async (tx) => {
        const user = await tx.users.findById(userId)
        if (!user || user.status !== 'active') return null
        const membership = (await tx.orgMembers.listForUser(userId)).find(
          (m) => m.slug === organizationSlug && m.status === 'active',
        )
        return membership
          ? {
              platformRole: user.platformRole,
              lastOrganizationId: user.lastOrganizationId,
              organizationId: membership.organizationId,
              organizationStatus: membership.organizationStatus,
            }
          : null
      })
  if (!found) throw notFound()
  if (found.organizationStatus !== 'active') throw suspended()

  const { organizationId } = found
  const { orgRole, memberships } = await deps.uow.run({ organizationId, userId }, async (tx) => {
    // read again inside the agency: a membership disabled, a role changed or an agency
    // suspended since the first read must not leak into the actor
    const current = await tx.orgMembers.findWithRoles(organizationId, userId)
    if (current?.status !== 'active') throw notFound()
    const organization = await tx.organizations.findById(organizationId)
    if (!organization) throw notFound()
    if (organization.status !== 'active') throw suspended()
    if (found.lastOrganizationId !== organizationId)
      await tx.users.setLastOrganization(userId, organizationId)
    return { orgRole: current.role, memberships: current.workspaceRoles }
  })
  return {
    userId,
    platformRole: found.platformRole,
    organizationId,
    orgRole,
    memberships,
  }
}

/** The membership of the session; the last agency known by its slug, as the session has it. */
function fromSession(session: SessionView, organizationSlug: string) {
  const membership = session.organizations.find((m) => m.slug === organizationSlug)
  if (!membership) return null
  const last = session.organizations.find((m) => m.slug === session.lastOrganizationSlug)
  return {
    platformRole: session.platformRole,
    lastOrganizationId: last?.id ?? null,
    organizationId: membership.id,
    organizationStatus: membership.status,
  }
}
