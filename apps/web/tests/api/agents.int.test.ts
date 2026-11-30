import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { errorCodeOf, PANEL, startApiEnv } from './identity-env.js'
import type { ApiEnv } from './identity-env.js'

// The agents' authorization server as the server serves it (plan 10 Task M2): its endpoints on
// the public entry only, «Collega un agente» on the panel. The protocol's cases (PKCE, reuse,
// revocations) are in infrastructure agents.int.test.ts; here the mounting and the routes.

const PUBLIC = 'https://mcp.example.test'
const REDIRECT = 'http://127.0.0.1:43123/callback'

let env: ApiEnv

beforeAll(async () => {
  env = await startApiEnv('agents', { publicUrl: PUBLIC })
}, 300_000)

afterAll(async () => {
  await env.stop()
})

const pub = (path: string, init?: RequestInit) =>
  fetch(env.web.publicUrl(path), { redirect: 'manual', ...init })

async function register() {
  const r = await pub('/api/auth/oauth2/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Agente di prova',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  })
  expect(r.status).toBe(201)
  return ((await r.json()) as { client_id: string }).client_id
}

async function authorize(clientId: string) {
  const verifier = randomBytes(32).toString('base64url')
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    scope: 'read drafts schedule publish offline_access',
    state: 'stato',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: `${PUBLIC}/mcp`,
  })
  const r = await pub(`/api/auth/oauth2/authorize?${query.toString()}`)
  return { r, verifier }
}

describe('the public entry', () => {
  test('serves the metadata of the issuer at both addresses', async () => {
    for (const path of [
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-authorization-server/api/auth',
    ]) {
      const r = await pub(path)
      expect(r.status, path).toBe(200)
      const meta = (await r.json()) as { issuer: string; token_endpoint: string }
      expect(meta.issuer).toBe(`${PUBLIC}/api/auth`)
      expect(meta.token_endpoint).toBe(`${PUBLIC}/api/auth/oauth2/token`)
      expect(r.headers.get('cache-control')).toBe('no-store')
    }
  })

  test('sends the browser to the panel, with no cookie of its own', async () => {
    const { r } = await authorize(await register())
    expect(r.status).toBe(302)
    expect(r.headers.get('location')?.startsWith(`${PANEL}/agenti/collega?`)).toBe(true)
    expect(r.headers.getSetCookie()).toEqual([])
  })

  test('refuses a client that would send the person elsewhere', async () => {
    const r = await pub('/api/auth/oauth2/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['https://evil.example/cb'] }),
    })
    expect(r.status).toBe(400)
  })

  test('answers nothing else of the sign-in system', async () => {
    for (const path of ['/api/auth/sign-in/email', '/api/auth/get-session', '/api/auth/ok'])
      expect((await pub(path)).status, path).toBe(404)
    expect((await pub('/api/auth/oauth2/token')).status).toBe(405)
  })

  test('the panel does not serve the OAuth endpoints', async () => {
    const r = await env.call('GET', '/api/auth/oauth2/authorize?client_id=x')
    expect(r.status).toBe(404)
  })
})

describe('«Collega un agente»', () => {
  test('the whole round through the server: consent, code, tokens, the panel lists it', async () => {
    const agency = await env.agency()
    const person = await env.person(agency.id, 'member', { name: 'Marta Neri' })
    const cookie = await env.signIn(person)
    const clientId = await register()
    const { r, verifier } = await authorize(clientId)
    const oauthQuery = new URL(r.headers.get('location') ?? '').search.slice(1)

    const read = await env.call('POST', '/api/v1/agents/consent/read', { oauthQuery }, { cookie })
    expect(read.status).toBe(200)
    const request = (await read.json()) as { ticked: string[]; agencies: { id: string }[] }
    expect(request.ticked).toEqual(['read', 'drafts', 'schedule'])
    expect(request.agencies.map((a) => a.id)).toEqual([agency.id])

    const answer = await env.call(
      'POST',
      '/api/v1/agents/consent',
      { oauthQuery, accept: true, organizationId: agency.id, scopes: ['read', 'drafts'] },
      { cookie },
    )
    expect(answer.status).toBe(200)
    const back = new URL(((await answer.json()) as { redirectUrl: string }).redirectUrl)
    expect(back.searchParams.get('iss')).toBe(`${PUBLIC}/api/auth`)

    const token = await pub('/api/auth/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: back.searchParams.get('code') ?? '',
        redirect_uri: REDIRECT,
        client_id: clientId,
        code_verifier: verifier,
        resource: `${PUBLIC}/mcp`,
      }).toString(),
    })
    expect(token.status).toBe(200)
    expect(token.headers.get('cache-control')).toBe('no-store')
    const tokens = (await token.json()) as { scope: string; refresh_token?: string }
    expect(tokens.scope.split(' ').sort()).toEqual(['drafts', 'offline_access', 'read'])
    expect(tokens.refresh_token).toBeTruthy()

    const list = await env.call('GET', `/api/v1/orgs/${agency.slug}/agents`, undefined, { cookie })
    expect(list.status).toBe(200)
    const page = (await list.json()) as {
      mcpUrl: string
      settings: unknown
      items: { id: string; clientName: string; scopes: string[]; mine: boolean }[]
    }
    expect(page.mcpUrl).toBe(`${PUBLIC}/mcp`)
    expect(page.settings).toBeNull()
    expect(page.items.map((i) => [i.clientName, i.scopes, i.mine])).toEqual([
      ['Agente di prova', ['read', 'drafts'], true],
    ])

    const mine = await env.call('GET', '/api/v1/me/agents', undefined, { cookie })
    const { items } = (await mine.json()) as { items: { id: string }[] }
    expect(items.map((i) => i.id)).toEqual(page.items.map((i) => i.id))
    const revoked = await env.call('DELETE', `/api/v1/me/agents/${items[0]?.id ?? ''}`, undefined, {
      cookie,
    })
    expect(revoked.status).toBe(200)
    const after = await env.call('GET', '/api/v1/me/agents', undefined, { cookie })
    expect(((await after.json()) as { items: unknown[] }).items).toEqual([])
  })

  test('the Owner sets the rules with a recent confirmation', async () => {
    const agency = await env.agency()
    const owner = await env.person(agency.id, 'owner')
    const cookie = await env.strongSignIn(owner)
    const path = `/api/v1/orgs/${agency.slug}/agents/settings`
    const rules = { enabled: true, maxScope: 'publish', dailyPostLimit: 40 }
    const stale = await env.call('PATCH', path, rules, { cookie })
    expect(stale.status).toBe(403)
    expect(await errorCodeOf(stale)).toBe('REAUTH_REQUIRED')
    await env.reauth(cookie)
    const r = await env.call('PATCH', path, rules, { cookie })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual(rules)
    const wrong = await env.call('PATCH', path, { ...rules, dailyPostLimit: 0 }, { cookie })
    expect(wrong.status).toBe(422)
    const page = await env.call('GET', `/api/v1/orgs/${agency.slug}/agents`, undefined, { cookie })
    expect(((await page.json()) as { settings: unknown }).settings).toEqual(rules)
  })
})

describe('without a public address', () => {
  let bare: ApiEnv
  beforeAll(async () => {
    bare = await startApiEnv('agents-bare')
  }, 300_000)
  afterAll(async () => {
    await bare.stop()
  })

  test('the consent page says what is missing, the guide has no address', async () => {
    const agency = await bare.agency()
    const cookie = await bare.signIn(await bare.person(agency.id, 'member'))
    const r = await bare.call(
      'POST',
      '/api/v1/agents/consent/read',
      { oauthQuery: 'client_id=x&sig=y' },
      { cookie },
    )
    expect(r.status).toBe(409)
    const page = await bare.call('GET', `/api/v1/orgs/${agency.slug}/agents`, undefined, {
      cookie,
    })
    expect(((await page.json()) as { mcpUrl: unknown }).mcpUrl).toBeNull()
  })
})
