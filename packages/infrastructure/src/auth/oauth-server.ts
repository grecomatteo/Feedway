import { timingSafeEqual } from 'node:crypto'
import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import {
  oauthProvider,
  oauthProviderAuthServerMetadata,
  type ClientMetadataResourceFetch,
} from '@better-auth/oauth-provider'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { makeSignature } from 'better-auth/crypto'
import { and, eq } from 'drizzle-orm'
import {
  AGENT_SCOPES,
  isKnownAgentRedirectUri,
  OAUTH_SCOPES,
  SESSION_IDLE_MS,
  type AgentScope,
} from '@app/domain'
import type {
  AgentAuthorizationRequest,
  AgentAuthorizationServer,
  IdGenerator,
  Logger,
  RateLimiter,
} from '@app/application'
import type { Db } from '../db/client.js'
import * as schema from '../db/identity/schema.js'
import { COOKIE_NAMES } from './cookie-names.js'
import { libraryLog } from './library-log.js'
import { oneAtATime } from './one-at-a-time.js'
import { enforceIpLimit } from './rate-limits.js'

/**
 * The OAuth 2.1 authorization server of the agents (plan 10 Task M2, ADR 026): a Better Auth
 * instance of its own, on the public address (`PUBLIC_URL`), with the OAuth 2.1 Provider and
 * CIMD plugins. It shares the database, the secret and the session cookie with the panel's, so
 * it recognizes a person signed in there, but serves only the OAuth endpoints: sign-in, consent
 * and the agency choice stay on the panel («Collega un agente»), behind Tailscale.
 *
 * Why apart from the panel's instance: the issuer must be an address Claude's and ChatGPT's
 * servers reach (they read its metadata and call its token endpoint), and `iss` in every answer
 * must match it; the panel's address is inside Tailscale.
 */

export interface OAuthServerConfig {
  /** The public address (`PUBLIC_URL`): the issuer is `<it>/api/auth`, the resource `<it>/mcp`. */
  publicUrl: string
  panelUrl: string
  secret: string
  secrets: { version: number; value: string }[]
}

export interface OAuthServerDeps {
  db: Db
  config: OAuthServerConfig
  ids: IdGenerator
  rateLimiter: RateLimiter
  logger: Logger
  /** Tests give a transport of their own; production the plugin's (resolve once, no redirects). */
  fetchClientMetadata?: ClientMetadataResourceFetch
}

/** The page where the person signs in, chooses the agency and the permissions. */
export const CONNECT_AGENT_PAGE = '/agenti/collega'

/**
 * Endpoints of this instance reachable over HTTP, all on the public address: only what the chats'
 * servers call. No introspection: `apps/mcp` reads the tokens from the tables (ADR 027).
 */
export const OAUTH_HTTP_PATHS: ReadonlySet<string> = new Set([
  '/oauth2/authorize',
  '/oauth2/token',
  '/oauth2/register',
  '/oauth2/revoke',
])

/** Metadata fields of the introspection, an endpoint this server does not serve over HTTP. */
const UNSERVED_METADATA = [
  'introspection_endpoint',
  'introspection_endpoint_auth_methods_supported',
  'introspection_endpoint_auth_signing_alg_values_supported',
]

const METADATA_PATH = '/.well-known/oauth-authorization-server'

const ACCESS_TOKEN_SECONDS = 3600
const REFRESH_TOKEN_SECONDS = 30 * 86_400

const SIGNED_QUERY_HIDDEN = ['sig', 'exp', 'ba_iat', 'ba_pl', 'ba_param']

function oauthBeforeHook(deps: Pick<OAuthServerDeps, 'rateLimiter'>) {
  return createAuthMiddleware(async (ctx) => {
    if (!ctx.request) return // our own calls (consent from the panel) are checked by the use cases
    const path = ctx.path
    // the metadata (RFC 8414), read through `oauthServerMetadata`
    if (path === METADATA_PATH && ctx.request.method === 'GET') return
    if (!OAUTH_HTTP_PATHS.has(path)) throw new APIError('NOT_FOUND', { message: 'Non trovato' })
    await enforceIpLimit(
      deps.rateLimiter,
      path,
      ctx.request.headers.get('x-app-client-ip') ?? 'unknown',
    )
    if (path !== '/oauth2/register') return
    // Dynamic registration only for the chats we know (spec §8.7, F0 point 1): the library checks
    // the address at the authorization, not at the registration
    const uris = (ctx.body as Record<string, unknown> | undefined)?.['redirect_uris']
    if (
      !Array.isArray(uris) ||
      uris.length === 0 ||
      !uris.every((u) => typeof u === 'string' && isKnownAgentRedirectUri(u))
    )
      throw new APIError('BAD_REQUEST', {
        error: 'invalid_redirect_uri',
        error_description: 'redirect_uris must be on a known agent host',
      })
  })
}

export function createOAuthServer(deps: OAuthServerDeps) {
  const publicOrigin = new URL(deps.config.publicUrl).origin
  const resource = `${publicOrigin}/mcp`
  const consentPage = new URL(CONNECT_AGENT_PAGE, deps.config.panelUrl).toString()
  return betterAuth({
    appName: 'Feedway',
    baseURL: publicOrigin,
    basePath: '/api/auth',
    secret: deps.config.secret,
    secrets: deps.config.secrets,
    trustedOrigins: [new URL(deps.config.panelUrl).origin],
    telemetry: { enabled: false },
    logger: { level: 'warn', log: libraryLog(deps.logger) },
    database: drizzleAdapter(deps.db, { provider: 'pg', usePlural: true, schema }),
    advanced: {
      useSecureCookies: false,
      cookies: { ...COOKIE_NAMES },
      defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: 'lax', path: '/' },
      ipAddress: { ipAddressHeaders: ['x-app-client-ip'] },
      database: { generateId: () => deps.ids.newId() },
    },
    rateLimit: { enabled: false },
    // No sign-in here: the session is the panel's, read from its cookie
    emailAndPassword: { enabled: false },
    session: {
      expiresIn: SESSION_IDLE_MS / 1000,
      updateAge: 300,
      freshAge: 0,
      cookieCache: { enabled: false },
      additionalFields: {
        authMethod: { type: 'string', defaultValue: 'password', input: false },
        reauthenticatedAt: { type: 'date', required: false, input: false },
        agentOrganizationId: { type: 'string', required: false, input: false },
      },
    },
    plugins: [
      oauthProvider({
        loginPage: consentPage,
        consentPage,
        // the agency is chosen on the consent page itself: the session carries it only while
        // the consent is given, so every consent and every token belongs to one agency
        postLogin: {
          page: consentPage,
          shouldRedirect: () => false,
          consentReferenceId: ({ session }) => {
            const agency = (session as { agentOrganizationId?: unknown }).agentOrganizationId
            return typeof agency === 'string' && agency !== '' ? agency : undefined
          },
        },
        disableJwtPlugin: true,
        storeTokens: 'hashed',
        scopes: [...OAUTH_SCOPES],
        advertisedMetadata: { scopes_supported: [...OAUTH_SCOPES] },
        // no `client_credentials`: a token without a person or an agency is of no use to `/mcp`
        grantTypes: ['authorization_code', 'refresh_token'],
        accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
        m2mAccessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
        refreshTokenExpiresIn: REFRESH_TOKEN_SECONDS,
        resources: [{ identifier: resource, name: 'Feedway MCP' }],
        resourceSeedMode: 'overwrite',
        clientRegistrationDefaultResources: [resource],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultScopes: [...OAUTH_SCOPES],
        clientRegistrationDefaultApplicationType: 'infer',
        // the agency travels in every token and comes out of the introspection
        customAccessTokenClaims: ({ referenceId }) => ({ org: referenceId ?? null }),
      }),
      cimd({
        fetchClientMetadataResource: deps.fetchClientMetadata ?? fetchClientMetadataResource,
        metadataProfile: 'mcp-2026-07-28',
      }),
    ],
    hooks: { before: oauthBeforeHook(deps) },
  })
}

export type OAuthServerInstance = ReturnType<typeof createOAuthServer>

/** RFC 8414 metadata of the issuer, for `/.well-known/oauth-authorization-server[/api/auth]`. */
export function oauthServerMetadata(
  auth: OAuthServerInstance,
): (request: Request) => Promise<Response> {
  const metadata: (request: Request) => Promise<Response> = oauthProviderAuthServerMetadata(
    auth as never,
  )
  return async (request) => {
    const answer = await metadata(request)
    if (!answer.ok) return answer
    const body = (await answer.json()) as Record<string, unknown>
    for (const field of UNSERVED_METADATA) Reflect.deleteProperty(body, field)
    const headers = new Headers(answer.headers)
    headers.delete('content-length')
    return new Response(JSON.stringify(body), { status: answer.status, headers })
  }
}

const oneConsentAtATime = oneAtATime()

const toBase64Url = (value: string) => {
  const url = value.replace(/ /g, '+').replace(/\+/g, '-').replace(/\//g, '_')
  // the padding, without a regular expression that a long run of '=' would slow down
  let end = url.length
  while (end > 0 && url[end - 1] === '=') end--
  return url.slice(0, end)
}

/** The library's own check of a signed query (`verifyOAuthQueryParams`), with its secret. */
async function verifySignedQuery(query: string, secret: string): Promise<boolean> {
  const params = new URLSearchParams(query)
  const sigs = params.getAll('sig')
  const exp = Number(params.get('exp'))
  if (sigs.length !== 1 || !Number.isFinite(exp) || exp * 1000 < Date.now()) return false
  params.delete('sig')
  const sorted = new URLSearchParams(
    [...params.entries()].sort(([ka, va], [kb, vb]) =>
      ka < kb ? -1 : ka > kb ? 1 : va < vb ? -1 : va > vb ? 1 : 0,
    ),
  )
  const expected = Buffer.from(toBase64Url(await makeSignature(sorted.toString(), secret)))
  const given = Buffer.from(toBase64Url(sigs[0] ?? ''))
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Without a public address the agents cannot connect: the consent page says what is missing. */
const AUTHORIZATION_OFF: AgentAuthorizationServer = {
  enabled: false,
  resource: null,
  readRequest: () => Promise.resolve(null),
  consent: () =>
    Promise.reject(new Error('the authorization server is off: PUBLIC_URL is not set')),
}

/** The authorization server behind the application's port; off without one. */
export function oauthAuthorizationServer(
  server: (Pick<OAuthServerDeps, 'db' | 'config'> & { auth: OAuthServerInstance }) | null,
): AgentAuthorizationServer {
  if (!server) return AUTHORIZATION_OFF
  const { db, auth, config } = server
  return {
    enabled: true,
    resource: `${new URL(config.publicUrl).origin}/mcp`,

    async readRequest(oauthQuery) {
      if (!(await verifySignedQuery(oauthQuery, config.secret))) return null
      const params = new URLSearchParams(oauthQuery)
      const clientId = params.get('client_id')
      const redirectUri = params.get('redirect_uri')
      if (!clientId || !redirectUri) return null
      const [client] = await db
        .select({ name: schema.oauthClients.name, disabled: schema.oauthClients.disabled })
        .from(schema.oauthClients)
        .where(eq(schema.oauthClients.clientId, clientId))
      if (!client || client.disabled === true) return null
      const request: AgentAuthorizationRequest = {
        clientId,
        clientName: client.name,
        redirectUri,
        scopes: (params.get('scope') ?? '').split(' ').filter((s) => s !== ''),
        resource: params.get('resource'),
      }
      return request
    },

    async consent(input) {
      const query = new URLSearchParams(input.oauthQuery)
      for (const hidden of SIGNED_QUERY_HIDDEN) query.delete(hidden)
      const asked = (query.get('scope') ?? '').split(' ')
      const scope = [
        ...AGENT_SCOPES.filter((s: AgentScope) => input.scopes.includes(s)),
        ...(asked.includes('offline_access') ? ['offline_access'] : []),
      ].join(' ')
      const session = and(
        eq(schema.sessions.id, input.sessionId),
        eq(schema.sessions.userId, input.userId),
      )
      // The agency travels on the session row, which every consent of that session shares: two
      // tabs answered at once would hand one's agency to the other's tokens. They go one after the
      // other, in this process (the web is one process: ADR 026). Waiting here takes no database
      // connection, where a lock in Postgres would hold one per tab.
      return oneConsentAtATime(input.sessionId, async () => {
        await db
          .update(schema.sessions)
          .set({ agentOrganizationId: input.organizationId })
          .where(session)
        try {
          const headers = new Headers(input.headers)
          headers.set('accept', 'application/json')
          const answer = (await auth.api.oauth2Consent({
            headers,
            body: { accept: input.accept, scope, oauth_query: input.oauthQuery },
          })) as { url?: unknown }
          if (typeof answer.url !== 'string') throw new Error('consent without a redirect')
          return { redirectUrl: answer.url }
        } finally {
          await db.update(schema.sessions).set({ agentOrganizationId: null }).where(session)
        }
      })
    },
  }
}
