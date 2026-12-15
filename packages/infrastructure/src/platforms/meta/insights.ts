import type {
  ConnectionCredentials,
  DailyMetrics,
  InsightsAccount,
  InsightsFailure,
  InsightsMedia,
  InsightsRead,
  InsightsReader,
  InsightsSession,
  MediaPage,
  MetaAppCredentials,
  MetricValues,
  PlatformLoad,
} from '@app/application'
import { MAX_DAILY_DAYS } from '@app/application'
import { INSIGHTS_TOTALS_MAX_DAYS, addDays, dayBounds, daysBetween } from '@app/domain'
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

const PAGE_SIZE = 50
/** The pages of stories one `activeStories` reads at most: far more than 24 hours hold. */
const MAX_STORY_PAGES = 4
/** The longest range Meta takes for totals (not verified): a profile's, a Page's. */
const IG_MAX_RANGE_DAYS = INSIGHTS_TOTALS_MAX_DAYS.instagram
const PAGE_MAX_RANGE_DAYS = INSIGHTS_TOTALS_MAX_DAYS.facebook
const DAY_MS = 86_400_000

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
      // other readings tell a real missing permission apart (the port says so)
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
 * The metrics Meta refused, by group (`account`, `feed`, `page/day`…), for the whole session:
 * once refused a metric is no longer asked, so a name Meta dropped costs its extra calls once.
 */
type Refused = Map<string, Set<string>>

/**
 * The metrics in one call. When Meta refuses the call for a parameter (a metric it no longer
 * knows makes the whole call fail), one call per metric: the refused ones are «not available»
 * and are not asked again in the session. When every metric is refused, the refusal was not
 * about a metric (a range, a period): the original error goes up.
 */
async function askMetrics<T extends { name: string }>(
  meter: Meter,
  refused: Refused,
  group: string,
  metrics: readonly string[],
  fetch: (metrics: readonly string[]) => Promise<MetaResult<T[]>>,
): Promise<{ values: T[]; asked: string[]; unavailable: string[] }> {
  const known = refused.get(group) ?? new Set<string>()
  refused.set(group, known)
  const asked = metrics.filter((m) => !known.has(m))
  const skipped = metrics.filter((m) => known.has(m))
  if (asked.length === 0) return { values: [], asked, unavailable: skipped }
  try {
    const values = await meter.run(() => fetch(asked))
    return { values, asked, unavailable: skipped }
  } catch (error) {
    if (!isParameterError(error) || asked.length === 1) throw error
    const values: T[] = []
    const lost: string[] = []
    for (const metric of asked) {
      try {
        values.push(...(await meter.run(() => fetch([metric]))))
      } catch (inner) {
        if (!isParameterError(inner)) throw inner
        lost.push(metric)
      }
    }
    if (lost.length === asked.length) throw error
    for (const m of lost) known.add(m)
    return {
      values,
      asked: asked.filter((m) => !lost.includes(m)),
      unavailable: [...skipped, ...lost],
    }
  }
}

/** The numbers of the asked metrics; one missing from the answer, or not a number, is «not available». */
async function metricsOf(
  meter: Meter,
  refused: Refused,
  group: string,
  metrics: readonly string[],
  fetch: (metrics: readonly string[]) => Promise<MetaResult<MetaInsightValue[]>>,
): Promise<{ value: MetricValues; unavailable: string[] }> {
  const read = await askMetrics(meter, refused, group, metrics, fetch)
  const got = collect(read.asked, read.values)
  return { value: got.value, unavailable: [...read.unavailable, ...got.unavailable] }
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

/** A range refused before any call: the reading's promise rejects with it, as any failure. */
function refuse(error: unknown): Promise<never> {
  return Promise.reject(error instanceof Error ? error : new RangeError(String(error)))
}

/** The days of a range, refused when it is upside down or longer than one reading takes. */
function daysOf(fromDay: string, toDay: string, max: number): string[] {
  const count = daysBetween(fromDay, toDay)
  if (count < 1 || count > max) throw new RangeError(`a reading takes 1 to ${String(max)} days`)
  return Array.from({ length: count }, (_, i) => addDays(fromDay, i))
}

/**
 * A totals range as Meta takes it, refused before any call when it is empty or longer than Meta
 * takes. Meta counts the limit in seconds: 30 days across the change to winter time are 721
 * hours and Instagram refuses them with code 100 (point 8 of the 0.20.0 test, 2–31 October),
 * while 720 hours pass. Such a range starts one hour later: an hour of the night out of a month.
 */
export function totalsRange(
  since: Date,
  until: Date,
  maxDays: number,
): { since: Date; until: Date } {
  const ms = until.getTime() - since.getTime()
  const max = maxDays * DAY_MS
  if (!(ms > 0) || ms > max + 3_600_000)
    throw new RangeError(`totals take 1 to ${String(maxDays)} days`)
  return ms > max ? { since: new Date(until.getTime() - max), until } : { since, until }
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
  signal: AbortSignal | undefined,
): InsightsSession {
  const refused: Refused = new Map()

  return {
    dayCut: 'requested',
    maxTotalsDays: IG_MAX_RANGE_DAYS,

    daily({ fromDay, toDay, timeZone }) {
      let days: string[]
      try {
        days = daysOf(fromDay, toDay, MAX_DAILY_DAYS)
      } catch (error) {
        return refuse(error)
      }
      const meter = new Meter()
      return reading(meter, async () => {
        // Instagram gives these only as totals over a range: one call per day
        const read: DailyMetrics[] = []
        const unavailable = new Set<string>()
        for (const day of days) {
          const { start, end } = dayBounds(day, day, timeZone)
          const one = await metricsOf(meter, refused, 'account', IG_ACCOUNT_METRICS, (metrics) =>
            client.getInstagramAccountInsights(
              token,
              igUserId,
              { metrics, since: start, until: end },
              signal,
            ),
          )
          for (const m of one.unavailable) unavailable.add(m)
          read.push({ day, metrics: one.value })
        }
        return { value: read, unavailable: [...unavailable] }
      })
    },

    totals(range) {
      let since: Date, until: Date
      try {
        ;({ since, until } = totalsRange(range.since, range.until, IG_MAX_RANGE_DAYS))
      } catch (error) {
        return refuse(error)
      }
      const meter = new Meter()
      return reading(meter, () =>
        metricsOf(meter, refused, 'account', IG_ACCOUNT_METRICS, (metrics) =>
          client.getInstagramAccountInsights(token, igUserId, { metrics, since, until }, signal),
        ),
      )
    },

    followers() {
      const meter = new Meter()
      return reading(meter, async () => ({
        value: await meter.run(() => client.getFollowersCount(token, igUserId, signal)),
        unavailable: [],
      }))
    },

    recentMedia({ since, after }) {
      const meter = new Meter()
      return reading(meter, async () => {
        const data = await meter.run(() =>
          client.listInstagramMediaPage(
            token,
            igUserId,
            { edge: 'media', limit: PAGE_SIZE, ...(after !== undefined && { after }) },
            signal,
          ),
        )
        const all = data.items.map(insightsMediaOf)
        // a post older than `since` is left out, not taken as the end: one put first on the
        // profile would stop the reading (not verified whether `/media` lists them first)
        const media = all.filter(
          (m) => m.kind !== 'story' && (m.publishedAt === null || m.publishedAt >= since),
        )
        const last = all.at(-1)?.publishedAt
        const older = last !== undefined && last !== null && last < since
        const page: MediaPage = { media, next: older ? null : data.nextCursor }
        return { value: page, unavailable: [] }
      })
    },

    activeStories() {
      const meter = new Meter()
      return reading(meter, async () => {
        const stories: InsightsMedia[] = []
        let after: string | undefined
        for (let n = 0; n < MAX_STORY_PAGES; n++) {
          const data = await meter.run(() =>
            client.listInstagramMediaPage(
              token,
              igUserId,
              { edge: 'stories', limit: PAGE_SIZE, ...(after !== undefined && { after }) },
              signal,
            ),
          )
          stories.push(...data.items.map(insightsMediaOf))
          if (data.nextCursor === null) break
          after = data.nextCursor
        }
        return { value: stories, unavailable: [] }
      })
    },

    mediaInsights(media) {
      const meter = new Meter()
      const kind = igKindOf(media.kind)
      return reading(
        meter,
        () =>
          metricsOf(meter, refused, kind, igMediaMetrics(kind), (metrics) =>
            client.getInstagramMediaInsights(token, media.externalId, metrics, signal),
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
  signal: AbortSignal | undefined,
): InsightsSession {
  const refused: Refused = new Map()
  // the Page's own token, read once for the session and never kept; read again after a failure
  let pageToken: Promise<MetaTokenCredentials> | null = null
  const tokenFor = (meter: Meter): Promise<MetaTokenCredentials> => {
    pageToken ??= meter
      .run(() => client.getPageAccessToken(systemToken, pageId, signal))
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

  /** A Page's series, only of the asked metrics. */
  const series = async (
    meter: Meter,
    input: { period: 'day' | 'total_over_range'; since: Date; until: Date },
  ) => {
    const token = await tokenFor(meter)
    const read = await askMetrics(meter, refused, `page/${input.period}`, FB_PAGE_METRICS, (m) =>
      client.getPageInsights(token, pageId, { metrics: m, ...input }, signal),
    )
    return { ...read, values: read.values.filter((s) => read.asked.includes(s.name)) }
  }

  return {
    dayCut: 'platform',
    maxTotalsDays: PAGE_MAX_RANGE_DAYS,

    daily({ fromDay, toDay, timeZone }) {
      let days: string[]
      try {
        days = daysOf(fromDay, toDay, MAX_DAILY_DAYS)
      } catch (error) {
        return refuse(error)
      }
      const meter = new Meter()
      return reading(meter, async () => {
        const { start, end } = dayBounds(fromDay, toDay, timeZone)
        // Meta's last day ends at midnight Pacific, after the agency's: a day more, and only
        // the asked days are kept
        const read = await series(meter, {
          period: 'day',
          since: start,
          until: new Date(end.getTime() + DAY_MS),
        })
        const byDay = new Map<string, MetricValues>(days.map((d) => [d, {}]))
        for (const s of read.values)
          for (const v of s.values) {
            const metrics = v.endTime === null ? undefined : byDay.get(pageDayOf(v.endTime))
            if (metrics !== undefined && v.value !== null) metrics[s.name] = v.value
          }
        const given = new Set(read.values.map((s) => s.name))
        return {
          value: days.map((day) => ({ day, metrics: byDay.get(day) ?? {} })),
          unavailable: [
            ...new Set([...read.unavailable, ...read.asked.filter((m) => !given.has(m))]),
          ],
        }
      })
    },

    totals(range) {
      let since: Date, until: Date
      try {
        ;({ since, until } = totalsRange(range.since, range.until, PAGE_MAX_RANGE_DAYS))
      } catch (error) {
        return refuse(error)
      }
      const meter = new Meter()
      return reading(meter, async () => {
        const read = await series(meter, { period: 'total_over_range', since, until })
        const got = collect(
          read.asked,
          read.values.map((s) => ({ name: s.name, value: s.values[0]?.value ?? null })),
        )
        return { value: got.value, unavailable: [...read.unavailable, ...got.unavailable] }
      })
    },

    followers() {
      const meter = new Meter()
      return reading(meter, async () => {
        const token = await tokenFor(meter)
        return {
          value: await meter.run(() => client.getFollowersCount(token, pageId, signal)),
          unavailable: [],
        }
      })
    },

    recentMedia({ since, after }) {
      const meter = new Meter()
      return reading(meter, async () => {
        const token = await tokenFor(meter)
        const data = await meter.run(() =>
          client.listPagePostsSince(
            token,
            pageId,
            { since, limit: PAGE_SIZE, ...(after !== undefined && { after }) },
            signal,
          ),
        )
        const media = data.items.map((p): InsightsMedia => ({
          externalId: p.id,
          kind: 'post',
          publishedAt: p.createdAt,
          permalink: p.permalink,
          pictureUrl: p.pictureUrl,
        }))
        return { value: { media, next: data.nextCursor }, unavailable: [] }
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
        const counts = await meter.run(() =>
          client.getPagePostCounts(token, media.externalId, signal),
        )
        const insights = await metricsOf(meter, refused, 'page_post', FB_POST_METRICS, (metrics) =>
          client.getPagePostInsights(token, media.externalId, metrics, signal),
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
    open(
      credentials: ConnectionCredentials,
      account: InsightsAccount,
      opts?: { signal?: AbortSignal },
    ): InsightsSession {
      const { app, token } = credentials as ConnectionCredentials<MetaAppCredentials>
      const system = { accessToken: token, appSecret: app.appSecret }
      const signal = opts?.signal
      return account.platform === 'instagram'
        ? instagramSession(client, system, account.externalId, signal)
        : facebookSession(client, system, account.externalId, signal)
    },
  }
}
