import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  answerConsent,
  createAuthEventSink,
  resolveSessionUser,
  type AgentsDeps,
  type Auth,
  type JobQueue,
  type RateLimiter,
  type UnitOfWork,
} from '@app/application'
import type { AgentScope } from '@app/domain'
import { createAuthAdapter } from '../auth/auth-adapter.js'
import { createBetterAuth } from '../auth/better-auth.js'
import { createOAuthServer, oauthAuthorizationServer } from '../auth/oauth-server.js'
import { createPasswordHasher } from '../crypto/password-hasher.js'
import { createSignedTokens } from '../crypto/signed-tokens.js'
import { createDb, type Db } from '../db/client.js'
import { createPgRateLimiter } from '../db/rate-limiter.js'
import { createUnitOfWork } from '../db/unit-of-work.js'
import { createLogger } from '../logging/logger.js'
import { systemClock } from '../system/clock.js'
import { uuidV7Generator } from '../system/id-generator.js'
import { seed } from './seed.js'
import type { TestDatabase } from './test-database.js'

/**
 * Agents connected for real, for the tests of the MCP server (plan 10 Task M3): the panel's
 * Better Auth and the agents' authorization server on the test database, a client registered,
 * the person's consent given through the use case, the code exchanged. What comes out is a real
 * access token, read back as `apps/mcp` reads it.
 */

const PANEL = 'https://pannello.feedway.test'
// low entropy on purpose: a made-up value, not a secret for the leak scanner
const PASSWORD = 'cavallo-batteria-graffetta-lago'
const REDIRECT = 'http://127.0.0.1:43123/callback'

export interface ConnectedAgent {
  organizationId: string
  userId: string
  email: string
  clientId: string
  accessToken: string
  refreshToken: string
}

export interface AgentHarness {
  db: Db
  uow: UnitOfWork
  auth: Auth
  agents: AgentsDeps
  rateLimiter: RateLimiter
  /** `<public>/mcp` */
  resource: string
  /** A person in the agency, with a password, signed in on the panel when connecting. */
  person(
    organizationId: string,
    role: 'owner' | 'admin' | 'member',
  ): Promise<{ id: string; email: string }>
  /** Signs in on the panel and returns the session as the use cases see it. */
  signIn(who: {
    email: string
  }): Promise<{ headers: Headers; session: Awaited<ReturnType<Auth['getSession']>> }>
  /**
   * Connects an agent for a person (a new one in the agency unless given), with these scopes
   * ticked at the consent (reading, drafts and scheduling unless said).
   */
  connect(opts: {
    organizationId: string
    role?: 'owner' | 'admin' | 'member'
    user?: { id: string; email: string }
    scopes?: AgentScope[]
    clientName?: string
  }): Promise<ConnectedAgent>
  /** A new access token from the refresh token, as the client would ask it. */
  refresh(agent: ConnectedAgent): Promise<string>
  close(): Promise<void>
}

export function startAgentHarness(
  tdb: TestDatabase,
  opts: { publicUrl: string },
): Promise<AgentHarness> {
  const handle = createDb(tdb.runtimeUrl, { max: 4, applicationName: 'agent-harness' })
  const db = handle.db
  const logger = createLogger({ service: 'web', level: 'error' })
  const uow = createUnitOfWork({ db, ids: uuidV7Generator, logger })
  const secret = randomBytes(32).toString('hex')
  const secrets = [{ version: 1, value: secret }]
  const rateLimiter = createPgRateLimiter({ db, clock: systemClock })
  const queue: JobQueue = {
    send: () => Promise.resolve(null),
    work: () => Promise.reject(new Error('not used')),
    ping: () => Promise.resolve(),
    stop: () => Promise.resolve(),
  }
  const panel = createBetterAuth({
    db,
    config: { panelUrl: PANEL, productName: 'Feedway', secret, secrets },
    ids: uuidV7Generator,
    clock: systemClock,
    hasher: createPasswordHasher(),
    rateLimiter,
    logger,
    queue,
    events: createAuthEventSink({
      uow,
      queue,
      tokens: createSignedTokens(randomBytes(32)),
      clock: systemClock,
      logger,
    }),
    resolveSessionUser: (session) =>
      resolveSessionUser({ uow, config: { require2fa: 'admins' } }, session),
  })
  const auth = createAuthAdapter(panel, { db, clock: systemClock })
  const config = { publicUrl: opts.publicUrl, panelUrl: PANEL, secret, secrets }
  const oauth = createOAuthServer({ db, config, ids: uuidV7Generator, rateLimiter, logger })
  const agents: AgentsDeps = {
    uow,
    clock: systemClock,
    ids: uuidV7Generator,
    authorization: oauthAuthorizationServer({ db, config, auth: oauth }),
  }
  const origin = new URL(opts.publicUrl).origin
  const resource = `${origin}/mcp`

  let ipSeq = 0
  const nextIp = () => `10.41.${String(Math.floor(++ipSeq / 250))}.${String(ipSeq % 250)}`
  const publicCall = async (
    path: string,
    init: { form?: Record<string, string>; json?: unknown },
  ) => {
    const headers: Record<string, string> = { 'x-app-client-ip': nextIp() }
    let body: string | undefined
    if (init.form) {
      headers['content-type'] = 'application/x-www-form-urlencoded'
      body = new URLSearchParams(init.form).toString()
    } else if (init.json !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(init.json)
    }
    return oauth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        ...(body === undefined ? {} : { body }),
      }),
    )
  }

  async function person(organizationId: string, role: 'owner' | 'admin' | 'member') {
    const id = randomUUID()
    const email = `agente-${id.slice(0, 8)}@esempio.it`
    await auth.createUser({ id, email, name: 'Anna Rossi', password: PASSWORD })
    await seed(tdb.runtimeUrl, (s) => s.member(organizationId, id, role))
    return { id, email }
  }

  async function signIn(who: { email: string }) {
    const res = await panel.handler(
      new Request(`${PANEL}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: PANEL, 'x-app-client-ip': nextIp() },
        body: JSON.stringify({ email: who.email, password: PASSWORD }),
      }),
    )
    if (res.status !== 200) throw new Error(`sign-in failed: ${String(res.status)}`)
    const cookie = res.headers
      .getSetCookie()
      .find((c) => c.startsWith('__Host-session='))
      ?.split(';')[0]
    if (!cookie) throw new Error('no session cookie')
    const headers = new Headers({ cookie })
    return { headers, session: await auth.getSession(headers) }
  }

  const tokenAnswer = async (res: Response) => {
    const body = (await res.json()) as { access_token?: string; refresh_token?: string }
    if (res.status !== 200 || !body.access_token) throw new Error(`token: ${String(res.status)}`)
    return body
  }

  return Promise.resolve({
    db,
    uow,
    auth,
    agents,
    rateLimiter,
    resource,
    person,
    signIn,
    async connect(c) {
      const who = c.user ?? (await person(c.organizationId, c.role ?? 'member'))
      const signed = await signIn(who)
      if (!signed.session) throw new Error('no session')
      const registered = (await (
        await publicCall('/oauth2/register', {
          json: {
            client_name: c.clientName ?? 'Claude',
            redirect_uris: [REDIRECT],
            token_endpoint_auth_method: 'none',
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
          },
        })
      ).json()) as { client_id?: string }
      const clientId = registered.client_id ?? ''
      const verifier = randomBytes(32).toString('base64url')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const authorize = await publicCall(
        `/oauth2/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: clientId,
          redirect_uri: REDIRECT,
          scope: 'read drafts schedule publish offline_access',
          state: 'stato',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          resource,
          prompt: 'consent',
        }).toString()}`,
        {},
      )
      const location = new URL(authorize.headers.get('location') ?? '/', origin)
      const oauthQuery = location.origin === PANEL ? location.search.slice(1) : ''
      const { redirectUrl } = await answerConsent(
        agents,
        signed.session.session,
        {
          oauthQuery,
          headers: signed.headers,
          accept: true,
          organizationId: c.organizationId,
          scopes: c.scopes ?? ['read', 'drafts', 'schedule'],
        },
        { ip: '93.41.12.200' },
      )
      const code = new URL(redirectUrl).searchParams.get('code') ?? ''
      const tokens = await tokenAnswer(
        await publicCall('/oauth2/token', {
          form: {
            grant_type: 'authorization_code',
            code,
            redirect_uri: REDIRECT,
            client_id: clientId,
            code_verifier: verifier,
            resource,
          },
        }),
      )
      return {
        organizationId: c.organizationId,
        userId: who.id,
        email: who.email,
        clientId,
        accessToken: tokens.access_token ?? '',
        refreshToken: tokens.refresh_token ?? '',
      }
    },
    async refresh(agent) {
      const tokens = await tokenAnswer(
        await publicCall('/oauth2/token', {
          form: {
            grant_type: 'refresh_token',
            refresh_token: agent.refreshToken,
            client_id: agent.clientId,
            resource,
          },
        }),
      )
      return tokens.access_token ?? ''
    },
    close: () => handle.close(),
  })
}
