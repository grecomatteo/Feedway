import { INSIGHTS_REFRESH_EVERY_MINUTES, insightsReadAllowed, nextPostFetchAt } from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { InsightsFailure } from '../ports/insights-reader.js'
import type { InsightsPostJobData } from '../ports/job-queue.js'
import type { Tx } from '../ports/tx.js'
import {
  openInsightsTarget,
  recordInsightsLoad,
  type InsightsJobDeps,
  type InsightsSkip,
} from './access.js'

// `insights.post` (plan 12b scelta 8): one post's numbers, when its time comes (the scan queues
// it) or at once («Aggiorna ora», `force`). The next reading follows `nextPostFetchAt`; a story
// gone after 24 hours, or a post deleted, is read no more and its row stays.

export type InsightsPostJob = { organizationId: string } & InsightsPostJobData

export type InsightsPostOutcome =
  | { outcome: InsightsSkip | 'not_due' | 'too_soon' | 'waiting' }
  | { outcome: 'read' | 'gone' | InsightsFailure }

const MINUTE_MS = 60_000
/** A reading stopped by Meta's limits is tried again after this. */
const RETRY_MINUTES = 60
/** With the usage at 50% or more the post waits this long. */
const WAIT_MINUTES = 30
/** A post whose account cannot be read now is tried again after this. */
const SKIPPED_MINUTES = 6 * 60

export async function collectPostInsights(
  deps: InsightsJobDeps,
  job: InsightsPostJob,
  signal?: AbortSignal,
): Promise<InsightsPostOutcome> {
  if (!isUuid(job.organizationId)) throw new Error('insights post job without organizationId')
  if (!isUuid(job.postStatsId)) throw new Error('insights post job without postStatsId')
  const { organizationId, postStatsId } = job
  const scope = { organizationId, userId: null }
  const now = deps.clock.now()
  const later = (minutes: number) => new Date(now.getTime() + minutes * MINUTE_MS)

  const found = await deps.uow.run(scope, async (tx) => {
    const post = await tx.insights.findPost(organizationId, postStatsId)
    if (post === null) return null
    const target = await openInsightsTarget(tx, deps, organizationId, post.socialAccountId)
    return { post, target }
  })
  if (found === null) return { outcome: 'skipped' }
  const { post, target } = found
  if (typeof target === 'string') {
    // not readable now (module off, account inactive, connection or permission missing): it
    // comes back in 6 hours, never at every scan, where it would hold the agency's other posts
    if (job.force !== true)
      await deps.uow.run(scope, (tx) =>
        tx.insights.savePostReading(organizationId, post.id, {
          metrics: null,
          at: null,
          nextFetchAt: later(SKIPPED_MINUTES),
        }),
      )
    return { outcome: target }
  }
  if (job.force === true) {
    const recent =
      post.fetchedAt !== null &&
      now.getTime() - post.fetchedAt.getTime() < INSIGHTS_REFRESH_EVERY_MINUTES * MINUTE_MS
    if (recent) return { outcome: 'too_soon' }
  } else if (post.nextFetchAt === null || post.nextFetchAt > now) return { outcome: 'not_due' }

  const savePost = (fn: (tx: Tx) => Promise<void>) => deps.uow.run(scope, fn)
  if (!insightsReadAllowed(target.usage, now)) {
    if (job.force !== true)
      await savePost((tx) =>
        tx.insights.savePostReading(organizationId, post.id, {
          metrics: null,
          at: null,
          nextFetchAt: later(WAIT_MINUTES),
        }),
      )
    return { outcome: 'waiting' }
  }

  const read = await target
    .open(signal)
    .mediaInsights({ externalId: post.externalMediaId, kind: post.mediaType })
  // without its date a post's age is not known: read once, then no more
  const byRule =
    post.publishedAt === null ? null : nextPostFetchAt(post.mediaType, post.publishedAt, now)
  const reading = read.ok
    ? { metrics: read.value, at: now, nextFetchAt: byRule }
    : read.reason === 'gone'
      ? // the last numbers stay, with the day they were read
        { metrics: null, at: post.fetchedAt ?? now, nextFetchAt: null }
      : read.reason === 'not_enough_viewers'
        ? { metrics: null, at: now, nextFetchAt: byRule }
        : read.reason === 'rate_limited'
          ? { metrics: null, at: null, nextFetchAt: later(RETRY_MINUTES) }
          : // the permission or the token (the account says why), or a post Meta does not give
            // (published before the account was professional, or Meta down): the next time of
            // its rule, never every hour for ever (review of the 0.19.0, point 1)
            { metrics: null, at: null, nextFetchAt: byRule }
  await savePost(async (tx) => {
    await tx.insights.savePostReading(organizationId, post.id, reading)
    await recordInsightsLoad(tx, organizationId, post.socialAccountId, read.load, now)
  })
  return { outcome: read.ok ? 'read' : read.reason }
}
