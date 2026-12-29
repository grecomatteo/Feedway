import pg from 'pg'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { prepareTarget, publishTarget } from '@app/application'
import type { Runtime } from '@app/infrastructure'
import { startTestDatabase, type TestDatabase } from '@app/infrastructure/testing'
import { startMetaMock, type MetaMock } from '@app/meta-mock'
import { accountsRuntime, recordingQueue } from '../../tests/accounts-jobs.js'
import {
  publicHost,
  publishingWorld,
  readyPhoto,
  scheduledPost,
  targetsOf,
  testClock,
  workerDeps,
  type PublishingWorld,
  type TargetRow,
} from '../../tests/publishing.js'

// Meta that cannot reach Feedway's files (29/12/2026, Tailscale Funnel down for half an hour):
// the pictures have two addresses with a domain (ADR 029), and the destination goes on longer.

let tdb: TestDatabase
let mock: MetaMock
let runtime: Runtime
let admin: pg.Client
let pages: Awaited<ReturnType<typeof publicHost>>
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
  pages = await publicHost()
  funnel = await publicHost()
  const gone = await publicHost()
  down = gone.url
  await gone.stop()
}, 120_000)

afterEach(() => {
  mock.scenario('default')
  pages.paths.length = 0
  funnel.paths.length = 0
})

afterAll(async () => {
  await runtime.queue.stop({ graceful: false, timeoutMs: 1000 }).catch(() => undefined)
  await runtime.close()
  await admin.end()
  await mock.stop()
  await pages.stop()
  await funnel.stop()
  await tdb.stop()
})

const inMinutes = (n: number) => new Date(Math.ceil((Date.now() + n * MINUTE) / MINUTE) * MINUTE)

const callsTo = (suffix: string) =>
  mock.calls().filter((c) => c.method === 'POST' && c.path.endsWith(suffix)).length

async function setUp(platform: 'instagram' | 'facebook') {
  const world = await publishingWorld(tdb, runtime)
  const photo = await readyPhoto(tdb, runtime, admin, world)
  const at = inMinutes(40)
  const post = await scheduledPost(runtime, world, {
    at,
    mediaIds: [photo],
    accounts: [world.accounts[platform]],
  })
  const target = async () => (await targetsOf(admin, post.postId))[0] as TargetRow
  return { world, at, target }
}

async function run(
  world: PublishingWorld,
  target: TargetRow,
  now: Date,
  hosts: { images: URL | null; files: URL },
) {
  const deps = workerDeps(runtime, testClock(now), hosts.files, recordingQueue(), hosts.images)
  await (target.step === 'publish' ? publishTarget : prepareTarget)(deps, {
    organizationId: world.organizationId,
    targetId: target.id,
    generation: target.generation,
  })
  return deps.queue.sent
}

const hostsTried = async (target: TargetRow) =>
  (
    await admin.query<{ step: string; image_host: string | null; error_code: string | null }>(
      `select step, image_host, error_code from target_attempts
        where target_id = $1 order by created_at, id`,
      [target.id],
    )
  ).rows.map((r) => [r.step, r.image_host, r.error_code])

test('with a domain a photo goes through the tunnel, and Funnel is not asked', async () => {
  const { world, at, target } = await setUp('instagram')
  await run(world, await target(), new Date(at.getTime() - 15 * MINUTE), {
    images: pages.url,
    files: down,
  })
  expect(await target()).toMatchObject({ status: 'ready' })
  expect(pages.paths.length).toBeGreaterThan(0)
  expect(await hostsTried(await target())).toEqual([['prepare', 'pages', null]])
})

test('Instagram: the tunnel down, the photo goes from Funnel at once, without waiting a minute', async () => {
  const { world, at, target } = await setUp('instagram')
  const hosts = { images: down, files: funnel.url }
  const now = new Date(at.getTime() - 15 * MINUTE)
  const queued = await run(world, await target(), now, hosts)
  const second = await target()
  expect(second).toMatchObject({
    status: 'retrying',
    step: 'prepare',
    // the change of address is not one of the attempts
    attempts: 0,
    last_error_code: 'media_unreachable',
  })
  expect(second.next_attempt_at?.getTime()).toBe(now.getTime())
  expect(queued.map((s) => [s.name, (s.opts as { startAfter: Date }).startAfter])).toEqual([
    ['target.prepare', now],
  ])
  await run(world, second, now, hosts)
  expect(await target()).toMatchObject({ status: 'ready', last_error_code: null })
  expect(funnel.paths).toHaveLength(1)
  expect(await hostsTried(second)).toEqual([
    ['prepare', 'pages', 'media_unreachable'],
    ['prepare', 'media', null],
  ])
})

test('Facebook: the photo refused on the call that publishes goes from the other address, once', async () => {
  const { world, at, target } = await setUp('facebook')
  const hosts = { images: down, files: funnel.url }
  await run(world, await target(), new Date(at.getTime() - 15 * MINUTE), hosts)
  const published = callsTo('/photos')
  await run(world, await target(), at, hosts)
  expect(await target()).toMatchObject({ status: 'retrying', step: 'publish' })
  await run(world, await target(), at, hosts)
  const out = await target()
  expect(out).toMatchObject({ status: 'published' })
  expect(out.external_post_id).not.toBeNull()
  expect(callsTo('/photos')).toBe(published + 2)
  expect(funnel.paths).toHaveLength(1)
})

test('both addresses down: rounds of the two up to 60 minutes after the time, then it fails with its reason', async () => {
  const { world, at, target } = await setUp('instagram')
  const hosts = { images: down, files: down }
  let now = new Date(at.getTime() - 15 * MINUTE)
  const rounds: number[] = []
  for (let step = 0; step < 40; step += 1) {
    const before = await target()
    if (before.status === 'failed') break
    now = new Date(Math.max(now.getTime(), before.next_attempt_at?.getTime() ?? 0))
    rounds.push((now.getTime() - at.getTime()) / MINUTE)
    await run(world, before, now, hosts)
  }
  expect(await target()).toMatchObject({
    status: 'failed',
    last_error_code: 'media_unreachable',
    next_attempt_at: null,
  })
  // two calls each time, one per address
  expect(rounds).toEqual([-15, -14, -9, 1, 11, 21, 31, 41, 51].flatMap((m) => [m, m]))
  const tried = (await hostsTried(await target())).map(([, host]) => host)
  expect(tried).toEqual(rounds.map((_, i) => (i % 2 === 0 ? 'pages' : 'media')))
})

test('the addresses back 41 minutes after the time: the post goes out by itself', async () => {
  const { world, at, target } = await setUp('instagram')
  const broken = { images: down, files: down }
  for (const minutes of [-15, -15, -14, -14, -9, -9, 1, 1, 11, 11, 21, 21, 31, 31])
    await run(world, await target(), new Date(at.getTime() + minutes * MINUTE), broken)
  const late = new Date(at.getTime() + 41 * MINUTE)
  const working = { images: pages.url, files: funnel.url }
  await run(world, await target(), late, working)
  expect(await target()).toMatchObject({ status: 'ready' })
  await run(world, await target(), late, working)
  expect(await target()).toMatchObject({ status: 'published' })
})

test('without a domain there is one address: the next attempt waits its minute', async () => {
  const { world, at, target } = await setUp('instagram')
  const now = new Date(at.getTime() - 15 * MINUTE)
  await run(world, await target(), now, { images: null, files: down })
  const retrying = await target()
  expect(retrying).toMatchObject({ status: 'retrying', attempts: 1 })
  expect(retrying.next_attempt_at?.getTime()).toBe(now.getTime() + MINUTE)
  expect(await hostsTried(retrying)).toEqual([['prepare', 'media', 'media_unreachable']])
})
