import { deletePost } from '@app/application'
import { deletePostRoute } from '@app/contracts'

export default defineApiRoute(
  deletePostRoute,
  async ({ actor, params, request }) => {
    await deletePost(useDeps(), actor, { workspaceId: params.id, postId: params.postId }, request)
    return { deleted: true as const }
  },
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
