import { expect, test } from 'vitest'
import {
  BACKUP_MISSING_MS,
  backupDue,
  backupFileName,
  backupMissing,
  backupSlot,
  backupState,
  extraCopies,
  rotation,
} from './backup.js'

const ROME = 'Europe/Rome'
const at = (iso: string) => new Date(iso)

test('the backup is due from 03:10 in Rome, once a day', () => {
  // 03:10 in winter is 02:10 UTC
  expect(backupSlot(at('2026-12-01T12:00:00Z'), ROME).toISOString()).toBe(
    '2026-12-01T02:10:00.000Z',
  )
  expect(backupDue(at('2026-12-01T02:09:00Z'), null, ROME)).toBe(false)
  expect(backupDue(at('2026-12-01T02:10:00Z'), null, ROME)).toBe(true)
  expect(backupDue(at('2026-12-01T02:11:00Z'), at('2026-12-01T02:10:05Z'), ROME)).toBe(false)
  // yesterday's run does not count for today
  expect(backupDue(at('2026-12-01T02:11:00Z'), at('2026-11-30T02:10:05Z'), ROME)).toBe(true)
})

test('a run missed at night happens as soon as the service is back', () => {
  expect(backupDue(at('2026-12-01T09:30:00Z'), at('2026-11-30T02:10:00Z'), ROME)).toBe(true)
  // before today's slot, yesterday's missed run is not made up: the next one is at 03:10
  expect(backupDue(at('2026-12-01T01:00:00Z'), at('2026-11-29T02:10:00Z'), ROME)).toBe(false)
})

test('the day of 25 hours (25/10) has one run, not two', () => {
  // 2026-10-25: the clocks go back at 03:00 CEST (01:00 UTC); 03:10 CET is 02:10 UTC
  const slot = backupSlot(at('2026-10-25T12:00:00Z'), ROME)
  expect(slot.toISOString()).toBe('2026-10-25T02:10:00.000Z')
  let last: Date | null = at('2026-10-24T01:10:00Z')
  let runs = 0
  for (
    let ms = at('2026-10-24T22:00:00Z').getTime();
    ms < at('2026-10-25T22:00:00Z').getTime();
    ms += 60_000
  ) {
    const now = new Date(ms)
    if (backupDue(now, last, ROME)) {
      runs += 1
      last = now
    }
  }
  expect(runs).toBe(1)
})

test('the day of 23 hours (28/03) has its run too', () => {
  // 2027-03-28: the clocks go forward at 02:00 CET; 03:10 CEST is 01:10 UTC
  expect(backupSlot(at('2027-03-28T12:00:00Z'), ROME).toISOString()).toBe(
    '2027-03-28T01:10:00.000Z',
  )
  let last: Date | null = at('2027-03-27T02:10:00Z')
  let runs = 0
  for (
    let ms = at('2027-03-27T23:00:00Z').getTime();
    ms < at('2027-03-28T22:00:00Z').getTime();
    ms += 60_000
  ) {
    const now = new Date(ms)
    if (backupDue(now, last, ROME)) {
      runs += 1
      last = now
    }
  }
  expect(runs).toBe(1)
})

test('the file name carries the local date and time, never a client', () => {
  expect(backupFileName(at('2026-12-01T02:10:07Z'), ROME)).toBe('feedway-2026-12-01-0310.dump.age')
  expect(backupFileName(at('2026-07-01T01:10:00Z'), ROME)).toBe('feedway-2026-07-01-0310.dump.age')
})

const name = (date: string, time = '0310') => `feedway-${date}-${time}.dump.age`

function days(from: string, count: number): string[] {
  const start = at(`${from}T12:00:00Z`).getTime()
  return Array.from({ length: count }, (_, i) =>
    name(new Date(start + i * 86_400_000).toISOString().slice(0, 10)),
  )
}

test('rotation keeps 7 daily, 4 weekly and 3 monthly copies', () => {
  const daily = days('2026-10-23', 40)
  const weekly = days('2026-10-25', 40).filter((_, i) => i % 7 === 0)
  const monthly = [
    name('2026-10-01'),
    name('2026-11-01'),
    name('2026-11-01', '0900'),
    name('2026-12-01'),
  ]
  const removed = rotation({ daily, weekly, monthly })
  expect(daily.filter((n) => !removed.daily.includes(n))).toEqual(daily.slice(-7))
  expect(weekly.filter((n) => !removed.weekly.includes(n))).toEqual(weekly.slice(-4))
  expect(monthly.filter((n) => !removed.monthly.includes(n))).toEqual(monthly.slice(-3))
})

test('in a day with more copies only the latest stays among the dailies', () => {
  const daily = [name('2026-12-01'), name('2026-12-01', '1530'), name('2026-11-30')]
  expect(rotation({ daily, weekly: [], monthly: [] }).daily).toEqual([name('2026-12-01')])
})

test('after many failed nights the last good copy is never removed', () => {
  // the last good copy is three weeks old: the dailies are counted, not aged
  const daily = days('2026-11-04', 7)
  expect(rotation({ daily, weekly: [], monthly: [] }).daily).toEqual([])
})

test('rotation never touches a file it does not recognise', () => {
  const daily = [...days('2026-11-01', 10), 'leggimi.txt', 'feedway-x.dump.age']
  const removed = rotation({ daily, weekly: [], monthly: [] }).daily
  expect(removed).toHaveLength(3)
  expect(removed).not.toContain('leggimi.txt')
  expect(removed).not.toContain('feedway-x.dump.age')
})

test('the first good copy of a week (from Sunday) and of a month is kept apart', () => {
  // 2026-11-29 is a Sunday
  expect(
    extraCopies(name('2026-11-29'), {
      weekly: [name('2026-11-22')],
      monthly: [name('2026-11-01')],
    }),
  ).toEqual({
    weekly: true,
    monthly: false,
  })
  // Sunday's run failed: Monday's is the week's copy
  expect(
    extraCopies(name('2026-11-30'), {
      weekly: [name('2026-11-22')],
      monthly: [name('2026-11-01')],
    }),
  ).toEqual({
    weekly: true,
    monthly: false,
  })
  expect(
    extraCopies(name('2026-12-01'), {
      weekly: [name('2026-11-30')],
      monthly: [name('2026-11-01')],
    }),
  ).toEqual({
    weekly: false,
    monthly: true,
  })
})

const ok = (iso: string) => ({ status: 'ok' as const, startedAt: at(iso) })

test('the state of the backup: never, ok, late, failed', () => {
  const now = at('2026-12-03T12:00:00Z')
  expect(backupState({ lastRun: null, lastOkAt: null }, now)).toBe('never')
  expect(
    backupState({ lastRun: ok('2026-12-03T02:10:00Z'), lastOkAt: at('2026-12-03T02:15:00Z') }, now),
  ).toBe('ok')
  expect(
    backupState({ lastRun: ok('2026-12-01T02:10:00Z'), lastOkAt: at('2026-12-01T02:15:00Z') }, now),
  ).toBe('late')
  expect(
    backupState(
      {
        lastRun: { status: 'failed', startedAt: at('2026-12-03T02:10:00Z') },
        lastOkAt: at('2026-12-02T02:15:00Z'),
      },
      now,
    ),
  ).toBe('failed')
  expect(
    backupState(
      { lastRun: { status: 'failed', startedAt: at('2026-12-03T02:10:00Z') }, lastOkAt: null },
      now,
    ),
  ).toBe('failed')
  // a run under way says what the one before said
  expect(
    backupState(
      {
        lastRun: { status: 'running', startedAt: at('2026-12-03T11:59:00Z') },
        lastOkAt: at('2026-12-03T02:15:00Z'),
      },
      now,
    ),
  ).toBe('ok')
})

test('the backup is missing after 26 hours, counted from the installation on a new install', () => {
  const now = at('2026-12-03T12:00:00Z')
  const ago = (ms: number) => new Date(now.getTime() - ms)
  expect(backupMissing({ lastOkAt: ago(BACKUP_MISSING_MS - 1), installedAt: null }, now)).toBe(
    false,
  )
  expect(backupMissing({ lastOkAt: ago(BACKUP_MISSING_MS + 1), installedAt: null }, now)).toBe(true)
  expect(backupMissing({ lastOkAt: null, installedAt: ago(3600_000) }, now)).toBe(false)
  expect(backupMissing({ lastOkAt: null, installedAt: ago(BACKUP_MISSING_MS + 1) }, now)).toBe(true)
  // nothing to compare with
  expect(backupMissing({ lastOkAt: null, installedAt: null }, now)).toBe(false)
  // an old good run before a new installation (a restored database): from the installation
  expect(backupMissing({ lastOkAt: ago(40 * 3600_000), installedAt: ago(3600_000) }, now)).toBe(
    false,
  )
})
