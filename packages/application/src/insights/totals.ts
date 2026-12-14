import { dayBounds, insightsReadAllowed, spanDays, type DaySpan } from '@app/domain'
import type { Clock } from '../ports/clock.js'
import type { Logger } from '../ports/logger.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { openInsightsTarget, recordInsightsLoad, type InsightsJobDeps } from './access.js'

// Meta's totals of a period Feedway lacks (scelta 12: reach is never a sum of days), read for
// the page in the web process and for an agent in the worker (point 7 of the 0.20.0 test).

export type TotalsDeps = { uow: UnitOfWork; clock: Clock; logger: Logger } & Pick<
  InsightsJobDeps,
  'readers' | 'connectors' | 'tokens'
>

/**
 * Meta's totals of the periods of one account, kept as `custom`: only with the usage under 50%.
 * A reading that fails leaves reach «not available», with the reason in the log. Answers how
 * many were saved. The caller has checked who asks (the page) or queued the job (an agent).
 */
export async function readPeriodTotals(
  deps: TotalsDeps,
  organizationId: string,
  accountId: string,
  spans: readonly DaySpan[],
): Promise<number> {
  const now = deps.clock.now()
  let saved = 0
  let target: Awaited<ReturnType<typeof openInsightsTarget>>
  try {
    target = await deps.uow.run({ organizationId, userId: null }, (tx) =>
      openInsightsTarget(tx, deps, organizationId, accountId),
    )
  } catch (error) {
    deps.logger.warn(
      { err: error, accountId, spans },
      'insights: the totals of a period were not read',
    )
    return 0
  }
  if (typeof target === 'string' || !insightsReadAllowed(target.usage, now)) {
    // said in the log: «non disponibile» on the page must have a reason to find (review of
    // the 0.19.0, 2.1.5)
    deps.logger.warn(
      { accountId, spans, reason: typeof target === 'string' ? target : 'usage_high' },
      'insights: the totals of a period were not asked',
    )
    return 0
  }
  const session = target.open()
  for (const span of spans) {
    try {
      if (spanDays(span) > session.maxTotalsDays) {
        deps.logger.warn(
          { accountId, span, reason: 'too_long' },
          'insights: the totals of a period were not asked',
        )
        continue
      }
      const { start, end } = dayBounds(span.from, span.to, target.timeZone)
      const read = await session.totals({ since: start, until: end })
      const at = deps.clock.now()
      const kept = await deps.uow.run({ organizationId, userId: null }, async (tx) => {
        await recordInsightsLoad(tx, organizationId, accountId, read.load, at)
        if (!read.ok) return false
        await tx.insights.savePeriod(
          organizationId,
          accountId,
          { period: 'custom', fromDay: span.from, toDay: span.to, metrics: read.value },
          at,
        )
        return true
      })
      if (kept) saved++
      else
        deps.logger.warn(
          { accountId, span, reason: read.ok ? null : read.reason },
          'insights: Meta refused the totals of a period',
        )
    } catch (error) {
      // reach stays «not available» for this period: the rest of the page is shown
      deps.logger.warn(
        { err: error, accountId, span },
        'insights: the totals of a period were not read',
      )
    }
  }
  return saved
}
