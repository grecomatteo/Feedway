import { exportInsightsCsv, type InsightsPeriodInput } from '@app/application'
import { insightsCsvRoute } from '@app/contracts'

// The numbers day by day in CSV (plan 12b, scelta 1), for who sees the client.
export default defineApiRoute(
  insightsCsvRoute,
  async ({ actor, params, query }) => {
    const period: InsightsPeriodInput =
      query.period === 'custom'
        ? { kind: 'custom', from: query.from ?? '', to: query.to ?? '' }
        : { kind: query.period ?? 'last_28' }
    const { csv, fileName } = await exportInsightsCsv(insightsDeps(), actor, {
      workspaceId: params.id,
      period,
      ...(query.accounts ? { accountIds: query.accounts } : {}),
    })
    const body = new TextEncoder().encode(csv)
    return { body, size: body.byteLength, filename: fileName, cacheControl: 'private, no-store' }
  },
  { rateLimit: INSIGHTS_READS_RATE_LIMIT },
)
