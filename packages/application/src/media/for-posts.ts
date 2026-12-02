import { publishedFps, type MediaKind, type MediaStatus } from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { Tx } from '../ports/tx.js'

/** A file of a post as the editor shows it (plan 06 Task 4). */
export interface PostMediaView {
  id: string
  status: MediaStatus
  kind: MediaKind
  originalName: string
  /** of the original as uploaded: «Sostituisci» says it (D-98, B4) */
  sizeBytes: number
  width: number | null
  height: number | null
  durationMs: number | null
  /** of the copy that is published (D-60): the reel's cover is a frame of it */
  fps: number | null
  /** the copies the panel can ask for */
  variants: string[]
}

/**
 * The files of the workspace among these ids, deleted ones included, in two queries. An id of
 * another workspace or agency, or one that is not an id, is left out: for the posts module it
 * is a file not found.
 */
export async function getMediaForPosts(
  tx: Tx,
  scope: { organizationId: string; workspaceId: string },
  mediaIds: readonly string[],
): Promise<Map<string, PostMediaView>> {
  const byClient = await getMediaForPostsIn(tx, scope.organizationId, [scope.workspaceId], mediaIds)
  return byClient.get(scope.workspaceId) ?? new Map()
}

/**
 * The same over several workspaces, still in two queries whatever their number, by workspace:
 * a post looks only in its own client's map, so it never shows another client's file.
 */
export async function getMediaForPostsIn(
  tx: Tx,
  organizationId: string,
  workspaceIds: readonly string[],
  mediaIds: readonly string[],
): Promise<Map<string, Map<string, PostMediaView>>> {
  const ids = [...new Set(mediaIds.filter(isUuid))]
  if (ids.length === 0 || workspaceIds.length === 0) return new Map()
  const found = await tx.media.findManyInWorkspaces(organizationId, workspaceIds, ids)
  const variants = await tx.media.variantsOf(
    organizationId,
    found.filter((m) => m.status !== 'deleted').map((m) => m.id),
  )
  const purposes = new Map<string, string[]>()
  for (const v of variants) purposes.set(v.mediaId, [...(purposes.get(v.mediaId) ?? []), v.purpose])
  const byClient = new Map<string, Map<string, PostMediaView>>()
  for (const m of found) {
    const own = byClient.get(m.workspaceId) ?? new Map<string, PostMediaView>()
    byClient.set(m.workspaceId, own)
    own.set(m.id, {
      id: m.id,
      status: m.status,
      kind: m.kind,
      originalName: m.originalName,
      sizeBytes: m.sizeBytes,
      width: m.width,
      height: m.height,
      durationMs: m.durationMs,
      fps: publishedFps(m.fps, m.checks?.warnings ?? []),
      variants: purposes.get(m.id) ?? [],
    })
  }
  return byClient
}
