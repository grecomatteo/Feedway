import { addDays, daysBetween, isLocalDate, type LocalDate } from '../calendar/dates.js'

// The periods of the statistics (plan 12b, scelta 1): 7, 28 and 90 days, this month, the month
// before, this year, or any «from… to…» from the first day collected. Days are the agency's
// (`YYYY-MM-DD`, both ends included). The comparison is always the period of the same length just
// before (tavole S0, scelta 3).

export const INSIGHTS_VIEW_PERIODS = [
  'last_7',
  'last_28',
  'last_90',
  'this_month',
  'last_month',
  'this_year',
  'custom',
] as const
export type InsightsViewPeriod = (typeof INSIGHTS_VIEW_PERIODS)[number]

/** Days `from`–`to` of the agency, both included. */
export interface DaySpan {
  from: LocalDate
  to: LocalDate
}

/** The longest period shown or exported: two years, as long as Meta keeps a post's numbers. */
export const INSIGHTS_MAX_RANGE_DAYS = 732

/** How many days in the span, both ends included. */
export const spanDays = (span: DaySpan): number => daysBetween(span.from, span.to)

/** Every day of the span, in order. */
export function eachDay(span: DaySpan): LocalDate[] {
  const out: LocalDate[] = []
  for (let d = span.from; d <= span.to; d = addDays(d, 1)) out.push(d)
  return out
}

/** The period of the same length that ends the day before. */
export function previousPeriod(span: DaySpan): DaySpan {
  const n = spanDays(span)
  return { from: addDays(span.from, -n), to: addDays(span.from, -1) }
}

/**
 * The days of a period seen on `today` (the agency's day). The «last N days» end yesterday: today
 * has no numbers yet (Meta gives them with up to 48 hours of delay). This month and this year end
 * yesterday too, or today on their first day.
 */
export function resolvePeriod(kind: Exclude<InsightsViewPeriod, 'custom'>, today: string): DaySpan {
  const yesterday = addDays(today, -1)
  const [y, m] = today.split('-') as [string, string, string]
  const last = (n: number) => ({ from: addDays(today, -n), to: yesterday })
  switch (kind) {
    case 'last_7':
      return last(7)
    case 'last_28':
      return last(28)
    case 'last_90':
      return last(90)
    case 'this_month': {
      const from = `${y}-${m}-01`
      return { from, to: yesterday < from ? from : yesterday }
    }
    case 'last_month': {
      const first = `${y}-${m}-01`
      const to = addDays(first, -1)
      return { from: `${to.slice(0, 7)}-01`, to }
    }
    case 'this_year': {
      const from = `${y}-01-01`
      return { from, to: yesterday < from ? from : yesterday }
    }
  }
}

/**
 * The longest range Meta totals at once (not verified, S1): a profile's, a Page's. A longer
 * period keeps reach «not available» (scelta 12) and is never asked.
 */
export const INSIGHTS_TOTALS_MAX_DAYS = { instagram: 30, facebook: 93 } as const

/** Why a «from… to…» is refused, or null when it can be shown. */
export function customRangeProblem(
  range: { from: unknown; to: unknown },
  today: string,
): 'invalid' | 'reversed' | 'future' | 'too_long' | null {
  if (!isLocalDate(range.from) || !isLocalDate(range.to)) return 'invalid'
  if (range.from > range.to) return 'reversed'
  if (range.to > today) return 'future'
  if (spanDays({ from: range.from, to: range.to }) > INSIGHTS_MAX_RANGE_DAYS) return 'too_long'
  return null
}
