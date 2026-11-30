import { describe, expect, test } from 'vitest'
import { CLIENT_VIEW_MAX_MONTHS, clientPostState, clientViewMonths } from './client-view.js'

describe('the state the client sees (P6)', () => {
  const now = new Date('2026-12-10T12:00:00Z')
  const later = new Date('2026-12-10T12:00:01Z')
  test('«Programmato» while its time is ahead, «In uscita» once gone and not out', () => {
    expect(clientPostState('scheduled', later, now)).toBe('scheduled')
    expect(clientPostState('scheduled', now, now)).toBe('going_out')
    for (const status of ['publishing', 'partial', 'problem', 'failed'] as const)
      expect(clientPostState(status, later, now), status).toBe('going_out')
  })
  test('«Pubblicato» once out everywhere; never the error', () => {
    expect(clientPostState('published', now, now)).toBe('published')
  })
  test('a draft, a paused or a cancelled post has no state for the client', () => {
    for (const status of ['draft', 'paused', 'cancelled'] as const)
      expect(clientPostState(status, later, now), status).toBeNull()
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
