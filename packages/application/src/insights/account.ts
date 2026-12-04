import {
  addDays,
  dayBounds,
  daysBetween,
  INSIGHTS_HISTORY_CALLS_PER_DAY,
  INSIGHTS_HISTORY_DAYS,
  INSIGHTS_REREAD_DAYS,
  insightsReadAllowed,
  instantToZoned,
  nextHistoryDays,
  nextPostFetchAt,
  periodsToRead,
  type LocalDate,
} from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { InsightsAccountState } from '../ports/insights.js'
import type {
  InsightsFailure,
  InsightsMedia,
  InsightsRead,
  InsightsSession,
} from '../ports/insights-reader.js'
import { MAX_DAILY_DAYS } from '../ports/insights-reader.js'
import type { InsightsAccountJobData } from '../ports/job-queue.js'
import type { PlatformLoad } from '../ports/platform-connector.js'
import type { Tx } from '../ports/tx.js'
import {
  openInsightsTarget,
  recordInsightsLoad,
  type InsightsJobDeps,
  type InsightsSkip,
  type InsightsTarget,
} from './access.js'
import { storeThumbnails } from './thumbnails.js'

// `insights.account` (plan 12b, Task S2, scelte 7 e 9; Matteo 4/12: «ogni 6 ore»): one account's
// round. Followers now, the last days (Meta corrects them for 48 hours), the periods' totals, the
// posts published since the last round, and a piece of the history, each step only while the
// usage of the account and of the app stays under 50%, so publishing always comes first. The
// readings are made outside any transaction; each step's rows are saved as soon as it is read, so
// a round stopped halfway keeps what it read.

export type InsightsAccountJob = { organizationId: string } & InsightsAccountJobData

export type InsightsAccountOutcome =
  | { outcome: InsightsSkip }
  /** usage at 50% or more: nothing read, the next round tries again */
  | { outcome: 'waiting' }
  | {
      outcome: 'read'
      /** `ok`, or why the round stopped: a failure of the reader, or `waiting` */
      status: 'ok' | 'waiting' | InsightsFailure
      calls: number
      newPosts: number
      historyCalls: number
    }

/** The posts a round lists back to, at most: the last round, less two days of margin. */
const LIST_MARGIN_DAYS = 2
/** The first round lists the last 30 days; the history lists the rest. */
const FIRST_LIST_DAYS = 30
/** Pages of posts one listing reads at most (a page is 25 to 50 posts). */
const MAX_LIST_PAGES = 4
const DAY_MS = 86_400_000

/** Counts the calls and keeps the last counters of the platform. */
class Meter {
  calls = 0
  load: PlatformLoad | null = null
  constructor(private readonly now: Date) {}
  take<T>(read: InsightsRead<T>): InsightsRead<T> {
    this.calls += read.calls
    if (read.load) this.load = read.load
    return read
  }
  /** The last answer said the usage reached 50%: the round stops here. */
  busy(): boolean {
    return (
      this.load !== null &&
      !insightsReadAllowed({ account: { ...this.load, readAt: this.now }, agency: null }, this.now)
    )
  }
}

/** Why a round stops halfway: what it read stays saved. Caught by the round, never thrown out. */
class Stop extends Error {
  override readonly name = 'Stop'
  constructor(readonly status: 'waiting' | InsightsFailure) {
    super(`insights round stopped: ${status}`)
  }
}

/** The read's value, or a `Stop` with why. */
function valueOf<T>(read: InsightsRead<T>, meter: Meter): T {
  meter.take(read)
  if (!read.ok) throw new Stop(read.reason)
  return read.value
}

const isoDay = (at: Date, timeZone: string): LocalDate => instantToZoned(at, timeZone).localDate

interface Round {
  deps: InsightsJobDeps
  target: InsightsTarget
  session: InsightsSession
  meter: Meter
  now: Date
  today: LocalDate
  scope: { organizationId: string; userId: null }
}

const save = <T>(round: Round, fn: (tx: Tx) => Promise<T>) => round.deps.uow.run(round.scope, fn)

/** Followers now: Meta keeps no history of them, so each reading is kept. */
async function readFollowers(round: Round) {
  const { followers } = valueOf(await round.session.followers(), round.meter)
  if (followers === null) return
  const { organizationId, accountId } = round.target
  await save(round, (tx) =>
    tx.insights.saveFollowers(organizationId, accountId, {
      day: round.today,
      followers,
      at: round.now,
    }),
  )
}

/** The days `fromDay`–`toDay`, at most `MAX_DAILY_DAYS` a reading; returns the days read. */
async function readDays(round: Round, fromDay: LocalDate, toDay: LocalDate) {
  const days = valueOf(
    await round.session.daily({ fromDay, toDay, timeZone: round.target.timeZone }),
    round.meter,
  )
  const { organizationId, accountId } = round.target
  await save(round, (tx) => tx.insights.saveDays(organizationId, accountId, days, round.now))
  return days
}

/** Meta's totals of each period the round keeps (reach is never a sum of days). */
async function readPeriods(round: Round) {
  const { organizationId, accountId, timeZone } = round.target
  for (const period of periodsToRead(round.today)) {
    if (daysBetween(period.fromDay, period.toDay) + 1 > round.session.maxTotalsDays) continue
    if (round.meter.busy()) throw new Stop('waiting')
    const { start, end } = dayBounds(period.fromDay, period.toDay, timeZone)
    const metrics = valueOf(await round.session.totals({ since: start, until: end }), round.meter)
    await save(round, (tx) =>
      tx.insights.savePeriod(organizationId, accountId, { ...period, metrics }, round.now),
    )
  }
}

/**
 * Adds the posts not known yet; `due`: when the scan reads each new one (null: the history does).
 * Their thumbnails are stored while Meta's address is fresh.
 */
async function addPosts(
  round: Round,
  media: readonly InsightsMedia[],
  due: (m: InsightsMedia) => Date | null,
): Promise<number> {
  if (media.length === 0) return 0
  const { organizationId, accountId } = round.target
  const byExternal = new Map(media.map((m) => [m.externalId, m]))
  const added = await save(round, async (tx) => {
    // the destination of Feedway each one went out from, if any
    const targets = await tx.publishing.targetsByExternalPost(organizationId, accountId, [
      ...byExternal.keys(),
    ])
    return tx.insights.addPosts(
      organizationId,
      accountId,
      [...byExternal.values()].map((m) => ({
        id: round.deps.ids.newId(),
        externalMediaId: m.externalId,
        postTargetId: targets.get(m.externalId) ?? null,
        mediaType: m.kind,
        publishedAt: m.publishedAt,
        permalink: m.permalink,
        nextFetchAt: due(m),
      })),
    )
  })
  await storeThumbnails(
    round.deps,
    round.target,
    added.map((p) => ({
      id: p.id,
      pictureUrl: byExternal.get(p.externalMediaId)?.pictureUrl ?? null,
    })),
  )
  return added.length
}

/** The posts published since the last round (less a margin), read by the scan within minutes. */
async function readNewPosts(round: Round, state: InsightsAccountState): Promise<number> {
  const since = new Date(
    (state.lastRoundAt?.getTime() ?? round.now.getTime() - FIRST_LIST_DAYS * DAY_MS) -
      LIST_MARGIN_DAYS * DAY_MS,
  )
  let added = 0
  let after: string | undefined
  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    if (round.meter.busy()) throw new Stop('waiting')
    const read = valueOf(
      await round.session.recentMedia(after === undefined ? { since } : { since, after }),
      round.meter,
    )
    added += await addPosts(round, read.media, () => round.now)
    if (read.next === null) break
    after = read.next
  }
  return added
}

/** The stories up now, also those published elsewhere: read at 20 and 23 hours (scelta 8). */
async function readStories(round: Round): Promise<number> {
  const stories = valueOf(await round.session.activeStories(), round.meter)
  return addPosts(round, stories, (m) =>
    nextPostFetchAt('story', m.publishedAt ?? round.now, round.now),
  )
}

/**
 * A piece of the history (scelta 9): the old posts' list, their numbers, then the days back to
 * where Meta gives them, at most `INSIGHTS_HISTORY_CALLS_PER_DAY` calls a day for the account.
 * Returns the calls it made; the state is saved after each step.
 */
async function readHistory(round: Round, state: InsightsAccountState): Promise<number> {
  const { organizationId, accountId } = round.target
  const spentToday = state.historyDay === round.today ? state.historyCalls : 0
  const start = round.meter.calls
  const spent = () => round.meter.calls - start
  const left = () => INSIGHTS_HISTORY_CALLS_PER_DAY - spentToday - spent()
  const patch = (more: Partial<InsightsAccountState>) =>
    save(round, (tx) =>
      tx.insights.saveState(organizationId, accountId, {
        ...more,
        historyDay: round.today,
        historyCalls: spentToday + spent(),
      }),
    )
  const ready = () => {
    if (round.meter.busy()) throw new Stop('waiting')
    return left() > 0
  }

  // 1. the old posts' list, a page a call
  let { mediaCursor, mediaDone } = state
  const since = new Date(round.now.getTime() - INSIGHTS_HISTORY_DAYS * DAY_MS)
  while (!mediaDone && ready()) {
    const read = valueOf(
      await round.session.recentMedia(
        mediaCursor === null ? { since } : { since, after: mediaCursor },
      ),
      round.meter,
    )
    await addPosts(round, read.media, () => null)
    mediaCursor = read.next
    mediaDone = read.next === null
    await patch({ mediaCursor, mediaDone })
  }

  // 2. the numbers of the posts never read, newest first
  while (mediaDone && ready()) {
    const posts = await save(round, (tx) =>
      tx.insights.unreadPosts(organizationId, accountId, Math.max(1, Math.min(25, left()))),
    )
    if (posts.length === 0) break
    for (const post of posts) {
      if (!ready()) break
      const read = round.meter.take(
        await round.session.mediaInsights({
          externalId: post.externalMediaId,
          kind: post.mediaType,
        }),
      )
      if (!read.ok && read.reason !== 'gone' && read.reason !== 'not_enough_viewers')
        throw new Stop(read.reason)
      const published = post.publishedAt ?? round.now
      await save(round, (tx) =>
        tx.insights.savePostReading(organizationId, post.id, {
          metrics: read.ok ? read.value : null,
          at: round.now,
          nextFetchAt:
            read.ok || read.reason === 'not_enough_viewers'
              ? nextPostFetchAt(post.mediaType, published, round.now)
              : null,
        }),
      )
    }
    await patch({})
  }

  // 3. the days, back from where the history stopped (or the days every round reads)
  let { historyBefore, historyDone } = state
  while (!historyDone && ready()) {
    const piece = nextHistoryDays(
      round.today,
      historyBefore ?? addDays(round.today, -INSIGHTS_REREAD_DAYS),
      Math.min(MAX_DAILY_DAYS, left()),
    )
    if (piece === null) historyDone = true
    else {
      const days = await readDays(round, piece.fromDay, piece.toDay)
      historyBefore = piece.fromDay
      // Meta gives nothing older: the history is complete
      if (days.every((d) => Object.keys(d.metrics).length === 0)) historyDone = true
    }
    await patch({ historyBefore, historyDone })
  }
  return spent()
}

/**
 * One account's statistics. A failure of the platform is the account's status, never the job's
 * error: an account without the permission does not stop the others, and nobody is told (it is
 * not a problem of the publishing). Only the database's errors fail the job.
 */
export async function collectAccountInsights(
  deps: InsightsJobDeps,
  job: InsightsAccountJob,
  signal?: AbortSignal,
): Promise<InsightsAccountOutcome> {
  if (!isUuid(job.organizationId)) throw new Error('insights job without organizationId')
  if (!isUuid(job.accountId)) throw new Error('insights job without accountId')
  const { organizationId, accountId } = job
  const scope = { organizationId, userId: null }
  const now = deps.clock.now()

  const opened = await deps.uow.run(scope, async (tx) => {
    const target = await openInsightsTarget(tx, deps, organizationId, accountId)
    const state = await tx.insights.state(organizationId, accountId)
    if (target === 'permission_missing' && job.mode !== 'stories')
      await tx.insights.saveState(organizationId, accountId, {
        lastRoundAt: now,
        lastStatus: 'permission_missing',
      })
    return { target, state }
  })
  const { target, state } = opened
  if (typeof target === 'string') return { outcome: target }
  if (job.mode === 'stories' && target.platform !== 'instagram') return { outcome: 'skipped' }
  if (!insightsReadAllowed(target.usage, now)) {
    if (job.mode !== 'stories')
      await deps.uow.run(scope, (tx) =>
        tx.insights.saveState(organizationId, accountId, { lastStatus: 'waiting' }),
      )
    return { outcome: 'waiting' }
  }

  const round: Round = {
    deps,
    target,
    session: target.open(signal),
    meter: new Meter(now),
    now,
    today: isoDay(now, target.timeZone),
    scope,
  }
  let status: 'ok' | 'waiting' | InsightsFailure = 'ok'
  let newPosts = 0
  let historyCalls = 0
  try {
    if (job.mode === 'stories') newPosts = await readStories(round)
    else {
      await readFollowers(round)
      await readDays(round, addDays(round.today, -INSIGHTS_REREAD_DAYS), round.today)
      await readPeriods(round)
      newPosts = await readNewPosts(round, state)
      // once complete, the history costs one query and no call
      if (job.mode === 'round') historyCalls = await readHistory(round, state)
    }
  } catch (err) {
    if (!(err instanceof Stop)) throw err
    status = err.status
  } finally {
    await deps.uow.run(scope, async (tx) => {
      await recordInsightsLoad(tx, organizationId, accountId, round.meter.load, deps.clock.now())
      if (job.mode !== 'stories')
        await tx.insights.saveState(organizationId, accountId, {
          lastRoundAt: now,
          lastStatus: status,
        })
    })
  }
  if (status !== 'ok')
    deps.logger.info({ organizationId, accountId, mode: job.mode, status }, 'insights stopped')
  return { outcome: 'read', status, calls: round.meter.calls, newPosts, historyCalls }
}
