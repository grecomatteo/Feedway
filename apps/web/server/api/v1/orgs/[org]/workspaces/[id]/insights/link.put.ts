import { saveLinkSettings } from '@app/application'
import { saveInsightsLinkRoute } from '@app/contracts'

// The statistics in the client's links (plan 12b, scelta 2): who manages the links decides.
export default defineApiRoute(
  saveInsightsLinkRoute,
  ({ actor, params, body, ip }) =>
    saveLinkSettings(insightsDeps(), actor, { workspaceId: params.id, ...body }, { ip }),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
