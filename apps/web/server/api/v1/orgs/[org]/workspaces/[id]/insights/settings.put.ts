import { saveReportSettings } from '@app/application'
import { saveInsightsSettingsRoute } from '@app/contracts'

// The report's choices and the agency's note (plan 12b, scelte 1 and 5): Manager and Publisher.
export default defineApiRoute(
  saveInsightsSettingsRoute,
  ({ actor, params, body }) =>
    saveReportSettings(insightsDeps(), actor, { workspaceId: params.id, ...body }),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
