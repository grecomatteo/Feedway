import { dayBounds, insightsReadAllowed, spanDays, type DaySpan } from '@app/domain'
import type { AccountPeriodRecord } from '../ports/insights.js'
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
 * A reading that fails leaves reach «not available», with the reason in the log, and an empty
 * `custom` row: the period is not asked again before `INSIGHTS_TOTALS_RETRY_MS` (point 8 of the
 * 0.20.0 test: 14 refused calls at every opening; an agent told «call again» for ever). Answers
 * how many were saved. The caller has checked who asks (the page) or queued the job (an agent).
 */
export async function readPeriodTotals(
  deps: TotalsDeps,
  organizationId: string,
  accountId: string,
  spans: readonly DaySpan[],
): Promise<number> {
  const now = deps.clock.now()
  let saved = 0
  /** an attempt that kept nothing: said by an empty row, so it waits before the next one */
  const failed = async (of: readonly DaySpan[]) => {
    try {
      const at = deps.clock.now()
      await deps.uow.run({ organizationId, userId: null }, async (tx) => {
        for (const span of of)
          await tx.insights.savePeriod(
            organizationId,
            accountId,
            { period: 'custom', fromDay: span.from, toDay: span.to, metrics: {} },
            at,
          )
      })
    } catch (error) {
      deps.logger.warn({ err: error, accountId }, 'insights: a failed totals reading not kept')
    }
  }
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
    await failed(spans)
    return 0
  }
  if (typeof target === 'string' || !insightsReadAllowed(target.usage, now)) {
    // said in the log: «non disponibile» on the page must have a reason to find (review of
    // the 0.19.0, 2.1.5)
    deps.logger.warn(
      { accountId, spans, reason: typeof target === 'string' ? target : 'usage_high' },
      'insights: the totals of a period were not asked',
    )
    await failed(spans)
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
        await failed([span])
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
      else {
        deps.logger.warn(
          { accountId, span, reason: read.ok ? null : read.reason },
          'insights: Meta refused the totals of a period',
        )
        await failed([span])
      }
    } catch (error) {
      // reach stays «not available» for this period: the rest of the page is shown
      deps.logger.warn(
        { err: error, accountId, span },
        'insights: the totals of a period were not read',
      )
      await failed([span])
    }
  }
  return saved
}

/** A failed attempt waits this long before the period is asked again (Meta's 6-hourly round). */
export const INSIGHTS_TOTALS_RETRY_MS = 6 * 3_600_000

/** A kept row of Meta's totals; an empty one is a failed attempt. */
export const hasTotals = (row: Pick<AccountPeriodRecord, 'metrics'>): boolean =>
  Object.keys(row.metrics).length > 0

/** Whether a kept row makes the period not asked: Meta's totals, or a failure not long ago. */
export const totalsSettled = (row: AccountPeriodRecord, now: Date): boolean =>
  hasTotals(row) || now.getTime() - row.fetchedAt.getTime() < INSIGHTS_TOTALS_RETRY_MS
