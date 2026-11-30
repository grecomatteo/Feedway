import { createShareLink } from '@app/application'
import { createShareLinkRoute } from '@app/contracts'

export default defineApiRoute(
  createShareLinkRoute,
  ({ actor, params, body, ip }) =>
    createShareLink(
      shareLinkDeps(),
      actor,
      {
        workspaceId: params.id,
        label: body.label,
        ...(body.options === undefined ? {} : { options: body.options }),
        ...(body.password === undefined ? {} : { password: body.password }),
        ...(body.expiresOn === undefined ? {} : { expiresOn: body.expiresOn }),
      },
      { ip },
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
