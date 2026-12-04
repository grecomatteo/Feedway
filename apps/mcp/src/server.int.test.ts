import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  defineMcpTool,
  MODULES,
  revokeAgentConnection,
  type McpServices,
  type ModuleDefinition,
  type Tx,
} from '@app/application'
import { DomainError } from '@app/domain'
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
  type ConnectedAgent,
  type TestDatabase,
} from '@app/infrastructure/testing'
import {
  Client,
  InsufficientScopeError,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { testServices } from '../tests/services.js'
import { BAD_TOKENS_PER_MINUTE, createMcpApp, type McpApp } from './server.js'

// The MCP server end to end (plan 10 Task M3, spec agenti e MCP §10): real tokens from the real
// authorization server, the official MCP client, Postgres. A test module adds tools that write,
// fail and read an agency's data, since the first real ones (task M4 onwards) are not here yet.

const PUBLIC = 'https://mcp.feedway.test'
const RESOURCE = `${PUBLIC}/mcp`

let tdb: TestDatabase
let admin: pg.Client
let harness: AgentHarness
let app: McpApp
let logs = ''
/** How many times the test write ran, by its note. */
const writes = new Map<string, number>()

const testModule: ModuleDefinition = {
  name: 'test-tools',
  permissions: [],
  queues: [],
  mcpTools: [
    defineMcpTool({
      name: 'test_write_note',
      title: 'Scrivi una nota di prova',
      description: 'Strumento di prova che scrive: conta quante volte è stato eseguito davvero.',
      scope: 'drafts',
      annotations: { readOnly: false, destructive: false, idempotent: false },
      input: z.strictObject({ note: z.string().max(100) }),
      output: z.strictObject({ note: z.string(), run: z.number() }),
      run(_ctx, input) {
        if (input.note === 'fallisce') throw new DomainError('VALIDATION', 'Nota non valida')
        const run = (writes.get(input.note) ?? 0) + 1
        writes.set(input.note, run)
        return Promise.resolve({ note: input.note, run })
      },
    }),
    defineMcpTool({
      name: 'test_publish_now',
      title: 'Pubblica di prova',
      description: 'Strumento di prova che vuole il permesso di pubblicare subito.',
      scope: 'publish',
      annotations: { readOnly: false, destructive: true, idempotent: false },
      input: z.strictObject({}),
      output: z.strictObject({ ok: z.boolean() }),
      run: () => Promise.resolve({ ok: true }),
    }),
    defineMcpTool({
      name: 'test_read_workspace',
      title: 'Leggi un cliente di prova',
      description:
        'Strumento di prova che legge un cliente per id, come faranno gli strumenti veri.',
      scope: 'read',
      annotations: { readOnly: true, destructive: false, idempotent: true },
      input: z.strictObject({ workspaceId: z.string() }),
      output: z.strictObject({ name: z.string() }),
      async run({ call, services }, input) {
        const found = await services.uow.run(
          { organizationId: call.organization.id, userId: call.person.id },
          (tx) => tx.workspaces.findVisibleById(call.actor, input.workspaceId),
        )
        if (!found) throw new DomainError('NOT_FOUND', 'Cliente non trovato')
        return { name: found.name }
      },
    }),
    defineMcpTool({
      name: 'test_crash',
      title: 'Errore di prova',
      description: 'Strumento di prova che fallisce in modo inatteso, con un dettaglio interno.',
      scope: 'read',
      annotations: { readOnly: true, destructive: false, idempotent: true },
      input: z.strictObject({}),
      output: z.strictObject({}),
      run: () => Promise.reject(new Error('dettaglio-interno-di-prova')),
    }),
  ],
}

const mediaRoot = mkdtempSync(join(tmpdir(), 'mcp-server-'))

function appWith(modules: readonly ModuleDefinition[]): McpApp {
  const destination = new Writable({
    write(chunk: Buffer, _enc, cb) {
      logs += chunk.toString()
      cb()
    },
  })
  const logger = createLogger({ service: 'mcp', level: 'debug', destination })
  const services: McpServices = testServices(harness, { logger, publicUrl: PUBLIC, mediaRoot })
  return createMcpApp({
    publicUrl: new URL(PUBLIC),
    verifier: createAgentTokenVerifier({ db: harness.db, clock: systemClock, resource: RESOURCE }),
    tokens: createTokenService(),
    services,
    logger,
    modules,
    version: 'test',
  })
}

beforeAll(async () => {
  tdb = await startTestDatabase()
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  harness = await startAgentHarness(tdb, { publicUrl: PUBLIC })
  app = appWith([...MODULES, testModule])
})
afterAll(async () => {
  await app.close()
  await harness.close()
  await admin.end()
  await tdb.stop()
})

let ipSeq = 0
const nextIp = () => `198.51.${String(Math.floor(++ipSeq / 250))}.${String(ipSeq % 250)}`

/** The official client, its requests served by the app in this process. */
async function clientFor(token: string, opts: { app?: McpApp; ip?: string } = {}): Promise<Client> {
  const ip = opts.ip ?? nextIp()
  const server = opts.app ?? app
  const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (input, init) => server.fetch(new Request(input, init), ip),
    onInsufficientScope: 'throw',
  })
  const client = new Client({ name: 'prova', version: '1.0.0' })
  await client.connect(transport)
  return client
}

/** A change the triggers allow only to the platform (suspension, settings). */
async function asSystem(text: string, values: unknown[]) {
  await admin.query('begin')
  try {
    await admin.query(`select set_config('app.scope', 'system', true)`)
    await admin.query(text, values)
    await admin.query('commit')
  } catch (error) {
    await admin.query('rollback')
    throw error
  }
}

const raw = (path: string, init: RequestInit = {}, ip = nextIp()) =>
  app.fetch(new Request(`${PUBLIC}${path}`, init), ip)

async function agency() {
  return seed(tdb.runtimeUrl, (s) => s.organization())
}

type Structured = Record<string, unknown>
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args })
  return {
    isError: result.isError === true,
    body: (result.structuredContent ?? {}) as Structured,
    text: JSON.stringify(result.content),
  }
}

describe('the public surface', () => {
  test('the protected resource metadata name the resource and the issuer (RFC 9728)', async () => {
    for (const path of [
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource',
    ]) {
      const res = await raw(path)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        resource: RESOURCE,
        authorization_servers: [`${PUBLIC}/api/auth`],
        scopes_supported: ['offline_access', 'read', 'drafts', 'schedule', 'publish'],
        bearer_methods_supported: ['header'],
        resource_name: 'Feedway',
      })
    }
    expect(
      (await raw('/.well-known/oauth-protected-resource/mcp', { method: 'POST' })).status,
    ).toBe(405)
    for (const path of ['/', '/api/v1/me', '/mcp/x', '/api/auth/oauth2/token'])
      expect((await raw(path)).status, path).toBe(404)
  })

  test('without a token: 401 with the address of the metadata, so the client can sign in', async () => {
    const res = await raw('/mcp', {
      method: 'POST',
      body: '{}',
      headers: { 'content-type': 'application/json' },
    })
    expect(res.status).toBe(401)
    const challenge = res.headers.get('www-authenticate') ?? ''
    expect(challenge).toMatch(/^Bearer /)
    expect(challenge).toContain(
      `resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource/mcp"`,
    )
  })

  test('an address that keeps sending bad tokens waits, a valid token from it does not', async () => {
    const agent = await harness.connect({ organizationId: await agency() })
    const ip = nextIp()
    const bad = () =>
      raw(
        '/mcp',
        { method: 'POST', headers: { authorization: 'Bearer non-valido' }, body: '{}' },
        ip,
      )
    for (let i = 0; i < BAD_TOKENS_PER_MINUTE; i++) expect((await bad()).status).toBe(401)
    const stopped = await bad()
    expect(stopped.status).toBe(429)
    expect(Number(stopped.headers.get('retry-after'))).toBeGreaterThan(0)
    const valid = await raw(
      '/mcp',
      { method: 'POST', headers: { authorization: `Bearer ${agent.accessToken}` }, body: '{}' },
      ip,
    )
    expect([401, 429]).not.toContain(valid.status)
  })

  test('a client of the 2025 protocol, without sessions, is served too', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const res = await raw('/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${agent.accessToken}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'vecchio', version: '1' },
        },
      }),
    })
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('"serverInfo"')
  })
})

describe('who calls', () => {
  test('get_context: the person, the agency, the scopes of the connection and the time', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId, role: 'admin' })
    const client = await clientFor(agent.accessToken)
    expect(client.getInstructions()).toContain('get_context')
    const { isError, body } = await call(client, 'get_context')
    expect(isError).toBe(false)
    expect(body['person']).toEqual({ id: agent.userId, name: 'Anna Rossi' })
    expect(body['role']).toBe('admin')
    expect(body['agency']).toMatchObject({ id: orgId, timeZone: 'Europe/Rome' })
    expect(body['connection']).toEqual({
      app: 'Claude',
      scopes: ['read', 'drafts', 'schedule'],
      maxScope: 'schedule',
    })
    expect((body['now'] as Structured)['text']).toMatch(
      /^\S+ \d+ \S+ \d{4}, \d{2}:\d{2}, ora di Roma$/,
    )
    // «ultimo uso» in the panel
    const { rows } = await admin.query<{ last_used_at: Date | null }>(
      'select last_used_at from agent_connections where organization_id = $1 and user_id = $2',
      [orgId, agent.userId],
    )
    expect(rows[0]?.last_used_at).not.toBeNull()
  })

  test('a token works only in its agency: another agency’s ids are «not found»', async () => {
    const orgA = await agency()
    const orgB = await agency()
    const workspaceA = await seed(tdb.runtimeUrl, (s) => s.workspace(orgA, { name: 'Forno Luce' }))
    const workspaceB = await seed(tdb.runtimeUrl, (s) => s.workspace(orgB, { name: 'Altro' }))
    const agent = await harness.connect({ organizationId: orgA, role: 'owner' })
    const client = await clientFor(agent.accessToken)
    expect((await call(client, 'test_read_workspace', { workspaceId: workspaceA })).body).toEqual({
      name: 'Forno Luce',
    })
    const other = await call(client, 'test_read_workspace', { workspaceId: workspaceB })
    expect(other.isError).toBe(true)
    expect(other.body['code']).toBe('NOT_FOUND')
    expect(other.text).not.toContain('Altro')
  })

  test('a connection revoked in the panel stops the very next call', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const client = await clientFor(agent.accessToken)
    expect((await call(client, 'get_context')).isError).toBe(false)
    const [row] = (
      await admin.query<{ id: string }>(
        'select id from agent_connections where user_id = $1 and revoked_at is null',
        [agent.userId],
      )
    ).rows
    await revokeAgentConnection(
      harness.agents,
      {
        userId: agent.userId,
        organizationId: orgId,
        orgRole: 'member',
        memberships: new Map(),
        platformRole: null,
      },
      row?.id ?? '',
      { ip: null },
    )
    await expect(call(client, 'get_context')).rejects.toThrow()
    expect((await bearer(agent.accessToken)).status).toBe(401)
  })

  const bearer = (token: string) =>
    raw('/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    })

  test('without touching the connection: a person disabled, agents turned off, a token expired', async () => {
    const check = async (change: (agent: ConnectedAgent) => Promise<unknown>) => {
      const orgId = await agency()
      const agent = await harness.connect({ organizationId: orgId })
      expect((await bearer(agent.accessToken)).status).not.toBe(401)
      await change(agent)
      expect((await bearer(agent.accessToken)).status).toBe(401)
    }
    await check((a) =>
      admin.query(`update organization_members set status = 'disabled' where user_id = $1`, [
        a.userId,
      ]),
    )
    await check((a) =>
      asSystem(
        `update organizations set settings = settings || '{"agents":{"enabled":false}}' where id = $1`,
        [a.organizationId],
      ),
    )
    await check((a) =>
      admin.query(
        `update oauth_access_tokens set expires_at = now() - interval '1 second' where user_id = $1`,
        [a.userId],
      ),
    )
    // the refresh token is not an access token
    await check(async (a) => {
      expect((await bearer(a.refreshToken)).status).toBe(401)
      await admin.query(`update oauth_access_tokens set revoked = now() where user_id = $1`, [
        a.userId,
      ])
    })
  })

  test('a token refreshed keeps working; an agency suspended answers 403', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const renewed = await harness.refresh(agent)
    expect((await call(await clientFor(renewed), 'get_context')).isError).toBe(false)
    await asSystem(
      `update organizations set status = 'suspended', suspended_at = now() where id = $1`,
      [orgId],
    )
    const res = await bearer(renewed)
    expect(res.status).toBe(403)
    expect(((await res.json()) as Structured)['error']).toBe('access_denied')
  })
})

describe('scopes', () => {
  test('a missing scope the agency allows asks the client to widen the grant (step-up)', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId, scopes: ['read'] })
    const client = await clientFor(agent.accessToken)
    const error = await client
      .callTool({ name: 'test_write_note', arguments: { note: 'step-up' } })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(InsufficientScopeError)
    expect((error as Error).message).toMatch(/drafts/)
    expect(writes.get('step-up')).toBeUndefined()
  })

  test('a scope the agency does not allow is an answer, not a new sign-in', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const result = await call(await clientFor(agent.accessToken), 'test_publish_now')
    expect(result.isError).toBe(true)
    expect(result.body['code']).toBe('SCOPE_NOT_ALLOWED')
    expect(String(result.body['hint'])).toContain('Owner')
  })

  test('a scope taken away from the connection counts at once, whatever the token says', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    await admin.query(
      `update agent_connections set scopes = array['read'] where user_id = $1 and revoked_at is null`,
      [agent.userId],
    )
    const client = await clientFor(agent.accessToken)
    expect(
      ((await call(client, 'get_context')).body['connection'] as Structured)['scopes'],
    ).toEqual(['read'])
    await expect(
      client.callTool({ name: 'test_write_note', arguments: { note: 'tolto' } }),
    ).rejects.toBeInstanceOf(InsufficientScopeError)
  })
})

describe('writes, limits, errors', () => {
  test('the same key and input answer the same without running twice; another input is refused', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const client = await clientFor(agent.accessToken)
    const first = await call(client, 'test_write_note', {
      note: 'uno',
      idempotencyKey: 'chiave-0001',
    })
    const again = await call(client, 'test_write_note', {
      note: 'uno',
      idempotencyKey: 'chiave-0001',
    })
    expect(first.body).toEqual({ note: 'uno', run: 1 })
    expect(again.body).toEqual(first.body)
    expect(writes.get('uno')).toBe(1)
    const reused = await call(client, 'test_write_note', {
      note: 'due',
      idempotencyKey: 'chiave-0001',
    })
    expect(reused.body['code']).toBe('IDEMPOTENCY_KEY_REUSED')
    // without a key, an immediate retry of the same input is the same call
    await call(client, 'test_write_note', { note: 'senza-chiave' })
    await call(client, 'test_write_note', { note: 'senza-chiave' })
    expect(writes.get('senza-chiave')).toBe(1)
    // another connection has its own keys
    const other = await harness.connect({ organizationId: orgId })
    await call(await clientFor(other.accessToken), 'test_write_note', {
      note: 'uno',
      idempotencyKey: 'chiave-0001',
    })
    expect(writes.get('uno')).toBe(2)
  })

  test('a failed write frees its key: the agent may correct and retry', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const client = await clientFor(agent.accessToken)
    const failed = await call(client, 'test_write_note', {
      note: 'fallisce',
      idempotencyKey: 'chiave-0002',
    })
    expect(failed.body).toMatchObject({ code: 'VALIDATION', message: 'Nota non valida' })
    expect(String(failed.body['hint'])).not.toBe('')
    const { rows } = await admin.query('select 1 from idempotency_keys where key = $1', [
      'chiave-0002',
    ])
    expect(rows).toHaveLength(0)
  })

  test('a call that outlives its claim never overwrites the claim taken after it', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const [row] = (
      await admin.query<{ id: string }>('select id from agent_connections where user_id = $1', [
        agent.userId,
      ])
    ).rows
    const ref = { organizationId: orgId, connectionId: row?.id ?? '', key: 'chiave-lenta' }
    const keys = <T>(fn: (tx: Tx) => Promise<T>) =>
      harness.uow.run({ organizationId: orgId, userId: agent.userId }, fn)
    const call = { tool: 'test_write_note', inputHash: 'h' }
    const a = new Date('2026-11-30T10:00:00.000Z')
    const b = new Date('2026-11-30T10:06:00.000Z')
    expect(
      await keys((tx) =>
        tx.idempotencyKeys.claim(ref, {
          ...call,
          now: a,
          expiresAt: new Date(a.getTime() + 300_000),
        }),
      ),
    ).toEqual({ state: 'claimed' })
    // A ran past its five minutes: B takes the key
    expect(
      await keys((tx) =>
        tx.idempotencyKeys.claim(ref, {
          ...call,
          now: b,
          expiresAt: new Date(b.getTime() + 300_000),
        }),
      ),
    ).toEqual({ state: 'claimed' })
    // A ends now: neither its answer nor its failure touches B's claim
    await keys((tx) =>
      tx.idempotencyKeys.complete(ref, a, { from: 'a' }, new Date(b.getTime() + 60_000)),
    )
    await keys((tx) => tx.idempotencyKeys.release(ref, a))
    const { rows } = await admin.query<{ status: string; created_at: Date }>(
      'select status, created_at from idempotency_keys where key = $1',
      ['chiave-lenta'],
    )
    expect(rows).toEqual([{ status: 'running', created_at: b }])
    await keys((tx) =>
      tx.idempotencyKeys.complete(ref, b, { from: 'b' }, new Date(b.getTime() + 60_000)),
    )
    const done = await admin.query<{ response: unknown }>(
      'select response from idempotency_keys where key = $1',
      ['chiave-lenta'],
    )
    expect(done.rows).toEqual([{ response: { from: 'b' } }])
  })

  test('a connection over its limit waits the seconds it is told', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const client = await clientFor(agent.accessToken)
    const [row] = (
      await admin.query<{ id: string }>('select id from agent_connections where user_id = $1', [
        agent.userId,
      ])
    ).rows
    for (let i = 0; i < 120; i++)
      await harness.rateLimiter.hit(`mcp:${row?.id ?? ''}:read`, 120, 60_000)
    const limited = await call(client, 'get_context')
    expect(limited.body['code']).toBe('RATE_LIMITED')
    expect(limited.body['retryAfterSeconds']).toBeGreaterThan(0)
    // the writes have their own allowance
    expect((await call(client, 'test_write_note', { note: 'limite' })).isError).toBe(false)
  })

  test('an unexpected failure tells the agent nothing of it; the log has it, never the token', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const result = await call(await clientFor(agent.accessToken), 'test_crash')
    expect(result.body['code']).toBe('INTERNAL')
    expect(result.text).not.toContain('dettaglio-interno')
    // the log has the failure for whoever looks into it, never the token
    expect(logs).toContain('dettaglio-interno-di-prova')
    expect(logs).not.toContain(agent.accessToken)
  })

  test('an unknown field is refused, never ignored', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const client = await clientFor(agent.accessToken)
    const result = await client
      .callTool({ name: 'get_context', arguments: { organizationId: 'altro' } })
      .then(
        (r) => r.isError === true,
        () => true,
      )
    expect(result).toBe(true)
  })
})

describe('the tools of the modules', () => {
  test('tools/list, as the clients see it: a change shows here', async () => {
    const orgId = await agency()
    const agent = await harness.connect({ organizationId: orgId })
    const client = await clientFor(agent.accessToken, { app: appWith(MODULES) })
    const { tools } = await client.listTools()
    await expect(JSON.stringify(tools, null, 2) + '\n').toMatchFileSnapshot(
      '__snapshots__/tools-list.json',
    )
  })

  test('every tool of the modules has its isolation probe (spec §10)', () => {
    // A tool that takes ids is called with another agency's ones and must answer NOT_FOUND
    // (task M4 onwards); a tool without ids is listed here with null.
    const probes: Record<string, string | null> = {
      get_context: null,
      // plan 10 Tasks M6–M8: probed in the test file named
      check_post: 'post-tools.int.test.ts',
      create_post_draft: 'post-tools.int.test.ts',
      update_post_draft: 'post-tools.int.test.ts',
      schedule_post: 'post-tools.int.test.ts',
      reschedule_post: 'post-tools.int.test.ts',
      unschedule_post: 'post-tools.int.test.ts',
      cancel_post: 'post-tools.int.test.ts',
      duplicate_post: 'post-tools.int.test.ts',
      delete_draft: 'post-tools.int.test.ts',
      add_post_note: 'post-tools.int.test.ts',
      list_post_notes: 'post-tools.int.test.ts',
      list_caption_templates: 'post-tools.int.test.ts',
      list_labels: 'post-tools.int.test.ts',
      publish_now: 'post-tools.int.test.ts',
      retry_destination: 'post-tools.int.test.ts',
      list_plan: 'plan-tools.int.test.ts',
      preview_plan_import: 'plan-tools.int.test.ts',
      confirm_plan_import: 'plan-tools.int.test.ts',
      create_plan_item: 'plan-tools.int.test.ts',
      update_plan_item: 'plan-tools.int.test.ts',
      move_plan_item: 'plan-tools.int.test.ts',
      remove_plan_item: 'plan-tools.int.test.ts',
      prepare_plan_items: 'plan-tools.int.test.ts',
      preview_bulk_schedule: 'bulk-tools.int.test.ts',
      confirm_bulk_schedule: 'bulk-tools.int.test.ts',
      get_bulk_import: 'bulk-tools.int.test.ts',
      undo_bulk_import: 'bulk-tools.int.test.ts',
      // plan 10 Task M4: probed in read-tools.int.test.ts
      ...Object.fromEntries(
        [
          'find_client',
          'list_clients',
          'get_client',
          'list_accounts',
          'list_posts',
          'get_post',
          'get_post_outcome',
          'list_issues',
          'next_free_slot',
          'get_today',
          'get_calendar',
          'list_notifications',
          'mark_notifications_read',
          'get_activity',
        ].map((name) => [name, 'read-tools.int.test.ts']),
      ),
      // plan 12b Task S5: probed in insights-tools.int.test.ts
      ...Object.fromEntries(
        [
          'get_insights',
          'get_top_posts',
          'get_post_insights',
          'refresh_insights',
          'export_insights',
        ].map((name) => [name, 'insights-tools.int.test.ts']),
      ),
      // plan 10 Task M5: probed in media-tools.int.test.ts
      ...Object.fromEntries(
        [
          'search_media',
          'get_media',
          'wait_for_media',
          'list_folders',
          'create_folder',
          'create_upload_link',
          'create_upload_url',
          'get_upload_link_status',
          'import_media_from_url',
          'upload_media',
        ].map((name) => [name, 'media-tools.int.test.ts']),
      ),
    }
    const names = MODULES.flatMap((m) => m.mcpTools ?? []).map((t) => t.name)
    expect(names.sort()).toEqual(Object.keys(probes).sort())
  })
})
