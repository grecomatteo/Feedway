import {
  DomainError,
  FOLDER_MAX_DEPTH,
  MAX_FOLDERS,
  folderHeight,
  folderName,
  folderPath,
  folderWouldLoop,
  deletionBlock,
  normalizeTags,
  type MediaUse,
  type OrgActor,
} from '@app/domain'
import { isUuid } from '../identity/index.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { LibraryFolderRecord } from '../ports/media.js'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { assertActiveOrganization } from '../workspaces/index.js'
import {
  type DeleteMediaDeps,
  type MediaDto,
  liveMedia,
  mediaDto,
  openLibrary,
  usesOf,
} from './library.js'
import { auditOrigin, type RequestContext } from '../request-context.js'

// The folders and the tags of a workspace's library (spec §11.8, plan 04 Task 12). Whoever may
// use the library (`media.upload`, Editor and above) arranges it; for anyone else it does not
// exist (404). A client archived is read only.

export interface FolderDto {
  id: string
  name: string
  parentId: string | null
  /** files right inside it */
  fileCount: number
  /** of those, the files not deleted because a scheduled post uses them (D-80.4) */
  blockedFiles: number
  createdAt: string
}

/** How many of these files `deletionBlock` keeps: the rule the deletion answers 409 by. */
function blockedFiles(uses: ReadonlyMap<string, readonly MediaUse[]>): number {
  let blocked = 0
  for (const list of uses.values()) if (deletionBlock(list)) blocked++
  return blocked
}

/** The folders as the panel sees them, each with its files that are not deleted (D-80.4). */
async function folderDtos(
  tx: Tx,
  organizationId: string,
  workspaceId: string,
  folders: readonly LibraryFolderRecord[],
): Promise<FolderDto[]> {
  const placed = await tx.media.mediaInFolders(
    organizationId,
    workspaceId,
    folders.map((f) => f.id),
  )
  const uses = await usesOf(
    tx,
    organizationId,
    placed.map((p) => p.mediaId),
  )
  const blocked = new Map<string, number>()
  for (const { mediaId, folderId } of placed)
    if (deletionBlock(uses.get(mediaId) ?? []))
      blocked.set(folderId, (blocked.get(folderId) ?? 0) + 1)
  return folders.map((f) => ({
    id: f.id,
    name: f.name,
    parentId: f.parentId,
    fileCount: f.fileCount,
    blockedFiles: blocked.get(f.id) ?? 0,
    createdAt: f.createdAt.toISOString(),
  }))
}

export const folderNotFound = () => new DomainError('NOT_FOUND', 'Cartella non trovata')

const nameTaken = () =>
  new DomainError('CONFLICT', 'C’è già una cartella con questo nome nello stesso posto', {
    field: 'name',
  })

/** The library open for changes: the agency active, the client not archived. */
async function openForChanges(tx: Tx, actor: OrgActor, workspaceId: string) {
  const opened = await openLibrary(tx, actor, workspaceId)
  await assertActiveOrganization(tx, actor.organizationId)
  if (opened.workspace.archivedAt !== null)
    throw new DomainError('CONFLICT', 'Il cliente è archiviato: la sua libreria non si modifica')
  return opened
}

/** As `openForChanges`, and the folders locked: two moves at once never make a loop. */
async function openFoldersForChanges(tx: Tx, actor: OrgActor, workspaceId: string) {
  const opened = await openForChanges(tx, actor, workspaceId)
  await tx.media.lockFolders(actor.organizationId, opened.workspace.id)
  return opened
}

/** A folder of the workspace as a parent or a target: null is the top of the library. */
function knownFolder(folders: readonly LibraryFolderRecord[], id: string | null) {
  if (id === null) return null
  if (!isUuid(id)) throw folderNotFound()
  const found = folders.find((f) => f.id === id)
  if (!found) throw folderNotFound()
  return found
}

const tooDeep = () =>
  new DomainError(
    'VALIDATION',
    `Le cartelle si annidano al massimo su ${String(FOLDER_MAX_DEPTH)} livelli`,
    { field: 'parentId' },
  )

export async function listFolders(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
  input: { workspaceId: string },
): Promise<{ items: FolderDto[] }> {
  const { organizationId } = actor
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const { workspace } = await openLibrary(tx, actor, input.workspaceId)
    const folders = await tx.media.listFolders(organizationId, workspace.id)
    return { items: await folderDtos(tx, organizationId, workspace.id, folders) }
  })
}

export async function createFolder(
  deps: { uow: UnitOfWork; ids: IdGenerator },
  actor: OrgActor,
  input: { workspaceId: string; name: string; parentId: string | null },
): Promise<FolderDto> {
  const { organizationId } = actor
  const name = folderName(input.name)
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const { workspace } = await openFoldersForChanges(tx, actor, input.workspaceId)
    const folders = await tx.media.listFolders(organizationId, workspace.id)
    knownFolder(folders, input.parentId)
    if (folders.length >= MAX_FOLDERS)
      throw new DomainError(
        'CONFLICT',
        `Una libreria può avere al massimo ${String(MAX_FOLDERS)} cartelle`,
      )
    if (folderPath(folders, input.parentId).length + 1 > FOLDER_MAX_DEPTH) throw tooDeep()
    const id = deps.ids.newId()
    const created = await tx.media.createFolder({
      id,
      organizationId,
      workspaceId: workspace.id,
      name,
      parentId: input.parentId,
    })
    if (created === 'taken') throw nameTaken()
    const all = await tx.media.listFolders(organizationId, workspace.id)
    const folder = all.find((f) => f.id === id)
    if (!folder) throw folderNotFound()
    const [dto] = await folderDtos(tx, organizationId, workspace.id, [folder])
    if (!dto) throw folderNotFound()
    return dto
  })
}

/** Renames a folder, or moves it into another one (`parentId`, null: to the top). */
export async function updateFolder(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
  input: { workspaceId: string; folderId: string; name?: string; parentId?: string | null },
): Promise<FolderDto> {
  const { organizationId } = actor
  const name = input.name === undefined ? undefined : folderName(input.name)
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const { workspace } = await openFoldersForChanges(tx, actor, input.workspaceId)
    const folders = await tx.media.listFolders(organizationId, workspace.id)
    const folder = knownFolder(folders, input.folderId)
    if (!folder) throw folderNotFound()
    if (input.parentId !== undefined) {
      knownFolder(folders, input.parentId)
      if (folderWouldLoop(folders, folder.id, input.parentId))
        throw new DomainError(
          'VALIDATION',
          'Una cartella non può andare dentro sé stessa o una sua sottocartella',
          { field: 'parentId' },
        )
      const depth = folderPath(folders, input.parentId).length + folderHeight(folders, folder.id)
      if (depth > FOLDER_MAX_DEPTH) throw tooDeep()
    }
    const result = await tx.media.updateFolder(organizationId, workspace.id, folder.id, {
      ...(name === undefined ? {} : { name }),
      ...(input.parentId === undefined ? {} : { parentId: input.parentId }),
    })
    if (result === 'taken') throw nameTaken()
    if (result === 'missing') throw folderNotFound()
    const all = await tx.media.listFolders(organizationId, workspace.id)
    const updated = all.find((f) => f.id === folder.id)
    if (!updated) throw folderNotFound()
    const [dto] = await folderDtos(tx, organizationId, workspace.id, [updated])
    if (!dto) throw folderNotFound()
    return dto
  })
}

/**
 * Deletes a folder. An empty one goes at once; one with files or folders inside only with
 * `confirm`, and then everything in it goes too: its subfolders and their files, each file
 * deleted as from the panel (§11.9), its bytes removed by `media.delete_files` after the commit.
 */
export async function deleteFolder(
  deps: DeleteMediaDeps,
  actor: OrgActor,
  input: { workspaceId: string; folderId: string; confirm: boolean },
  request: RequestContext,
): Promise<void> {
  const { organizationId } = actor
  const deleted = await deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const { workspace, current } = await openFoldersForChanges(tx, actor, input.workspaceId)
    const folders = await tx.media.listFolders(organizationId, workspace.id)
    const folder = knownFolder(folders, input.folderId)
    if (!folder) throw folderNotFound()
    const tree = folderAndBelow(folders, folder.id)
    const files = (await tx.media.mediaInFolders(organizationId, workspace.id, tree)).map(
      (f) => f.mediaId,
    )
    // as deleting one file: never a file a post still needs (D-18, R11), one at a time with scheduling
    await tx.posts.lockSchedule(organizationId)
    const blocked = blockedFiles(await usesOf(tx, organizationId, files))
    if (blocked > 0)
      throw new DomainError(
        'CONFLICT',
        blocked === 1
          ? 'La cartella ha un file che serve ancora a un post da pubblicare o da riprovare: toglilo dal post, o chiudi il post, prima di eliminarla'
          : `La cartella ha ${String(blocked)} file che servono ancora a post da pubblicare o da riprovare: toglili dai post, o chiudi i post, prima di eliminarla`,
        { reason: 'media_in_scheduled_post' },
      )
    if (!input.confirm && (files.length > 0 || tree.length > 1))
      throw new DomainError(
        'CONFLICT',
        'La cartella non è vuota: conferma, e si elimina con tutto quello che contiene',
        { files: files.length, folders: tree.length - 1 },
      )
    const now = deps.clock.now()
    const gone: string[] = []
    for (const mediaId of files) {
      if (!(await tx.media.markDeleted(organizationId, workspace.id, mediaId, now))) continue
      gone.push(mediaId)
      await tx.audit.record({
        organizationId,
        actorId: current.userId,
        ...auditOrigin(request),
        action: 'media.deleted',
        entity: 'media',
        entityId: mediaId,
        workspaceId: workspace.id,
      })
    }
    await tx.media.deleteFolders(organizationId, workspace.id, tree)
    return gone
  })
  for (const mediaId of deleted) {
    try {
      await deps.queue.send('media.delete_files', { organizationId, mediaId })
    } catch (error) {
      // the file is gone from the panel; its bytes wait for the clean-up of plan 04 Task 9
      deps.logger.error({ err: error, mediaId }, 'media files deletion not queued')
    }
  }
}

/** The folder and every folder below it. */
function folderAndBelow(folders: readonly LibraryFolderRecord[], id: string): string[] {
  const out = [id]
  for (let i = 0; i < out.length; i++)
    for (const f of folders) if (f.parentId === out[i]) out.push(f.id)
  return out
}

/** Moves a file into a folder (null: out of any) and sets its tags. */
export async function updateMedia(
  deps: { uow: UnitOfWork },
  actor: OrgActor,
  input: { workspaceId: string; mediaId: string; folderId?: string | null; tags?: string[] },
): Promise<MediaDto> {
  const { organizationId } = actor
  const tags = input.tags === undefined ? undefined : normalizeTags(input.tags)
  return deps.uow.run({ organizationId, userId: actor.userId }, async (tx) => {
    const { workspace } = await openForChanges(tx, actor, input.workspaceId)
    const found = await liveMedia(tx, organizationId, workspace.id, input.mediaId)
    if (input.folderId !== undefined && input.folderId !== null) {
      if (
        !isUuid(input.folderId) ||
        !(await tx.media.folderExists(organizationId, workspace.id, input.folderId))
      )
        throw folderNotFound()
    }
    await tx.media.setLibraryEntry(organizationId, workspace.id, found.id, {
      ...(input.folderId === undefined ? {} : { folderId: input.folderId }),
      ...(tags === undefined ? {} : { tags }),
    })
    const updated = await liveMedia(tx, organizationId, workspace.id, found.id)
    return mediaDto(tx, organizationId, updated)
  })
}
