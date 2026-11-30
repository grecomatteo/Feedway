import { publishNow } from '@app/application'
import { publishNowRoute } from '@app/contracts'

export default defineApiRoute(
  publishNowRoute,
  ({ actor, params, body, request }) =>
    publishNow(
      useDeps(),
      actor,
      { workspaceId: params.id, postId: params.postId, version: body.version },
      request,
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
