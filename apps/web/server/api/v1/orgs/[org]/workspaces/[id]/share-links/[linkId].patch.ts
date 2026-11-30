import { updateShareLink } from '@app/application'
import { updateShareLinkRoute } from '@app/contracts'

export default defineApiRoute(
  updateShareLinkRoute,
  ({ actor, params, body, ip }) =>
    updateShareLink(
      shareLinkDeps(),
      actor,
      {
        workspaceId: params.id,
        linkId: params.linkId,
        ...(body.label === undefined ? {} : { label: body.label }),
        ...(body.options === undefined ? {} : { options: body.options }),
        ...(body.password === undefined ? {} : { password: body.password }),
        ...(body.expiresOn === undefined ? {} : { expiresOn: body.expiresOn }),
      },
      { ip },
    ),
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
