import type { ClientInsightsDto, InsightsRefreshOutcome } from '@app/application'
import { INSIGHTS_REFRESH_EVERY_MINUTES, accountAvatarUrl } from '@app/domain'

// The statistics' routes (plan 12b, Task S3): what the use cases need from the process, and the
// answers as the contracts write them.

/** Reading, «Aggiorna» and the totals of a period Feedway lacks. */
export function insightsDeps() {
  const deps = useDeps()
  return {
    uow: deps.uow,
    clock: deps.clock,
    queue: deps.queue,
    logger: deps.logger,
    storage: deps.storage,
    readers: deps.insightsReaders,
    connectors: deps.connectors,
    tokens: deps.connectionTokens,
  }
}

/** The statistics with the accounts' pictures as the panel opens them. */
export const clientInsightsDto = (slug: string, dto: ClientInsightsDto) => ({
  ...dto,
  accounts: dto.accounts.map(({ avatarKey, ...a }) => ({
    ...a,
    avatarUrl: accountAvatarUrl(slug, a.id, avatarKey),
  })),
})

/** «Aggiorna»: 429 with the time it can be used again, as the plan says (scelta 13). */
export function refreshAnswer(outcome: InsightsRefreshOutcome, now: Date) {
  if (outcome.status === 'too_soon')
    throw new HttpProblem('RATE_LIMITED', {
      message: 'Le statistiche sono state aggiornate da poco: riprova tra qualche minuto',
      retryAfterSeconds: Math.max(1, Math.ceil((outcome.retryAt.getTime() - now.getTime()) / 1000)),
    })
  return {
    status: outcome.status,
    refreshAfter:
      outcome.status === 'queued'
        ? new Date(now.getTime() + INSIGHTS_REFRESH_EVERY_MINUTES * 60_000).toISOString()
        : null,
  }
}
