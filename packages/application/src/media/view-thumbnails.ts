import type { OrgActor } from '@app/domain'
import type { McpImage } from '../mcp-tool.js'
import type { Storage } from '../ports/storage.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { readMediaFile } from './library.js'

// The thumbnails of the library for an agent: what the model sees (`get_media`) and what the
// previews in the chat show (plan 10 Task M11). Always the small copy the worker made, never the
// original, read with the person's rights: a file of a client they do not see is none.

type Deps = { uow: UnitOfWork; storage: Storage }

/** The thumbnail's bytes, or null when there is none, it is a video or it weighs over `max`. */
export async function readThumbnail(
  deps: Deps,
  actor: OrgActor,
  clientId: string,
  mediaId: string,
  max: number,
): Promise<{ bytes: Uint8Array; mimeType: McpImage['mimeType'] } | null> {
  const file = await readMediaFile(deps, actor, {
    workspaceId: clientId,
    mediaId,
    variant: 'thumbnail',
    range: null,
  })
  if (file?.kind !== 'whole') return null
  const close = async () => {
    await file.object.body[Symbol.asyncIterator]().return?.()
  }
  if (file.object.size > max || file.contentType === 'video/mp4') {
    await close()
    return null
  }
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of file.object.body) {
    size += part.byteLength
    if (size > max) {
      await close()
      return null
    }
    parts.push(part)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.byteLength
  }
  const mimeType = file.contentType === 'image/webp' ? 'image/webp' : 'image/jpeg'
  return { bytes, mimeType }
}

/** One thumbnail of a preview: small enough that a few dozen fit in an answer. */
export const VIEW_THUMBNAIL_MAX_BYTES = 64 * 1024

/**
 * The thumbnails of a preview as `data:` addresses (the view has no other way to show them: its
 * page may load nothing from outside), in the order given, until `budget` bytes. A file that
 * fails, is too heavy or is beyond the budget has none: the view shows its type instead.
 */
export async function viewThumbnails(
  deps: Deps,
  actor: OrgActor,
  clientId: string,
  mediaIds: readonly string[],
  budget: number,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  let left = budget
  for (const id of new Set(mediaIds)) {
    if (left <= 0) break
    const thumbnail = await readThumbnail(
      deps,
      actor,
      clientId,
      id,
      Math.min(VIEW_THUMBNAIL_MAX_BYTES, left),
    ).catch(() => null)
    if (thumbnail === null) continue
    left -= thumbnail.bytes.byteLength
    out[id] = `data:${thumbnail.mimeType};base64,${Buffer.from(thumbnail.bytes).toString('base64')}`
  }
  return out
}
