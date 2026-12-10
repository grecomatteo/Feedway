import { createPanelUploadLink } from '@app/application'
import { createUploadLinkRoute } from '@app/contracts'

export default defineApiRoute(
  createUploadLinkRoute,
  async ({ actor, params, body }) => {
    const link = await createPanelUploadLink(uploadLinkDeps(), actor, {
      workspaceId: params.id,
      folderId: body.folderId ?? null,
    })
    return { url: link.url, expiresAt: link.expiresAt.toISOString(), maxFiles: link.maxFiles }
  },
  { rateLimit: POST_WRITES_RATE_LIMIT },
)
