import { describe, expect, test } from 'vitest'
import {
  CLIENT_VIEW_MAX_MONTHS,
  PLAN_PRINT_MAX_MONTHS,
  CLIENT_NOT_OUT_SHOWN_FOR_MS,
  clientPostState,
  clientViewMonths,
  clientViewToday,
  planPrintMonths,
} from './client-view.js'

describe('the state the client sees (P6)', () => {
  const now = new Date('2026-12-10T12:00:00Z')
  const later = new Date('2026-12-10T12:00:01Z')
  test('«Programmato» while its time is ahead, «In uscita» once gone and not out', () => {
    expect(clientPostState('scheduled', later, now)).toBe('scheduled')
    expect(clientPostState('scheduled', now, now)).toBe('going_out')
    for (const status of ['publishing', 'partial', 'problem', 'failed'] as const)
      expect(clientPostState(status, later, now), status).toBe('going_out')
  })
  test('a post not out leaves the link a day after its time, never as an error (punto 8)', () => {
    expect(CLIENT_NOT_OUT_SHOWN_FOR_MS).toBe(24 * 60 * 60 * 1000)
    const time = new Date('2026-12-09T12:00:00Z')
    const almost = new Date('2026-12-10T11:59:59Z')
    const day = new Date('2026-12-10T12:00:00Z')
    for (const status of ['scheduled', 'publishing', 'failed'] as const) {
      expect(clientPostState(status, time, almost), status).toBe('going_out')
      expect(clientPostState(status, time, day), status).toBeNull()
    }
    // what is out stays, however old: also a post out on some accounts only
    const months = new Date('2027-03-01T00:00:00Z')
    expect(clientPostState('published', time, months)).toBe('published')
    for (const status of ['partial', 'problem'] as const)
      expect(clientPostState(status, time, months), status).toBe('going_out')
  })
  test('«Pubblicato» once out everywhere; never the error', () => {
    expect(clientPostState('published', now, now)).toBe('published')
  })
  test('a draft, a paused or a cancelled post has no state for the client', () => {
    for (const status of ['draft', 'paused', 'cancelled'] as const)
      expect(clientPostState(status, later, now), status).toBeNull()
  })
})

describe('«da oggi» at midnight in Rome (Review Focus 5)', () => {
  // winter: Rome is UTC+1, so its midnight is 23:00Z of the day before
  test('the agency’s day turns at 23:00Z, not at midnight UTC', () => {
    expect(clientViewToday(new Date('2026-12-10T22:59:59Z'), 'Europe/Rome')).toBe('2026-12-10')
    expect(clientViewToday(new Date('2026-12-10T23:00:00Z'), 'Europe/Rome')).toBe('2026-12-11')
  })
  test('on the last evening of the month the link moves to the next three months at 00:00', () => {
    const at = (iso: string) =>
      clientViewMonths(clientViewToday(new Date(iso), 'Europe/Rome'), null).map((m) => m.month)
    expect(at('2026-12-31T22:59:00Z')).toEqual(['2026-12', '2027-01', '2027-02'])
    expect(at('2026-12-31T23:00:00Z')).toEqual(['2027-01', '2027-02', '2027-03'])
  })
  test('summer: Rome is UTC+2, the day turns at 22:00Z', () => {
    expect(clientViewToday(new Date('2027-07-10T21:59:59Z'), 'Europe/Rome')).toBe('2027-07-10')
    expect(clientViewToday(new Date('2027-07-10T22:00:00Z'), 'Europe/Rome')).toBe('2027-07-11')
  })
})

describe('the months of the link (Scelta 5)', () => {
  test('the whole current month and the next ones, 3 at most', () => {
    expect(CLIENT_VIEW_MAX_MONTHS).toBe(3)
    expect(clientViewMonths('2026-12-10', null)).toEqual([
      { month: '2026-12', from: '2026-12-01', to: '2026-12-31' },
      { month: '2027-01', from: '2027-01-01', to: '2027-01-31' },
      { month: '2027-02', from: '2027-02-01', to: '2027-02-28' },
    ])
  })
  test('«solo i prossimi N giorni» stops on the last of them, today counted', () => {
    expect(clientViewMonths('2026-12-10', 30)).toEqual([
      { month: '2026-12', from: '2026-12-01', to: '2026-12-31' },
      { month: '2027-01', from: '2027-01-01', to: '2027-01-08' },
    ])
    // never past the third month, whatever the days
    expect(clientViewMonths('2026-12-31', 90).map((m) => m.month)).toEqual([
      '2026-12',
      '2027-01',
      '2027-02',
    ])
  })
  test('the last day of a month with 30 days is still in it', () => {
    expect(clientViewMonths('2026-11-01', 30)).toEqual([
      { month: '2026-11', from: '2026-11-01', to: '2026-11-30' },
    ])
  })
})

describe("the months of the plan's print (Scelta 10)", () => {
  test('the month shown, whole, and the next five, across the year', () => {
    expect(PLAN_PRINT_MAX_MONTHS).toBe(6)
    const months = planPrintMonths('2026-11')
    expect(months.map((m) => m.month)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
      '2027-03',
      '2027-04',
    ])
    expect(months[0]).toEqual({ month: '2026-11', from: '2026-11-01', to: '2026-11-30' })
    expect(months[3]).toEqual({ month: '2027-02', from: '2027-02-01', to: '2027-02-28' })
  })
  test('a leap February ends on the 29th', () => {
    expect(planPrintMonths('2028-02')[0]).toEqual({
      month: '2028-02',
      from: '2028-02-01',
      to: '2028-02-29',
    })
  })
})
