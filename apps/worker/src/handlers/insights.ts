import {
  collectAccountInsights,
  collectPostInsights,
  runInsightsCollect,
  runInsightsScan,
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

export const insightsAccount: JobHandler<'insights.account'> = async (job, deps) => {
  const result = await collectAccountInsights(jobDeps(deps), job.data, job.signal)
  deps.logger.info(
    { accountId: job.data.accountId, mode: job.data.mode, ...result },
    'account insights',
  )
}

export const insightsPost: JobHandler<'insights.post'> = async (job, deps) => {
  const result = await collectPostInsights(jobDeps(deps), job.data, job.signal)
  deps.logger.debug({ postStatsId: job.data.postStatsId, ...result }, 'post insights')
}
