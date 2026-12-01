import {
  apiTokenClientId,
  enabledModules,
  mcpToolsOf,
  MODULES,
  resolveApiToken,
  startAgentCall,
  startApiTokenCall,
  type AgentCall,
  type AgentTokenVerifier,
  type TokenService,
  type Logger,
  type McpServices,
  type McpTool,
  type ModuleDefinition,
} from '@app/application'
import { looksLikeApiToken, OAUTH_SCOPES } from '@app/domain'
import {
  bearerAuthChallengeResponse,
  createMcpHandler,
  McpServer,
  OAuthError,
  OAuthErrorCode,
  verifyBearerToken,
  type AuthInfo,
} from '@modelcontextprotocol/server'
import { SERVER_INSTRUCTIONS } from './instructions.js'
import { PROMPTS, registerPrompts } from './prompts.js'
import { registerViews } from './apps/views.js'
import { registerTools, type ToolCallState } from './tools.js'

/**
 * The MCP server of Feedway (plan 10 Task M3, spec agenti e MCP §5): stateless, one server per
 * request (`createMcpHandler` of the SDK v2, the 2026-07-28 protocol and the 2025 clients
 * without sessions). It answers only `/mcp`, the protected resource metadata (RFC 9728) and its
 * health; the authorization server is the web's, on the same public address.
 *
 * Every request carries a bearer token. The token is read back from the authorization server's
 * tables (ADR 027), then the agent's connection decides who acts, in which agency and with which
 * scopes (ADR 026): a connection revoked in the panel stops the next request.
 */

export interface McpAppDeps {
  /** `PUBLIC_URL`: the resource is `<it>/mcp`, the issuer `<it>/api/auth`. */
  publicUrl: URL
  verifier: AgentTokenVerifier
  /** Hashes a personal token (plan 10 Task M9) to find it: `claude -p`, scripts. */
  tokens: Pick<TokenService, 'hash'>
  services: McpServices
  logger: Logger
  /** The modules whose tools are served; all of them unless a test says otherwise. */
  modules?: readonly ModuleDefinition[]
  version: string
}

/** Failed tokens an address may send in a minute: guessing tokens is not worth it. */
/** The SDK's code for a token that is missing, unknown or expired. */
const INVALID_TOKEN: string = OAuthErrorCode.InvalidToken

export const BAD_TOKENS_PER_MINUTE = 20
/** Requests of one connection, tool calls or not; the tools have their own, lower limits. */
export const REQUESTS_PER_MINUTE = 300

class TooManyRequests extends Error {
  constructor(readonly retryAfterMs: number) {
    super('too many requests')
  }
}

const tooMany = (retryAfterMs: number, description: string) =>
  json(
    429,
    { error: 'rate_limited', error_description: description },
    { 'retry-after': String(Math.max(1, Math.ceil(retryAfterMs / 1000))) },
  )
/** A request of an agent is a few kilobytes; files travel by address, never in the body. */
export const MAX_BODY_BYTES = 1024 * 1024

const MCP_PATH = '/mcp'
const METADATA_PATHS: ReadonlySet<string> = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
])

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  })

/** What the verifier hands to the server of the request. */
interface CallInfo extends ToolCallState {
  kind: 'call'
}

export function createMcpApp(deps: McpAppDeps) {
  const origin = deps.publicUrl.origin
  const resource = `${origin}${MCP_PATH}`
  const resourceMetadataUrl = `${origin}/.well-known/oauth-protected-resource${MCP_PATH}`
  const metadata = {
    resource,
    authorization_servers: [`${origin}/api/auth`],
    scopes_supported: [...OAUTH_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Feedway',
  }
  const modules = deps.modules ?? MODULES
  const log = deps.logger.child({ component: 'mcp' })

  const handler = createMcpHandler(
    (ctx) => {
      const server = new McpServer(
        { name: 'feedway', title: 'Feedway', version: deps.version },
        { instructions: SERVER_INSTRUCTIONS },
      )
      const info = ctx.authInfo?.extra?.['feedway'] as CallInfo | undefined
      if (info?.kind === 'call') {
        const tools: readonly McpTool[] = mcpToolsOf(
          enabledModules(info.call.organization.settings, modules),
        )
        registerTools(server, tools, info, { services: deps.services, logger: log })
        registerPrompts(server, PROMPTS, new Set(tools.map((t) => t.name)))
        registerViews(server, tools)
      }
      return server
    },
    {
      maxRequestBodySize: MAX_BODY_BYTES,
      onerror: (error) => {
        log.warn({ err: error }, 'mcp request refused')
      },
    },
  )

  /** The token, then the connection behind it; an `OAuthError` for anything that fails. */
  async function authenticate(request: Request, ip: string | null): Promise<AuthInfo> {
    const seen = { suspended: false }
    const verifier = {
      async verifyAccessToken(token: string): Promise<AuthInfo> {
        if (looksLikeApiToken(token)) return verifyApiToken(token)
        const grant = await deps.verifier.verify(token)
        if (!grant) throw new OAuthError(OAuthErrorCode.InvalidToken, 'The token is not valid')
        // every request of a connection, tools or not, before the reads that rebuild it
        const rate = await deps.services.rateLimiter.hit(
          `mcp-requests:${grant.organizationId}:${grant.userId}:${grant.clientId}`,
          REQUESTS_PER_MINUTE,
          60_000,
        )
        if (!rate.allowed) throw new TooManyRequests(rate.retryAfterMs)
        const started = await startAgentCall(deps.services, { token: grant, ip })
        if (!started.ok) {
          if (started.reason === 'suspended') seen.suspended = true
          throw new OAuthError(OAuthErrorCode.InvalidToken, 'The connection is not active')
        }
        const call: AgentCall = started.call
        const feedway: CallInfo = {
          kind: 'call',
          call,
          tokenScopes: grant.scopes,
          grant: 'oauth',
        }
        return {
          token,
          clientId: grant.clientId,
          scopes: [...call.scopes],
          expiresAt: Math.floor(grant.expiresAt.getTime() / 1000),
          resource: new URL(resource),
          extra: { feedway },
        }
      },
    }
    /**
     * A personal token (plan 10 Task M9): not bound to a resource, so it is told apart by its
     * prefix and checked on its own row; then the same limits and checks as a connection.
     */
    async function verifyApiToken(token: string): Promise<AuthInfo> {
      const found = await resolveApiToken({ ...deps.services, tokens: deps.tokens }, token)
      if (!found) throw new OAuthError(OAuthErrorCode.InvalidToken, 'The token is not valid')
      const rate = await deps.services.rateLimiter.hit(
        `mcp-requests:${found.organizationId}:${found.userId}:${apiTokenClientId(found.id)}`,
        REQUESTS_PER_MINUTE,
        60_000,
      )
      if (!rate.allowed) throw new TooManyRequests(rate.retryAfterMs)
      const started = await startApiTokenCall(deps.services, { token: found, ip, source: 'mcp' })
      if (!started.ok) {
        if (started.reason === 'suspended') seen.suspended = true
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'The token is not active')
      }
      const call: AgentCall = started.call
      const feedway: CallInfo = {
        kind: 'call',
        call,
        tokenScopes: found.scopes,
        grant: 'api_token',
      }
      return {
        token,
        clientId: call.connection.clientId,
        scopes: [...call.scopes],
        ...(found.expiresAt && { expiresAt: Math.floor(found.expiresAt.getTime() / 1000) }),
        resource: new URL(resource),
        extra: { feedway },
      }
    }
    try {
      return await verifyBearerToken(request.headers.get('authorization'), {
        verifier,
        expectedResource: new URL(resource),
        resourceMetadataUrl,
      })
    } catch (error) {
      if (seen.suspended) throw new SuspendedAgency()
      throw error
    }
  }

  async function serveMcp(request: Request, ip: string | null): Promise<Response> {
    let authInfo: AuthInfo
    try {
      authInfo = await authenticate(request, ip)
    } catch (error) {
      if (error instanceof SuspendedAgency)
        return json(403, {
          error: 'access_denied',
          error_description: 'Questa agenzia è sospesa: Feedway non è utilizzabile.',
        })
      if (error instanceof TooManyRequests) return tooMany(error.retryAfterMs, 'Too many requests')
      if (
        error instanceof OAuthError &&
        error.code === INVALID_TOKEN &&
        // a request without a token is how every client discovers the metadata: not a bad token
        request.headers.has('authorization')
      ) {
        // counted only when the token fails: an address over the limit (all of Funnel, if it
        // ever hid the client's) never stops a valid token
        const rate = await deps.services.rateLimiter.hit(
          `mcp-bad-token:${ip ?? 'unknown'}`,
          BAD_TOKENS_PER_MINUTE,
          60_000,
        )
        if (!rate.allowed) return tooMany(rate.retryAfterMs, 'Too many invalid tokens')
      } else if (!(error instanceof OAuthError)) log.error({ err: error }, 'token check failed')
      return bearerAuthChallengeResponse(error, { resourceMetadataUrl })
    }
    return handler.fetch(request, { authInfo })
  }

  return {
    resource,
    /** Serves one request of the public entry; `ip` is the client's, as the proxy saw it. */
    async fetch(request: Request, ip: string | null): Promise<Response> {
      const path = new URL(request.url).pathname
      if (path === MCP_PATH) return serveMcp(request, ip)
      if (METADATA_PATHS.has(path)) {
        if (request.method === 'OPTIONS')
          return new Response(null, {
            status: 204,
            headers: {
              'access-control-allow-origin': '*',
              'access-control-allow-methods': 'GET, OPTIONS',
            },
          })
        if (request.method !== 'GET' && request.method !== 'HEAD')
          return json(405, { error: 'method_not_allowed' }, { allow: 'GET, HEAD, OPTIONS' })
        return json(200, metadata, {
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=3600',
        })
      }
      return json(404, { error: 'not_found' })
    },
    close: () => handler.close(),
  }
}

export type McpApp = ReturnType<typeof createMcpApp>

class SuspendedAgency extends Error {}
