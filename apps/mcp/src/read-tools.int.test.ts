import { randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createPost } from '@app/application'
import type { OrgActor } from '@app/domain'
import {
  createAgentTokenVerifier,
  createLogger,
  createTokenService,
  systemClock,
} from '@app/infrastructure'
import {
  seed,
  startAgentHarness,
  startTestDatabase,
  type AgentHarness,
  type TestDatabase,
} from '@app/infrastructure/testing'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { testServices } from '../tests/services.js'
import { createMcpApp, type McpApp } from './server.js'

// The reading tools (plan 10 Task M4, spec agenti e MCP §6.1, §6.2, §6.7) end to end: real
// tokens, the official client, Postgres. Each tool answers what the panel shows the person, and
// nothing of another agency (the isolation battery, spec §10).

const PUBLIC = 'https://mcp.feedway.test'
const RESOURCE = `${PUBLIC}/mcp`

let tdb: TestDatabase
let admin: pg.Client
let harness: AgentHarness
let app: McpApp

beforeAll(async () => {
  tdb = await startTestDatabase()
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  harness = await startAgentHarness(tdb, { publicUrl: PUBLIC })
  const services = testServices(harness, {
    logger: createLogger({ service: 'mcp', level: 'error' }),
    publicUrl: PUBLIC,
    mediaRoot: await mkdtemp(join(tmpdir(), 'mcp-read-')),
  })
  app = createMcpApp({
    publicUrl: new URL(PUBLIC),
    tokens: createTokenService(),
    verifier: createAgentTokenVerifier({ db: harness.db, clock: systemClock, resource: RESOURCE }),
    services,
    logger: services.logger,
    version: 'test',
  })
})
afterAll(async () => {
  await app.close()
  await harness.close()
  await admin.end()
  await tdb.stop()
})

let ipSeq = 0
async function clientFor(token: string): Promise<Client> {
  const ip = `203.0.113.${String(++ipSeq % 250)}`
  const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (input, init) => app.fetch(new Request(input, init), ip),
  })
  const client = new Client({ name: 'prova', version: '1.0.0' })
  await client.connect(transport)
  return client
}

type Body = Record<string, unknown>
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args })
  return {
    isError: result.isError === true,
    body: (result.structuredContent ?? {}) as Body,
    text: JSON.stringify(result.content),
  }
}

/** Tomorrow in Rome, as the tools take dates. */
const tomorrow = () => {
  const d = new Date(Date.now() + 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(d)
}

const actorOf = (organizationId: string, userId: string, orgRole: OrgActor['orgRole']) => ({
  organizationId,
  userId,
  orgRole,
  memberships: new Map(),
  platformRole: null,
})

/** An agency with a client, an Instagram account and a draft for tomorrow at 18:00. */
async function agencyWithPost(name: string, caption: string) {
  const organizationId = await seed(tdb.runtimeUrl, (s) => s.organization())
  const owner = await harness.person(organizationId, 'owner')
  const workspaceId = await seed(tdb.runtimeUrl, (s) => s.workspace(organizationId, { name }))
  const accountId = await seed(tdb.runtimeUrl, (s) =>
    s.account(organizationId, { workspaceIds: [workspaceId] }),
  )
  const post = await createPost(
    harness,
    actorOf(organizationId, owner.id, 'owner'),
    {
      workspaceId,
      type: 'photo',
      caption: { common: caption },
      destinations: [{ accountId }],
      when: { localDate: tomorrow(), localTime: '18:00' },
    },
    { ip: null },
  )
  return { organizationId, owner, workspaceId, accountId, postId: post.id }
}

/** A notification of the agency for the person, as the dispatcher writes it. */
async function notification(organizationId: string, userId: string, workspaceId: string) {
  const id = randomUUID()
  await admin.query(
    `insert into notifications (id, organization_id, user_id, event_id, kind, level, workspace_id,
                                payload)
     values ($1, $2, $3, $4, 'bulk.completed', 'info', $5, '{}')`,
    [id, organizationId, userId, randomUUID(), workspaceId],
  )
  return id
}

describe('what the panel shows, read from a chat', () => {
  test('a client found by an approximate name, its card and its accounts', async () => {
    const a = await agencyWithPost('Forno Luce', 'Pane caldo da domani')
    await seed(tdb.runtimeUrl, (s) => s.workspace(a.organizationId, { name: 'Fornaci Rossi' }))
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)

    const byInitials = await call(client, 'find_client', { query: 'FL' })
    const candidates = byInitials.body['candidates'] as Body[]
    expect(candidates[0]).toMatchObject({ id: a.workspaceId, name: 'Forno Luce' })
    const vague = (await call(client, 'find_client', { query: 'forn' })).body[
      'candidates'
    ] as Body[]
    expect(vague.map((c) => c['name']).sort()).toEqual(['Fornaci Rossi', 'Forno Luce'])

    const list = await call(client, 'list_clients')
    expect((list.body['clients'] as Body[]).map((c) => c['name']).sort()).toEqual([
      'Fornaci Rossi',
      'Forno Luce',
    ])

    const card = await call(client, 'get_client', { clientId: a.workspaceId })
    expect(card.isError).toBe(false)
    expect(card.body).toMatchObject({ id: a.workspaceId, name: 'Forno Luce', archived: false })
    expect(String(card.body['panelUrl'])).toMatch(/^https:\/\/pannello\.feedway\.test\/.+\/spazi\//)
    expect((card.body['latestPosts'] as Body[])[0]).toMatchObject({
      id: a.postId,
      state: 'draft',
    })

    const accounts = await call(client, 'list_accounts', { clientId: a.workspaceId })
    const profiles = accounts.body['profiles'] as { accounts: Body[] }[]
    expect(profiles[0]?.accounts[0]).toMatchObject({ id: a.accountId, platform: 'instagram' })
  })

  test('the calendar, «Oggi», a post and its outcome, with dates written out in Rome', async () => {
    const a = await agencyWithPost('Forno Luce', 'Focaccia del giovedì')
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)
    const day = tomorrow()

    const calendar = await call(client, 'get_calendar', { from: day, to: day })
    expect(calendar.isError).toBe(false)
    const [post] = calendar.body['posts'] as Body[]
    expect(post).toMatchObject({ postId: a.postId, clientId: a.workspaceId, status: 'draft' })
    const when = post?.['when'] as Body
    expect(when).toMatchObject({ localDate: day, localTime: '18:00' })
    expect(String(when['text'])).toMatch(/, 18:00, ora di Roma$/)
    expect(post?.['caption']).toBe('Focaccia del giovedì')

    const today = await call(client, 'get_today')
    expect(today.isError).toBe(false)
    expect(today.body['draftsToFinish']).toMatchObject({ total: 1 })

    const listed = await call(client, 'list_posts', { clientId: a.workspaceId, text: 'focaccia' })
    expect((listed.body['posts'] as Body[]).map((p) => p['postId'])).toEqual([a.postId])
    const none = await call(client, 'list_posts', { clientId: a.workspaceId, text: 'pizza' })
    expect(none.body['posts']).toEqual([])
    // a caption per platform is searched by its text, never by the platform's name
    await admin.query(
      `update posts set caption_by_platform = '{"instagram": "Pane nero di Castelvetrano"}'
       where id = $1`,
      [a.postId],
    )
    const own = await call(client, 'list_posts', { clientId: a.workspaceId, text: 'pane nero' })
    expect((own.body['posts'] as Body[]).map((p) => p['postId'])).toEqual([a.postId])
    const platform = await call(client, 'list_posts', {
      clientId: a.workspaceId,
      text: 'instagram',
    })
    expect(platform.body['posts']).toEqual([])

    const full = await call(client, 'get_post', { clientId: a.workspaceId, postId: a.postId })
    expect(full.body).toMatchObject({
      postId: a.postId,
      version: 1,
      caption: { common: 'Focaccia del giovedì' },
      destinations: [{ accountId: a.accountId, platform: 'instagram', status: 'draft' }],
    })

    const outcome = await call(client, 'get_post_outcome', {
      clientId: a.workspaceId,
      postId: a.postId,
    })
    expect(outcome.isError).toBe(false)
    expect((outcome.body['activity'] as Body[])[0]).toMatchObject({ kind: 'post.created' })

    expect((await call(client, 'list_issues')).body).toEqual({ issues: [], truncated: false })
    const slot = await call(client, 'next_free_slot', { clientId: a.workspaceId })
    expect(slot.body).toEqual({ slot: null })
  })

  test('the activity log, the notifications of this agency only', async () => {
    const a = await agencyWithPost('Forno Luce', 'Cornetti')
    const b = await agencyWithPost('Altra agenzia', 'Altro')
    // the same person works in both agencies; the connection is for the first
    await seed(tdb.runtimeUrl, (s) => s.member(b.organizationId, a.owner.id, 'admin'))
    const mine = await notification(a.organizationId, a.owner.id, a.workspaceId)
    const theirs = await notification(b.organizationId, a.owner.id, b.workspaceId)
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)

    const log = await call(client, 'get_activity', { clientId: a.workspaceId })
    expect((log.body['entries'] as Body[]).map((e) => e['action'])).toContain('post.created')

    const listed = await call(client, 'list_notifications')
    expect(listed.isError).toBe(false)
    expect((listed.body['notifications'] as Body[]).map((n) => n['notificationId'])).toEqual([mine])
    const marked = await call(client, 'mark_notifications_read', { notificationIds: [theirs] })
    expect(marked.body).toEqual({ marked: 0 })
    expect((await call(client, 'mark_notifications_read', { all: true })).body).toEqual({
      marked: 1,
    })
    const { rows } = await admin.query<{ id: string; read: boolean }>(
      'select id, read_at is not null as read from notifications where id = any($1)',
      [[mine, theirs]],
    )
    expect(Object.fromEntries(rows.map((r) => [r.id, r.read]))).toEqual({
      [mine]: true,
      [theirs]: false,
    })
  })
})

describe('roles: an agent never sees more than the person in the panel', () => {
  test('a Member sees only their clients, and not the activity log', async () => {
    const a = await agencyWithPost('Forno Luce', 'Segreto')
    const agent = await harness.connect({ organizationId: a.organizationId, role: 'member' })
    const client = await clientFor(agent.accessToken)
    expect((await call(client, 'list_clients')).body['clients']).toEqual([])
    for (const [tool, args] of [
      ['get_client', { clientId: a.workspaceId }],
      ['list_accounts', { clientId: a.workspaceId }],
      ['list_posts', { clientId: a.workspaceId }],
      ['get_post', { clientId: a.workspaceId, postId: a.postId }],
      ['next_free_slot', { clientId: a.workspaceId }],
    ] as const) {
      const result = await call(client, tool, args)
      expect(result.body['code'], tool).toBe('NOT_FOUND')
      expect(result.text, tool).not.toContain('Segreto')
    }
    const calendar = await call(client, 'get_calendar', { from: tomorrow(), to: tomorrow() })
    expect(calendar.body['posts']).toEqual([])
    expect((await call(client, 'get_activity')).body['code']).toBe('FORBIDDEN')
  })

  test('a Viewer of the client reads its posts, never its files’ names', async () => {
    const a = await agencyWithPost('Forno Luce', 'Per chi guarda')
    const viewer = await harness.person(a.organizationId, 'member')
    await seed(tdb.runtimeUrl, (s) =>
      s.workspaceMember(a.organizationId, a.workspaceId, viewer.id, 'viewer'),
    )
    const agent = await harness.connect({ organizationId: a.organizationId, user: viewer })
    const client = await clientFor(agent.accessToken)
    const post = await call(client, 'get_post', { clientId: a.workspaceId, postId: a.postId })
    expect(post.body).toMatchObject({ caption: { common: 'Per chi guarda' } })
    expect((await call(client, 'get_activity', { clientId: a.workspaceId })).body['code']).toBe(
      'FORBIDDEN',
    )
  })
})

/**
 * The isolation battery of the reading tools (spec §10): each one, called with ids of another
 * agency, answers «not found» and says nothing of it.
 */
const READ_TOOL_PROBES: Record<
  string,
  (other: Awaited<ReturnType<typeof agencyWithPost>>) => Body
> = {
  get_client: (o) => ({ clientId: o.workspaceId }),
  list_accounts: (o) => ({ clientId: o.workspaceId }),
  list_posts: (o) => ({ clientId: o.workspaceId }),
  get_post: (o) => ({ clientId: o.workspaceId, postId: o.postId }),
  get_post_outcome: (o) => ({ clientId: o.workspaceId, postId: o.postId }),
  next_free_slot: (o) => ({ clientId: o.workspaceId }),
  get_calendar: (o) => ({ from: tomorrow(), to: tomorrow(), clientId: o.workspaceId }),
  get_today: (o) => ({ clientId: o.workspaceId }),
  list_issues: (o) => ({ clientId: o.workspaceId }),
  get_activity: (o) => ({ clientId: o.workspaceId }),
}

describe('isolation between agencies', () => {
  test('every reading tool with another agency’s ids is «not found»', async () => {
    const a = await agencyWithPost('Forno Luce', 'Nostro')
    const b = await agencyWithPost('Concorrente', 'Del concorrente')
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)
    for (const [tool, probe] of Object.entries(READ_TOOL_PROBES)) {
      const result = await call(client, tool, probe(b))
      expect(result.body['code'], tool).toBe('NOT_FOUND')
      expect(result.text, tool).not.toContain('Concorrente')
      expect(result.text, tool).not.toContain('Del concorrente')
    }
    // the tools without ids read only this agency
    for (const tool of ['find_client', 'list_clients', 'list_notifications']) {
      const result = await call(client, tool, tool === 'find_client' ? { query: 'conc' } : {})
      expect(result.isError, tool).toBe(false)
      expect(result.text, tool).not.toContain('Concorrente')
    }
  })
})
