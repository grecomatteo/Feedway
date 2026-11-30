import { revokeShareLink } from '@app/application'
import { revokeShareLinkRoute } from '@app/contracts'

export default defineApiRoute(
  revokeShareLinkRoute,
  ({ actor, params, ip }) =>
    revokeShareLink(
      shareLinkDeps(),
      actor,
      { workspaceId: params.id, linkId: params.linkId },
      { ip },
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
