import { refreshPostInsights } from '@app/application'
import { insightsPostRefreshRoute } from '@app/contracts'

// «Aggiorna» of a post (plan 12b, scelta 13), for a post of the client's accounts only.
export default defineApiRoute(
  insightsPostRefreshRoute,
  async ({ actor, params }) => {
    const deps = insightsDeps()
    const outcome = await refreshPostInsights(deps, actor, {
      workspaceId: params.id,
      statsId: params.statsId,
    })
    return refreshAnswer(outcome, deps.clock.now())
  },
  { rateLimit: INSIGHTS_REFRESH_RATE_LIMIT },
)
