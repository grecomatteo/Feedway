import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { copyLibrary, type LibraryVault, type Logger, type Storage } from '@app/application'
import {
  createLibraryVault,
  createLocalDiskStorage,
  createS3Storage,
  restoreLibrary,
} from '@app/infrastructure'
import { startTestGarage, type TestGarage } from '@app/infrastructure/testing'

// The library's copy (plan 11 Task 2, P4) on both stores the app has: the disk and an S3 bucket
// (Garage). Every file the database points to is encrypted with age, file by file, and decrypts
// to the same bytes; a second run copies only what changed; a file taken away stays 30 days; a
// run cut half way keeps the index of the one before.

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
}

const ORG = '0193a1b2-0000-7000-8000-000000000001'
const USER = '0193a1b2-0000-7000-8000-000000000002'
const DAY = 24 * 3600_000

let root: string
let identity: string
let recipient: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'library-test-'))
  identity = join(root, 'key.txt')
  execFileSync('age-keygen', ['-o', identity], { stdio: 'ignore' })
  recipient = /# public key: (age1\w+)/.exec(readFileSync(identity, 'utf8'))?.[1] ?? ''
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const decrypt = (path: string) => execFileSync('age', ['--decrypt', '--identity', identity, path])

function suite(
  name: string,
  makeStorage: () => Promise<{ storage: Storage; stop?: () => Promise<void> }>,
) {
  describe(name, () => {
    let storage: Storage
    let stop: (() => Promise<void>) | undefined
    let backupDir: string
    let vault: LibraryVault

    beforeAll(async () => {
      ;({ storage, stop } = await makeStorage())
      backupDir = mkdtempSync(join(root, 'backups-'))
      vault = createLibraryVault({ backupDir, ageRecipient: recipient })
    }, 180_000)

    afterAll(async () => {
      await stop?.()
    })

    const copied = (key: string) => join(backupDir, 'library', `${key}.age`)
    const run = (at: Date, v: LibraryVault = vault) =>
      copyLibrary({ storage, vault: v, clock: { now: () => at }, logger: silent })

    test('every file of the library is copied encrypted, and only what changed after', async () => {
      const original = `org/${ORG}/media/a/original.jpg`
      const preview = `org/${ORG}/media/a/preview.webp`
      const avatar = `users/${USER}/avatar/x.webp`
      await storage.put(original, Buffer.from('foto originale'), { contentType: 'image/jpeg' })
      await storage.put(preview, Buffer.from('anteprima'), { contentType: 'image/webp' })
      await storage.put(avatar, Buffer.from('volto'), { contentType: 'image/webp' })
      // not copied: a file being written and a person's export
      await storage.put(`org/${ORG}/staging/u/part`, Buffer.from('a metà'), {
        contentType: 'application/octet-stream',
      })
      await storage.put(`users/${USER}/exports/e.zip`, Buffer.from('export'), {
        contentType: 'application/zip',
      })

      const first = await run(new Date('2026-12-01T02:10:00Z'))
      expect(first).toEqual({ files: 3, bytes: 14 + 9 + 5, copied: 3, removed: 0, failed: 0 })
      expect(decrypt(copied(original)).toString()).toBe('foto originale')
      expect(decrypt(copied(avatar)).toString()).toBe('volto')
      expect(existsSync(copied(`org/${ORG}/staging/u/part`))).toBe(false)
      expect(existsSync(copied(`users/${USER}/exports/e.zip`))).toBe(false)
      expect(statSync(copied(original)).mode & 0o777).toBe(0o644)
      expect(statSync(join(backupDir, 'library', 'index.json')).mode & 0o777).toBe(0o644)
      // the copy never holds the file in clear
      expect(readFileSync(copied(original)).includes('foto originale')).toBe(false)

      const index = readFileSync(join(backupDir, 'library', 'index.json'), 'utf8')
      expect(index.split('\n').filter((l) => l.includes('"key"'))).toHaveLength(3)

      // nothing changed: nothing copied
      expect(await run(new Date('2026-12-02T02:10:00Z'))).toMatchObject({ copied: 0, files: 3 })

      // a changed file is copied again (a second later: S3 dates are to the second)
      await new Promise((r) => setTimeout(r, 1100))
      await storage.put(preview, Buffer.from('anteprima nuova'), { contentType: 'image/webp' })
      expect(await run(new Date('2026-12-03T02:10:00Z'))).toMatchObject({ copied: 1, files: 3 })
      expect(decrypt(copied(preview)).toString()).toBe('anteprima nuova')
    })

    test('a file taken away stays 30 days in the copy, then goes', async () => {
      const key = `org/${ORG}/logo/l.png`
      await storage.put(key, Buffer.from('logo'), { contentType: 'image/png' })
      const at = new Date('2026-12-04T02:10:00Z')
      await run(at)
      await storage.delete(key)

      expect(await run(new Date(at.getTime() + DAY))).toMatchObject({ removed: 0 })
      expect(decrypt(copied(key)).toString()).toBe('logo')
      expect(await run(new Date(at.getTime() + 30 * DAY))).toMatchObject({ removed: 0 })
      expect(await run(new Date(at.getTime() + 32 * DAY))).toMatchObject({ removed: 1 })
      expect(existsSync(copied(key))).toBe(false)
      // the empty folder goes with it, the library's folder stays
      expect(existsSync(join(backupDir, 'library', 'org', ORG, 'logo'))).toBe(false)
      expect(existsSync(join(backupDir, 'library', 'index.json'))).toBe(true)
    })

    test('a file that fails is tried again next run, and the others are copied', async () => {
      const good = `org/${ORG}/media/b/original.jpg`
      const bad = `org/${ORG}/media/c/original.jpg`
      await storage.put(good, Buffer.from('buona'), { contentType: 'image/jpeg' })
      await storage.put(bad, Buffer.from('cattiva'), { contentType: 'image/jpeg' })
      const failing: LibraryVault = {
        ...vault,
        write: (key, body) =>
          key === bad ? Promise.reject(new Error('disco pieno')) : vault.write(key, body),
      }
      const at = new Date('2027-02-01T02:10:00Z')
      expect(await run(at, failing)).toMatchObject({ failed: 1 })
      expect(decrypt(copied(good)).toString()).toBe('buona')
      expect(existsSync(copied(bad))).toBe(false)
      // not in the index: the next run copies it
      expect(await run(new Date(at.getTime() + DAY))).toMatchObject({ copied: 1, failed: 0 })
      expect(decrypt(copied(bad)).toString()).toBe('cattiva')
    })

    test('the copy comes back into the library with the key, its type and bytes the same', async () => {
      const key = `users/${USER}/avatar/back.webp`
      await storage.put(key, Buffer.from('ritorno'), { contentType: 'image/webp' })
      await run(new Date('2027-04-01T02:10:00Z'))
      const index = await vault.readIndex()
      expect(index.find((e) => e.key === key)?.contentType).toBe('image/webp')
      await storage.delete(key)
      const libraryDir = join(backupDir, 'library')

      // a wrong key brings nothing back and leaves no half file
      const otherKey = join(root, `other-${String(name.length)}.txt`)
      execFileSync('age-keygen', ['-o', otherKey], { stdio: 'ignore' })
      const wrong = await restoreLibrary({
        storage,
        libraryDir,
        copyAt: null,
        identity:
          readFileSync(otherKey, 'utf8')
            .split('\n')
            .find((l) => l.startsWith('AGE-')) ?? '',
      })
      expect(wrong.files).toBe(0)
      expect(wrong.failed.map((f) => f.key)).toContain(key)
      expect(await storage.get(key)).toBeNull()

      const identityLine =
        readFileSync(identity, 'utf8')
          .split('\n')
          .find((l) => l.startsWith('AGE-')) ?? ''
      const back = await restoreLibrary({
        storage,
        libraryDir,
        identity: identityLine,
        copyAt: null,
      })
      expect(back.failed).toEqual([])
      expect(back.files).toBe(1)
      expect(back.skipped).toBe(index.length - 1)
      const object = await storage.get(key)
      expect(object?.contentType).toBe('image/webp')
      const chunks: Uint8Array[] = []
      for await (const chunk of object?.body ?? []) chunks.push(chunk)
      expect(Buffer.concat(chunks).toString()).toBe('ritorno')
    })

    test('a storage that refuses a file does not leave the restore waiting', async () => {
      const key = `org/${ORG}/media/big/original.jpg`
      // more than a pipe holds: age would block on it if no one read
      await storage.put(key, Buffer.alloc(512 * 1024, 7), { contentType: 'image/jpeg' })
      await run(new Date('2027-06-01T02:10:00Z'))
      const identityLine =
        readFileSync(identity, 'utf8')
          .split('\n')
          .find((l) => l.startsWith('AGE-')) ?? ''
      const refusing: Storage = {
        ...storage,
        list: () => Promise.resolve([]),
        put: () => Promise.reject(new Error('disco pieno')),
      }
      const report = await restoreLibrary({
        storage: refusing,
        libraryDir: join(backupDir, 'library'),
        identity: identityLine,
        copyAt: null,
      })
      expect(report.failed.map((f) => f.key)).toContain(key)
    }, 60_000)

    test('a listing that fails or comes back nearly empty marks nothing gone', async () => {
      const at = new Date('2027-05-01T02:10:00Z')
      await run(at)
      const before = readFileSync(join(backupDir, 'library', 'index.json'), 'utf8')
      const copyWith = (list: Storage['list']) =>
        copyLibrary({
          storage: { ...storage, list },
          vault,
          clock: { now: () => new Date(at.getTime() + 40 * DAY) },
          logger: silent,
        })
      // the volume not mounted, or a bucket that answers empty
      await expect(copyWith(() => Promise.resolve([]))).rejects.toThrow(
        /nessun file segnato come sparito/,
      )
      // S3 down
      await expect(copyWith(() => Promise.reject(new Error('503 Slow Down')))).rejects.toThrow(
        '503',
      )
      expect(readFileSync(join(backupDir, 'library', 'index.json'), 'utf8')).toBe(before)
      const held = (await vault.readIndex()).filter((e) => e.goneAt === null)
      for (const e of held) expect(existsSync(copied(e.key))).toBe(true)
    })

    test('a file that hangs is counted as not copied after its time, and the others go on', async () => {
      const stuck = `org/${ORG}/media/h/original.jpg`
      const silentKey = `org/${ORG}/media/s/original.jpg`
      const fine = `org/${ORG}/media/f/original.jpg`
      for (const key of [stuck, silentKey, fine])
        await storage.put(key, Buffer.from(key), { contentType: 'image/jpeg' })
      let closed = false
      const hanging: Storage = {
        ...storage,
        get: async (key) => {
          // a bucket that never answers, and one that stops half way through a file
          if (key === silentKey) return new Promise(() => undefined)
          const object = await storage.get(key)
          if (key !== stuck || object === null) return object
          // a trickle that never ends
          async function* never() {
            try {
              for (;;) {
                yield Buffer.from('.')
                await new Promise((r) => setTimeout(r, 50))
              }
            } finally {
              closed = true
            }
          }
          return { ...object, body: never() }
        },
      }
      const report = await copyLibrary({
        storage: hanging,
        vault,
        clock: { now: () => new Date('2027-06-01T02:10:00Z') },
        logger: silent,
        // room for the file that does answer on a busy CI runner (it took over 300 ms there)
        fileTimeoutMs: 2_000,
      })
      expect(report.failed).toBe(2)
      expect(decrypt(copied(fine)).toString()).toBe(fine)
      expect(existsSync(copied(stuck))).toBe(false)
      // the stream of the file that hung is closed, not left open
      expect(closed).toBe(true)
    })

    test('a bucket that stops answering ends the copy after three files in a row', async () => {
      const keys = [1, 2, 3, 4, 5, 6].map((n) => `org/${ORG}/media/z${String(n)}/original.jpg`)
      for (const key of keys)
        await storage.put(key, Buffer.from(key), { contentType: 'image/jpeg' })
      const down: Storage = { ...storage, get: () => new Promise(() => undefined) }
      const started = Date.now()
      const report = await copyLibrary({
        storage: down,
        vault,
        clock: { now: () => new Date('2027-07-01T02:10:00Z') },
        logger: silent,
        fileTimeoutMs: 300,
      })
      // three waits, not six: the rest is counted as not copied without trying
      expect(Date.now() - started).toBeLessThan(1500)
      expect(report.failed).toBeGreaterThanOrEqual(6)
      expect(report.copied).toBe(0)
    })

    test('a run cut half way leaves the index of the one before', async () => {
      const key = `org/${ORG}/media/d/original.jpg`
      await storage.put(key, Buffer.from('prima'), { contentType: 'image/jpeg' })
      const at = new Date('2027-03-01T02:10:00Z')
      await run(at)
      const before = readFileSync(join(backupDir, 'library', 'index.json'), 'utf8')
      await new Promise((r) => setTimeout(r, 1100))
      await storage.put(key, Buffer.from('dopo'), { contentType: 'image/jpeg' })
      const cut: LibraryVault = {
        ...vault,
        writeIndex: () => Promise.reject(new Error('processo fermato')),
      }
      await expect(run(new Date(at.getTime() + DAY), cut)).rejects.toThrow('processo fermato')
      expect(readFileSync(join(backupDir, 'library', 'index.json'), 'utf8')).toBe(before)
      // the next run copies the file again and writes its index
      expect(await run(new Date(at.getTime() + 2 * DAY))).toMatchObject({ copied: 1 })
      expect(decrypt(copied(key)).toString()).toBe('dopo')
    })
  })
}

suite('disk', () =>
  Promise.resolve({ storage: createLocalDiskStorage({ root: mkdtempSync(join(root, 'media-')) }) }),
)

suite('S3 (Garage)', async () => {
  const garage: TestGarage = await startTestGarage()
  return {
    storage: createS3Storage({ ...garage, forcePathStyle: true }),
    stop: () => garage.stop(),
  }
})
