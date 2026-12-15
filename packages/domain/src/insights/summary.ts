import type { LocalDate } from '../calendar/dates.js'
import { eachDay, type DaySpan } from './period.js'
import {
  INTERACTION_KINDS,
  dailyNumber,
  hasDailyNumber,
  periodReach,
  postNumbers,
  type AccountNumber,
  type DailyNumber,
  type InsightsPlatform,
  type InteractionKind,
  type MetricsRecord,
  type PostNumber,
} from './metrics.js'

// The numbers of the statistics' page, the report and the client's link (plan 12b, Task S3), from
// the rows Feedway keeps: one function for all three, so the same period gives the same numbers
// everywhere (Review Focus 1). Reach is Meta's total of the period, never a sum.

/** A day of an account as `account_stats_daily` keeps it. */
export interface StoredDay {
  day: LocalDate
  followers: number | null
  metrics: MetricsRecord
}

/** A post as `post_stats` keeps it. */
export interface StoredPost {
  id: string
  accountId: string
  mediaType: string
  publishedAt: Date | null
  metrics: MetricsRecord
}

/**
 * The change against the period before: a percentage, a count (the followers gained), or the
 * number before when it is too small for a percentage to mean anything (`previous`).
 */
export type Change = { kind: 'percent' | 'count' | 'previous'; value: number } | null

/**
 * Under this number before, the change shows «prima: N» instead of a percentage (review of the
 * 0.19.0, 2.2.6: +41.600% from 5 to 2.085 tells nothing).
 */
export const INSIGHTS_PERCENT_MIN_PREVIOUS = 50

export interface NumberWithChange {
  /** null: Meta did not give it for this period («non disponibile»). */
  value: number | null
  previous: number | null
  change: Change
}

/** The change in percent, rounded; from a small number, that number; none without both. */
export function percentChange(value: number | null, previous: number | null): Change {
  if (value === null || previous === null) return null
  // nothing then, nothing now: no change to show
  if (value === 0 && previous === 0) return null
  if (previous < INSIGHTS_PERCENT_MIN_PREVIOUS) return { kind: 'previous', value: previous }
  return { kind: 'percent', value: Math.round(((value - previous) / previous) * 100) }
}

const withChange = (value: number | null, previous: number | null): NumberWithChange => ({
  value,
  previous,
  change: percentChange(value, previous),
})

/** The sum over the days that have it; null when no day has it. */
export function sumDays(
  platform: InsightsPlatform,
  key: DailyNumber,
  days: readonly StoredDay[],
): number | null {
  if (!hasDailyNumber(platform, key)) return null
  let sum: number | null = null
  for (const d of days) {
    const v = dailyNumber(platform, key, d.metrics)
    if (v !== null) sum = (sum ?? 0) + v
  }
  return sum
}

/** The followers of each day of the span, the last reading of that day; null: none that day. */
export function followerSeries(span: DaySpan, days: readonly StoredDay[]): (number | null)[] {
  const byDay = new Map(days.map((d) => [d.day, d.followers]))
  return eachDay(span).map((d) => byDay.get(d) ?? null)
}

const lastOf = (values: readonly (number | null)[]): number | null => {
  for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return values[i] ?? null
  return null
}
const firstOf = (values: readonly (number | null)[]): number | null =>
  values.find((v) => v !== null) ?? null

/** The posts published in the span (`publishedAt` in the agency's days), stories apart. */
export function postsIn<T extends StoredPost>(
  posts: readonly T[],
  span: DaySpan,
  dayOf: (instant: Date) => LocalDate,
): T[] {
  return posts.filter((p) => {
    if (p.publishedAt === null) return false
    const day = dayOf(p.publishedAt)
    return day >= span.from && day <= span.to
  })
}

export interface AccountInput {
  platform: InsightsPlatform
  span: DaySpan
  previousSpan: DaySpan
  /** the days of the span and of the one before */
  days: readonly StoredDay[]
  /** the first day Feedway keeps of the account; null: none yet */
  firstDay: LocalDate | null
  /** Meta's totals of the span and of the one before, when Feedway has them */
  totals: MetricsRecord | null
  previousTotals: MetricsRecord | null
  /** the posts of the span and of the one before */
  posts: readonly StoredPost[]
  previousPosts: readonly StoredPost[]
}

export interface PostTypeRow {
  type: 'reel' | 'carousel' | 'image' | 'video' | 'story' | 'post'
  posts: number
  avgViews: number | null
  avgInteractions: number | null
}

export interface AccountSummary {
  /**
   * The first day kept, when the span starts before it (the history still arriving, or older
   * than Meta keeps): the sums of days are of the days from there, and the page says so.
   */
  partialFrom: LocalDate | null
  numbers: Record<AccountNumber, NumberWithChange>
  /** the followers gained in the span; null without two readings */
  followersGained: number | null
  /** the followers at the start of the span (or the first reading in it) */
  followersFrom: number | null
  interactions: Record<InteractionKind, NumberWithChange>
  posts: NumberWithChange
  stories: number
  byType: PostTypeRow[]
  series: {
    days: LocalDate[]
    followers: (number | null)[]
    views: (number | null)[]
    reach: (number | null)[]
  }
}

const inSpan = (span: DaySpan) => (d: StoredDay) => d.day >= span.from && d.day <= span.to

const sumPosts = (platform: InsightsPlatform, posts: readonly StoredPost[], key: PostNumber) => {
  let sum: number | null = null
  for (const p of posts) {
    const v = postNumbers(platform, p.metrics)[key]
    if (v !== undefined) sum = (sum ?? 0) + v
  }
  return sum
}

const TYPE_ORDER: PostTypeRow['type'][] = ['reel', 'carousel', 'image', 'video', 'post', 'story']

function byType(platform: InsightsPlatform, posts: readonly StoredPost[]): PostTypeRow[] {
  return TYPE_ORDER.flatMap((type) => {
    const of = posts.filter((p) => p.mediaType === type)
    if (of.length === 0) return []
    const avg = (key: PostNumber) => {
      const values = of
        .map((p) => postNumbers(platform, p.metrics)[key])
        .filter((v) => v !== undefined)
      return values.length === 0
        ? null
        : Math.round(values.reduce((a, b) => a + b, 0) / values.length)
    }
    return [
      { type, posts: of.length, avgViews: avg('views'), avgInteractions: avg('interactions') },
    ]
  })
}

/** One account's numbers of a period, with the change against the period before. */
export function summarizeAccount(input: AccountInput): AccountSummary {
  const { platform } = input
  const now = input.days.filter(inSpan(input.span))
  const before = input.days.filter(inSpan(input.previousSpan))
  const followers = followerSeries(input.span, now)
  const beforeFollowers = followerSeries(input.previousSpan, before)
  const endValue = lastOf(followers)
  // the start: the last reading before the span, or the first in it
  const startValue = lastOf(beforeFollowers) ?? firstOf(followers)
  const gained = endValue !== null && startValue !== null ? endValue - startValue : null
  const { firstDay } = input
  // a span all before the first day has no number at all: «non disponibile», not «dati dal…»
  const partialFrom =
    firstDay !== null && firstDay > input.span.from && firstDay <= input.span.to ? firstDay : null
  // the period before with days missing: a change against part of it would be false
  const compared = firstDay !== null && firstDay <= input.previousSpan.from
  const sum = (key: DailyNumber): NumberWithChange => {
    const value = sumDays(platform, key, now)
    const previous = sumDays(platform, key, before)
    return compared ? withChange(value, previous) : { value, previous, change: null }
  }
  // a Page has no daily likes, comments or shares: they are the sums of its posts
  const nowPosts = input.posts.filter((p) => p.mediaType !== 'story')
  const beforePosts = input.previousPosts.filter((p) => p.mediaType !== 'story')
  const interaction = (kind: InteractionKind): NumberWithChange =>
    hasDailyNumber(platform, kind)
      ? sum(kind)
      : platform === 'facebook' && kind !== 'saves'
        ? withChange(sumPosts(platform, nowPosts, kind), sumPosts(platform, beforePosts, kind))
        : { value: null, previous: null, change: null }
  const reach = withChange(
    input.totals ? periodReach(platform, input.totals) : null,
    input.previousTotals ? periodReach(platform, input.previousTotals) : null,
  )
  const byDay = new Map(now.map((d) => [d.day, d.metrics]))
  const days = eachDay(input.span)
  const daily = (key: DailyNumber | 'reach') =>
    days.map((d) => {
      const m = byDay.get(d)
      if (!m) return null
      return key === 'reach' ? periodReach(platform, m) : dailyNumber(platform, key, m)
    })
  return {
    partialFrom,
    numbers: {
      followers: {
        value: endValue,
        previous: startValue,
        change: gained === null ? null : { kind: 'count', value: gained },
      },
      views: sum('views'),
      reach,
      interactions: sum('interactions'),
      profileVisits: sum('profileVisits'),
      contactTaps: sum('contactTaps'),
    },
    followersGained: gained,
    followersFrom: startValue,
    interactions: Object.fromEntries(INTERACTION_KINDS.map((k) => [k, interaction(k)])) as Record<
      InteractionKind,
      NumberWithChange
    >,
    posts: {
      value: nowPosts.length,
      previous: beforePosts.length,
      change:
        nowPosts.length === beforePosts.length
          ? null
          : { kind: 'count', value: nowPosts.length - beforePosts.length },
    },
    stories: input.posts.length - nowPosts.length,
    byType: byType(platform, input.posts),
    series: { days, followers, views: daily('views'), reach: daily('reach') },
  }
}

/** The followers gained day by day from the first day of the span: «Tutti» (tavole S0, scelta 5). */
export function gainedSeries(followers: readonly (number | null)[]): (number | null)[] {
  const base = firstOf(followers)
  return followers.map((v) => (v === null || base === null ? null : v - base))
}

export interface AllSummary {
  /** the latest `partialFrom` of the accounts: «Tutti» is whole only from there */
  partialFrom: LocalDate | null
  followers: NumberWithChange
  interactions: NumberWithChange
  posts: NumberWithChange
}

const addNullable = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : a + b

/**
 * «Tutti»: only what adds up across accounts (scelta 3): followers, interactions and posts. Views
 * and reach have different meanings and the same person would count twice.
 */
export function summarizeAll(accounts: readonly AccountSummary[]): AllSummary {
  let followers: number | null = null
  let gained: number | null = null
  let interactions: number | null = null
  let previousInteractions: number | null = null
  let posts = 0
  let previousPosts = 0
  let partialFrom: LocalDate | null = null
  for (const a of accounts) {
    if (a.partialFrom !== null && (partialFrom === null || a.partialFrom > partialFrom))
      partialFrom = a.partialFrom
    followers = addNullable(followers, a.numbers.followers.value)
    gained = addNullable(gained, a.followersGained)
    interactions = addNullable(interactions, a.numbers.interactions.value)
    previousInteractions = addNullable(previousInteractions, a.numbers.interactions.previous)
    posts += a.posts.value ?? 0
    previousPosts += a.posts.previous ?? 0
  }
  return {
    partialFrom,
    followers: {
      value: followers,
      previous: null,
      change: gained === null ? null : { kind: 'count', value: gained },
    },
    // an account not compared (days missing before) leaves «Tutti» without a change too; one
    // with nothing then and nothing now has no change of its own and is compared all the same
    interactions: accounts.some((a) => {
      const { value, previous, change } = a.numbers.interactions
      return value !== null && change === null && !(value === 0 && previous === 0)
    })
      ? { value: interactions, previous: previousInteractions, change: null }
      : withChange(interactions, previousInteractions),
    posts: {
      value: posts,
      previous: previousPosts,
      change: posts === previousPosts ? null : { kind: 'count', value: posts - previousPosts },
    },
  }
}

export const TOP_POSTS_ORDERS = ['interactions', 'views', 'reach'] as const
export type TopPostsOrder = (typeof TOP_POSTS_ORDERS)[number]

/** The best posts of the period by one number, those without it last; stories included. */
export function topPosts<T extends StoredPost & { platform: InsightsPlatform }>(
  posts: readonly T[],
  order: TopPostsOrder,
  limit: number,
): T[] {
  const value = (p: T) => postNumbers(p.platform, p.metrics)[order] ?? -1
  return [...posts]
    .sort(
      (a, b) =>
        value(b) - value(a) || (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
    )
    .slice(0, limit)
}
