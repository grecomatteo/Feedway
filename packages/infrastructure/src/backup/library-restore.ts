import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { Storage } from '@app/application'
import { isLibraryBackupKey, libraryToRestore } from '@app/domain'
import { readLibraryIndex } from './library-vault.js'

// The way back of the library's copy (plan 11 Task 2): every file of the index, decrypted with
// the private key and written into the storage the app uses (the disk or the bucket). The key
// reaches `age` on its standard input, never in a file or in the arguments. A file already in
// the storage with its size is left alone, so a restore cut half way starts again where it was.
// Which files come back depends on the database restored with them (`copyAt`): a file deleted
// after that copy comes back (the database still points to it), one deleted before stays out
// (libraryToRestore), so an erased person's photo never returns.

const STDERR_MAX = 4096

export interface LibraryRestoreOptions {
  storage: Storage
  /** the copy's folder: the one with `index.json` */
  libraryDir: string
  /** the private key of age (`AGE-SECRET-KEY-1…`) */
  identity: string
  /** when the database restored with the library was copied (the minute of its name) */
  copyAt: Date | null
  /** the program, for the tests */
  ageCommand?: string
  onFile?: (done: number, total: number) => void
}

export interface LibraryRestoreReport {
  files: number
  bytes: number
  skipped: number
  /** the keys that did not come back, with why (never the key's content) */
  failed: { key: string; reason: string }[]
}

export async function restoreLibrary(opts: LibraryRestoreOptions): Promise<LibraryRestoreReport> {
  const age = opts.ageCommand ?? 'age'
  const all = await readLibraryIndex(opts.libraryDir)
  if (all.length === 0) throw new Error('la copia della libreria è vuota o manca index.json')
  const index = libraryToRestore(all, opts.copyAt)
  const there = new Map<string, number>()
  for (const prefix of ['org/', 'users/'])
    for (const f of await opts.storage.list(prefix)) there.set(f.key, f.size)
  const report: LibraryRestoreReport = { files: 0, bytes: 0, skipped: 0, failed: [] }
  let done = 0
  for (const entry of index) {
    done += 1
    // the index is read from a folder that may come from Drive: only keys of the library
    if (!isLibraryBackupKey(entry.key)) {
      report.failed.push({ key: entry.key, reason: 'chiave non valida' })
      continue
    }
    if (there.get(entry.key) === entry.size) {
      report.skipped += 1
      opts.onFile?.(done, index.length)
      continue
    }
    try {
      const size = await decryptInto(age, opts, entry.key, entry.contentType)
      if (size !== entry.size) {
        await opts.storage.delete(entry.key)
        throw new Error(`dimensione ${String(size)} invece di ${String(entry.size)}`)
      }
      report.files += 1
      report.bytes += size
    } catch (error) {
      report.failed.push({
        key: entry.key,
        reason: error instanceof Error ? error.message.slice(0, 300) : 'errore',
      })
    }
    opts.onFile?.(done, index.length)
  }
  return report
}

async function decryptInto(
  age: string,
  opts: LibraryRestoreOptions,
  key: string,
  contentType: string,
): Promise<number> {
  const child = spawn(age, ['--decrypt', '--identity', '-', join(opts.libraryDir, `${key}.age`)], {
    stdio: ['pipe', 'pipe', 'pipe'],
  })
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
  // read from the start: the storage may wait (a folder, a connection) before it reads the body
  const body = new PassThrough()
  child.stdout.pipe(body)
  child.stdin.end(`${opts.identity.trim()}\n`)
  // `put` is atomic: a decryption that stops half way leaves nothing in the storage
  const put = opts.storage.put(key, body, { contentType }).then(
    (r) => r,
    (error: unknown) => {
      // a storage that refuses before reading would leave age blocked on a full pipe
      child.stdout.unpipe(body)
      body.destroy()
      child.stdout.destroy()
      child.kill()
      return error
    },
  )
  const [code, written] = await Promise.all([exited, put])
  if (code !== 0) {
    if (!(written instanceof Error)) await opts.storage.delete(key)
    throw new Error(`age: ${stderr.trim().slice(0, 200) || 'non riuscito'}`)
  }
  if (written instanceof Error) throw written
  return (written as { size: number }).size
}
