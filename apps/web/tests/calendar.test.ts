import { describe, expect, it, test } from 'vitest'
import {
  cardLook,
  listGroupOf,
  periodLabel,
  periodOf,
  phoneHint,
  postsByDay,
  shiftDate,
  shownInDay,
} from '../app/utils/calendar.ts'

describe('periodOf', () => {
  it('gives the 42 days of the month grid, from the Monday before the 1st', () => {
    const p = periodOf('month', '2026-11-19')
    expect(p.days).toHaveLength(42)
    expect(p.from).toBe('2026-10-26')
    expect(p.to).toBe('2026-12-06')
  })

  it('gives February 2027 from Monday 1st', () => {
    expect(periodOf('month', '2027-02-14').from).toBe('2027-02-01')
  })

  it('gives the week from Monday to Sunday, across a change of hour', () => {
    const p = periodOf('week', '2026-10-25')
    expect(p.days).toEqual([
      '2026-10-19',
      '2026-10-20',
      '2026-10-21',
      '2026-10-22',
      '2026-10-23',
      '2026-10-24',
      '2026-10-25',
    ])
  })

  it('gives the list 42 days from the day, the size of a page', () => {
    const p = periodOf('list', '2026-11-19')
    expect(p.days).toHaveLength(42)
    expect(p.from).toBe('2026-11-19')
    expect(p.to).toBe('2026-12-30')
  })
})

describe('shiftDate', () => {
  it('moves a month to the 1st of the next or previous one, across the year', () => {
    expect(shiftDate('month', '2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDate('month', '2026-03-31', -1)).toBe('2026-02-01')
  })

  it('moves a week by seven days', () => {
    expect(shiftDate('week', '2026-11-19', 1)).toBe('2026-11-26')
    expect(shiftDate('week', '2026-11-19', -1)).toBe('2026-11-12')
  })

  it('moves the list by a page of 42 days', () => {
    expect(shiftDate('list', '2026-11-19', 1)).toBe('2026-12-31')
    expect(shiftDate('list', '2026-11-19', -1)).toBe('2026-10-08')
  })
})

describe('periodLabel', () => {
  it('names the month with a capital', () => {
    expect(periodLabel('month', '2026-11-19')).toBe('Novembre 2026')
  })

  it('names a week inside a month, across two months and across two years', () => {
    expect(periodLabel('week', '2026-11-19')).toBe('16–22 novembre 2026')
    expect(periodLabel('week', '2026-12-02')).toBe('30 nov – 6 dic 2026')
    expect(periodLabel('week', '2026-12-30')).toBe('28 dic 2026 – 3 gen 2027')
  })

  it('names the days of the list from the first to the last', () => {
    expect(periodLabel('list', '2026-11-19')).toBe('19 nov – 30 dic 2026')
    expect(periodLabel('list', '2026-12-01')).toBe('1 dic 2026 – 11 gen 2027')
  })
})

describe('listGroupOf', () => {
  // today is Thursday 19 November 2026: its week goes from Monday 16 to Sunday 22
  const today = '2026-11-19'
  it('names the days ahead: today, tomorrow, the rest of the week, then later', () => {
    expect(listGroupOf('2026-11-19', today)).toBe('today')
    expect(listGroupOf('2026-11-20', today)).toBe('tomorrow')
    expect(listGroupOf('2026-11-22', today)).toBe('thisWeek')
    expect(listGroupOf('2026-11-23', today)).toBe('later')
  })

  it('names the days behind: yesterday, earlier this week, then before', () => {
    expect(listGroupOf('2026-11-18', today)).toBe('yesterday')
    expect(listGroupOf('2026-11-16', today)).toBe('earlierThisWeek')
    expect(listGroupOf('2026-11-15', today)).toBe('before')
  })

  it('keeps tomorrow on a Sunday, the next week starting the day after', () => {
    expect(listGroupOf('2026-11-23', '2026-11-22')).toBe('tomorrow')
    expect(listGroupOf('2026-11-21', '2026-11-22')).toBe('yesterday')
  })
})

describe('postsByDay', () => {
  const post = (id: string, localDate: string | null, localTime: string | null) => ({
    id,
    localDate,
    localTime,
  })

  it('puts each post on its day by time, the drafts without a time last', () => {
    const days = postsByDay([
      post('a', '2026-11-19', '18:00'),
      post('b', '2026-11-19', null),
      post('c', '2026-11-19', '09:30'),
      post('d', '2026-11-20', '08:00'),
      post('e', null, null),
    ])
    expect(days.get('2026-11-19')?.map((p) => p.id)).toEqual(['c', 'a', 'b'])
    expect(days.get('2026-11-20')?.map((p) => p.id)).toEqual(['d'])
    expect([...days.keys()]).toHaveLength(2)
  })

  it('keeps the order of the server for the same time', () => {
    const days = postsByDay([post('x', '2026-11-19', '18:00'), post('y', '2026-11-19', '18:00')])
    expect(days.get('2026-11-19')?.map((p) => p.id)).toEqual(['x', 'y'])
  })
})

describe('shownInDay', () => {
  it('shows every card that fits', () => {
    expect(shownInDay(4, 4)).toEqual({ shown: 4, more: 0 })
  })

  it('never hides one card behind «+1»: one less and «+N»', () => {
    expect(shownInDay(5, 4)).toEqual({ shown: 3, more: 2 })
    expect(shownInDay(12, 4)).toEqual({ shown: 3, more: 9 })
  })
})

describe('cardLook', () => {
  const post = (status: string, tone: string) =>
    ({ kind: 'post', status, tone }) as Parameters<typeof cardLook>[0]

  it('says the state only where it asks to be looked at', () => {
    expect(cardLook(post('failed', 'danger'))).toBe('alert')
    expect(cardLook(post('paused', 'warning'))).toBe('alert')
    expect(cardLook(post('draft', 'neutral'))).toBe('draft')
    expect(cardLook(post('published', 'success'))).toBe('done')
    expect(cardLook(post('scheduled', 'info'))).toBe('normal')
  })

  it('draws a content of the plan dashed, whatever its state', () => {
    expect(cardLook({ kind: 'plan', status: null, tone: 'danger' })).toBe('plan')
  })
})

describe('phoneHint', () => {
  const pixel =
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
  const iphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
  const mac =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'

  test("the browser's own hint first", () => {
    expect(phoneHint('?1', mac)).toBe(true)
    expect(phoneHint('?0', pixel)).toBe(false)
  })
  test('else the user agent', () => {
    expect(phoneHint(undefined, pixel)).toBe(true)
    expect(phoneHint(undefined, iphone)).toBe(true)
    expect(phoneHint(undefined, mac)).toBe(false)
    expect(phoneHint(undefined, undefined)).toBe(false)
  })
})
