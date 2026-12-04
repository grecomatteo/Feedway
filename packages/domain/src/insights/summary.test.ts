import { describe, expect, test } from 'vitest'
import { postNumbers, dailyNumber } from './metrics.js'
import { customRangeProblem, previousPeriod, resolvePeriod, spanDays } from './period.js'
import {
  gainedSeries,
  percentChange,
  summarizeAccount,
  summarizeAll,
  topPosts,
  type StoredDay,
} from './summary.js'

describe('the periods', () => {
  test('the last days end yesterday', () => {
    expect(resolvePeriod('last_28', '2026-11-19')).toEqual({ from: '2026-10-22', to: '2026-11-18' })
    expect(resolvePeriod('last_7', '2026-11-19')).toEqual({ from: '2026-11-12', to: '2026-11-18' })
    expect(spanDays(resolvePeriod('last_90', '2026-11-19'))).toBe(90)
  })

  test('this month, on its first day, is that day', () => {
    expect(resolvePeriod('this_month', '2026-12-01')).toEqual({
      from: '2026-12-01',
      to: '2026-12-01',
    })
    expect(resolvePeriod('this_month', '2026-12-04')).toEqual({
      from: '2026-12-01',
      to: '2026-12-03',
    })
  })

  test('the month before and this year', () => {
    expect(resolvePeriod('last_month', '2026-03-10')).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    })
    expect(resolvePeriod('last_month', '2026-01-10')).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    })
    expect(resolvePeriod('this_year', '2026-01-01')).toEqual({
      from: '2026-01-01',
      to: '2026-01-01',
    })
  })

  test('the comparison is the same length just before', () => {
    expect(previousPeriod({ from: '2026-10-22', to: '2026-11-18' })).toEqual({
      from: '2026-09-24',
      to: '2026-10-21',
    })
  })

  test('a «from… to…» that cannot be shown', () => {
    expect(customRangeProblem({ from: '2026-02-30', to: '2026-03-01' }, '2026-12-04')).toBe(
      'invalid',
    )
    expect(customRangeProblem({ from: '2026-03-02', to: '2026-03-01' }, '2026-12-04')).toBe(
      'reversed',
    )
    expect(customRangeProblem({ from: '2026-03-02', to: '2026-12-05' }, '2026-12-04')).toBe(
      'future',
    )
    expect(customRangeProblem({ from: '2020-01-01', to: '2026-12-01' }, '2026-12-04')).toBe(
      'too_long',
    )
    expect(customRangeProblem({ from: '2026-03-01', to: '2026-12-04' }, '2026-12-04')).toBeNull()
  })
})

describe("Meta's names", () => {
  test('each panel number from its name, a missing one is not a zero', () => {
    expect(dailyNumber('instagram', 'views', { views: 10 })).toBe(10)
    expect(dailyNumber('instagram', 'interactions', { total_interactions: 4 })).toBe(4)
    expect(dailyNumber('instagram', 'linkClicks', { profile_links_taps: 2 })).toBe(2)
    expect(dailyNumber('instagram', 'profileVisits', { profile_views: 3 })).toBe(3)
    expect(dailyNumber('instagram', 'saves', { saves: 1 })).toBe(1)
    expect(dailyNumber('facebook', 'views', { page_media_view: 7 })).toBe(7)
    expect(dailyNumber('facebook', 'interactions', { page_post_engagements: 5 })).toBe(5)
    expect(dailyNumber('instagram', 'views', {})).toBeNull()
    expect(dailyNumber('facebook', 'saves', { saves: 1 })).toBeNull()
    expect(dailyNumber('instagram', 'views', { views: 'x' })).toBeNull()
  })

  test("a post's numbers; a Page post's interactions add up its reactions, comments and shares", () => {
    expect(
      postNumbers('instagram', { views: 9, reach: 5, saved: 2, total_interactions: 7, follows: 1 }),
    ).toEqual({ views: 9, reach: 5, saves: 2, interactions: 7, newFollowers: 1 })
    expect(
      postNumbers('facebook', { post_media_view: 9, reactions: 3, comments: 1, shares: 2 }),
    ).toEqual({ views: 9, likes: 3, comments: 1, shares: 2, interactions: 6 })
    expect(postNumbers('facebook', {})).toEqual({})
  })
})

const day = (
  d: string,
  followers: number | null,
  metrics: Record<string, number> = {},
): StoredDay => ({
  day: d,
  followers,
  metrics,
})

describe('one account', () => {
  const span = { from: '2026-11-03', to: '2026-11-05' }
  const previousSpan = { from: '2026-10-31', to: '2026-11-02' }
  const days = [
    day('2026-10-31', 90, { views: 10, total_interactions: 1, reach: 8 }),
    day('2026-11-02', 100, { views: 10, total_interactions: 1, reach: 8 }),
    day('2026-11-03', 101, { views: 20, total_interactions: 2, likes: 2, reach: 15 }),
    day('2026-11-05', 110, { views: 10, total_interactions: 1, reach: 9 }),
  ]
  const post = (id: string, mediaType: string, metrics: Record<string, number>) => ({
    id,
    accountId: 'a',
    mediaType,
    publishedAt: new Date('2026-11-04T10:00:00Z'),
    metrics,
  })

  test('sums, the followers gained, the reach of the period and never its days', () => {
    const s = summarizeAccount({
      platform: 'instagram',
      span,
      previousSpan,
      days,
      totals: { reach: 30 },
      previousTotals: { reach: 15 },
      posts: [post('1', 'reel', { views: 5, total_interactions: 2 }), post('2', 'story', {})],
      previousPosts: [],
    })
    expect(s.numbers.views).toEqual({
      value: 30,
      previous: 20,
      change: { kind: 'percent', value: 50 },
    })
    expect(s.numbers.reach).toEqual({
      value: 30,
      previous: 15,
      change: { kind: 'percent', value: 100 },
    })
    expect(s.numbers.followers).toEqual({
      value: 110,
      previous: 100,
      change: { kind: 'count', value: 10 },
    })
    expect(s.numbers.profileVisits.value).toBeNull()
    expect(s.interactions.likes.value).toBe(2)
    expect(s.posts.value).toBe(1)
    expect(s.stories).toBe(1)
    expect(s.series.followers).toEqual([101, null, 110])
    expect(s.series.reach).toEqual([15, null, 9])
    expect(s.byType.map((t) => t.type)).toEqual(['reel', 'story'])
  })

  test('without the totals the reach is not available', () => {
    const s = summarizeAccount({
      platform: 'instagram',
      span,
      previousSpan,
      days,
      totals: null,
      previousTotals: null,
      posts: [],
      previousPosts: [],
    })
    expect(s.numbers.reach).toEqual({ value: null, previous: null, change: null })
  })

  test("a Page's likes, comments and shares come from its posts; no saves", () => {
    const s = summarizeAccount({
      platform: 'facebook',
      span,
      previousSpan,
      days: [],
      totals: null,
      previousTotals: null,
      posts: [post('1', 'post', { reactions: 4, comments: 1, shares: 2 })],
      previousPosts: [post('0', 'post', { reactions: 2 })],
    })
    expect(s.interactions.likes).toEqual({
      value: 4,
      previous: 2,
      change: { kind: 'percent', value: 100 },
    })
    expect(s.interactions.saves.value).toBeNull()
    expect(s.numbers.followers.value).toBeNull()
  })
})

describe('the change, «Tutti» and the best posts', () => {
  test('no change from zero or without a number', () => {
    expect(percentChange(5, 0)).toBeNull()
    expect(percentChange(null, 4)).toBeNull()
    expect(percentChange(3, 4)).toEqual({ kind: 'percent', value: -25 })
  })

  test('the followers gained from the first day', () => {
    expect(gainedSeries([null, 10, 12, null, 9])).toEqual([null, 0, 2, null, -1])
  })

  test('«Tutti» adds only followers, interactions and posts', () => {
    const one = (followers: number, gained: number, interactions: number, posts: number) =>
      ({
        numbers: {
          followers: { value: followers, previous: null, change: null },
          interactions: { value: interactions, previous: interactions / 2, change: null },
        },
        followersGained: gained,
        posts: { value: posts, previous: 1, change: null },
      }) as unknown as Parameters<typeof summarizeAll>[0][number]
    const all = summarizeAll([one(100, 5, 10, 2), one(50, 1, 4, 1)])
    expect(all.followers).toEqual({
      value: 150,
      previous: null,
      change: { kind: 'count', value: 6 },
    })
    expect(all.interactions.change).toEqual({ kind: 'percent', value: 100 })
    expect(all.posts.change).toEqual({ kind: 'count', value: 1 })
  })

  test('the best posts by a number, those without it last', () => {
    const p = (id: string, metrics: Record<string, number>) => ({
      id,
      accountId: 'a',
      platform: 'instagram' as const,
      mediaType: 'image',
      publishedAt: new Date('2026-11-04T10:00:00Z'),
      metrics,
    })
    const posts = [p('a', { views: 3 }), p('b', {}), p('c', { views: 9, total_interactions: 1 })]
    expect(topPosts(posts, 'views', 2).map((x) => x.id)).toEqual(['c', 'a'])
    expect(topPosts(posts, 'interactions', 3).map((x) => x.id)).toEqual(['c', 'a', 'b'])
  })
})
