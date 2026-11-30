import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import pg from 'pg'
import type { OrgActor, WorkspaceRole } from '@app/domain'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  DownloadError,
  getUploadLinkStatus,
  importMediaFromUrl,
  type DownloadedFile,
  type UrlDownloader,
} from '@app/application'
import {
  createDb,
  createLocalDiskStorage,
  createLogger,
  createUnitOfWork,
  newSha256,
  systemClock,
  uuidV7Generator,
  type DbHandle,
} from '@app/infrastructure'
import {
  imageFixture,
  seed,
  startTestDatabase,
  type TestDatabase,
} from '@app/infrastructure/testing'
import { MEDIA_LIMITS } from '../../tests/media-tools.js'
import { recordingQueue } from '../../tests/accounts-jobs.js'
import type { JobHandlerDeps } from '../job-handler.js'
import { mediaImportUrl } from './media-import-url.js'

// `media.import_url` (plan 10 Task M5): the file an agent asked for arrives in the library as the
// person who asked; whatever is refused is written on the link, once.

let tdb: TestDatabase
let handle: DbHandle
let admin: pg.Client
let org: string, workspace: string, owner: string, viewer: string
const storage = createLocalDiskStorage({ root: await mkdtemp(join(tmpdir(), 'media-import-')) })
const logger = createLogger({ service: 'worker', level: 'error' })
let uow: ReturnType<typeof createUnitOfWork>
const queue = recordingQueue()
let png: Buffer

/** Gives the bytes as the address would, and remembers what was asked. */
function fakeDownloader(answer: () => DownloadedFile): UrlDownloader & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    open(url) {
      asked.push(url)
      return Promise.resolve(answer())
    },
  }
}

const chunks = (bytes: Buffer) => Readable.from([bytes.subarray(0, 10), bytes.subarray(10)])

/** How many downloads were ended by `close()`: every one, read or refused. */
let closed = 0

const file = (bytes: Buffer, fileName: string | null = 'forno.png'): DownloadedFile => ({
  body: chunks(bytes),
  close: () => {
    closed += 1
  },
  contentLength: bytes.length,
  fileName,
  host: 'cdn.example.com',
})

function deps(downloader: UrlDownloader): JobHandlerDeps {
  return {
    logger,
    uow,
    clock: systemClock,
    ids: uuidV7Generator,
    storage,
    queue,
    media: { downloader, sha256: newSha256, limits: MEDIA_LIMITS },
  } as unknown as JobHandlerDeps
}

const actorOf = (userId: string, role: 'owner' | 'member'): OrgActor => ({
  userId,
  platformRole: null,
  organizationId: org,
  orgRole: role,
  memberships: new Map<string, WorkspaceRole>(role === 'member' ? [[workspace, 'viewer']] : []),
})

async function ask(url = 'https://cdn.example.com/forno.png', userId = owner) {
  const sent = queue.sent.length
  const { linkId } = await importMediaFromUrl(
    { uow, clock: systemClock, ids: uuidV7Generator, queue, limits: MEDIA_LIMITS },
    actorOf(userId, userId === viewer ? 'member' : 'owner'),
    { workspaceId: workspace, url, agent: { connectionId: null, clientName: 'ChatGPT' } },
  )
  const job = queue.sent[sent]
  expect(job?.name).toBe('media.import_url')
  return { linkId, data: job?.data as { organizationId: string; linkId: string; url: string } }
}

const status = (linkId: string, userId = owner) =>
  getUploadLinkStatus(
    { uow, clock: systemClock },
    actorOf(userId, userId === viewer ? 'member' : 'owner'),
    { linkId },
  )

beforeAll(async () => {
  tdb = await startTestDatabase()
  handle = createDb(tdb.runtimeUrl, { max: 2, applicationName: 'media-import' })
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  uow = createUnitOfWork({ db: handle.db, ids: uuidV7Generator, logger })
  png = await imageFixture('photo.png')
  ;({ org, workspace, owner, viewer } = await seed(tdb.runtimeUrl, async (s) => {
    const org = await s.organization()
    const owner = await s.user()
    await s.member(org, owner, 'owner')
    const viewer = await s.user()
    await s.member(org, viewer, 'member')
    const workspace = await s.workspace(org)
    await s.workspaceMember(org, workspace, viewer, 'viewer')
    return { org, workspace, owner, viewer }
  }))
}, 120_000)

afterAll(async () => {
  await admin.end()
  await handle.close()
  await tdb.stop()
})

test('a file from an address enters the library as the person’s, processing', async () => {
  const { linkId, data } = await ask()
  // a Drive or Dropbox page becomes its file's address before the job
  expect(data.url).toBe('https://cdn.example.com/forno.png')
  const downloader = fakeDownloader(() => file(png))
  await mediaImportUrl({ id: 'lavoro', data }, deps(downloader))
  const seen = await status(linkId)
  expect(seen.failures).toEqual([])
  expect(seen.state).toBe('full')
  expect(seen.media).toHaveLength(1)
  const media = seen.media[0]
  expect(media).toMatchObject({
    originalName: 'forno.png',
    status: 'processing',
    mime: 'image/png',
    sizeBytes: png.length,
    uploadedBy: owner,
    workspaceId: workspace,
  })
  const { rows } = await admin.query<{ sha256: string }>('select sha256 from media where id = $1', [
    media?.id,
  ])
  expect(rows[0]?.sha256).toMatch(/^[0-9a-f]{64}$/)
  expect(queue.sent.at(-1)).toMatchObject({ name: 'media.process', data: { mediaId: media?.id } })

  // the same job again downloads nothing: the link was used
  await mediaImportUrl({ id: 'lavoro', data }, deps(downloader))
  expect(downloader.asked).toHaveLength(1)
})

test('not a photo or a video: refused on the link, nothing stored', async () => {
  const { linkId, data } = await ask()
  const html = Buffer.from('<!doctype html><html><body>Accedi a Google Drive</body></html>')
  const before = closed
  await mediaImportUrl({ id: 'lavoro', data }, deps(fakeDownloader(() => file(html, 'view'))))
  // the download refused after its first bytes is ended, not left to its timer
  expect(closed).toBe(before + 1)
  const seen = await status(linkId)
  expect(seen.media).toEqual([])
  expect(seen.failures).toEqual([
    expect.objectContaining({ name: 'view', code: 'UNSUPPORTED_FILE_TYPE' }),
  ])
  const { rows } = await admin.query(
    `select 1 from media where organization_id = $1 and original_name = 'view'`,
    [org],
  )
  expect(rows).toHaveLength(0)
})

test('a refusal of the download is written with its code', async () => {
  const { linkId, data } = await ask()
  const refusing: UrlDownloader = {
    open: () => Promise.reject(new DownloadError('ADDRESS_NOT_ALLOWED')),
  }
  await mediaImportUrl({ id: 'lavoro', data }, deps(refusing))
  const seen = await status(linkId)
  expect(seen.failures).toEqual([expect.objectContaining({ code: 'ADDRESS_NOT_ALLOWED' })])
})

test('a file over its limit is refused, declared or not', async () => {
  const { linkId, data } = await ask()
  const big = Buffer.concat([png, Buffer.alloc(MEDIA_LIMITS.maxImageBytes)])
  await mediaImportUrl(
    { id: 'lavoro', data },
    deps(fakeDownloader(() => ({ ...file(big), contentLength: null }))),
  )
  const seen = await status(linkId)
  expect(seen.media).toEqual([])
  expect(seen.failures).toEqual([expect.objectContaining({ code: 'FILE_TOO_LARGE' })])
})

test('a person who lost the library meanwhile brings nothing', async () => {
  const { linkId, data } = await ask()
  await admin.query(
    `update organization_members set status = 'disabled' where organization_id = $1 and user_id = $2`,
    [org, owner],
  )
  try {
    const downloader = fakeDownloader(() => file(png))
    await mediaImportUrl({ id: 'lavoro', data }, deps(downloader))
    expect(downloader.asked).toHaveLength(0)
  } finally {
    await admin.query(
      `update organization_members set status = 'active' where organization_id = $1 and user_id = $2`,
      [org, owner],
    )
  }
  const seen = await status(linkId)
  expect(seen.media).toEqual([])
  expect(seen.failures).toEqual([expect.objectContaining({ code: 'NOT_FOUND' })])
})

test('a person who loses the library while the file downloads brings nothing', async () => {
  const { linkId, data } = await ask()
  // the account, which the library's own check does not read: only the link's
  const setStatus = (value: string) =>
    admin.query('update users set status = $2 where id = $1', [owner, value])
  // checked before the download, and again once the bytes are in
  const leaving: UrlDownloader = {
    async open() {
      await setStatus('disabled')
      return file(png)
    },
  }
  try {
    await mediaImportUrl({ id: 'lavoro', data }, deps(leaving))
  } finally {
    await setStatus('active')
  }
  const seen = await status(linkId)
  expect(seen.media).toEqual([])
  expect(seen.failures).toEqual([expect.objectContaining({ code: 'NOT_FOUND' })])
})

test('a Viewer cannot ask for a download, and nobody else follows the link', async () => {
  await expect(
    importMediaFromUrl(
      { uow, clock: systemClock, ids: uuidV7Generator, queue, limits: MEDIA_LIMITS },
      actorOf(viewer, 'member'),
      {
        workspaceId: workspace,
        url: 'https://cdn.example.com/a.png',
        agent: { connectionId: null, clientName: 'ChatGPT' },
      },
    ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const { linkId } = await ask()
  await expect(status(linkId, viewer)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('only https addresses are asked', async () => {
  await expect(ask('http://cdn.example.com/a.png')).rejects.toMatchObject({ code: 'VALIDATION' })
  await expect(ask('https://user:pw@cdn.example.com/a.png')).rejects.toMatchObject({
    code: 'VALIDATION',
  })
})
