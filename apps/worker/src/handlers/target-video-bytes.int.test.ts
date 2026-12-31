import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { prepareTarget, publishTarget } from '@app/application'
import type { Runtime } from '@app/infrastructure'
import { makeVideo, startTestDatabase, type TestDatabase } from '@app/infrastructure/testing'
import { startMetaMock, type MetaMock } from '@app/meta-mock'
import { accountsRuntime, handlerDeps, recordingQueue } from '../../tests/accounts-jobs.js'
import {
  publicHost,
  publishingWorld,
  readyFile,
  scheduledPost,
  targetsOf,
  testClock,
  workerDeps,
  type PublishingWorld,
  type TargetRow,
} from '../../tests/publishing.js'
import { mediaPublishCopies } from './media-publish-copies.js'

// A reel whose video goes to Meta as bytes from the storage (ADR 030), with the public host of
// `/m/*` down: before, it waited for Tailscale Funnel to come back.

let tdb: TestDatabase
let mock: MetaMock
let runtime: Runtime
let admin: pg.Client
let dir: string
let funnel: Awaited<ReturnType<typeof publicHost>>
/** Nobody listens there. */
let down: URL

const MINUTE = 60_000

beforeAll(async () => {
  tdb = await startTestDatabase()
  mock = await startMetaMock()
  runtime = await accountsRuntime(tdb, mock)
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  dir = await mkdtemp(join(tmpdir(), 'feedway-video-'))
  funnel = await publicHost()
  const gone = await publicHost()
  down = gone.url
  await gone.stop()
}, 120_000)

afterEach(() => {
  mock.scenario('default')
})

afterAll(async () => {
  await runtime.queue.stop({ graceful: false, timeoutMs: 1000 }).catch(() => undefined)
  await runtime.close()
  await admin.end()
  await mock.stop()
  await funnel.stop()
  await rm(dir, { recursive: true, force: true })
  await tdb.stop()
})

async function scheduledReel(platform: 'instagram' | 'facebook') {
  const world = await publishingWorld(tdb, runtime)
  const video = await readyFile(tdb, runtime, admin, world, {
    kind: 'video',
    bytes: await readFile(makeVideo(dir, 'reel.mp4')),
  })
  const at = new Date(Math.ceil((Date.now() + 40 * MINUTE) / MINUTE) * MINUTE)
  const { postId } = await scheduledPost(runtime, world, {
    at,
    type: 'reel',
    mediaIds: [video],
    accounts: [world.accounts[platform]],
  })
  await mediaPublishCopies(
    { id: `copies-${postId}`, data: { organizationId: world.organizationId, postId } },
    handlerDeps(runtime, recordingQueue()),
  )
  const { rows } = await admin.query<{ size_bytes: string }>(
    `select size_bytes from media_variants
      where media_id = $1 and mime = 'video/mp4' and public_token is not null`,
    [video],
  )
  const target = async () => (await targetsOf(admin, postId))[0] as TargetRow
  return { world, at, target, copyBytes: rows[0]?.size_bytes }
}

async function step(world: PublishingWorld, target: TargetRow, now: Date, files: URL) {
  const deps = workerDeps(runtime, testClock(now), files)
  await (target.step === 'publish' ? publishTarget : prepareTarget)(deps, {
    organizationId: world.organizationId,
    targetId: target.id,
    generation: target.generation,
  })
}

const uploads = (from: number) =>
  mock
    .calls()
    .slice(from)
    .filter((c) => /^\/(ig-api|video)-upload\//.test(c.path))
    .map((c) => c.params.bytes ?? 'address')

test.each(['instagram', 'facebook'] as const)(
  '%s: with the public host down the reel goes out at its time, the whole copy sent once',
  async (platform) => {
    const { world, at, target, copyBytes } = await scheduledReel(platform)
    const from = mock.calls().length
    await step(world, await target(), new Date(at.getTime() - 15 * MINUTE), down)
    expect(await target()).toMatchObject({ status: 'ready', last_error_code: null })
    await step(world, await target(), at, down)
    expect(await target()).toMatchObject({ status: 'published' })
    expect(Number(copyBytes)).toBeGreaterThan(1000)
    expect(uploads(from)).toEqual([copyBytes])
  },
  60_000,
)

test.each(['instagram', 'facebook'] as const)(
  '%s: the sending interrupted twice, the reel goes from its address a minute later',
  async (platform) => {
    const { world, at, target } = await scheduledReel(platform)
    mock.scenario('upload_interrupted')
    let now = new Date(at.getTime() - 15 * MINUTE)
    const seen: (string | null)[] = []
    for (let i = 0; i < 3; i += 1) {
      const before = await target()
      now = new Date(Math.max(now.getTime(), before.next_attempt_at?.getTime() ?? 0))
      await step(world, before, now, funnel.url)
      seen.push((await target()).status)
    }
    expect(seen).toEqual(['retrying', 'preparing', 'ready'])
    expect(now.getTime()).toBe(at.getTime() - 14 * MINUTE)
    // one failed attempt: going back to the address is not another
    const { rows } = await admin.query<{ outcome: string }>(
      'select outcome from target_attempts where target_id = $1 order by created_at, id',
      [(await target()).id],
    )
    expect(rows.map((r) => r.outcome)).toEqual(['transient', 'wait', 'done'])
    expect(funnel.paths.some((p) => p.endsWith('.mp4'))).toBe(true)
    funnel.paths.length = 0
  },
  60_000,
)

// prova 0.21.5: a large video answered with `ProcessingFailedError`, and then there without a
// second sending
test('instagram: refused while Meta had the whole video, the reel is ready without a failed attempt', async () => {
  const { world, at, target, copyBytes } = await scheduledReel('instagram')
  const from = mock.calls().length
  mock.scenario('upload_processing_failed', { times: 1 })
  await step(world, await target(), new Date(at.getTime() - 15 * MINUTE), down)
  expect(await target()).toMatchObject({ status: 'ready', last_error_code: null })
  expect(uploads(from)).toEqual([copyBytes])
  const { rows } = await admin.query<{ outcome: string }>(
    'select outcome from target_attempts where target_id = $1',
    [(await target()).id],
  )
  expect(rows.map((r) => r.outcome)).toEqual(['done'])
}, 60_000)
