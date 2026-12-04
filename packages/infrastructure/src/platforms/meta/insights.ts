import type {
  ConnectionCredentials,
  DailyMetrics,
  InsightsAccount,
  InsightsFailure,
  InsightsMedia,
  InsightsRead,
  InsightsReader,
  InsightsSession,
  MetaAppCredentials,
  MetricValues,
  PlatformLoad,
} from '@app/application'
import { MAX_DAILY_DAYS } from '@app/application'
import { addDays, dayBounds, daysBetween } from '@app/domain'
import {
  FB_PAGE_METRICS,
  FB_POST_METRICS,
  IG_ACCOUNT_METRICS,
  igMediaMetrics,
  type IgMediaKind,
  type MetaUsage,
} from '@app/domain/platforms/meta'
import { MetaError } from './errors.js'
import type {
  MetaGraphClient,
  MetaGridMedia,
  MetaInsightValue,
  MetaResult,
  MetaTokenCredentials,
} from './graph-client.js'
import { loadOf } from './load.js'

// The statistics of an Instagram profile or a Facebook Page and of their posts (plan 12b, Task
// S1), behind the `InsightsReader` port. Meta's errors become the port's reasons here; a metric
// Meta does not give becomes «not available». Not verified on real Meta: the names, the range
// Meta accepts and where its days are cut are checked with the first real calls (D-150).

/** The pages of posts one `recentMedia` reads at most (50 each). */
const MAX_MEDIA_PAGES = 10
const PAGE_SIZE = 50

type Client = Pick<
  MetaGraphClient,
  | 'getInstagramAccountInsights'
  | 'getFollowersCount'
  | 'listInstagramMediaPage'
  | 'getInstagramMediaInsights'
  | 'getPageInsights'
  | 'listPagePostsSince'
  | 'getPagePostCounts'
  | 'getPagePostInsights'
  | 'getPageAccessToken'
>

/** Counts the calls of one reading and keeps the last counters Meta sent. */
class Meter {
  calls = 0
  usage: MetaUsage | null = null

  async run<T>(fn: () => Promise<MetaResult<T>>): Promise<T> {
    this.calls += 1
    try {
      const result = await fn()
      this.usage = result.usage
      return result.data
    } catch (error) {
      if (error instanceof MetaError && error.usage !== null) this.usage = error.usage
      throw error
    }
  }

  get load(): PlatformLoad | null {
    return this.usage === null ? null : loadOf(this.usage)
  }
}

/** Meta refused a parameter (a metric it does not know, a period): not the object itself. */
const isParameterError = (e: unknown): e is MetaError =>
  e instanceof MetaError && e.metaCode === 100 && e.subcode !== 33

/** The port's reason for an error of Meta. */
function failureOf(error: MetaError, story: boolean): InsightsFailure {
  switch (error.reason) {
    case 'permission_missing':
      // a story seen by fewer than 5 people answers code 10 (Meta's reference): the account's
      // other readings tell a real missing permission apart
      return story && error.metaCode === 10 ? 'not_enough_viewers' : 'permission_missing'
    case 'token_invalid':
    case 'token_revoked':
    case 'checkpoint':
    case 'page_role_missing':
    case 'account_restricted':
      return 'rejected'
    case 'not_found_or_forbidden':
      return 'gone'
    case 'rate_limited':
    case 'blocked':
      return 'rate_limited'
    default:
      return 'unavailable'
  }
}

/** Runs a reading: a Meta error becomes the port's failure, anything else goes up. */
async function reading<T>(
  meter: Meter,
  fn: () => Promise<{ value: T; unavailable: string[] }>,
  opts: { story?: boolean } = {},
): Promise<InsightsRead<T>> {
  try {
    const { value, unavailable } = await fn()
    return { ok: true, value, unavailable, calls: meter.calls, load: meter.load }
  } catch (error) {
    if (!(error instanceof MetaError)) throw error
    return {
      ok: false,
      reason: failureOf(error, opts.story === true),
      calls: meter.calls,
      load: meter.load,
    }
  }
}

/**
 * The metrics in one call; when Meta refuses the call for a parameter (a metric it no longer
 * knows makes the whole call fail), one call per metric, and the refused ones are «not
 * available». A metric missing from the answer, or not a number, is «not available» too.
 */
async function metricsOf(
  meter: Meter,
  metrics: readonly string[],
  fetch: (metrics: readonly string[]) => Promise<MetaResult<MetaInsightValue[]>>,
): Promise<{ value: MetricValues; unavailable: string[] }> {
  let values: MetaInsightValue[]
  try {
    values = await meter.run(() => fetch(metrics))
  } catch (error) {
    if (!isParameterError(error) || metrics.length === 1) throw error
    values = []
    for (const metric of metrics) {
      try {
        values.push(...(await meter.run(() => fetch([metric]))))
      } catch (inner) {
        if (!isParameterError(inner)) throw inner
      }
    }
  }
  return collect(metrics, values)
}

function collect(
  metrics: readonly string[],
  values: readonly MetaInsightValue[],
): { value: MetricValues; unavailable: string[] } {
  const value: MetricValues = {}
  for (const v of values) if (metrics.includes(v.name) && v.value !== null) value[v.name] = v.value
  return { value, unavailable: metrics.filter((m) => !(m in value)) }
}

const igKindOf = (kind: InsightsMedia['kind']): IgMediaKind =>
  kind === 'story' ? 'story' : kind === 'reel' ? 'reel' : 'feed'

/** An Instagram media as the statistics list it. */
export function insightsMediaOf(m: MetaGridMedia): InsightsMedia {
  const kind: InsightsMedia['kind'] =
    m.mediaProductType === 'STORY'
      ? 'story'
      : m.mediaProductType === 'REELS'
        ? 'reel'
        : m.mediaType === 'CAROUSEL_ALBUM'
          ? 'carousel'
          : m.mediaType === 'VIDEO'
            ? 'video'
            : 'image'
  const video = m.mediaType === 'VIDEO'
  return {
    externalId: m.id,
    kind,
    publishedAt: m.timestamp,
    permalink: m.permalink,
    pictureUrl: (video ? m.thumbnailUrl : m.mediaUrl) ?? m.thumbnailUrl,
  }
}

/** The days of a range, refused when it is upside down or longer than one reading takes. */
function daysOf(fromDay: string, toDay: string, max: number): string[] {
  const count = daysBetween(fromDay, toDay)
  if (count < 1 || count > max) throw new RangeError(`a reading takes 1 to ${String(max)} days`)
  return Array.from({ length: count }, (_, i) => addDays(fromDay, i))
}

/**
 * The day a Page's value belongs to: Meta's `end_time` is the end of its day (midnight Pacific,
 * 07:00 or 08:00 UTC of the next date), so the day is the date before.
 */
export const pageDayOf = (endTime: Date): string => addDays(endTime.toISOString().slice(0, 10), -1)

function instagramSession(
  client: Client,
  token: MetaTokenCredentials,
  igUserId: string,
): InsightsSession {
  const listMedia = async (
    meter: Meter,
    edge: 'media' | 'stories',
    keep: (m: InsightsMedia) => 'keep' | 'skip' | 'stop',
    limit: number,
  ) => {
    const items: InsightsMedia[] = []
    let after: string | undefined
    for (let page = 0; page < MAX_MEDIA_PAGES && items.length < limit; page++) {
      const data = await meter.run(() =>
        client.listInstagramMediaPage(token, igUserId, {
          edge,
          limit: PAGE_SIZE,
          ...(after !== undefined && { after }),
        }),
      )
      for (const media of data.items.map(insightsMediaOf)) {
        const verdict = keep(media)
        if (verdict === 'stop') return items
        if (verdict === 'keep' && items.length < limit) items.push(media)
      }
      if (data.nextCursor === null) break
      after = data.nextCursor
    }
    return items
  }

  return {
    daily({ fromDay, toDay, timeZone }) {
      const meter = new Meter()
      return reading(meter, async () => {
        // Instagram gives these only as totals over a range: one call per day
        const days: DailyMetrics[] = []
        const unavailable = new Set<string>()
        for (const day of daysOf(fromDay, toDay, MAX_DAILY_DAYS)) {
          const { start, end } = dayBounds(day, day, timeZone)
          const read = await metricsOf(meter, IG_ACCOUNT_METRICS, (metrics) =>
            client.getInstagramAccountInsights(token, igUserId, {
              metrics,
              since: start,
              until: end,
            }),
          )
          for (const m of read.unavailable) unavailable.add(m)
          days.push({ day, metrics: read.value })
        }
        return { value: days, unavailable: [...unavailable] }
      })
    },

    totals({ since, until }) {
      const meter = new Meter()
      return reading(meter, () =>
        metricsOf(meter, IG_ACCOUNT_METRICS, (metrics) =>
          client.getInstagramAccountInsights(token, igUserId, { metrics, since, until }),
        ),
      )
    },

    followers() {
      const meter = new Meter()
      return reading(meter, async () => ({
        value: await meter.run(() => client.getFollowersCount(token, igUserId)),
        unavailable: [],
      }))
    },

    recentMedia({ since, limit }) {
      const meter = new Meter()
      return reading(meter, async () => ({
        value: await listMedia(
          meter,
          'media',
          (m) =>
            m.publishedAt !== null && m.publishedAt < since
              ? 'stop'
              : m.kind === 'story'
                ? 'skip'
                : 'keep',
          limit,
        ),
        unavailable: [],
      }))
    },

    activeStories() {
      const meter = new Meter()
      return reading(meter, async () => ({
        value: await listMedia(meter, 'stories', () => 'keep', PAGE_SIZE * MAX_MEDIA_PAGES),
        unavailable: [],
      }))
    },

    mediaInsights(media) {
      const meter = new Meter()
      const kind = igKindOf(media.kind)
      return reading(
        meter,
        () =>
          metricsOf(meter, igMediaMetrics(kind), (metrics) =>
            client.getInstagramMediaInsights(token, media.externalId, metrics),
          ),
        { story: kind === 'story' },
      )
    },
  }
}

function facebookSession(
  client: Client,
  systemToken: MetaTokenCredentials,
  pageId: string,
): InsightsSession {
  // the Page's own token, read once for the session and never kept
  let pageToken: Promise<MetaTokenCredentials> | null = null
  const tokenFor = (meter: Meter): Promise<MetaTokenCredentials> => {
    pageToken ??= meter
      .run(() => client.getPageAccessToken(systemToken, pageId))
      .then(({ accessToken }) => {
        if (accessToken === null)
          throw new MetaError({ kind: 'permanent', reason: 'page_role_missing' })
        return { accessToken, appSecret: systemToken.appSecret }
      })
    pageToken.catch(() => {
      pageToken = null
    })
    return pageToken
  }

  return {
    daily({ fromDay, toDay, timeZone }) {
      const meter = new Meter()
      return reading(meter, async () => {
        const days = daysOf(fromDay, toDay, MAX_DAILY_DAYS)
        const { start, end } = dayBounds(fromDay, toDay, timeZone)
        const token = await tokenFor(meter)
        const series: { name: string; values: { value: number | null; endTime: Date | null }[] }[] =
          []
        const unavailable: string[] = []
        const fetch = (metrics: readonly string[]) =>
          meter.run(() =>
            client.getPageInsights(token, pageId, {
              metrics,
              period: 'day',
              since: start,
              until: end,
            }),
          )
        try {
          series.push(...(await fetch(FB_PAGE_METRICS)))
        } catch (error) {
          if (!isParameterError(error)) throw error
          for (const metric of FB_PAGE_METRICS)
            try {
              series.push(...(await fetch([metric])))
            } catch (inner) {
              if (!isParameterError(inner)) throw inner
              unavailable.push(metric)
            }
        }
        const byDay = new Map<string, MetricValues>(days.map((d) => [d, {}]))
        for (const s of series)
          for (const v of s.values) {
            const metrics = v.endTime === null ? undefined : byDay.get(pageDayOf(v.endTime))
            if (metrics !== undefined && v.value !== null) metrics[s.name] = v.value
          }
        const given = new Set(series.map((s) => s.name))
        return {
          value: days.map((day) => ({ day, metrics: byDay.get(day) ?? {} })),
          unavailable: [
            ...new Set([...unavailable, ...FB_PAGE_METRICS.filter((m) => !given.has(m))]),
          ],
        }
      })
    },

    totals({ since, until }) {
      const meter = new Meter()
      return reading(meter, async () => {
        const token = await tokenFor(meter)
        return metricsOf(meter, FB_PAGE_METRICS, async (metrics) => {
          const result = await client.getPageInsights(token, pageId, {
            metrics,
            period: 'total_over_range',
            since,
            until,
          })
          return {
            data: result.data.map((s) => ({ name: s.name, value: s.values[0]?.value ?? null })),
            usage: result.usage,
          }
        })
      })
    },

    followers() {
      const meter = new Meter()
      return reading(meter, async () => {
        const token = await tokenFor(meter)
        return {
          value: await meter.run(() => client.getFollowersCount(token, pageId)),
          unavailable: [],
        }
      })
    },

    recentMedia({ since, limit }) {
      const meter = new Meter()
      return reading(meter, async () => {
        const token = await tokenFor(meter)
        const items: InsightsMedia[] = []
        let after: string | undefined
        for (let page = 0; page < MAX_MEDIA_PAGES && items.length < limit; page++) {
          const data = await meter.run(() =>
            client.listPagePostsSince(token, pageId, {
              since,
              limit: PAGE_SIZE,
              ...(after !== undefined && { after }),
            }),
          )
          for (const p of data.items)
            if (items.length < limit)
              items.push({
                externalId: p.id,
                kind: 'post',
                publishedAt: p.createdAt,
                permalink: p.permalink,
                pictureUrl: p.pictureUrl,
              })
          if (data.nextCursor === null) break
          after = data.nextCursor
        }
        return { value: items, unavailable: [] }
      })
    },

    // a Page's stories have no statistics Feedway reads (plan 12b: Instagram's only)
    activeStories() {
      return Promise.resolve({ ok: true, value: [], unavailable: [], calls: 0, load: null })
    },

    mediaInsights(media) {
      const meter = new Meter()
      return reading(meter, async () => {
        const token = await tokenFor(meter)
        const counts = await meter.run(() => client.getPagePostCounts(token, media.externalId))
        const insights = await metricsOf(meter, FB_POST_METRICS, (metrics) =>
          client.getPagePostInsights(token, media.externalId, metrics),
        )
        const own = collect(
          counts.map((c) => c.name),
          counts,
        )
        return {
          value: { ...own.value, ...insights.value },
          unavailable: [...own.unavailable, ...insights.unavailable],
        }
      })
    },
  }
}

export function createMetaInsightsReader(client: Client): InsightsReader {
  return {
    open(credentials: ConnectionCredentials, account: InsightsAccount): InsightsSession {
      const { app, token } = credentials as ConnectionCredentials<MetaAppCredentials>
      const system = { accessToken: token, appSecret: app.appSecret }
      return account.platform === 'instagram'
        ? instagramSession(client, system, account.externalId)
        : facebookSession(client, system, account.externalId)
    },
  }
}
