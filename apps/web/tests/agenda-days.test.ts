import { describe, expect, test } from 'vitest'
import { dayStart, sameDay } from '../app/utils/agenda-days.ts'

describe('days in a zone', () => {
  // Thursday 19 November 2026, 23:30 in Rome (22:30 UTC)
  const late = new Date('2026-11-19T22:30:00Z')

  test('midnight of the day in the zone, days later', () => {
    expect(dayStart(late, 0, 'Europe/Rome').toISOString()).toBe('2026-11-18T23:00:00.000Z')
    expect(dayStart(late, 7, 'Europe/Rome').toISOString()).toBe('2026-11-25T23:00:00.000Z')
    expect(dayStart(late, 0, 'Asia/Tokyo').toISOString()).toBe('2026-11-19T15:00:00.000Z')
  })

  test('a day with the change of hour is 25 hours long', () => {
    const at = new Date('2026-10-24T12:00:00Z')
    const start = dayStart(at, 1, 'Europe/Rome')
    expect(start.toISOString()).toBe('2026-10-24T22:00:00.000Z')
    expect(dayStart(at, 2, 'Europe/Rome').getTime() - start.getTime()).toBe(25 * 3_600_000)
  })

  test('the same day depends on the zone', () => {
    const next = new Date('2026-11-20T00:30:00Z')
    expect(sameDay(late, next, 'Europe/Rome')).toBe(false)
    expect(sameDay(late, next, 'UTC')).toBe(false)
    expect(sameDay(late, next, 'Asia/Tokyo')).toBe(true)
  })
})
