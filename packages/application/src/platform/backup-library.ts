import { isLibraryBackupKey, libraryPlan, type LibraryIndexEntry } from '@app/domain'
import { BackupStepError, type LibraryVault } from '../ports/backups.js'
import type { Clock } from '../ports/clock.js'
import type { Logger } from '../ports/logger.js'
import type { Storage } from '../ports/storage.js'

// The library's copy in the nightly run (plan 11 Task 2, P4): after the dump, every file the
// database points to, through the Storage port (the disk or S3), one at a time, encrypted file by
// file. Only what is new or changed since the last run; a file taken away stays 30 days. A file
// that fails, or hangs past its time, does not stop the others: the run fails with how many were not copied, and the
// index keeps their old entry, so the next run tries again. The index is written at the end: a
// run cut half way leaves the one before, and the next run copies again what it had done. A
// listing that fails, or that holds less than half of the copy, marks nothing gone.

export interface LibraryCopyDeps {
  storage: Storage
  vault: LibraryVault
  clock: Clock
  logger: Logger
  /** The longest one file may take (the tests ask for a little). */
  fileTimeoutMs?: number
}

/**
 * The longest one file may take: a bucket that stops answering would otherwise hold the run and
 * its lock until someone restarts the service (revisione finale tappa 11, punto 6). Ten minutes
 * is far more than a 2 GB video needs on the same disk or network.
 */
export const LIBRARY_FILE_TIMEOUT_MS = 10 * 60_000

/** Files in a row that time out before the store counts as down and the rest is not tried. */
const TIMEOUTS_IN_A_ROW = 3

class FileTimedOut extends Error {}

/** Reads and writes one file, given up after `ms`: the abort stops the write and the body. */
async function copyOne(
  storage: Storage,
  vault: LibraryVault,
  key: string,
  ms: number,
): Promise<string | null> {
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort()
      reject(new FileTimedOut(`file fermo da ${String(Math.round(ms / 1000))} secondi`))
    }, ms)
  })
  const work = (async () => {
    const object = await storage.get(key)
    if (object === null) return null
    if (abort.signal.aborted) {
      await object.body[Symbol.asyncIterator]().return?.()
      return null
    }
    await vault.write(key, object.body, abort.signal)
    return object.contentType
  })()
  // the work left behind after a timeout ends on its own (the abort): its error is not ours
  work.catch(() => undefined)
  try {
    return await Promise.race([work, timedOut])
  } finally {
    clearTimeout(timer)
  }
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
  // a listing that fails throws here: nothing is marked gone, the index stays as it was
  const stored = [...(await storage.list('org/')), ...(await storage.list('users/'))]
  // fewer than half of the files the copy holds: a volume not mounted or a bucket that answers
  // empty, not a library emptied in a night. Nothing is marked gone and the run fails.
  const held = index.filter((e) => e.goneAt === null).length
  const listed = stored.filter((f) => isLibraryBackupKey(f.key)).length
  if (listed * 2 < held)
    throw new BackupStepError(
      'library_failed',
      `lo storage elenca ${String(listed)} file invece di ${String(held)}: nessun file segnato come sparito, controlla il volume o il bucket`,
    )
  const plan = libraryPlan(index, stored, deps.clock.now())
  const before = new Map(index.map((e) => [e.key, e]))
  /** not copied now: their entry stays as the last good copy said */
  const keepOld = new Set<string>()
  /** the type each copied file has now */
  const types = new Map<string, string>()
  let failed = 0
  let copied = 0
  let timeouts = 0
  for (const file of plan.copy) {
    // a store that stopped answering: the run ends now, not after ten minutes per file
    if (timeouts >= TIMEOUTS_IN_A_ROW) {
      keepOld.add(file.key)
      failed += 1
      continue
    }
    try {
      const contentType = await copyOne(
        storage,
        vault,
        file.key,
        deps.fileTimeoutMs ?? LIBRARY_FILE_TIMEOUT_MS,
      )
      // gone between the listing and now: the next run sees it gone
      if (contentType === null) {
        keepOld.add(file.key)
        continue
      }
      types.set(file.key, contentType)
      copied += 1
      timeouts = 0
    } catch (error) {
      timeouts = error instanceof FileTimedOut ? timeouts + 1 : 0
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
