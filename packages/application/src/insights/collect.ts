import { INSIGHTS_REFRESH_EVERY_MINUTES } from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { Clock } from '../ports/clock.js'
import type { InsightsAccountJobData, InsightsPostJobData, JobQueue } from '../ports/job-queue.js'
import type { Logger } from '../ports/logger.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { collectsInsights } from './access.js'

// The system jobs of the statistics (plan 12b, Task S2): `insights.collect` every 6 hours
// (05:00, 11:00, 17:00 and 23:00 of Rome) queues a round for every account; `insights.scan` every
// 15 minutes queues the posts whose time has come and, once an hour, the stories. The system scope
// only lists the agencies; each agency is read in its own scope, so a mistake here cannot touch
// another agency's rows. Both only queue: the jobs' keys make a run repeated harmless.

export interface InsightsSystemDeps {
  uow: UnitOfWork
  clock: Clock
  queue: Pick<JobQueue, 'send'>
  logger: Logger
}

export interface InsightsQueueReport {
  organizations: number
  queued: number
  /** agencies whose step failed: logged, and the job fails at the end to be retried */
  failed: number
}

/** The posts one scan queues at most for an agency; the next scan takes the rest. */
export const INSIGHTS_SCAN_BATCH = 500

/** One running and one waiting per account, whatever the mode (stately policy). */
export const insightsAccountJobKey = (accountId: string) => accountId

/** A job one agency's step queues: its key and the key that makes a repeated run add nothing. */
type Queued = { key: string; dedupe: string } & (
  | { name: 'insights.account'; data: InsightsAccountJobData }
  | { name: 'insights.post'; data: InsightsPostJobData }
)

function send(deps: InsightsSystemDeps, organizationId: string, job: Queued) {
  const opts = { singletonKey: job.key, dedupeKey: job.dedupe }
  return job.name === 'insights.account'
    ? deps.queue.send(job.name, { organizationId, ...job.data }, opts)
    : deps.queue.send(job.name, { organizationId, ...job.data }, opts)
}

async function forEachAgency(
  deps: InsightsSystemDeps,
  reason: string,
  step: (tx: Tx, organizationId: string) => Promise<Queued[]>,
): Promise<InsightsQueueReport> {
  const organizations = (
    await deps.uow.runAsSystem(`${reason}: active agencies`, (tx) => tx.organizations.listAll(), {
      routine: true,
    })
  ).filter((o) => o.status === 'active')
  const report: InsightsQueueReport = { organizations: organizations.length, queued: 0, failed: 0 }
  for (const { id: organizationId } of organizations) {
    try {
      const jobs = await deps.uow.run({ organizationId, userId: null }, async (tx) =>
        (await collectsInsights(tx, organizationId)) ? step(tx, organizationId) : [],
      )
      for (const job of jobs) {
        const id = await send(deps, organizationId, job)
        if (id !== null) report.queued += 1
      }
    } catch (err) {
      report.failed += 1
      deps.logger.error({ organizationId, err }, `${reason} step failed`)
    }
  }
  if (report.failed > 0) throw new Error(`${reason} failed for ${String(report.failed)} agencies`)
  return report
}

/** The hour of the run, as the jobs' keys name it: a run repeated in the same hour adds nothing. */
const hourOf = (now: Date) => now.toISOString().slice(0, 13)

/** `insights.collect`: a round for every active account of the agencies that collect. */
export async function runInsightsCollect(deps: InsightsSystemDeps): Promise<InsightsQueueReport> {
  const hour = hourOf(deps.clock.now())
  const report = await forEachAgency(deps, 'insights.collect', async (tx, organizationId) =>
    (await tx.accounts.list(organizationId))
      .filter((a) => a.active)
      .map((a) => ({
        name: 'insights.account' as const,
        data: { accountId: a.id, mode: 'round' as const },
        key: insightsAccountJobKey(a.id),
        dedupe: `round:${hour}:${a.id}`,
      })),
  )
  deps.logger.info({ report }, 'insights rounds queued')
  return report
}

/**
 * `insights.scan`: the posts due by now, the most overdue first; in the scan of each half hour,
 * the stories of every Instagram account (also those published outside Feedway).
 */
export async function runInsightsScan(deps: InsightsSystemDeps): Promise<InsightsQueueReport> {
  const now = deps.clock.now()
  const hour = hourOf(now)
  // the half hour: never at the minute of a round (stately, one waiting job per account)
  const minute = now.getUTCMinutes()
  const stories = minute >= 30 && minute < 45
  return forEachAgency(deps, 'insights.scan', async (tx, organizationId) => {
    const posts = (await tx.insights.duePosts(organizationId, now, INSIGHTS_SCAN_BATCH)).map(
      (p) => ({
        name: 'insights.post' as const,
        data: { postStatsId: p.id },
        key: p.id,
        dedupe: `due:${now.toISOString()}:${p.id}`,
      }),
    )
    if (!stories) return posts
    const accounts = (await tx.accounts.list(organizationId)).filter(
      (a) => a.active && a.platform === 'instagram',
    )
    return [
      ...posts,
      ...accounts.map((a) => ({
        name: 'insights.account' as const,
        data: { accountId: a.id, mode: 'stories' as const },
        key: insightsAccountJobKey(a.id),
        dedupe: `stories:${hour}:${a.id}`,
      })),
    ]
  })
}

export type InsightsRefreshRequest =
  | { queued: true }
  /** asked less than 5 minutes ago: `retryAt` says when it may be asked again */
  | { queued: false; retryAt: Date }
  /** not an account (or a post) of the agency, or the agency does not collect */
  | { queued: false; retryAt: null }

const MINUTE_MS = 60_000
const refreshWindow = (now: Date) =>
  new Date(now.getTime() - INSIGHTS_REFRESH_EVERY_MINUTES * MINUTE_MS)

/**
 * «Aggiorna ora» of an account (Matteo, 4/12): the round without the history, at most once every
 * 5 minutes per account, whoever asks. The caller has checked who asks and what they see (S3).
 */
export async function requestAccountInsightsRefresh(
  deps: InsightsSystemDeps,
  scope: { organizationId: string },
  accountId: string,
): Promise<InsightsRefreshRequest> {
  if (!isUuid(accountId)) return { queued: false, retryAt: null }
  const { organizationId } = scope
  const now = deps.clock.now()
  const claimed = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
    if (!(await collectsInsights(tx, organizationId))) return null
    const account = await tx.accounts.findById(organizationId, accountId)
    if (account?.active !== true) return null
    if (await tx.insights.claimRefresh(organizationId, accountId, now, refreshWindow(now)))
      return { last: null }
    // not claimed: the last refresh is less than 5 minutes old
    return { last: (await tx.insights.state(organizationId, accountId)).refreshedAt ?? now }
  })
  if (claimed === null) return { queued: false, retryAt: null }
  if (claimed.last !== null)
    return {
      queued: false,
      retryAt: new Date(claimed.last.getTime() + INSIGHTS_REFRESH_EVERY_MINUTES * MINUTE_MS),
    }
  const id = await deps.queue.send(
    'insights.account',
    { organizationId, accountId, mode: 'refresh' },
    { singletonKey: insightsAccountJobKey(accountId) },
  )
  if (id === null) {
    // another job of the account is already waiting: the claim is given back, try in a minute
    await deps.uow.run({ organizationId, userId: null }, (tx) =>
      tx.insights.saveState(organizationId, accountId, { refreshedAt: null }),
    )
    return { queued: false, retryAt: new Date(now.getTime() + MINUTE_MS) }
  }
  return { queued: true }
}

/** «Aggiorna ora» of a post: read at once, unless it was read less than 5 minutes ago. */
export async function requestPostInsightsRefresh(
  deps: InsightsSystemDeps,
  scope: { organizationId: string },
  postStatsId: string,
): Promise<InsightsRefreshRequest> {
  if (!isUuid(postStatsId)) return { queued: false, retryAt: null }
  const { organizationId } = scope
  const now = deps.clock.now()
  const post = await deps.uow.run({ organizationId, userId: null }, async (tx) =>
    (await collectsInsights(tx, organizationId))
      ? tx.insights.findPost(organizationId, postStatsId)
      : null,
  )
  if (post === null) return { queued: false, retryAt: null }
  if (post.fetchedAt !== null && post.fetchedAt > refreshWindow(now))
    return {
      queued: false,
      retryAt: new Date(post.fetchedAt.getTime() + INSIGHTS_REFRESH_EVERY_MINUTES * MINUTE_MS),
    }
  await deps.queue.send(
    'insights.post',
    { organizationId, postStatsId, force: true },
    { singletonKey: postStatsId },
  )
  return { queued: true }
}

/**
 * The totals of periods Feedway lacks, asked by an agent (point 7 of the 0.20.0 test): the MCP
 * process holds no key and reaches no internet, so the worker reads them, one job per account.
 * The caller has checked who asks and what they see. Answers how many accounts were queued: an
 * account with a totals job already waiting adds nothing.
 */
export async function requestPeriodTotals(
  deps: Pick<InsightsSystemDeps, 'queue'>,
  scope: { organizationId: string },
  missing: readonly { accountId: string; span: { from: string; to: string } }[],
): Promise<number> {
  let queued = 0
  for (const accountId of new Set(missing.map((m) => m.accountId))) {
    const spans = missing
      .filter((m) => m.accountId === accountId)
      .map((m) => ({ from: m.span.from, to: m.span.to }))
    const id = await deps.queue.send(
      'insights.account',
      { organizationId: scope.organizationId, accountId, mode: 'totals', spans },
      // a key of its own: a totals job waiting never takes the round's place
      { singletonKey: `${insightsAccountJobKey(accountId)}:totals` },
    )
    if (id !== null) queued++
  }
  return queued
}
