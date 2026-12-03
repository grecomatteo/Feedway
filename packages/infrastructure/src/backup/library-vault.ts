import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, open, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { LibraryVault } from '@app/application'
import { isLibraryBackupKey, type LibraryIndexEntry } from '@app/domain'

// The library's copy in BACKUP_DIR/library (plan 11 Task 2, P4): `<storage key>.age`, encrypted
// with the installation's public key, so the files reach Google Drive as unreadable as the dump.
// Names are the storage keys (ids and hashes), never a client's name. `index.json` holds one
// entry per line, so `restore-check.sh` reads a size with grep. Every write goes through
// BACKUP_DIR/.tmp (same disk, out of rclone) and a rename.

const INDEX = 'index.json'
const STDERR_MAX = 4096

export interface LibraryVaultOptions {
  backupDir: string
  ageRecipient: string
  /** the program, for the tests */
  ageCommand?: string
}

function isEntry(value: unknown): value is LibraryIndexEntry {
  const v = value as Partial<LibraryIndexEntry> | null
  return (
    typeof v?.key === 'string' &&
    isLibraryBackupKey(v.key) &&
    typeof v.size === 'number' &&
    typeof v.modifiedAt === 'string' &&
    (v.goneAt === null || typeof v.goneAt === 'string') &&
    typeof v.contentType === 'string'
  )
}

/** The index of a copy (BACKUP_DIR/library, or a folder downloaded from Drive); none: empty. */
export async function readLibraryIndex(libraryDir: string): Promise<LibraryIndexEntry[]> {
  let text: string
  try {
    text = await readFile(join(libraryDir, INDEX), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const parsed: unknown = JSON.parse(text)
  if (!Array.isArray(parsed)) throw new Error('library index is not a list')
  // an entry that does not read is dropped: its file is copied again
  return parsed.filter(isEntry)
}

export function createLibraryVault(opts: LibraryVaultOptions): LibraryVault {
  const root = join(opts.backupDir, 'library')
  const tmp = join(opts.backupDir, '.tmp')
  const age = opts.ageCommand ?? 'age'
  const pathOf = (key: string) => {
    // the key names the path: only keys of the copy, never one that leaves the folder
    if (!isLibraryBackupKey(key)) throw new Error('not a key of the library copy')
    return join(root, `${key}.age`)
  }
  const temporary = async (name: string) => {
    await mkdir(tmp, { recursive: true })
    return join(tmp, `library-${randomUUID()}-${name}`)
  }
  const sync = async (path: string) => {
    const handle = await open(path, 'r')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  }

  return {
    readIndex: () => readLibraryIndex(root),

    async writeIndex(entries) {
      await mkdir(root, { recursive: true, mode: 0o755 })
      const path = await temporary(INDEX)
      const lines = entries.map((e) => JSON.stringify(e))
      await writeFile(path, `[\n${lines.join(',\n')}\n]\n`)
      // read by the owner's rclone (plan 11): files 0644, folders 0755, as the dumps
      await chmod(path, 0o644)
      await sync(path)
      await rename(path, join(root, INDEX))
    },

    async write(key, body, signal) {
      const target = pathOf(key)
      const partial = await temporary('file.partial')
      const source = Readable.from(body)
      try {
        const child = spawn(
          age,
          ['--encrypt', '--recipient', opts.ageRecipient, '--output', partial],
          {
            stdio: ['pipe', 'ignore', 'pipe'],
          },
        )
        let stderr = ''
        child.stderr.on('data', (chunk: Buffer) => {
          if (stderr.length < STDERR_MAX) stderr += chunk.toString('utf8')
        })
        const exited = new Promise<number | null>((resolve) => {
          child.on('error', () => {
            resolve(null)
          })
          child.on('close', resolve)
        })
        // given up (a file that hangs): age stops and the body is closed (an S3 stream with it)
        const stop = () => {
          child.kill('SIGKILL')
          source.destroy()
        }
        if (signal?.aborted) stop()
        signal?.addEventListener('abort', stop, { once: true })
        // one file at a time, streamed: never whole in memory (256 MB for the container)
        const fed = pipeline(source, child.stdin).catch((error: unknown) => error)
        const [code, piped] = await Promise.all([exited, fed]).finally(() => {
          signal?.removeEventListener('abort', stop)
        })
        if (signal?.aborted) throw new Error('copia del file fermata: tempo scaduto')
        if (code !== 0) throw new Error(`age: ${stderr.trim().slice(0, 300) || 'non riuscito'}`)
        if (piped instanceof Error) throw piped
        await chmod(partial, 0o644)
        await sync(partial)
        await mkdir(dirname(target), { recursive: true, mode: 0o755 })
        await rename(partial, target)
      } finally {
        await rm(partial, { force: true })
      }
    },

    async remove(key) {
      const target = pathOf(key)
      await rm(target, { force: true })
      // the folders the copy no longer needs, up to library/ (a folder with files stays)
      let dir = dirname(target)
      while (dir.startsWith(`${root}/`)) {
        try {
          await rmdir(dir)
        } catch {
          break
        }
        dir = dirname(dir)
      }
    },
  }
}
