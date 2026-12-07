import { MAX_FOLDERS, nextFreeFolderName, postFolderName, storedPostFolders } from '@app/domain'
import type { Clock } from '../ports/clock.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { Logger } from '../ports/logger.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

// «Una cartella per ogni post» (prova 0.19.0, punto 2.3b), an agency's setting, off until its
// Owner turns it on. When a post goes out, the files it used that are still outside any folder
// of the client's library go into a new folder at the top, «2026-12-07 Carosello – Calendario
// dell'Avvento». A file someone already put in a folder stays there; a post with nothing to file
// makes no folder. Done when the post goes out, not when it is scheduled: the date is then the
// real one, and a post moved, sent back to draft or cancelled leaves no folder behind.

export type PostFolderOutcome =
  | { outcome: 'filed'; folderId: string; name: string; files: number }
  | { outcome: 'off' | 'gone' | 'archived' | 'nothing' | 'full' }

export interface PostFolderDeps {
  uow: UnitOfWork
  ids: IdGenerator
  clock: Clock
}

export async function filePostFiles(
  deps: PostFolderDeps,
  input: { organizationId: string; workspaceId: string; postId: string },
): Promise<PostFolderOutcome> {
  const { organizationId, workspaceId, postId } = input
  return deps.uow.run({ organizationId, userId: null }, async (tx) => {
    const organization = await tx.organizations.findById(organizationId)
    if (!organization || !storedPostFolders(organization.settings)) return { outcome: 'off' }
    const post = await tx.posts.find({ organizationId, workspaceId }, postId)
    if (!post || post.trashedAt !== null) return { outcome: 'gone' }
    const workspace = await tx.workspaces.findById(organizationId, workspaceId)
    if (!workspace) return { outcome: 'gone' }
    // an archived client's library is read only
    if (workspace.archivedAt !== null) return { outcome: 'archived' }

    // two destinations out at once: the second waits here, then finds nothing left to file
    await tx.media.lockFolders(organizationId, workspaceId)
    const ids = [...post.mediaIds]
    if (post.cover?.source === 'image' && !ids.includes(post.cover.mediaId))
      ids.push(post.cover.mediaId)
    const files = (await tx.media.findManyInWorkspace(organizationId, workspaceId, ids)).filter(
      (m) => m.inLibrary && m.folderId === null && m.deletedAt === null,
    )
    if (files.length === 0) return { outcome: 'nothing' }
    const folders = await tx.media.listFolders(organizationId, workspaceId)
    if (folders.length >= MAX_FOLDERS) return { outcome: 'full' }

    const targets = await tx.publishing.targetsOfPost(organizationId, postId)
    const out = targets
      .map((t) => t.publishedAt)
      .filter((at): at is Date => at !== null)
      .sort((a, b) => a.getTime() - b.getTime())
    const name = nextFreeFolderName(
      postFolderName({
        publishedAt: out[0] ?? post.scheduledAt ?? deps.clock.now(),
        timeZone: post.timezone,
        type: post.type,
        caption: post.caption,
      }),
      folders.filter((f) => f.parentId === null).map((f) => f.name),
    )
    const folderId = deps.ids.newId()
    const created = await tx.media.createFolder({
      id: folderId,
      organizationId,
      workspaceId,
      name,
      parentId: null,
    })
    // under the lock a free name stays free: a `taken` here is a bug, not a race
    if (created === 'taken') throw new Error('post folder name taken under the lock')
    for (const file of files)
      await tx.media.setLibraryEntry(organizationId, workspaceId, file.id, { folderId })
    return { outcome: 'filed', folderId, name, files: files.length }
  })
}

/**
 * After a destination went out, outside its transaction: a filing that fails is logged and
 * changes nothing of the publishing; the files stay where they were.
 */
export async function filePostFilesAfterPublish(
  deps: PostFolderDeps & { logger: Logger },
  input: { organizationId: string; workspaceId: string; postId: string },
): Promise<void> {
  try {
    const result = await filePostFiles(deps, input)
    if (result.outcome === 'filed')
      deps.logger.info(
        { postId: input.postId, folderId: result.folderId, files: result.files },
        'post files filed',
      )
    else if (result.outcome === 'full')
      deps.logger.warn({ postId: input.postId }, 'post files not filed: too many folders')
  } catch (error) {
    deps.logger.error({ err: error, postId: input.postId }, 'post files not filed')
  }
}
