import { expect, test } from 'vitest'
import {
  diskAlarm,
  diskLevel,
  diskUsageOfStatfs,
  diskUsedRatio,
  nextLocalTime,
  restoreCheckState,
  sameDisk,
} from './status.js'

const GB = 1024 ** 3
const disk = (usedPercent: number) => ({
  totalBytes: 100 * GB,
  freeBytes: (100 - usedPercent) * GB,
})
const at = (iso: string) => new Date(iso)
const DAY = 86_400_000

test('the disk bar is grey under 80%, amber from 80%, red from 90%', () => {
  expect(diskLevel(disk(79.9))).toBe('ok')
  expect(diskLevel(disk(80))).toBe('warning')
  expect(diskLevel(disk(89.9))).toBe('warning')
  expect(diskLevel(disk(90))).toBe('danger')
  expect(diskLevel(disk(100))).toBe('danger')
})

test('the disk is measured as df does: the blocks kept for root are not space of ours', () => {
  // 103 GB of blocks, 5% kept for root, 69 GB free for the app (the prova of 0.17.0: df 29%)
  const block = 4096
  const blocks = Math.round((103 * GB) / block)
  const bavail = Math.round((69 * GB) / block)
  const bfree = bavail + Math.round(blocks * 0.05)
  const usage = diskUsageOfStatfs({ bsize: block, blocks, bfree, bavail })
  expect(usage.freeBytes).toBe(bavail * block)
  const df = Math.ceil(((blocks - bfree) / (blocks - bfree + bavail)) * 100)
  expect(Math.ceil(diskUsedRatio(usage) * 100)).toBe(df)
})

test('a disk that reports no size counts as empty', () => {
  expect(diskUsedRatio({ totalBytes: 0, freeBytes: 0 })).toBe(0)
  expect(diskLevel({ totalBytes: 0, freeBytes: 0 })).toBe('ok')
})

test('the alarm says low once past 90% and ok once back under 85%', () => {
  expect(diskAlarm(disk(89), false)).toBeNull()
  expect(diskAlarm(disk(90), false)).toBe('low')
  // already told: between 85 and 100 nothing new
  expect(diskAlarm(disk(91), true)).toBeNull()
  expect(diskAlarm(disk(89), true)).toBeNull()
  expect(diskAlarm(disk(85), true)).toBeNull()
  expect(diskAlarm(disk(84.9), true)).toBe('ok')
  // back to normal and never told: nothing
  expect(diskAlarm(disk(50), false)).toBeNull()
})

test('two measures of the same size are the same disk', () => {
  expect(sameDisk(disk(40), disk(60))).toBe(true)
  expect(sameDisk(disk(40), { totalBytes: 200 * GB, freeBytes: GB })).toBe(false)
})

test('the monthly restore test is reminded after 35 days', () => {
  const now = at('2026-12-02T10:00:00Z')
  const installedAt = at('2026-12-01T00:00:00Z')
  const checked = (daysAgo: number, ok = true) => ({
    last: { checkedAt: new Date(now.getTime() - daysAgo * DAY), ok },
    installedAt,
  })
  expect(restoreCheckState(checked(34), now)).toBe('ok')
  expect(restoreCheckState(checked(36), now)).toBe('due')
  expect(restoreCheckState(checked(2, false), now)).toBe('failed')
  // never made: not nagging the first month, then due
  expect(restoreCheckState({ last: null, installedAt }, now)).toBe('never')
  expect(
    restoreCheckState({ last: null, installedAt: new Date(now.getTime() - 36 * DAY) }, now),
  ).toBe('due')
  expect(restoreCheckState({ last: null, installedAt: null }, now)).toBe('never')
})

test('the next local time is today when still to come, else tomorrow', () => {
  const ROME = 'Europe/Rome'
  // 03:10 in Rome in winter is 02:10 UTC
  expect(nextLocalTime(at('2026-12-02T01:00:00Z'), '03:10', ROME).toISOString()).toBe(
    '2026-12-02T02:10:00.000Z',
  )
  expect(nextLocalTime(at('2026-12-02T02:10:00Z'), '03:10', ROME).toISOString()).toBe(
    '2026-12-03T02:10:00.000Z',
  )
  // across the change of 25/10: 04:15 CEST on the 24th, 04:15 CET on the 25th
  expect(nextLocalTime(at('2026-10-24T10:00:00Z'), '04:15', ROME).toISOString()).toBe(
    '2026-10-25T03:15:00.000Z',
  )
  // and of 28/03
  expect(nextLocalTime(at('2027-03-27T10:00:00Z'), '04:15', ROME).toISOString()).toBe(
    '2027-03-28T02:15:00.000Z',
  )
})
