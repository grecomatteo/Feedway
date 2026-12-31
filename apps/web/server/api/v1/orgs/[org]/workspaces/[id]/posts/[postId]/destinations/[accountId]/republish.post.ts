import { republishTarget } from '@app/application'
import { republishTargetRoute } from '@app/contracts'

export default defineApiRoute(
  republishTargetRoute,
  ({ actor, params, request }) =>
    republishTarget(
      useDeps(),
      actor,
      { workspaceId: params.id, postId: params.postId, accountId: params.accountId },
      request,
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
