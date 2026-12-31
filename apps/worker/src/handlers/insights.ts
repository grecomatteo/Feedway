import {
  checkPostsStillThere,
  collectAccountInsights,
  collectPostInsights,
  runInsightsCollect,
  runInsightsScan,
  type InsightsAccountOutcome,
  type InsightsJobDeps,
} from '@app/application'
import type { JobHandler, JobHandlerDeps } from '../job-handler.js'

// The statistics (plan 12b, Task S2): the work is in the insights module.

const jobDeps = (deps: JobHandlerDeps): InsightsJobDeps => ({
  uow: deps.uow,
  clock: deps.clock,
  ids: deps.ids,
  logger: deps.logger,
  queue: deps.queue,
  readers: deps.insightsReaders,
  connectors: deps.connectors,
  tokens: deps.connectionTokens,
  storage: deps.storage,
  images: deps.images,
})

/** Every 6 hours: a round for every account of the agencies that collect. */
export const insightsCollect: JobHandler<'insights.collect'> = async (_job, deps) => {
  await runInsightsCollect(deps)
}

/** Every 15 minutes: the posts due, and once an hour the stories. */
export const insightsScan: JobHandler<'insights.scan'> = async (job, deps) => {
  const report = await runInsightsScan(deps)
  if (report.queued > 0) deps.logger.debug({ jobId: job.id, ...report }, 'insights scan')
}

/**
 * After a round, whether the account's posts are still there (§9.6): also without the permission
 * for the statistics, not when the account or its token did not work, or Meta asked to wait.
 */
const looksForPosts = (result: InsightsAccountOutcome) =>
  result.outcome === 'permission_missing' ||
  (result.outcome === 'read' &&
    result.status !== 'waiting' &&
    result.status !== 'rate_limited' &&
    result.status !== 'rejected')

export const insightsAccount: JobHandler<'insights.account'> = async (job, deps) => {
  const result = await collectAccountInsights(jobDeps(deps), job.data, job.signal)
  deps.logger.info(
    { accountId: job.data.accountId, mode: job.data.mode, ...result },
    'account insights',
  )
  if (job.data.mode !== 'round' || !looksForPosts(result)) return
  const { organizationId, accountId } = job.data
  const signal = job.signal === undefined ? {} : { signal: job.signal }
  try {
    const { publishers } = deps.publishing
    const look = await checkPostsStillThere(
      { ...deps, publishers },
      { organizationId, accountId, ...signal },
    )
    if (look.outcome !== 'skipped') deps.logger.info({ accountId, ...look }, 'posts still there')
  } catch (error) {
    // the next round looks again: the statistics just read are not read twice for it
    deps.logger.error({ err: error, accountId }, 'posts look failed')
  }
}

export const insightsPost: JobHandler<'insights.post'> = async (job, deps) => {
  const result = await collectPostInsights(jobDeps(deps), job.data, job.signal)
  deps.logger.debug({ postStatsId: job.data.postStatsId, ...result }, 'post insights')
}
