import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { apiRoutes } from '@app/contracts'
import type { ApiContract } from '@app/contracts'
import { createLocalDiskStorage } from '@app/infrastructure'
import { imageFixture } from '@app/infrastructure/testing'
import type { ErrorJson } from './identity-env.js'
import { fill, routeKey, sampleBody, startIsolationFixture } from './support/isolation-fixture.js'
import type { IsolationFixture, SampleIds } from './support/isolation-fixture.js'

let fx: IsolationFixture

beforeAll(async () => {
  fx = await startIsolationFixture('personal')
}, 300_000)

afterAll(async () => {
  await fx.env.stop()
})

beforeEach(async () => {
  await fx.refreshReauth()
})

test('every registered route belongs to exactly one battery', () => {
  expect(
    apiRoutes.every((r) => ['organization', 'personal', 'platform', 'public'].includes(r.scope)),
  ).toBe(true)
  // agency routes carry the agency; the others never do
  for (const r of apiRoutes)
    expect(r.path.startsWith('/api/v1/orgs/{org}/'), routeKey(r)).toBe(r.scope === 'organization')
  // a public route answers anyone, a personal or agency route needs a session
  for (const r of apiRoutes)
    if (r.scope !== 'public') expect(r.auth, routeKey(r)).not.toBe('public')
})

const personalRoutes = apiRoutes.filter((r) => r.scope === 'personal')
const personalRoutesWithIds = personalRoutes.filter((r) => /\{\w+\}/.test(r.path))
const personalRoutesWithoutIds = personalRoutes.filter((r) => !/\{\w+\}/.test(r.path))

/**
 * Something of another person the route names in its path, and how to tell it is untouched.
 * A personal route with a parameter and no entry here fails the battery.
 */
/** A photo upload as the panel sends it. */
async function photoForm(): Promise<FormData> {
  const data = new FormData()
  data.append('file', new Blob([new Uint8Array(await imageFixture('photo.jpg'))]), 'foto.jpg')
  return data
}

/** A preview uploaded by the person of `cookie`, ready to crop. */
async function stagedPhoto(cookie: string): Promise<{ stagingId: string; previewUrl: string }> {
  const r = await fx.env.call('POST', '/api/v1/me/avatar', await photoForm(), { cookie })
  expect(r.status).toBe(200)
  return (await r.json()) as { stagingId: string; previewUrl: string }
}

/**
 * A connection asked by an agent, as the browser reaches «Collega un agente»: a client registered
 * on the public address, its `/oauth2/authorize`, the signed query it sends to the panel.
 */
async function agentRequest(): Promise<string> {
  const pub = (path: string, init?: RequestInit) =>
    fetch(fx.env.web.publicUrl(`/api/auth${path}`), { redirect: 'manual', ...init })
  const redirect = 'http://127.0.0.1:43123/callback'
  const registered = await pub('/oauth2/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Agente della batteria',
      redirect_uris: [redirect],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  })
  expect(registered.status).toBe(201)
  const { client_id: clientId } = (await registered.json()) as { client_id: string }
  const challenge = createHash('sha256').update(randomBytes(32)).digest('base64url')
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    scope: 'read drafts offline_access',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: 'https://pubblico.example.test/mcp',
  })
  const authorized = await pub(`/oauth2/authorize?${query.toString()}`)
  return new URL(authorized.headers.get('location') ?? '').search.slice(1)
}

/** Routes whose request needs something of the caller first (a file, a preview). */
const PREPARED_BODY: Record<string, (cookie: string) => Promise<unknown>> = {
  // the agents' consent (plan 10 Task M2): a real request, the caller's own agency
  'POST /api/v1/agents/consent/read': async () => ({ oauthQuery: await agentRequest() }),
  'POST /api/v1/agents/consent': async () => ({
    oauthQuery: await agentRequest(),
    accept: true,
    organizationId: fx.b.id,
    scopes: ['read'],
  }),
  // a bot of the platform to link to (its token is never opened here)
  'POST /api/v1/me/telegram/links': async () => {
    await fx.env.admin.pool.query(
      `insert into integrations (id, organization_id, kind, config, secret_enc, key_version)
       values ($1, null, 'telegram', '{"botId":1000000001,"botUsername":"feedway_mock_bot"}', 'x', 1)
       on conflict do nothing`,
      [randomUUID()],
    )
    return { bot: 'platform' }
  },
  // a token in the caller's own agency, with a recent confirmation (refreshReauth)
  'POST /api/v1/me/api-tokens': () =>
    Promise.resolve({
      organizationId: fx.b.id,
      name: 'Script di B',
      scopes: ['read'],
      expiresInDays: 30,
    }),
  'POST /api/v1/me/avatar': () => photoForm(),
  'POST /api/v1/me/avatar/crop': async (cookie) => ({
    stagingId: (await stagedPhoto(cookie)).stagingId,
    x: 0,
    y: 0,
    size: 400,
  }),
  // a first password: the caller is a person of its own whose password is taken away first
  'POST /api/v1/me/password': async (cookie) => {
    const me = await fx.env.call('GET', '/api/v1/me', undefined, { cookie })
    const { id } = (await me.json()) as { id: string }
    await fx.env.admin.pool.query(
      "update accounts set password = null where user_id = $1 and provider_id = 'credential'",
      [id],
    )
    return { password: 'una-frase-lunga-per-la-prima-password' }
  },
}

const OWNED_BY_ANOTHER: Record<
  string,
  (fx: IsolationFixture) => Promise<{ values: Record<string, string>; untouched(): Promise<void> }>
> = {
  // the chat of a person of A with A's own bot: B's member names A's bot
  'DELETE /api/v1/me/telegram/links/{bot}': async (f) => {
    const userId = f.a.people.viewer.userId
    await f.env.admin.pool.query(
      `insert into telegram_links (id, organization_id, user_id, chat_id, linked_at)
       values ($1, $2, $3, 4242, now())`,
      [randomUUID(), f.a.id, userId],
    )
    return {
      values: { bot: f.a.id },
      async untouched() {
        const { rows } = await f.env.admin.pool.query(
          'select 1 from telegram_links where user_id = $1 and organization_id = $2',
          [userId, f.a.id],
        )
        expect(rows).toHaveLength(1)
      },
    }
  },
  // an agent of a person of A, revoked by a member of B: not found, still in use
  'DELETE /api/v1/me/agents/{agentId}': async (f) => {
    const id = randomUUID()
    await f.env.admin.pool.query(
      `insert into agent_connections (id, organization_id, user_id, client_id, client_name,
                                      client_host, scopes)
       values ($1, $2, $3, $4, 'Agente di A', 'claude.ai', array['read'])`,
      [id, f.a.id, f.a.people.viewer.userId, `client-${id}`],
    )
    return {
      values: { agentId: id },
      async untouched() {
        const { rows } = await f.env.admin.pool.query(
          'select 1 from agent_connections where id = $1 and revoked_at is null',
          [id],
        )
        expect(rows).toHaveLength(1)
      },
    }
  },
  // a notification of a person of agency A, read by a member of B: not found, still unread
  'POST /api/v1/me/notifications/{id}/read': async (f) => {
    const id = randomUUID()
    await f.env.admin.pool.query(
      `insert into notifications (id, organization_id, user_id, event_id, kind, level)
       values ($1, $2, $3, $4, 'post.confirmed', 'success')`,
      [id, f.a.id, f.a.people.viewer.userId, randomUUID()],
    )
    return {
      values: { id },
      async untouched() {
        const { rows } = await f.env.admin.pool.query<{ read_at: Date | null }>(
          'select read_at from notifications where id = $1',
          [id],
        )
        expect(rows[0]?.read_at).toBeNull()
      },
    }
  },
  'DELETE /api/v1/me/sessions/{id}': async (f) => {
    const cookie = await f.env.signIn(f.a.people.viewer)
    const { rows } = await f.env.admin.pool.query<{ id: string }>(
      'select id from sessions where user_id = $1',
      [f.a.people.viewer.userId],
    )
    return {
      values: { id: rows[0]?.id ?? '' },
      async untouched() {
        expect((await f.env.call('GET', '/api/v1/me', undefined, { cookie })).status).toBe(200)
        expect(
          (
            await f.env.admin.pool.query('select 1 from sessions where user_id = $1', [
              f.a.people.viewer.userId,
            ])
          ).rowCount,
        ).toBe(rows.length)
      },
    }
  },
  'GET /api/v1/me/avatar/staging/{id}': async (f) => {
    const preview = await stagedPhoto(f.cookies.viewer)
    return {
      values: { id: preview.stagingId },
      async untouched() {
        const own = await f.env.call('GET', preview.previewUrl, undefined, {
          cookie: f.cookies.viewer,
        })
        expect(own.status).toBe(200)
      },
    }
  },
  'GET /api/v1/users/{id}/avatar/{size}': async (f) => {
    const cookie = f.cookies.viewer
    const preview = await stagedPhoto(cookie)
    const crop = await f.env.call(
      'POST',
      '/api/v1/me/avatar/crop',
      { stagingId: preview.stagingId, x: 0, y: 0, size: 400 },
      { cookie },
    )
    expect(crop.status).toBe(200)
    const path = `/api/v1/users/${f.a.people.viewer.userId}/avatar/256`
    return {
      values: { id: f.a.people.viewer.userId, size: '256' },
      async untouched() {
        expect((await f.env.call('GET', path, undefined, { cookie })).status).toBe(200)
      },
    }
  },
  'GET /api/v1/me/exports/{id}/download': async (f) => {
    const id = randomUUID()
    const userId = f.a.people.viewer.userId
    const key = `users/${userId}/exports/${id}.zip`
    await createLocalDiskStorage({ root: f.env.web.mediaRoot }).put(
      key,
      Buffer.from('PK archive of the viewer'),
      { contentType: 'application/zip' },
    )
    await f.env.admin.pool.query(
      `insert into data_exports (id, user_id, status, storage_key, expires_at)
       values ($1, $2, 'ready', $3, now() + interval '1 day')`,
      [id, userId, key],
    )
    return {
      values: { id },
      async untouched() {
        const own = await f.env.call('GET', `/api/v1/me/exports/${id}/download`, undefined, {
          cookie: f.cookies.viewer,
        })
        expect(own.status).toBe(200)
        expect(await own.text()).toBe('PK archive of the viewer')
      },
    }
  },
  // a personal token of A's viewer (plan 10 Task M9): its hash only, never shown
  'DELETE /api/v1/me/api-tokens/{tokenId}': async (f) => {
    const id = randomUUID()
    await f.env.admin.pool.query(
      `insert into api_tokens (id, organization_id, user_id, name, token_hash, scopes)
       values ($1, $2, $3, 'Script di A', $4, '{read}')`,
      [id, f.a.id, f.a.people.viewer.userId, randomBytes(32)],
    )
    return {
      values: { tokenId: id },
      async untouched() {
        const { rows } = await f.env.admin.pool.query<{ revoked_at: Date | null }>(
          'select revoked_at from api_tokens where id = $1',
          [id],
        )
        expect(rows[0]?.revoked_at).toBeNull()
      },
    }
  },
  'POST /api/v1/links/{token}/complete': async (f) => {
    const { token, userId } = await f.reservedLink()
    return {
      values: { token },
      async untouched() {
        const { rows } = await f.env.admin.pool.query<{ used_at: Date | null }>(
          'select used_at from invites where reserved_user_id = $1',
          [userId],
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]?.used_at).toBeNull()
      },
    }
  },
}

/**
 * Not found, as if it did not exist. Exception: completing a link reserved for someone else
 * answers 401 "sign in with your account" (activation, Task 12): the link stays theirs.
 */
interface ForeignAnswer {
  status: number
  code: string
  /** tells this refusal apart from a missing session, which has the same code */
  message?: RegExp
}
const NOT_FOUND: ForeignAnswer = { status: 404, code: 'NOT_FOUND' }
const FOREIGN_ANSWER: Record<string, ForeignAnswer> = {
  'POST /api/v1/links/{token}/complete': {
    status: 401,
    code: 'UNAUTHENTICATED',
    message: /^Accedi con il tuo account/,
  },
}

/** Routes after which the caller no longer exists. */
const DISPOSABLE_CALLER = new Set(['DELETE /api/v1/me', 'POST /api/v1/me/password'])

const noIds: SampleIds = {
  org: '',
  workspace: '',
  target: '',
  newcomer: '',
  admin: '',
  email: '',
  invite: '',
  connection: '',
  account: '',
  media: '',
  upload: '',
  folder: '',
  post: '',
  label: '',
  template: '',
  group: '',
  note: '',
  planItem: '',
  shareLink: '',
  agent: '',
  bulkImport: '',
  postStats: '',
}

test('every personal route with a parameter has a case', () => {
  expect(personalRoutesWithIds.map(routeKey).filter((k) => !(k in OWNED_BY_ANOTHER))).toEqual([])
})

test.each(personalRoutesWithIds)(
  'user cannot act on data of another user via $method $path',
  async (route: ApiContract) => {
    const owned = OWNED_BY_ANOTHER[routeKey(route)]
    if (!owned) throw new Error(`no case for ${routeKey(route)}`)
    const target = await owned(fx)
    const r = await fx.env.call(
      route.method,
      fill(route.path, target.values),
      sampleBody(route, noIds),
      {
        cookie: fx.cookies.memberOfB,
      },
    )
    const expected = FOREIGN_ANSWER[routeKey(route)] ?? NOT_FOUND
    const text = await r.text()
    expect(r.status, text).toBe(expected.status)
    const { error } = JSON.parse(text) as ErrorJson
    expect(error.code).toBe(expected.code)
    if (expected.message) expect(error.message).toMatch(expected.message)
    await target.untouched()
  },
)

test.each(personalRoutesWithoutIds)(
  '$method $path answers about the caller only',
  async (route: ApiContract) => {
    const other = fx.a.people.viewer
    // deleting the account ends the caller: a person of its own, so later cases keep theirs
    const caller = DISPOSABLE_CALLER.has(routeKey(route))
      ? await fx.env.person(fx.b.id, 'member')
      : fx.b.member
    const cookie = await fx.env.signIn(caller)
    await fx.refreshReauth()
    const prepared = PREPARED_BODY[routeKey(route)]
    const body = prepared ? await prepared(cookie) : sampleBody(route, noIds)
    const r = await fx.env.call(route.method, route.path, body, { cookie })
    const text = await r.text()
    expect(r.status, text).toBe(200)
    expect(text).not.toContain(other.userId)
    expect(text).not.toContain(other.email)
    // the other person is still signed in
    expect(
      (await fx.env.call('GET', '/api/v1/me', undefined, { cookie: fx.cookies.viewer })).status,
    ).toBe(200)
  },
)
