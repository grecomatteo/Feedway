import { runMaintenanceCleanup } from '@app/application'
import type { JobHandler } from '../job-handler.js'

// `maintenance.cleanup` (plan 11 Task 3), every night at 04:15: what nobody needs any more goes,
// and `maintenance_runs` says what.
export const maintenanceCleanup: JobHandler<'maintenance.cleanup'> = async (job, deps) => {
  const report = await runMaintenanceCleanup({
    uow: deps.uow,
    clock: deps.clock,
    ids: deps.ids,
    storage: deps.storage,
    logger: deps.logger,
    // the installation's advisory lock (ADR 021), shared with the other nightly runs
    lock: deps.media.lock,
  })
  if (report.ran) deps.logger.info({ jobId: job.id, removed: report.removed }, 'cleaned up')
}
