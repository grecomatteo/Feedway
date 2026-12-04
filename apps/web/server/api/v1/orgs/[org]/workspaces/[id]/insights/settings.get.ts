import { getInsightsSettings } from '@app/application'
import { insightsSettingsRoute } from '@app/contracts'

export default defineApiRoute(insightsSettingsRoute, ({ actor, params }) =>
  getInsightsSettings(insightsDeps(), actor, { workspaceId: params.id }),
)
