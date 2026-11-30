import { schedulePost } from '@app/application'
import { schedulePostRoute } from '@app/contracts'

export default defineApiRoute(
  schedulePostRoute,
  ({ actor, params, body, request }) =>
    schedulePost(
      useDeps(),
      actor,
      { workspaceId: params.id, postId: params.postId, version: body.version },
      request,
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
