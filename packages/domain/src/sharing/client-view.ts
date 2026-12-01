import { addDays, type LocalDate, type LocalMonth } from '../calendar/dates.js'
import type { PublishingPostStatus } from '../publishing/post-status.js'
import { instantToZoned } from '../time/zoned.js'
import type { ShareNextDays } from './share-link.js'

// What the client sees through the link (spec §11.10, plan 10 Task 5): the posts from
// «scheduled» on with three states of their own, and the months to show.

/**
 * The states of the posts the link shows: from «scheduled» on (§11.10). A draft, a paused and a
 * cancelled post are never there; a failed one is, as «In uscita» (P6, Scelta 4).
 */
export const CLIENT_POST_STATUSES = [
  'scheduled',
  'publishing',
  'partial',
  'problem',
  'failed',
  'published',
] as const satisfies readonly PublishingPostStatus[]

/** «Programmato», «In uscita», «Pubblicato»: never an error (P6). */
export type ClientPostState = 'scheduled' | 'going_out' | 'published'

/**
 * How long a post not out anywhere stays «In uscita» after its time; then the link no longer
 * shows it, so it never promises what will not come (revisione di fine tappa 10, punto 8, option
 * b). A post out on some accounts (`partial`, `problem`) stays. `null` keeps it for good (option a).
 */
export const CLIENT_NOT_OUT_SHOWN_FOR_MS: number | null = 24 * 60 * 60 * 1000

/** Not out on any account yet: what the cut-off above applies to. */
const NOT_OUT_ANYWHERE: ReadonlySet<PublishingPostStatus> = new Set([
  'scheduled',
  'publishing',
  'failed',
])

export function clientPostState(
  status: PublishingPostStatus,
  scheduledAt: Date,
  now: Date,
): ClientPostState | null {
  if (!(CLIENT_POST_STATUSES as readonly string[]).includes(status)) return null
  if (status === 'published') return 'published'
  if (status === 'scheduled' && scheduledAt.getTime() > now.getTime()) return 'scheduled'
  if (
    CLIENT_NOT_OUT_SHOWN_FOR_MS !== null &&
    NOT_OUT_ANYWHERE.has(status) &&
    now.getTime() - scheduledAt.getTime() >= CLIENT_NOT_OUT_SHOWN_FOR_MS
  )
    return null
  return 'going_out'
}

/** The agency's day at `now`: where «da oggi» starts for the link and its print (§11.10). */
export function clientViewToday(now: Date, timeZone: string): LocalDate {
  return instantToZoned(now, timeZone).localDate
}

/** The months a link shows at most (Matteo, 30/11). */
export const CLIENT_VIEW_MAX_MONTHS = 3

export interface ClientViewMonthRange {
  month: LocalMonth
  /** the first day shown: the 1st, past days of the current month included */
  from: LocalDate
  /** the last day shown: the month's last, or the last of «solo i prossimi N giorni» */
  to: LocalDate
}

const monthOf = (date: LocalDate): LocalMonth => date.slice(0, 7)

/**
 * The months a link may show from `today` (the agency's day): the current one whole, then the
 * next ones, at most 3, or up to the last of the next `nextDays` days (today is the first).
 * Which of the later months have something to show is for the read to say.
 */
export function clientViewMonths(
  today: LocalDate,
  nextDays: ShareNextDays | null,
): ClientViewMonthRange[] {
  const last = nextDays === null ? null : addDays(today, nextDays - 1)
  const months: ClientViewMonthRange[] = []
  let first = `${monthOf(today)}-01`
  while (months.length < CLIENT_VIEW_MAX_MONTHS && (last === null || first <= last)) {
    const next = `${monthOf(addDays(first, 31))}-01`
    const end = addDays(next, -1)
    months.push({
      month: monthOf(first),
      from: first,
      to: last !== null && last < end ? last : end,
    })
    first = next
  }
  return months
}

/** The months a print of the editorial plan holds at most (plan 10 Scelta 10). */
export const PLAN_PRINT_MAX_MONTHS = 6

/**
 * The months a print of the plan may hold from the month shown in the panel: that one whole and
 * the next ones, 6 at most. Which of the later months have something to print is for the read
 * to say; the month shown is printed even when empty.
 */
export function planPrintMonths(first: LocalMonth): ClientViewMonthRange[] {
  const months: ClientViewMonthRange[] = []
  let start = `${first}-01`
  while (months.length < PLAN_PRINT_MAX_MONTHS) {
    const next = `${monthOf(addDays(start, 31))}-01`
    months.push({ month: monthOf(start), from: start, to: addDays(next, -1) })
    start = next
  }
  return months
}
