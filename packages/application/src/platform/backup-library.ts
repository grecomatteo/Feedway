import { libraryPlan, type LibraryIndexEntry } from '@app/domain'
import type { LibraryVault } from '../ports/backups.js'
import type { Clock } from '../ports/clock.js'
import type { Logger } from '../ports/logger.js'
import type { Storage } from '../ports/storage.js'

// The library's copy in the nightly run (plan 11 Task 2, P4): after the dump, every file the
// database points to, through the Storage port (the disk or S3), one at a time, encrypted file by
// file. Only what is new or changed since the last run; a file taken away stays 30 days. A file
// that fails does not stop the others: the run fails with how many were not copied, and the
// index keeps their old entry, so the next run tries again. The index is written at the end: a
// run cut half way leaves the one before, and the next run copies again what it had done.

export interface LibraryCopyDeps {
  storage: Storage
  vault: LibraryVault
  clock: Clock
  logger: Logger
}

export interface LibraryCopyReport {
  /** files in the copy that are in the library now */
  files: number
  /** their bytes */
  bytes: number
  copied: number
  removed: number
  failed: number
}

export async function copyLibrary(deps: LibraryCopyDeps): Promise<LibraryCopyReport> {
  const { storage, vault, logger } = deps
  const index = await vault.readIndex()
  const stored = [...(await storage.list('org/')), ...(await storage.list('users/'))]
  const plan = libraryPlan(index, stored, deps.clock.now())
  const before = new Map(index.map((e) => [e.key, e]))
  /** not copied now: their entry stays as the last good copy said */
  const keepOld = new Set<string>()
  /** the type each copied file has now */
  const types = new Map<string, string>()
  let failed = 0
  let copied = 0
  for (const file of plan.copy) {
    try {
      const object = await storage.get(file.key)
      // gone between the listing and now: the next run sees it gone
      if (object === null) {
        keepOld.add(file.key)
        continue
      }
      await vault.write(file.key, object.body)
      types.set(file.key, object.contentType)
      copied += 1
    } catch (error) {
      keepOld.add(file.key)
      failed += 1
      logger.warn({ err: error, key: file.key }, 'library file not copied')
    }
  }
  let removed = 0
  for (const key of plan.remove) {
    await vault.remove(key)
    removed += 1
  }
  // a file that failed keeps what the last good copy said, or stays out if it never had one
  const next: LibraryIndexEntry[] = plan.next.flatMap((entry) => {
    if (!keepOld.has(entry.key)) {
      const contentType = types.get(entry.key)
      return [contentType === undefined ? entry : { ...entry, contentType }]
    }
    const old = before.get(entry.key)
    return old ? [old] : []
  })
  await vault.writeIndex(next)
  const present = next.filter((e) => e.goneAt === null)
  return {
    files: present.length,
    bytes: present.reduce((sum, e) => sum + e.size, 0),
    copied,
    removed,
    failed,
  }
}
