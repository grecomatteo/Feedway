import { createHash } from 'node:crypto'
import type { GraphError, PublishedMedia, PublishingAnswer } from './publishing.ts'
import type { ActiveScenario, ScenarioName } from './scenarios.ts'

// The statistics of plan 12b (Task S1): an Instagram profile's insights (`total_value`), a
// post's or a story's, a Page's (day by day or `total_over_range`) and a Page post's, with
// numbers made up from the ids and the days, so the same question always gets the same answer.
// Written by hand from Meta's reference for v27.0: not verified on the real Graph API.

const IG_ACCOUNT = new Set([
  'views',
  'reach',
  'accounts_engaged',
  'total_interactions',
  'likes',
  'comments',
  'shares',
  'saves',
  'replies',
  'reposts',
  'profile_views',
  'profile_links_taps',
  'follows_and_unfollows',
])

const IG_MEDIA: Record<'FEED' | 'REELS' | 'STORY', Set<string>> = {
  FEED: new Set([
    'views',
    'reach',
    'likes',
    'comments',
    'shares',
    'saved',
    'total_interactions',
    'profile_visits',
    'follows',
  ]),
  REELS: new Set([
    'views',
    'reach',
    'likes',
    'comments',
    'shares',
    'saved',
    'total_interactions',
    'ig_reels_avg_watch_time',
  ]),
  STORY: new Set([
    'views',
    'reach',
    'replies',
    'shares',
    'total_interactions',
    'navigation',
    'profile_visits',
    'follows',
  ]),
}

const PAGE = new Set([
  'page_media_view',
  'page_total_media_view_unique',
  'page_post_engagements',
  'page_daily_follows_unique',
  'page_daily_unfollows_unique',
])

const PAGE_POST = new Set(['post_media_view', 'post_total_media_view_unique', 'post_clicks'])

/** Metrics that count people: a range's total is less than the sum of its days. */
const UNIQUE = new Set(['reach', 'accounts_engaged', 'page_total_media_view_unique'])

/** Meta answers up to 30 days of an Instagram profile's insights in one call (not verified). */
const MAX_RANGE_SECONDS = 30 * 86_400
const DAY_SECONDS = 86_400

/** A number from 0 to `max` made from the text: the same text, the same number. */
function seeded(text: string, max: number): number {
  return createHash('sha256').update(text).digest().readUInt32BE(0) % (max + 1)
}

const invalidMetric = (name: string): PublishingAnswer => ({
  status: 400,
  error: {
    message: `(#100) metric[0] must be one of the following values: ${name} is not valid`,
    type: 'OAuthException',
    code: 100,
  },
})

const error = (status: number, e: GraphError): PublishingAnswer => ({ status, error: e })

interface Deps {
  scenarios<N extends ScenarioName>(name: N): Extract<ActiveScenario, { name: N }>[]
  isInstagramAccount(id: string): boolean
  isPage(id: string): boolean
  /** A media published on an Instagram account, from the fixtures or through the API. */
  instagramMedia(id: string): PublishedMedia | undefined
  /** The Page a published post, photo or video belongs to. */
  pageOf(id: string): string | undefined
  now(): Date
}

export interface Insights {
  /** null: not a statistics call, the others answer it. */
  handle(call: {
    method: string
    id: string
    edge: string | undefined
    params: URLSearchParams
    tokenSubject: string
  }): PublishingAnswer | null
}

export function createInsights(deps: Deps): Insights {
  /** The metrics a scenario took away (`insights_metric_removed`). */
  const removed = () => new Set(deps.scenarios('insights_metric_removed').map((s) => s.opts.metric))

  /** The asked metrics, or the first that Meta would refuse. */
  function metricsOf(
    params: URLSearchParams,
    known: Set<string>,
  ): { metrics: string[] } | { refused: PublishingAnswer } {
    const metrics = (params.get('metric') ?? '').split(',').filter((m) => m !== '')
    if (metrics.length === 0)
      return {
        refused: error(400, {
          message: '(#100) The parameter metric is required',
          type: 'OAuthException',
          code: 100,
        }),
      }
    const gone = removed()
    const bad = metrics.find((m) => !known.has(m) || gone.has(m))
    return bad === undefined ? { metrics } : { refused: invalidMetric(bad) }
  }

  const seconds = (params: URLSearchParams, name: string) => {
    const value = Number(params.get(name))
    return Number.isInteger(value) && value > 0 ? value : null
  }

  /** One day's value of a metric of an account or a Page. */
  const daily = (id: string, metric: string, dayStart: number) =>
    seeded(`${id}/${metric}/${String(Math.floor(dayStart / DAY_SECONDS))}`, 400)

  function igAccount(id: string, params: URLSearchParams): PublishingAnswer {
    const asked = metricsOf(params, IG_ACCOUNT)
    if ('refused' in asked) return asked.refused
    if (params.get('metric_type') !== 'total_value')
      return error(400, {
        message: '(#100) metric_type=total_value is required for these metrics',
        type: 'OAuthException',
        code: 100,
      })
    const since = seconds(params, 'since')
    const until = seconds(params, 'until')
    if (since === null || until === null || until <= since)
      return error(400, {
        message: '(#100) since and until are required',
        type: 'OAuthException',
        code: 100,
      })
    if (until - since > MAX_RANGE_SECONDS)
      return error(400, {
        message: '(#100) There cannot be more than 30 days between since and until',
        type: 'OAuthException',
        code: 100,
      })
    const data = asked.metrics.map((name) => {
      let sum = 0
      let days = 0
      for (let t = since; t < until; t += DAY_SECONDS, days++) sum += daily(id, name, t)
      // the same person counts once in a range: less than the sum of its days
      const value = UNIQUE.has(name) && days > 1 ? Math.round(sum * 0.6) : sum
      return {
        name,
        period: 'day',
        title: name,
        total_value: { value },
        id: `${id}/insights/${name}/day`,
      }
    })
    return { status: 200, body: { data } }
  }

  function igMedia(media: PublishedMedia, params: URLSearchParams): PublishingAnswer {
    const kind = media.media_product_type
    const asked = metricsOf(params, IG_MEDIA[kind])
    if ('refused' in asked) return asked.refused
    if (kind === 'STORY') {
      const age = deps.now().getTime() - new Date(media.timestamp.replace('+0000', 'Z')).getTime()
      if (age > 24 * 3_600_000)
        return error(400, {
          message: `Unsupported get request. Object with ID '${media.id}' does not exist`,
          type: 'GraphMethodException',
          code: 100,
          error_subcode: 33,
        })
      if (deps.scenarios('insights_few_viewers').length > 0)
        return error(400, {
          message: '(#10) Not enough viewers for the media to show insights',
          type: 'OAuthException',
          code: 10,
        })
    }
    const data = asked.metrics.map((name) => ({
      name,
      period: 'lifetime',
      values: [{ value: seeded(`${media.id}/${name}`, 900) }],
      title: name,
      id: `${media.id}/insights/${name}/lifetime`,
    }))
    return { status: 200, body: { data } }
  }

  function page(id: string, params: URLSearchParams): PublishingAnswer {
    const asked = metricsOf(params, PAGE)
    if ('refused' in asked) return asked.refused
    const since = seconds(params, 'since')
    const until = seconds(params, 'until')
    if (since === null || until === null || until <= since)
      return error(400, {
        message: '(#100) since and until are required',
        type: 'OAuthException',
        code: 100,
      })
    if (until - since > 93 * DAY_SECONDS)
      return error(400, {
        message: '(#100) The since and until dates must be no more than 93 days apart',
        type: 'OAuthException',
        code: 100,
      })
    const period = params.get('period') ?? 'day'
    // Meta's days end at midnight Pacific: 08:00 UTC (07:00 in summer, not kept here)
    // the days whose end (08:00 UTC of the next date) falls within the range
    const first = Math.floor(since / DAY_SECONDS) * DAY_SECONDS
    const days: number[] = []
    for (let t = first; t + DAY_SECONDS + 8 * 3600 <= until; t += DAY_SECONDS)
      if (t + DAY_SECONDS + 8 * 3600 > since) days.push(t)
    const data = asked.metrics.map((name) => {
      const values =
        period === 'total_over_range'
          ? [
              {
                value: (() => {
                  const sum = days.reduce((s, t) => s + daily(id, name, t), 0)
                  return UNIQUE.has(name) && days.length > 1 ? Math.round(sum * 0.6) : sum
                })(),
                end_time: endTime(until),
              },
            ]
          : days.map((t) => ({ value: daily(id, name, t), end_time: endTime(t + DAY_SECONDS) }))
      return { name, period, values, title: name, id: `${id}/insights/${name}/${period}` }
    })
    return { status: 200, body: { data } }
  }

  function pagePost(id: string, edge: string | undefined, params: URLSearchParams) {
    if (edge === 'insights') {
      const asked = metricsOf(params, PAGE_POST)
      if ('refused' in asked) return asked.refused
      const data = asked.metrics.map((name) => ({
        name,
        period: 'lifetime',
        values: [{ value: seeded(`${id}/${name}`, 700) }],
        id: `${id}/insights/${name}/lifetime`,
      }))
      return { status: 200, body: { data } }
    }
    const fields = params.get('fields') ?? ''
    if (!fields.includes('reactions.summary')) return null
    const shares = seeded(`${id}/shares`, 30)
    return {
      status: 200,
      body: {
        id,
        reactions: { data: [], summary: { total_count: seeded(`${id}/reactions`, 300) } },
        comments: { data: [], summary: { total_count: seeded(`${id}/comments`, 60) } },
        // Meta leaves `shares` out of a post nobody shared
        ...(shares > 0 && { shares: { count: shares } }),
      },
    }
  }

  const pageTokenNeeded = (): PublishingAnswer =>
    error(400, {
      message: '(#190) This method must be called with a Page Access Token',
      type: 'OAuthException',
      code: 190,
    })

  return {
    handle({ method, id, edge, params, tokenSubject }) {
      if (method !== 'GET') return null
      if (edge === 'insights' && deps.isInstagramAccount(id)) return igAccount(id, params)
      if (edge === 'insights' && deps.isPage(id))
        return tokenSubject === id ? page(id, params) : pageTokenNeeded()
      const media = deps.instagramMedia(id)
      if (media !== undefined) return edge === 'insights' ? igMedia(media, params) : null
      const owner = deps.pageOf(id)
      if (owner === undefined) return null
      const answer = pagePost(id, edge, params)
      if (answer !== null && tokenSubject !== owner) return pageTokenNeeded()
      return answer
    },
  }
}

const endTime = (seconds: number) =>
  `${new Date((Math.floor(seconds / DAY_SECONDS) * DAY_SECONDS + 8 * 3600) * 1000).toISOString().slice(0, 19)}+0000`
