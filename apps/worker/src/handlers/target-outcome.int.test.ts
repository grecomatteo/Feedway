import pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import {
  PublishError,
  checkPostsStillThere,
  prepareTarget,
  publishTarget,
  reconcilePublishing,
  searchTarget,
  verifyTarget,
  type PlatformPublisher,
} from '@app/application'
import type { Runtime } from '@app/infrastructure'
import { startTestDatabase, type TestDatabase } from '@app/infrastructure/testing'
import { startMetaMock, type MetaMock } from '@app/meta-mock'
import { accountsRuntime } from '../../tests/accounts-jobs.js'
import {
  postStatusOf,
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

// What comes after the call that publishes (plan 07 Task 8, §9.5 and §9.6): the uncertain
// outcome searched on the account, the verification at 3, 10 and 30 minutes, and «Riprova» from
// `problem`, which asks Meta before publishing again. Against the database and the fake Graph API.

let tdb: TestDatabase
let mock: MetaMock
let runtime: Runtime
let admin: pg.Client
let host: Awaited<ReturnType<typeof publicHost>>

const MINUTE = 60_000

beforeAll(async () => {
  tdb = await startTestDatabase()
  mock = await startMetaMock()
  runtime = await accountsRuntime(tdb, mock)
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
  host = await publicHost()
}, 120_000)

afterEach(() => {
  mock.scenario('default')
})

afterAll(async () => {
  await runtime.queue.stop({ graceful: false, timeoutMs: 1000 }).catch(() => undefined)
  await runtime.close()
  await admin.end()
  await mock.stop()
  await host.stop()
  await tdb.stop()
})

const plus = (at: Date, minutes: number) => new Date(at.getTime() + minutes * MINUTE)

const publishCalls = () =>
  mock.calls().filter((c) => c.method === 'POST' && c.path.endsWith('/media_publish')).length

const job = (world: PublishingWorld, t: Pick<TargetRow, 'id' | 'generation'>) => ({
  organizationId: world.organizationId,
  targetId: t.id,
  generation: t.generation,
})

async function only(postId: string): Promise<TargetRow> {
  const [target] = await targetsOf(admin, postId)
  if (!target) throw new Error('no destination')
  return target
}

async function eventsOf(world: PublishingWorld): Promise<{ type: string; payload: unknown }[]> {
  return (
    await admin.query<{ type: string; payload: unknown }>(
      'select type, payload from outbox_events where organization_id = $1 order by created_at, id',
      [world.organizationId],
    )
  ).rows
}

/**
 * An Instagram photo whose time is now, prepared and ready: the fake Graph API stamps what it
 * publishes with the real time, so the search's window must be around it.
 */
async function readyNow() {
  const world = await publishingWorld(tdb, runtime)
  const photo = await readyPhoto(tdb, runtime, admin, world)
  const post = await scheduledPost(runtime, world, {
    at: new Date(Math.ceil((Date.now() + 40 * MINUTE) / MINUTE) * MINUTE),
    mediaIds: [photo],
    accounts: [world.accounts.instagram],
  })
  await admin.query('update posts set scheduled_at = now() where id = $1', [post.postId])
  const clock = testClock(new Date())
  const deps = workerDeps(runtime, clock, host.url)
  await prepareTarget(deps, job(world, await only(post.postId)))
  const ready = await only(post.postId)
  expect(ready.status).toBe('ready')
  return { world, post, clock, deps, ready }
}

/** The real publisher, with `publish` answering an uncertain outcome after (or instead of) it. */
function uncertainPublisher(publishes: boolean): PlatformPublisher {
  const real = runtime.publishers.instagram as PlatformPublisher
  return {
    ...real,
    publish: async (target, files, ctx) => {
      if (publishes) await real.publish(target, files, ctx)
      throw new PublishError({ kind: 'uncertain', code: 'meta_error' })
    },
  }
}

/** Every job sent so far of that queue, for the destination. */
const sentOf = (deps: ReturnType<typeof workerDeps>, name: string, targetId: string) =>
  deps.queue.sent.filter(
    (s) => s.name === name && (s.data as { targetId: string }).targetId === targetId,
  )

/** Published and verified once: a destination in `verifying` after the first round, or done. */
async function publishedNow() {
  const set = await readyNow()
  await publishTarget(set.deps, job(set.world, set.ready))
  const out = await only(set.post.postId)
  expect(out.status).toBe('published')
  return { ...set, out }
}

test('an uncertain call that published: found by the search, then verified and confirmed', async () => {
  const { world, post, clock, deps, ready } = await readyNow()
  const before = publishCalls()
  const startedAt = clock.now()
  await publishTarget(
    { ...deps, publishers: { instagram: uncertainPublisher(true) } },
    job(world, ready),
  )
  const unknown = await only(post.postId)
  expect(unknown).toMatchObject({ status: 'unknown', step: 'publish', attempts: 0 })
  expect(unknown.next_attempt_at?.getTime()).toBe(startedAt.getTime() + 2 * MINUTE)
  // the first search is queued at its time, under its own key
  const [search] = sentOf(deps, 'target.reconcile', ready.id)
  expect((search?.opts as { startAfter: Date }).startAfter).toEqual(unknown.next_attempt_at)
  expect(await postStatusOf(admin, post.postId)).toBe('publishing')

  clock.set(plus(startedAt, 2))
  expect(await searchTarget(deps, job(world, unknown))).toMatchObject({ to: 'published' })
  const found = await only(post.postId)
  expect(found).toMatchObject({ status: 'published', step: 'verify', attempts: 0 })
  expect(found.external_post_id).not.toBeNull()
  expect(await postStatusOf(admin, post.postId)).toBe('published')
  // the search that found it is the one «done» of the step: the activity says «Pubblicato» once
  const attempts = await admin.query<{ outcome: string }>(
    "select outcome from target_attempts where target_id = $1 and step = 'publish'",
    [ready.id],
  )
  expect(attempts.rows.map((a) => a.outcome).sort()).toEqual(['done', 'uncertain'])

  const [verify] = sentOf(deps, 'target.verify', ready.id)
  clock.set((verify?.opts as { startAfter: Date }).startAfter)
  expect(await verifyTarget(deps, job(world, found))).toMatchObject({ to: 'confirmed' })
  const confirmed = await only(post.postId)
  expect(confirmed.status).toBe('confirmed')
  expect(confirmed.permalink).toMatch(/^https:\/\/(www\.)?instagram\.com\//)
  // published once, whatever the uncertain answer
  expect(publishCalls()).toBe(before + 1)
  expect((await eventsOf(world)).map((e) => e.type)).toEqual([
    'post.target_confirmed',
    'post.confirmed',
  ])
})

test('an uncertain call that did not publish: three searches, then failed with uncertain_not_found', async () => {
  const { world, post, clock, deps, ready } = await readyNow()
  const startedAt = clock.now()
  const before = publishCalls()
  await publishTarget(
    { ...deps, publishers: { instagram: uncertainPublisher(false) } },
    job(world, ready),
  )
  const rounds: number[] = []
  for (const minutes of [2, 5, 15]) {
    const target = await only(post.postId)
    expect(target.status).toBe('unknown')
    rounds.push(((target.next_attempt_at?.getTime() ?? 0) - startedAt.getTime()) / MINUTE)
    clock.set(plus(startedAt, minutes))
    await searchTarget(deps, job(world, target))
  }
  expect(rounds).toEqual([2, 5, 15])
  expect(await only(post.postId)).toMatchObject({
    status: 'failed',
    last_error_code: 'uncertain_not_found',
  })
  expect(await postStatusOf(admin, post.postId)).toBe('failed')
  expect(publishCalls()).toBe(before)
  expect((await eventsOf(world)).map((e) => e.type)).toEqual(['post.target_failed'])
  const attempts = await admin.query<{ step: string; outcome: string }>(
    "select step, outcome from target_attempts where target_id = $1 and step = 'publish'",
    [ready.id],
  )
  // the call, and the three searches: none says «done», the post never came out (0.20.0, point 3)
  expect(attempts.rows.map((a) => a.outcome).sort()).toEqual(['uncertain', 'wait', 'wait', 'wait'])
})

test('a worker stopped during the call: the reconciler takes it as uncertain, then searches it', async () => {
  const { post, clock, deps, ready } = await readyNow()
  await admin.query(
    `update post_targets set status = 'publishing', step = 'publish',
            next_attempt_at = $2, generation = generation + 1 where id = $1`,
    [ready.id, plus(clock.now(), 6)],
  )
  clock.set(plus(clock.now(), 7))
  expect(await reconcilePublishing(deps)).toMatchObject({ uncertain: 1 })
  const unknown = await only(post.postId)
  expect(unknown.status).toBe('unknown')
  // the next run, when the search is due: one job for it
  clock.set(plus(clock.now(), 2))
  await reconcilePublishing(deps)
  expect(sentOf(deps, 'target.reconcile', ready.id)).toHaveLength(1)
})

test('the verification waits while Meta processes, and after 30 minutes the destination is a problem', async () => {
  const { world, post, clock, deps, out } = await publishedNow()
  const publishedAt = clock.now()
  const real = runtime.publishers.instagram as PlatformPublisher
  const processing: PlatformPublisher = {
    ...real,
    verify: () =>
      Promise.resolve({
        outcome: 'pending',
        usage: null,
        load: { accountPercent: null, appPercent: null, regainMinutes: 0 },
      }),
  }
  const slow = { ...deps, publishers: { instagram: processing } }
  const times: number[] = []
  for (const minutes of [3, 10, 30]) {
    const target = await only(post.postId)
    times.push(((target.next_attempt_at?.getTime() ?? 0) - publishedAt.getTime()) / MINUTE)
    clock.set(plus(publishedAt, minutes))
    await verifyTarget(slow, job(world, target))
    if (minutes < 30) expect((await only(post.postId)).status).toBe('verifying')
  }
  expect(times).toEqual([3, 10, 30])
  const problem = await only(post.postId)
  expect(problem.status).toBe('problem')
  expect(problem.external_post_id).toBe(out.external_post_id)
  expect(await postStatusOf(admin, post.postId)).toBe('problem')
  const events = await eventsOf(world)
  expect(events.map((e) => e.type)).toEqual(['post.target_problem'])
  expect(events[0]?.payload).toMatchObject({ reason: 'still_processing', targetId: out.id })
})

test('each round tells the publisher if it is the last, and the ids it changed are saved (R5)', async () => {
  const { world, post, clock, deps } = await publishedNow()
  const publishedAt = clock.now()
  const real = runtime.publishers.instagram as PlatformPublisher
  const rounds: { lastRound: boolean; cover: unknown }[] = []
  const load = { accountPercent: null, appPercent: null, regainMinutes: 0 }
  const checking: PlatformPublisher = {
    ...real,
    verify: async (target, _signal, ctx) => {
      if (!ctx) throw new Error('the rounds pass their context')
      // a photo has no cover: nothing to read, and no error
      rounds.push({ lastRound: ctx.lastRound, cover: await ctx.readCover() })
      return {
        outcome: ctx.lastRound ? 'confirmed' : 'pending',
        permalink: null,
        metaIds: { ...target.metaIds, checked: rounds.length },
        usage: null,
        load,
      }
    },
  }
  const slow = { ...deps, publishers: { instagram: checking } }
  for (const minutes of [3, 10, 30]) {
    const target = await only(post.postId)
    clock.set(plus(publishedAt, minutes))
    await verifyTarget(slow, job(world, target))
  }
  expect(rounds).toEqual([
    { lastRound: false, cover: null },
    { lastRound: false, cover: null },
    { lastRound: true, cover: null },
  ])
  const confirmed = await only(post.postId)
  expect(confirmed.status).toBe('confirmed')
  expect(confirmed.meta_ids).toMatchObject({ checked: 3 })
})

test('taken off the account after it came out: noticed at the second look, a light notice and nothing to fix', async () => {
  const { world, post, clock, deps, out } = await publishedNow()
  const publishedAt = clock.now()
  mock.scenario('post_deleted', { id: out.external_post_id ?? '' })
  clock.set(plus(publishedAt, 3))
  // a post just out may take a moment to be readable: looked at again
  expect(await verifyTarget(deps, job(world, out))).toMatchObject({ outcome: 'waiting' })
  expect((await only(post.postId)).missing_at).toEqual(clock.now())
  clock.set(plus(publishedAt, 10))
  expect(await verifyTarget(deps, job(world, await only(post.postId)))).toMatchObject({
    to: 'removed',
  })
  expect(await only(post.postId)).toMatchObject({
    status: 'removed',
    next_attempt_at: null,
    missing_at: null,
    removed_at: plus(publishedAt, 10),
    // kept: the statistics and the history are of this post
    external_post_id: out.external_post_id,
  })
  expect(await postStatusOf(admin, post.postId)).toBe('removed')
  expect((await eventsOf(world)).map((e) => e.type)).toEqual(['post.target_removed'])
  const audit = await admin.query<{ data: unknown }>(
    "select data from audit_log where action = 'post.target_removed' and entity_id = $1",
    [post.postId],
  )
  expect(audit.rows).toEqual([{ data: { accountId: world.accounts.instagram } }])
})

test('missing once, then there again: confirmed as any other', async () => {
  const { world, post, clock, deps, out } = await publishedNow()
  const publishedAt = clock.now()
  mock.scenario('post_deleted', { id: out.external_post_id ?? '' })
  clock.set(plus(publishedAt, 3))
  await verifyTarget(deps, job(world, out))
  mock.scenario('post_restored', { id: out.external_post_id ?? '' })
  clock.set(plus(publishedAt, 10))
  await verifyTarget(deps, job(world, await only(post.postId)))
  expect(await only(post.postId)).toMatchObject({ status: 'confirmed', missing_at: null })
})

test('the account does not answer until the last round: a problem of the access, never «tolto»', async () => {
  const { world, post, clock, deps } = await publishedNow()
  const publishedAt = clock.now()
  mock.scenario('error', { code: 10, status: 403 })
  for (const minutes of [3, 10, 30]) {
    clock.set(plus(publishedAt, minutes))
    await verifyTarget(deps, job(world, await only(post.postId)))
  }
  expect(await only(post.postId)).toMatchObject({ status: 'problem', missing_at: null })
  expect((await eventsOf(world))[0]).toMatchObject({
    type: 'post.target_problem',
    payload: { reason: 'no_access' },
  })
})

test('«Riprova» from problem with the post on Meta: confirmed, nothing published again', async () => {
  const { world, post, clock, deps, out } = await publishedNow()
  // what the panel's «Riprova» leaves (Task 8, second part): unknown, to be asked again
  await admin.query(
    `update post_targets set status = 'problem', generation = generation + 1 where id = $1`,
    [out.id],
  )
  await admin.query(
    `update post_targets set status = 'unknown', step = 'recheck', attempts = 0,
            next_attempt_at = now(), generation = generation + 1 where id = $1`,
    [out.id],
  )
  const before = publishCalls()
  clock.set(plus(clock.now(), 40))
  expect(await searchTarget(deps, job(world, await only(post.postId)))).toMatchObject({
    to: 'confirmed',
  })
  expect(publishCalls()).toBe(before)
})

test('«Riprova» from problem with the post taken off: never published again by itself', async () => {
  const { world, post, clock, deps, out } = await publishedNow()
  await admin.query(
    `update post_targets set status = 'unknown', step = 'recheck', attempts = 0,
            next_attempt_at = now(), generation = generation + 2 where id = $1`,
    [out.id],
  )
  mock.scenario('post_deleted', { id: out.external_post_id ?? '' })
  const before = publishCalls()
  clock.set(plus(clock.now(), 40))
  expect(await searchTarget(deps, job(world, await only(post.postId)))).toMatchObject({
    to: 'removed',
  })
  expect(publishCalls()).toBe(before)
  expect(sentOf(deps, 'target.prepare', out.id)).toHaveLength(0)
})

test('«Riprova» on a story that ended by itself after a day: a problem to look at, never «tolto»', async () => {
  const { world, post, clock, deps, out } = await publishedNow()
  await admin.query(`update posts set type = 'story' where id = $1`, [post.postId])
  await admin.query(
    `update post_targets set status = 'unknown', step = 'recheck', attempts = 0,
            next_attempt_at = now(), generation = generation + 2 where id = $1`,
    [out.id],
  )
  mock.scenario('post_deleted', { id: out.external_post_id ?? '' })
  const before = publishCalls()
  clock.set(plus(clock.now(), 25 * 60))
  expect(await searchTarget(deps, job(world, await only(post.postId)))).toMatchObject({
    to: 'published',
  })
  clock.set(plus(clock.now(), 3))
  expect(await verifyTarget(deps, job(world, await only(post.postId)))).toMatchObject({
    to: 'problem',
    code: 'not_found',
  })
  expect(publishCalls()).toBe(before)
})

describe('the rounds after the verification', () => {
  const HOUR = 60
  /** Out and confirmed, then looked for by the account's round at each of these hours. */
  async function confirmedNow() {
    const set = await publishedNow()
    const publishedAt = set.clock.now()
    set.clock.set(plus(publishedAt, 3))
    await verifyTarget(set.deps, job(set.world, set.out))
    expect((await only(set.post.postId)).status).toBe('confirmed')
    const look = (hours: number) => {
      set.clock.set(plus(publishedAt, hours * HOUR))
      return checkPostsStillThere(set.deps, {
        organizationId: set.world.organizationId,
        accountId: set.world.accounts.instagram,
      })
    }
    const types = async () => (await eventsOf(set.world)).map((e) => e.type)
    return { ...set, publishedAt, look, types }
  }

  test('missing in two rounds in a row: removed, once; back on the account: out as before', async () => {
    const { post, out, publishedAt, look, types } = await confirmedNow()
    const known = await types()
    expect(await look(6)).toEqual({ outcome: 'read', removed: 0 })
    expect((await only(post.postId)).missing_at).toBeNull()

    mock.scenario('post_deleted', { id: out.external_post_id ?? '' })
    expect(await look(24)).toEqual({ outcome: 'read', removed: 0 })
    // the same round run twice counts once
    expect(await look(24.5)).toEqual({ outcome: 'read', removed: 0 })
    expect((await only(post.postId)).status).toBe('confirmed')
    expect(await look(30)).toEqual({ outcome: 'read', removed: 1 })
    expect(await only(post.postId)).toMatchObject({
      status: 'removed',
      removed_at: plus(publishedAt, 30 * HOUR),
    })
    expect(await look(36)).toEqual({ outcome: 'read', removed: 0 })
    expect(await types()).toEqual([...known, 'post.target_removed'])

    // an Instagram post archived for a while
    mock.scenario('post_restored', { id: out.external_post_id ?? '' })
    await look(42)
    expect(await only(post.postId)).toMatchObject({ status: 'confirmed', removed_at: null })
    expect(await types()).toEqual([...known, 'post.target_removed'])
  })

  test('a problem is looked for too, unless Meta said the post failed', async () => {
    const { post, out, look } = await confirmedNow()
    const problem = (reason: string) =>
      admin.query(
        `update post_targets set status = 'problem', verification = $2, missing_at = null where id = $1`,
        [out.id, JSON.stringify({ outcome: 'problem', reason })],
      )
    mock.scenario('post_deleted', { id: out.external_post_id ?? '' })
    await problem('failed')
    expect(await look(24)).toEqual({ outcome: 'skipped' })
    await problem('no_access')
    await look(30)
    expect(await look(36)).toEqual({ outcome: 'read', removed: 1 })
    expect((await only(post.postId)).status).toBe('removed')
  })

  test('«Pubblica di nuovo» pressed while Meta is asked: the answer is of the old post', async () => {
    const { world, deps, post, out, look, clock, publishedAt } = await confirmedNow()
    mock.scenario('post_deleted', { id: out.external_post_id ?? '' })
    await look(24)
    await look(30)
    mock.scenario('post_restored', { id: out.external_post_id ?? '' })
    clock.set(plus(publishedAt, 36 * HOUR))
    const publisher = deps.publishers.instagram
    if (!publisher) throw new Error('no publisher')
    await checkPostsStillThere(
      {
        ...deps,
        publishers: {
          instagram: {
            ...publisher,
            async stillThere(...args) {
              const answer = await publisher.stillThere(...args)
              await admin.query(
                `update post_targets set status = 'scheduled', external_post_id = null, removed_at = null where id = $1`,
                [out.id],
              )
              return answer
            },
          },
        },
      },
      { organizationId: world.organizationId, accountId: world.accounts.instagram },
    )
    expect((await only(post.postId)).status).toBe('scheduled')
  })

  test('an account that does not answer says nothing of its posts', async () => {
    const { post, out, look } = await confirmedNow()
    mock.scenario('post_deleted', { id: out.external_post_id ?? '' })
    await look(24)
    mock.scenario('error', { code: 190, status: 401 })
    expect(await look(30)).toEqual({ outcome: 'no_answer' })
    expect((await only(post.postId)).status).toBe('confirmed')
  })
})

test('«Riprova» from problem the next day with the post failed on Meta: prepared and published again, once', async () => {
  const { world, post, clock, deps, out } = await publishedNow()
  await admin.query(
    `update post_targets set status = 'unknown', step = 'recheck', attempts = 0,
            next_attempt_at = now(), generation = generation + 2 where id = $1`,
    [out.id],
  )
  // it never became a post: Meta says so, and it is not among the account's posts
  const real = runtime.publishers.instagram as PlatformPublisher
  const gone: PlatformPublisher = {
    ...real,
    verify: () =>
      Promise.resolve({
        outcome: 'problem',
        reason: 'failed',
        usage: null,
        load: { accountPercent: null, appPercent: null, regainMinutes: 0 },
      }),
    findPublished: () => Promise.resolve(null),
  }
  // «Riprova» the next day: the 60 minutes of R4 count from it, not from the post's time
  clock.set(plus(clock.now(), 24 * 60))
  expect(
    await searchTarget(
      { ...deps, publishers: { instagram: gone } },
      job(world, await only(post.postId)),
    ),
  ).toMatchObject({ to: 'retrying' })
  const again = await only(post.postId)
  expect(again).toMatchObject({
    status: 'retrying',
    step: 'prepare',
    external_post_id: null,
    meta_ids: null,
  })
  const before = publishCalls()
  await prepareTarget(deps, job(world, again))
  const ready = await only(post.postId)
  expect(ready.status).toBe('ready')
  await publishTarget(deps, job(world, ready))
  const republished = await only(post.postId)
  expect(republished.status).toBe('published')
  expect(republished.external_post_id).not.toBe(out.external_post_id)
  expect(publishCalls()).toBe(before + 1)
})

test('the reconciler sends the search and the verification that were never queued', async () => {
  const { clock, deps, out } = await publishedNow()
  clock.set(plus(clock.now(), 4))
  await reconcilePublishing(deps)
  expect(sentOf(deps, 'target.verify', out.id).map((s) => s.opts)).toContainEqual(
    expect.objectContaining({ dedupeKey: `${out.id}:verify:${String(out.generation)}` }),
  )
})

test('found at the third search: the verification rounds count from then, not all past', async () => {
  const { world, post, clock, deps, ready } = await readyNow()
  const startedAt = clock.now()
  await publishTarget(
    { ...deps, publishers: { instagram: uncertainPublisher(true) } },
    job(world, ready),
  )
  const real = runtime.publishers.instagram as PlatformPublisher
  let searches = 0
  const late: PlatformPublisher = {
    ...real,
    findPublished: (target, since, signal) =>
      ++searches < 3 ? Promise.resolve(null) : real.findPublished(target, since, signal),
  }
  for (const minutes of [2, 5, 15]) {
    clock.set(plus(startedAt, minutes))
    await searchTarget(
      { ...deps, publishers: { instagram: late } },
      job(world, await only(post.postId)),
    )
  }
  const found = await only(post.postId)
  expect(found.status).toBe('published')
  expect(found.next_attempt_at).toEqual(plus(startedAt, 18))
})

test('«Riprova» from problem with a post of the wrong type on Meta: verified again, never published twice', async () => {
  const { world, post, clock, deps, out } = await publishedNow()
  await admin.query(
    `update post_targets set status = 'unknown', step = 'recheck', attempts = 0,
            next_attempt_at = now(), generation = generation + 2 where id = $1`,
    [out.id],
  )
  const real = runtime.publishers.instagram as PlatformPublisher
  const wrong: PlatformPublisher = {
    ...real,
    verify: () =>
      Promise.resolve({
        outcome: 'problem',
        reason: 'wrong_type',
        usage: null,
        load: { accountPercent: null, appPercent: null, regainMinutes: 0 },
      }),
  }
  const before = publishCalls()
  clock.set(plus(clock.now(), 40))
  expect(
    await searchTarget(
      { ...deps, publishers: { instagram: wrong } },
      job(world, await only(post.postId)),
    ),
  ).toMatchObject({ to: 'published' })
  expect((await only(post.postId)).external_post_id).toBe(out.external_post_id)
  expect(publishCalls()).toBe(before)
})

test("«Riprova» from problem: Meta refuses to read the post, but it is among the account's posts: not published again", async () => {
  const { world, post, clock, deps, out } = await publishedNow()
  await admin.query(
    `update post_targets set status = 'unknown', step = 'recheck', attempts = 0,
            next_attempt_at = now(), generation = generation + 2 where id = $1`,
    [out.id],
  )
  // its own id answers 100/33, a refusal that may pass; the list of the account still has it
  mock.scenario('asset_removed', { id: out.external_post_id ?? '' })
  const before = publishCalls()
  clock.set(plus(clock.now(), 40))
  expect(await searchTarget(deps, job(world, await only(post.postId)))).toMatchObject({
    to: 'published',
  })
  expect((await only(post.postId)).external_post_id).toBe(out.external_post_id)
  expect(publishCalls()).toBe(before)
})
