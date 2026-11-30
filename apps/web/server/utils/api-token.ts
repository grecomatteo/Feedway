import type { H3Event } from 'h3'
import type { ApiContract } from '@app/contracts'
import { resolveApiToken, startApiTokenCall, type RequestContext } from '@app/application'
import { agentCallLimit, type OrgActor } from '@app/domain'
import { HttpProblem } from './http-errors'

// The REST API with a personal token (plan 10 Task M9, spec agenti e MCP §8.3): `Authorization:
// Bearer fwp_…` instead of the panel's session. A request that carries the header is a token's,
// whatever cookie comes with it: the session is never read for it (middleware 20.session), so
// skipping the CSRF check (middleware 10.csrf) gives a cross-site page nothing to ride on, and a
// browser cannot send the header cross-site without a preflight we never allow.

/** Failed tokens an address may send in a minute, as on `/mcp`. */
export const BAD_API_TOKENS_PER_MINUTE = 20

/**
 * The bearer of the request: undefined without an `Authorization: Bearer` header, '' for a
 * Bearer header without one token (refused as a token that does not exist). Another scheme
 * (`Basic` that a browser adds behind a proxy with a password) is not ours: the request stays the
 * session's, with its CSRF check.
 */
export function bearerOf(event: H3Event): string | undefined {
  const header = getRequestHeader(event, 'authorization')
  if (header === undefined || !/^Bearer(?:\s|$)/i.test(header)) return undefined
  const match = /^Bearer[ ]+(\S+)\s*$/i.exec(header)
  return match?.[1] ?? ''
}

const challenge = (event: H3Event, value: string) => {
  setResponseHeader(event, 'www-authenticate', value)
}

/**
 * The person and agency a token acts for on this route, or the answer that stops it: 401 for a
 * token that is not one (after a limit per address), 403 for a route of the panel only, for a
 * scope the token lacks and for a suspended agency, 404 for another agency's route, 429 past
 * the token's own limit (120 reads or 30 writes a minute, as an agent's).
 */
export async function authorizeApiToken(
  event: H3Event,
  contract: ApiContract,
  bearer: string,
): Promise<{ actor: OrgActor; request: RequestContext }> {
  const deps = useDeps()
  const ip = getRequestHeader(event, 'x-app-client-ip') ?? null
  // an address past its failed tokens is stopped before the database is read
  const badKey = `api-bad-token:${ip ?? 'unknown'}`
  const open = await deps.rateLimiter.peek(badKey, BAD_API_TOKENS_PER_MINUTE, 60_000)
  if (!open.allowed)
    throw new HttpProblem('RATE_LIMITED', {
      retryAfterSeconds: Math.ceil(open.retryAfterMs / 1000),
    })
  const found = await resolveApiToken(deps, bearer)
  if (!found) {
    const rate = await deps.rateLimiter.hit(badKey, BAD_API_TOKENS_PER_MINUTE, 60_000)
    if (!rate.allowed)
      throw new HttpProblem('RATE_LIMITED', {
        retryAfterSeconds: Math.ceil(rate.retryAfterMs / 1000),
      })
    challenge(event, 'Bearer error="invalid_token"')
    throw new HttpProblem('UNAUTHENTICATED', { reason: 'invalid_token' })
  }
  const needed = contract.token
  if (needed === undefined || contract.scope !== 'organization')
    throw new HttpProblem('FORBIDDEN', { reason: 'token_not_allowed' })

  const { limit, windowMs } = agentCallLimit(needed)
  const kind = needed === 'read' ? 'read' : 'write'
  const rate = await deps.rateLimiter.hit(`api-token:${found.id}:${kind}`, limit, windowMs)
  if (!rate.allowed)
    throw new HttpProblem('RATE_LIMITED', {
      retryAfterSeconds: Math.ceil(rate.retryAfterMs / 1000),
    })

  const started = await startApiTokenCall(deps, { token: found, ip, source: 'api' })
  if (!started.ok) {
    if (started.reason === 'suspended') throw new HttpProblem('ORGANIZATION_SUSPENDED')
    challenge(event, 'Bearer error="invalid_token"')
    throw new HttpProblem('UNAUTHENTICATED', { reason: 'invalid_token' })
  }
  const { call } = started
  // a token is for one agency: any other is one that does not exist, as for a person
  if (getRouterParam(event, 'org', { decode: true }) !== call.organization.slug)
    throw new HttpProblem('NOT_FOUND')
  if (!call.scopes.includes(needed)) {
    challenge(event, `Bearer error="insufficient_scope", scope="${needed}"`)
    throw new HttpProblem('FORBIDDEN', { reason: 'insufficient_scope' })
  }
  // a handler that asks for the agency's actor gets the token's, never a session's
  event.context.orgActor = Promise.resolve(call.actor)
  return { actor: call.actor, request: call.request }
}
