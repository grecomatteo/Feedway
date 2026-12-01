import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { MODULES, type McpServices } from '@app/application'
import type { AgentScope, WorkspaceRole } from '@app/domain'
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
import { createMcpApp, type McpApp } from '../src/server.js'
import { testServices } from './services.js'

// What the tests of the tools of tasks M6–M8 share: the MCP server of the modules over real
// tokens and Postgres, a queue that keeps what it was sent, and an agency with a client, its
// accounts and its files ready to be posted.

export const PUBLIC = 'https://mcp.feedway.test'
export const PANEL = 'https://pannello.feedway.test'

/** A day far enough ahead for the checks, in the agency's zone (Rome). */
export const WHEN = { localDate: '2027-06-10', localTime: '18:00' }

/** A video ready to go as a reel, as the worker leaves it. */
export const READY_VIDEO = {
  kind: 'video',
  format: 'mp4',
  sizeBytes: 40_000_000,
  width: 1080,
  height: 1920,
  durationMs: 20_000,
  fps: 30,
  videoCodec: 'h264',
  audioCodec: 'aac',
  faststart: true,
}

export interface SentJob {
  name: string
  data: unknown
}

export interface ToolsEnv {
  tdb: TestDatabase
  admin: pg.Client
  harness: AgentHarness
  app: McpApp
  services: McpServices
  sent: SentJob[]
  close(): Promise<void>
}

export async function startToolsEnv(): Promise<ToolsEnv> {
  const tdb = await startTestDatabase()
  const admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  const harness = await startAgentHarness(tdb, { publicUrl: PUBLIC })
  const sent: SentJob[] = []
  const logger = createLogger({ service: 'mcp', level: 'error' })
  const mediaRoot = await mkdtemp(join(tmpdir(), 'mcp-tools-'))
  const services = testServices(harness, {
    logger,
    publicUrl: PUBLIC,
    mediaRoot,
    queue: {
      send: (name, data) => {
        sent.push({ name, data })
        return Promise.resolve(null)
      },
    },
  })
  const app = createMcpApp({
    publicUrl: new URL(PUBLIC),
    tokens: createTokenService(),
    verifier: createAgentTokenVerifier({
      db: harness.db,
      clock: systemClock,
      resource: `${PUBLIC}/mcp`,
    }),
    services,
    logger,
    modules: MODULES,
    version: 'test',
  })
  return {
    tdb,
    admin,
    harness,
    app,
    services,
    sent,
    async close() {
      await app.close()
      await harness.close()
      await admin.end()
      await tdb.stop()
      await rm(mediaRoot, { recursive: true, force: true })
    },
  }
}

let ipSeq = 0

/** The official client, its requests served by the app in this process. */
export async function clientFor(
  env: ToolsEnv,
  token: string,
  opts: { views?: boolean } = {},
): Promise<Client> {
  ipSeq += 1
  const ip = `203.0.${String(Math.floor(ipSeq / 250))}.${String(ipSeq % 250)}`
  const transport = new StreamableHTTPClientTransport(new URL(`${PUBLIC}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (input, init) => env.app.fetch(new Request(input, init), ip),
    onInsufficientScope: 'throw',
  })
  // a chat that draws the previews declares MCP Apps (plan 10 Task M11)
  const client = new Client(
    { name: 'prova', version: '1.0.0' },
    opts.views
      ? {
          // declared with each request, as the 2026 revision does
          versionNegotiation: { mode: 'auto' },
          capabilities: {
            extensions: {
              'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] },
            },
          },
        }
      : {},
  )
  await client.connect(transport)
  return client
}

export type Body = Record<string, unknown>

export interface ToolAnswer {
  isError: boolean
  body: Body
  text: string
}

export async function call(client: Client, name: string, args: Body = {}): Promise<ToolAnswer> {
  const result = await client.callTool({ name, arguments: args })
  return {
    isError: result.isError === true,
    body: (result.structuredContent ?? {}) as Body,
    text: JSON.stringify(result.content),
  }
}

/** A change the triggers allow only to the platform (settings of the agency). */
export async function asSystem(env: ToolsEnv, text: string, values: unknown[]): Promise<void> {
  await env.admin.query('begin')
  try {
    await env.admin.query(`select set_config('app.scope', 'system', true)`)
    await env.admin.query(text, values)
    await env.admin.query('commit')
  } catch (error) {
    await env.admin.query('rollback')
    throw error
  }
}

export interface Agency {
  organizationId: string
  workspaceId: string
  slug: string
  /** Instagram and Facebook, healthy, in the client */
  instagram: string
  facebook: string
}

/** An agency with a client, two healthy accounts in it and the plan turned on. */
export async function agencyWithClient(env: ToolsEnv): Promise<Agency> {
  const { organizationId, workspaceId, instagram, facebook } = await seed(
    env.tdb.runtimeUrl,
    async (s) => {
      const organizationId = await s.organization()
      const workspaceId = await s.workspace(organizationId, { name: 'Forno Luce' })
      return {
        organizationId,
        workspaceId,
        instagram: await s.account(organizationId, {
          platform: 'instagram',
          workspaceIds: [workspaceId],
        }),
        facebook: await s.account(organizationId, {
          platform: 'facebook',
          workspaceIds: [workspaceId],
        }),
      }
    },
  )
  await env.admin.query(
    "update social_accounts set health = 'ok', username = 'forno.luce' where id = $1",
    [instagram],
  )
  await env.admin.query(
    "update social_accounts set health = 'ok', name = 'Forno Luce Pagina' where id = $1",
    [facebook],
  )
  await asSystem(
    env,
    `update organizations set settings = jsonb_set(settings, '{modules}',
       coalesce(settings->'modules', '{}'::jsonb) || '{"plan": true}'::jsonb) where id = $1`,
    [organizationId],
  )
  const { rows } = await env.admin.query<{ slug: string }>(
    'select slug from workspaces where id = $1',
    [workspaceId],
  )
  return { organizationId, workspaceId, slug: rows[0]?.slug ?? '', instagram, facebook }
}

/** A ready video of the client, as the worker leaves it: each one its own bytes. */
export async function readyVideo(env: ToolsEnv, agency: Agency, uploadedBy: string) {
  const id = await seed(env.tdb.runtimeUrl, (s) =>
    s.media(agency.organizationId, agency.workspaceId, { uploadedBy }),
  )
  await env.admin.query('update media set analysis = $2, checks = $3, sha256 = $4 where id = $1', [
    id,
    JSON.stringify(READY_VIDEO),
    JSON.stringify({ fixes: [], warnings: [] }),
    randomBytes(32).toString('hex'),
  ])
  return id
}

/**
 * An agent connected for a person: the agency's Owner unless a role is given, a member with
 * that role on the client otherwise.
 */
export async function agentOf(
  env: ToolsEnv,
  agency: Agency,
  opts: { role?: WorkspaceRole | 'owner'; scopes?: AgentScope[] } = {},
) {
  const role = opts.role ?? 'owner'
  const person = await env.harness.person(
    agency.organizationId,
    role === 'owner' ? 'owner' : 'member',
  )
  if (role !== 'owner')
    await seed(env.tdb.runtimeUrl, (s) =>
      s.workspaceMember(agency.organizationId, agency.workspaceId, person.id, role),
    )
  const agent = await env.harness.connect({
    organizationId: agency.organizationId,
    user: person,
    clientName: 'Claude',
    ...(opts.scopes && { scopes: opts.scopes }),
  })
  return { ...agent, client: await clientFor(env, agent.accessToken) }
}
