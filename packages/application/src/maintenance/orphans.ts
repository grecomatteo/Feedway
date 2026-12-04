import { orphanCandidate, type OrphanCandidate } from '@app/domain'
import { accountAvatarFilesInUse } from '../accounts/index.js'
import { userAvatarFilesInUse } from '../identity/index.js'
import { insightsThumbnailFilesInUse } from '../insights/index.js'
import { mediaKeysInUse } from '../media/index.js'
import { logoFilesInUse } from '../organizations/index.js'
import type { Logger } from '../ports/logger.js'
import type { Storage } from '../ports/storage.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

// The files left without a row (plan 11 Task 3, P5): what a crash leaves between writing the
// bytes and committing the row. Only the closed list of folders of `orphanCandidate`, each asked
// to the module that owns its rows; any other key is never touched. A file younger than 24 hours
// may be an upload still under way: it stays. Listing every agency's files and every person's
// photos needs the system scope; each agency's rows are read in its own scope.

export interface OrphanFilesDeps {
  uow: UnitOfWork
  storage: Pick<Storage, 'list' | 'delete'>
  logger: Logger
}

export interface OrphanFilesReport {
  files: number
  bytes: number
  /** files whose check or delete failed: logged, tried again the next night */
  failed: number
}

interface Found {
  key: string
  size: number
  candidate: OrphanCandidate
}

/** The agency's folder of a candidate; null for a person's photo. */
const agencyOf = (c: OrphanCandidate) => (c.kind === 'user_avatar' ? null : c.organizationId)

export async function removeOrphanFiles(
  deps: OrphanFilesDeps,
  olderThan: Date,
): Promise<OrphanFilesReport> {
  const found: Found[] = []
  for (const prefix of ['org/', 'users/'])
    for (const file of await deps.storage.list(prefix)) {
      if (file.modifiedAt >= olderThan) continue
      const candidate = orphanCandidate(file.key)
      if (candidate) found.push({ key: file.key, size: file.size, candidate })
    }

  const report: OrphanFilesReport = { files: 0, bytes: 0, failed: 0 }
  const byAgency = new Map<string | null, Found[]>()
  for (const f of found) {
    const agency = agencyOf(f.candidate)
    byAgency.set(agency, [...(byAgency.get(agency) ?? []), f])
  }
  for (const [organizationId, files] of byAgency) {
    let inUse: ReadonlySet<string>
    try {
      inUse =
        organizationId === null
          ? await deps.uow.runAsSystem('maintenance.cleanup: photos in use', (tx) =>
              userAvatarFilesInUse(
                tx,
                distinct(files, (c) => c.kind === 'user_avatar' && c.userId),
              ),
            )
          : await deps.uow.run({ organizationId, userId: null }, async (tx) => {
              const media = await mediaKeysInUse(
                tx,
                organizationId,
                distinct(files, (c) => c.kind === 'media' && c.mediaId),
              )
              const avatars = await accountAvatarFilesInUse(
                tx,
                organizationId,
                distinct(files, (c) => c.kind === 'account_avatar' && c.accountId),
              )
              const thumbnails = await insightsThumbnailFilesInUse(
                tx,
                organizationId,
                distinct(files, (c) => c.kind === 'insights_thumbnail' && c.accountId),
              )
              const logo = await logoFilesInUse(tx, organizationId)
              return new Set([...media, ...avatars, ...thumbnails, ...logo])
            })
    } catch (err) {
      // one agency's rows that cannot be read never make its files look orphaned
      deps.logger.error({ organizationId, err }, 'orphan files check failed')
      report.failed += files.length
      continue
    }
    for (const file of files) {
      if (inUse.has(file.key)) continue
      try {
        // pictures are named by their content: one written again since the listing (the same
        // photo back from Meta) may have a row by now, so it waits for the next night
        const folder = file.key.slice(0, file.key.lastIndexOf('/') + 1)
        const now = (await deps.storage.list(folder)).find((f) => f.key === file.key)
        if (!now || now.modifiedAt >= olderThan) continue
        await deps.storage.delete(file.key)
        report.files += 1
        report.bytes += file.size
      } catch (err) {
        deps.logger.error({ err }, 'orphan file delete failed')
        report.failed += 1
      }
    }
  }
  return report
}

function distinct(files: readonly Found[], pick: (c: OrphanCandidate) => string | false) {
  return [...new Set(files.flatMap((f) => pick(f.candidate) || []))]
}
