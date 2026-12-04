import { describe, expect, test } from 'vitest'
import {
  INSIGHTS_HISTORY_DAYS,
  dailyHistoryDays,
  insightsReadAllowed,
  nextHistoryDays,
  nextPostFetchAt,
  periodsToRead,
} from './collection.js'

const out = new Date('2026-12-01T10:00:00Z')
const after = (hours: number) => new Date(out.getTime() + hours * 3_600_000)
const hoursTo = (d: Date | null) => (d === null ? null : (d.getTime() - out.getTime()) / 3_600_000)

describe('when a post is read again', () => {
  test('an hour after it went out, then every 6 hours for a week', () => {
    expect(hoursTo(nextPostFetchAt('image', out, after(0)))).toBe(1)
    expect(hoursTo(nextPostFetchAt('image', out, after(1)))).toBe(6)
    expect(hoursTo(nextPostFetchAt('reel', out, after(6)))).toBe(12)
    expect(hoursTo(nextPostFetchAt('carousel', out, after(7 * 24 - 1)))).toBe(7 * 24)
  })

  test('then at 14 and 28 days, then every 30 days up to 2 years, then never', () => {
    expect(hoursTo(nextPostFetchAt('post', out, after(7 * 24)))).toBe(14 * 24)
    expect(hoursTo(nextPostFetchAt('post', out, after(14 * 24)))).toBe(28 * 24)
    expect(hoursTo(nextPostFetchAt('post', out, after(28 * 24)))).toBe(58 * 24)
    expect(hoursTo(nextPostFetchAt('post', out, after(58 * 24 + 1)))).toBe(88 * 24)
    expect(nextPostFetchAt('post', out, after(INSIGHTS_HISTORY_DAYS * 24))).toBeNull()
  })

  test('a story at 20 and 23 hours, before it goes', () => {
    expect(hoursTo(nextPostFetchAt('story', out, after(0)))).toBe(20)
    expect(hoursTo(nextPostFetchAt('story', out, after(20)))).toBe(23)
    expect(nextPostFetchAt('story', out, after(23))).toBeNull()
  })
})

describe('whether the statistics may call Meta now', () => {
  const now = new Date('2026-12-04T05:00:00Z')
  const reading = (over: object, minutesAgo = 5) => ({
    accountPercent: 10,
    appPercent: 10,
    regainMinutes: 0,
    readAt: new Date(now.getTime() - minutesAgo * 60_000),
    ...over,
  })

  test('below half the usage, and with no reading, yes', () => {
    expect(insightsReadAllowed({ account: null, agency: null }, now)).toBe(true)
    expect(
      insightsReadAllowed({ account: reading({ accountPercent: 49 }), agency: null }, now),
    ).toBe(true)
  })

  test('at half the account’s or the app’s usage, or with a wait from Meta, no', () => {
    expect(
      insightsReadAllowed({ account: reading({ accountPercent: 50 }), agency: null }, now),
    ).toBe(false)
    expect(insightsReadAllowed({ account: null, agency: reading({ appPercent: 70 }) }, now)).toBe(
      false,
    )
    expect(insightsReadAllowed({ account: reading({ regainMinutes: 3 }), agency: null }, now)).toBe(
      false,
    )
  })

  test('a reading older than an hour says nothing of now', () => {
    expect(
      insightsReadAllowed({ account: reading({ accountPercent: 95 }, 61), agency: null }, now),
    ).toBe(true)
  })
})

describe('the periods a round reads', () => {
  test('the last 7 and 28 days up to yesterday', () => {
    expect(periodsToRead('2026-12-10')).toEqual([
      { period: 'last_7', fromDay: '2026-12-03', toDay: '2026-12-09' },
      { period: 'last_28', fromDay: '2026-11-12', toDay: '2026-12-09' },
    ])
  })

  test('in the first 3 days of a month, the month just closed too', () => {
    expect(periodsToRead('2026-12-03')).toContainEqual({
      period: 'month',
      fromDay: '2026-11-01',
      toDay: '2026-11-30',
    })
    expect(periodsToRead('2027-01-01')).toContainEqual({
      period: 'month',
      fromDay: '2026-12-01',
      toDay: '2026-12-31',
    })
    expect(periodsToRead('2026-12-04').map((p) => p.period)).not.toContain('month')
  })
})

describe('the history, a piece at a time', () => {
  test('back from a day, never beyond 2 years', () => {
    expect(nextHistoryDays('2026-12-04', '2026-12-01', 30)).toEqual({
      fromDay: '2026-11-01',
      toDay: '2026-11-30',
    })
    expect(nextHistoryDays('2026-12-04', '2024-12-06', 30)).toEqual({
      fromDay: '2024-12-04',
      toDay: '2024-12-05',
    })
    expect(nextHistoryDays('2026-12-04', '2024-12-04', 30)).toBeNull()
  })

  test("an Instagram profile's days go back 90 days, a Page's 2 years (Meta keeps no more)", () => {
    expect(dailyHistoryDays('instagram')).toBe(90)
    expect(dailyHistoryDays('facebook')).toBe(INSIGHTS_HISTORY_DAYS)
    expect(nextHistoryDays('2026-12-04', '2026-09-10', 30, 90)).toEqual({
      fromDay: '2026-09-05',
      toDay: '2026-09-09',
    })
    expect(nextHistoryDays('2026-12-04', '2026-09-05', 30, 90)).toBeNull()
  })
})
