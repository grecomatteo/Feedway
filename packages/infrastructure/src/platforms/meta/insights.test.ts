import { META_MOCK, startMetaMock, type MetaMock } from '@app/meta-mock'
import type { InsightsRead, InsightsSession, Logger } from '@app/application'
import { FB_PAGE_METRICS, IG_ACCOUNT_METRICS, igMediaMetrics } from '@app/domain/platforms/meta'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { fixedClock } from '../../testing/index.js'
import { MetaError } from './errors.js'
import { createMetaGraphClient, type MetaGraphClient } from './graph-client.js'
import { createMetaInsightsReader, insightsMediaOf, pageDayOf } from './insights.js'

// The statistics reader (plan 12b, Task S1) against the fake Graph API, and Meta's errors in
// the port's words. No database needed: unit project.

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
}

let mock: MetaMock
let client: MetaGraphClient

beforeEach(async () => {
  mock = await startMetaMock()
  client = createMetaGraphClient({
    mode: 'mock',
    version: 'v25.0',
    baseUrl: mock.url,
    clock: fixedClock(new Date('2026-12-03T12:00:00Z')),
    logger: silent,
    timeoutMs: 500,
    retryBaseDelayMs: 1,
  })
})

afterEach(async () => {
  await mock.stop()
})

const credentials = {
  app: { appId: META_MOCK.app.id, appSecret: META_MOCK.app.secret },
  token: META_MOCK.tokens.systemUser,
}
const ig = META_MOCK.instagram.shared
const page = META_MOCK.pages.withInstagram
const ROME = 'Europe/Rome'

const igSession = (): InsightsSession =>
  createMetaInsightsReader(client).open(credentials, { platform: 'instagram', externalId: ig })
const pageSession = (): InsightsSession =>
  createMetaInsightsReader(client).open(credentials, { platform: 'facebook', externalId: page })

function ok<T>(read: InsightsRead<T>): Extract<InsightsRead<T>, { ok: true }> {
  if (!read.ok) throw new Error(`reading failed: ${read.reason}`)
  return read
}

describe('an Instagram profile', () => {
  test('day by day: one call per day, from midnight to midnight in the agency zone', async () => {
    const read = ok(
      await igSession().daily({ fromDay: '2026-11-29', toDay: '2026-12-01', timeZone: ROME }),
    )
    expect(read.value.map((d) => d.day)).toEqual(['2026-11-29', '2026-11-30', '2026-12-01'])
    expect(Object.keys(read.value[0]?.metrics ?? {}).sort()).toEqual([...IG_ACCOUNT_METRICS].sort())
    expect(read.calls).toBe(3)
    const calls = mock.calls().filter((c) => c.path === `/${ig}/insights`)
    // midnight in Rome is 23:00 UTC the day before (winter time)
    expect(calls[0]?.params).toMatchObject({
      metric_type: 'total_value',
      period: 'day',
      since: String(Date.parse('2026-11-28T23:00:00Z') / 1000),
      until: String(Date.parse('2026-11-29T23:00:00Z') / 1000),
    })
  })

  test('the totals of a range are Meta’s: reach is not the sum of the days', async () => {
    const days = ok(
      await igSession().daily({ fromDay: '2026-11-25', toDay: '2026-12-01', timeZone: ROME }),
    )
    const total = ok(
      await igSession().totals({
        since: new Date('2026-11-24T23:00:00Z'),
        until: new Date('2026-12-01T23:00:00Z'),
      }),
    )
    const sum = (m: string) => days.value.reduce((s, d) => s + (d.metrics[m] ?? 0), 0)
    expect(total.value.likes).toBe(sum('likes'))
    expect(total.value.reach).toBeLessThan(sum('reach'))
  })

  test('a metric Meta no longer knows is «not available», the others are read', async () => {
    mock.scenario('insights_metric_removed', { metric: 'reposts' })
    const read = ok(
      await igSession().totals({
        since: new Date('2026-11-30T23:00:00Z'),
        until: new Date('2026-12-01T23:00:00Z'),
      }),
    )
    expect(read.unavailable).toEqual(['reposts'])
    expect(read.value.views).toBeTypeOf('number')
    expect(read.value).not.toHaveProperty('reposts')
    // the refused call, then one per metric
    expect(read.calls).toBe(1 + IG_ACCOUNT_METRICS.length)
  })

  test('a range longer than one reading takes is refused before any call', async () => {
    await expect(
      igSession().daily({ fromDay: '2026-10-01', toDay: '2026-11-30', timeZone: ROME }),
    ).rejects.toThrow(RangeError)
    expect(mock.calls()).toHaveLength(0)
  })

  test('followers now, and the posts from a day on, newest first, without stories', async () => {
    expect(ok(await igSession().followers()).value).toEqual({
      followers: 5120,
    })
    const page = ok(
      await igSession().recentMedia({ since: new Date('2026-11-12T00:00:00Z') }),
    ).value
    const media = page.media
    // the last post of the page is older than `since`: no more pages to read
    expect(page.next).toBeNull()
    expect(media.length).toBeGreaterThan(0)
    for (const m of media)
      expect(m.publishedAt?.getTime()).toBeGreaterThanOrEqual(Date.parse('2026-11-12T00:00:00Z'))
    const times = media.map((m) => m.publishedAt?.getTime() ?? 0)
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })

  test('a post’s numbers are the metrics of its kind', async () => {
    const all = ok(await igSession().recentMedia({ since: new Date('2026-01-01T00:00:00Z') })).value
      .media
    const reel = all.find((m) => m.kind === 'reel')
    const image = all.find((m) => m.kind === 'image')
    if (reel === undefined || image === undefined) throw new Error('fixtures changed')
    const reelRead = ok(
      await igSession().mediaInsights({ externalId: reel.externalId, kind: 'reel' }),
    )
    expect(Object.keys(reelRead.value).sort()).toEqual([...igMediaMetrics('reel')].sort())
    const imageRead = ok(
      await igSession().mediaInsights({ externalId: image.externalId, kind: 'image' }),
    )
    expect(Object.keys(imageRead.value).sort()).toEqual([...igMediaMetrics('feed')].sort())
  })

  test('without the statistics permission the reading says so, and nothing else breaks', async () => {
    mock.scenario('permission_missing', { path: `/${ig}/insights` })
    const read = await igSession().totals({
      since: new Date('2026-11-30T23:00:00Z'),
      until: new Date('2026-12-01T23:00:00Z'),
    })
    expect(read).toMatchObject({ ok: false, reason: 'permission_missing', calls: 1 })
    expect((await igSession().followers()).ok).toBe(true)
  })

  test('Meta’s limits give `rate_limited` with the counters of the answer', async () => {
    mock.scenario('rate_limited', { path: `/${ig}/insights`, code: 80002 })
    const read = await igSession().totals({
      since: new Date('2026-11-30T23:00:00Z'),
      until: new Date('2026-12-01T23:00:00Z'),
    })
    expect(read).toMatchObject({ ok: false, reason: 'rate_limited' })
    expect(read.load?.accountPercent).toBe(100)
  })
})

describe('Instagram: a metric Meta dropped, ranges and stories', () => {
  test('a dropped metric costs its extra calls once in a session', async () => {
    mock.scenario('insights_metric_removed', { metric: 'reposts' })
    const read = ok(
      await igSession().daily({ fromDay: '2026-11-29', toDay: '2026-12-01', timeZone: ROME }),
    )
    expect(read.unavailable).toEqual(['reposts'])
    expect(read.value.every((d) => !('reposts' in d.metrics) && 'views' in d.metrics)).toBe(true)
    // the first day: the refused call and one per metric; then one call a day without it
    expect(read.calls).toBe(1 + IG_ACCOUNT_METRICS.length + 2)
  })

  test('totals over more days than Meta takes are refused before any call', async () => {
    await expect(
      igSession().totals({
        since: new Date('2026-10-31T23:00:00Z'),
        until: new Date('2026-12-01T23:00:00Z'),
      }),
    ).rejects.toThrow(RangeError)
    expect(mock.calls()).toHaveLength(0)
  })

  test('30 days across the change to winter time (721 hours) start one hour later', async () => {
    // 2–31 October in Rome: 22:00 UTC of 1 October to 23:00 UTC of 31 October (point 8, 0.20.0)
    const read = ok(
      await igSession().totals({
        since: new Date('2026-10-01T22:00:00Z'),
        until: new Date('2026-10-31T23:00:00Z'),
      }),
    )
    expect(read.value.reach).toBeTypeOf('number')
    const calls = mock.calls().filter((c) => c.path === `/${ig}/insights`)
    expect(calls[0]?.params).toMatchObject({
      since: String(Date.parse('2026-10-01T23:00:00Z') / 1000),
      until: String(Date.parse('2026-10-31T23:00:00Z') / 1000),
    })
  })

  test('a refusal of every metric is not «not available»: the reading fails', async () => {
    mock.scenario('error', { path: `/${ig}/insights`, code: 100 })
    const read = await igSession().totals({
      since: new Date('2026-11-30T23:00:00Z'),
      until: new Date('2026-12-01T23:00:00Z'),
    })
    expect(read).toMatchObject({ ok: false, reason: 'unavailable' })
  })

  async function publishStory(): Promise<string> {
    const token = { accessToken: META_MOCK.tokens.systemUser, appSecret: META_MOCK.app.secret }
    const signal = AbortSignal.timeout(2000)
    const container = await client.createInstagramContainer(
      token,
      ig,
      { media_type: 'STORIES', image_url: `${mock.url}/pictures/post-1.jpg` },
      signal,
    )
    return (await client.publishInstagramContainer(token, ig, container.data.id, signal)).data.id
  }

  test('a story up now is listed and read with the story metrics', async () => {
    const id = await publishStory()
    const stories = ok(await igSession().activeStories()).value
    expect(stories).toContainEqual(expect.objectContaining({ externalId: id, kind: 'story' }))
    const read = ok(await igSession().mediaInsights({ externalId: id, kind: 'story' }))
    expect(Object.keys(read.value).sort()).toEqual([...igMediaMetrics('story')].sort())
  })

  test('a story seen by few people, and one that is gone', async () => {
    const id = await publishStory()
    mock.scenario('insights_few_viewers')
    expect(await igSession().mediaInsights({ externalId: id, kind: 'story' })).toMatchObject({
      ok: false,
      reason: 'not_enough_viewers',
    })
    mock.scenario('default')
    mock.scenario('error', { path: `/${id}/insights`, code: 100, subcode: 33 })
    expect(await igSession().mediaInsights({ externalId: id, kind: 'story' })).toMatchObject({
      ok: false,
      reason: 'gone',
    })
  })
})

describe('a Facebook Page', () => {
  test('day by day in one call, with the Page’s token; Meta’s days are named by their end', async () => {
    const read = ok(
      await pageSession().daily({ fromDay: '2026-11-29', toDay: '2026-12-01', timeZone: ROME }),
    )
    expect(read.value.map((d) => d.day)).toEqual(['2026-11-29', '2026-11-30', '2026-12-01'])
    expect(Object.keys(read.value[1]?.metrics ?? {}).sort()).toEqual([...FB_PAGE_METRICS].sort())
    // the Page's token, then the series
    expect(read.calls).toBe(2)
    const call = mock.calls().find((c) => c.path === `/${page}/insights`)
    expect(call?.params.period).toBe('day')
  })

  test('the totals of a range, followers, and a post’s numbers', async () => {
    const session = pageSession()
    const total = ok(
      await session.totals({
        since: new Date('2026-11-24T23:00:00Z'),
        until: new Date('2026-12-01T23:00:00Z'),
      }),
    )
    expect(Object.keys(total.value).sort()).toEqual([...FB_PAGE_METRICS].sort())
    expect(ok(await session.followers()).value).toEqual({ followers: 1240 })

    const pageToken = { accessToken: META_MOCK.tokens.page(page), appSecret: META_MOCK.app.secret }
    const post = await client.createPageFeedPost(
      pageToken,
      page,
      { message: 'Ciao' },
      AbortSignal.timeout(1000),
    )
    const listed = ok(await session.recentMedia({ since: new Date('2026-01-01T00:00:00Z') })).value
      .media
    expect(listed).toContainEqual(
      expect.objectContaining({ externalId: post.data.id, kind: 'post' }),
    )
    const numbers = ok(await session.mediaInsights({ externalId: post.data.id, kind: 'post' }))
    expect(Object.keys(numbers.value)).toEqual(
      expect.arrayContaining(['reactions', 'comments', 'shares', 'post_media_view']),
    )
    // one session reads the Page's token once
    expect(mock.calls().filter((c) => c.params.fields === 'access_token')).toHaveLength(1)
  })

  test('a dropped Page metric is «not available» and not asked again', async () => {
    mock.scenario('insights_metric_removed', { metric: 'page_post_engagements' })
    const session = pageSession()
    const first = ok(
      await session.daily({ fromDay: '2026-11-29', toDay: '2026-12-01', timeZone: ROME }),
    )
    expect(first.unavailable).toEqual(['page_post_engagements'])
    expect(first.value[0]?.metrics).toHaveProperty('page_media_view')
    const again = ok(
      await session.daily({ fromDay: '2026-11-26', toDay: '2026-11-28', timeZone: ROME }),
    )
    expect(again.unavailable).toEqual(['page_post_engagements'])
    expect(again.calls).toBe(1)
  })

  test('a Page token that failed is read again by the next reading', async () => {
    mock.scenario('error', { path: `/${page}`, code: 100, subcode: 33, times: 1 })
    const session = pageSession()
    expect(await session.followers()).toMatchObject({ ok: false, reason: 'gone' })
    expect(ok(await session.followers()).value).toEqual({ followers: 1240 })
  })

  test('a Page whose token Meta does not give is refused', async () => {
    mock.scenario('page_token_missing', { pageId: page })
    expect(await pageSession().followers()).toMatchObject({ ok: false, reason: 'rejected' })
  })

  test('a Page has no stories to read', async () => {
    expect(await pageSession().activeStories()).toMatchObject({ ok: true, value: [], calls: 0 })
  })
})

describe('Meta’s errors and data in the port’s words', () => {
  const usage = { app: null, business: [] }
  const failing = (error: MetaError) =>
    createMetaInsightsReader({
      getInstagramMediaInsights: () => Promise.reject(error),
    } as unknown as MetaGraphClient).open(credentials, { platform: 'instagram', externalId: ig })

  test('a story seen by fewer than 5 people, and one that is gone', async () => {
    const few = new MetaError({ kind: 'permanent', reason: 'permission_missing', metaCode: 10 })
    expect(await failing(few).mediaInsights({ externalId: '1', kind: 'story' })).toMatchObject({
      ok: false,
      reason: 'not_enough_viewers',
    })
    // on a post it is the permission
    expect(await failing(few).mediaInsights({ externalId: '1', kind: 'image' })).toMatchObject({
      ok: false,
      reason: 'permission_missing',
    })
    const gone = new MetaError({
      kind: 'uncertain',
      reason: 'not_found_or_forbidden',
      metaCode: 100,
      subcode: 33,
      usage,
    })
    expect(await failing(gone).mediaInsights({ externalId: '1', kind: 'story' })).toMatchObject({
      ok: false,
      reason: 'gone',
    })
  })

  test('a token Meta refuses', async () => {
    const expired = new MetaError({ kind: 'permanent', reason: 'token_invalid', metaCode: 190 })
    expect(await failing(expired).mediaInsights({ externalId: '1', kind: 'reel' })).toMatchObject({
      ok: false,
      reason: 'rejected',
    })
  })

  test('a page of posts all newer than `since` says where the next one starts', async () => {
    const fresh = {
      id: '1790000000000099',
      mediaType: 'IMAGE',
      mediaProductType: 'FEED',
      mediaUrl: null,
      thumbnailUrl: null,
      timestamp: new Date('2026-12-01T10:00:00Z'),
      permalink: null,
    }
    const session = createMetaInsightsReader({
      listInstagramMediaPage: () =>
        Promise.resolve({ data: { items: [fresh], nextCursor: 'c2' }, usage }),
    } as unknown as MetaGraphClient).open(credentials, { platform: 'instagram', externalId: ig })
    const page = ok(await session.recentMedia({ since: new Date('2026-11-01T00:00:00Z') })).value
    expect(page).toMatchObject({ media: [{ externalId: fresh.id }], next: 'c2' })
  })

  test('a Page’s day is the date before Meta’s end time', () => {
    expect(pageDayOf(new Date('2026-12-02T08:00:00Z'))).toBe('2026-12-01')
    expect(pageDayOf(new Date('2026-07-02T07:00:00Z'))).toBe('2026-07-01')
  })

  test('the kind of an Instagram media, and its picture', () => {
    const base = {
      id: '1',
      mediaUrl: 'https://cdn/m.jpg',
      thumbnailUrl: 'https://cdn/t.jpg',
      timestamp: null,
      permalink: null,
    }
    expect(
      insightsMediaOf({ ...base, mediaType: 'VIDEO', mediaProductType: 'REELS' }),
    ).toMatchObject({ kind: 'reel', pictureUrl: 'https://cdn/t.jpg' })
    expect(
      insightsMediaOf({ ...base, mediaType: 'CAROUSEL_ALBUM', mediaProductType: 'FEED' }),
    ).toMatchObject({ kind: 'carousel', pictureUrl: 'https://cdn/m.jpg' })
    expect(insightsMediaOf({ ...base, mediaType: 'IMAGE', mediaProductType: 'STORY' }).kind).toBe(
      'story',
    )
  })
})
