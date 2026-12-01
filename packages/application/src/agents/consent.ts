import {
  agentClientName,
  AGENT_SCOPES,
  checkConsentScopes,
  DEFAULT_CONSENT_SCOPES,
  DomainError,
  hasRecentReauth,
  isAgentScope,
  isKnownAgentRedirectUri,
  logoUrl,
  redirectHost,
  storedAgentSettings,
  type AgentScope,
  type OrgRole,
} from '@app/domain'
import type { AgentAuthorizationRequest } from '../ports/agent-authorization.js'
import type { AuthSessionInfo } from '../ports/auth.js'
import type { UserOrganizationRecord } from '../ports/repositories.js'
import type { Tx } from '../ports/tx.js'
import { auditOrigin, type RequestContext } from '../request-context.js'
import type { AgentsDeps } from './agents-deps.js'
import { endAgentConnections } from './end-connections.js'

// «Collega un agente» (plan 10 Task M2, spec agenti e MCP §8.2): the page where a person, signed
// in on the panel, chooses the agency and the permissions an agent gets. The request comes from
// the authorization server as a signed query; nothing in it is trusted before the server reads it.

/** An agency the person can connect an agent to, as the consent page lists it. */
export interface ConsentAgencyDto {
  id: string
  name: string
  slug: string
  logoUrl: string | null
  role: OrgRole
  /** false: the Owner turned the agents off; the page says so and offers nothing */
  agentsEnabled: boolean
  /** the most the Owner allows: a scope above it is shown off and cannot be ticked */
  maxScope: AgentScope
}

export interface ConsentRequestDto {
  client: {
    /** the name it declared if plain text, otherwise its domain («Claude Code», «claude.ai») */
    name: string
    /** where the person is sent back, which a client cannot fake («claude.ai») */
    host: string
    /** a program on this computer (Claude Code): the address is `localhost` */
    local: boolean
    /**
     * Claude, ChatGPT or a program on this computer. Otherwise the client came through its own
     * metadata document (CIMD) from any domain, and its declared name proves nothing: the page
     * warns before the person connects it.
     */
    known: boolean
  }
  /** the agent scopes the client asks for, in order; reading is always among them */
  requested: AgentScope[]
  /** ticked when the page opens: reading, drafts and scheduling if asked, never publishing */
  ticked: AgentScope[]
  agencies: ConsentAgencyDto[]
  /** the session is older than the reauth window: the page asks the password or a passkey */
  reauthRequired: boolean
}

const requestInvalid = () =>
  new DomainError(
    'LINK_INVALID',
    'La richiesta di collegamento non è valida o è scaduta: ricomincia dalla chat',
  )

/** Signed in a moment ago, or confirmed since: no need to ask again (spec §8.2). */
export function consentSessionIsFresh(session: AuthSessionInfo, now: Date): boolean {
  return hasRecentReauth(session.reauthenticatedAt, now) || hasRecentReauth(session.createdAt, now)
}

const isLoopback = (host: string) => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)

async function readRequest(
  deps: Pick<AgentsDeps, 'authorization'>,
  oauthQuery: string,
): Promise<{ request: AgentAuthorizationRequest; requested: AgentScope[] }> {
  if (!deps.authorization.enabled)
    throw new DomainError(
      'CONFLICT',
      'Gli agenti non sono ancora attivi: manca l’indirizzo pubblico di Feedway',
      { reason: 'AGENTS_NOT_CONFIGURED' },
    )
  if (oauthQuery.length === 0 || oauthQuery.length > 8192) throw requestInvalid()
  const request = await deps.authorization.readRequest(oauthQuery)
  // the token is for our `/mcp` only (RFC 8707): a request for something else is not ours
  if (!request || (request.resource !== null && request.resource !== deps.authorization.resource))
    throw requestInvalid()
  const requested = AGENT_SCOPES.filter((s) => request.scopes.includes(s))
  if (!requested.includes('read')) throw requestInvalid()
  return { request, requested }
}

function agencyOf(m: UserOrganizationRecord): ConsentAgencyDto {
  const settings = storedAgentSettings({ agents: m.agents })
  return {
    id: m.organizationId,
    name: m.name,
    slug: m.slug,
    logoUrl: logoUrl(m.slug, m.logoKey),
    role: m.role,
    agentsEnabled: settings.enabled,
    maxScope: settings.maxScope,
  }
}

/** What the consent page shows: the client, the scopes asked, the person's agencies. */
export async function readConsentRequest(
  deps: Pick<AgentsDeps, 'uow' | 'clock' | 'authorization'>,
  session: AuthSessionInfo,
  input: { oauthQuery: string },
): Promise<ConsentRequestDto> {
  const { request, requested } = await readRequest(deps, input.oauthQuery)
  const { userId } = session
  const memberships = await deps.uow.run({ userId }, (tx) => tx.orgMembers.listForUser(userId))
  const agencies = memberships
    .filter((m) => m.status === 'active' && m.organizationStatus === 'active')
    .map(agencyOf)
    .sort((a, b) => a.name.localeCompare(b.name, 'it'))
  const host = redirectHost(request.redirectUri)
  return {
    client: {
      name: agentClientName(request.clientName, request.redirectUri),
      host,
      local: isLoopback(host),
      known: isKnownAgentRedirectUri(request.redirectUri),
    },
    requested,
    ticked: requested.filter((s) => DEFAULT_CONSENT_SCOPES.includes(s)),
    agencies,
    reauthRequired: !consentSessionIsFresh(session, deps.clock.now()),
  }
}

const SCOPE_PROBLEMS = {
  READ_REQUIRED: 'Vedere calendario e clienti serve sempre: senza, l’agente non sa cosa fa',
  NOT_REQUESTED: 'L’agente non ha chiesto questo permesso',
  ABOVE_MAX: 'L’agenzia non permette questo permesso agli agenti',
  UNKNOWN: 'Permesso sconosciuto',
} as const

/**
 * The person's answer. Yes: the connection is written (or updated) with the scopes ticked, the
 * authorization server gives the code with the agency in it, and the activity log says who
 * connected what. No: the client gets `access_denied`. Either way the browser goes back to the
 * client's address the server answers.
 */
export async function answerConsent(
  deps: AgentsDeps,
  session: AuthSessionInfo,
  input: {
    oauthQuery: string
    headers: Headers
    accept: boolean
    /** the agency chosen; null only with a refusal (a person in no agency can still refuse) */
    organizationId: string | null
    scopes: readonly string[]
  },
  request: RequestContext,
): Promise<{ redirectUrl: string }> {
  const { request: asked, requested } = await readRequest(deps, input.oauthQuery)
  const { userId } = session
  const consent = (scopes: readonly string[], accept: boolean, organizationId: string | null) =>
    deps.authorization.consent({
      headers: input.headers,
      sessionId: session.id,
      userId,
      organizationId,
      oauthQuery: input.oauthQuery,
      accept,
      scopes,
    })

  // a refusal ties the session to no agency: nothing is given, so there is nothing to check
  if (!input.accept) return consent([], false, null)

  const now = deps.clock.now()
  if (!consentSessionIsFresh(session, now))
    throw new DomainError('REAUTH_REQUIRED', 'Conferma la tua identità per continuare')
  if (!input.scopes.every(isAgentScope)) throw new DomainError('VALIDATION', SCOPE_PROBLEMS.UNKNOWN)

  const { organizationId } = input
  if (organizationId === null)
    throw new DomainError('VALIDATION', 'Scegli l’agenzia in cui lavora l’agente', {
      field: 'organizationId',
    })
  const clientName = agentClientName(asked.clientName, asked.redirectUri)
  const clientHost = redirectHost(asked.redirectUri)

  /** Read again in the agency's scope: another agency's id is «not found», like the routes. */
  const checkAgency = async (tx: Tx) => {
    const membership = await tx.orgMembers.findForUpdate(organizationId, userId)
    const organization = await tx.organizations.findById(organizationId)
    if (membership?.status !== 'active' || !organization)
      throw new DomainError('NOT_FOUND', 'Agenzia non trovata')
    if (organization.status !== 'active')
      throw new DomainError('ORGANIZATION_SUSPENDED', 'Questa agenzia è sospesa')
    const settings = storedAgentSettings(organization.settings)
    if (!settings.enabled)
      throw new DomainError('FORBIDDEN', 'In questa agenzia gli agenti sono spenti', {
        reason: 'AGENTS_OFF',
      })
    const checked = checkConsentScopes(input.scopes, requested, settings.maxScope)
    if (!checked.ok)
      throw new DomainError('VALIDATION', SCOPE_PROBLEMS[checked.reason], { field: 'scopes' })
    return checked.scopes
  }

  // Fewer permissions than the connection in use: the tokens already given still carry the old
  // ones, so it ends first, on its own. In the same transaction as the consent it would hold the
  // rows of the old consent that the authorization server replaces, from its own connection.
  await deps.uow.run({ organizationId, userId }, async (tx) => {
    const scopes = await checkAgency(tx)
    const current = await tx.agentConnections.findActiveForUpdate(
      organizationId,
      userId,
      asked.clientId,
    )
    if (current?.scopes.some((s) => !scopes.includes(s)))
      await endAgentConnections(tx, {
        filter: { organizationId, userId, clientId: asked.clientId },
        reason: 'scopes_reduced',
        actorId: userId,
        at: now,
        origin: auditOrigin(request),
      })
  })

  return deps.uow.run({ organizationId, userId }, async (tx) => {
    const scopes = await checkAgency(tx)
    const current = await tx.agentConnections.findActiveForUpdate(
      organizationId,
      userId,
      asked.clientId,
    )
    const kept = current && current.scopes.every((s) => scopes.includes(s)) ? current : null
    const connectionId = kept?.id ?? deps.ids.newId()
    if (kept)
      await tx.agentConnections.update(organizationId, kept.id, { clientName, clientHost, scopes })
    else
      await tx.agentConnections.create({
        id: connectionId,
        organizationId,
        userId,
        clientId: asked.clientId,
        clientName,
        clientHost,
        scopes,
      })
    await tx.audit.record({
      organizationId,
      actorId: userId,
      ...auditOrigin(request),
      action: 'agent.connected',
      entity: 'agent_connection',
      entityId: connectionId,
      workspaceId: null,
      data: { client: clientName, host: clientHost, scopes, ...(kept ? { again: true } : {}) },
    })
    // Last, inside the transaction: if the server refuses, the connection is not kept. Its own
    // rows are written apart; a commit failing after it leaves a consent without a connection,
    // which `apps/mcp` refuses (it wants a connection in use).
    return consent(scopes, true, organizationId)
  })
}
