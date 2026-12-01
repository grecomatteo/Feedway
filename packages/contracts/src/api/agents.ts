import { z } from 'zod'
import { Id, OrgParams, OrgRole, OrgSlug, Timestamp } from './common.js'
import { defineContract } from './define.js'

// The agents (plan 10 Task M2, spec agenti e MCP): the consent page «Collega un agente», the
// agents in use in an agency and in «Il mio account», and the agency's rules for them.

const AgentScope = z.enum(['read', 'drafts', 'schedule', 'publish'])

/**
 * The signed query the authorization server sent the browser with, as the page found it after
 * `?`. It travels in the body: in a path or a query it would end up in the logs.
 */
const OAuthQuery = z.string().min(1).max(8192)

export const ConsentRequestDto = z.object({
  client: z.object({
    name: z.string(),
    host: z.string(),
    local: z.boolean(),
    /** Claude, ChatGPT or a program on this computer, by where the code goes back to */
    known: z.boolean(),
  }),
  requested: z.array(AgentScope),
  ticked: z.array(AgentScope),
  agencies: z.array(
    z.object({
      id: Id,
      name: z.string(),
      slug: z.string(),
      logoUrl: z.string().nullable(),
      role: OrgRole,
      agentsEnabled: z.boolean(),
      maxScope: AgentScope,
    }),
  ),
  reauthRequired: z.boolean(),
})
export type ConsentRequestDto = z.infer<typeof ConsentRequestDto>

export const readAgentConsentRoute = defineContract({
  method: 'POST',
  path: '/api/v1/agents/consent/read',
  summary:
    'La richiesta di collegamento di un agente: l’app, i permessi chiesti e le agenzie della persona',
  request: { body: z.strictObject({ oauthQuery: OAuthQuery }) },
  response: ConsentRequestDto,
  auth: 'session',
  scope: 'personal',
})

export const answerAgentConsentRoute = defineContract({
  method: 'POST',
  path: '/api/v1/agents/consent',
  summary:
    'Collega l’agente all’agenzia con i permessi scelti, o rifiuta; risponde dove tornare nella chat',
  request: {
    body: z.strictObject({
      oauthQuery: OAuthQuery,
      accept: z.boolean(),
      /** null only with a refusal: a person in no agency can still say no */
      organizationId: Id.nullable(),
      scopes: z.array(z.string().max(20)).max(4),
    }),
  },
  response: z.object({ redirectUrl: z.url() }),
  auth: 'session',
  scope: 'personal',
})

export const AgentConnectionDto = z.object({
  id: Id,
  clientName: z.string(),
  clientHost: z.string(),
  scopes: z.array(AgentScope),
  person: z.object({ id: Id, displayName: z.string() }),
  mine: z.boolean(),
  createdAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
})
export type AgentConnectionDto = z.infer<typeof AgentConnectionDto>

export const AgentSettingsDto = z.object({
  enabled: z.boolean(),
  maxScope: AgentScope,
  dailyPostLimit: z.number().int(),
})
export type AgentSettingsDto = z.infer<typeof AgentSettingsDto>

export const agencyAgentsRoute = defineContract({
  method: 'GET',
  path: '/api/v1/orgs/{org}/agents',
  summary:
    'Gli agenti collegati nell’agenzia (di tutti per chi gestisce gli utenti, altrimenti i propri), le regole e l’indirizzo dell’MCP',
  request: { params: OrgParams },
  response: z.object({
    /** null without a public address: the guide says what is missing */
    mcpUrl: z.url().nullable(),
    /** the agency's rules, for the Owner and the Admin; null for the others */
    settings: AgentSettingsDto.nullable(),
    canManageSettings: z.boolean(),
    seesEveryone: z.boolean(),
    items: z.array(AgentConnectionDto),
  }),
  auth: 'session',
  scope: 'organization',
})

export const revokeAgencyAgentRoute = defineContract({
  method: 'DELETE',
  path: '/api/v1/orgs/{org}/agents/{agentId}',
  summary: 'Scollega un agente: il suo accesso smette di funzionare subito',
  request: { params: z.strictObject({ org: OrgSlug, agentId: Id }) },
  response: z.object({ ok: z.literal(true) }),
  auth: 'session',
  scope: 'organization',
})

export const updateAgentSettingsRoute = defineContract({
  method: 'PATCH',
  path: '/api/v1/orgs/{org}/agents/settings',
  summary:
    'Le regole degli agenti nell’agenzia (solo l’Owner, con la conferma dell’identità): accesi, permesso massimo, post al giorno',
  request: {
    params: OrgParams,
    body: z.strictObject({
      enabled: z.boolean(),
      maxScope: AgentScope,
      dailyPostLimit: z.number().int(),
    }),
  },
  response: AgentSettingsDto,
  auth: 'session',
  scope: 'organization',
})

export const MyAgentConnectionDto = z.object({
  id: Id,
  clientName: z.string(),
  clientHost: z.string(),
  scopes: z.array(AgentScope),
  organization: z.object({ id: Id, name: z.string(), slug: z.string() }),
  createdAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
})
export type MyAgentConnectionDto = z.infer<typeof MyAgentConnectionDto>

export const myAgentsRoute = defineContract({
  method: 'GET',
  path: '/api/v1/me/agents',
  summary: 'I tuoi agenti collegati, in ogni agenzia',
  request: {},
  response: z.object({
    /** null without a public address, as for the agency */
    mcpUrl: z.url().nullable(),
    items: z.array(MyAgentConnectionDto),
  }),
  auth: 'session',
  scope: 'personal',
})

export const revokeMyAgentRoute = defineContract({
  method: 'DELETE',
  path: '/api/v1/me/agents/{agentId}',
  summary: 'Scollega uno dei tuoi agenti',
  request: { params: z.strictObject({ agentId: Id }) },
  response: z.object({ ok: z.literal(true) }),
  auth: 'session',
  scope: 'personal',
})

// Personal tokens (plan 10 Task M9): for scripts and automations, in «Il mio account».

export const ApiTokenDto = z.object({
  id: Id,
  name: z.string(),
  scopes: z.array(AgentScope),
  organization: z.object({ id: Id, name: z.string(), slug: z.string() }),
  createdAt: Timestamp,
  expiresAt: Timestamp.nullable(),
  lastUsedAt: Timestamp.nullable(),
})
export type ApiTokenDto = z.infer<typeof ApiTokenDto>

export const myApiTokensRoute = defineContract({
  method: 'GET',
  path: '/api/v1/me/api-tokens',
  summary:
    'I tuoi token personali in uso, in ogni agenzia (mai il token stesso), e le agenzie dove puoi crearne',
  request: {},
  response: z.object({
    items: z.array(ApiTokenDto),
    agencies: z.array(
      z.object({
        id: Id,
        name: z.string(),
        slug: z.string(),
        agentsEnabled: z.boolean(),
        maxScope: AgentScope,
      }),
    ),
  }),
  auth: 'session',
  scope: 'personal',
})

export const createApiTokenRoute = defineContract({
  method: 'POST',
  path: '/api/v1/me/api-tokens',
  summary:
    'Crea un token personale per un’agenzia, con la conferma dell’identità: il token si vede solo in questa risposta',
  request: {
    body: z.strictObject({
      organizationId: Id,
      name: z.string().max(200),
      scopes: z.array(z.string().max(20)).max(4),
      /** 7, 30, 90 or 365; null: no expiry */
      expiresInDays: z.number().int().nullable(),
    }),
  },
  response: z.object({ token: z.string(), item: ApiTokenDto }),
  auth: 'session',
  scope: 'personal',
})

export const revokeApiTokenRoute = defineContract({
  method: 'DELETE',
  path: '/api/v1/me/api-tokens/{tokenId}',
  summary: 'Revoca uno dei tuoi token personali: smette di funzionare subito',
  request: { params: z.strictObject({ tokenId: Id }) },
  response: z.object({ ok: z.literal(true) }),
  auth: 'session',
  scope: 'personal',
})

export const agentRoutes = [
  readAgentConsentRoute,
  answerAgentConsentRoute,
  agencyAgentsRoute,
  revokeAgencyAgentRoute,
  updateAgentSettingsRoute,
  myAgentsRoute,
  revokeMyAgentRoute,
  myApiTokensRoute,
  createApiTokenRoute,
  revokeApiTokenRoute,
] as const
