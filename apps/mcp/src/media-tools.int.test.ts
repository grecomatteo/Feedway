import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  createApiToken,
  runUrlImport,
  type DownloadedFile,
  type McpServices,
} from '@app/application'
import {
  createAgentTokenVerifier,
  createLocalDiskStorage,
  createLogger,
  createTokenService,
  newSha256,
  systemClock,
  uuidV7Generator,
} from '@app/infrastructure'
import {
  imageFixture,
  seed,
  startAgentHarness,
  startTestDatabase,
  type AgentHarness,
  type TestDatabase,
} from '@app/infrastructure/testing'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { TEST_MEDIA_LIMITS, testServices } from '../tests/services.js'
import { createMcpApp, type McpApp } from './server.js'

// The library and the files from a chat (plan 10 Task M5, spec agenti e MCP §6.3, §8): the same
// library as the panel's, links that answer on the public address, downloads asked of the worker
// (played here by the queue, with a downloader that gives a photo), and nothing of another
// agency (the isolation battery, spec §10).

const PUBLIC = 'https://mcp.feedway.test'
const RESOURCE = `${PUBLIC}/mcp`

let tdb: TestDatabase
let admin: pg.Client
let harness: AgentHarness
let app: McpApp
let services: McpServices
let mediaRoot: string
let png: Buffer
const asked: { name: string; data: Record<string, unknown> }[] = []
/** What the fake worker downloads: a photo, or bytes that are not one. */
let served: () => Buffer = () => png

beforeAll(async () => {
  tdb = await startTestDatabase()
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  harness = await startAgentHarness(tdb, { publicUrl: PUBLIC })
  png = await imageFixture('photo.png')
  mediaRoot = await mkdtemp(join(tmpdir(), 'mcp-media-'))
  const logger = createLogger({ service: 'mcp', level: 'error' })
  const storage = createLocalDiskStorage({ root: mediaRoot })
  // the worker, in the same process: each download runs as soon as it is asked
  const queue: McpServices['queue'] = {
    send(name, data) {
      asked.push({ name, data: data as Record<string, unknown> })
      if (name === 'media.import_url')
        void runUrlImport(
          {
            uow: harness.uow,
            clock: systemClock,
            ids: uuidV7Generator,
            storage,
            queue: { send: () => Promise.resolve(null) },
            logger,
            sha256: newSha256,
            limits: TEST_MEDIA_LIMITS,
            downloader: {
              open: () => {
                const bytes = served()
                const file: DownloadedFile = {
                  body: Readable.from([bytes]),
                  close: () => undefined,
                  contentLength: bytes.length,
                  fileName: 'scaricata.png',
                  host: 'files.example.com',
                }
                return Promise.resolve(file)
              },
            },
          },
          data as never,
        )
      return Promise.resolve('job')
    },
  }
  services = testServices(harness, { logger, publicUrl: PUBLIC, mediaRoot, queue })
  app = createMcpApp({
    publicUrl: new URL(PUBLIC),
    tokens: createTokenService(),
    verifier: createAgentTokenVerifier({ db: harness.db, clock: systemClock, resource: RESOURCE }),
    services,
    logger,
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
  const ip = `198.51.100.${String(++ipSeq % 250)}`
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
    content: result.content as { type: string; mimeType?: string; data?: string }[],
    text: JSON.stringify(result.content),
  }
}

/** An agency with a client, a photo in its library (with its thumbnail) and its Owner. */
async function agency(name: string) {
  const organizationId = await seed(tdb.runtimeUrl, (s) => s.organization())
  const owner = await harness.person(organizationId, 'owner')
  const workspaceId = await seed(tdb.runtimeUrl, (s) => s.workspace(organizationId, { name }))
  const thumbKey = `org/${organizationId}/media/thumb-${workspaceId}/thumbnail.jpg`
  await createLocalDiskStorage({ root: mediaRoot }).put(thumbKey, png, {
    contentType: 'image/jpeg',
  })
  const mediaId = await seed(tdb.runtimeUrl, (s) =>
    s.media(organizationId, workspaceId, {
      uploadedBy: owner.id,
      kind: 'image',
      variants: [
        { purpose: 'thumbnail', storageKey: thumbKey, mime: 'image/jpeg', sizeBytes: png.length },
      ],
    }),
  )
  return { organizationId, owner, workspaceId, mediaId }
}

describe('the library from a chat', () => {
  test('search, a file with its thumbnail the model sees, folders', async () => {
    const a = await agency('Forno Luce')
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)

    const found = await call(client, 'search_media', { clientId: a.workspaceId })
    expect(found.isError, found.text).toBe(false)
    expect(found.body['files']).toEqual([
      expect.objectContaining({ mediaId: a.mediaId, kind: 'image', status: 'ready' }),
    ])

    const one = await call(client, 'get_media', { clientId: a.workspaceId, mediaId: a.mediaId })
    expect(one.isError, one.text).toBe(false)
    const image = one.content.find((c) => c.type === 'image')
    expect(image?.mimeType).toBe('image/jpeg')
    expect(Buffer.from(image?.data ?? '', 'base64')).toEqual(png)

    const folder = await call(client, 'create_folder', {
      clientId: a.workspaceId,
      name: 'Dicembre',
    })
    expect(folder.isError, folder.text).toBe(false)
    const folders = await call(client, 'list_folders', { clientId: a.workspaceId })
    expect(folders.body['folders']).toEqual([
      expect.objectContaining({ folderId: folder.body['folderId'], name: 'Dicembre' }),
    ])

    const ready = await call(client, 'wait_for_media', {
      clientId: a.workspaceId,
      mediaIds: [a.mediaId],
      timeoutSeconds: 0,
    })
    expect(ready.body).toMatchObject({ allReady: true, stillProcessing: 0 })
  })
})

describe('files into the library', () => {
  test('a page link on the public address, followed by its status', async () => {
    const a = await agency('Forno Luce')
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)
    const link = await call(client, 'create_upload_link', { clientId: a.workspaceId })
    expect(link.isError, link.text).toBe(false)
    expect(link.body['url']).toMatch(/^https:\/\/mcp\.feedway\.test\/carica\/[A-Za-z0-9_-]{43}$/)
    expect(link.body['maxFiles']).toBe(20)
    const { rows } = await admin.query<{
      kind: string
      connection_id: string
      client_name: string
    }>('select kind, connection_id, client_name from upload_links where id = $1', [
      link.body['linkId'],
    ])
    expect(rows[0]).toMatchObject({ kind: 'page', client_name: 'Claude' })
    expect(rows[0]?.connection_id).toMatch(/^[0-9a-f-]{36}$/)
    // the link carries its token: never kept as an answer to repeat
    const kept = await admin.query(
      `select 1 from idempotency_keys where organization_id = $1 and tool = 'create_upload_link'`,
      [a.organizationId],
    )
    expect(kept.rows).toHaveLength(0)
    const status = await call(client, 'get_upload_link_status', { linkId: link.body['linkId'] })
    expect(status.body).toMatchObject({ kind: 'page', status: 'open', files: [], failures: [] })
  })

  test('a declared PUT for an agent with the disk, checked before the bytes', async () => {
    const a = await agency('Forno Luce')
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)
    const ok = await call(client, 'create_upload_url', {
      clientId: a.workspaceId,
      name: 'pane.jpg',
      type: 'image/jpeg',
      sizeBytes: 123_456,
    })
    expect(ok.isError, ok.text).toBe(false)
    expect(ok.body['url']).toMatch(/\/carica\/[A-Za-z0-9_-]{43}\/file$/)
    expect(ok.body['command']).toContain(`curl -sS -T <file> "${String(ok.body['url'])}"`)
    // above Cloudflare's 100 MB a request, the command sends the file in pieces (ADR 029)
    const big = await call(client, 'create_upload_url', {
      clientId: a.workspaceId,
      name: 'reel.mp4',
      type: 'video/mp4',
      sizeBytes: 250_000_000,
    })
    expect(big.isError, big.text).toBe(false)
    const command = String(big.body['command'])
    expect(command).toContain('Content-Range: bytes')
    expect(command).toContain('s=250000000')
    expect(command).toContain(`"${String(big.body['url'])}"`)
    expect(command).not.toContain('-T <file>')
    const script = await call(client, 'create_upload_url', {
      clientId: a.workspaceId,
      name: 'x.html',
      type: 'text/html',
      sizeBytes: 10,
    })
    expect(script.body['code']).toBe('UNSUPPORTED_FILE_TYPE')
    const huge = await call(client, 'create_upload_url', {
      clientId: a.workspaceId,
      name: 'film.mp4',
      type: 'video/mp4',
      sizeBytes: TEST_MEDIA_LIMITS.maxVideoBytes + 1,
    })
    expect(huge.body['code']).toBe('FILE_TOO_LARGE')
  })

  test('a download from an address arrives through the worker', async () => {
    const a = await agency('Forno Luce')
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)
    served = () => png
    const got = await call(client, 'import_media_from_url', {
      clientId: a.workspaceId,
      url: 'https://www.dropbox.com/s/abc/pane.png?dl=0',
    })
    expect(got.isError, got.text).toBe(false)
    expect(got.body).toMatchObject({ kind: 'url', status: 'arrived', failures: [] })
    expect(got.body['files']).toEqual([
      expect.objectContaining({ name: 'scaricata.png', status: 'processing', kind: 'image' }),
    ])
    // the shared page became its file's download; the worker got the address, nobody else
    expect(asked.at(-1)).toMatchObject({
      name: 'media.import_url',
      data: { url: 'https://www.dropbox.com/s/abc/pane.png?dl=1' },
    })
    const plain = await call(client, 'import_media_from_url', {
      clientId: a.workspaceId,
      url: 'http://example.com/a.png',
    })
    expect(plain.body['code']).toBe('VALIDATION')
  })

  test('with a personal token a download arrives too (plan 10 Task M9)', async () => {
    const a = await agency('Forno Token')
    const now = new Date()
    const made = await createApiToken(
      { uow: harness.uow, clock: systemClock, ids: uuidV7Generator, tokens: createTokenService() },
      { id: a.owner.id },
      {
        id: 'sessione',
        userId: a.owner.id,
        createdAt: now,
        expiresAt: now,
        updatedAt: now,
        ipAddress: null,
        userAgent: null,
        authMethod: 'password',
        reauthenticatedAt: now,
      },
      {
        organizationId: a.organizationId,
        name: 'n8n',
        scopes: ['read', 'drafts'],
        expiresInDays: 30,
      },
      { ip: null },
    )
    const client = await clientFor(made.token)
    served = () => png
    const got = await call(client, 'import_media_from_url', {
      clientId: a.workspaceId,
      url: 'https://www.dropbox.com/s/abc/pane.png?dl=0',
    })
    expect(got.isError, got.text).toBe(false)
    expect(got.body).toMatchObject({ kind: 'url', status: 'arrived', failures: [] })
    await client.close()
  })

  test('ChatGPT’s attachment, and a page that is no file, refused with its reason', async () => {
    const a = await agency('Forno Luce')
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)
    served = () => png
    const got = await call(client, 'upload_media', {
      clientId: a.workspaceId,
      file: {
        download_url: 'https://files.oaiusercontent.com/file-abc?sig=x',
        file_id: 'file-abc',
        file_name: 'Pane del mattino.png',
      },
    })
    expect(got.isError, got.text).toBe(false)
    expect(got.body['files']).toEqual([
      expect.objectContaining({ name: 'Pane del mattino.png', status: 'processing' }),
    ])
    served = () => Buffer.from('<!doctype html><title>Accedi</title>')
    const refused = await call(client, 'upload_media', {
      clientId: a.workspaceId,
      file: { download_url: 'https://files.oaiusercontent.com/file-def' },
    })
    expect(refused.body).toMatchObject({
      status: 'failed',
      failures: [expect.objectContaining({ code: 'UNSUPPORTED_FILE_TYPE' })],
    })
  })

  test('a Viewer’s agent brings no file; another person’s link is not theirs', async () => {
    const a = await agency('Forno Luce')
    const viewer = await harness.person(a.organizationId, 'member')
    await seed(tdb.runtimeUrl, (s) =>
      s.workspaceMember(a.organizationId, a.workspaceId, viewer.id, 'viewer'),
    )
    const owners = await clientFor(
      (await harness.connect({ organizationId: a.organizationId, user: a.owner })).accessToken,
    )
    const link = await call(owners, 'create_upload_link', { clientId: a.workspaceId })
    const viewers = await clientFor(
      (await harness.connect({ organizationId: a.organizationId, user: viewer })).accessToken,
    )
    for (const [tool, args] of [
      ['create_upload_link', { clientId: a.workspaceId }],
      ['search_media', { clientId: a.workspaceId }],
      ['get_upload_link_status', { linkId: link.body['linkId'] }],
    ] as const) {
      const result = await call(viewers, tool, args)
      expect(result.body['code'], tool).toBe('NOT_FOUND')
    }
  })
})

/** Every file tool, called with another agency's ids (spec §10). */
const FILE_TOOL_PROBES: Record<
  string,
  (b: Awaited<ReturnType<typeof agency>> & { linkId: string }) => Body
> = {
  search_media: (b) => ({ clientId: b.workspaceId }),
  get_media: (b) => ({ clientId: b.workspaceId, mediaId: b.mediaId }),
  wait_for_media: (b) => ({ clientId: b.workspaceId, mediaIds: [b.mediaId], timeoutSeconds: 0 }),
  list_folders: (b) => ({ clientId: b.workspaceId }),
  create_folder: (b) => ({ clientId: b.workspaceId, name: 'Intrusa' }),
  create_upload_link: (b) => ({ clientId: b.workspaceId }),
  create_upload_url: (b) => ({
    clientId: b.workspaceId,
    name: 'a.jpg',
    type: 'image/jpeg',
    sizeBytes: 10,
  }),
  get_upload_link_status: (b) => ({ linkId: b.linkId }),
  import_media_from_url: (b) => ({ clientId: b.workspaceId, url: 'https://example.com/a.png' }),
  upload_media: (b) => ({
    clientId: b.workspaceId,
    file: { download_url: 'https://files.oaiusercontent.com/file-x' },
  }),
}

describe('isolation between agencies', () => {
  test('every file tool with another agency’s ids is «not found», and changes nothing', async () => {
    const a = await agency('Forno Luce')
    const b = await agency('Concorrente')
    const bAgent = await harness.connect({ organizationId: b.organizationId, user: b.owner })
    const bLink = await call(await clientFor(bAgent.accessToken), 'create_upload_link', {
      clientId: b.workspaceId,
    })
    const agent = await harness.connect({ organizationId: a.organizationId, user: a.owner })
    const client = await clientFor(agent.accessToken)
    const count = async () =>
      (
        await admin.query<{ n: string }>(
          `select (select count(*) from upload_links where organization_id = $1) +
                  (select count(*) from media where organization_id = $1) +
                  (select count(*) from library_folders where organization_id = $1) as n`,
          [b.organizationId],
        )
      ).rows[0]?.n
    const before = await count()
    const sent = asked.length
    for (const [tool, probe] of Object.entries(FILE_TOOL_PROBES)) {
      const result = await call(client, tool, probe({ ...b, linkId: String(bLink.body['linkId']) }))
      expect(result.body['code'], tool).toBe('NOT_FOUND')
      expect(result.text, tool).not.toContain('Concorrente')
    }
    // A's client with B's file
    const crossed = await call(client, 'get_media', { clientId: a.workspaceId, mediaId: b.mediaId })
    expect(crossed.body['code']).toBe('NOT_FOUND')
    expect(await count()).toBe(before)
    expect(asked.length).toBe(sent)
  })
})
