import { expect, test } from 'vitest'
import type { Tx } from '../ports/tx.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'
import { removeOrphanFiles } from './orphans.js'

// Pictures are named by their content: the same photo written again between the night's listing
// and its delete may have a row by then, so a file found newer at the delete waits.

const USER = '0b7c4f2e-1d3a-4c5b-9e8f-7a6b5c4d3e2f'
const silent = { debug() {}, info() {}, warn() {}, error() {} } as never
const OLD = new Date('2027-03-01T00:00:00Z')
const CUT = new Date('2027-03-09T03:15:00Z')

test('a file written again after the listing is not deleted', async () => {
  const key = `users/${USER}/avatar/abc.webp`
  let lists = 0
  const deleted: string[] = []
  const storage = {
    list: (prefix: string) => {
      lists += 1
      // the first listing sees the old file, the re-check sees it just rewritten
      const modifiedAt = prefix === `users/${USER}/avatar/` ? new Date('2027-03-10T03:16:00Z') : OLD
      return Promise.resolve(prefix.startsWith('users/') ? [{ key, size: 10, modifiedAt }] : [])
    },
    delete: (k: string) => Promise.resolve(void deleted.push(k)),
  }
  const tx = { users: { storedAvatarKeysOf: () => Promise.resolve([]) } } as unknown as Tx
  const uow = {
    runAsSystem: <T>(_r: string, fn: (t: Tx) => Promise<T>) => fn(tx),
  } as unknown as UnitOfWork
  const report = await removeOrphanFiles({ uow, storage, logger: silent }, CUT)
  expect(lists).toBe(3)
  expect(deleted).toEqual([])
  expect(report).toEqual({ files: 0, bytes: 0, failed: 0 })
})

test('a file still old at the re-check goes', async () => {
  const key = `users/${USER}/avatar/abc.webp`
  const deleted: string[] = []
  const storage = {
    list: (prefix: string) =>
      Promise.resolve(prefix.startsWith('users/') ? [{ key, size: 10, modifiedAt: OLD }] : []),
    delete: (k: string) => Promise.resolve(void deleted.push(k)),
  }
  const tx = { users: { storedAvatarKeysOf: () => Promise.resolve([]) } } as unknown as Tx
  const uow = {
    runAsSystem: <T>(_r: string, fn: (t: Tx) => Promise<T>) => fn(tx),
  } as unknown as UnitOfWork
  const report = await removeOrphanFiles({ uow, storage, logger: silent }, CUT)
  expect(deleted).toEqual([key])
  expect(report).toEqual({ files: 1, bytes: 10, failed: 0 })
})
