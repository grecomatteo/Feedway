import type { ShareLinkState } from '@app/domain'
import { shareLinkState } from '@app/domain'
import type { Clock } from '../ports/clock.js'
import type { TokenService } from '../ports/token-service.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

// The one read of a link without a scope (plan 10 Task 4, «Isolamento»): a token names a link
// of any agency, so it is looked up in the system scope, and only where the link lives and its
// state come out of it. Everything else is read in the agency's own scope. Listed in the ESLint
// rule on `runAsSystem`.

/**
 * `unavailable`: the client is archived or the agency suspended. The public host answers the
 * same for every state but `active` (plan 10, «Risposta uguale per ciò che non c'è»).
 */
export type ResolvedShareState = ShareLinkState | 'unavailable'

export interface ResolvedShareLink {
  organizationId: string
  workspaceId: string
  linkId: string
  state: ResolvedShareState
}

export interface ResolveShareDeps {
  uow: UnitOfWork
  clock: Clock
  tokens: Pick<TokenService, 'hash'>
}

/**
 * The link of a token, or null for a token no link has. The hash is looked up whatever the
 * form of the token, so a malformed one costs the same as an unknown one.
 */
export async function resolveShareToken(
  deps: ResolveShareDeps,
  token: string,
): Promise<ResolvedShareLink | null> {
  const tokenHash = deps.tokens.hash(token)
  const location = await deps.uow.runAsSystem(
    'public host: share link by token',
    (tx) => tx.shareLinks.findByTokenHash(tokenHash),
    { routine: true },
  )
  if (!location) return null
  const { organizationId, workspaceId } = location
  const state = shareLinkState(location, deps.clock.now())
  const found = { organizationId, workspaceId, linkId: location.id }
  // a revoked or expired link answers after the one lookup, as an unknown token does
  if (state !== 'active') return { ...found, state }
  const available = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const organization = await tx.organizations.findById(organizationId)
    if (organization?.status !== 'active') return false
    const workspace = await tx.workspaces.findById(organizationId, workspaceId)
    return workspace !== null && workspace.archivedAt === null
  })
  return { ...found, state: available ? 'active' : 'unavailable' }
}

/** One more opening of an active link, at most one a minute (not one per picture). */
export async function recordShareView(
  deps: Pick<ResolveShareDeps, 'uow' | 'clock'>,
  link: ResolvedShareLink,
): Promise<void> {
  if (link.state !== 'active') return
  await deps.uow.run({ organizationId: link.organizationId, userId: null }, (tx) =>
    tx.shareLinks.recordView(link.organizationId, link.linkId, deps.clock.now()),
  )
}
