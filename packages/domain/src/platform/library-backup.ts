// The copy of the library in the nightly backup (plan 11 P4, Task 2): which files go, and what a
// run does with the index of the last one. Every file the database points to: originals, their
// copies (previews, thumbnails, copies to publish), logos, the photos of people and of social
// accounts. Feedway cannot make the copies again from the originals, so a restore without them
// would leave scheduled posts that fail (D-148 A). Not copied: files being written (`staging/`)
// and the people's data exports, which last a few days.

/** A file taken out of the library stays in the copy this long, then it goes (plan 11 P4). */
export const LIBRARY_GONE_KEEP_MS = 30 * 24 * 3600_000

const OWNER = /^(org|users)\/[0-9a-f-]{36}\/[^/]/

/** Whether a storage key is one the backup copies. */
export function isLibraryBackupKey(key: string): boolean {
  if (!OWNER.test(key) || key.includes('..')) return false
  const parts = key.split('/')
  if (parts.includes('staging')) return false
  return !(parts[0] === 'users' && parts[2] === 'exports')
}

export interface LibraryIndexEntry {
  key: string
  size: number
  /** when the file was last written in the storage, ISO */
  modifiedAt: string
  /** when the run first found it gone from the storage, ISO; null while it is there */
  goneAt: string | null
  /** the type the storage gave it, for the restore (`put` needs it) */
  contentType: string
}

/**
 * The entries a restore brings back, with the database of the copy made at `copyAt` (its minute,
 * as in the copy's name). A file found gone by that same run or an earlier one was deleted
 * before the database's copy: it stays out, so a deletion (a person's account, a request from
 * Meta) never comes back with a restore. A run marks files gone at its own start, and runs are
 * a minute apart at least. Without `copyAt`, only the files still in the library.
 */
export function libraryToRestore(
  index: readonly LibraryIndexEntry[],
  copyAt: Date | null,
): LibraryIndexEntry[] {
  const after = copyAt === null ? null : copyAt.getTime() + 60_000
  return index.filter(
    (e) => e.goneAt === null || (after !== null && new Date(e.goneAt).getTime() >= after),
  )
}

export interface StoredFile {
  key: string
  size: number
  modifiedAt: Date
}

export interface LibraryPlan {
  /** new or changed since the last copy: to encrypt again */
  copy: StoredFile[]
  /** gone for more than 30 days: to remove from the copy */
  remove: string[]
  /** the index once the copies are made, before any of them fails */
  next: LibraryIndexEntry[]
}

/**
 * What a run copies and removes. A file is copied when it is not in the index, or its size or
 * date changed, or it came back after going; a file gone from the storage keeps its copy and is
 * marked with the day it went; after 30 days it is removed.
 */
export function libraryPlan(
  index: readonly LibraryIndexEntry[],
  stored: readonly StoredFile[],
  now: Date,
): LibraryPlan {
  const known = new Map(index.map((e) => [e.key, e]))
  const present = new Map(
    stored.filter((f) => isLibraryBackupKey(f.key)).map((f) => [f.key, f] as const),
  )
  const copy: StoredFile[] = []
  const next: LibraryIndexEntry[] = []
  for (const file of present.values()) {
    const entry = known.get(file.key)
    const modifiedAt = file.modifiedAt.toISOString()
    if (entry?.size !== file.size || entry.modifiedAt !== modifiedAt || entry.goneAt !== null)
      copy.push(file)
    // a file copied now takes the type its copy reads (copyLibrary)
    const contentType = entry?.contentType ?? 'application/octet-stream'
    next.push({ key: file.key, size: file.size, modifiedAt, goneAt: null, contentType })
  }
  const remove: string[] = []
  for (const entry of index) {
    if (present.has(entry.key)) continue
    const goneAt = entry.goneAt ?? now.toISOString()
    if (now.getTime() - new Date(goneAt).getTime() > LIBRARY_GONE_KEEP_MS) remove.push(entry.key)
    else next.push({ ...entry, goneAt })
  }
  next.sort((a, b) => a.key.localeCompare(b.key))
  copy.sort((a, b) => a.key.localeCompare(b.key))
  return { copy, remove, next }
}
