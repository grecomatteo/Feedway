import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { seed } from '@app/infrastructure/testing'
import { startApiEnv } from './identity-env.js'
import type { ApiEnv, ErrorJson, Person } from './identity-env.js'

// The client's links over HTTP (plan 10 Task 4, spec §11.10): created with the token shown once,
// listed without it, changed, given and taken a password, revoked; the limit of 20 active links,
// an archived client, a day already over and the activity log. Who may do it is in the matrix.

const PUBLIC = 'https://pubblico.example.test'

let env: ApiEnv
let org: { id: string; slug: string }
type Who = 'manager' | 'editor'
const people = {} as Record<Who, Person>
const cookies = {} as Record<Who, string>
let forno: string, gino: string, archived: string

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
) {
  const r = await env.call(method, path, body, { cookie: cookies[who] })
  const text = await r.text()
  return { status: r.status, text, json: text === '' ? null : (JSON.parse(text) as unknown) }
}
type Answer = ReturnType<typeof call>

async function ok<T = Link>(answer: Answer): Promise<T> {
  const r = await answer
  expect(r.status, r.text).toBe(200)
  return r.json as T
}

async function refused(answer: Answer, status: number, code: string) {
  const r = await answer
  expect(r.status, r.text).toBe(status)
  expect((r.json as ErrorJson).error.code, r.text).toBe(code)
  return r.json as ErrorJson
}

interface Link {
  id: string
  label: string
  options: Record<string, unknown>
  locked: boolean
  expiresOn: string | null
  expiresAt: string | null
  revokedAt: string | null
  state: string
  viewCount: number
  url?: string
}

const links = (workspaceId = forno) =>
  `/api/v1/orgs/${org.slug}/workspaces/${workspaceId}/share-links`
const create = (body: Record<string, unknown> = {}, workspaceId = forno) =>
  call('manager', 'POST', links(workspaceId), { label: 'Per Marco', ...body })

beforeAll(async () => {
  env = await startApiEnv('share-links', { publicUrl: PUBLIC })
  org = await env.agency()
  for (const key of ['manager', 'editor'] as const) people[key] = await env.person(org.id, 'member')
  ;({ forno, gino, archived } = await seed(env.tdb.runtimeUrl, async (s) => {
    const f = await s.workspace(org.id, { name: 'Forno Luce' })
    const g = await s.workspace(org.id, { name: 'Pizzeria Da Gino' })
    const a = await s.workspace(org.id, { name: 'Vecchio cliente', archived: true })
    for (const ws of [f, g, a])
      for (const key of Object.keys(people) as Who[])
        await s.workspaceMember(org.id, ws, people[key].userId, key)
    return { forno: f, gino: g, archived: a }
  }))
  for (const key of Object.keys(people) as Who[]) cookies[key] = await env.signIn(people[key])
}, 300_000)

afterAll(async () => {
  await env.stop()
})

async function auditOf(linkId: string) {
  const { rows } = await env.admin.pool.query<{ action: string; data: unknown }>(
    `select action, data from audit_log where entity = 'share_link' and entity_id = $1
      order by created_at, id`,
    [linkId],
  )
  return rows
}

describe('a link', () => {
  test('is created with the defaults and its address shown once; the list never has the token', async () => {
    const created = await ok(create())
    expect(created).toMatchObject({
      label: 'Per Marco',
      options: { caption: true, previews: true, published: true, plan: true, nextDays: null },
      locked: false,
      expiresOn: null,
      state: 'active',
      viewCount: 0,
    })
    expect(created.url).toMatch(new RegExp(`^${PUBLIC}/share/[A-Za-z0-9]{32}$`))
    const token = created.url?.split('/').pop() ?? ''
    const list = await call('manager', 'GET', links())
    expect(list.status).toBe(200)
    expect(list.text).not.toContain(token)
    expect((list.json as { publicUrlConfigured: boolean }).publicUrlConfigured).toBe(true)
    // only the hash is stored
    const { rows } = await env.admin.pool.query<{ token_hash: Buffer }>(
      'select token_hash from share_links where id = $1',
      [created.id],
    )
    expect(rows[0]?.token_hash.toString('utf8')).not.toContain(token)
    expect(await auditOf(created.id)).toEqual([{ action: 'share_link.created', data: {} }])
  })

  test('expires at the end of its last day in the agency’s zone; a day already over is refused', async () => {
    const summer = await ok(create({ expiresOn: '2099-07-31' }))
    expect(summer).toMatchObject({ expiresOn: '2099-07-31', expiresAt: '2099-07-31T22:00:00.000Z' })
    const winter = await ok(create({ expiresOn: '2099-12-31' }))
    expect(winter).toMatchObject({ expiresOn: '2099-12-31', expiresAt: '2099-12-31T23:00:00.000Z' })
    const error = await refused(create({ expiresOn: '2020-01-01' }), 422, 'VALIDATION')
    expect(error).toMatchObject({ error: { issues: [{ path: ['expiresOn'] }] } })
  })

  test('takes the options it names; an unknown one or a value out of the list is refused', async () => {
    const created = await ok(create({ options: { caption: false, nextDays: 30 } }))
    expect(created.options).toMatchObject({ caption: false, previews: true, nextDays: 30 })
    await refused(create({ options: { nextDays: 45 } }), 422, 'VALIDATION')
    await refused(create({ options: { notes: true } }), 422, 'VALIDATION')
    await refused(create({ label: '   ' }), 422, 'VALIDATION')
    await refused(create({ password: 'corta' }), 422, 'VALIDATION')
  })

  test('changes, and a new password closes the sessions of the old one', async () => {
    const created = await ok(create({ password: 'una password lunga' }))
    expect(created.locked).toBe(true)
    const version = async () =>
      (
        await env.admin.pool.query<{ password_version: number }>(
          'select password_version from share_links where id = $1',
          [created.id],
        )
      ).rows[0]?.password_version
    expect(await version()).toBe(1)
    const path = `${links()}/${created.id}`
    const renamed = await ok(
      call('manager', 'PATCH', path, { label: 'Per Anna', options: { plan: false } }),
    )
    expect(renamed).toMatchObject({ label: 'Per Anna', options: { plan: false }, locked: true })
    expect(await version()).toBe(1)
    await ok(call('manager', 'PATCH', path, { password: 'un’altra password' }))
    expect(await version()).toBe(2)
    expect(await ok(call('manager', 'PATCH', path, { password: null }))).toMatchObject({
      locked: false,
    })
    expect(await version()).toBe(3)
    // nothing to change: nothing written
    await ok(call('manager', 'PATCH', path, { label: 'Per Anna', password: null }))
    expect(await version()).toBe(3)
    expect(await auditOf(created.id)).toEqual([
      { action: 'share_link.created', data: {} },
      { action: 'share_link.updated', data: { fields: ['label', 'options'] } },
      { action: 'share_link.password_changed', data: { removed: false } },
      { action: 'share_link.password_changed', data: { removed: true } },
    ])
  })

  test('is revoked once, and then changes no more', async () => {
    const created = await ok(create())
    const path = `${links()}/${created.id}`
    const revoked = await ok(call('manager', 'DELETE', path))
    expect(revoked).toMatchObject({ state: 'revoked' })
    expect(revoked.revokedAt).not.toBeNull()
    expect(await ok(call('manager', 'DELETE', path))).toEqual(revoked)
    await refused(call('manager', 'PATCH', path, { label: 'Ancora' }), 409, 'CONFLICT')
    expect((await auditOf(created.id)).map((r) => r.action)).toEqual([
      'share_link.created',
      'share_link.revoked',
    ])
  })

  test('of another client is not found under this one', async () => {
    const created = await ok(create({}, gino))
    await refused(call('manager', 'DELETE', `${links()}/${created.id}`), 404, 'NOT_FOUND')
  })
})

describe('the limits', () => {
  test('at most 20 active links per client: a revoked one makes room', async () => {
    const active = async () =>
      (await ok<{ items: Link[] }>(call('manager', 'GET', links(gino)))).items.filter(
        (l) => l.state === 'active',
      )
    // the client may have links of the tests above: fill it up to 20
    for (let i = (await active()).length; i < 20; i += 1)
      await ok(create({ label: `Link ${String(i)}` }, gino))
    expect((await refused(create({}, gino), 409, 'CONFLICT')).error.reason).toBe(
      'share_links_limit',
    )
    const [first] = await active()
    await ok(call('manager', 'DELETE', `${links(gino)}/${first?.id ?? ''}`))
    await ok(create({}, gino))
  })

  test('an expired link given a later day counts as a new one for the limit', async () => {
    const full = await ok<{ items: Link[] }>(call('manager', 'GET', links(gino)))
    const active = full.items.filter((l) => l.state === 'active')
    expect(active).toHaveLength(20)
    // one of them expires (written directly: a day already over cannot be chosen)
    const [gone] = active
    await env.admin.pool.query(
      "update share_links set expires_at = now() - interval '1 day' where id = $1",
      [gone?.id],
    )
    await ok(create({}, gino))
    const path = `${links(gino)}/${gone?.id ?? ''}`
    expect(
      (await refused(call('manager', 'PATCH', path, { expiresOn: null }), 409, 'CONFLICT')).error
        .reason,
    ).toBe('share_links_limit')
    // its name still changes: it stays expired
    expect(await ok(call('manager', 'PATCH', path, { label: 'Scaduto' }))).toMatchObject({
      state: 'expired',
    })
  })

  test('an Editor sees the client but not its links', async () => {
    await refused(call('editor', 'GET', links()), 403, 'FORBIDDEN')
    await refused(call('editor', 'POST', links(), { label: 'Mio' }), 403, 'FORBIDDEN')
  })

  test('an archived client gets no new link and changes none, but may still revoke one', async () => {
    await refused(create({}, archived), 409, 'CONFLICT')
    // a link sent before the archiving (written directly: the client is archived already)
    const { rows } = await env.admin.pool.query<{ id: string }>(
      `insert into share_links (id, organization_id, workspace_id, token_hash, label, created_by)
       values (gen_random_uuid(), $1, $2, sha256(gen_random_uuid()::text::bytea), 'Vecchio', $3)
       returning id`,
      [org.id, archived, people.manager.userId],
    )
    const path = `${links(archived)}/${rows[0]?.id ?? ''}`
    await refused(call('manager', 'PATCH', path, { label: 'Nuovo' }), 409, 'CONFLICT')
    expect(await ok(call('manager', 'DELETE', path))).toMatchObject({ state: 'revoked' })
  })
})
