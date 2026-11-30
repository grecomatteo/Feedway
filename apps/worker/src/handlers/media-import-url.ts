import { runUrlImport } from '@app/application'
import type { JobHandler } from '../job-handler.js'

// `media.import_url` (plan 10 Task M5): a file an agent asked for, downloaded from an address
// with the checks of spec agenti e MCP §8.6. The work is in the media module; never the address
// in the log.

export const mediaImportUrl: JobHandler<'media.import_url'> = async (job, deps) => {
  const outcome = await runUrlImport(
    {
      uow: deps.uow,
      clock: deps.clock,
      ids: deps.ids,
      storage: deps.storage,
      queue: deps.queue,
      logger: deps.logger,
      sha256: deps.media.sha256,
      downloader: deps.media.downloader,
      limits: deps.media.limits,
    },
    job.data,
  )
  deps.logger.info({ jobId: job.id, linkId: job.data.linkId, outcome }, 'media import done')
}
