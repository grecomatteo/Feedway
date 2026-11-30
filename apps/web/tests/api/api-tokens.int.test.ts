import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { startApiEnv, type ApiEnv, type ErrorJson, type Person } from './identity-env.js'

// Personal tokens on the REST API (plan 10 Task M9, spec agenti e MCP §8.3): made in «Il mio
// account» with a recent confirmation, shown once, then `Authorization: Bearer fwp_…` on the
// routes open to tokens, with their scope, for one agency, and never with the session.

const PUBLIC = 'https://mcp.example.test'

let env: ApiEnv
let agency: { id: string; slug: string }
let owner: Person
let cookie: string
let workspaceId: string

beforeAll(async () => {
  env = await startApiEnv('api-tokens', { publicUrl: PUBLIC })
  agency = await env.agency()
  owner = await env.person(agency.id, 'owner', { name: 'Olga Owner' })
  cookie = await env.strongSignIn(owner)
  const made = await env.call(
    'POST',
    `/api/v1/orgs/${agency.slug}/workspaces`,
    { name: 'Forno Luce' },
    { cookie },
  )
  expect(made.status, await made.clone().text()).toBe(200)
  workspaceId = ((await made.json()) as { id: string }).id
}, 300_000)

afterAll(async () => {
  await env.stop()
})

interface Created {
  token: string
  item: { id: string; name: string; scopes: string[]; expiresAt: string | null }
}

async function newToken(
  scopes: string[],
  opts: { name?: string; organizationId?: string; who?: string } = {},
): Promise<Created> {
  const who = opts.who ?? cookie
  const ask = () =>
    env.call(
      'POST',
      '/api/v1/me/api-tokens',
      {
        organizationId: opts.organizationId ?? agency.id,
        name: opts.name ?? 'n8n',
        scopes,
        expiresInDays: 30,
      },
      { cookie: who },
    )
  let r = await ask()
  // the confirmation lasts a few minutes: asked only when the server wants it
  if (r.status === 403) {
    await env.reauth(who)
    r = await ask()
  }
  expect(r.status, await r.clone().text()).toBe(200)
  return (await r.json()) as Created
}

/** A script's request: the token and nothing of the panel (no origin, no X-App-Request). */
const bearer = (
  method: string,
  path: string,
  token: string,
  body?: unknown,
  headers: Record<string, string> = {},
) =>
  fetch(env.web.url(path), {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? null : JSON.stringify(body),
    redirect: 'manual',
  })

const errorOf = async (r: Response) => ((await r.json()) as ErrorJson).error

const workspaces = () => `/api/v1/orgs/${agency.slug}/workspaces`

describe('«Il mio account → Agenti e token»', () => {
  test('a token needs a recent confirmation, is shown once and never listed', async () => {
    const fresh = await env.strongSignIn(owner)
    await env.admin.pool.query('update sessions set reauthenticated_at = null')
    const refused = await env.call(
      'POST',
      '/api/v1/me/api-tokens',
      { organizationId: agency.id, name: 'Script', scopes: ['read'], expiresInDays: null },
      { cookie: fresh },
    )
    expect(refused.status).toBe(403)
    expect((await errorOf(refused)).code).toBe('REAUTH_REQUIRED')

    const made = await newToken(['read', 'drafts'], { name: 'Make' })
    expect(made.token).toMatch(/^fwp_[A-Za-z0-9_-]{43}$/)
    expect(made.item).toMatchObject({ name: 'Make', scopes: ['read', 'drafts'] })

    const list = await env.call('GET', '/api/v1/me/api-tokens', undefined, { cookie })
    expect(list.status).toBe(200)
    const text = await list.text()
    expect(text).not.toContain(made.token)
    const body = JSON.parse(text) as {
      items: { id: string }[]
      agencies: { id: string; agentsEnabled: boolean; maxScope: string }[]
    }
    expect(body.items.map((t) => t.id)).toContain(made.item.id)
    expect(body.agencies).toEqual([
      expect.objectContaining({ id: agency.id, agentsEnabled: true, maxScope: 'schedule' }),
    ])

    // the database keeps its hash only
    const { rows } = await env.admin.pool.query<{ token_hash: Buffer }>(
      'select token_hash from api_tokens where id = $1',
      [made.item.id],
    )
    expect(rows[0]?.token_hash.toString('utf8')).not.toContain(made.token)
  })

  test('refuses a scope above the agency’s ceiling, no reading, and an agency of someone else', async () => {
    const ask = (body: Record<string, unknown>) =>
      env.call(
        'POST',
        '/api/v1/me/api-tokens',
        { organizationId: agency.id, name: 'x', scopes: ['read'], expiresInDays: 30, ...body },
        { cookie },
      )
    const publish = await ask({ scopes: ['read', 'publish'] })
    expect(publish.status).toBe(422)
    const noRead = await ask({ scopes: ['drafts'] })
    expect(noRead.status).toBe(422)
    const odd = await ask({ expiresInDays: 12 })
    expect(odd.status).toBe(422)
    const other = await env.agency()
    expect((await ask({ organizationId: other.id })).status).toBe(404)
  })
})

describe('Bearer on /api/v1', () => {
  test('reads and writes within its scopes, logged as the API with the token’s name', async () => {
    const { token } = await newToken(['read', 'drafts'], { name: 'Automazione n8n' })
    const list = await bearer('GET', workspaces(), token)
    expect(list.status, await list.clone().text()).toBe(200)
    expect(await list.text()).toContain('Forno Luce')

    // no X-App-Request, no origin: a script has neither
    const post = await bearer('POST', `${workspaces()}/${workspaceId}/posts`, token, {
      type: 'photo',
    })
    expect(post.status, await post.clone().text()).toBe(200)
    const postId = ((await post.json()) as { id: string }).id

    const { rows } = await env.admin.pool.query<{ source: string; data: Record<string, unknown> }>(
      `select source, data from audit_log where entity_id = $1 and action = 'post.created'`,
      [postId],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.source).toBe('api')
    expect(rows[0]?.data).toMatchObject({ via: 'Automazione n8n' })
  })

  test('a missing scope is 403 insufficient_scope, with the scope it needs', async () => {
    const { token } = await newToken(['read'])
    const r = await bearer('POST', `${workspaces()}/${workspaceId}/folders`, token, {
      name: 'Foto',
      parentId: null,
    })
    expect(r.status).toBe(403)
    expect(r.headers.get('www-authenticate')).toBe(
      'Bearer error="insufficient_scope", scope="drafts"',
    )
    expect((await errorOf(r)).reason).toBe('insufficient_scope')
  })

  test('drafts alone never schedule: a copy that schedules or a save of a scheduled post needs schedule', async () => {
    const { token } = await newToken(['read', 'drafts'])
    const made = await bearer('POST', `${workspaces()}/${workspaceId}/posts`, token, {
      type: 'photo',
    })
    expect(made.status, await made.clone().text()).toBe(200)
    const post = (await made.json()) as { id: string; version: number }
    const posts = `${workspaces()}/${workspaceId}/posts/${post.id}`

    const copy = await bearer('POST', `${posts}/duplicate`, token, {
      dates: [{ localDate: '2027-03-01', localTime: '10:00' }],
      schedule: true,
    })
    expect(copy.status, await copy.clone().text()).toBe(403)
    expect((await errorOf(copy)).reason).toBe('insufficient_scope')

    // as if someone with the panel had scheduled it
    await env.admin.pool.query(
      `update posts set status = 'scheduled', scheduled_at = now() + interval '1 day' where id = $1`,
      [post.id],
    )
    const save = await bearer('PATCH', posts, token, {
      version: post.version,
      caption: { common: 'Cambiata da uno script' },
    })
    expect(save.status, await save.clone().text()).toBe(403)
    expect((await errorOf(save)).reason).toBe('insufficient_scope')
    const { rows } = await env.admin.pool.query<{ row: string }>(
      'select row_to_json(p)::text as row from posts p where id = $1',
      [post.id],
    )
    expect(rows[0]?.row).not.toContain('Cambiata da uno script')
  })

  test('the panel’s own routes, personal ones and another agency stay closed', async () => {
    const { token } = await newToken(['read', 'drafts', 'schedule'])
    for (const path of [
      `/api/v1/orgs/${agency.slug}/members`,
      `/api/v1/orgs/${agency.slug}/settings`,
      `/api/v1/orgs/${agency.slug}/agents`,
      '/api/v1/me',
      '/api/v1/me/api-tokens',
    ]) {
      const r = await bearer('GET', path, token)
      expect(r.status, path).toBe(403)
      expect((await errorOf(r)).reason, path).toBe('token_not_allowed')
    }
    // a token cannot make another token
    const mint = await bearer('POST', '/api/v1/me/api-tokens', token, {
      organizationId: agency.id,
      name: 'x',
      scopes: ['read'],
      expiresInDays: 7,
    })
    expect(mint.status).toBe(403)

    const other = await env.agency()
    const r = await bearer('GET', `/api/v1/orgs/${other.slug}/workspaces`, token)
    expect(r.status).toBe(404)
  })

  test('a token that is not one is 401, and the session that comes with it is never used', async () => {
    for (const value of ['Bearer fwp_nonesiste', 'Bearer qualcosa', 'Bearer'] as const) {
      const r = await fetch(env.web.url(workspaces()), {
        headers: { authorization: value, cookie },
      })
      expect(r.status, value).toBe(401)
      expect(r.headers.get('www-authenticate'), value).toBe('Bearer error="invalid_token"')
    }
    // a write with the session's cookie and a wrong token: neither the session nor CSRF lets it
    const r = await fetch(env.web.url(`${workspaces()}/${workspaceId}/folders`), {
      method: 'POST',
      headers: {
        authorization: 'Bearer fwp_nonesiste',
        cookie,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Foto', parentId: null }),
    })
    expect(r.status).toBe(401)

    // another scheme (a browser's Basic behind a proxy) is not a token: the session's, with CSRF
    const basic = 'Basic dXNlcjpwdw=='
    const read = await fetch(env.web.url(workspaces()), {
      headers: { authorization: basic, cookie },
    })
    expect(read.status).toBe(200)
    const write = await fetch(env.web.url(`${workspaces()}/${workspaceId}/folders`), {
      method: 'POST',
      headers: { authorization: basic, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Foto', parentId: null }),
    })
    expect(write.status).toBe(403)
    expect((await errorOf(write)).code).toBe('FORBIDDEN')
  })

  test('revoked or expired, it stops at once', async () => {
    const revoked = await newToken(['read'])
    expect((await bearer('GET', workspaces(), revoked.token)).status).toBe(200)
    const del = await env.call('DELETE', `/api/v1/me/api-tokens/${revoked.item.id}`, undefined, {
      cookie,
    })
    expect(del.status).toBe(200)
    expect((await bearer('GET', workspaces(), revoked.token)).status).toBe(401)
    const listed = await env.call('GET', '/api/v1/me/api-tokens', undefined, { cookie })
    expect(await listed.text()).not.toContain(revoked.item.id)

    const expired = await newToken(['read'])
    await env.admin.pool.query(
      `update api_tokens set expires_at = now() - interval '1 minute' where id = $1`,
      [expired.item.id],
    )
    expect((await bearer('GET', workspaces(), expired.token)).status).toBe(401)
  })

  test('a person disabled in the agency, or the agents turned off, end the tokens', async () => {
    const member = await env.person(agency.id, 'member', { name: 'Mario Membro' })
    const memberCookie = await env.signIn(member)
    const { token } = await newToken(['read'], { who: memberCookie })
    expect((await bearer('GET', workspaces(), token)).status).toBe(200)
    await env.admin.pool.query(
      `update organization_members set status = 'disabled' where user_id = $1`,
      [member.userId],
    )
    expect((await bearer('GET', workspaces(), token)).status).toBe(401)

    const mine = await newToken(['read'])
    await env.reauth(cookie)
    const off = await env.call(
      'PATCH',
      `/api/v1/orgs/${agency.slug}/agents/settings`,
      { enabled: false, maxScope: 'schedule', dailyPostLimit: 100 },
      { cookie },
    )
    expect(off.status, await off.clone().text()).toBe(200)
    expect((await bearer('GET', workspaces(), mine.token)).status).toBe(401)
    const { rows } = await env.admin.pool.query<{ revoked_reason: string }>(
      'select revoked_reason from api_tokens where id = $1',
      [mine.item.id],
    )
    expect(rows[0]?.revoked_reason).toBe('agents_off')
    await env.reauth(cookie)
    const on = await env.call(
      'PATCH',
      `/api/v1/orgs/${agency.slug}/agents/settings`,
      { enabled: true, maxScope: 'schedule', dailyPostLimit: 100 },
      { cookie },
    )
    expect(on.status).toBe(200)
  })

  test('«Esci da tutti i dispositivi» ends the person’s tokens too', async () => {
    const other = await env.person(agency.id, 'member', { name: 'Ugo Uscita' })
    const otherCookie = await env.signIn(other)
    const { token } = await newToken(['read'], { who: otherCookie })
    expect((await bearer('GET', workspaces(), token)).status).toBe(200)
    await env.reauth(otherCookie)
    const out = await env.call('DELETE', '/api/v1/me/sessions', undefined, { cookie: otherCookie })
    expect(out.status, await out.clone().text()).toBe(200)
    expect((await bearer('GET', workspaces(), token)).status).toBe(401)
  })
})

test('the OpenAPI document is public and says how a token is sent', async () => {
  const r = await fetch(env.web.url('/api/v1/openapi.json'))
  expect(r.status).toBe(200)
  const doc = (await r.json()) as {
    components: { securitySchemes: Record<string, { scheme?: string }> }
  }
  expect(doc.components.securitySchemes['personalToken']?.scheme).toBe('bearer')
})
