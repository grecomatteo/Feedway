import { expect, test } from 'vitest'
import {
  LIBRARY_GONE_KEEP_MS,
  isLibraryBackupKey,
  libraryPlan,
  libraryToRestore,
} from './library-backup.js'

const ORG = '018f0000-0000-7000-8000-000000000001'
const MEDIA = '018f0000-0000-7000-8000-000000000002'
const USER = '018f0000-0000-7000-8000-000000000003'

test('the backup copies every file the database points to, not staging files or exports', () => {
  expect(isLibraryBackupKey(`org/${ORG}/media/${MEDIA}/original.jpg`)).toBe(true)
  expect(isLibraryBackupKey(`org/${ORG}/logo/abc123.png`)).toBe(true)
  expect(isLibraryBackupKey(`users/${USER}/avatar/abc123.webp`)).toBe(true)
  expect(isLibraryBackupKey(`org/${ORG}/media/${MEDIA}/thumb.webp`)).toBe(true)
  expect(isLibraryBackupKey(`org/${ORG}/media/${MEDIA}/ig_feed-ab12.jpg`)).toBe(true)
  expect(isLibraryBackupKey(`org/${ORG}/logo/staging/abc.png`)).toBe(false)
  expect(isLibraryBackupKey(`users/${USER}/avatar/staging/abc.png`)).toBe(false)
  expect(isLibraryBackupKey(`users/${USER}/exports/x.zip`)).toBe(false)
  expect(isLibraryBackupKey(`org/${ORG}/accounts/${MEDIA}/avatar/abc.webp`)).toBe(true)
  expect(isLibraryBackupKey(`org/${ORG}/../x`)).toBe(false)
  expect(isLibraryBackupKey('uploads/abc')).toBe(false)
})

const now = new Date('2026-12-01T02:15:00Z')
const at = (iso: string) => new Date(iso)
const key = (name: string) => `org/${ORG}/media/${name}/original.jpg`
const id = (n: number) => `018f0000-0000-7000-8000-00000000010${String(n)}`

test('a new file and a changed one are copied, the same one is not', () => {
  const index = [
    {
      key: key(id(1)),
      size: 10,
      modifiedAt: '2026-11-01T00:00:00.000Z',
      goneAt: null,
      contentType: 'image/jpeg',
    },
    {
      key: key(id(2)),
      size: 20,
      modifiedAt: '2026-11-01T00:00:00.000Z',
      goneAt: null,
      contentType: 'image/jpeg',
    },
  ]
  const plan = libraryPlan(
    index,
    [
      { key: key(id(1)), size: 10, modifiedAt: at('2026-11-01T00:00:00Z') },
      { key: key(id(2)), size: 25, modifiedAt: at('2026-11-30T00:00:00Z') },
      { key: key(id(3)), size: 30, modifiedAt: at('2026-11-30T00:00:00Z') },
      { key: `org/${ORG}/logo/staging/x.png`, size: 1, modifiedAt: now },
    ],
    now,
  )
  expect(plan.copy.map((f) => f.key)).toEqual([key(id(2)), key(id(3))])
  expect(plan.remove).toEqual([])
  expect(plan.next.map((e) => [e.key, e.size])).toEqual([
    [key(id(1)), 10],
    [key(id(2)), 25],
    [key(id(3)), 30],
  ])
})

test('a file taken away stays 30 days in the copy, then goes', () => {
  const day = 24 * 3600_000
  const index = [
    {
      key: key(id(1)),
      size: 10,
      modifiedAt: '2026-10-01T00:00:00.000Z',
      goneAt: null,
      contentType: 'image/jpeg',
    },
    {
      key: key(id(2)),
      size: 10,
      modifiedAt: '2026-10-01T00:00:00.000Z',
      goneAt: new Date(now.getTime() - 29 * day).toISOString(),
      contentType: 'image/jpeg',
    },
    {
      key: key(id(3)),
      size: 10,
      modifiedAt: '2026-10-01T00:00:00.000Z',
      goneAt: new Date(now.getTime() - LIBRARY_GONE_KEEP_MS - 1).toISOString(),
      contentType: 'image/jpeg',
    },
  ]
  const plan = libraryPlan(index, [], now)
  expect(plan.copy).toEqual([])
  expect(plan.remove).toEqual([key(id(3))])
  expect(plan.next).toEqual([{ ...index[0], goneAt: now.toISOString() }, index[1]])
})

test('a file that comes back is copied again', () => {
  const index = [
    {
      key: key(id(1)),
      size: 10,
      modifiedAt: '2026-10-01T00:00:00.000Z',
      goneAt: '2026-11-20T00:00:00.000Z',
      contentType: 'image/jpeg',
    },
  ]
  const plan = libraryPlan(
    index,
    [{ key: key(id(1)), size: 10, modifiedAt: at('2026-10-01T00:00:00Z') }],
    now,
  )
  expect(plan.copy).toHaveLength(1)
  expect(plan.next[0]?.goneAt).toBe(null)
})

test('a restore leaves out the files deleted before the copy of the database', () => {
  const entry = (key: string, goneAt: string | null) => ({
    key,
    size: 1,
    modifiedAt: '2026-11-01T00:00:00.000Z',
    goneAt,
    contentType: 'image/jpeg',
  })
  const index = [
    entry('org/a/there', null),
    // found gone by an earlier run, and by the run of the copy itself (dated with its start)
    entry('org/a/earlier', '2026-11-30T02:10:00.000Z'),
    entry('org/a/same-run', '2026-12-01T02:10:30.000Z'),
    // deleted after the copy: the restored database still points to it
    entry('org/a/later', '2026-12-02T02:10:00.000Z'),
  ]
  const copyAt = new Date('2026-12-01T02:10:00.000Z') // feedway-2026-12-01-0310
  expect(libraryToRestore(index, copyAt).map((e) => e.key)).toEqual(['org/a/there', 'org/a/later'])
  expect(libraryToRestore(index, null).map((e) => e.key)).toEqual(['org/a/there'])
})
