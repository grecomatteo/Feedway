import { getPostInsights } from '@app/application'
import { postInsightsRoute } from '@app/contracts'

// The statistics of a post, by destination published (plan 12b, Task S3).
export default defineApiRoute(postInsightsRoute, ({ actor, params }) =>
  getPostInsights(insightsDeps(), actor, { workspaceId: params.id, postId: params.postId }),
)
