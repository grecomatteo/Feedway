import pg from 'pg'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import {
  cancelPost,
  prepareTarget,
  PublishError,
  publishTarget,
  type MediaHostProbe,
  type PublishingWorkerDeps,
} from '@app/application'
import type { Runtime } from '@app/infrastructure'
import { startTestDatabase, type TestDatabase } from '@app/infrastructure/testing'
import { startMetaMock, type MetaMock } from '@app/meta-mock'
import { accountsRuntime, recordingQueue } from '../../tests/accounts-jobs.js'
import {
  postsDeps,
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
// the pictures have two addresses with a domain (ADR 029).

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
  return { world, at, target, postId: post.postId }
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

const delaysTold = async (target: TargetRow) =>
  (
    await admin.query<{ n: number }>(
      `select count(*)::int as n from outbox_events
        where type = 'post.target_delayed' and payload->>'targetId' = $1`,
      [target.id],
    )
  ).rows[0]?.n

/** The steps of the destination one after the other, each at its time, up to that minute. */
async function runUntil(
  { world, at, target }: Awaited<ReturnType<typeof setUp>>,
  hosts: { images: URL | null; files: URL },
  until: number,
) {
  const rounds: number[] = []
  let now = new Date(at.getTime() - 15 * MINUTE)
  for (;;) {
    const before = await target()
    now = new Date(Math.max(now.getTime(), before.next_attempt_at?.getTime() ?? 0))
    const minute = (now.getTime() - at.getTime()) / MINUTE
    if (before.status === 'failed' || minute > until) return rounds
    rounds.push(minute)
    await run(world, before, now, hosts)
  }
}

const everyTen = (from: number, to: number) =>
  Array.from({ length: Math.floor((to - from) / 10) + 1 }, (_, i) => from + i * 10)

test('both addresses down: rounds of the two for a day, then it fails with its reason', async () => {
  const set = await setUp('instagram')
  const rounds = await runUntil(set, { images: down, files: down }, 25 * 60)
  const failed = await set.target()
  expect(failed).toMatchObject({
    status: 'failed',
    last_error_code: 'media_unreachable',
    next_attempt_at: null,
  })
  // two calls each time, one per address
  expect(rounds).toEqual([-15, -14, -9, ...everyTen(1, 1431)].flatMap((m) => [m, m]))
  const tried = (await hostsTried(failed)).map(([, host]) => host)
  expect(tried).toEqual(rounds.map((_, i) => (i % 2 === 0 ? 'pages' : 'media')))
  // told once that it was late
  expect(await delaysTold(failed)).toBe(1)
}, 180_000)

test.each(['instagram', 'facebook'] as const)(
  '%s: the addresses back after three hours, the post goes out by itself, once',
  async (platform) => {
    const set = await setUp(platform)
    const { world, at, target } = set
    const calls = platform === 'instagram' ? '/media_publish' : '/photos'
    await runUntil(set, { images: down, files: down }, 180)
    const waiting = await target()
    expect(waiting).toMatchObject({ status: 'retrying' })
    expect(await delaysTold(waiting)).toBe(1)
    const working = { images: pages.url, files: funnel.url }
    const before = callsTo(calls)
    const late = waiting.next_attempt_at as Date
    expect(late.getTime()).toBeGreaterThan(at.getTime() + 180 * MINUTE)
    for (let i = 0; i < 2 && (await target()).status !== 'published'; i += 1)
      await run(world, await target(), late, working)
    expect(await target()).toMatchObject({ status: 'published' })
    expect(callsTo(calls)).toBe(before + 1)
    // the job of an old round does nothing
    await run(world, waiting, late, working)
    expect(callsTo(calls)).toBe(before + 1)
  },
  60_000,
)

test('a post cancelled while it is late is not tried any more', async () => {
  const set = await setUp('instagram')
  const { world, target, postId } = set
  await runUntil(set, { images: down, files: down }, 30)
  const waiting = await target()
  const { rows } = await admin.query<{ version: number }>(
    'select version from posts where id = $1',
    [postId],
  )
  await cancelPost(
    postsDeps(runtime),
    world.actor,
    { workspaceId: world.workspaceId, postId, version: rows[0]?.version as number },
    { ip: null },
  )
  const before = mock.calls().length
  await run(world, waiting, waiting.next_attempt_at as Date, {
    images: pages.url,
    files: funnel.url,
  })
  expect(await target()).toMatchObject({ status: 'cancelled' })
  expect(mock.calls().length).toBe(before)
})

test('a worker stopped for longer than 15 minutes meanwhile: the post is not sent late', async () => {
  const set = await setUp('instagram')
  const { world, target } = set
  await runUntil(set, { images: down, files: down }, 30)
  const waiting = await target()
  const due = waiting.next_attempt_at as Date
  await run(world, waiting, new Date(due.getTime() + 16 * MINUTE), {
    images: pages.url,
    files: funnel.url,
  })
  expect(await target()).toMatchObject({ status: 'failed' })
})

test('the files reached in time: the usual limits count again for another delay', async () => {
  const set = await setUp('instagram')
  const { world, at, target } = set
  await runUntil(set, { images: down, files: down }, -15)
  const verification = async () =>
    (
      await admin.query<{ verification: unknown }>(
        'select verification from post_targets where id = $1',
        [(await target()).id],
      )
    ).rows[0]?.verification
  expect(await verification()).toMatchObject({ filesHeld: true })
  const early = new Date(at.getTime() - 14 * MINUTE)
  const working = { images: pages.url, files: funnel.url }
  await run(world, await target(), early, working)
  expect(await target()).toMatchObject({ status: 'ready' })
  expect(await verification()).not.toHaveProperty('filesHeld')
  await run(world, await target(), new Date(at.getTime() + 16 * MINUTE), working)
  expect(await target()).toMatchObject({ status: 'failed' })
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

/** Instagram's 2207077 (reel of 29/12/2026): the host down, or a file Meta refuses. */
const ambiguous = () =>
  new PublishError({
    kind: 'transient',
    code: 'media_unreachable',
    platformCode: '2207077',
    unreachable: 'video',
    maybeFile: true,
  })

/**
 * Rounds one after the other, each at its time: as with a real video, Meta is still processing
 * the container at the first read, and answers 2207077 a minute later. The minutes of the errors.
 */
async function ambiguousRounds(
  { world, at, target }: Awaited<ReturnType<typeof setUp>>,
  probe: MediaHostProbe | null,
  until: number,
) {
  const rounds: number[] = []
  let now = new Date(at.getTime() - 15 * MINUTE)
  let processing = false
  for (;;) {
    const before = await target()
    now = new Date(Math.max(now.getTime(), before.next_attempt_at?.getTime() ?? 0))
    const minute = (now.getTime() - at.getTime()) / MINUTE
    if (before.status === 'failed' || minute > until) return rounds
    processing = !processing
    if (!processing) rounds.push(minute)
    const retryAt = new Date(now.getTime() + MINUTE)
    const prepare = processing
      ? () =>
          Promise.resolve({
            outcome: 'wait' as const,
            reason: 'processing' as const,
            metaIds: {},
            retryAt,
            usage: { app: null, business: [] },
            load: { accountPercent: null, appPercent: null, regainMinutes: 0 },
          })
      : () => Promise.reject(ambiguous())
    const base = workerDeps(runtime, testClock(now), funnel.url)
    const instagram = base.publishers.instagram
    if (!instagram) throw new Error('no Instagram publisher')
    const deps: PublishingWorkerDeps = {
      ...base,
      mediaHostProbe: probe,
      publishers: { instagram: { ...instagram, prepare } },
    }
    await prepareTarget(deps, {
      organizationId: world.organizationId,
      targetId: before.id,
      generation: before.generation,
    })
  }
}

const answering = (...answers: (boolean[] | null)[]) => {
  let asked = 0
  return {
    measure: () => {
      const oks = answers[Math.min(asked++, answers.length - 1)] ?? null
      return Promise.resolve(
        oks?.map((ok, i) => ({ address: `203.0.113.${String(i)}`, ok })) ?? null,
      )
    },
  }
}

test.each([
  ['an address down', answering([true, false])],
  ['no address at all', answering([])],
  ['the host not measured', answering(null)],
])('2207077 with %s: the rounds go on (0.21.3, 1)', async (_name, probe) => {
  const set = await setUp('instagram')
  expect(await ambiguousRounds(set, probe, 31)).toEqual([-14, -12, -6, 5, 16, 27])
  expect(await set.target()).toMatchObject({
    status: 'retrying',
    last_error_code: 'media_unreachable',
  })
})

test.each([
  ['the host answering', answering([true, true])],
  ['no probe', null],
])('2207077 three times with %s: the file is refused', async (_name, probe) => {
  const set = await setUp('instagram')
  expect(await ambiguousRounds(set, probe, 60)).toEqual([-14, -12, -6])
  const failed = await set.target()
  expect(failed).toMatchObject({ status: 'failed', last_error_code: 'media_rejected' })
  expect((await hostsTried(failed)).flatMap(([, , code]) => code ?? [])).toEqual([
    'media_unreachable',
    'media_unreachable',
    'media_rejected',
  ])
  // nobody was told of a delay for a file that never goes out
  expect(await delaysTold(failed)).toBe(0)
})

test('2207077: an address down in between starts the count again', async () => {
  const set = await setUp('instagram')
  const probe = answering([true], [true], [false], [true], [true], [true])
  expect(await ambiguousRounds(set, probe, 60)).toEqual([-14, -12, -6, 5, 16, 27])
  expect(await set.target()).toMatchObject({ status: 'failed', last_error_code: 'media_rejected' })
})
