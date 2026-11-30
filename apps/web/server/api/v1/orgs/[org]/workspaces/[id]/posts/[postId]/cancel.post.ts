import { cancelPost } from '@app/application'
import { cancelPostRoute } from '@app/contracts'

export default defineApiRoute(
  cancelPostRoute,
  ({ actor, params, body, request }) =>
    cancelPost(
      useDeps(),
      actor,
      { workspaceId: params.id, postId: params.postId, version: body.version },
      request,
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
