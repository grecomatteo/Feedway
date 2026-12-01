import { createHash, randomBytes, randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  answerConsent,
  createAuthEventSink,
  disableMember,
  lockAccountFromSecurityEmail,
  listAgentConnections,
  listMyAgentConnections,
  readConsentRequest,
  resolveSessionUser,
  revokeAgentConnection,
  revokeAllMySessions,
  updateAgentSettings,
  type AgentsDeps,
  type AgentTokenVerifier,
  type Auth,
  type AuthSessionInfo,
  type JobQueue,
  type UnitOfWork,
} from '@app/application'
import type { OrgActor } from '@app/domain'
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider'
import { createDb, type Db } from '../db/client.js'
import { createUnitOfWork } from '../db/unit-of-work.js'
import { createPasswordHasher } from '../crypto/password-hasher.js'
import { createSignedTokens } from '../crypto/signed-tokens.js'
import { createPgRateLimiter } from '../db/rate-limiter.js'
import { createLogger } from '../logging/logger.js'
import { systemClock } from '../system/clock.js'
import { uuidV7Generator } from '../system/id-generator.js'
import { seed, startTestDatabase, type TestDatabase } from '../testing/index.js'
import { createAuthAdapter } from './auth-adapter.js'
import { createBetterAuth, type BetterAuthInstance } from './better-auth.js'
import { createAgentTokenVerifier } from './agent-tokens.js'
import {
  createOAuthServer,
  oauthAuthorizationServer,
  oauthServerMetadata,
  type OAuthServerInstance,
} from './oauth-server.js'

// The agents' authorization server, end to end (plan 10 Task M2, spec agenti e MCP §10): a
// client registers (dynamic registration or a metadata document), the person signs in on the
// panel, chooses the agency and the permissions, the client exchanges the code, refreshes, and
// every revocation stops its tokens. Real Postgres, the real plugins, our use cases.

const PANEL = 'https://pannello.feedway.test'
const PUBLIC = 'https://mcp.feedway.test'
const ISSUER = `${PUBLIC}/api/auth`
const RESOURCE = `${PUBLIC}/mcp`
const REDIRECT = 'http://127.0.0.1:43123/callback'
// low entropy on purpose: a made-up value, not a secret for the leak scanner
const PASSWORD = 'cavallo-batteria-graffetta-lago'
const CIMD_ID = 'https://agente.example.test/oauth/client-metadata.json'
/** A second document of the same site, for a client that sends the person back to its domain. */
const CIMD_ELSEWHERE_ID = 'https://agente.example.test/oauth/elsewhere.json'

let tdb: TestDatabase
let admin: pg.Client
let db: Db
let uow: UnitOfWork
let panel: BetterAuthInstance
let oauth: OAuthServerInstance
let auth: Auth
let deps: AgentsDeps
let tokenVerifier: AgentTokenVerifier
const logger = createLogger({ service: 'web', level: 'error' })
/** What the metadata document of `CIMD_ID` says; a test can change it. */
let cimdDocument: unknown = {}

const queue: JobQueue = {
  send: () => Promise.resolve(null),
  work: () => Promise.reject(new Error('not used')),
  ping: () => Promise.resolve(),
  stop: () => Promise.resolve(),
}

const fetchClientMetadata: ClientMetadataResourceFetch = (url) => {
  if (url !== CIMD_ID && url !== CIMD_ELSEWHERE_ID)
    return Promise.reject(new Error('unknown document'))
  const body = JSON.stringify(cimdDocument)
  return Promise.resolve(
    new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }),
  )
}

beforeAll(async () => {
  tdb = await startTestDatabase()
  db = createDb(tdb.runtimeUrl, { max: 6, applicationName: 'agents-test' }).db
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  uow = createUnitOfWork({ db, ids: uuidV7Generator, logger })
  const secret = randomBytes(32).toString('hex')
  const secrets = [{ version: 1, value: secret }]
  const rateLimiter = createPgRateLimiter({ db, clock: systemClock })
  panel = createBetterAuth({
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
  auth = createAuthAdapter(panel, { db, clock: systemClock })
  tokenVerifier = createAgentTokenVerifier({ db, clock: systemClock, resource: RESOURCE })
  const config = { publicUrl: PUBLIC, panelUrl: PANEL, secret, secrets }
  oauth = createOAuthServer({
    db,
    config,
    ids: uuidV7Generator,
    rateLimiter,
    logger,
    fetchClientMetadata,
  })
  deps = {
    uow,
    clock: systemClock,
    ids: uuidV7Generator,
    authorization: oauthAuthorizationServer({ db, config, auth: oauth }),
  }
})
afterAll(async () => {
  await admin.end()
  await tdb.stop()
})

let ipSeq = 0
const nextIp = () => `10.40.${String(Math.floor(++ipSeq / 250))}.${String(ipSeq % 250)}`

/** A request to the public address, as Claude's servers send it. */
function publicCall(
  path: string,
  init: { method?: string; form?: Record<string, string>; json?: unknown } = {},
) {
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
    new Request(`${PUBLIC}/api/auth${path}`, {
      method: init.method ?? (body === undefined ? 'GET' : 'POST'),
      headers,
      ...(body === undefined ? {} : { body }),
    }),
  )
}

async function person(organizationId: string, role: 'owner' | 'admin' | 'member') {
  const id = randomUUID()
  const email = `agenti-${id.slice(0, 8)}@esempio.it`
  await auth.createUser({ id, email, name: 'Anna Rossi', password: PASSWORD })
  await seed(tdb.runtimeUrl, (s) => s.member(organizationId, id, role))
  return { id, email }
}

/** A password sign-in on the panel: its cookie and the session as the use cases see it. */
async function signIn(who: { email: string }) {
  const res = await panel.handler(
    new Request(`${PANEL}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: PANEL, 'x-app-client-ip': nextIp() },
      body: JSON.stringify({ email: who.email, password: PASSWORD }),
    }),
  )
  expect(res.status).toBe(200)
  const cookie = res.headers
    .getSetCookie()
    .find((c) => c.startsWith('__Host-session='))
    ?.split(';')[0]
  if (!cookie) throw new Error('no session cookie')
  const found = await auth.getSession(new Headers({ cookie }))
  if (!found) throw new Error('no session')
  return { cookie, session: found.session, headers: new Headers({ cookie }) }
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

async function registerClient(redirectUris = [REDIRECT]) {
  const res = await publicCall('/oauth2/register', {
    json: {
      client_name: 'Agente di prova',
      redirect_uris: redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
  })
  return { res, body: (await res.json()) as { client_id?: string; error?: string } }
}

/** `/oauth2/authorize` as the person's browser opens it: answers the signed query of the panel. */
async function authorize(
  clientId: string,
  challenge: string,
  extra: Record<string, string> = {},
): Promise<{ status: number; location: string | null; oauthQuery: string }> {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    scope: 'read drafts schedule publish offline_access',
    state: 'stato-di-prova',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: RESOURCE,
    prompt: 'consent',
    ...extra,
  })
  const res = await publicCall(`/oauth2/authorize?${query.toString()}`)
  const location = res.headers.get('location')
  const onPanel = location !== null && new URL(location).origin === PANEL
  const oauthQuery = onPanel ? new URL(location).search.slice(1) : ''
  return { status: res.status, location, oauthQuery }
}

const actorOf = (
  organizationId: string,
  userId: string,
  orgRole: OrgActor['orgRole'],
): OrgActor => ({
  userId,
  organizationId,
  orgRole,
  memberships: new Map(),
  platformRole: null,
})

async function exchange(clientId: string, code: string, verifier: string, extra = {}) {
  const res = await publicCall('/oauth2/token', {
    form: {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: verifier,
      resource: RESOURCE,
      ...extra,
    },
  })
  return {
    status: res.status,
    body: (await res.json()) as {
      access_token?: string
      refresh_token?: string
      scope?: string
      error?: string
    },
  }
}

async function refresh(clientId: string, refreshToken: string) {
  const res = await publicCall('/oauth2/token', {
    form: {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
      resource: RESOURCE,
    },
  })
  return {
    status: res.status,
    body: (await res.json()) as { access_token?: string; refresh_token?: string; error?: string },
  }
}

/** A confidential client of the tests, to read the tokens back with the library's introspection. */
let introspectionClient: { client_id: string; client_secret: string } | undefined
async function introspect(token: string) {
  if (!introspectionClient) {
    // server side, with a session (the library wants one); the introspection is never served
    // over HTTP (`apps/mcp` reads the tables, ADR 027), so the tests call it from inside
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const { headers } = await signIn(await person(orgId, 'owner'))
    introspectionClient = (await oauth.api.adminCreateOAuthClient({
      headers,
      body: {
        client_name: 'feedway-tests',
        token_endpoint_auth_method: 'client_secret_post',
        grant_types: ['authorization_code'],
        redirect_uris: ['https://tests.feedway.invalid/callback'],
      },
    })) as { client_id: string; client_secret: string }
  }
  const answer = (await oauth.api.oauth2Introspect({
    body: { token, token_type_hint: 'access_token', ...introspectionClient },
  })) as Record<string, unknown>
  // The MCP server reads the tokens from the tables (ADR 027): in every case of this file it must
  // see what the library's own introspection sees, or an update of the plugin broke the reading
  const read = await tokenVerifier.verify(token)
  expect(read !== null, 'the MCP server and the introspection disagree').toBe(
    answer['active'] === true,
  )
  if (read) {
    expect(read.organizationId).toBe(answer['org'])
    expect(read.userId).toBe(answer['sub'])
    expect(read.clientId).toBe(answer['client_id'])
    expect(read.scopes.join(' ')).toBe(answer['scope'])
    expect(Math.floor(read.expiresAt.getTime() / 1000)).toBe(answer['exp'])
  }
  return answer
}

/** An agency, a member signed in, a registered client: all a connection needs. */
async function connected(
  opts: { scopes?: string[]; role?: 'owner' | 'admin' | 'member'; orgId?: string } = {},
) {
  const orgId = opts.orgId ?? (await seed(tdb.runtimeUrl, (s) => s.organization()))
  const role = opts.role ?? 'member'
  const who = await person(orgId, role)
  const signed = await signIn(who)
  const { body: client } = await registerClient()
  const clientId = client.client_id ?? ''
  const { verifier, challenge } = pkce()
  const { oauthQuery } = await authorize(clientId, challenge)
  const { redirectUrl } = await answerConsent(
    deps,
    signed.session,
    {
      oauthQuery,
      headers: signed.headers,
      accept: true,
      organizationId: orgId,
      scopes: opts.scopes ?? ['read', 'drafts', 'schedule'],
    },
    { ip: '93.41.12.200' },
  )
  const code = new URL(redirectUrl).searchParams.get('code') ?? ''
  const tokens = await exchange(clientId, code, verifier)
  expect(tokens.status).toBe(200)
  return {
    orgId,
    who,
    signed,
    clientId,
    access: tokens.body.access_token ?? '',
    refreshToken: tokens.body.refresh_token ?? '',
    scope: tokens.body.scope,
  }
}

describe('metadata and registration', () => {
  test('the metadata name the public issuer, our scopes and the `iss` parameter', async () => {
    const res = await oauthServerMetadata(oauth)(
      new Request(`${PUBLIC}/.well-known/oauth-authorization-server/api/auth`),
    )
    const meta = (await res.json()) as Record<string, unknown>
    expect(meta['issuer']).toBe(ISSUER)
    expect(meta['authorization_endpoint']).toBe(`${ISSUER}/oauth2/authorize`)
    expect(meta['token_endpoint']).toBe(`${ISSUER}/oauth2/token`)
    expect(meta['authorization_response_iss_parameter_supported']).toBe(true)
    expect(meta['code_challenge_methods_supported']).toEqual(['S256'])
    expect(meta['scopes_supported']).toEqual([
      'offline_access',
      'read',
      'drafts',
      'schedule',
      'publish',
    ])
  })

  test('dynamic registration only for the redirect addresses of the chats we know', async () => {
    expect((await registerClient([REDIRECT])).res.status).toBe(201)
    expect((await registerClient(['https://claude.ai/api/mcp/auth_callback'])).res.status).toBe(201)
    const evil = await registerClient(['https://evil.example/cb'])
    expect(evil.res.status).toBe(400)
    expect(evil.body.error).toBe('invalid_redirect_uri')
    const mixed = await registerClient([REDIRECT, 'https://claude.ai.evil.example/cb'])
    expect(mixed.res.status).toBe(400)
  })

  test('only the OAuth endpoints answer on the public address', async () => {
    for (const path of ['/sign-in/email', '/get-session', '/oauth2/consent', '/oauth2/continue'])
      expect((await publicCall(path, { json: {} })).status).toBe(404)
    // nobody outside calls the introspection (ADR 027): it is not served, nor advertised
    const introspection = await publicCall('/oauth2/introspect', {
      form: { token: 'x', client_id: 'x', client_secret: 'x' },
    })
    expect(introspection.status).toBe(404)
    const meta = (await (
      await oauthServerMetadata(oauth)(
        new Request(`${PUBLIC}/.well-known/oauth-authorization-server/api/auth`),
      )
    ).json()) as Record<string, unknown>
    expect(meta).not.toHaveProperty('introspection_endpoint')
    expect(meta['grant_types_supported']).not.toContain('client_credentials')
  })

  test('no token without a person: the client credentials grant is refused', async () => {
    const { body } = await registerClient()
    const res = await publicCall('/oauth2/token', {
      form: {
        grant_type: 'client_credentials',
        client_id: body.client_id ?? '',
        resource: RESOURCE,
      },
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error?: string }).error).toBe('unsupported_grant_type')
  })
})

describe('consent', () => {
  test('authorize sends the browser to «Collega un agente» with a signed query', async () => {
    const { body } = await registerClient()
    const { status, location, oauthQuery } = await authorize(body.client_id ?? '', 'x'.repeat(43))
    expect(status).toBe(302)
    expect(location?.startsWith(`${PANEL}/agenti/collega?`)).toBe(true)
    expect(new URLSearchParams(oauthQuery).get('sig')).toBeTruthy()
  })

  test('the page reads the client, the scopes asked and the person’s agencies', async () => {
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const who = await person(orgId, 'member')
    const { session } = await signIn(who)
    const { body } = await registerClient()
    const { oauthQuery } = await authorize(body.client_id ?? '', pkce().challenge)
    const request = await readConsentRequest(deps, session, { oauthQuery })
    expect(request.client).toEqual({
      name: 'Agente di prova',
      host: '127.0.0.1',
      local: true,
      known: true,
    })
    expect(request.requested).toEqual(['read', 'drafts', 'schedule', 'publish'])
    expect(request.ticked).toEqual(['read', 'drafts', 'schedule'])
    expect(request.agencies.map((a) => [a.id, a.agentsEnabled, a.maxScope])).toEqual([
      [orgId, true, 'schedule'],
    ])
    expect(request.reauthRequired).toBe(false)
  })

  test('a query not signed by us, or changed, is refused', async () => {
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const { session } = await signIn(await person(orgId, 'member'))
    const { body } = await registerClient()
    const { oauthQuery } = await authorize(body.client_id ?? '', pkce().challenge)
    const changed = oauthQuery.replace('state=stato-di-prova', 'state=altro')
    await expect(readConsentRequest(deps, session, { oauthQuery: changed })).rejects.toMatchObject({
      code: 'LINK_INVALID',
    })
  })

  test('two consents of one session at once each keep their own agency', async () => {
    const first = await seed(tdb.runtimeUrl, (s) => s.organization())
    const second = await seed(tdb.runtimeUrl, (s) => s.organization())
    const who = await person(first, 'member')
    await seed(tdb.runtimeUrl, (s) => s.member(second, who.id, 'member'))
    const signed = await signIn(who)
    // two tabs of the same browser, answered together, one of them a refusal
    const tabs = await Promise.all(
      [first, second, null].map(async (organizationId) => {
        const { body } = await registerClient()
        const clientId = body.client_id ?? ''
        const { verifier, challenge } = pkce()
        const { oauthQuery } = await authorize(clientId, challenge)
        return { organizationId, clientId, verifier, oauthQuery }
      }),
    )
    const answers = await Promise.all(
      tabs.map((tab) =>
        answerConsent(
          deps,
          signed.session,
          {
            oauthQuery: tab.oauthQuery,
            headers: signed.headers,
            accept: tab.organizationId !== null,
            organizationId: tab.organizationId,
            scopes: ['read'],
          },
          { ip: '93.41.12.200' },
        ),
      ),
    )
    for (const [i, tab] of tabs.entries()) {
      const back = new URL(answers[i]?.redirectUrl ?? '')
      if (tab.organizationId === null) {
        expect(back.searchParams.get('error')).toBe('access_denied')
        continue
      }
      const tokens = await exchange(tab.clientId, back.searchParams.get('code') ?? '', tab.verifier)
      expect((await introspect(tokens.body.access_token ?? ''))['org']).toBe(tab.organizationId)
    }
    const { rows } = await admin.query<{ agent_organization_id: string | null }>(
      'select agent_organization_id from sessions where id = $1',
      [signed.session.id],
    )
    expect(rows[0]?.agent_organization_id).toBeNull()
  })

  test('accepting without an agency is refused; refusing needs none', async () => {
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const signed = await signIn(await person(orgId, 'member'))
    const { body } = await registerClient()
    const { oauthQuery } = await authorize(body.client_id ?? '', pkce().challenge)
    const answer = (accept: boolean) =>
      answerConsent(
        deps,
        signed.session,
        { oauthQuery, headers: signed.headers, accept, organizationId: null, scopes: ['read'] },
        { ip: '93.41.12.200' },
      )
    await expect(answer(true)).rejects.toMatchObject({ code: 'VALIDATION' })
    const refused = new URL((await answer(false)).redirectUrl)
    expect(refused.searchParams.get('error')).toBe('access_denied')
  })

  test('the full round: code with `iss`, tokens for the agency, introspection, refresh', async () => {
    const c = await connected()
    expect(c.scope?.split(' ').sort()).toEqual(['drafts', 'offline_access', 'read', 'schedule'])
    const seen = await introspect(c.access)
    expect(seen['active']).toBe(true)
    expect(seen['org']).toBe(c.orgId)
    expect(seen['sub']).toBe(c.who.id)
    expect(seen['aud']).toBe(RESOURCE)
    expect(seen['iss']).toBe(ISSUER)
    expect(String(seen['scope']).split(' ')).not.toContain('publish')

    const renewed = await refresh(c.clientId, c.refreshToken)
    expect(renewed.status).toBe(200)
    expect(renewed.body.refresh_token).not.toBe(c.refreshToken)
    expect((await introspect(renewed.body.access_token ?? ''))['org']).toBe(c.orgId)

    // the connection the panel shows, and the log entry
    const rows = await listAgentConnections(deps, actorOf(c.orgId, c.who.id, 'member'))
    expect(rows.map((r) => [r.clientName, r.clientHost, r.scopes])).toEqual([
      ['Agente di prova', '127.0.0.1', ['read', 'drafts', 'schedule']],
    ])
    const log = await admin.query<{ action: string }>(
      "select action from audit_log where organization_id = $1 and action like 'agent.%'",
      [c.orgId],
    )
    expect(log.rows.map((r) => r.action)).toEqual(['agent.connected'])
  })

  test('the redirect carries the issuer (RFC 9207)', async () => {
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const signed = await signIn(await person(orgId, 'member'))
    const { body } = await registerClient()
    const { oauthQuery } = await authorize(body.client_id ?? '', pkce().challenge)
    const { redirectUrl } = await answerConsent(
      deps,
      signed.session,
      {
        oauthQuery,
        headers: signed.headers,
        accept: true,
        organizationId: orgId,
        scopes: ['read'],
      },
      { ip: null },
    )
    const back = new URL(redirectUrl)
    expect(back.origin + back.pathname).toBe(REDIRECT)
    expect(back.searchParams.get('iss')).toBe(ISSUER)
    expect(back.searchParams.get('state')).toBe('stato-di-prova')
  })

  test('saying no sends `access_denied` back and connects nothing', async () => {
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const who = await person(orgId, 'member')
    const signed = await signIn(who)
    const { body } = await registerClient()
    const { oauthQuery } = await authorize(body.client_id ?? '', pkce().challenge)
    const { redirectUrl } = await answerConsent(
      deps,
      signed.session,
      { oauthQuery, headers: signed.headers, accept: false, organizationId: orgId, scopes: [] },
      { ip: null },
    )
    expect(new URL(redirectUrl).searchParams.get('error')).toBe('access_denied')
    expect(await listAgentConnections(deps, actorOf(orgId, who.id, 'member'))).toEqual([])
  })

  test('publishing needs the Owner’s permission; reading is always given', async () => {
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const signed = await signIn(await person(orgId, 'member'))
    const { body } = await registerClient()
    const { oauthQuery } = await authorize(body.client_id ?? '', pkce().challenge)
    const give = (scopes: string[]) =>
      answerConsent(
        deps,
        signed.session,
        { oauthQuery, headers: signed.headers, accept: true, organizationId: orgId, scopes },
        { ip: null },
      )
    await expect(give(['read', 'publish'])).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(give(['drafts'])).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  test('an agency the person is not in is «not found»', async () => {
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const other = await seed(tdb.runtimeUrl, (s) => s.organization())
    const signed = await signIn(await person(orgId, 'member'))
    const { body } = await registerClient()
    const { oauthQuery } = await authorize(body.client_id ?? '', pkce().challenge)
    await expect(
      answerConsent(
        deps,
        signed.session,
        {
          oauthQuery,
          headers: signed.headers,
          accept: true,
          organizationId: other,
          scopes: ['read'],
        },
        { ip: null },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  test('an old session must confirm the identity first', async () => {
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const signed = await signIn(await person(orgId, 'member'))
    const old: AuthSessionInfo = { ...signed.session, createdAt: new Date(Date.now() - 3_600_000) }
    const { body } = await registerClient()
    const { oauthQuery } = await authorize(body.client_id ?? '', pkce().challenge)
    expect((await readConsentRequest(deps, old, { oauthQuery })).reauthRequired).toBe(true)
    await expect(
      answerConsent(
        deps,
        old,
        {
          oauthQuery,
          headers: signed.headers,
          accept: true,
          organizationId: orgId,
          scopes: ['read'],
        },
        { ip: null },
      ),
    ).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' })
  })
})

describe('the protocol’s defenses', () => {
  async function codeFor() {
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const who = await person(orgId, 'member')
    const signed = await signIn(who)
    const { body } = await registerClient()
    const clientId = body.client_id ?? ''
    const { verifier, challenge } = pkce()
    const { oauthQuery } = await authorize(clientId, challenge)
    const { redirectUrl } = await answerConsent(
      deps,
      signed.session,
      {
        oauthQuery,
        headers: signed.headers,
        accept: true,
        organizationId: orgId,
        scopes: ['read'],
      },
      { ip: null },
    )
    return {
      clientId,
      verifier,
      code: new URL(redirectUrl).searchParams.get('code') ?? '',
      orgId,
      who,
    }
  }

  test('the MCP server reads a token only for its own resource, never a refresh token', async () => {
    const c = await connected()
    expect(await tokenVerifier.verify(c.access)).not.toBeNull()
    const elsewhere = createAgentTokenVerifier({
      db,
      clock: systemClock,
      resource: 'https://altro.example/mcp',
    })
    expect(await elsewhere.verify(c.access)).toBeNull()
    expect(await tokenVerifier.verify(c.refreshToken)).toBeNull()
    expect(await tokenVerifier.verify(`${c.access}x`)).toBeNull()
  })

  test('a wrong PKCE verifier is refused', async () => {
    const { clientId, code } = await codeFor()
    const res = await exchange(clientId, code, pkce().verifier)
    expect(res.status).toBe(400)
  })

  test('a token for another resource is refused', async () => {
    const { clientId, code, verifier } = await codeFor()
    const res = await exchange(clientId, code, verifier, { resource: 'https://altro.example/mcp' })
    expect(res.status).toBe(400)
  })

  test('another redirect address is refused at the authorization', async () => {
    const { body } = await registerClient()
    const res = await authorize(body.client_id ?? '', pkce().challenge, {
      redirect_uri: 'http://127.0.0.1:43123/altro',
    })
    expect(res.location !== null && new URL(res.location).origin === PANEL).toBe(false)
  })

  test('a code used twice is refused and its tokens revoked', async () => {
    const { clientId, code, verifier } = await codeFor()
    const first = await exchange(clientId, code, verifier)
    expect(first.status).toBe(200)
    const second = await exchange(clientId, code, verifier)
    expect(second.status).toBe(400)
    expect((await introspect(first.body.access_token ?? ''))['active']).toBe(false)
  })

  test('an old refresh token used again revokes the whole family', async () => {
    const c = await connected()
    const renewed = await refresh(c.clientId, c.refreshToken)
    expect(renewed.status).toBe(200)
    const replay = await refresh(c.clientId, c.refreshToken)
    expect(replay.status).toBe(400)
    expect((await introspect(renewed.body.access_token ?? ''))['active']).toBe(false)
    expect((await refresh(c.clientId, renewed.body.refresh_token ?? '')).status).toBe(400)
  })

  test('a person disabled between the consent and the code exchange gets no token', async () => {
    const { clientId, code, verifier, orgId, who } = await codeFor()
    const owner = await person(orgId, 'owner')
    const ownerSession = await signIn(owner)
    await disableMember(
      { uow, clock: systemClock, auth },
      actorOf(orgId, owner.id, 'owner'),
      ownerSession.session,
      who.id,
      { ip: null },
    )
    const res = await exchange(clientId, code, verifier)
    expect(res.status).toBe(400)
  })
})

describe('a client found by its metadata document (CIMD)', () => {
  test('a valid document makes the client by itself, with its name', async () => {
    cimdDocument = {
      client_id: CIMD_ID,
      client_name: 'Agente Documentato',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const { session } = await signIn(await person(orgId, 'member'))
    const { oauthQuery } = await authorize(CIMD_ID, pkce().challenge)
    const request = await readConsentRequest(deps, session, { oauthQuery })
    expect(request.client.name).toBe('Agente Documentato')
  })

  test('a client from an unknown domain is marked, whatever name it declares', async () => {
    const elsewhere = 'https://agente.example.test/oauth/callback'
    cimdDocument = {
      client_id: CIMD_ELSEWHERE_ID,
      client_name: 'Claude',
      redirect_uris: [elsewhere],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }
    const orgId = await seed(tdb.runtimeUrl, (s) => s.organization())
    const { session } = await signIn(await person(orgId, 'member'))
    const { oauthQuery } = await authorize(CIMD_ELSEWHERE_ID, pkce().challenge, {
      redirect_uri: elsewhere,
    })
    const request = await readConsentRequest(deps, session, { oauthQuery })
    expect(request.client).toEqual({
      name: 'Claude',
      host: 'agente.example.test',
      local: false,
      known: false,
    })
  })

  test('a document that names another client is refused', async () => {
    cimdDocument = {
      client_id: 'https://altro.example.test/doc.json',
      client_name: 'Falso',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
    }
    const res = await authorize(`${CIMD_ID}?v=2`, pkce().challenge)
    expect(res.location?.startsWith(`${PANEL}/agenti/collega`) ?? false).toBe(false)
  })
})

describe('revocations', () => {
  const stopped = async (c: { access: string; clientId: string; refreshToken: string }) => {
    expect((await introspect(c.access))['active']).toBe(false)
    expect((await refresh(c.clientId, c.refreshToken)).status).toBe(400)
  }

  test('«Revoca» from the panel', async () => {
    const c = await connected()
    const [row] = await listAgentConnections(deps, actorOf(c.orgId, c.who.id, 'member'))
    await revokeAgentConnection(deps, actorOf(c.orgId, c.who.id, 'member'), row?.id ?? '', {
      ip: null,
    })
    await stopped(c)
    expect(await listAgentConnections(deps, actorOf(c.orgId, c.who.id, 'member'))).toEqual([])
  })

  test('another member cannot see or revoke it; an Admin can', async () => {
    const c = await connected()
    const other = await person(c.orgId, 'member')
    const adminA = await person(c.orgId, 'admin')
    expect(await listAgentConnections(deps, actorOf(c.orgId, other.id, 'member'))).toEqual([])
    const [row] = await listAgentConnections(deps, actorOf(c.orgId, adminA.id, 'admin'))
    expect(row?.person.id).toBe(c.who.id)
    await expect(
      revokeAgentConnection(deps, actorOf(c.orgId, other.id, 'member'), row?.id ?? '', {
        ip: null,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await revokeAgentConnection(deps, actorOf(c.orgId, adminA.id, 'admin'), row?.id ?? '', {
      ip: null,
    })
    await stopped(c)
  })

  test('«Esci da tutti i dispositivi»', async () => {
    const c = await connected()
    await revokeAllMySessions({ uow, clock: systemClock }, { id: c.who.id }, { ip: null })
    await stopped(c)
    expect(await listMyAgentConnections(deps, { id: c.who.id })).toEqual([])
  })

  test('a password change', async () => {
    const c = await connected()
    const res = await panel.handler(
      new Request(`${PANEL}/api/auth/change-password`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: PANEL,
          cookie: c.signed.cookie,
          'x-app-client-ip': nextIp(),
        },
        body: JSON.stringify({
          currentPassword: PASSWORD,
          newPassword: 'tramonto-ombrello-giraffa-canale',
          revokeOtherSessions: true,
        }),
      }),
    )
    expect(res.status).toBe(200)
    await stopped(c)
  })

  test('«Non sono stato io» from a security email', async () => {
    const c = await connected()
    const signedTokens = createSignedTokens(randomBytes(32))
    const token = signedTokens.sign('security_lock', {
      userId: c.who.id,
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    await lockAccountFromSecurityEmail(
      { uow, tokens: signedTokens, clock: systemClock, queue },
      { token, ip: null },
    )
    await stopped(c)
    const log = await admin.query<{ data: { reason: string } }>(
      "select data from audit_log where organization_id = $1 and action = 'agent.revoked'",
      [c.orgId],
    )
    expect(log.rows.map((r) => r.data.reason)).toEqual(['security_lock'])
  })

  test('the person disabled in the agency', async () => {
    const c = await connected()
    const owner = await person(c.orgId, 'owner')
    const ownerSession = await signIn(owner)
    await disableMember(
      { uow, clock: systemClock, auth },
      actorOf(c.orgId, owner.id, 'owner'),
      ownerSession.session,
      c.who.id,
      { ip: null },
    )
    await stopped(c)
  })

  test('the Owner turns the agents off, and the consent is refused after', async () => {
    const owner = { id: '', email: '' }
    const c = await connected()
    Object.assign(owner, await person(c.orgId, 'owner'))
    const ownerSession = await signIn(owner)
    await admin.query('update sessions set reauthenticated_at = now() where id = $1', [
      ownerSession.session.id,
    ])
    const fresh = { ...ownerSession.session, reauthenticatedAt: new Date() }
    await updateAgentSettings(
      deps,
      actorOf(c.orgId, owner.id, 'owner'),
      fresh,
      { enabled: false, maxScope: 'schedule', dailyPostLimit: 100 },
      { ip: null },
    )
    await stopped(c)
    const { body } = await registerClient()
    const { oauthQuery } = await authorize(body.client_id ?? '', pkce().challenge)
    await expect(
      answerConsent(
        deps,
        c.signed.session,
        {
          oauthQuery,
          headers: c.signed.headers,
          accept: true,
          organizationId: c.orgId,
          scopes: ['read'],
        },
        { ip: null },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  test('a new consent with fewer permissions ends the tokens of the old one', async () => {
    const c = await connected({ scopes: ['read', 'drafts', 'schedule'] })
    const { verifier, challenge } = pkce()
    const { oauthQuery } = await authorize(c.clientId, challenge)
    const { redirectUrl } = await answerConsent(
      deps,
      c.signed.session,
      {
        oauthQuery,
        headers: c.signed.headers,
        accept: true,
        organizationId: c.orgId,
        scopes: ['read'],
      },
      { ip: null },
    )
    await stopped(c)
    const code = new URL(redirectUrl).searchParams.get('code') ?? ''
    const next = await exchange(c.clientId, code, verifier)
    expect(next.status).toBe(200)
    const rows = await listAgentConnections(deps, actorOf(c.orgId, c.who.id, 'member'))
    expect(rows.map((r) => r.scopes)).toEqual([['read']])
  })
})
