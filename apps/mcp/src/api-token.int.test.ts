import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  createApiToken,
  defineMcpTool,
  MODULES,
  revokeMyApiToken,
  type ApiTokensDeps,
  type ModuleDefinition,
} from '@app/application'
import {
  createAgentTokenVerifier,
  createLogger,
  createTokenService,
  systemClock,
  uuidV7Generator,
} from '@app/infrastructure'
import {
  startAgentHarness,
  startTestDatabase,
  seed,
  type AgentHarness,
  type TestDatabase,
} from '@app/infrastructure/testing'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { testServices } from '../tests/services.js'
import { createMcpApp, type McpApp } from './server.js'

// A personal token on `/mcp` (plan 10 Task M9, spec agenti e MCP §4.4): `claude -p`, the Agent
// SDK and scripts that cannot do OAuth send `Authorization: Bearer fwp_…`. Same tools, same
// limits, same answers as an agent's connection; its scopes only a new token changes.

const PUBLIC = 'https://mcp.feedway.test'
const RESOURCE = `${PUBLIC}/mcp`

let tdb: TestDatabase
let admin: pg.Client
let harness: AgentHarness
let app: McpApp
let tokenDeps: ApiTokensDeps
const writes = new Map<string, number>()

const testModule: ModuleDefinition = {
  name: 'test-token-tools',
  permissions: [],
  queues: [],
  mcpTools: [
    defineMcpTool({
      name: 'test_token_write',
      title: 'Scrivi di prova',
      description: 'Strumento di prova che scrive: conta quante volte è stato eseguito davvero.',
      scope: 'drafts',
      annotations: { readOnly: false, destructive: false, idempotent: false },
      input: z.strictObject({ note: z.string().max(100) }),
      output: z.strictObject({ run: z.number() }),
      run(_ctx, input) {
        const run = (writes.get(input.note) ?? 0) + 1
        writes.set(input.note, run)
        return Promise.resolve({ run })
      },
    }),
    defineMcpTool({
      name: 'test_token_schedule',
      title: 'Programma di prova',
      description: 'Strumento di prova che vuole il permesso di programmare.',
      scope: 'schedule',
      annotations: { readOnly: false, destructive: true, idempotent: false },
      input: z.strictObject({}),
      output: z.strictObject({ ok: z.boolean() }),
      run: () => Promise.resolve({ ok: true }),
    }),
    defineMcpTool({
      name: 'test_token_publish',
      title: 'Pubblica di prova',
      description: 'Strumento di prova che vuole il permesso di pubblicare subito.',
      scope: 'publish',
      annotations: { readOnly: false, destructive: true, idempotent: false },
      input: z.strictObject({}),
      output: z.strictObject({ ok: z.boolean() }),
      run: () => Promise.resolve({ ok: true }),
    }),
  ],
}

beforeAll(async () => {
  tdb = await startTestDatabase()
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  harness = await startAgentHarness(tdb, { publicUrl: PUBLIC })
  tokenDeps = {
    uow: harness.uow,
    clock: systemClock,
    ids: uuidV7Generator,
    tokens: createTokenService(),
  }
  app = createMcpApp({
    publicUrl: new URL(PUBLIC),
    verifier: createAgentTokenVerifier({ db: harness.db, clock: systemClock, resource: RESOURCE }),
    tokens: createTokenService(),
    services: testServices(harness, {
      logger: createLogger({ service: 'mcp', level: 'error' }),
      publicUrl: PUBLIC,
      mediaRoot: await mkdtemp(join(tmpdir(), 'mcp-api-token-')),
    }),
    logger: createLogger({ service: 'mcp', level: 'error' }),
    modules: [...MODULES, testModule],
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
const nextIp = () => `203.0.113.${String(++ipSeq % 250)}`

/** A person's token in a new agency, made as «Il mio account» makes it. */
async function personalToken(scopes: string[]) {
  const organizationId = await seed(tdb.runtimeUrl, (s) => s.organization())
  const person = await harness.person(organizationId, 'member')
  const now = new Date()
  const made = await createApiToken(
    tokenDeps,
    { id: person.id },
    {
      id: 'sessione',
      userId: person.id,
      createdAt: now,
      expiresAt: now,
      updatedAt: now,
      ipAddress: null,
      userAgent: null,
      authMethod: 'password',
      reauthenticatedAt: now,
    },
    { organizationId, name: 'Script di prova', scopes, expiresInDays: 30 },
    { ip: null },
  )
  return { ...made, organizationId, userId: person.id }
}

async function clientFor(token: string): Promise<Client> {
  const ip = nextIp()
  const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (input, init) => app.fetch(new Request(input, init), ip),
    onInsufficientScope: 'throw',
  })
  const client = new Client({ name: 'script', version: '1.0.0' })
  await client.connect(transport)
  return client
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args })
  return {
    isError: result.isError === true,
    body: (result.structuredContent ?? {}) as Record<string, unknown>,
  }
}

const post = (token: string) =>
  app.fetch(
    new Request(RESOURCE, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }),
    nextIp(),
  )

describe('a personal token on /mcp', () => {
  test('acts for its person and agency, named in the context as the token', async () => {
    const made = await personalToken(['read', 'drafts'])
    const client = await clientFor(made.token)
    const context = await call(client, 'get_context')
    expect(context.isError).toBe(false)
    expect(JSON.stringify(context.body)).toContain('Script di prova')
    const tools = (await client.listTools()).tools.map((t) => t.name)
    expect(tools).toContain('test_token_write')
    await client.close()
  })

  test('a write runs once for its key, as an agent’s', async () => {
    const made = await personalToken(['read', 'drafts'])
    const client = await clientFor(made.token)
    const args = { note: 'una', idempotencyKey: 'chiave-di-prova-1' }
    const first = await call(client, 'test_token_write', args)
    const again = await call(client, 'test_token_write', args)
    expect(first).toEqual({ isError: false, body: { run: 1 } })
    expect(again).toEqual(first)
    expect(writes.get('una')).toBe(1)
    await client.close()
  })

  test('a scope the token lacks is TOKEN_SCOPE_MISSING, never a sign-in; one the agency forbids stays SCOPE_NOT_ALLOWED', async () => {
    const made = await personalToken(['read', 'drafts'])
    const client = await clientFor(made.token)
    const missing = await call(client, 'test_token_schedule')
    expect(missing.isError).toBe(true)
    expect(missing.body['code']).toBe('TOKEN_SCOPE_MISSING')
    const forbidden = await call(client, 'test_token_publish')
    expect(forbidden.body['code']).toBe('SCOPE_NOT_ALLOWED')
    await client.close()
  })

  test('a ceiling lower than the token’s scopes wins at every call', async () => {
    const made = await personalToken(['read', 'drafts'])
    // as if the row changed without the use case, which would revoke the token
    await admin.query('begin')
    await admin.query(`select set_config('app.scope', 'system', true)`)
    await admin.query(
      `update organizations set settings = jsonb_set(settings, '{agents}', '{"maxScope":"read"}') where id = $1`,
      [made.organizationId],
    )
    await admin.query('commit')
    const client = await clientFor(made.token)
    expect((await call(client, 'test_token_write', { note: 'tetto' })).body['code']).toBe(
      'SCOPE_NOT_ALLOWED',
    )
    await client.close()
  })

  test('revoked, unknown or malformed, it is 401 like a bad OAuth token', async () => {
    const made = await personalToken(['read'])
    expect((await post(made.token)).status).toBe(200)
    await revokeMyApiToken(tokenDeps, { id: made.userId }, made.item.id, { ip: null })
    expect((await post(made.token)).status).toBe(401)
    expect((await post(`fwp_${'x'.repeat(43)}`)).status).toBe(401)
    expect((await post('fwp_corto')).status).toBe(401)
  })
})
