import { retryTarget } from '@app/application'
import { retryTargetRoute } from '@app/contracts'

export default defineApiRoute(
  retryTargetRoute,
  ({ actor, params, request }) =>
    retryTarget(
      useDeps(),
      actor,
      { workspaceId: params.id, postId: params.postId, accountId: params.accountId },
      request,
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
