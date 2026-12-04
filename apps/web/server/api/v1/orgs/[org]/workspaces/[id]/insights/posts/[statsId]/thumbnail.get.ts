import { getInsightsThumbnail } from '@app/application'
import { insightsThumbnailRoute } from '@app/contracts'

// The thumbnail Feedway kept of a post of the client's accounts; anything else is a 404.
export default defineApiRoute(insightsThumbnailRoute, async ({ actor, params }) => {
  const file = await getInsightsThumbnail(insightsDeps(), actor, {
    workspaceId: params.id,
    statsId: params.statsId,
  })
  if (!file) throw new HttpProblem('NOT_FOUND')
  return {
    body: file.body,
    size: file.size,
    contentType: 'image/webp',
    cacheControl: 'private, max-age=3600',
  }
})
