import { refreshClientInsights } from '@app/application'
import { clientInsightsRefreshRoute } from '@app/contracts'

// «Aggiorna» of a client (plan 12b, scelta 13): its accounts read at once, at most once every 5
// minutes (kept in the database), never with Meta's usage above 50%.
export default defineApiRoute(
  clientInsightsRefreshRoute,
  async ({ actor, params }) => {
    const deps = insightsDeps()
    const outcome = await refreshClientInsights(deps, actor, { workspaceId: params.id })
    return refreshAnswer(outcome, deps.clock.now())
  },
  { rateLimit: INSIGHTS_REFRESH_RATE_LIMIT },
)
