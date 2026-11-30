import { createPost } from '@app/application'
import { createPostRoute } from '@app/contracts'

export default defineApiRoute(
  createPostRoute,
  ({ actor, params, body, request }) =>
    createPost(
      useDeps(),
      actor,
      { workspaceId: params.id, ...postContent(body), ...postLabels(body), type: body.type },
      request,
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
