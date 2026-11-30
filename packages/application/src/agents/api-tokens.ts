import {
  API_TOKEN_PREFIX,
  API_TOKENS_PER_PERSON_MAX,
  apiTokenExpiry,
  checkApiTokenInput,
  DomainError,
  hasRecentReauth,
  storedAgentSettings,
  type AgentScope,
} from '@app/domain'
import type { ApiTokenRecord } from '../ports/api-tokens.js'
import type { AuthSessionInfo } from '../ports/auth.js'
import type { Clock } from '../ports/clock.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { TokenService } from '../ports/token-service.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { auditOrigin, type RequestContext } from '../request-context.js'
import { endApiTokens } from './end-connections.js'

// «Il mio account → Agenti e token» (plan 10 Task M9, spec agenti e MCP §8.3): a person makes a
// token for a script or an automation in one of their agencies, with the scopes the agency
// allows. The token is shown once, at its creation; only its hash is kept. It acts as the person
// would in the panel, within its scopes, and ends with the person's agents (a password change,
// «Esci da tutti i dispositivi», the agency turning the agents off).

export interface ApiTokensDeps {
  uow: UnitOfWork
  clock: Clock
  ids: IdGenerator
  tokens: Pick<TokenService, 'generate' | 'hash'>
}

export interface MyApiTokenDto {
  id: string
  name: string
  scopes: AgentScope[]
  organization: { id: string; name: string; slug: string }
  /** ISO 8601 */
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
}

const notFound = () => new DomainError('NOT_FOUND', 'Token non trovato')

const PROBLEMS = {
  name: 'Scrivi un nome di 1–60 caratteri, senza simboli speciali',
  expiresInDays: 'Scegli una delle scadenze dell’elenco',
  READ_REQUIRED: 'Vedere calendario e clienti serve sempre',
  NOT_REQUESTED: 'Permesso sconosciuto',
  ABOVE_MAX: 'L’agenzia non permette questo permesso agli agenti',
  UNKNOWN: 'Permesso sconosciuto',
} as const

const toDto = (t: ApiTokenRecord, agency: { name: string; slug: string }): MyApiTokenDto => ({
  id: t.id,
  name: t.name,
  scopes: t.scopes,
  organization: { id: t.organizationId, name: agency.name, slug: agency.slug },
  createdAt: t.createdAt.toISOString(),
  expiresAt: t.expiresAt?.toISOString() ?? null,
  lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
})

/**
 * A new token for the person in one of their agencies, with a recent confirmation of identity
 * (a credential that works without the browser). Answers the token itself, once.
 */
export async function createApiToken(
  deps: ApiTokensDeps,
  user: { id: string },
  session: AuthSessionInfo,
  input: {
    organizationId: string
    name: string
    scopes: readonly string[]
    expiresInDays: number | null
  },
  request: RequestContext,
): Promise<{ token: string; item: MyApiTokenDto }> {
  const userId = user.id
  const { organizationId } = input
  const now = deps.clock.now()
  return deps.uow.run({ organizationId, userId }, async (tx) => {
    const member = await tx.orgMembers.find(organizationId, userId)
    const organization = await tx.organizations.findById(organizationId)
    // an agency the person is not in looks like one that does not exist
    if (member?.status !== 'active' || !organization)
      throw new DomainError('NOT_FOUND', 'Agenzia non trovata')
    if (organization.status !== 'active')
      throw new DomainError('ORGANIZATION_SUSPENDED', 'Questa agenzia è sospesa')
    const agents = storedAgentSettings(organization.settings)
    if (!agents.enabled)
      throw new DomainError('FORBIDDEN', 'L’agenzia ha spento gli agenti e i token personali', {
        reason: 'agents_off',
      })
    const checked = checkApiTokenInput(input, agents.maxScope)
    if (!checked.ok)
      throw new DomainError(
        'VALIDATION',
        PROBLEMS[checked.field === 'scopes' ? checked.reason : checked.field],
        { field: checked.field },
      )
    if (!hasRecentReauth(session.reauthenticatedAt, now))
      throw new DomainError('REAUTH_REQUIRED', 'Conferma la tua identità per continuare')
    const inUse = await tx.apiTokens.listActive({ organizationId, userId }, now)
    if (inUse.length >= API_TOKENS_PER_PERSON_MAX)
      throw new DomainError(
        'LIMIT_REACHED',
        `Hai già ${String(API_TOKENS_PER_PERSON_MAX)} token in questa agenzia: revocane uno che non usi più`,
      )

    const token = `${API_TOKEN_PREFIX}${deps.tokens.generate().token}`
    const { name, scopes, expiresInDays } = checked.value
    const id = deps.ids.newId()
    const expiresAt = apiTokenExpiry(now, expiresInDays)
    await tx.apiTokens.create({
      id,
      organizationId,
      userId,
      name,
      tokenHash: deps.tokens.hash(token),
      scopes,
      expiresAt,
    })
    await tx.audit.record({
      organizationId,
      actorId: userId,
      ...auditOrigin(request),
      action: 'api_token.created',
      entity: 'api_token',
      entityId: id,
      workspaceId: null,
      data: { name, scopes, expiresAt: expiresAt?.toISOString() ?? null },
    })
    const created = await tx.apiTokens.findById(organizationId, id)
    if (!created) throw new Error('the token just created is missing')
    return { token, item: toDto(created, organization) }
  })
}

/** An agency where the person may make a token: what the form offers for it. */
export interface ApiTokenAgencyDto {
  id: string
  name: string
  slug: string
  /** off: the Owner turned the agents off, and no token works there */
  agentsEnabled: boolean
  /** the most a token may do there */
  maxScope: AgentScope
}

/**
 * The person's tokens in use, in every agency where they still work, and those agencies with
 * what a new token may do in each.
 */
export async function listMyApiTokens(
  deps: Pick<ApiTokensDeps, 'uow' | 'clock'>,
  user: { id: string },
): Promise<{ items: MyApiTokenDto[]; agencies: ApiTokenAgencyDto[] }> {
  const userId = user.id
  const now = deps.clock.now()
  const { members, tokens } = await deps.uow.run({ userId }, async (tx) => ({
    members: (await tx.orgMembers.listForUser(userId)).filter(
      (m) => m.status === 'active' && m.organizationStatus === 'active',
    ),
    tokens: await tx.apiTokens.listActive({ userId }, now),
  }))
  const agencies: ApiTokenAgencyDto[] = []
  // the agency's rules are in its own row, read in its own scope
  for (const m of members) {
    const organization = await deps.uow.run({ organizationId: m.organizationId, userId }, (tx) =>
      tx.organizations.findById(m.organizationId),
    )
    if (!organization) continue
    const rules = storedAgentSettings(organization.settings)
    agencies.push({
      id: m.organizationId,
      name: m.name,
      slug: m.slug,
      agentsEnabled: rules.enabled,
      maxScope: rules.maxScope,
    })
  }
  const byId = new Map(members.map((m) => [m.organizationId, m]))
  return {
    items: tokens.flatMap((t) => {
      const agency = byId.get(t.organizationId)
      return agency ? [toDto(t, agency)] : []
    }),
    agencies,
  }
}

/** «Revoca»: one of the person's own tokens, in whichever agency it is. It stops at once. */
export async function revokeMyApiToken(
  deps: Pick<ApiTokensDeps, 'uow' | 'clock'>,
  user: { id: string },
  tokenId: string,
  request: RequestContext,
): Promise<void> {
  const userId = user.id
  const now = deps.clock.now()
  // expired ones too: revoking one that ran out is harmless
  const found = await deps.uow.run({ userId }, async (tx) =>
    (await tx.apiTokens.listActive({ userId }, null)).find((t) => t.id === tokenId),
  )
  if (!found) throw notFound()
  const { organizationId } = found
  await deps.uow.run({ organizationId, userId }, (tx) =>
    endApiTokens(tx, {
      filter: { organizationId, userId, id: tokenId },
      reason: 'panel',
      actorId: userId,
      at: now,
      origin: auditOrigin(request),
    }),
  )
}
