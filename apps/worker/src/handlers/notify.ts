import {
  agencyEmailOf,
  createEmailChannel,
  createTelegramChannel,
  createTelegramPollHealth,
  createTelegramTargets,
  pollTelegram,
  deliverNotification,
  deliverPlatformNotification,
  dispatchNotifications,
  notificationKinds,
  type DispatchDeps,
} from '@app/application'
import { createAvatarProcessor } from '@app/infrastructure'
import type { JobHandler, JobHandlerDeps } from '../job-handler.js'

// The notifications' jobs (plan 08 Task 5): the dispatcher of the outbox and the deliveries.

const KINDS = notificationKinds()

// only to give an agency's logo of before stage 10 its PNG copy, once (plan 10, choice 9)
let images: ReturnType<typeof createAvatarProcessor> | undefined
const logoImages = () => (images ??= createAvatarProcessor())

export function notifyDeps(deps: JobHandlerDeps): DispatchDeps {
  const t = deps.translate
  return {
    uow: deps.uow,
    clock: deps.clock,
    logger: deps.logger,
    queue: deps.queue,
    t,
    panelUrl: deps.panel.url,
    defaultTimezone: deps.panel.defaultTimezone,
    kinds: KINDS,
    channels: [
      createEmailChannel({
        mailer: deps.mailer,
        t,
        productName: deps.panel.productName,
        panelUrl: deps.panel.url,
        agencyEmail: agencyEmailOf({
          uow: deps.uow,
          storage: deps.storage,
          // lazily: most sends find the PNG already there
          images: { toPng: (webp) => logoImages().toPng(webp) },
          t,
          productName: deps.panel.productName,
        }),
      }),
      createTelegramChannel({
        t,
        telegram: deps.telegram.api,
        targets: createTelegramTargets({ uow: deps.uow, integrations: deps.telegram.integrations }),
      }),
    ],
  }
}

export const notifyDispatch: JobHandler<'notify.dispatch'> = async (job, deps) => {
  const report = await dispatchNotifications(notifyDeps(deps))
  if (report.events > 0 || report.jobs > 0)
    deps.logger.info({ jobId: job.id, ...report }, 'notifications dispatched')
}

export const notifyDeliver: JobHandler<'notify.deliver'> = async (job, deps) => {
  const report = await deliverNotification(notifyDeps(deps), job.data, job.signal)
  if (report.outcome !== 'nothing')
    deps.logger.info({ jobId: job.id, ...report }, 'notification delivered')
}

export const notifyDeliverPlatform: JobHandler<'notify.deliver_platform'> = async (job, deps) => {
  const report = await deliverPlatformNotification(notifyDeps(deps), job.data, job.signal)
  if (report.outcome !== 'nothing')
    deps.logger.info({ jobId: job.id, ...report }, 'platform notification delivered')
}

/**
 * How long a run of `telegram.poll` listens: most of the minute, so that between two runs nobody
 * listens only for a few seconds, and under it, so that the next run of the schedule finds the
 * lock free. Each long poll stays within Telegram's 50 s.
 */
export const TELEGRAM_POLL_WAIT_SECONDS = 55

/** The failures of the bots in a row: one for the worker process, it outlives the runs (D-134). */
const pollHealth = createTelegramPollHealth()

export const telegramPoll: JobHandler<'telegram.poll'> = async (job, deps) => {
  const report = await pollTelegram(
    {
      uow: deps.uow,
      clock: deps.clock,
      logger: deps.logger,
      t: deps.translate,
      panelUrl: deps.panel.url,
      integrations: deps.telegram.integrations,
      telegram: deps.telegram.api,
      tokens: deps.telegram.tokens,
      lock: deps.telegram.lock,
      waitSeconds: deps.telegram.waitSeconds ?? TELEGRAM_POLL_WAIT_SECONDS,
      health: pollHealth,
    },
    job.signal,
  )
  if (report.updates > 0 || report.cleaned > 0)
    deps.logger.info({ jobId: job.id, ...report }, 'telegram polled')
}
