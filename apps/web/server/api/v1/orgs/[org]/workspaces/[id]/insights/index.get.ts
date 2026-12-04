import {
  fillPeriodTotals,
  getClientInsights,
  periodSpan,
  type InsightsPeriodInput,
} from '@app/application'
import { clientInsightsRoute } from '@app/contracts'
import { previousPeriod } from '@app/domain'

// The statistics of a client (plan 12b, Task S3). The reach of a period Feedway lacks is asked
// to Meta first, once (scelta 12): kept, the next opening reads it from the database.
export default defineApiRoute(
  clientInsightsRoute,
  async ({ actor, params, query }) => {
    const deps = insightsDeps()
    const period: InsightsPeriodInput =
      query.period === 'custom'
        ? { kind: 'custom', from: query.from ?? '', to: query.to ?? '' }
        : { kind: query.period ?? 'last_28' }
    const input = {
      workspaceId: params.id,
      period,
      ...(query.accounts ? { accountIds: query.accounts } : {}),
      ...(query.order ? { order: query.order } : {}),
    }
    const first = await getClientInsights(deps, actor, input)
    const missingReach = first.accounts.some(
      (a) =>
        a.status === 'ok' &&
        (a.summary.numbers.reach.value === null || a.summary.numbers.reach.previous === null),
    )
    if (!missingReach) return clientInsightsDto(params.org, first)
    const span = periodSpan(period, first.today)
    const saved = await fillPeriodTotals(deps, actor, {
      workspaceId: params.id,
      spans: [span, previousPeriod(span)],
      ...(query.accounts ? { accountIds: query.accounts } : {}),
    })
    if (saved === 0) return clientInsightsDto(params.org, first)
    return clientInsightsDto(params.org, await getClientInsights(deps, actor, input))
  },
  { rateLimit: INSIGHTS_READS_RATE_LIMIT },
)
