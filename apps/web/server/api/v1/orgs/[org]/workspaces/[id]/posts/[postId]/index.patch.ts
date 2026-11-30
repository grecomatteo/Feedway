import { updatePost } from '@app/application'
import { updatePostRoute } from '@app/contracts'

export default defineApiRoute(
  updatePostRoute,
  ({ actor, params, body, request }) =>
    updatePost(
      useDeps(),
      actor,
      params.postId,
      {
        ...postContent(body),
        ...postLabels(body),
        workspaceId: params.id,
        version: body.version,
      },
      request,
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
