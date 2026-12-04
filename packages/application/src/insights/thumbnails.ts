import { DomainError } from '@app/domain'
import type { InsightsJobDeps, InsightsTarget } from './access.js'

// The posts' thumbnails (plan 12b scelta 10): Meta's picture addresses expire after some days and
// the panel's CSP allows no image from Meta, so the job that lists a post keeps a copy of its
// picture while the address is fresh: a 256 px WebP square, as the accounts' pictures, under the
// agency's folder. The night's clean-up removes the files no row names any more.

/** The smallest side a post's picture may have (Meta's thumbnails are at least 150 px). */
const THUMBNAIL_MIN_SIDE = 64

/** `org/<org>/insights/<account>/<post_stats id>.webp`: one file per post, replaced in place. */
export const insightsThumbnailKey = (organizationId: string, accountId: string, postId: string) =>
  `org/${organizationId}/insights/${accountId}/${postId}.webp`

/**
 * Downloads, checks and stores the picture of each new post; a picture that cannot be read
 * leaves the post without one (the panel shows its kind). Never fails the job: the numbers
 * matter more than the picture.
 */
export async function storeThumbnails(
  deps: Pick<InsightsJobDeps, 'uow' | 'storage' | 'images' | 'logger'>,
  target: Pick<InsightsTarget, 'organizationId' | 'accountId' | 'connector'>,
  posts: readonly { id: string; pictureUrl: string | null }[],
  signal?: AbortSignal,
): Promise<number> {
  const { organizationId, accountId } = target
  let stored = 0
  for (const post of posts) {
    // the job expired: its retry does the rest
    if (signal?.aborted === true) break
    if (post.pictureUrl === null) continue
    try {
      // only the platform's own picture hosts, a size and a time limit (`fetchPicture`)
      const download = await target.connector.fetchPicture(post.pictureUrl)
      if (!download.ok) continue
      const { webp, width, height } = await deps.images.normalize(download.bytes, {
        minSide: THUMBNAIL_MIN_SIDE,
      })
      const size = Math.min(width, height)
      const files = await deps.images.crop(webp, {
        x: Math.floor((width - size) / 2),
        y: Math.floor((height - size) / 2),
        size,
      })
      const key = insightsThumbnailKey(organizationId, accountId, post.id)
      await deps.storage.put(key, files[256], { contentType: 'image/webp' })
      const set = await deps.uow.run({ organizationId, userId: null }, (tx) =>
        tx.insights.setThumbnail(organizationId, post.id, key),
      )
      // the post went with its account meanwhile: its file goes too
      if (set === null) await deps.storage.delete(key)
      else stored += 1
    } catch (err) {
      const why = err instanceof DomainError ? err.code : 'error'
      deps.logger.warn({ organizationId, accountId, postId: post.id, why }, 'thumbnail not stored')
    }
  }
  return stored
}
