import { listShareLinks } from '@app/application'
import { listShareLinksRoute } from '@app/contracts'

export default defineApiRoute(listShareLinksRoute, ({ actor, params }) =>
  listShareLinks(shareLinkDeps(), actor, { workspaceId: params.id }),
)
