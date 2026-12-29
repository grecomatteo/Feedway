import { createHmac, randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { removeOrphanFiles, requestAccountInsightsRefresh } from '@app/application'
import { INSIGHTS_HISTORY_CALLS_PER_DAY, nextPostFetchAt } from '@app/domain'
import type { Runtime } from '@app/infrastructure'
import { seed, startTestDatabase, type TestDatabase } from '@app/infrastructure/testing'
import { META_MOCK, startMetaMock, type MetaMock } from '@app/meta-mock'
import type { JobHandlerDeps } from '../job-handler.js'
import { insightsAccount, insightsCollect, insightsPost, insightsScan } from './insights.js'
import {
  FORNO_LUCE,
  accountsRuntime,
  agency,
  connection,
  handlerDeps,
  recordingQueue,
  type Agency,
} from '../../tests/accounts-jobs.js'

// The statistics' collection (plan 12b, Task S2) against the fake Graph API. Other agencies are
// the isolation battery's (isolation.int.test.ts).

let tdb: TestDatabase
let mock: MetaMock
let runtime: Runtime
let admin: pg.Client

const { instagram, pages } = META_MOCK
/** The Instagram account with posts in the fake Graph API (`fixtures/media.json`). */
const CAFFE = { platform: 'instagram' as const, externalId: instagram.shared, pageId: null }
/** Two days after the fixtures' newest post. */
const NOW = new Date('2026-11-20T10:00:00Z')
const HOUR = 3_600_000

beforeAll(async () => {
  tdb = await startTestDatabase()
  mock = await startMetaMock()
  runtime = await accountsRuntime(tdb, mock)
  admin = new pg.Client({ connectionString: tdb.adminUrl })
  await admin.connect()
}, 120_000)

afterEach(() => {
  mock.scenario('default')
})

afterAll(async () => {
  await runtime.queue.stop({ graceful: false, timeoutMs: 1000 }).catch(() => undefined)
  await runtime.close()
  await admin.end()
  await mock.stop()
  await tdb.stop()
})

const depsAt = (at: Date, queue = recordingQueue()): JobHandlerDeps => ({
  ...handlerDeps(runtime, queue),
  clock: { now: () => at },
})

const round = (
  of: Agency,
  accountId: string,
  at = NOW,
  mode: 'round' | 'stories' | 'refresh' = 'round',
) =>
  insightsAccount(
    { id: 'lavoro', data: { organizationId: of.organizationId, accountId, mode } },
    depsAt(at),
  )

const readPost = (of: Agency, postStatsId: string, at = NOW, force = false) =>
  insightsPost(
    { id: 'lavoro', data: { organizationId: of.organizationId, postStatsId, force } },
    depsAt(at),
  )

const rows = async <R extends object>(sql: string, params: unknown[]) =>
  (await admin.query<R>(sql, params)).rows

const state = async (accountId: string) =>
  (
    await rows<{
      last_status: string | null
      history_calls: number
      history_before: string | null
      history_day: string | null
      media_done: boolean
    }>(
      `select last_status, history_calls, to_char(history_before, 'YYYY-MM-DD') as history_before,
              to_char(history_day, 'YYYY-MM-DD') as history_day, media_done
       from insights_account_state where social_account_id = $1`,
      [accountId],
    )
  )[0]

async function caffe(): Promise<{ of: Agency; accountId: string; connectionId: string }> {
  const of = await agency(tdb, runtime)
  const made = await connection(runtime, of, { accounts: [CAFFE] })
  return { of, accountId: made.accounts[CAFFE.externalId] ?? '', connectionId: made.id }
}

const graphCalls = () => mock.calls().filter((c) => c.path !== '/debug_token').length

describe('the account round', () => {
  test('followers, the last days, the periods and the new posts, without duplicates', async () => {
    const { of, accountId } = await caffe()
    await round(of, accountId)
    expect(await state(accountId)).toMatchObject({ last_status: 'ok' })
    const followers = await rows<{ followers: number }>(
      'select followers from account_followers where social_account_id = $1',
      [accountId],
    )
    expect(followers).toEqual([{ followers: 5120 }])
    const days = await rows<{ day: string; followers: number | null }>(
      `select to_char(day, 'YYYY-MM-DD') as day, followers from account_stats_daily
       where social_account_id = $1 and day >= '2026-11-17' order by day`,
      [accountId],
    )
    // the last 3 days and today (agency's zone), today with the followers read now
    expect(days.map((d) => d.day)).toEqual(['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'])
    expect(days.at(-1)?.followers).toBe(5120)
    const periods = await rows<{ period: string; from_day: string; to_day: string }>(
      `select period, to_char(from_day, 'YYYY-MM-DD') as from_day, to_char(to_day, 'YYYY-MM-DD') as to_day
       from account_stats_period where social_account_id = $1 order by period`,
      [accountId],
    )
    expect(periods).toEqual(
      [
        { period: 'last_28', from_day: '2026-10-23', to_day: '2026-11-19' },
        { period: 'last_7', from_day: '2026-11-13', to_day: '2026-11-19' },
      ].sort((a, b) => a.period.localeCompare(b.period)),
    )
    const posts = await rows<{
      external_media_id: string
      next_fetch_at: Date
      thumbnail_key: string | null
    }>(
      'select external_media_id, next_fetch_at, thumbnail_key from post_stats where social_account_id = $1',
      [accountId],
    )
    // the posts of the last 30 days (and 2 of margin) are read by the scan at once
    expect(posts.length).toBeGreaterThan(0)
    for (const p of posts) {
      expect(p.next_fetch_at.getTime()).toBe(NOW.getTime())
      expect(p.thumbnail_key).toMatch(
        new RegExp(`^org/${of.organizationId}/insights/${accountId}/[0-9a-f-]{36}\\.webp$`),
      )
      expect(await runtime.storage.get(p.thumbnail_key ?? '')).not.toBeNull()
    }

    // six hours later: the same posts, the last days read again
    const fetched = await rows<{ fetched_at: Date }>(
      `select fetched_at from account_stats_daily where social_account_id = $1 and day = '2026-11-18'`,
      [accountId],
    )
    await round(of, accountId, new Date(NOW.getTime() + 6 * HOUR))
    expect(
      Number(
        (
          await rows<{ n: string }>(
            'select count(*) as n from post_stats where social_account_id = $1',
            [accountId],
          )
        )[0]?.n,
      ),
    ).toBe(posts.length)
    const again = await rows<{ fetched_at: Date }>(
      `select fetched_at from account_stats_daily where social_account_id = $1 and day = '2026-11-18'`,
      [accountId],
    )
    expect(again[0]?.fetched_at.getTime()).toBeGreaterThan(fetched[0]?.fetched_at.getTime() ?? 0)
    expect(
      await rows('select followers from account_followers where social_account_id = $1', [
        accountId,
      ]),
    ).toHaveLength(2)
  })

  test('a Page: followers, days and posts with the Page token', async () => {
    const of = await agency(tdb, runtime)
    const made = await connection(runtime, of, { accounts: FORNO_LUCE })
    const pageId = made.accounts[pages.withInstagram] ?? ''
    await round(of, pageId)
    expect(await state(pageId)).toMatchObject({ last_status: 'ok' })
    expect(
      await rows('select 1 from account_stats_daily where social_account_id = $1', [pageId]),
    ).not.toHaveLength(0)
  })

  test('the history keeps to its calls a day; once complete it costs no call', async () => {
    const { of, accountId } = await caffe()
    await round(of, accountId)
    const first = await state(accountId)
    expect(first?.media_done).toBe(true)
    expect(first?.history_calls).toBeGreaterThan(0)
    expect(first?.history_calls).toBeLessThanOrEqual(INSIGHTS_HISTORY_CALLS_PER_DAY)
    expect(first?.history_day).toBe('2026-11-20')

    // 90 days of Instagram fit in one day's calls: the next round asks only its own
    const before = graphCalls()
    await round(of, accountId, new Date(NOW.getTime() + 6 * HOUR))
    const second = await state(accountId)
    expect(second?.history_before).toBe(first?.history_before)
    // only the round's own calls: followers, 4 days, 2 periods, a page of posts
    expect(graphCalls() - before).toBeLessThan(20)
  })

  test("an Instagram profile's days go back 90 days, as Meta keeps them", async () => {
    const { of, accountId } = await caffe()
    for (let day = 0; day < 3; day++)
      await round(of, accountId, new Date(NOW.getTime() + day * 24 * HOUR))
    const [oldest] = await rows<{ day: string }>(
      `select to_char(min(day), 'YYYY-MM-DD') as day from account_stats_daily
       where social_account_id = $1`,
      [accountId],
    )
    // 90 days before the first round, never older
    expect(oldest?.day).toBe('2026-08-22')
    expect(
      (
        await rows<{ history_done: boolean }>(
          'select history_done from insights_account_state where social_account_id = $1',
          [accountId],
        )
      )[0]?.history_done,
    ).toBe(true)
  })

  // review of the 0.19.0, 2.1.1: with ~1.450 old posts the days waited ~10 nights behind them
  test("the history reads the account's days before the old posts", async () => {
    const { of, accountId } = await caffe()
    // Instagram's days cost a call each: today's history has the 87 days left, none for the posts
    await admin.query(
      `insert into insights_account_state (organization_id, social_account_id, history_day, history_calls)
       values ($1, $2, '2026-11-20', $3)`,
      [of.organizationId, accountId, INSIGHTS_HISTORY_CALLS_PER_DAY - 87],
    )
    await round(of, accountId)
    const [oldest] = await rows<{ day: string }>(
      `select to_char(min(day), 'YYYY-MM-DD') as day from account_stats_daily
       where social_account_id = $1`,
      [accountId],
    )
    expect(oldest?.day).toBe('2026-08-22')
    expect(await state(accountId)).toMatchObject({
      last_status: 'ok',
      media_done: false,
      history_calls: INSIGHTS_HISTORY_CALLS_PER_DAY,
    })
  })

  test('a post Meta never reads does not stop the history; the old days are read anyway', async () => {
    const { of, accountId } = await caffe()
    // every post's numbers refused, as for one published before the account was professional
    mock.scenario('error', {
      path: new RegExp(`^/(?!${instagram.shared}/)[^/]+/insights$`),
      code: 100,
      subcode: 2108006,
    })
    // two months on, every post is older than the first listing: the history reads them, after
    // the days (the next day's calls for the posts the first day's did not reach)
    await round(of, accountId, new Date(NOW.getTime() + 60 * 24 * HOUR))
    const at = new Date(NOW.getTime() + 61 * 24 * HOUR)
    await round(of, accountId, at)
    const after = await state(accountId)
    expect(after?.last_status).toBe('ok')
    // the history went past the posts to the days before the last ones read
    expect((after?.history_before ?? '9999') < '2027-01-01').toBe(true)
    // the posts wait unread for their rule's next time: the history does not ask them again
    const posts = await rows<{ fetched_at: Date | null; next_fetch_at: Date | null }>(
      'select fetched_at, next_fetch_at from post_stats where social_account_id = $1',
      [accountId],
    )
    expect(posts.length).toBeGreaterThan(0)
    for (const p of posts) {
      expect(p.fetched_at).toBeNull()
      expect(p.next_fetch_at?.getTime() ?? 0).toBeGreaterThan(at.getTime())
    }
  })

  test('the days of the rounds missed are read by the next one', async () => {
    const { of, accountId } = await caffe()
    await round(of, accountId)
    // ten days without rounds (worker stopped, module off…)
    await round(of, accountId, new Date(NOW.getTime() + 10 * 24 * HOUR))
    const days = await rows<{ day: string }>(
      `select to_char(day, 'YYYY-MM-DD') as day from account_stats_daily
       where social_account_id = $1 and day between '2026-11-20' and '2026-11-30' order by day`,
      [accountId],
    )
    expect(days).toHaveLength(11)
  })

  test('with the usage at 50% the round stops, and the next one reads nothing', async () => {
    const { of, accountId } = await caffe()
    mock.scenario('usage_high', { business: 60 })
    const said = vi.spyOn(runtime.logger, 'info')
    await round(of, accountId)
    expect(await state(accountId)).toMatchObject({ last_status: 'waiting' })
    // the stop says the calls made and Meta's counters (test of 0.20.0, point 9)
    const stopped = said.mock.calls.find((c) => c[1] === 'insights stopped')?.[0]
    said.mockRestore()
    expect(stopped).toMatchObject({
      status: 'waiting',
      calls: expect.any(Number) as number,
      load: expect.objectContaining({ accountPercent: expect.any(Number) as number }) as object,
    })
    mock.scenario('default')
    const before = graphCalls()
    await round(of, accountId, new Date(NOW.getTime() + 10 * 60_000))
    expect(graphCalls()).toBe(before)
    expect(await state(accountId)).toMatchObject({ last_status: 'waiting' })
  })

  test('without the statistics permission nothing is asked to Meta, and nobody is told', async () => {
    const { of, accountId, connectionId } = await caffe()
    await admin.query(`update account_connections set scopes = '{pages_show_list}' where id = $1`, [
      connectionId,
    ])
    const before = graphCalls()
    await round(of, accountId)
    expect(graphCalls()).toBe(before)
    expect(await state(accountId)).toMatchObject({ last_status: 'permission_missing' })
    expect(
      await rows('select 1 from outbox_events where organization_id = $1', [of.organizationId]),
    ).toEqual([])
  })

  test('with the module off nothing is read, and the rounds are not queued', async () => {
    const { of, accountId } = await caffe()
    await admin.query(
      `update organizations set settings = '{"modules":{"insights":false}}' where id = $1`,
      [of.organizationId],
    )
    const before = graphCalls()
    await round(of, accountId)
    expect(graphCalls()).toBe(before)
    expect(await state(accountId)).toBeUndefined()
    const queue = recordingQueue()
    await insightsCollect({ id: 'lavoro', data: {} }, depsAt(NOW, queue))
    expect(
      queue.sent.filter(
        (j) => (j.data as { organizationId: string }).organizationId === of.organizationId,
      ),
    ).toEqual([])
  })

  // points 7 and 8 of the 0.20.0 test: the totals an agent asks are read here, the MCP process
  // reaches no Meta; 30 days across the change to winter time are taken (721 hours)
  test('the totals of the periods an agent asked are read and kept as custom', async () => {
    const { of, accountId } = await caffe()
    await insightsAccount(
      {
        id: 'lavoro',
        data: {
          organizationId: of.organizationId,
          accountId,
          mode: 'totals',
          spans: [
            { from: '2026-10-02', to: '2026-10-31' },
            { from: 'not-a-day', to: '2026-10-31' },
          ],
        },
      },
      depsAt(NOW),
    )
    const kept = await rows<{ period: string; from_day: string; to_day: string; reach: number }>(
      `select period, to_char(from_day, 'YYYY-MM-DD') as from_day,
              to_char(to_day, 'YYYY-MM-DD') as to_day, metrics -> 'reach' as reach
       from account_stats_period where social_account_id = $1`,
      [accountId],
    )
    expect(kept.map(({ reach, ...k }) => ({ ...k, reach: typeof reach }))).toEqual([
      { period: 'custom', from_day: '2026-10-02', to_day: '2026-10-31', reach: 'number' },
    ])
    // only the totals: no round, so no state written
    expect(await state(accountId)).toBeUndefined()
  })

  // review of #489: a refusal is kept as an empty row, so nobody asks again at every opening
  test('totals Meta refuses leave an empty row, the mark of a failed attempt', async () => {
    const { of, accountId } = await caffe()
    mock.scenario('error', { path: `/${instagram.shared}/insights`, code: 100 })
    await insightsAccount(
      {
        id: 'lavoro',
        data: {
          organizationId: of.organizationId,
          accountId,
          mode: 'totals',
          spans: [{ from: '2026-11-01', to: '2026-11-07' }],
        },
      },
      depsAt(NOW),
    )
    expect(
      await rows<{ period: string; metrics: unknown }>(
        'select period, metrics from account_stats_period where social_account_id = $1',
        [accountId],
      ),
    ).toEqual([{ period: 'custom', metrics: {} }])
  })

  test('«Aggiorna ora» at most once every 5 minutes', async () => {
    const { of, accountId } = await caffe()
    const queue = recordingQueue()
    const deps = { ...depsAt(NOW, queue) }
    const ask = (at: Date) =>
      requestAccountInsightsRefresh({ ...deps, clock: { now: () => at } }, of, accountId)
    expect(await ask(NOW)).toEqual({ queued: true })
    expect(await ask(new Date(NOW.getTime() + 60_000))).toEqual({
      queued: false,
      retryAt: new Date(NOW.getTime() + 5 * 60_000),
    })
    expect(await ask(new Date(NOW.getTime() + 5 * 60_000))).toEqual({ queued: true })
    expect(queue.sent.map((j) => j.data)).toEqual([
      { organizationId: of.organizationId, accountId, mode: 'refresh' },
      { organizationId: of.organizationId, accountId, mode: 'refresh' },
    ])
  })
})

describe('the posts', () => {
  test('the scan queues the posts due; a post read is read again by the rule', async () => {
    const { of, accountId } = await caffe()
    await round(of, accountId)
    const queue = recordingQueue()
    await insightsScan({ id: 'lavoro', data: {} }, depsAt(NOW, queue))
    const due = queue.sent
      .filter((j) => j.name === 'insights.post')
      .map((j) => j.data as { organizationId: string; postStatsId: string })
      .filter((d) => d.organizationId === of.organizationId)
    expect(due.length).toBeGreaterThan(0)
    const [first] = due
    if (!first) throw new Error('no post due')
    await readPost(of, first.postStatsId)
    const [row] = await rows<{
      metrics: Record<string, number>
      next_fetch_at: Date
      published_at: Date
    }>('select metrics, next_fetch_at, published_at from post_stats where id = $1', [
      first.postStatsId,
    ])
    expect(Object.keys(row?.metrics ?? {})).toContain('views')
    // the next reading the rule gives
    expect(row?.next_fetch_at).toEqual(nextPostFetchAt('image', row?.published_at ?? NOW, NOW))

    // not due any more: nothing is read
    const before = graphCalls()
    await readPost(of, first.postStatsId)
    expect(graphCalls()).toBe(before)
    // «Aggiorna ora» less than 5 minutes after: nothing either; after, it is read
    await readPost(of, first.postStatsId, new Date(NOW.getTime() + 60_000), true)
    expect(graphCalls()).toBe(before)
    await readPost(of, first.postStatsId, new Date(NOW.getTime() + 6 * 60_000), true)
    expect(graphCalls()).toBeGreaterThan(before)
  })

  test('a post Meta does not read comes back at its rule, not every hour', async () => {
    const { of, accountId } = await caffe()
    await round(of, accountId)
    const [post] = await rows<{ id: string; external_media_id: string; published_at: Date }>(
      `select id, external_media_id, published_at from post_stats
       where social_account_id = $1 and media_type <> 'story' order by published_at desc limit 1`,
      [accountId],
    )
    if (!post) throw new Error('no post')
    const later = new Date(NOW.getTime() + 30 * 24 * HOUR)
    mock.scenario('error', { path: `/${post.external_media_id}/insights`, code: 100 })
    await readPost(of, post.id, later, true)
    const [row] = await rows<{ next_fetch_at: Date | null }>(
      'select next_fetch_at from post_stats where id = $1',
      [post.id],
    )
    expect(row?.next_fetch_at).toEqual(nextPostFetchAt('image', post.published_at, later))
    expect((row?.next_fetch_at?.getTime() ?? 0) - later.getTime()).toBeGreaterThan(24 * HOUR)
  })

  test('a post whose account cannot be read comes back in 6 hours, not at every scan', async () => {
    const { of, accountId } = await caffe()
    await round(of, accountId)
    const [post] = await rows<{ id: string }>(
      'select id from post_stats where social_account_id = $1 limit 1',
      [accountId],
    )
    await admin.query('update social_accounts set active = false where id = $1', [accountId])
    await readPost(of, post?.id ?? '')
    const [row] = await rows<{ next_fetch_at: Date }>(
      'select next_fetch_at from post_stats where id = $1',
      [post?.id],
    )
    expect(row?.next_fetch_at.getTime()).toBe(NOW.getTime() + 6 * HOUR)
  })

  test('a post of Feedway is linked to its destination; deleted, its numbers stay', async () => {
    const { of, accountId } = await caffe()
    const workspaceId = await seed(tdb.runtimeUrl, (sd) => sd.workspace(of.organizationId))
    const [postId, targetId] = [randomUUID(), randomUUID()]
    await admin.query(
      `insert into posts (id, organization_id, workspace_id, type, caption, status, options,
                          created_by, updated_by)
       values ($1, $2, $3, 'photo', 'Caffè', 'published', '{"shareToFeed":true,"choices":[]}', $4, $4)`,
      [postId, of.organizationId, workspaceId, of.ownerId],
    )
    // it went out as the newest post of the fake account
    await admin.query(
      `insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status,
                                 external_post_id, published_at)
       values ($1, $2, $3, $4, $5, 'published', '1790000000000001', now())`,
      [targetId, of.organizationId, workspaceId, postId, accountId],
    )
    await round(of, accountId)
    const linked = () =>
      rows<{ post_target_id: string | null }>(
        `select post_target_id from post_stats
         where social_account_id = $1 and external_media_id = '1790000000000001'`,
        [accountId],
      )
    expect(await linked()).toEqual([{ post_target_id: targetId }])
    await admin.query('delete from posts where id = $1', [postId])
    expect(await linked()).toEqual([{ post_target_id: null }])
  })

  test('two rounds without a post of Feedway: it is «tolto», and its numbers stay', async () => {
    const { of, accountId } = await caffe()
    const workspaceId = await seed(tdb.runtimeUrl, (sd) => sd.workspace(of.organizationId))
    const [postId, targetId] = [randomUUID(), randomUUID()]
    const external = '1790000000000001'
    await admin.query(
      `insert into posts (id, organization_id, workspace_id, type, caption, status, options,
                          created_by, updated_by)
       values ($1, $2, $3, 'photo', 'Caffè', 'published', '{"shareToFeed":true,"choices":[]}', $4, $4)`,
      [postId, of.organizationId, workspaceId, of.ownerId],
    )
    await admin.query(
      `insert into post_targets (id, organization_id, workspace_id, post_id, account_id, status,
                                 external_post_id, published_at)
       values ($1, $2, $3, $4, $5, 'confirmed', $6, $7)`,
      [targetId, of.organizationId, workspaceId, postId, accountId, external, NOW],
    )
    const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR)
    await round(of, accountId)
    const [stats] = await rows<{ id: string }>(
      'select id from post_stats where social_account_id = $1 and external_media_id = $2',
      [accountId, external],
    )
    await readPost(of, stats?.id ?? '')
    const numbers = () =>
      rows('select metrics, fetched_at from post_stats where id = $1', [stats?.id])
    const known = await numbers()
    const statusOf = async () =>
      (
        await rows<{ status: string }>('select status from post_targets where id = $1', [targetId])
      )[0]?.status

    mock.scenario('post_deleted', { id: external })
    await round(of, accountId, later(6))
    await readPost(of, stats?.id ?? '', later(6), true)
    expect(await statusOf()).toBe('confirmed')
    await round(of, accountId, later(12))
    expect(await statusOf()).toBe('removed')
    expect(await numbers()).toEqual(known)
  })

  test('a thumbnail without its row goes with the night’s clean-up', async () => {
    const { of, accountId } = await caffe()
    await round(of, accountId)
    const [post] = await rows<{ id: string; thumbnail_key: string }>(
      'select id, thumbnail_key from post_stats where social_account_id = $1 and thumbnail_key is not null limit 1',
      [accountId],
    )
    if (!post) throw new Error('no thumbnail')
    await removeOrphanFiles(
      { uow: runtime.uow, storage: runtime.storage, logger: runtime.logger },
      new Date(Date.now() + HOUR),
    )
    expect(await runtime.storage.get(post.thumbnail_key)).not.toBeNull()
    await admin.query('delete from post_stats where id = $1', [post.id])
    await removeOrphanFiles(
      { uow: runtime.uow, storage: runtime.storage, logger: runtime.logger },
      new Date(Date.now() + HOUR),
    )
    expect(await runtime.storage.get(post.thumbnail_key)).toBeNull()
  })

  test('a story published elsewhere is seen from the stories and read before it goes', async () => {
    const of = await agency(tdb, runtime)
    const made = await connection(runtime, of, { accounts: FORNO_LUCE })
    const igId = made.accounts[instagram.ofPage] ?? ''
    // a story out now on the account, not from Feedway
    const graph = `${mock.url}/v25.0`
    const token = META_MOCK.tokens.systemUser
    const proof = createHmac('sha256', META_MOCK.app.secret).update(token).digest('hex')
    const container = (await (
      await fetch(
        `${graph}/${instagram.ofPage}/media?access_token=${token}&appsecret_proof=${proof}`,
        {
          method: 'POST',
          body: new URLSearchParams({
            media_type: 'STORIES',
            image_url: `${mock.url}/pictures/post-1.jpg`,
          }),
        },
      )
    ).json()) as { id: string }
    const story = (await (
      await fetch(
        `${graph}/${instagram.ofPage}/media_publish?access_token=${token}&appsecret_proof=${proof}`,
        {
          method: 'POST',
          body: new URLSearchParams({ creation_id: container.id }),
        },
      )
    ).json()) as { id: string }
    const now = new Date()
    await round(of, igId, now, 'stories')
    const [row] = await rows<{
      id: string
      media_type: string
      next_fetch_at: Date
      published_at: Date
    }>(
      'select id, media_type, next_fetch_at, published_at from post_stats where external_media_id = $1',
      [story.id],
    )
    expect(row?.media_type).toBe('story')
    expect(row?.next_fetch_at.getTime()).toBe((row?.published_at.getTime() ?? 0) + 20 * HOUR)
    // read at once («Aggiorna ora»), still up
    await readPost(of, row?.id ?? '', now, true)
    const [read] = await rows<{ metrics: Record<string, number> }>(
      'select metrics from post_stats where id = $1',
      [row?.id],
    )
    expect(Object.keys(read?.metrics ?? {})).toContain('navigation')
  })
})
