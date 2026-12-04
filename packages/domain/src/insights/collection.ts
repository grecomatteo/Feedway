import { addDays, daysBetween, type LocalDate } from '../calendar/dates.js'
import type { UsageReading } from '../publishing/slow-down.js'
import type { InsightsPlatform } from './metrics.js'

// How Feedway collects the statistics (plan 12b, scelte 7–10, D-150; Matteo 4/12: «ogni 6 ore,
// e conserviamo tutto»). Pure rules: the jobs ask them when to read and how much.

/** The rounds of the accounts, at these hours of Rome: followers, the last days, the periods. */
export const INSIGHTS_COLLECT_HOURS = [5, 11, 17, 23] as const
/** Meta corrects a day's numbers for up to 48 hours: every round reads these days again. */
export const INSIGHTS_REREAD_DAYS = 3
/** How far back the first round reads (Meta keeps a post's numbers 2 years). */
export const INSIGHTS_HISTORY_DAYS = 730
/**
 * How far back an Instagram profile's days go: Meta keeps an account's metrics 90 days («User
 * Metrics data is stored for up to 90 days»). Asking older days would end in an error or in
 * zeros that are not true (review of the 0.19.0, point 2).
 */
export const INSIGHTS_IG_DAILY_HISTORY_DAYS = 90

/** How far back the daily history of an account goes: 90 days for Instagram, 2 years for a Page. */
export function dailyHistoryDays(platform: InsightsPlatform): number {
  return platform === 'instagram' ? INSIGHTS_IG_DAILY_HISTORY_DAYS : INSIGHTS_HISTORY_DAYS
}

/** The calls the history may make for one account in one day, over the nights that follow. */
export const INSIGHTS_HISTORY_CALLS_PER_DAY = 150
/** No reading above this usage of the account or the app: publishing waits at 80%. */
export const INSIGHTS_USAGE_LIMIT_PERCENT = 50
/** A reading of the usage older than this says nothing of now (Meta's window is an hour). */
export const INSIGHTS_USAGE_MEMORY_MINUTES = 60
/** «Aggiorna ora» of an account or a post: at most once in this time (Matteo, 4/12). */
export const INSIGHTS_REFRESH_EVERY_MINUTES = 5

/** What a post of the statistics is: `post` is a Page's post of any kind. */
export const INSIGHTS_MEDIA_KINDS = ['image', 'video', 'carousel', 'reel', 'story', 'post'] as const
export type InsightsMediaKindName = (typeof INSIGHTS_MEDIA_KINDS)[number]

/** The periods whose totals Meta gives and Feedway keeps (reach is never a sum of days). */
export const INSIGHTS_PERIODS = ['last_7', 'last_28', 'month', 'custom'] as const
export type InsightsPeriod = (typeof INSIGHTS_PERIODS)[number]

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/**
 * When a post's numbers are read next, or null when no more (plan 12b scelta 8, Matteo 4/12):
 * an hour after it went out, then every 6 hours for its first week, at 14 and 28 days, then every
 * 30 days while Meta keeps them (2 years). A story: at 20 and 23 hours, before it goes.
 */
export function nextPostFetchAt(
  kind: InsightsMediaKindName,
  publishedAt: Date,
  now: Date,
): Date | null {
  const at = (ms: number) => new Date(publishedAt.getTime() + ms)
  const age = now.getTime() - publishedAt.getTime()
  if (kind === 'story') {
    for (const h of [20, 23]) if (age < h * HOUR_MS) return at(h * HOUR_MS)
    return null
  }
  if (age < HOUR_MS) return at(HOUR_MS)
  const week = 7 * DAY_MS
  if (age < week) return at(Math.min(week, (Math.floor(age / (6 * HOUR_MS)) + 1) * 6 * HOUR_MS))
  for (const d of [14, 28]) if (age < d * DAY_MS) return at(d * DAY_MS)
  const step = 30 * DAY_MS
  const next = 28 * DAY_MS + (Math.floor((age - 28 * DAY_MS) / step) + 1) * step
  return next <= INSIGHTS_HISTORY_DAYS * DAY_MS ? at(next) : null
}

/**
 * Whether the statistics may call the platform now: never with the account's usage, or the
 * app's, at 50% or more in the last hour, so publishing (which waits at 80%) always comes first.
 */
export function insightsReadAllowed(
  readings: { account: UsageReading | null; agency: UsageReading | null },
  now: Date,
): boolean {
  const recent = (r: UsageReading | null) =>
    r !== null && now.getTime() - r.readAt.getTime() < INSIGHTS_USAGE_MEMORY_MINUTES * 60_000
  const high = (p: number | null) => p !== null && p >= INSIGHTS_USAGE_LIMIT_PERCENT
  const { account, agency } = readings
  if (recent(account) && account !== null) {
    if (high(account.accountPercent) || high(account.appPercent)) return false
    if (account.regainMinutes > 0) return false
  }
  if (recent(agency) && agency !== null && high(agency.appPercent)) return false
  return true
}

/**
 * The periods a round reads (scelta 7), in the agency's days: the last 7 and 28 days up to
 * yesterday, and in the first 3 days of a month the month just closed (Meta corrects it for 48
 * hours).
 */
export function periodsToRead(
  today: LocalDate,
): { period: Exclude<InsightsPeriod, 'custom'>; fromDay: LocalDate; toDay: LocalDate }[] {
  const yesterday = addDays(today, -1)
  const periods: ReturnType<typeof periodsToRead> = [
    { period: 'last_7', fromDay: addDays(yesterday, -6), toDay: yesterday },
    { period: 'last_28', fromDay: addDays(yesterday, -27), toDay: yesterday },
  ]
  const day = Number(today.slice(8, 10))
  if (day <= INSIGHTS_REREAD_DAYS) {
    const lastOfMonth = addDays(`${today.slice(0, 7)}-01`, -1)
    periods.push({ period: 'month', fromDay: `${lastOfMonth.slice(0, 7)}-01`, toDay: lastOfMonth })
  }
  return periods
}

/**
 * The next piece of the daily history to read, going back from `before` (excluded), at most
 * `days` days, never more than `historyDays` before today; null when the history is complete.
 */
export function nextHistoryDays(
  today: LocalDate,
  before: LocalDate,
  days: number,
  historyDays: number = INSIGHTS_HISTORY_DAYS,
): { fromDay: LocalDate; toDay: LocalDate } | null {
  const first = addDays(today, -historyDays)
  const toDay = addDays(before, -1)
  if (daysBetween(first, toDay) < 1) return null
  const fromDay = addDays(toDay, -(days - 1))
  return { fromDay: daysBetween(first, fromDay) < 1 ? first : fromDay, toDay }
}

/** The agency's note of a client's report (scelta 5): plain text, never in the client's link. */
export const INSIGHTS_REPORT_NOTE_MAX_LENGTH = 1000
